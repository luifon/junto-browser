import { PROTOCOL_VERSION, readFromClient, type FromClient, type FromExtension } from "./protocol";

export interface HostPort {
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

export interface LinkSides {
  connectNative(): HostPort;
  toOffscreen(message: FromClient): Promise<void>;
  closeOffscreen(): Promise<void>;
  retryLater(): void;
  connected(): void;
}

export class Link {
  private port: HostPort | null = null;
  private clientVersion: number | null = null;

  constructor(private readonly sides: LinkSides) {}

  isConnected(): boolean {
    return this.port !== null;
  }

  connect(): void {
    if (this.port !== null) {
      return;
    }
    const opened = this.sides.connectNative();
    this.port = opened;
    opened.onMessage.addListener((message) => {
      if (this.port === opened) {
        void this.receive(message);
      }
    });
    opened.onDisconnect.addListener(() => {
      if (this.port !== opened) {
        return;
      }
      this.port = null;
      this.clientVersion = null;
      void this.sides.toOffscreen({ kind: "client-ended" });
      this.sides.retryLater();
    });
    this.sides.connected();
  }

  send(message: FromExtension): void {
    this.port?.postMessage(message);
  }

  async receive(value: unknown): Promise<void> {
    const message = readFromClient(value);
    if (message === null) {
      console.warn("a message of another form from the host was ignored", value);
      return;
    }
    if (message.kind === "hello") {
      this.clientVersion = message.version;
      this.send({ kind: "hello", version: PROTOCOL_VERSION });
      return;
    }
    if (message.kind === "client-ended") {
      this.clientVersion = null;
      await this.sides.toOffscreen(message);
      return;
    }
    if (this.clientVersion !== PROTOCOL_VERSION) {
      if (message.kind === "choose") {
        this.send({
          kind: "refused",
          request: message.request,
          reason: "capture-failed",
          detail: `the client speaks protocol version ${this.clientVersion ?? "none"}`,
        });
      }
      return;
    }
    await this.sides.toOffscreen(message);
  }

  fromOffscreen(message: FromExtension | { kind: "idle" }): void {
    if (message.kind === "idle") {
      void this.sides.closeOffscreen();
      return;
    }
    this.send(message);
  }
}
