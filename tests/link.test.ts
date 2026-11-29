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
  const events: string[] = [];
  const link = new Link({
    connectNative: () => {
      const port = new FakePort();
      ports.push(port);
      return port;
    },
    toOffscreen: async (message) => {
      offscreen.push(message);
    },
    closeOffscreen: async () => {
      events.push("close");
    },
    retryLater: () => events.push("retry"),
    connected: () => events.push("connected"),
  });
  return { link, ports, offscreen, events };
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
    expect(link.isConnected()).toBe(false);
    expect(offscreen.at(-1)).toEqual({ kind: "client-ended" });
    expect(events).toEqual(["connected", "retry"]);
    link.connect();
    expect(ports).toHaveLength(2);
    expect(events.at(-1)).toBe("connected");
  });

  it("passes the messages of the offscreen document to the host and closes it when idle", () => {
    const { link, ports, events } = setup();
    link.connect();
    link.fromOffscreen({ kind: "ended", share: "s", reason: "source-ended" });
    expect(ports[0]!.posted).toEqual([{ kind: "ended", share: "s", reason: "source-ended" }]);
    link.fromOffscreen({ kind: "idle" });
    expect(events).toContain("close");
  });
});
