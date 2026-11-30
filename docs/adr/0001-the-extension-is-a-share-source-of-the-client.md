# 0001. The extension is a share source of the client

Status: accepted (2026-11-29). It replaces the scaffold of 2026-11-04, which captured a tab through `chrome.tabCapture`.

## Context

The Junto client shares a screen, a window or the windows of one application, with the sound of the system or of one application (Junto ADR 0502). A browser plays the sound of all its tabs through one application, so the client cannot share one tab with only its own sound, and it cannot share a tab that is not in front. Only the browser can capture one tab.

The person starts every share from the share dialog of Junto (Junto ADR 0738). The extension must therefore start a capture on a request of the client, which arrives through native messaging, without a press of the person in Chrome.

Chrome has three ways for an extension to capture a tab. Each was measured with Google Chrome 154 under a virtual display, the request coming from a native messaging host, with no press in Chrome:

- `chrome.tabCapture.getMediaStreamId` is allowed only for a tab on which the person invoked the extension (its button, its keyboard shortcut), as for the `activeTab` permission. It cannot start from a request of the client.
- `chrome.desktopCapture.chooseDesktopMedia(["tab", "audio"])` called in the service worker without a target tab fails with "A target tab is required when called from a service worker context." With a target tab it answers a stream identifier that only that tab can open: in the offscreen document `getUserMedia` with that identifier fails with "AbortError: Error starting tab capture", for a web tab as for a tab of an extension page. The stream would have to live in a visible tab.
- `navigator.mediaDevices.getDisplayMedia` in the offscreen document (reason `DISPLAY_MEDIA`) shows the picker of Chrome, the one that web pages get, with no press: its "Chrome Tab" list and its "Window" list (screens are excluded on request), and the switch "Share tab audio". The stream of the chosen tab, picture and sound, arrives in the offscreen document; closing the tab ends its tracks.

## Decision

The extension is one more share source of the client. It does not join the call.

- In Junto, each share belongs to the participant of the device in the media server and takes one of its slots (Junto ADR 0737, ADR 0510). The names of the tracks, the track permissions, the limit of three shares, the sound settings of a share, the watching reports and the recording all depend on this. An extension that joined the media server as a participant of its own would need changes to all of them.
- The client asks for a tab (`choose`). The offscreen document calls `getDisplayMedia` with `displaySurface: "browser"`, `selfBrowserSurface: "exclude"`, `monitorTypeSurfaces: "exclude"`, `systemAudio: "exclude"`, `surfaceSwitching: "include"`, the frame rate and the largest size of the share quality of the client, and sound without echo cancellation, noise suppression and gain control, with `suppressLocalAudioPlayback: false`, so the person still hears the tab. Chrome shows its own picker with the open tabs and their previews; the client does not list the tabs.
- Chrome cannot leave out the "Window" list of its picker. A stream whose picture is not `displaySurface: "browser"` is stopped at once and the request is refused with `not-a-tab`; the client states that a window is shared from its Window tab.
- The offscreen document sends the picture and the sound to the client over a WebRTC connection on the same computer, without servers for the connection. The picture is sent with a maximum bitrate of 20 Mbit/s and the degradation preference "maintain resolution": the connection does not leave the computer, and the client encodes the picture again for the call. The client publishes the tab as a share in a free slot, as it publishes a captured screen (Junto ADR 0737).
- The signalling of that connection (offer, answer, candidates) and the other messages go through native messaging: the service worker keeps one port to the host `junto.browser` of the Junto client. The messages are in `src/protocol.ts` and `docs/protocol.md`.
- A share ends when the client stops it, when its tab closes or the person presses "Stop sharing" in Chrome (its tracks end, reported as `source-ended`), when its connection fails, and when the client or the host goes away. Several shares can run at once, each with its own connection; one picker is open at a time, and a further request meanwhile is refused with `busy`. A page cannot close the picker of Chrome; when the client cancels a request (`cancel`) or goes away while its picker is open, the request gets no offer and the chosen stream is stopped at once. A `cancel` also ends the share of its request: the client sends it only while it knows no share, so the offer is still being made or the two messages crossed. After each asynchronous step of an offer the extension checks that the share still runs. A share that ends before its offer is sent refuses its request with `capture-failed`.
- The service worker passes the messages to the offscreen document one after the other, so that a `cancel` or the end of the client does not overtake the request that creates the document. Each client has an identifier inside the extension, new after `client-ended` and after the port closes; the offscreen document sends it with each message, and the service worker drops a message of an earlier client, because the clients use the same request numbers. The document is closed when it is idle and no request of the client is without an answer.
- The service worker opens the port at the start of the browser, when the extension is installed, and when it starts for another reason. While the port is closed, an alarm opens it again every minute: the host is missing until the Junto client is installed, and a host that ends closes the port. An open native messaging port keeps the service worker running. The offscreen document exists while a picker is open or a share runs.
- Permissions: `nativeMessaging` (the port to the host), `offscreen` (the document that holds the streams and the connections), `alarms` (opening the port again). The extension has no button and asks for no access to the pages.
- The manifest holds a fixed public key (`key`), so that an unpacked build has the stable identifier `lfjnokfeiegidolffmggbkbdegnmlmgf`, which the host manifest of the client names in `allowed_origins`. It is a development key for that stable unpacked identifier only; its private key is not in the repository and is kept with the release keys of Junto. The identifier of the Chrome Web Store is added to the allowed origins of the client when the extension is published.

## Consequences

- The person chooses the tab in the picker of Chrome, and also whether its sound is shared. The offer states whether a sound track is sent (`sound`).
- A person who chooses a window in the picker gets no share and a statement of the client.
- Chrome shows its own "sharing this tab" bar, with "Stop sharing" and "Share this tab instead"; switching the tab keeps the share.
- The check `tools/chrome-check/check.mjs` runs the built extension in Chrome with a stand-in of the client: a request opens the picker and nothing is offered while it is open, a second request is refused with `busy`, the chosen tab is offered with picture and sound and ends when it closes, and a chosen window is refused with `not-a-tab`.
- The cost of decoding the tab picture in the client and encoding it again for the call is to be measured as in Junto ADR 0914.
- Firefox gives extensions no live picture and sound of a tab, and other browsers are not in scope (the operator's decision of 2026-11-04).
