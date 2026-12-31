# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`home-remote-mcps` — a personal remote MCP gateway. A NestJS backend exposes Model Context
Protocol (Streamable HTTP) servers for Garmin Connect, Home Assistant, YouTube, personal health
data (the `health.sloboda.fr` companion service), Docker container logs (a shared MinIO bucket
that Vector ships logs into — see the `home-monitoring` repo), Cookidoo (Thermomix recipes,
shopping list, meal planning), Instagram (Meta Graph API — profile/media/insights/DMs on
professional accounts), OpenAI (chat completions, the Responses API, embeddings, images,
moderations, plus a raw REST passthrough), and Microsoft MarkItDown (stateless document/URL to
Markdown conversion — PDF, Office docs, images, HTML, EPub, Outlook .msg, YouTube transcripts,
...), so Claude (or any MCP client) can call them from
anywhere. Auth is
delegated to an external SSO (`home-auth`, OAuth2) for the web UI; MCP clients authenticate with a
per-user API key embedded in the URL. Three separate Python sidecars own logic that has no
maintained Node equivalent: `garmin-connector` (via the `garminconnect` library),
`cookidoo-connector` (via the `cookidoo-api` library), and `markitdown-connector` (via the
`markitdown` library).

Six deployables:

- `backend/` — NestJS API + MCP servers + serves the built frontend as static SPA.
- `frontend/` — React SPA (login, manage stored credentials, issue API keys).
- `garmin-connector/` — internal-only FastAPI sidecar wrapping `garminconnect` (handles Garmin
  login/MFA/token refresh — no maintained Node equivalent exists).
- `cookidoo-connector/` — internal-only FastAPI sidecar wrapping `cookidoo-api` (handles Cookidoo
  login/session-cookie persistence — no maintained Node equivalent exists).
- `markitdown-connector/` — internal-only FastAPI sidecar wrapping `markitdown` (converts
  documents/URLs to Markdown — no maintained Node equivalent covers the same format surface). No
  login/session state, unlike the other two sidecars — every call is stateless.

## Commands

Run from repo root (npm workspaces cover `backend`/`frontend`; `garmin-connector`,
`cookidoo-connector`, and `markitdown-connector` are separate Python projects).

```bash
# Dev servers
npm run dev:backend          # tsc -w + node --watch (backend/)
npm run dev:frontend         # vite (frontend/)

# Build
npm run build                # frontend then backend (backend copies frontend/dist into itself)
npm run build:frontend
npm run build:backend

# Test
npm run test                 # backend then frontend
npm run test:backend         # vitest, workspace=backend
npm run test:frontend        # vitest run, workspace=frontend
npm run test:backend -- --watch
npx vitest run <name-or-path-fragment> --root backend   # single test

# Lint / format
npm run lint                 # oxlint --type-aware (both workspaces)
npm run lint:fix
npm run format                # oxfmt --write . (repo-wide)
npm run format:check
npm run typecheck            # tsc --noEmit (backend) + tsc -b --noEmit (frontend)
```

garmin-connector / cookidoo-connector / markitdown-connector (Python, FastAPI + uvicorn, separate
venv/deps each — not part of the npm workspace):

```bash
cd garmin-connector      # or cookidoo-connector / markitdown-connector
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Docker: root `Dockerfile` multi-stage builds frontend → backend → runtime (bundles Litestream for
SQLite replication to MinIO). `garmin-connector/Dockerfile`, `cookidoo-connector/Dockerfile`, and
`markitdown-connector/Dockerfile` build each sidecar separately. `deploy/docker-compose.yml` runs
all four as sibling services on an internal network (sidecars have no published port — only
reachable at `http://garmin-connector:8000` / `http://cookidoo-connector:8000` /
`http://markitdown-connector:8000` from the backend container).

## Architecture

### Layering (backend)

Hexagonal/DDD-flavored, one dir per layer under `backend/src/`:

- `domain/<area>/` — abstract classes as ports (e.g. `GarminConnector`, `HomeAssistantConnector`,
  `YoutubeConnector`, `CredentialCrypto`, repository interfaces) plus plain entities/value types.
  No framework imports here.
- `application/<area>/` — use cases (one class per action, `execute()` method) that orchestrate
  domain ports. This is where business logic lives.
- `infrastructure/<area>/` — adapters implementing the domain ports: TypeORM repositories, HTTP
  clients (`HttpGarminConnector`, `HttpHomeAssistantConnector`), AES-GCM crypto, JWKS token
  verification.
- `interfaces/http/` — REST controllers/DTOs/guards for the browser-facing API (auth, credential
  management, API key management).
- `interfaces/mcp/` — one controller + one `register*Tools` file per integration, exposing MCP
  tools over Streamable HTTP.

New integration = new folder in each of the four layers, wired into its own `*.module.ts`, added
to `app.module.ts`.

### MCP request path

Each MCP integration follows the same shape (see `garmin-mcp.module.ts` /
`garmin-mcp.controller.ts` as the reference):

1. Route is `POST /api/mcp/<service>/:apiKey` — the API key travels in the URL path, not an
   `Authorization` header, because Claude's remote-connector UI only accepts a URL with no way to
   attach a custom header. Instagram and OpenAI are the exceptions: since a user can hold several
   credentials of either kind at once, their routes carry an extra segment —
   `POST /api/mcp/instagram/:apiKey/:accountName` and `POST /api/mcp/openai/:apiKey/:connectionName`
   — picking which stored credential to use (see their bullets below).
2. `@Public()` on the controller bypasses the global `JwtAuthGuard` (browser session auth);
   `ApiKeyGuard` (service-specific, `@UseGuards`) resolves the API key to a user id instead via
   `ResolveUserFromApiKeyUseCase`.
3. Controller builds a fresh `McpServer` + `NodeStreamableHTTPServerTransport` per request
   (stateless — `sessionIdGenerator: undefined`), calls `register<Service>Tools(server, gateway,
     userId)`, then `transport.handleRequest(req, res, req.body)`.
4. The `*DataGateway` (application layer) loads the user's encrypted credential, decrypts it,
   calls the domain connector port, and — if the connector returned refreshed tokens — re-encrypts
   and persists them before returning.

If Claude's custom connectors ever require a real OAuth handshake instead of a bare key-in-URL,
only the guard + route need to change; gateways and tool handlers are untouched.

### Per-integration connector shape differs by upstream API

- **Garmin** (`domain/garmin/garmin-connector.ts`): no official REST API or maintained Node
  client. Backend proxies to the `garmin-connector` Python sidecar over an internal-secret-headed
  HTTP call. `call(method, params)` dispatches by name to ~130 allowlisted methods on the
  `garminconnect.Garmin` client (catalogue lives in `garmin-tools.ts`); `connectApi` is a raw
  passthrough for endpoints (mostly nutrition) with no high-level method. Tokens auto-refresh
  server-side inside `garminconnect` — every call can return `refreshedTokensJson` to persist.
- **Home Assistant** (`domain/home-assistant/home-assistant-connector.ts`): official uniform REST
  API secured by one long-lived bearer token — no sidecar, backend talks directly to the user's
  HAOS instance. `request(method, path, ...)` is the one primitive; `home-assistant-tools.ts` and
  `home-assistant-domain-tools.ts` translate it into specific REST calls.
- **YouTube** (`domain/youtube/youtube-connector.ts`): standard Google OAuth2 (each user brings
  their own Google Cloud OAuth client id/secret, registered via the Credentials page) — backend
  talks directly to YouTube Data API v3 / Analytics API v2, no client library. Access tokens are
  short-lived and refreshed ahead of expiry using the stored refresh token; `refreshedCredentialsJson`
  is persisted the same way as Garmin's rotated tokens.
- **Personal health** (`domain/personal-health/personal-health-connector.ts`): single-token REST
  API on the `health.sloboda.fr` companion service (Apple Health data ingested there via the
  Health Auto Export iOS app) — same "no sidecar, one primitive" shape as Home Assistant, just a
  fixed base URL instead of a user-supplied one.
- **Logs** (`domain/logs/log-connector.ts`): reads Docker container logs that Vector ships to a
  shared home-lab MinIO bucket as gzip-compressed JSON-lines objects (see the `home-monitoring`
  repo's `vector.toml`; key layout `<basePath>/<host>/<YYYY-MM-DD>/<uuid>.log.gz`). Unlike every
  other integration, the bucket endpoint/credentials are shared infra config (the `MINIO_*` env
  vars this backend already uses for its own Litestream replication) rather than something the
  user supplies — the only per-user setting is `basePath`. `listPrefixes`/`listObjects`/
  `readObjectLines` are the object-storage primitives; `interfaces/mcp/logs-tools.ts` builds
  host/date auto-discovery and a capped grep-style search on top of them.
- **Cookidoo** (`domain/cookidoo/cookidoo-connector.ts`): no official REST API or maintained Node
  client. Backend proxies to the `cookidoo-connector` Python sidecar over an internal-secret-headed
  HTTP call, same shape as Garmin. Unlike Garmin's bearer tokens, a Cookidoo session is a browser
  cookie jar (OAuth2-proxy cookies) — `cookiesJson` is that jar serialized to JSON, paired with
  the `localization` (country/language/domain) it was issued under, since Cookidoo is served from
  a per-country domain (`cookidoo.ch`, `cookidoo.co.uk`, ...). `call(method, params)` dispatches by
  name to ~38 allowlisted methods on the `cookidoo_api.Cookidoo` client (catalogue lives in
  `cookidoo-tools.ts`, param names match the library's Python kwargs verbatim). Cookies can rotate
  mid-session (the OAuth2 proxy refreshes them) — every call can return `refreshedCookiesJson` to
  persist, same pattern as Garmin's `refreshedTokensJson`. `cookidoo-connector/requirements.txt`
  currently pins `cookidoo-api` to a fork commit, not a PyPI release, to get recipe creation
  (`create_custom_recipe`/`update_custom_recipe`, miaucl/cookidoo-api#238) ahead of that PR
  merging upstream — re-pin to a released version once it ships. The image is also run by home-auth:
  `/login` errors carry `code: "invalid_credentials" | "unavailable"` (only the first means a wrong
  password), and `COOKIDOO_LOG_LEVEL=INFO` (default `DEBUG`) keeps upstream content out of the logs.
  `CookidooDataGateway` runs one call at a time per user (the credential is read inside that turn,
  so the next call starts from the renewed cookies). A 401 on `/call` becomes
  `CookidooSessionRefusedError`; if `checkSession` confirms the session is dead, the credential is
  marked `failed` (UI: « À reconnecter ») and later calls stop reaching Cookidoo. The sidecar logs a
  refused session as one short warning, without the library's DEBUG trace.
- **Instagram** (`domain/instagram/instagram-connector.ts`): official Meta Graph API, secured by a
  long-lived Facebook Page access token passed as an `access_token` query param — no sidecar,
  same "no login/MFA dance, one `request` primitive" shape as Home Assistant/personal-health.
  Reproduces the tool surface of the reference `jlbadano/ig-mcp` (Python) project directly in TS.
  Unlike every other integration, one user can hold _several_ Instagram credentials at once (one
  per Instagram professional account), so `service` alone can't identify a credential — it's
  namespaced `instagram:<accountName>` (see `save-instagram-connection.use-case.ts`), and
  `accountName` is also the extra MCP URL segment (`/api/mcp/instagram/<apiKey>/<accountName>`)
  that picks which one an MCP client talks to. Connecting an account resolves and stores the
  linked Facebook Page id + Instagram professional-account id via `GET /me/accounts` at save time
  (`InstagramConnector.resolveAccount`), so tools never need to ask for those ids. DM tools
  (`instagram_get_conversations`/`instagram_get_conversation_messages`/`instagram_send_dm`)
  require the `instagram_manage_messages` permission with Advanced Access from Meta (App Review) —
  they'll surface a permission error otherwise. `instagram_publish_media` skips the reference
  project's client-side image-aspect-ratio validation (would need an image-decoding dependency);
  the Graph API itself rejects unsupported ratios with a clear error.
- **OpenAI** (`domain/openai/openai-connector.ts`): official REST API secured by a bearer API key
  (plus an optional `OpenAI-Organization` header) — no sidecar, same "no login/MFA dance, one
  `request` primitive" shape as Home Assistant/personal-health. Like Instagram, one user can hold
  _several_ OpenAI API keys at once (e.g. one per project), so `service` is namespaced
  `openai:<connectionName>` (see `save-openai-connection.use-case.ts`), and `connectionName` is
  also the extra MCP URL segment (`/api/mcp/openai/<apiKey>/<connectionName>`) that picks which
  one an MCP client talks to. Connecting a key tests it against `GET /v1/models` before storing it.
  `openai-tools.ts` is generic-first like `home-assistant-tools.ts`: a handful of curated tools
  (`openai_list_models`, `openai_create_chat_completion`, `openai_create_response` for the newer
  Responses API, `openai_create_embedding`, `openai_create_image`, `openai_create_moderation`) plus
  a raw `openai_request` passthrough for endpoints with no dedicated tool (files, fine-tuning,
  assistants, batches...). Multipart-upload endpoints (audio transcription/translation) are out of
  scope, the same tradeoff as `instagram_publish_media`.
- **MarkItDown** (`domain/markitdown/markitdown-connector.ts`): no official REST API and no
  maintained Node/TS library covering the same format surface (PDF, Word/PowerPoint/Excel,
  images, HTML, CSV/JSON/XML, ZIP, EPub, Outlook `.msg`, YouTube transcripts...). Backend proxies
  to the `markitdown-connector` Python sidecar over an internal-secret-headed HTTP call, same
  transport shape as Garmin/Cookidoo. Unlike those two, there is no login/session state and
  therefore no per-user credential at all — `MarkitdownGateway` (application layer) is a thin
  pass-through with nothing to load/decrypt/persist, kept only so the MCP controller follows the
  same controller → gateway → connector shape as every other integration. The route is still
  guarded by the user's MCP API key (`/api/mcp/markitdown/:apiKey`), same as every other
  integration, purely to keep the endpoint from being open to anyone who guesses the URL. Two
  tools: `markitdown_convert_url` (fetch + convert) and `markitdown_convert_content` (base64
  file content + optional filename). The sidecar installs `markitdown[all]` and calls
  `MarkItDown().convert(...)` / `.convert_stream(...)` with default settings — Azure Document
  Intelligence/Content Understanding, LLM-based image descriptions, and the plugin system are
  intentionally not wired up.

### Auth model

Two independent auth mechanisms coexist:

- **Browser session**: OAuth2 against `home-auth` (external SSO) — `AuthController`
  (`/api/auth/login|callback|logout|me`), tokens set as cookies (`auth-cookies.ts`), verified by
  the global `JwtAuthGuard` (registered as `APP_GUARD` in `auth.module.ts`) via JWKS
  (`JwksAccessTokenVerifier`). `home-auth` calls back `POST /api/auth/disconnect` (not JWT-guarded, `LogoutWebhookGuard`) on
  global logout to revoke sessions server-side: HMAC `X-Auth-Webhook-*` signature or legacy
  `?secret=` (see README). Any non-empty signature header with an id already seen (10 min) is
  refused 401 even with a valid `?secret=`; other signature failures fall back to `?secret=`
  (flag `auth-webhook-require-signature` off). `AUTH_WEBHOOK_SIGNING_SECRET`: unset/empty or 64
  lowercase hex, validated at boot in every environment.
- **MCP API keys**: per-user, per-request, checked by `ApiKeyGuard` on each `interfaces/mcp/*`
  controller — independent of the session cookie flow. Managed via `ApiKeysModule`
  (`interfaces/http/controllers/api-keys.controller.ts`).

Stored credentials (Garmin session tokens, Cookidoo session cookies, HA long-lived token, YouTube
OAuth tokens, Instagram Page access tokens, OpenAI API keys) are encrypted at rest with
`CredentialCrypto` (AES-GCM, `CREDENTIALS_ENCRYPTION_KEY`) — the backend never stores or inspects
raw upstream passwords, only post-login session material.

### Persistence

TypeORM + `better-sqlite3`, entities in `infrastructure/persistence/entities/`, repositories in
`infrastructure/persistence/repositories/` implementing the `domain/*/repository.ts` ports.
`DATABASE_PATH` env var (default under `backend/data/`). Production containers replicate the
SQLite file to MinIO via Litestream (`backend/litestream.yml`, `docker-entrypoint.sh`) — losing
`CREDENTIALS_ENCRYPTION_KEY` makes all stored credentials permanently unrecoverable.

### Frontend

Small React SPA (`frontend/src/presentation/`): `LoginPage` (kicks off `home-auth` OAuth),
`CredentialsPage` (connect/manage Garmin, Cookidoo, HA, YouTube, Instagram, OpenAI), `ApiKeysPage`
(issue/revoke MCP API keys). `AuthProvider` + `RequireAuth` gate routes on the session cookie; `infrastructure/api-client.ts`
is the one fetch wrapper. Built and served as static files by the NestJS backend in production
(`ServeStaticModule`, SPA fallback excluding `/api*`).

## Conventions

- Backend/frontend both lint via Oxlint (type-aware, `.oxlintrc.json`) and are formatted with
  Oxfmt (`.oxfmtrc.json`); `lint-staged` + Husky (`pre-commit` oxfmt, `pre-push` lint + tests,
  `commit-msg`) enforce them plus Conventional Commits (`commitlint.config.js`, `style` allowed
  for reformat-only commits).
- Domain ports are TypeScript `abstract class`es (not `interface`s) so they can be used as NestJS
  DI tokens directly (`{ provide: GarminConnector, useClass: HttpGarminConnector }`).
- Error messages are log-visible: the HTTP exceptions the app throws are logged with their `message`
  (nestjs-pino), so never interpolate an email, name, token or decrypted credential into one, and
  pass upstream API error texts through `upstreamErrorMessage()` (`infrastructure/shared/`). Logs
  identify users by `pseudonymize(userId, PSEUDONYM_SECRET)` only.
- Comments in this codebase are used specifically to explain _why_ a non-obvious constraint exists
  (protocol limitation, upstream quirk, security boundary) — match that when adding code.
