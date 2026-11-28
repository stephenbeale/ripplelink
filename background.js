const PATTERNS = ["https://www.youtube.com/*", "https://studio.youtube.com/*"];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "mvl-insert",
      title: "Insert link to my video…",
      contexts: ["editable"],
      documentUrlPatterns: PATTERNS
    });
  });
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
