// Runs the built extension (dist/) in Chrome and checks the share of a tab against a stand-in
// of the client. Usage: CHROME=<path of Chrome> node tools/chrome-check/check.mjs
// It needs a display (for example xvfb-run) and a branded Chrome or Chromium of version 120 or
// later; the extension is loaded through the DevTools protocol. CHECK_WINDOW_TITLE names a window
// of another program on that display, which the window case chooses in the picker (the picker
// does not list the windows of Chrome itself); without it that case is skipped.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSocketServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const chrome = process.env.CHROME;
const EXTENSION_ID = "lfjnokfeiegidolffmggbkbdegnmlmgf";
const TAB_TITLE = "Junto check tab";
const LIMIT = 20_000;

if (!chrome) {
  console.error("Set CHROME to the path of Chrome.");
  process.exit(2);
}

const page = `<!doctype html><title>${TAB_TITLE}</title><canvas width=640 height=360></canvas><script>
const context = document.querySelector("canvas").getContext("2d"); let step = 0;
setInterval(() => { context.fillStyle = "hsl(" + (step++ % 360) + ",80%,50%)"; context.fillRect(0, 0, 640, 360); }, 33);
const sound = new AudioContext(); const tone = sound.createOscillator(); tone.connect(sound.destination); tone.start();
</script>`;

function listen(server) {
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));
}

class Client {
  constructor() {
    this.messages = [];
    this.waiting = [];
    this.socket = null;
  }
  attach(socket) {
    this.socket = socket;
    let lines = "";
    socket.on("data", (chunk) => {
      lines += chunk.toString("utf8");
      let end;
      while ((end = lines.indexOf("\n")) >= 0) {
        const message = JSON.parse(lines.slice(0, end));
        lines = lines.slice(end + 1);
        this.messages.push(message);
        for (const wait of [...this.waiting]) {
          wait();
        }
      }
    });
    for (const wait of [...this.waiting]) {
      wait();
    }
  }
  send(message) {
    this.socket.write(JSON.stringify(message) + "\n");
  }
  next(test, what) {
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`no ${what} within ${LIMIT} ms`)), LIMIT);
      const look = () => {
        const index = this.messages.findIndex(test);
        if (index >= 0) {
          clearTimeout(timer);
          this.waiting = this.waiting.filter((wait) => wait !== look);
          done(this.messages.splice(index, 1)[0]);
        }
      };
      this.waiting.push(look);
      look();
    });
  }
  connected() {
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error("the extension did not start the host")), LIMIT);
      const look = () => {
        if (this.socket !== null) {
          clearTimeout(timer);
          this.waiting = this.waiting.filter((wait) => wait !== look);
          done();
        }
      };
      this.waiting.push(look);
      look();
    });
  }
}

async function run(name, flags, body) {
  const profile = mkdtempSync(join(tmpdir(), "junto-chrome-check-"));
  const client = new Client();
  const relay = createSocketServer((socket) => client.attach(socket));
  const port = await listen(relay);
  const web = createServer((_, response) => {
    response.setHeader("content-type", "text/html");
    response.end(page);
  });
  const webPort = await listen(web);
  const hosts = join(profile, "NativeMessagingHosts");
  mkdirSync(hosts, { recursive: true });
  writeFileSync(
    join(hosts, "junto.browser.json"),
    JSON.stringify({
      name: "junto.browser",
      description: "Stand-in for the Junto client",
      path: join(here, "relay-host.mjs"),
      type: "stdio",
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    }),
  );
  const browser = spawn(
    chrome,
    [
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-pipe",
      "--enable-unsafe-extension-debugging",
      "--autoplay-policy=no-user-gesture-required",
      ...(process.env.CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
      ...flags,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], env: { ...process.env, JUNTO_CHECK_PORT: String(port) } },
  );
  const devtools = new DevTools(browser.stdio[3], browser.stdio[4]);
  try {
    const opened = await devtools.call("Target.createTarget", { url: `http://127.0.0.1:${webPort}/` });
    const loaded = await devtools.call("Extensions.loadUnpacked", { path: join(root, "dist") });
    if (loaded.result?.id !== EXTENSION_ID) {
      throw new Error(`the extension has the identifier ${JSON.stringify(loaded)}`);
    }
    await client.connected();
    client.send({ kind: "hello", version: 2 });
    const hello = await client.next((message) => message.kind === "hello", "hello");
    if (hello.version !== 2) {
      throw new Error(`the extension speaks version ${hello.version}`);
    }
    await body(client, async () => devtools.call("Target.closeTarget", { targetId: opened.result.targetId }));
    console.log(`passed: ${name}`);
  } finally {
    browser.kill();
    relay.close();
    web.close();
    await new Promise((done) => setTimeout(done, 500));
    rmSync(profile, { recursive: true, force: true });
  }
}

class DevTools {
  constructor(input, output) {
    this.input = input;
    this.next = 0;
    this.waiting = new Map();
    let pending = "";
    output.on("data", (chunk) => {
      pending += chunk.toString("utf8");
      let end;
      while ((end = pending.indexOf("\0")) >= 0) {
        const message = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        this.waiting.get(message.id)?.(message);
        this.waiting.delete(message.id);
      }
    });
  }
  call(method, params) {
    const id = ++this.next;
    return new Promise((done) => {
      this.waiting.set(id, done);
      this.input.write(JSON.stringify({ id, method, params }) + "\0");
    });
  }
}

await run(
  "a request of the client opens the picker of Chrome, and the chosen tab is offered with its sound until it closes",
  [`--auto-select-tab-capture-source-by-title=${TAB_TITLE}`],
  async (client, closeTab) => {
    client.send({ kind: "choose", request: 1, frameRate: 30, limit: null });
    const offer = await client.next((message) => message.kind !== "candidate", "offer");
    if (offer.kind !== "offer" || offer.request !== 1 || !offer.sound || !offer.sdp.includes("m=video") || !offer.sdp.includes("m=audio")) {
      throw new Error(`expected an offer with picture and sound, got ${JSON.stringify(offer).slice(0, 300)}`);
    }
    await closeTab();
    const ended = await client.next((message) => message.kind === "ended", "end of the share");
    if (ended.share !== offer.share || ended.reason !== "source-ended") {
      throw new Error(`unexpected end ${JSON.stringify(ended)}`);
    }
  },
);

const windowTitle = process.env.CHECK_WINDOW_TITLE;
if (windowTitle === undefined) {
  console.log("skipped: a window chosen in the picker is refused as not a tab (CHECK_WINDOW_TITLE is not set)");
} else await run(
  "a window chosen in the picker is refused as not a tab",
  [`--auto-select-desktop-capture-source=${windowTitle}`],
  async (client) => {
    client.send({ kind: "choose", request: 2, frameRate: 30, limit: null });
    const refused = await client.next((message) => message.kind === "refused" || message.kind === "offer", "answer");
    if (refused.kind !== "refused" || refused.reason !== "not-a-tab" || refused.request !== 2) {
      throw new Error(`expected not-a-tab, got ${JSON.stringify(refused).slice(0, 300)}`);
    }
  },
);

await run(
  "without a choice of the person the picker stays open and nothing is offered",
  [],
  async (client) => {
    client.send({ kind: "choose", request: 3, frameRate: 30, limit: null });
    await new Promise((done) => setTimeout(done, 5000));
    if (client.messages.length > 0) {
      throw new Error(`expected no answer while the picker is open, got ${JSON.stringify(client.messages)}`);
    }
    client.send({ kind: "choose", request: 4, frameRate: 30, limit: null });
    const busy = await client.next((message) => message.kind === "refused", "refusal");
    if (busy.request !== 4 || busy.reason !== "busy") {
      throw new Error(`expected busy, got ${JSON.stringify(busy)}`);
    }
  },
);
