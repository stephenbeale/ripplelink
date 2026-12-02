const M = globalThis.MVL;
const $ = id => document.getElementById(id);
let videos = [], settings = {}, tab = null, pending = [], filter = "all";

function status(msg, kind = "") { const s = $("status"); s.textContent = msg; s.className = "status " + kind; }

function pic(v) {
  if (v.kind === "playlist") { const d = document.createElement("div"); d.className = "pic"; d.textContent = "☰"; return d; }
  const img = document.createElement("img"); img.src = M.thumb(v); img.loading = "lazy"; img.alt = ""; return img;
}

function renderList() {
  const list = $("list");
  list.textContent = "";
  $("count").textContent = videos.length ? `(${videos.length})` : "";
  $("emptyHint").hidden = videos.length > 0;
  const pool = filter === "all" ? videos : videos.filter(v => v.kind === filter);
  for (const v of M.search(pool, $("search").value)) {
    const li = document.createElement("li");
    li.title = "Click to copy link";
    const img = pic(v);
    const t = document.createElement("span"); t.className = "t"; t.textContent = v.title;
    if (v.kind === "playlist") { const tag = document.createElement("span"); tag.className = "tag"; tag.textContent = "Playlist"; t.appendChild(tag); }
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

async function fetchTitle(ref) {
  const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(M.url(ref, "long"))}`);
  if (!r.ok) throw new Error("not found");
  return (await r.json()).title;
}

$("addBtn").onclick = async () => {
  const ref = M.parseRef($("addUrl").value);
  if (!ref) return status("That doesn't look like a YouTube video or playlist URL.", "err");
  let title = $("addTitle").value.trim();
  if (!title) {
    status("Fetching title…");
    try { title = await fetchTitle(ref); }
    catch { return status("Couldn't fetch the title (private?) — type one in the Title box.", "err"); }
  }
  const { added } = await M.mergeVideos([{ ...ref, title }]);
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
    const img = pic(v);
    const t = document.createElement("span"); t.className = "t";
    t.textContent = v.title + (v.kind === "playlist" ? "  [playlist]" : "") + (v.isNew ? "" : "  (saved)");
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
  if (!res?.videos?.length) return status("No videos or playlists found on this page. Try Studio → Content.", "err");
  showImport(res.videos, "This page");
};

function showProgress(st) {
  const on = !!st?.running;
  $("progress").hidden = !on;
  if (!on) return;
  const pct = st.steps ? Math.round(100 * Math.min(1, (st.step + 0.5) / st.steps)) : 5;
  $("progressFill").style.width = pct + "%";
  $("progressText").textContent = `Syncing ${st.label || ""}… ${st.found || 0} found`;
}
chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.syncState) showProgress(c.syncState.newValue); });

async function syncNow(force) {
  if (!settings.channelId) {
    if (force) status("Open YouTube Studio once so RippleLink can find your channel.", "err");
    return;
  }
  status("");
  showProgress({ running: true, label: "", found: 0 });
  const res = await chrome.runtime.sendMessage({ type: "sync-channel", channelId: settings.channelId, force });
  showProgress(null);
  if (res?.skipped) return;
  if (res?.error || !res?.total) {
    return status(`Sync found no videos for ${settings.channelId}. Details: ${res?.summary || res?.error || "no response"}`, "err");
  }
  status(`Synced ${res.total} items (${res.added} new).`, "ok");
  await reload(); showSyncInfo();
}
async function showSyncInfo() {
  const { lastSync } = await chrome.storage.local.get("lastSync");
  $("syncInfo").textContent = (settings.channelId ? `Channel ${settings.channelId}. ` : "") +
    (lastSync ? `Last synced ${new Date(lastSync.at).toLocaleString()}: ${lastSync.summary || lastSync.total + " items"}` : "");
}
$("feedBtn").onclick = () => syncNow(true);

$("search").oninput = renderList;
$("openOptions").onclick = $("openOptions2").onclick = e => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
$("chips").querySelectorAll("span").forEach(c => c.onclick = () => {
  filter = c.dataset.f;
  $("chips").querySelectorAll("span").forEach(x => x.classList.toggle("on", x === c));
  renderList();
});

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
  const cur = M.parseRef(tab?.url || "");
  if (cur) $("addUrl").value = M.url(cur, "long");

  const cmds = await chrome.commands.getAll();
  const sc = cmds.find(c => c.name === "open-picker")?.shortcut;
  $("shortcut").textContent = sc || "Ctrl+Shift+K";
  $("trig").textContent = settings.inlineTrigger ? settings.triggerText : "—";
  await reload();
  showSyncInfo();
  syncNow(videos.length === 0);
})();
