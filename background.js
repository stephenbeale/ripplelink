importScripts("common.js");
const PATTERNS = ["https://www.youtube.com/*", "https://studio.youtube.com/*"];

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "mvl-insert",
      title: "RippleLink: insert video, playlist or snippet…",
      contexts: ["editable"],
      documentUrlPatterns: PATTERNS
    });
  });
  // Starter snippets so the Snippets tab isn't empty.
  const { snippets } = await chrome.storage.local.get("snippets");
  if (!snippets) {
    await chrome.storage.local.set({ snippets: [
      { id: "s1", name: "Subscribe", text: "🔔 Subscribe for more: {subscribe}" },
      { id: "s2", name: "Description footer", text: "{related}\n\n🔔 Subscribe for more: {subscribe}" }
    ] });
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "mvl-insert" && tab?.id != null) {
    chrome.tabs.sendMessage(tab.id, { type: "open-picker" }, { frameId: info.frameId ?? 0 }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "open-picker") return;
  tab = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (tab?.id != null) chrome.tabs.sendMessage(tab.id, { type: "open-picker" }).catch(() => {});
});

// Channel sync runs here (content scripts on Studio can't fetch youtube.com cross-origin).
// One sync at a time; callers share the running one.
// Progress is published in storage (syncState) so the popup and picker can show a bar.
let running = null;
function sync(channelId) {
  if (!running) {
    const set = (s) => chrome.storage.local.set({ syncState: { channelId, running: true, ...s } });
    running = MVL.syncChannel(channelId, p => set(p))
      .catch(e => ({ error: String(e.message || e) }))
      .then(async res => {
        await chrome.storage.local.set({ syncState: { channelId, running: false, at: Date.now(), ...res } });
        return res;
      })
      .finally(() => { running = null; });
  }
  return running;
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type !== "sync-channel" || !/^UC[\w-]{22}$/.test(msg.channelId || "")) return;
  (async () => {
    if (!msg.force && !(await MVL.needsSync(msg.channelId))) return { skipped: true };
    return sync(msg.channelId);
  })().then(reply, e => reply({ error: String(e) }));
  return true;
});
