const M = globalThis.MVL;
const $ = id => document.getElementById(id);
let videos = [], settings = {}, tab = null, pending = [];

function status(msg, kind = "") { const s = $("status"); s.textContent = msg; s.className = "status " + kind; }

function renderList() {
  const list = $("list");
  list.textContent = "";
  $("count").textContent = videos.length ? `(${videos.length})` : "";
  $("emptyHint").hidden = videos.length > 0;
  for (const v of M.search(videos, $("search").value)) {
    const li = document.createElement("li");
    li.title = "Click to copy link";
    const img = document.createElement("img"); img.src = M.thumb(v.id); img.loading = "lazy"; img.alt = "";
    const t = document.createElement("span"); t.className = "t"; t.textContent = v.title;
    const del = document.createElement("button"); del.className = "del"; del.textContent = "×"; del.title = "Remove";
    del.onclick = async e => {
      e.stopPropagation();
      videos = videos.filter(x => x.id !== v.id);
      await M.saveVideos(videos); renderList();
    };
    li.onclick = async () => {
      await navigator.clipboard.writeText(M.format(v, settings));
      li.classList.add("copied"); status("Copied: " + M.format(v, settings), "ok");
      setTimeout(() => li.classList.remove("copied"), 800);
      M.markUsed(v.id);
    };
    li.append(img, t, del);
    list.appendChild(li);
  }
}

async function reload() { videos = await M.getVideos(); renderList(); }

async function fetchTitle(id) {
  const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + id)}`);
  if (!r.ok) throw new Error("not found");
  return (await r.json()).title;
}

$("addBtn").onclick = async () => {
  const id = M.parseId($("addUrl").value);
  if (!id) return status("That doesn't look like a YouTube video URL or ID.", "err");
  let title = $("addTitle").value.trim();
  if (!title) {
    status("Fetching title…");
    try { title = await fetchTitle(id); }
    catch { return status("Couldn't fetch the title (private video?) — type one in the Title box.", "err"); }
  }
  const { added } = await M.mergeVideos([{ id, title }]);
  $("addUrl").value = ""; $("addTitle").value = "";
  status(added ? `Added "${title}"` : `Updated "${title}"`, "ok");
  reload();
};

// ---------- import preview ----------
function showImport(found, label) {
  const have = new Set(videos.map(v => v.id));
  pending = found.map(v => ({ ...v, isNew: !have.has(v.id) }));
  const newCount = pending.filter(v => v.isNew).length;
  $("importTitle").textContent = `${label}: ${found.length} found, ${newCount} new`;
  const ul = $("importList"); ul.textContent = "";
  pending.forEach((v, i) => {
    const li = document.createElement("li");
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = v.isNew; cb.dataset.i = i;
    const img = document.createElement("img"); img.src = M.thumb(v.id); img.alt = "";
    const t = document.createElement("span"); t.className = "t"; t.textContent = v.title + (v.isNew ? "" : "  (saved)");
    li.append(cb, img, t);
    li.onclick = e => { if (e.target !== cb) cb.checked = !cb.checked; };
    ul.appendChild(li);
  });
  $("importAll").checked = newCount === found.length;
  $("main").hidden = true; $("importView").hidden = false;
}
function hideImport() { $("main").hidden = false; $("importView").hidden = true; }

$("importAll").onchange = e => $("importList").querySelectorAll("input").forEach(cb => (cb.checked = e.target.checked));
$("importCancel").onclick = hideImport;
$("importConfirm").onclick = async () => {
  const chosen = [...$("importList").querySelectorAll("input:checked")].map(cb => pending[cb.dataset.i]);
  const { added, updated } = await M.mergeVideos(chosen);
  hideImport(); await reload();
  status(`Added ${added} video${added === 1 ? "" : "s"}${updated ? `, updated ${updated}` : ""}.`, "ok");
};

$("scanBtn").onclick = async () => {
  if (!tab || !/^https:\/\/(www|studio)\.youtube\.com\//.test(tab.url || "")) {
    return status("Open YouTube Studio (Content page) or your channel's Videos tab first.", "err");
  }
  const ask = () => chrome.tabs.sendMessage(tab.id, { type: "scan" }, { frameId: 0 });
  let res;
  try { res = await ask(); }
  catch {
    // Page was open before the extension was installed: inject and retry.
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["common.js", "content.js"] });
    res = await ask();
  }
  if (!res?.videos?.length) return status("No videos found on this page. Try Studio → Content.", "err");
  showImport(res.videos, "This page");
};

$("feedBtn").onclick = async () => {
  if (!settings.channelId) {
    status("Set your channel ID in Settings (or open YouTube Studio once and it'll be detected).", "err");
    return;
  }
  status("Fetching…");
  try {
    const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(settings.channelId)}`);
    if (!r.ok) throw new Error(r.status);
    const xml = new DOMParser().parseFromString(await r.text(), "application/xml");
    const found = [...xml.getElementsByTagName("entry")].map(e => ({
      id: e.getElementsByTagName("yt:videoId")[0]?.textContent,
      title: e.getElementsByTagName("title")[0]?.textContent,
      published: Date.parse(e.getElementsByTagName("published")[0]?.textContent || "") || 0
    })).filter(v => v.id);
    status("");
    if (!found.length) return status("The feed had no videos.", "err");
    showImport(found, "Latest uploads");
  } catch (e) { status("Couldn't fetch the channel feed. Check the channel ID in Settings.", "err"); }
};

$("search").oninput = renderList;
$("openOptions").onclick = e => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

(async () => {
  settings = await M.getSettings();
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // Auto-detect channel ID from a Studio URL.
  const ch = (tab?.url || "").match(/studio\.youtube\.com\/channel\/(UC[\w-]{22})/);
  if (ch && ch[1] !== settings.channelId) {
    settings.channelId = ch[1];
    chrome.storage.sync.set({ channelId: ch[1] });
  }
  // Prefill the add box when looking at a single video.
  const curId = M.parseId(tab?.url || "");
  if (curId) $("addUrl").value = curId;

  const cmds = await chrome.commands.getAll();
  const sc = cmds.find(c => c.name === "open-picker")?.shortcut;
  $("shortcut").textContent = sc || "Alt+Shift+V";
  $("trig").textContent = settings.inlineTrigger ? settings.triggerText : "—";
  await reload();
})();
