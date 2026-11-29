# Mock host

A stand-in for the Junto native messaging host `junto.browser`, so that the extension can be developed without the Junto client. Python 3, no dependencies.

1. Build and load the extension (`README.md` of the repository).
2. Install the manifest for your user: `python3 tools/mock-host/install.py` (another identifier as its argument; `--folder <folder>` writes to another folder, such as `NativeMessagingHosts` of a test profile). On macOS and Linux this writes `junto.browser.json` to the folder that Chrome reads; on Windows it writes the manifest next to the script and prints the `reg add` command to run.
3. Restart Chrome, or reload the extension.
4. Read the log: every message in both directions, in `junto-mock-host.log` in the temporary folder of the system, or in the file that `JUNTO_MOCK_HOST_LOG` names.

What it does: it sends `hello` as a client does, and `choose` once the extension answers, so Chrome shows its picker (`JUNTO_MOCK_HOST_CHOOSE=0` leaves it out). It does not answer an `offer`; the Junto client does.

Remove it: delete `junto.browser.json` from the folder of step 2 (on Windows, `reg delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\junto.browser" /f`).
