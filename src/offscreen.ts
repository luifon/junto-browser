import { readFromClient, type FromExtension } from "./protocol";
import { Shares } from "./shares";

/** The client of the last message. The shares of an earlier client ended with it, so each
 *  message to the background belongs to this client. */
let client = "";

function toBackground(message: FromExtension | { kind: "idle" }): void {
  void chrome.runtime.sendMessage({ target: "background", client, message });
}

const shares = new Shares(
  {
    getDisplayMedia: (options) => navigator.mediaDevices.getDisplayMedia(options),
    createPeerConnection: () => new RTCPeerConnection({ iceServers: [] }),
    newShareId: () => crypto.randomUUID(),
  },
  toBackground,
  () => toBackground({ kind: "idle" }),
);

chrome.runtime.onMessage.addListener((value: unknown) => {
  const envelope = value as { target?: unknown; client?: string; message?: unknown };
  if (envelope.target !== "offscreen") {
    return false;
  }
  const message = readFromClient(envelope.message);
  if (message !== null) {
    client = envelope.client ?? "";
    void shares.receive(message);
  }
  return false;
});
