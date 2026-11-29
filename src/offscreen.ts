import { readFromClient, type FromExtension } from "./protocol";
import { Shares } from "./shares";

function toBackground(message: FromExtension | { kind: "idle" }): void {
  void chrome.runtime.sendMessage({ target: "background", message });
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
  const envelope = value as { target?: unknown; message?: unknown };
  if (envelope.target !== "offscreen") {
    return false;
  }
  const message = readFromClient(envelope.message);
  if (message !== null) {
    void shares.receive(message);
  }
  return false;
});
