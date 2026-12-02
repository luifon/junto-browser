# Junto for Chrome

A Chrome extension that lets the [Junto](https://github.com/luifon/junto) desktop client share one browser tab in a call, with the picture and the sound of that tab only.

Junto is a self-hosted application for team chat, voice and video calls, and screen sharing. Its desktop client can share a screen, a window or an application, with the sound of the system or of one application. A browser plays the sound of all its tabs through one application, and only the browser itself can capture one tab. The person opens the Browser tab of the share dialog of Junto and presses Share; Junto asks the extension, which opens the picker of Chrome with the open tabs, and sends the chosen tab to Junto over a WebRTC connection on the same computer (ADR 0001). The extension is for Chrome only.

**Status:** the capture, the connection to the client and its errors are built and tested; the Junto client has the native messaging host and the Browser tab of its share dialog (Junto issue #26). Not published in the Chrome Web Store yet. `docs/plan.md` lists what is open.

## Documents

- `docs/adr/0001-the-extension-is-a-share-source-of-the-client.md`: the design and its reasons.
- `docs/plan.md`: the work in order, what "done" means for each step, and the open decisions.
- `docs/protocol.md`: the messages between the extension and the client.
- `CONTRIBUTING.md`: how to contribute, the contributor licence agreement, the checks.
- `AGENTS.md`: the layout and what to read first, for a person or a coding agent.

## Build and test

Node.js 24 or newer, and Python 3 for the mock host.

```sh
npm ci
npm run check   # the type check
npm test        # the unit tests
npm run build   # writes the unpacked extension to dist/
```

Load it in Chrome: open `chrome://extensions`, turn on "Developer mode", press "Load unpacked" and choose `dist/`. The fixed key of the manifest gives it the identifier `lfjnokfeiegidolffmggbkbdegnmlmgf`, which the Junto client allows (ADR 0001).

## Check it in Chrome

`tools/chrome-check/check.mjs` runs `dist/` in Chrome with a stand-in of the client and checks the picker, the offer with picture and sound, the end when the tab closes, and the refusals `busy` and `not-a-tab`. It needs a display and Chrome 120 or later:

```sh
npm run build
CHROME=/opt/google/chrome/chrome xvfb-run -a node tools/chrome-check/check.mjs
```

The window case needs a window of another program on that display, named by `CHECK_WINDOW_TITLE`; without it the case is skipped. Under Xvfb without a window manager, the window must carry the property `WM_STATE` (for example `xprop -id <window> -f WM_STATE 32c -set WM_STATE 1,0`), which the window list of Chrome requires. `CHROME_NO_SANDBOX=1` starts Chrome without its sandbox, for a container.

## Develop without the Junto client

`tools/mock-host/` is a stand-in for the Junto native messaging host. It sends the hello of a client, asks for a tab once the extension answers, and writes every message to a log file. See `tools/mock-host/README.md`.

## Licence

Apache License 2.0, as Junto. A contribution is accepted under the contributor licence agreement of Junto (`CONTRIBUTING.md`).
