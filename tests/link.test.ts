import { describe, expect, it } from "vitest";
import { Link, type HostPort } from "../src/link";
import { PROTOCOL_VERSION, type FromClient } from "../src/protocol";

class FakePort implements HostPort {
  posted: unknown[] = [];
  private readonly messages: ((message: unknown) => void)[] = [];
  private readonly disconnects: (() => void)[] = [];
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
  onMessage = { addListener: (listener: (message: unknown) => void) => this.messages.push(listener) };
  onDisconnect = { addListener: (listener: () => void) => this.disconnects.push(listener) };
  deliver(message: unknown): void {
    for (const listener of this.messages) {
      listener(message);
    }
  }
  disconnect(): void {
    for (const listener of this.disconnects) {
      listener();
    }
  }
}

function setup() {
  const ports: FakePort[] = [];
  const offscreen: FromClient[] = [];
  const clients: string[] = [];
  let next = 0;
  let deliver: (message: FromClient) => Promise<void> = async () => {};
  const events: string[] = [];
  const link = new Link({
    connectNative: () => {
      const port = new FakePort();
      ports.push(port);
      return port;
    },
    newClientId: () => `client-${++next}`,
    toOffscreen: async (message, client) => {
      await deliver(message);
      offscreen.push(message);
      clients.push(client);
    },
    closeOffscreen: async () => {
      events.push("close");
    },
    retryLater: () => events.push("retry"),
    connected: () => events.push("connected"),
  });
  return {
    link,
    ports,
    offscreen,
    clients,
    events,
    delivering: (how: (message: FromClient) => Promise<void>) => (deliver = how),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Link", () => {
  it("answers the hello of the client and passes its messages to the offscreen document", async () => {
    const { link, ports, offscreen } = setup();
    link.connect();
    link.connect();
    expect(ports).toHaveLength(1);
    ports[0]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    expect(ports[0]!.posted).toEqual([{ kind: "hello", version: PROTOCOL_VERSION }]);
    ports[0]!.deliver({ kind: "choose", request: 1, frameRate: 30, limit: null });
    ports[0]!.deliver({ kind: "nonsense" });
    await settle();
    expect(offscreen).toEqual([{ kind: "choose", request: 1, frameRate: 30, limit: null }]);
  });

  it("refuses a choice of a client of another protocol version", async () => {
    const { link, ports, offscreen } = setup();
    link.connect();
    ports[0]!.deliver({ kind: "hello", version: 1 });
    ports[0]!.deliver({ kind: "choose", request: 3, frameRate: 30, limit: null });
    await settle();
    expect(offscreen).toEqual([]);
    expect(ports[0]!.posted[1]).toMatchObject({
      kind: "refused",
      request: 3,
      reason: "capture-failed",
    });
  });

  it("ends the shares when the client or the host goes, and connects again later", async () => {
    const { link, ports, offscreen, events } = setup();
    link.connect();
    ports[0]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    ports[0]!.deliver({ kind: "client-ended" });
    await settle();
    expect(offscreen).toEqual([{ kind: "client-ended" }]);
    ports[0]!.deliver({ kind: "choose", request: 2, frameRate: 30, limit: null });
    await settle();
    expect(offscreen).toHaveLength(1);

    ports[0]!.disconnect();
    await settle();
    expect(link.isConnected()).toBe(false);
    expect(offscreen.at(-1)).toEqual({ kind: "client-ended" });
    expect(events).toEqual(["connected", "retry"]);
    link.connect();
    expect(ports).toHaveLength(2);
    expect(events.at(-1)).toBe("connected");
  });

  it("passes the messages of the offscreen document to the host and closes it when idle", async () => {
    const { link, ports, offscreen, clients, events } = setup();
    link.connect();
    ports[0]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    ports[0]!.deliver({ kind: "stop", share: "s" });
    await settle();
    expect(offscreen).toHaveLength(1);
    link.fromOffscreen({ kind: "ended", share: "s", reason: "source-ended" }, clients[0]!);
    expect(ports[0]!.posted.at(-1)).toEqual({ kind: "ended", share: "s", reason: "source-ended" });
    link.fromOffscreen({ kind: "idle" }, clients[0]!);
    await settle();
    expect(events).toContain("close");
  });

  it("passes a message that was sent for an earlier client to nobody", async () => {
    const { link, ports, clients } = setup();
    link.connect();
    ports[0]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    ports[0]!.deliver({ kind: "choose", request: 1, frameRate: 30, limit: null });
    ports[0]!.deliver({ kind: "client-ended" });
    ports[0]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    ports[0]!.deliver({ kind: "choose", request: 1, frameRate: 30, limit: null });
    await settle();
    const [earlier, , later] = clients;
    expect(earlier).not.toBe(later);
    const before = ports[0]!.posted.length;
    const offer = { kind: "offer", request: 1, share: "s", sdp: "v=0", sound: false } as const;
    link.fromOffscreen(offer, earlier!);
    expect(ports[0]!.posted).toHaveLength(before);
    link.fromOffscreen(offer, later!);
    expect(ports[0]!.posted.at(-1)).toEqual(offer);

    ports[0]!.disconnect();
    link.connect();
    ports[1]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    link.fromOffscreen(offer, later!);
    expect(ports[1]!.posted).toHaveLength(1);
  });

  it("delivers a cancel and the end of the client after the request that opens the document", async () => {
    const { link, ports, offscreen, delivering } = setup();
    let created: () => void = () => {};
    const creating = new Promise<void>((resolve) => (created = resolve));
    delivering((message) => (message.kind === "choose" ? creating : Promise.resolve()));
    link.connect();
    ports[0]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    ports[0]!.deliver({ kind: "choose", request: 1, frameRate: 30, limit: null });
    ports[0]!.deliver({ kind: "cancel", request: 1 });
    ports[0]!.deliver({ kind: "client-ended" });
    await settle();
    expect(offscreen).toEqual([]);
    created();
    await settle();
    expect(offscreen.map((message) => message.kind)).toEqual(["choose", "cancel", "client-ended"]);
  });

  it("keeps the document while a request has no answer, and closes it after a cancel", async () => {
    const { link, ports, clients, events } = setup();
    link.connect();
    ports[0]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    ports[0]!.deliver({ kind: "choose", request: 1, frameRate: 30, limit: null });
    await settle();
    link.fromOffscreen({ kind: "idle" }, clients[0]!);
    await settle();
    expect(events).not.toContain("close");
    ports[0]!.deliver({ kind: "cancel", request: 1 });
    await settle();
    link.fromOffscreen({ kind: "idle" }, clients[0]!);
    await settle();
    expect(events).toContain("close");
  });

  it("refuses a request that the offscreen document did not get, and delivers the next", async () => {
    const { link, ports, offscreen, delivering } = setup();
    delivering((message) =>
      message.kind === "choose" && message.request === 1
        ? Promise.reject(new Error("no document"))
        : Promise.resolve(),
    );
    link.connect();
    ports[0]!.deliver({ kind: "hello", version: PROTOCOL_VERSION });
    ports[0]!.deliver({ kind: "choose", request: 1, frameRate: 30, limit: null });
    ports[0]!.deliver({ kind: "choose", request: 2, frameRate: 30, limit: null });
    await settle();
    expect(ports[0]!.posted.at(-1)).toMatchObject({
      kind: "refused",
      request: 1,
      reason: "capture-failed",
    });
    expect(offscreen).toEqual([{ kind: "choose", request: 2, frameRate: 30, limit: null }]);
  });
});
