#!/usr/bin/env python3
"""Installs the manifest of the mock host for Chrome of the current user.

Usage: python3 tools/mock-host/install.py [--folder <folder>] [<extension identifier>]

The identifier is that of the development key of src/manifest.json unless another one is given.
On macOS and Linux the manifest is written to the folder that Chrome reads, or to the folder that
--folder names (for example <user data directory>/NativeMessagingHosts of a test profile). On
Windows the manifest is written next to this script, and the script prints the registry command
that names it.
"""

import base64
import hashlib
import json
import os
import pathlib
import stat
import sys

HOST_NAME = "junto.browser"
EXTENSION_ID = "lfjnokfeiegidolffmggbkbdegnmlmgf"


def identifier_of_key(key):
    digest = hashlib.sha256(base64.b64decode(key)).hexdigest()[:32]
    return "".join(chr(ord("a") + int(character, 16)) for character in digest)


def manifest(host_path, extension_id):
    return {
        "name": HOST_NAME,
        "description": "Stand-in for the Junto native messaging host",
        "path": str(host_path),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{extension_id}/"],
    }


def chrome_folder(platform, home):
    if platform == "darwin":
        return home / "Library" / "Application Support" / "Google" / "Chrome" / "NativeMessagingHosts"
    if platform.startswith("linux"):
        return home / ".config" / "google-chrome" / "NativeMessagingHosts"
    return None


def main():
    arguments = sys.argv[1:]
    folder = None
    if arguments[:1] == ["--folder"] and len(arguments) >= 2:
        folder = pathlib.Path(arguments[1])
        arguments = arguments[2:]
    if len(arguments) > 1 or (arguments and (not arguments[0].isalpha() or len(arguments[0]) != 32)):
        print(__doc__)
        sys.exit(2)
    extension_id = arguments[0] if arguments else EXTENSION_ID
    here = pathlib.Path(__file__).resolve().parent
    host = here / "host.py"
    if sys.platform == "win32" and folder is None:
        wrapper = here / "host.bat"
        wrapper.write_text(f'@echo off\r\npython "{host}" %*\r\n', encoding="utf-8")
        target = here / f"{HOST_NAME}.json"
        target.write_text(json.dumps(manifest(wrapper, extension_id), indent=2), encoding="utf-8")
        print("Run:")
        print(f'  reg add "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\{HOST_NAME}" /ve /t REG_SZ /d "{target}" /f')
        return
    host.chmod(host.stat().st_mode | stat.S_IXUSR)
    folder = folder or chrome_folder(sys.platform, pathlib.Path.home())
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"{HOST_NAME}.json"
    target.write_text(json.dumps(manifest(host, extension_id), indent=2), encoding="utf-8")
    print(f"Wrote {target}")


if __name__ == "__main__":
    main()
