import { PROTOCOL_VERSION, readFromClient, type FromClient, type FromExtension } from "./protocol";

export interface HostPort {
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

export interface LinkSides {
  connectNative(): HostPort;
  /** An identifier that no other client of this browser had. */
  newClientId(): string;
  toOffscreen(message: FromClient, client: string): Promise<void>;
  closeOffscreen(): Promise<void>;
  retryLater(): void;
  connected(): void;
}

export class Link {
  private port: HostPort | null = null;
  private clientVersion: number | null = null;
  private client: string;
  /** The requests of the client that the offscreen document has not answered. */
  private readonly unanswered = new Set<number>();
  /** The messages reach the offscreen document in their order, also while it is created. */
  private deliveries: Promise<void> = Promise.resolve();

  constructor(private readonly sides: LinkSides) {
    this.client = sides.newClientId();
  }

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
        this.receive(message);
      }
    });
    opened.onDisconnect.addListener(() => {
      if (this.port !== opened) {
        return;
      }
      this.port = null;
      this.clientGone();
      this.sides.retryLater();
    });
    this.sides.connected();
  }

  send(message: FromExtension): void {
    this.port?.postMessage(message);
  }

  private receive(value: unknown): void {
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
      this.clientGone();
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
    if (message.kind === "choose") {
      this.unanswered.add(message.request);
    } else if (message.kind === "cancel") {
      this.unanswered.delete(message.request);
    }
    this.deliver(message);
  }

  private clientGone(): void {
    this.clientVersion = null;
    this.unanswered.clear();
    this.deliver({ kind: "client-ended" });
    this.client = this.sides.newClientId();
  }

  private deliver(message: FromClient): void {
    const client = this.client;
    this.deliveries = this.deliveries
      .then(() => this.sides.toOffscreen(message, client))
      .catch((error: unknown) => {
        console.warn("a message did not reach the offscreen document", error);
        if (message.kind === "choose") {
          this.fromOffscreen(
            {
              kind: "refused",
              request: message.request,
              reason: "capture-failed",
              detail: String(error),
            },
            client,
          );
        }
      });
  }

  /** `client` is the identifier that the document received with its last message. A message
   *  that it sent for an earlier client reaches nobody. */
  fromOffscreen(message: FromExtension | { kind: "idle" }, client: string): void {
    if (message.kind === "idle") {
      if (this.unanswered.size > 0) {
        return;
      }
      this.deliveries = this.deliveries
        .then(() => this.sides.closeOffscreen())
        .catch((error: unknown) => {
          console.warn("the offscreen document was not closed", error);
        });
      return;
    }
    if (client !== this.client) {
      return;
    }
    if (message.kind === "offer" || message.kind === "refused") {
      this.unanswered.delete(message.request);
    }
    this.send(message);
  }
}
