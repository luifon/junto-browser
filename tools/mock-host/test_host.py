import io
import json
import pathlib
import unittest

import host
import install


class FramingTest(unittest.TestCase):
    def test_a_written_message_reads_back(self):
        stream = io.BytesIO()
        host.write_message(stream, {"kind": "hello", "version": 1})
        stream.seek(0)
        self.assertEqual(host.read_message(stream), {"kind": "hello", "version": 1})

    def test_a_short_stream_ends_the_reading(self):
        self.assertIsNone(host.read_message(io.BytesIO(b"\x05\x00")))
        self.assertIsNone(host.read_message(io.BytesIO(b"\x05\x00\x00\x00{}")))


class HostTest(unittest.TestCase):
    def setUp(self):
        self.sent = []
        self.host = host.Host(self.sent.append, lambda direction, message: None)

    def test_the_host_says_hello_and_asks_for_a_tab_after_the_answer(self):
        self.host.start()
        self.host.receive({"kind": "hello", "version": 2})
        self.assertEqual(
            self.sent,
            [
                {"kind": "hello", "version": 2},
                {"kind": "choose", "request": 1, "frameRate": 30, "limit": None},
            ],
        )

    def test_no_choice_without_the_wish_or_with_another_version(self):
        quiet = host.Host(self.sent.append, lambda direction, message: None, choose=False)
        quiet.receive({"kind": "hello", "version": 2})
        self.host.receive({"kind": "hello", "version": 1})
        self.assertEqual(self.sent, [])

    def test_other_messages_get_no_answer(self):
        self.host.receive({"kind": "offer", "request": 1, "share": "s", "sdp": "v=0", "sound": True})
        self.host.receive({"kind": "refused", "request": 1, "reason": "cancelled", "detail": None})
        self.host.receive("not an object")
        self.assertEqual(self.sent, [])


class InstallTest(unittest.TestCase):
    def test_the_manifest_names_the_host_and_the_extension(self):
        result = install.manifest(pathlib.Path("/opt/host.py"), "a" * 32)
        self.assertEqual(result["name"], "junto.browser")
        self.assertEqual(result["type"], "stdio")
        self.assertEqual(result["allowed_origins"], [f"chrome-extension://{'a' * 32}/"])

    def test_the_development_identifier_is_that_of_the_key_of_the_manifest(self):
        root = pathlib.Path(__file__).resolve().parents[2]
        key = json.loads((root / "src" / "manifest.json").read_text(encoding="utf-8"))["key"]
        self.assertEqual(install.identifier_of_key(key), install.EXTENSION_ID)

    def test_the_folder_of_chrome_on_each_system(self):
        home = pathlib.Path("/home/example")
        self.assertEqual(
            install.chrome_folder("linux", home),
            home / ".config" / "google-chrome" / "NativeMessagingHosts",
        )
        self.assertTrue(str(install.chrome_folder("darwin", home)).endswith("Chrome/NativeMessagingHosts"))
        self.assertIsNone(install.chrome_folder("win32", home))


if __name__ == "__main__":
    unittest.main()
