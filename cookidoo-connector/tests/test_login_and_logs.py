"""Login error codes and what the logs may hold, against a fake Cookidoo."""

import importlib
import logging
import os
import unittest
from unittest import mock

from aiohttp import web
from cookidoo_api import CookidooLocalizationConfig
from cookidoo_api.exceptions import CookidooRequestException
from fastapi import HTTPException

os.environ.setdefault("COOKIDOO_CONNECTOR_SECRET", "test")

from app import data, login, main  # noqa: E402

FORM = '<input type="hidden" name="requestId" value="request-1">'


class FakeCookidoo:
    """The two pages of the login flow, with the statuses a test asks for."""

    def __init__(self) -> None:
        self.page_status = 200
        self.login_status = 200
        self.accept = False

    async def page(self, _request: web.Request) -> web.Response:
        return web.Response(status=self.page_status, text=FORM)

    async def submit(self, _request: web.Request) -> web.Response:
        response = web.Response(status=self.login_status, text="ok")
        if self.accept:
            response.set_cookie("_oauth2_proxy", "a")
            response.set_cookie("v-authenticated", "b")
        return response


class LoginCodes(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.fake = FakeCookidoo()
        app = web.Application()
        app.router.add_get("/{tail:.*}", self.fake.page)
        app.router.add_post("/login", self.fake.submit)
        self.runner = web.AppRunner(app)
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        port = self.runner.addresses[0][1]
        base = f"http://127.0.0.1:{port}"
        localization = CookidooLocalizationConfig(
            country_code="fr", language="fr-FR", url=f"{base}/foundation/fr-FR"
        )

        async def options(*_args: object) -> list[CookidooLocalizationConfig]:
            return [localization]

        for patch in (
            mock.patch.object(login, "get_localization_options", options),
            mock.patch("cookidoo_api.cookidoo.CIAM_LOGIN_SRV_URL", f"{base}/login"),
            mock.patch(
                "cookidoo_api.Cookidoo.api_endpoint",
                new_callable=mock.PropertyMock,
                return_value=__import__("yarl").URL(base),
            ),
        ):
            patch.start()
            self.addCleanup(patch.stop)

    async def asyncTearDown(self) -> None:
        await self.runner.cleanup()

    async def attempt(self) -> dict:
        return await login.start_login("someone@example.test", "pw", "fr", "fr-FR")

    async def test_success(self) -> None:
        self.fake.accept = True
        result = await self.attempt()
        self.assertEqual(result["status"], "success")
        self.assertTrue(result["cookiesJson"])

    async def test_wrong_password(self) -> None:
        self.assertEqual((await self.attempt())["code"], "invalid_credentials")

    async def test_login_page_down_is_not_a_wrong_password(self) -> None:
        self.fake.page_status = 503
        self.assertEqual((await self.attempt())["code"], "unavailable")

    async def test_login_service_down_is_not_a_wrong_password(self) -> None:
        for status in (500, 429, 403):
            self.fake.login_status = status
            with self.subTest(status=status):
                self.assertEqual((await self.attempt())["code"], "unavailable")


class Logs(unittest.IsolatedAsyncioTestCase):
    def tearDown(self) -> None:
        os.environ.pop("COOKIDOO_LOG_LEVEL", None)
        importlib.reload(main)

    async def failing_call(self) -> str:
        async def call(_client: object) -> None:
            raise CookidooRequestException("upstream detail")

        localization = {"countryCode": "fr", "language": "fr-FR", "url": "https://x.test"}
        with self.assertLogs("app.data", "ERROR") as logs:
            with self.assertRaises(HTTPException):
                await data.with_cookies([], localization, call)
        return "\n".join(logs.output)

    async def test_default_keeps_the_detail(self) -> None:
        importlib.reload(main)
        self.assertEqual(logging.getLogger("cookidoo_api").level, logging.DEBUG)
        self.assertIn("upstream detail", await self.failing_call())

    async def test_info_holds_no_upstream_detail(self) -> None:
        os.environ["COOKIDOO_LOG_LEVEL"] = "INFO"
        importlib.reload(main)
        self.assertEqual(logging.getLogger("cookidoo_api").level, logging.INFO)
        output = await self.failing_call()
        self.assertNotIn("upstream detail", output)
        self.assertIn("CookidooRequestException", output)


if __name__ == "__main__":
    unittest.main()
