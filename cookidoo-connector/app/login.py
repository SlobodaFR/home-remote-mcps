import os
from typing import Any

import aiohttp
from cookidoo_api import Cookidoo, CookidooConfig, get_localization_options
from cookidoo_api.exceptions import (
    CookidooAuthException,
    CookidooConfigException,
    CookidooParseException,
    CookidooRequestException,
)

from .session import (
    localization_to_dict,
    new_cookie_tempfile_path,
    read_cookies,
)

# Statuses that mean "Cookidoo refused or failed to answer", not "wrong password".
_NOT_A_VERDICT = {403, 408, 429}


async def list_localizations(
    country: str | None, language: str | None
) -> list[dict[str, str]]:
    options = await get_localization_options(country, language)
    return [localization_to_dict(option) for option in options]


async def start_login(
    email: str, password: str, country_code: str, language: str
) -> dict[str, Any]:
    options = await get_localization_options(country_code, language)
    if not options:
        return {
            "status": "error",
            "code": "unavailable",
            "message": f"Localisation Cookidoo inconnue: {country_code}/{language}",
        }
    localization = options[0]

    cfg = CookidooConfig(localization=localization, email=email, password=password)
    # cookidoo-api raises CookidooAuthException for a wrong password, but also
    # when the login page itself answers an error, or when any step of the flow
    # fails without setting cookies. Callers that store the password must be able
    # to tell them apart: watch every status of the flow.
    statuses: list[int] = []

    async def record_status(_session: Any, _context: Any, params: Any) -> None:
        statuses.append(params.response.status)

    trace = aiohttp.TraceConfig()
    trace.on_request_redirect.append(record_status)
    trace.on_request_end.append(record_status)

    async with aiohttp.ClientSession(
        cookie_jar=aiohttp.CookieJar(unsafe=True), trace_configs=[trace]
    ) as session:
        cookidoo = Cookidoo(session, cfg)
        try:
            await cookidoo.login()
        except CookidooAuthException as err:
            if any(s >= 500 or s in _NOT_A_VERDICT for s in statuses):
                return {
                    "status": "error",
                    "code": "unavailable",
                    "message": f"Cookidoo injoignable: {err}",
                }
            return {
                "status": "error",
                "code": "invalid_credentials",
                "message": f"Identifiants Cookidoo invalides: {err}",
            }
        except (
            CookidooRequestException,
            CookidooParseException,
            CookidooConfigException,
        ) as err:
            return {
                "status": "error",
                "code": "unavailable",
                "message": f"Cookidoo injoignable: {err}",
            }

        path = new_cookie_tempfile_path()
        try:
            cookidoo.save_cookies(path)
            cookies_json = read_cookies(path)
        finally:
            os.unlink(path)

    return {
        "status": "success",
        "cookiesJson": cookies_json,
        "localization": localization_to_dict(localization),
    }
