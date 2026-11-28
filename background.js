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
