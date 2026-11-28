const M = globalThis.MVL;
const $ = id => document.getElementById(id);
let videos = [], snippets = [];

function current() {
  return {
    template: $("template").value || M.DEFAULTS.template,
    urlStyle: document.querySelector("input[name=urlStyle]:checked")?.value || "short",
    relatedHeader: $("relatedHeader").value,
    relatedCount: Math.min(20, Math.max(1, parseInt($("relatedCount").value, 10) || 5)),
    inlineTrigger: $("inlineTrigger").checked,
    triggerText: $("triggerText").value || ";;",
    channelId: $("channelId").value.trim()
  };
}

function preview() {
  const s = current();
  const sample = [
    { id: "aaaaaaaaaaa", kind: "video", title: "Building a Garden Shed – Part 1", addedAt: 3 },
    { id: "bbbbbbbbbbb", kind: "video", title: "Garden Shed Roof in One Day", addedAt: 2 },
    { id: "ccccccccccc", kind: "video", title: "Sourdough for Beginners", addedAt: 1 }
  ];
  const lib = videos.some(v => v.kind !== "playlist") ? videos : sample;
  $("preview").textContent = M.relatedBlock(lib, lib === sample ? { id: "x", title: "Garden shed tour" } : null, s)
    || "(no videos saved yet)";
}

// ---------- snippets ----------
let saveTimer;
function saveSnippetsSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(() => M.saveSnippets(snippets), 300); }

function renderSnippets() {
  const box = $("snippets");
  box.textContent = "";
  snippets.forEach((s, i) => {
    const d = document.createElement("div"); d.className = "snip";
    const name = document.createElement("input"); name.type = "text"; name.placeholder = "Name (e.g. Subscribe)"; name.value = s.name;
    const text = document.createElement("textarea"); text.placeholder = "Text to insert"; text.value = s.text;
    const del = document.createElement("button"); del.className = "danger"; del.textContent = "Delete";
    name.oninput = () => { s.name = name.value; saveSnippetsSoon(); };
    text.oninput = () => { s.text = text.value; saveSnippetsSoon(); };
    del.onclick = () => { snippets.splice(i, 1); M.saveSnippets(snippets); renderSnippets(); };
    const row = document.createElement("div"); row.className = "row"; row.appendChild(del);
    d.append(name, text, row);
    box.appendChild(d);
  });
}

$("addSnippet").onclick = () => {
  snippets.push({ id: "s" + Date.now(), name: "", text: "" });
  M.saveSnippets(snippets); renderSnippets();
  $("snippets").lastChild.querySelector("input").focus();
};

// ---------- init ----------
(async () => {
  const s = await M.getSettings();
  $("template").value = s.template;
  document.querySelector(`input[name=urlStyle][value=${s.urlStyle}]`).checked = true;
  $("relatedHeader").value = s.relatedHeader;
  $("relatedCount").value = s.relatedCount;
  $("inlineTrigger").checked = s.inlineTrigger;
  $("triggerText").value = s.triggerText;
  $("channelId").value = s.channelId;
  videos = await M.getVideos();
  snippets = await M.getSnippets();
  $("count").textContent = videos.length;
  renderSnippets();
  preview();
  const sc = (await chrome.commands.getAll()).find(c => c.name === "open-picker")?.shortcut;
  $("shortcut").textContent = sc || "not set";
})();

for (const id of ["template", "relatedHeader", "relatedCount"]) $(id).addEventListener("input", preview);
document.querySelectorAll("input[name=urlStyle]").forEach(r => r.addEventListener("change", preview));

$("save").onclick = async () => {
  const s = current();
  if (s.channelId && !/^UC[\w-]{22}$/.test(s.channelId)) {
    $("saved").className = "status err"; $("saved").textContent = "Channel ID should look like UC… (24 characters)."; return;
  }
  await chrome.storage.sync.set(s);
  $("relatedCount").value = s.relatedCount;
  $("saved").className = "status ok"; $("saved").textContent = "Saved ✓";
  setTimeout(() => ($("saved").textContent = ""), 2000);
};
$("changeShortcut").onclick = e => {
  e.preventDefault();
  const edge = navigator.userAgent.includes("Edg/");
  chrome.tabs.create({ url: edge ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts" });
};

$("export").onclick = async () => {
  const data = { videos: await M.getVideos(), snippets: await M.getSnippets(), settings: await M.getSettings() };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  a.download = "ripplelink-backup.json"; a.click();
};
$("importBtn").onclick = () => $("importFile").click();
$("importFile").onchange = async e => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    const { added, updated } = await M.mergeVideos(data.videos || []);
    if (Array.isArray(data.snippets)) {
      const have = new Set(snippets.map(s => s.name + "\n" + s.text));
      snippets.push(...data.snippets.filter(s => !have.has(s.name + "\n" + s.text)));
      await M.saveSnippets(snippets); renderSnippets();
    }
    videos = await M.getVideos(); $("count").textContent = videos.length;
    $("libStatus").className = "status ok";
    $("libStatus").textContent = `Restored: ${added} added, ${updated} updated.`;
  } catch { $("libStatus").className = "status err"; $("libStatus").textContent = "That file isn't a valid backup."; }
};
$("clear").onclick = async () => {
  if (!confirm("Remove all saved videos and playlists? (Export a backup first if unsure.)")) return;
  await M.saveVideos([]); videos = []; $("count").textContent = 0; preview();
};
