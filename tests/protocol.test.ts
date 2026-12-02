import { describe, expect, it } from "vitest";
import { readFromClient } from "../src/protocol";

describe("readFromClient", () => {
  it("reads each message of the client", () => {
    expect(readFromClient({ kind: "hello", version: 2 })).toEqual({ kind: "hello", version: 2 });
    expect(readFromClient({ kind: "choose", request: 4, frameRate: 30, limit: null })).toEqual({
      kind: "choose",
      request: 4,
      frameRate: 30,
      limit: null,
    });
    expect(
      readFromClient({ kind: "choose", request: 5, frameRate: 60, limit: { width: 1920, height: 1080 } }),
    ).toEqual({ kind: "choose", request: 5, frameRate: 60, limit: { width: 1920, height: 1080 } });
    expect(readFromClient({ kind: "answer", share: "a", sdp: "v=0" })).toEqual({
      kind: "answer",
      share: "a",
      sdp: "v=0",
    });
    expect(readFromClient({ kind: "candidate", share: "a", candidate: "", mid: null })).toEqual({
      kind: "candidate",
      share: "a",
      candidate: "",
      mid: null,
    });
    expect(readFromClient({ kind: "stop", share: "a" })).toEqual({ kind: "stop", share: "a" });
    expect(readFromClient({ kind: "client-ended" })).toEqual({ kind: "client-ended" });
    expect(readFromClient({ kind: "cancel", request: 3 })).toEqual({ kind: "cancel", request: 3 });
  });

  it("refuses a message of another form", () => {
    expect(readFromClient(null)).toBeNull();
    expect(readFromClient([])).toBeNull();
    expect(readFromClient({ kind: "unknown" })).toBeNull();
    expect(readFromClient({ kind: "list-tabs", request: 1 })).toBeNull();
    expect(readFromClient({ kind: "choose", request: -1, frameRate: 30, limit: null })).toBeNull();
    expect(readFromClient({ kind: "choose", request: 1.5, frameRate: 30, limit: null })).toBeNull();
    expect(readFromClient({ kind: "choose", request: 1, frameRate: 0, limit: null })).toBeNull();
    expect(readFromClient({ kind: "choose", request: 1, frameRate: 30 })).toBeNull();
    expect(
      readFromClient({ kind: "choose", request: 1, frameRate: 30, limit: { width: 0, height: 9 } }),
    ).toBeNull();
    expect(readFromClient({ kind: "cancel", request: -2 })).toBeNull();
    expect(readFromClient({ kind: "answer", share: "", sdp: "v=0" })).toBeNull();
    expect(readFromClient({ kind: "candidate", share: "a", candidate: "", mid: 3 })).toBeNull();
  });
});
