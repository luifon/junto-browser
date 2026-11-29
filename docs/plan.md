# Plan

The work in order. Each step ends with its tests passing and, where it decides something, an ADR.

## Done

1. **Capture a tab on a request of the client.** The offscreen document calls `getDisplayMedia`, and Chrome shows its picker (ADR 0001, which records why `tabCapture` and `chooseDesktopMedia` cannot serve a request of the client).
2. **The native messaging connection.** One port to the host, opened again by an alarm while it is closed; every message checked by `readFromClient`.
3. **The WebRTC connection to the client.** An offer per share, the answer and the candidates through the host; the picture at the share quality of the client and up to 20 Mbit/s, the sound as Opus.
4. **Errors and limits.** `cancelled`, `not-a-tab`, `busy` and `capture-failed`, `cancel` of a request whose picker is open; the ends `source-ended` and `failed`. Unit tests (`tests/`) and the Chrome check (`tools/chrome-check/`).
5. **The Junto side** (the Junto repository, its issue #26): the host `junto-browser-host` in every client package and its manifest, the local link between the host and the client, the share source of a tab in the media engine, and the Browser tab of the share dialog (Junto ADR 0737 and ADR 0738).

## Open

- **Publication** in the Chrome Web Store: the maintainer decides when and under which account. Its identifier is then added to the allowed origins of the host in Junto.
- **The cost** of decoding the tab picture in the client and encoding it again for the call; measured as Junto ADR 0914 does.
