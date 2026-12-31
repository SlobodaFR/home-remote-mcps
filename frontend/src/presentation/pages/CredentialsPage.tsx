import { useEffect, useMemo, useState } from 'react';
import {
  apiClient,
  Credential,
  CookidooLocalization,
  CreatedApiKey,
} from '../../infrastructure/api-client';
import { useApiKeySession } from '../api-keys/ApiKeySessionProvider';

// Every credential's MCP URL is built from the same generated API key (one
// key works across all services) - this maps a credential's `service` value
// to the matching field on CreatedApiKey, substituting the account name for
// Instagram's per-account URL template.
function mcpUrlFor(
  credential: Credential,
  createdKey: CreatedApiKey,
): string | null {
  switch (credential.service) {
    case 'garmin':
      return createdKey.mcpUrl;
    case 'home_assistant':
      return createdKey.homeAssistantMcpUrl;
    case 'cookidoo':
      return createdKey.cookidooMcpUrl;
    case 'logs':
      return createdKey.logsMcpUrl;
    case 'personal_health':
      return createdKey.personalHealthMcpUrl;
    case 'youtube':
      return createdKey.youtubeMcpUrl;
    case 'markitdown':
      return createdKey.markitdownMcpUrl;
    default:
      if (credential.service.startsWith('instagram:')) {
        const accountName = credential.service.slice('instagram:'.length);
        return createdKey.instagramMcpUrlTemplate.replace(
          '<account-name>',
          accountName,
        );
      }
      if (credential.service.startsWith('openai:')) {
        const connectionName = credential.service.slice('openai:'.length);
        return createdKey.openaiMcpUrlTemplate.replace(
          '<connection-name>',
          connectionName,
        );
      }
      return null;
  }
}

// Reuses the session's API key if one was already generated (on this page or
// on /api-keys); otherwise generates one on first click, so a copy works in
// a single click regardless of whether a key already exists for the session.
function McpCopyButton({ credential }: { credential: Credential }) {
  const { createdKey, generate } = useApiKeySession();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function handleClick() {
    setBusy(true);
    try {
      const key = createdKey ?? (await generate());
      const url = mcpUrlFor(credential, key);
      if (!url) return;
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={busy}
      className="font-caption-md text-ink hover:underline rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-50"
    >
      {copied ? 'Copie !' : busy ? 'Generation...' : 'Copier le lien MCP'}
    </button>
  );
}

type Step = 'form' | 'mfa';
interface Message {
  kind: 'success' | 'error';
  text: string;
}

const STATUS_LABEL: Record<Credential['status'], string> = {
  ok: 'Connecté',
  failed: 'À reconnecter',
  pending_mfa: 'En attente',
};

const STATUS_CLASS: Record<Credential['status'], string> = {
  ok: 'text-success',
  failed: 'text-error',
  pending_mfa: 'text-warning',
};

const inputClass =
  'bg-soft-cloud rounded px-md py-sm font-body-md text-ink placeholder:text-mute outline-none focus:ring-2 focus:ring-ink';
const primaryButtonClass =
  'bg-ink text-on-primary font-button-md rounded-full h-12 disabled:opacity-50';

export function CredentialsPage() {
  const { createdKey } = useApiKeySession();
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [step, setStep] = useState<Step>('form');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [cookidooLocalizations, setCookidooLocalizations] = useState<
    CookidooLocalization[]
  >([]);
  const [cookidooEmail, setCookidooEmail] = useState('');
  const [cookidooPassword, setCookidooPassword] = useState('');
  const [cookidooCountry, setCookidooCountry] = useState('');
  const [cookidooLanguage, setCookidooLanguage] = useState('');
  const [cookidooMessage, setCookidooMessage] = useState<Message | null>(null);
  const [cookidooSubmitting, setCookidooSubmitting] = useState(false);

  const [haBaseUrl, setHaBaseUrl] = useState('');
  const [haToken, setHaToken] = useState('');
  const [haMessage, setHaMessage] = useState<Message | null>(null);
  const [haSubmitting, setHaSubmitting] = useState(false);

  const [logsBasePath, setLogsBasePath] = useState('logs/');
  const [logsMessage, setLogsMessage] = useState<Message | null>(null);
  const [logsSubmitting, setLogsSubmitting] = useState(false);

  const [markitdownMessage, setMarkitdownMessage] = useState<Message | null>(
    null,
  );
  const [markitdownSubmitting, setMarkitdownSubmitting] = useState(false);

  const [healthApiKey, setHealthApiKey] = useState('');
  const [healthMessage, setHealthMessage] = useState<Message | null>(null);
  const [healthSubmitting, setHealthSubmitting] = useState(false);

  const [ytClientId, setYtClientId] = useState('');
  const [ytClientSecret, setYtClientSecret] = useState('');
  const [ytMessage, setYtMessage] = useState<Message | null>(null);
  const [ytSubmitting, setYtSubmitting] = useState(false);

  const [igAccountName, setIgAccountName] = useState('');
  const [igAccessToken, setIgAccessToken] = useState('');
  const [igMessage, setIgMessage] = useState<Message | null>(null);
  const [igSubmitting, setIgSubmitting] = useState(false);

  const [oaName, setOaName] = useState('');
  const [oaApiKey, setOaApiKey] = useState('');
  const [oaOrganization, setOaOrganization] = useState('');
  const [oaMessage, setOaMessage] = useState<Message | null>(null);
  const [oaSubmitting, setOaSubmitting] = useState(false);

  const garmin = credentials.find((c) => c.service === 'garmin') ?? null;
  const homeAssistant =
    credentials.find((c) => c.service === 'home_assistant') ?? null;
  const logs = credentials.find((c) => c.service === 'logs') ?? null;
  const markitdown =
    credentials.find((c) => c.service === 'markitdown') ?? null;
  const personalHealth =
    credentials.find((c) => c.service === 'personal_health') ?? null;
  const youtube = credentials.find((c) => c.service === 'youtube') ?? null;
  const cookidoo = credentials.find((c) => c.service === 'cookidoo') ?? null;
  const instagramAccounts = credentials.filter((c) =>
    c.service.startsWith('instagram:'),
  );
  const openaiConnections = credentials.filter((c) =>
    c.service.startsWith('openai:'),
  );

  const cookidooCountries = useMemo(
    () => [...new Set(cookidooLocalizations.map((l) => l.countryCode))].sort(),
    [cookidooLocalizations],
  );
  const cookidooLanguages = useMemo(
    () =>
      cookidooLocalizations
        .filter((l) => l.countryCode === cookidooCountry)
        .map((l) => l.language),
    [cookidooLocalizations, cookidooCountry],
  );

  function reload() {
    apiClient.fetchCredentials().then(setCredentials).catch(console.error);
  }

  useEffect(reload, []);

  useEffect(() => {
    apiClient
      .fetchCookidooLocalizations()
      .then((options) => {
        setCookidooLocalizations(options);
        if (options[0]) {
          setCookidooCountry(options[0].countryCode);
          setCookidooLanguage(options[0].language);
        }
      })
      .catch(console.error);
  }, []);

  // Google redirects back here after the consent screen (see
  // CompleteYoutubeConnectionUseCase) - surface the result once, then strip
  // the query string so a page refresh doesn't re-show it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const youtubeResult = params.get('youtube');
    if (!youtubeResult) return;
    setYtMessage(
      youtubeResult === 'ok'
        ? { kind: 'success', text: 'Connexion YouTube validee et stockee.' }
        : {
            kind: 'error',
            text: params.get('message') ?? 'Erreur de connexion YouTube',
          },
    );
    window.history.replaceState(null, '', window.location.pathname);
    reload();
  }, []);

  async function handleLogin() {
    setSubmitting(true);
    setMessage(null);
    try {
      const result = await apiClient.startGarminLogin(email, password);
      if (result.status === 'ok') {
        setMessage({
          kind: 'success',
          text: 'Connexion Garmin validee et stockee.',
        });
        setStep('form');
        setEmail('');
        setPassword('');
        reload();
      } else if (result.status === 'mfa_required') {
        setPendingId(result.pendingId);
        setStep('mfa');
      } else {
        setMessage({ kind: 'error', text: result.message });
      }
    } catch (error) {
      setMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMfa() {
    if (!pendingId) return;
    setSubmitting(true);
    setMessage(null);
    try {
      const result = await apiClient.submitGarminMfa(pendingId, mfaCode);
      if (result.status === 'ok') {
        setMessage({
          kind: 'success',
          text: 'Connexion Garmin validee et stockee.',
        });
        setStep('form');
        setEmail('');
        setPassword('');
        setMfaCode('');
        setPendingId(null);
        reload();
      } else {
        setMessage({
          kind: 'error',
          text:
            result.status === 'error' ? result.message : 'Code MFA invalide',
        });
      }
    } catch (error) {
      setMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    await apiClient.deleteCredential(id);
    reload();
  }

  async function handleConnectCookidoo() {
    setCookidooSubmitting(true);
    setCookidooMessage(null);
    try {
      const result = await apiClient.saveCookidooConnection(
        cookidooEmail,
        cookidooPassword,
        cookidooCountry,
        cookidooLanguage,
      );
      if (result.status === 'ok') {
        setCookidooMessage({
          kind: 'success',
          text: 'Connexion Cookidoo validee et stockee.',
        });
        setCookidooEmail('');
        setCookidooPassword('');
        reload();
      } else {
        setCookidooMessage({ kind: 'error', text: result.message });
      }
    } catch (error) {
      setCookidooMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setCookidooSubmitting(false);
    }
  }

  async function handleConnectHomeAssistant() {
    setHaSubmitting(true);
    setHaMessage(null);
    try {
      const result = await apiClient.saveHomeAssistantConnection(
        haBaseUrl,
        haToken,
      );
      if (result.status === 'ok') {
        setHaMessage({
          kind: 'success',
          text: 'Connexion Home Assistant validee et stockee.',
        });
        setHaBaseUrl('');
        setHaToken('');
        reload();
      } else {
        setHaMessage({ kind: 'error', text: result.message });
      }
    } catch (error) {
      setHaMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setHaSubmitting(false);
    }
  }

  async function handleConnectLogs() {
    setLogsSubmitting(true);
    setLogsMessage(null);
    try {
      const result = await apiClient.saveLogsConnection(logsBasePath);
      if (result.status === 'ok') {
        setLogsMessage({
          kind: 'success',
          text: 'Connexion logs validee et stockee.',
        });
        reload();
      } else {
        setLogsMessage({ kind: 'error', text: result.message });
      }
    } catch (error) {
      setLogsMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setLogsSubmitting(false);
    }
  }

  async function handleConnectMarkitdown() {
    setMarkitdownSubmitting(true);
    setMarkitdownMessage(null);
    try {
      const result = await apiClient.saveMarkitdownConnection();
      if (result.status === 'ok') {
        setMarkitdownMessage({
          kind: 'success',
          text: 'Connexion MarkItDown validee et stockee.',
        });
        reload();
      } else {
        setMarkitdownMessage({ kind: 'error', text: result.message });
      }
    } catch (error) {
      setMarkitdownMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setMarkitdownSubmitting(false);
    }
  }

  async function handleConnectPersonalHealth() {
    setHealthSubmitting(true);
    setHealthMessage(null);
    try {
      const result = await apiClient.savePersonalHealthConnection(healthApiKey);
      if (result.status === 'ok') {
        setHealthMessage({
          kind: 'success',
          text: 'Connexion Donnees de sante validee et stockee.',
        });
        setHealthApiKey('');
        reload();
      } else {
        setHealthMessage({ kind: 'error', text: result.message });
      }
    } catch (error) {
      setHealthMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setHealthSubmitting(false);
    }
  }

  async function handleConnectInstagram() {
    setIgSubmitting(true);
    setIgMessage(null);
    try {
      const result = await apiClient.saveInstagramConnection(
        igAccountName,
        igAccessToken,
      );
      if (result.status === 'ok') {
        setIgMessage({
          kind: 'success',
          text: 'Connexion Instagram validee et stockee.',
        });
        setIgAccountName('');
        setIgAccessToken('');
        reload();
      } else {
        setIgMessage({ kind: 'error', text: result.message });
      }
    } catch (error) {
      setIgMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setIgSubmitting(false);
    }
  }

  async function handleConnectOpenAi() {
    setOaSubmitting(true);
    setOaMessage(null);
    try {
      const result = await apiClient.saveOpenAiConnection(
        oaName,
        oaApiKey,
        oaOrganization,
      );
      if (result.status === 'ok') {
        setOaMessage({
          kind: 'success',
          text: 'Connexion OpenAI validee et stockee.',
        });
        setOaName('');
        setOaApiKey('');
        setOaOrganization('');
        reload();
      } else {
        setOaMessage({ kind: 'error', text: result.message });
      }
    } catch (error) {
      setOaMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
    } finally {
      setOaSubmitting(false);
    }
  }

  async function handleConnectYoutube() {
    setYtSubmitting(true);
    setYtMessage(null);
    try {
      const result = await apiClient.startYoutubeConnection(
        ytClientId,
        ytClientSecret,
      );
      window.location.href = result.authorizeUrl;
    } catch (error) {
      setYtMessage({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Erreur inconnue',
      });
      setYtSubmitting(false);
    }
  }

  function renderConnectedCard(label: string, credential: Credential | null) {
    if (!credential) return null;
    return (
      <div
        key={credential.id}
        className="bg-canvas border border-hairline p-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md"
      >
        <div>
          <div className="font-body-strong">{label}</div>
          <div className={`font-caption-md ${STATUS_CLASS[credential.status]}`}>
            {STATUS_LABEL[credential.status]}
          </div>
          {credential.lastError && (
            <div className="font-caption-sm text-error mt-xs">
              {credential.lastError}
            </div>
          )}
          {credential.lastTestedAt && (
            <div className="font-caption-sm text-mute mt-xs">
              Dernier test:{' '}
              {new Date(credential.lastTestedAt).toLocaleString('fr-FR')}
            </div>
          )}
        </div>
        <div className="flex items-center gap-md self-start">
          <McpCopyButton credential={credential} />
          <button
            onClick={() => void handleDelete(credential.id)}
            className="font-caption-md text-error hover:underline rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error"
          >
            Supprimer
          </button>
        </div>
      </div>
    );
  }

  return (
    <main className="max-w-xl mx-auto px-lg sm:px-xl py-xl sm:py-section flex flex-col gap-xl sm:gap-section">
      <section className="flex flex-col gap-md">
        <h2 className="font-heading-lg mb-md">Services connectes</h2>
        {createdKey && (
          <p className="font-caption-sm text-mute">
            Liens MCP generes avec la cle &quot;{createdKey.label}&quot; pour
            cette session (visible dans l&apos;onglet Cles API).
          </p>
        )}
        {garmin ||
        cookidoo ||
        homeAssistant ||
        logs ||
        personalHealth ||
        youtube ||
        markitdown ||
        instagramAccounts.length > 0 ||
        openaiConnections.length > 0 ? (
          <>
            {renderConnectedCard('Garmin Connect', garmin)}
            {renderConnectedCard('Cookidoo', cookidoo)}
            {renderConnectedCard('Home Assistant', homeAssistant)}
            {renderConnectedCard('Logs Docker', logs)}
            {renderConnectedCard('Donnees de sante', personalHealth)}
            {renderConnectedCard('YouTube', youtube)}
            {renderConnectedCard('MarkItDown', markitdown)}
            {instagramAccounts.map((credential) =>
              renderConnectedCard(
                `Instagram: ${credential.service.slice('instagram:'.length)}`,
                credential,
              ),
            )}
            {openaiConnections.map((credential) =>
              renderConnectedCard(
                `OpenAI: ${credential.service.slice('openai:'.length)}`,
                credential,
              ),
            )}
          </>
        ) : (
          <p className="font-body-md text-mute">
            Aucun service connecte pour le moment.
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-lg">
          {garmin ? 'Mettre a jour Garmin' : 'Connecter Garmin'}
        </h2>

        {step === 'form' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleLogin();
            }}
            className="flex flex-col gap-md"
          >
            <input
              type="email"
              required
              placeholder="Email Garmin"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
            />
            <input
              type="password"
              required
              placeholder="Mot de passe Garmin"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
            <button
              type="submit"
              disabled={submitting}
              className={primaryButtonClass}
            >
              {submitting ? 'Test en cours...' : 'Tester la connexion'}
            </button>
          </form>
        )}

        {step === 'mfa' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleMfa();
            }}
            className="flex flex-col gap-md"
          >
            <p className="font-body-md text-mute">
              Garmin demande un code de verification (MFA).
            </p>
            <input
              type="text"
              required
              placeholder="Code MFA"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              className={inputClass}
            />
            <button
              type="submit"
              disabled={submitting}
              className={primaryButtonClass}
            >
              {submitting ? 'Validation...' : 'Valider le code'}
            </button>
          </form>
        )}

        {message && (
          <p
            className={`font-caption-md mt-md ${message.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {message.text}
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-xs">
          {cookidoo ? 'Mettre a jour Cookidoo' : 'Connecter Cookidoo'}
        </h2>
        <p className="font-body-md text-mute mb-lg">
          Identifiants du compte Cookidoo (Thermomix). Ils ne sont pas stockes:
          seule la session obtenue apres connexion l&apos;est, chiffree.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConnectCookidoo();
          }}
          className="flex flex-col gap-md"
        >
          <input
            type="email"
            required
            placeholder="Email Cookidoo"
            value={cookidooEmail}
            onChange={(e) => setCookidooEmail(e.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            required
            placeholder="Mot de passe Cookidoo"
            value={cookidooPassword}
            onChange={(e) => setCookidooPassword(e.target.value)}
            className={inputClass}
          />
          <select
            required
            value={cookidooCountry}
            onChange={(e) => {
              const country = e.target.value;
              setCookidooCountry(country);
              const firstLanguage = cookidooLocalizations.find(
                (l) => l.countryCode === country,
              )?.language;
              if (firstLanguage) setCookidooLanguage(firstLanguage);
            }}
            className={inputClass}
          >
            {cookidooCountries.map((country) => (
              <option key={country} value={country}>
                {country.toUpperCase()}
              </option>
            ))}
          </select>
          <select
            required
            value={cookidooLanguage}
            onChange={(e) => setCookidooLanguage(e.target.value)}
            className={inputClass}
          >
            {cookidooLanguages.map((language) => (
              <option key={language} value={language}>
                {language}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={cookidooSubmitting}
            className={primaryButtonClass}
          >
            {cookidooSubmitting ? 'Test en cours...' : 'Tester la connexion'}
          </button>
        </form>

        {cookidooMessage && (
          <p
            className={`font-caption-md mt-md ${cookidooMessage.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {cookidooMessage.text}
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-xs">
          {homeAssistant
            ? 'Mettre a jour Home Assistant'
            : 'Connecter Home Assistant'}
        </h2>
        <p className="font-body-md text-mute mb-lg">
          URL de base de ton instance HAOS (ex:
          https://mon-domicile.duckdns.org:8123 ou l&apos;URL distante Nabu
          Casa) et un jeton d&apos;acces longue duree (Profil &gt; Securite &gt;
          Jetons d&apos;acces de longue duree, dans Home Assistant).
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConnectHomeAssistant();
          }}
          className="flex flex-col gap-md"
        >
          <input
            type="url"
            required
            placeholder="URL Home Assistant (ex: https://mon-domicile.duckdns.org:8123)"
            value={haBaseUrl}
            onChange={(e) => setHaBaseUrl(e.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            required
            placeholder="Jeton d'acces longue duree"
            value={haToken}
            onChange={(e) => setHaToken(e.target.value)}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={haSubmitting}
            className={primaryButtonClass}
          >
            {haSubmitting ? 'Test en cours...' : 'Tester la connexion'}
          </button>
        </form>

        {haMessage && (
          <p
            className={`font-caption-md mt-md ${haMessage.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {haMessage.text}
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-xs">
          {logs ? 'Mettre a jour Logs Docker' : 'Connecter Logs Docker'}
        </h2>
        <p className="font-body-md text-mute mb-lg">
          Prefixe (base path) dans le bucket MinIO partage ou Vector depose les
          logs Docker (voir le repo home-monitoring). Le reste (hosts, dates)
          est decouvert automatiquement en parcourant les dossiers - aucun
          identifiant a saisir ici, le bucket est deja configure cote serveur.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConnectLogs();
          }}
          className="flex flex-col gap-md"
        >
          <input
            type="text"
            required
            placeholder="Base path (ex: logs/)"
            value={logsBasePath}
            onChange={(e) => setLogsBasePath(e.target.value)}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={logsSubmitting}
            className={primaryButtonClass}
          >
            {logsSubmitting ? 'Test en cours...' : 'Tester la connexion'}
          </button>
        </form>

        {logsMessage && (
          <p
            className={`font-caption-md mt-md ${logsMessage.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {logsMessage.text}
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-xs">MarkItDown</h2>
        <p className="font-body-md text-mute mb-lg">
          Conversion de documents/URLs (PDF, Office, images, HTML, ...) en
          Markdown. Rien a saisir - ce test verifie juste que le service est
          joignable.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConnectMarkitdown();
          }}
        >
          <button
            type="submit"
            disabled={markitdownSubmitting}
            className={primaryButtonClass}
          >
            {markitdownSubmitting ? 'Test en cours...' : 'Tester la connexion'}
          </button>
        </form>

        {markitdownMessage && (
          <p
            className={`font-caption-md mt-md ${markitdownMessage.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {markitdownMessage.text}
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-xs">
          {personalHealth
            ? 'Mettre a jour Donnees de sante'
            : 'Connecter Donnees de sante'}
        </h2>
        <p className="font-body-md text-mute mb-lg">
          Cle API issue de{' '}
          <a
            href="https://health.sloboda.fr"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            health.sloboda.fr
          </a>{' '}
          (genere-la depuis ton compte sur ce service, section cles API), pour
          relier ton compte remote-mcps a tes donnees Apple Health.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConnectPersonalHealth();
          }}
          className="flex flex-col gap-md"
        >
          <input
            type="password"
            required
            placeholder="Cle API health.sloboda.fr"
            value={healthApiKey}
            onChange={(e) => setHealthApiKey(e.target.value)}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={healthSubmitting}
            className={primaryButtonClass}
          >
            {healthSubmitting ? 'Test en cours...' : 'Tester la connexion'}
          </button>
        </form>

        {healthMessage && (
          <p
            className={`font-caption-md mt-md ${healthMessage.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {healthMessage.text}
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-xs">
          {youtube ? 'Mettre a jour YouTube' : 'Connecter YouTube'}
        </h2>
        <p className="font-body-md text-mute mb-md">
          Cree un client OAuth 2.0 (type &quot;Application Web&quot;) sur la{' '}
          <a
            href="https://console.cloud.google.com/apis/credentials"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            Google Cloud Console
          </a>
          , active les APIs &quot;YouTube Data API v3&quot; et &quot;YouTube
          Analytics API&quot;, puis ajoute cette URI de redirection autorisee:
        </p>
        <code className="block bg-soft-cloud p-md mb-lg font-caption-sm break-all">
          {window.location.origin}/api/credentials/youtube/callback
        </code>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConnectYoutube();
          }}
          className="flex flex-col gap-md"
        >
          <input
            type="text"
            required
            placeholder="Client ID"
            value={ytClientId}
            onChange={(e) => setYtClientId(e.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            required
            placeholder="Client Secret"
            value={ytClientSecret}
            onChange={(e) => setYtClientSecret(e.target.value)}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={ytSubmitting}
            className={primaryButtonClass}
          >
            {ytSubmitting ? 'Redirection...' : 'Continuer avec Google'}
          </button>
        </form>

        {ytMessage && (
          <p
            className={`font-caption-md mt-md ${ytMessage.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {ytMessage.text}
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-xs">Connecter Instagram</h2>
        <p className="font-body-md text-mute mb-lg">
          Un compte pro Instagram (business/creator) relie a une Page Facebook,
          et un jeton d&apos;acces longue duree de cette Page (Graph API Meta).
          Plusieurs comptes peuvent etre connectes: choisis un nom court pour
          chacun (lettres/chiffres/points/underscores), il sera utilise dans
          l&apos;URL MCP correspondante.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConnectInstagram();
          }}
          className="flex flex-col gap-md"
        >
          <input
            type="text"
            required
            pattern="[a-zA-Z0-9_.]{1,64}"
            placeholder="Nom du compte (ex: perso)"
            value={igAccountName}
            onChange={(e) => setIgAccountName(e.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            required
            placeholder="Jeton d'acces longue duree (Page access token)"
            value={igAccessToken}
            onChange={(e) => setIgAccessToken(e.target.value)}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={igSubmitting}
            className={primaryButtonClass}
          >
            {igSubmitting ? 'Test en cours...' : 'Tester la connexion'}
          </button>
        </form>

        {igMessage && (
          <p
            className={`font-caption-md mt-md ${igMessage.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {igMessage.text}
          </p>
        )}
      </section>

      <section className="bg-canvas border border-hairline p-xl">
        <h2 className="font-heading-lg mb-xs">Connecter OpenAI</h2>
        <p className="font-body-md text-mute mb-lg">
          Une cle API OpenAI (platform.openai.com, section API keys). Plusieurs
          cles peuvent etre connectees: choisis un nom court pour chacune
          (lettres/chiffres/points/underscores), il sera utilise dans l&apos;URL
          MCP correspondante. L&apos;organisation est optionnelle, seulement
          necessaire si le compte appartient a plusieurs organisations.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConnectOpenAi();
          }}
          className="flex flex-col gap-md"
        >
          <input
            type="text"
            required
            pattern="[a-zA-Z0-9_.]{1,64}"
            placeholder="Nom de la connexion (ex: perso)"
            value={oaName}
            onChange={(e) => setOaName(e.target.value)}
            className={inputClass}
          />
          <input
            type="password"
            required
            placeholder="Cle API OpenAI (sk-...)"
            value={oaApiKey}
            onChange={(e) => setOaApiKey(e.target.value)}
            className={inputClass}
          />
          <input
            type="text"
            placeholder="Organisation (optionnel, org-...)"
            value={oaOrganization}
            onChange={(e) => setOaOrganization(e.target.value)}
            className={inputClass}
          />
          <button
            type="submit"
            disabled={oaSubmitting}
            className={primaryButtonClass}
          >
            {oaSubmitting ? 'Test en cours...' : 'Tester la connexion'}
          </button>
        </form>

        {oaMessage && (
          <p
            className={`font-caption-md mt-md ${oaMessage.kind === 'success' ? 'text-success' : 'text-error'}`}
          >
            {oaMessage.text}
          </p>
        )}
      </section>
    </main>
  );
}
