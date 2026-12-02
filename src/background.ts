import { Link } from "./link";
import { HOST_NAME, type FromClient, type FromExtension } from "./protocol";

const RETRY_ALARM = "connect";
const OFFSCREEN_URL = "offscreen.html";

let creating: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) {
    return;
  }
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.DISPLAY_MEDIA, chrome.offscreen.Reason.WEB_RTC],
      justification: "Holds the stream of the shared tab and its connection to the Junto client.",
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

const link = new Link({
  connectNative: () => chrome.runtime.connectNative(HOST_NAME),
  newClientId: () => crypto.randomUUID(),
  toOffscreen: async (message: FromClient, client: string) => {
    if (message.kind !== "choose" && !(await chrome.offscreen.hasDocument())) {
      return;
    }
    await ensureOffscreen();
    await chrome.runtime.sendMessage({ target: "offscreen", client, message });
  },
  closeOffscreen: async () => {
    if (await chrome.offscreen.hasDocument()) {
      await chrome.offscreen.closeDocument();
    }
  },
  retryLater: () => {
    void chrome.alarms.create(RETRY_ALARM, { periodInMinutes: 1 });
  },
  connected: () => {
    void chrome.alarms.clear(RETRY_ALARM);
  },
});

chrome.runtime.onMessage.addListener((value: unknown) => {
  const envelope = value as {
    target?: unknown;
    client?: string;
    message?: FromExtension | { kind: "idle" };
  };
  if (envelope.target === "background" && envelope.message !== undefined) {
    link.fromOffscreen(envelope.message, envelope.client ?? "");
  }
  return false;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RETRY_ALARM) {
    link.connect();
  }
});

chrome.runtime.onStartup.addListener(() => link.connect());
chrome.runtime.onInstalled.addListener(() => link.connect());
link.connect();
