import { describe, expect, it, vi } from "vitest";
import type { FromExtension } from "../src/protocol";
import { displayOptions, PICTURE_BITRATE, Shares, type Media } from "../src/shares";

class FakeTrack extends EventTarget {
  stopped = false;
  contentHint = "";
  constructor(
    readonly kind: "audio" | "video",
    private readonly surface: string | undefined,
  ) {
    super();
  }
  getSettings(): { displaySurface?: string } {
    return this.surface === undefined ? {} : { displaySurface: this.surface };
  }
  stop(): void {
    this.stopped = true;
  }
  end(): void {
    this.dispatchEvent(new Event("ended"));
  }
}

class FakeStream {
  constructor(readonly tracks: FakeTrack[]) {}
  getTracks(): FakeTrack[] {
    return this.tracks;
  }
  getVideoTracks(): FakeTrack[] {
    return this.tracks.filter((track) => track.kind === "video");
  }
  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter((track) => track.kind === "audio");
  }
}

class FakeConnection extends EventTarget {
  closed = false;
  connectionState = "new";
  remote: RTCSessionDescriptionInit | null = null;
  candidates: RTCIceCandidateInit[] = [];
  localDescription: { sdp: string } | null = null;
  readonly encodings: { maxBitrate?: number }[] = [{}];
  readonly senders: { track: FakeTrack }[] = [];
  degradation: string | undefined;
  addTrack(track: FakeTrack): void {
    this.senders.push({ track });
  }
  getSenders() {
    return this.senders.map((sender) => ({
      track: sender.track,
      getParameters: () => ({ encodings: this.encodings }),
      setParameters: (parameters: { degradationPreference?: string }) => this.setParameters(parameters),
    }));
  }
  async setParameters(parameters: { degradationPreference?: string }) {
    this.degradation = parameters.degradationPreference;
  }
  async createOffer() {
    return { type: "offer", sdp: "v=0 offer" };
  }
  async setLocalDescription(offer: { sdp: string }) {
    this.localDescription = { sdp: offer.sdp };
  }
  async setRemoteDescription(answer: RTCSessionDescriptionInit) {
    if (answer.sdp === "bad") {
      throw new Error("bad answer");
    }
    this.remote = answer;
  }
  async addIceCandidate(candidate: RTCIceCandidateInit) {
    this.candidates.push(candidate);
  }
  close(): void {
    this.closed = true;
  }
  candidate(candidate: string, sdpMid: string): void {
    const event = new Event("icecandidate") as Event & { candidate: unknown };
    event.candidate = { candidate, sdpMid };
    this.dispatchEvent(event);
  }
  fail(): void {
    this.connectionState = "failed";
    this.dispatchEvent(new Event("connectionstatechange"));
  }
}

/** Holds one step of the offer of a connection until it is released or fails. */
function holding(step: "createOffer" | "setLocalDescription" | "setParameters") {
  let reach: () => void = () => {};
  let release: () => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const released = new Promise<void>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  const prepare = (connection: FakeConnection) => {
    const original = connection[step].bind(connection) as (value: never) => Promise<unknown>;
    (connection as unknown as Record<string, unknown>)[step] = async (value: never) => {
      reach();
      await released;
      return original(value);
    };
  };
  return { reached, prepare, release: () => release(), fail: (error: unknown) => fail(error) };
}

function setup(chosen: () => Promise<FakeStream>, prepare: (connection: FakeConnection) => void = () => {}) {
  const sent: FromExtension[] = [];
  const connections: FakeConnection[] = [];
  let idle = 0;
  let next = 0;
  const media: Media = {
    getDisplayMedia: vi.fn(async () => (await chosen()) as unknown as MediaStream),
    createPeerConnection: () => {
      const connection = new FakeConnection();
      prepare(connection);
      connections.push(connection);
      return connection as unknown as RTCPeerConnection;
    },
    newShareId: () => `share-${++next}`,
  };
  const shares = new Shares(media, (message) => sent.push(message), () => idle++);
  return { shares, sent, connections, media, idle: () => idle };
}

const choose = { kind: "choose", request: 7, frameRate: 30, limit: null } as const;

describe("Shares", () => {
  it("asks Chrome for one tab with its sound and no screen", () => {
    const options = displayOptions({
      kind: "choose",
      request: 1,
      frameRate: 60,
      limit: { width: 1920, height: 1080 },
    }) as Record<string, unknown>;
    expect(options.video).toEqual({
      displaySurface: "browser",
      frameRate: { ideal: 60, max: 60 },
      width: { max: 1920 },
      height: { max: 1080 },
    });
    expect(options.audio).toMatchObject({
      suppressLocalAudioPlayback: false,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
    expect(options).toMatchObject({
      selfBrowserSurface: "exclude",
      monitorTypeSurfaces: "exclude",
      systemAudio: "exclude",
    });
  });

  it("offers a chosen tab with its sound, sends its candidates and takes the answer", async () => {
    const video = new FakeTrack("video", "browser");
    const audio = new FakeTrack("audio", undefined);
    const { shares, sent, connections } = setup(async () => new FakeStream([video, audio]));
    await shares.receive(choose);
    expect(sent).toEqual([
      { kind: "offer", request: 7, share: "share-1", sdp: "v=0 offer", sound: true },
    ]);
    const connection = connections[0]!;
    expect(connection.senders.map((sender) => sender.track.kind)).toEqual(["video", "audio"]);
    expect(connection.encodings[0]!.maxBitrate).toBe(PICTURE_BITRATE);
    expect(connection.degradation).toBe("maintain-resolution");
    expect(video.contentHint).toBe("detail");
    connection.candidate("candidate:1 1 udp 1 127.0.0.1 5000 typ host", "0");
    connection.candidate("", "0");
    expect(sent[1]).toEqual({
      kind: "candidate",
      share: "share-1",
      candidate: "candidate:1 1 udp 1 127.0.0.1 5000 typ host",
      mid: "0",
    });
    expect(sent).toHaveLength(2);
    await shares.receive({ kind: "answer", share: "share-1", sdp: "v=0 answer" });
    expect(connection.remote).toEqual({ type: "answer", sdp: "v=0 answer" });
    await shares.receive({ kind: "candidate", share: "share-1", candidate: "c", mid: "1" });
    expect(connection.candidates).toEqual([{ candidate: "c", sdpMid: "1" }]);
  });

  it("states a tab without its sound", async () => {
    const { shares, sent } = setup(async () => new FakeStream([new FakeTrack("video", "browser")]));
    await shares.receive(choose);
    expect(sent[0]).toMatchObject({ kind: "offer", sound: false });
  });

  it("refuses a window or a screen that the person chose in the picker", async () => {
    const window = new FakeTrack("video", "window");
    const { shares, sent, connections, idle } = setup(async () => new FakeStream([window]));
    await shares.receive(choose);
    expect(sent).toEqual([{ kind: "refused", request: 7, reason: "not-a-tab", detail: "window" }]);
    expect(window.stopped).toBe(true);
    expect(connections).toHaveLength(0);
    expect(idle()).toBe(1);
  });

  it("refuses a cancelled picker and a failed capture", async () => {
    const cancelled = setup(async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    });
    await cancelled.shares.receive(choose);
    expect(cancelled.sent).toEqual([
      { kind: "refused", request: 7, reason: "cancelled", detail: null },
    ]);
    const failed = setup(async () => {
      throw new DOMException("no source", "NotReadableError");
    });
    await failed.shares.receive(choose);
    expect(failed.sent[0]).toMatchObject({ kind: "refused", reason: "capture-failed" });
  });

  it("refuses a second choice while the picker is open", async () => {
    let open: (stream: FakeStream) => void = () => {};
    const { shares, sent } = setup(
      () => new Promise<FakeStream>((resolve) => (open = resolve)),
    );
    const first = shares.receive(choose);
    await shares.receive({ ...choose, request: 8 });
    expect(sent).toEqual([{ kind: "refused", request: 8, reason: "busy", detail: null }]);
    open(new FakeStream([new FakeTrack("video", "browser")]));
    await first;
    expect(sent[1]).toMatchObject({ kind: "offer", request: 7 });
  });

  it("offers nothing for a request that the client cancelled while the picker was open", async () => {
    let open: (stream: FakeStream) => void = () => {};
    const video = new FakeTrack("video", "browser");
    const { shares, sent, connections, idle } = setup(
      () => new Promise<FakeStream>((resolve) => (open = resolve)),
    );
    const choosing = shares.receive(choose);
    await shares.receive({ kind: "cancel", request: 99 });
    await shares.receive({ kind: "cancel", request: 7 });
    open(new FakeStream([video]));
    await choosing;
    expect(sent).toEqual([]);
    expect(video.stopped).toBe(true);
    expect(connections).toHaveLength(0);
    expect(idle()).toBe(1);
  });

  it("ends a pending choice when the client goes, and a new client with the same number gets no offer of it", async () => {
    let open: (stream: FakeStream) => void = () => {};
    const video = new FakeTrack("video", "browser");
    const { shares, sent, connections, idle } = setup(
      () => new Promise<FakeStream>((resolve) => (open = resolve)),
    );
    const choosing = shares.receive(choose);
    await shares.receive({ kind: "client-ended" });
    await shares.receive(choose);
    expect(sent).toEqual([{ kind: "refused", request: 7, reason: "busy", detail: null }]);
    open(new FakeStream([video]));
    await choosing;
    expect(sent).toHaveLength(1);
    expect(video.stopped).toBe(true);
    expect(connections).toHaveLength(0);
    expect(shares.count()).toBe(0);
    expect(idle()).toBe(1);
  });

  it("stops the tab of a client that went while the picker was open", async () => {
    let open: (stream: FakeStream) => void = () => {};
    const tracks = [new FakeTrack("video", "browser"), new FakeTrack("audio", undefined)];
    const { shares, sent, connections, idle } = setup(
      () => new Promise<FakeStream>((resolve) => (open = resolve)),
    );
    const choosing = shares.receive(choose);
    await shares.receive({ kind: "client-ended" });
    open(new FakeStream(tracks));
    await choosing;
    expect(sent).toEqual([]);
    expect(tracks.every((track) => track.stopped)).toBe(true);
    expect(connections).toHaveLength(0);
    expect(idle()).toBe(1);
  });

  it("tells nothing of a picker that closes after its client went", async () => {
    let refuse: (error: unknown) => void = () => {};
    const { shares, sent, idle } = setup(
      () => new Promise<FakeStream>((_, reject) => (refuse = reject)),
    );
    const choosing = shares.receive(choose);
    await shares.receive({ kind: "client-ended" });
    refuse(new DOMException("Permission denied", "NotAllowedError"));
    await choosing;
    expect(sent).toEqual([]);
    expect(idle()).toBe(1);
  });

  for (const step of ["createOffer", "setLocalDescription", "setParameters"] as const) {
    for (const message of [{ kind: "cancel", request: 7 }, { kind: "client-ended" }] as const) {
      it(`stops the chosen tab on ${message.kind} while ${step} is pending`, async () => {
        const tracks = [new FakeTrack("video", "browser"), new FakeTrack("audio", undefined)];
        const held = holding(step);
        const { shares, sent, connections, idle } = setup(async () => new FakeStream(tracks), held.prepare);
        const choosing = shares.receive(choose);
        await held.reached;
        await shares.receive(message);
        expect(tracks.every((track) => track.stopped)).toBe(true);
        expect(connections[0]!.closed).toBe(true);
        held.release();
        await choosing;
        expect(sent).toEqual([]);
        expect(shares.count()).toBe(0);
        expect(idle()).toBe(1);
      });
    }
  }

  it("refuses nothing when an offer fails because its request was cancelled", async () => {
    const held = holding("createOffer");
    const { shares, sent, idle } = setup(
      async () => new FakeStream([new FakeTrack("video", "browser")]),
      held.prepare,
    );
    const choosing = shares.receive(choose);
    await held.reached;
    await shares.receive({ kind: "cancel", request: 7 });
    held.fail(new DOMException("closed", "InvalidStateError"));
    await choosing;
    expect(sent).toEqual([]);
    expect(idle()).toBe(1);
  });

  it("refuses a request whose tab ends before its offer is sent", async () => {
    const video = new FakeTrack("video", "browser");
    const held = holding("createOffer");
    const { shares, sent, connections, idle } = setup(async () => new FakeStream([video]), held.prepare);
    const choosing = shares.receive(choose);
    await held.reached;
    video.end();
    held.release();
    await choosing;
    expect(sent).toEqual([
      { kind: "refused", request: 7, reason: "capture-failed", detail: "source-ended" },
    ]);
    expect(connections[0]!.closed).toBe(true);
    expect(idle()).toBe(1);
  });

  it("ends a share whose offer was sent before the cancel of its request arrived", async () => {
    const tracks = [new FakeTrack("video", "browser"), new FakeTrack("audio", undefined)];
    const other = new FakeTrack("video", "browser");
    const streams = [new FakeStream([other]), new FakeStream(tracks)];
    const { shares, sent, connections, idle } = setup(async () => streams.shift()!);
    await shares.receive({ ...choose, request: 6 });
    await shares.receive(choose);
    expect(sent.at(-1)).toMatchObject({ kind: "offer", request: 7 });
    const before = sent.length;
    await shares.receive({ kind: "cancel", request: 7 });
    expect(tracks.every((track) => track.stopped)).toBe(true);
    expect(connections[1]!.closed).toBe(true);
    expect(sent).toHaveLength(before);
    expect(other.stopped).toBe(false);
    expect(shares.count()).toBe(1);
    await shares.receive({ kind: "cancel", request: 6 });
    expect(other.stopped).toBe(true);
    expect(idle()).toBe(1);
  });

  it("ends a share when the tab ends, when the client stops it and when the client goes", async () => {
    const tracks = [new FakeTrack("video", "browser"), new FakeTrack("video", "browser"), new FakeTrack("video", "browser")];
    let index = 0;
    const { shares, sent, connections, idle } = setup(async () => new FakeStream([tracks[index++]!]));
    await shares.receive(choose);
    await shares.receive({ ...choose, request: 8 });
    await shares.receive({ ...choose, request: 9 });
    expect(shares.count()).toBe(3);

    tracks[0]!.end();
    expect(sent.at(-1)).toEqual({ kind: "ended", share: "share-1", reason: "source-ended" });
    expect(connections[0]!.closed).toBe(true);

    const before = sent.length;
    await shares.receive({ kind: "stop", share: "share-2" });
    expect(sent).toHaveLength(before);
    expect(tracks[1]!.stopped).toBe(true);
    expect(connections[1]!.closed).toBe(true);
    expect(idle()).toBe(0);

    await shares.receive({ kind: "client-ended" });
    expect(sent).toHaveLength(before);
    expect(connections[2]!.closed).toBe(true);
    expect(shares.count()).toBe(0);
    expect(idle()).toBe(1);
  });

  it("ends a share whose connection fails or whose answer is refused", async () => {
    const { shares, sent, connections } = setup(
      async () => new FakeStream([new FakeTrack("video", "browser")]),
    );
    await shares.receive(choose);
    await shares.receive({ ...choose, request: 8 });
    connections[0]!.fail();
    expect(sent.at(-1)).toEqual({ kind: "ended", share: "share-1", reason: "failed" });
    await shares.receive({ kind: "answer", share: "share-2", sdp: "bad" });
    expect(sent.at(-1)).toEqual({ kind: "ended", share: "share-2", reason: "failed" });
    expect(shares.count()).toBe(0);
  });
});
