#!/usr/bin/env python3
"""A stand-in for the Junto native messaging host, for work on the extension without the client.

Chrome starts it when the extension connects. It sends the hello of a client, asks the extension
to open the picker of Chrome once the extension answers (unless JUNTO_MOCK_HOST_CHOOSE is "0"),
and writes every message to the log file named by JUNTO_MOCK_HOST_LOG (default:
junto-mock-host.log in the temporary folder of the system). It does not answer an offer.
"""

import json
import os
import struct
import sys
import tempfile
import time

PROTOCOL_VERSION = 2


def read_message(stream):
    header = stream.read(4)
    if len(header) < 4:
        return None
    (length,) = struct.unpack("<I", header)
    body = stream.read(length)
    if len(body) < length:
        return None
    return json.loads(body.decode("utf-8"))


def write_message(stream, message):
    body = json.dumps(message).encode("utf-8")
    stream.write(struct.pack("<I", len(body)) + body)
    stream.flush()


class Host:
    def __init__(self, send, log, choose=True):
        self.send = send
        self.log = log
        self.choose = choose
        self.request = 0

    def next_request(self):
        self.request += 1
        return self.request

    def start(self):
        self.out({"kind": "hello", "version": PROTOCOL_VERSION})

    def receive(self, message):
        self.log("from extension", message)
        kind = message.get("kind") if isinstance(message, dict) else None
        if kind == "hello" and message.get("version") == PROTOCOL_VERSION and self.choose:
            self.out({"kind": "choose", "request": self.next_request(), "frameRate": 30, "limit": None})

    def out(self, message):
        self.log("to extension", message)
        self.send(message)


def main():
    path = os.environ.get("JUNTO_MOCK_HOST_LOG") or os.path.join(tempfile.gettempdir(), "junto-mock-host.log")
    with open(path, "a", encoding="utf-8") as log_file:

        def log(direction, message):
            log_file.write(f"{time.strftime('%H:%M:%S')} {direction}: {json.dumps(message)}\n")
            log_file.flush()

        choose = os.environ.get("JUNTO_MOCK_HOST_CHOOSE") != "0"
        host = Host(lambda message: write_message(sys.stdout.buffer, message), log, choose)
        log("host", {"started": sys.argv[1:]})
        host.start()
        while True:
            message = read_message(sys.stdin.buffer)
            if message is None:
                log("host", {"ended": "the extension closed the connection"})
                return
            host.receive(message)


if __name__ == "__main__":
    main()
