import type { EndReason, FromClient, FromExtension, RefusalReason } from "./protocol";

export const PICTURE_BITRATE = 20_000_000;

export interface Media {
  getDisplayMedia(options: DisplayMediaStreamOptions): Promise<MediaStream>;
  createPeerConnection(): RTCPeerConnection;
  newShareId(): string;
}

interface Share {
  request: number;
  offered: boolean;
  connection: RTCPeerConnection;
  stream: MediaStream;
}

/** A request whose picker is open. `wanted` is false once its client cancelled it or went. */
interface Choosing {
  request: number;
  wanted: boolean;
}

type Choose = Extract<FromClient, { kind: "choose" }>;

export function displayOptions(message: Choose): DisplayMediaStreamOptions {
  const video: MediaTrackConstraints & { displaySurface: string } = {
    displaySurface: "browser",
    frameRate: { ideal: message.frameRate, max: message.frameRate },
  };
  if (message.limit !== null) {
    video.width = { max: message.limit.width };
    video.height = { max: message.limit.height };
  }
  const audio: MediaTrackConstraints & { suppressLocalAudioPlayback: boolean } = {
    suppressLocalAudioPlayback: false,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  };
  return {
    video,
    audio,
    selfBrowserSurface: "exclude",
    monitorTypeSurfaces: "exclude",
    surfaceSwitching: "include",
    systemAudio: "exclude",
    preferCurrentTab: false,
  } as DisplayMediaStreamOptions;
}

export class Shares {
  private readonly shares = new Map<string, Share>();
  private choosing: Choosing | null = null;

  constructor(
    private readonly media: Media,
    private readonly send: (message: FromExtension) => void,
    private readonly idle: () => void,
  ) {}

  count(): number {
    return this.shares.size;
  }

  async receive(message: FromClient): Promise<void> {
    switch (message.kind) {
      case "choose":
        await this.choose(message);
        return;
      case "answer":
        await this.answer(message.share, message.sdp);
        return;
      case "candidate":
        await this.candidate(message.share, message.candidate, message.mid);
        return;
      case "cancel":
        this.cancel(message.request);
        return;
      case "stop":
        this.end(message.share, "stopped", false);
        return;
      case "client-ended":
        if (this.choosing !== null) {
          this.choosing.wanted = false;
        }
        for (const share of [...this.shares.keys()]) {
          this.end(share, "stopped", false);
        }
        return;
      case "hello":
        return;
    }
  }

  private refuse(request: number, reason: RefusalReason, detail: string | null): void {
    this.send({ kind: "refused", request, reason, detail });
  }

  private async choose(message: Choose): Promise<void> {
    if (this.choosing !== null) {
      this.refuse(message.request, "busy", null);
      return;
    }
    const choosing: Choosing = { request: message.request, wanted: true };
    this.choosing = choosing;
    let stream: MediaStream;
    try {
      stream = await this.media.getDisplayMedia(displayOptions(message));
    } catch (error) {
      this.choosing = null;
      if (choosing.wanted) {
        const name = error instanceof Error ? error.name : "";
        if (name === "NotAllowedError" || name === "AbortError") {
          this.refuse(message.request, "cancelled", null);
        } else {
          this.refuse(message.request, "capture-failed", String(error));
        }
      }
      this.checkIdle();
      return;
    }
    this.choosing = null;
    if (!choosing.wanted) {
      stopTracks(stream);
      this.checkIdle();
      return;
    }
    const video = stream.getVideoTracks()[0];
    const surface = (video?.getSettings() as { displaySurface?: string } | undefined)
      ?.displaySurface;
    if (video === undefined || surface !== "browser") {
      stopTracks(stream);
      this.refuse(message.request, "not-a-tab", surface ?? null);
      this.checkIdle();
      return;
    }
    const share = this.media.newShareId();
    const connection = this.media.createPeerConnection();
    const held: Share = { request: message.request, offered: false, connection, stream };
    this.shares.set(share, held);
    video.contentHint = "detail";
    for (const track of stream.getTracks()) {
      connection.addTrack(track, stream);
      track.addEventListener("ended", () => this.end(share, "source-ended", true));
    }
    connection.addEventListener("icecandidate", (event) => {
      const found = (event as RTCPeerConnectionIceEvent).candidate;
      if (found !== null && found.candidate !== "" && this.shares.has(share)) {
        this.send({ kind: "candidate", share, candidate: found.candidate, mid: found.sdpMid });
      }
    });
    connection.addEventListener("connectionstatechange", () => {
      if (connection.connectionState === "failed") {
        this.end(share, "failed", true);
      }
    });
    try {
      const offer = await connection.createOffer();
      if (!this.shares.has(share)) {
        return;
      }
      await connection.setLocalDescription(offer);
      if (!this.shares.has(share)) {
        return;
      }
      await limitPicture(connection);
      if (!this.shares.has(share)) {
        return;
      }
      held.offered = true;
      this.send({
        kind: "offer",
        request: message.request,
        share,
        sdp: connection.localDescription?.sdp ?? offer.sdp ?? "",
        sound: stream.getAudioTracks().length > 0,
      });
    } catch (error) {
      if (!this.shares.delete(share)) {
        return;
      }
      close(held);
      this.refuse(message.request, "capture-failed", String(error));
      this.checkIdle();
    }
  }

  /** The client does not know the share of this request: its picker is open, its offer is
   *  not sent yet, or the offer and this message crossed. */
  private cancel(request: number): void {
    if (this.choosing?.request === request) {
      this.choosing.wanted = false;
    }
    for (const [share, held] of [...this.shares]) {
      if (held.request === request) {
        this.end(share, "stopped", false);
      }
    }
  }

  private async answer(share: string, sdp: string): Promise<void> {
    const held = this.shares.get(share);
    if (held === undefined) {
      return;
    }
    try {
      await held.connection.setRemoteDescription({ type: "answer", sdp });
    } catch {
      this.end(share, "failed", true);
    }
  }

  private async candidate(share: string, candidate: string, mid: string | null): Promise<void> {
    const held = this.shares.get(share);
    if (held === undefined) {
      return;
    }
    try {
      await held.connection.addIceCandidate({ candidate, sdpMid: mid });
    } catch (error) {
      console.warn("a candidate of the client was not taken", error);
    }
  }

  private end(share: string, reason: EndReason, announce: boolean): void {
    const held = this.shares.get(share);
    if (held === undefined) {
      return;
    }
    this.shares.delete(share);
    close(held);
    if (announce) {
      if (held.offered) {
        this.send({ kind: "ended", share, reason });
      } else {
        this.refuse(held.request, "capture-failed", reason);
      }
    }
    this.checkIdle();
  }

  private checkIdle(): void {
    if (this.shares.size === 0 && this.choosing === null) {
      this.idle();
    }
  }
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

function close(share: Share): void {
  stopTracks(share.stream);
  share.connection.close();
}

async function limitPicture(connection: RTCPeerConnection): Promise<void> {
  for (const sender of connection.getSenders()) {
    if (sender.track?.kind !== "video") {
      continue;
    }
    const parameters = sender.getParameters();
    for (const encoding of parameters.encodings ?? []) {
      encoding.maxBitrate = PICTURE_BITRATE;
    }
    (parameters as RTCRtpSendParameters & { degradationPreference?: string })
      .degradationPreference = "maintain-resolution";
    try {
      await sender.setParameters(parameters);
    } catch (error) {
      console.warn("the bitrate of the picture was not set", error);
    }
  }
}
