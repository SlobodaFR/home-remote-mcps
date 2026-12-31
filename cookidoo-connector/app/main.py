import logging
import os
from typing import Any

from fastapi import Depends, FastAPI
from pydantic import BaseModel

from . import data, login
from .security import require_internal_secret

# cookidoo-api only logs the actual failing HTTP status/response body (and
# thus the real reason a call failed, e.g. a validation error from
# Cookidoo) at DEBUG - which is silent by default, so every failure looked
# like a generic "request exception" with no way to diagnose it. Root
# logger stays at INFO; only cookidoo_api's own logger goes to DEBUG.
# That DEBUG output holds whole Cookidoo responses: a deployment that must not
# keep them sets COOKIDOO_LOG_LEVEL=INFO, which also strips the upstream detail
# from data.py's error lines.
logging.basicConfig(
    level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
)
logging.getLogger("cookidoo_api").setLevel(
    os.environ.get("COOKIDOO_LOG_LEVEL") or "DEBUG"
)

_REFUSED_SESSION_FORMATS = (
    "Exception: Cannot parse request response:\n %s",
    "Exception: Cannot %s: %s",
)


class _DropSessionRefusedLines(logging.Filter):
    """Drops the library's DEBUG lines about a 401 (the refused session).

    data.py logs one short warning for it instead: the library's own lines
    carry a full Python traceback and the response body. Matches on the
    format and args, not the rendered text; the two "Exception" formats only
    exist in the library's 401 branch. Other errors keep their DEBUG detail.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        if record.levelno != logging.DEBUG:
            return True
        if record.msg in _REFUSED_SESSION_FORMATS:
            return False
        if record.msg == "Response from %s [%s]: %s":
            args = record.args
            return not (isinstance(args, tuple) and len(args) > 1 and args[1] == 401)
        return True


# A parent logger's filters do not apply to its children's records, so the
# filter sits on the logger that emits them.
logging.getLogger("cookidoo_api.cookidoo").addFilter(_DropSessionRefusedLines())

app = FastAPI(title="cookidoo-connector", docs_url=None, redoc_url=None)


class LoginRequest(BaseModel):
    email: str
    password: str
    countryCode: str
    language: str


class LocalizationDto(BaseModel):
    countryCode: str
    language: str
    url: str


class CookiesOnlyRequest(BaseModel):
    cookiesJson: list[dict[str, Any]]
    localization: LocalizationDto


class CallRequest(CookiesOnlyRequest):
    method: str
    params: dict[str, Any] = {}


@app.post("/login", dependencies=[Depends(require_internal_secret)])
async def post_login(body: LoginRequest) -> dict[str, Any]:
    return await login.start_login(
        body.email, body.password, body.countryCode, body.language
    )


@app.get("/localizations", dependencies=[Depends(require_internal_secret)])
async def get_localizations(
    country: str | None = None, language: str | None = None
) -> list[dict[str, str]]:
    return await login.list_localizations(country, language)


@app.post("/session/check", dependencies=[Depends(require_internal_secret)])
async def post_session_check(body: CookiesOnlyRequest) -> dict[str, Any]:
    return await data.check_session(body.cookiesJson, body.localization.model_dump())


@app.post("/call", dependencies=[Depends(require_internal_secret)])
async def post_call(body: CallRequest) -> dict[str, Any]:
    return await data.call_method(
        body.cookiesJson, body.localization.model_dump(), body.method, body.params
    )


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
