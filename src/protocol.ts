export const HOST_NAME = "junto.browser";
export const PROTOCOL_VERSION = 2;

export type EndReason = "stopped" | "source-ended" | "failed";
export type RefusalReason = "cancelled" | "not-a-tab" | "busy" | "capture-failed";

export interface PictureLimit {
  width: number;
  height: number;
}

export type FromClient =
  | { kind: "hello"; version: number }
  | { kind: "choose"; request: number; frameRate: number; limit: PictureLimit | null }
  | { kind: "cancel"; request: number }
  | { kind: "answer"; share: string; sdp: string }
  | { kind: "candidate"; share: string; candidate: string; mid: string | null }
  | { kind: "stop"; share: string }
  | { kind: "client-ended" };

export type FromExtension =
  | { kind: "hello"; version: number }
  | { kind: "offer"; request: number; share: string; sdp: string; sound: boolean }
  | { kind: "candidate"; share: string; candidate: string; mid: string | null }
  | { kind: "ended"; share: string; reason: EndReason }
  | { kind: "refused"; request: number; reason: RefusalReason; detail: string | null };

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositive(value: unknown): value is number {
  return isCount(value) && value > 0;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function readLimit(value: unknown): PictureLimit | null | undefined {
  if (value === null) {
    return null;
  }
  if (isFields(value) && isPositive(value.width) && isPositive(value.height)) {
    return { width: value.width, height: value.height };
  }
  return undefined;
}

export function readFromClient(value: unknown): FromClient | null {
  if (!isFields(value)) {
    return null;
  }
  switch (value.kind) {
    case "hello":
      return isCount(value.version) ? { kind: "hello", version: value.version } : null;
    case "choose": {
      const limit = readLimit(value.limit);
      return isCount(value.request) && isPositive(value.frameRate) && limit !== undefined
        ? { kind: "choose", request: value.request, frameRate: value.frameRate, limit }
        : null;
    }
    case "cancel":
      return isCount(value.request) ? { kind: "cancel", request: value.request } : null;
    case "answer":
      return isText(value.share) && isText(value.sdp)
        ? { kind: "answer", share: value.share, sdp: value.sdp }
        : null;
    case "candidate":
      return isText(value.share) &&
        typeof value.candidate === "string" &&
        (value.mid === null || typeof value.mid === "string")
        ? { kind: "candidate", share: value.share, candidate: value.candidate, mid: value.mid }
        : null;
    case "stop":
      return isText(value.share) ? { kind: "stop", share: value.share } : null;
    case "client-ended":
      return { kind: "client-ended" };
    default:
      return null;
  }
}
