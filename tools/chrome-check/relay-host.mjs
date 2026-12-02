#!/usr/bin/env node
import { connect } from "node:net";

const socket = connect(Number(process.env.JUNTO_CHECK_PORT), "127.0.0.1");
let input = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  input = Buffer.concat([input, chunk]);
  while (input.length >= 4) {
    const length = input.readUInt32LE(0);
    if (input.length < 4 + length) {
      break;
    }
    socket.write(input.subarray(4, 4 + length).toString("utf8") + "\n");
    input = input.subarray(4 + length);
  }
});
let lines = "";
socket.on("data", (chunk) => {
  lines += chunk.toString("utf8");
  let end;
  while ((end = lines.indexOf("\n")) >= 0) {
    const body = Buffer.from(lines.slice(0, end), "utf8");
    lines = lines.slice(end + 1);
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([header, body]));
  }
});
process.stdin.on("end", () => process.exit(0));
socket.on("close", () => process.exit(0));
