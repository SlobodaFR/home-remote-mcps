"""A refused session leaves one short log line; other errors keep their detail."""

import logging
import os
import unittest
from unittest import mock

import yarl
from aiohttp import web
from cookidoo_api import Cookidoo
from fastapi import HTTPException

os.environ.setdefault("COOKIDOO_CONNECTOR_SECRET", "test")

from app import data, main  # noqa: E402,F401  (main installs the log filter)


class Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__(logging.DEBUG)
        self.lines: list[tuple[str, int, str]] = []

    def emit(self, record: logging.LogRecord) -> None:
        if record.name.startswith(("cookidoo_api", "app")):
            self.lines.append((record.name, record.levelno, record.getMessage()))


class RefusedSessionLogs(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.status = 401

        async def answer(_request: web.Request) -> web.Response:
            return web.Response(
                status=self.status, text="secret-body", content_type="text/plain"
            )

        app = web.Application()
        app.router.add_route("*", "/{tail:.*}", answer)
        self.runner = web.AppRunner(app)
        await self.runner.setup()
        await web.TCPSite(self.runner, "127.0.0.1", 0).start()
        base = f"http://127.0.0.1:{self.runner.addresses[0][1]}"
        patch = mock.patch(
            "cookidoo_api.Cookidoo.api_endpoint",
            new_callable=mock.PropertyMock,
            return_value=yarl.URL(base),
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.localization = {
            "countryCode": "fr",
            "language": "fr-FR",
            "url": f"{base}/foundation/fr-FR",
        }
        self.capture = Capture()
        logging.getLogger().addHandler(self.capture)
        self.addCleanup(logging.getLogger().removeHandler, self.capture)

    async def asyncTearDown(self) -> None:
        await self.runner.cleanup()

    async def get_user_info(self) -> HTTPException:
        async def call(client: Cookidoo) -> object:
            return await client.get_user_info()

        with self.assertRaises(HTTPException) as caught:
            await data.with_cookies([], self.localization, call)
        return caught.exception

    async def test_refused_session_is_one_short_line(self) -> None:
        error = await self.get_user_info()
        self.assertEqual(error.status_code, 401)
        self.assertEqual(len(self.capture.lines), 1, self.capture.lines)
        _name, _level, text = self.capture.lines[0]
        self.assertEqual(text, "Cookidoo session refused")
        self.assertNotIn("Traceback", text)
        self.assertNotIn("Exception", text)
        self.assertNotIn("secret-body", text)

    async def test_other_errors_keep_the_library_detail(self) -> None:
        self.status = 500
        await self.get_user_info()
        texts = [text for _n, level, text in self.capture.lines if level == logging.DEBUG]
        self.assertTrue(any("[500]" in text and "secret-body" in text for text in texts))


if __name__ == "__main__":
    unittest.main()
