# The messages between the extension and the client

The extension and the Junto client exchange JSON messages through Chrome native messaging: Chrome starts the native messaging host `junto.browser` of the Junto client, and each message on its standard input and output is a 4-byte length in native byte order (little-endian on the supported systems) followed by UTF-8 JSON of at most 1 MB from the host to the extension. The host passes the messages to the running client. `src/protocol.ts` is the reference; this file explains it.

Protocol version: 2. The client sends `hello` when it connects to the host; the extension answers with its own `hello`. The extension refuses `choose` of a client of another version with `capture-failed`, and ignores its other messages.

## From the client (through the host)

| `kind` | Fields | Meaning |
|---|---|---|
| `hello` | `version` | The client's protocol version. |
| `choose` | `request`, `frameRate`, `limit` | Asks the person to choose a tab in the picker of Chrome. `frameRate`: pictures per second; `limit`: `{ width, height }`, the largest picture, or null for the size of the tab. |
| `cancel` | `request` | The client no longer wants the tab of a `choose` and knows no share of it: while the picker is open, the tab that the person chooses is not offered; after it, also when the offer is already sent, the share of this request ends. Nothing answers a cancelled request. |
| `answer` | `share`, `sdp` | The WebRTC answer to the offer of a share. |
| `candidate` | `share`, `candidate`, `mid` | A WebRTC candidate of the client. |
| `stop` | `share` | Ends a share. |
| `client-ended` | | Sent by the host: the client went away. Every share ends, also one whose offer is not sent yet, and a tab that the person chooses in a picker that is still open is stopped at once. |

## From the extension

| `kind` | Fields | Meaning |
|---|---|---|
| `hello` | `version` | The extension's protocol version. |
| `offer` | `request`, `share`, `sdp`, `sound` | The person chose a tab: the WebRTC offer of the new share. `sound` is true when the tab's sound is sent. |
| `candidate` | `share`, `candidate`, `mid` | A WebRTC candidate of the extension. |
| `ended` | `share`, `reason` | A share ended without a `stop`: `source-ended` (the tab closed, or the person pressed "Stop sharing" in Chrome) or `failed` (the connection failed). |
| `refused` | `request`, `reason`, `detail` | A `choose` gave no share: `cancelled` (the person closed the picker), `not-a-tab` (the person chose a window; `detail` names what was chosen), `busy` (a picker is open already) or `capture-failed` (`detail` gives the error; `source-ended` or `failed` when the share ended before its offer was sent). |

`request` is a number that the client chooses; the answer carries it back. `share` is an identifier that the extension chooses for each share. A client numbers its requests from its start, so two clients can use the same number: the service worker gives each client an identifier of its own inside the extension, and an answer that the offscreen document sent for an earlier client reaches nobody.
