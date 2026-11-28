const M = globalThis.MVL;
const $ = id => document.getElementById(id);
const sample = { id: "dQw4w9WgXcQ", title: "My Example Video" };

function current() {
  return {
    template: $("template").value || M.DEFAULTS.template,
    urlStyle: document.querySelector("input[name=urlStyle]:checked")?.value || "short",
    inlineTrigger: $("inlineTrigger").checked,
    triggerText: $("triggerText").value || ";;",
    channelId: $("channelId").value.trim()
  };
}
function preview() { $("preview").textContent = M.format(sample, current()); }

async function refreshCount() { $("count").textContent = (await M.getVideos()).length; }

(async () => {
  const s = await M.getSettings();
  $("template").value = s.template;
  document.querySelector(`input[name=urlStyle][value=${s.urlStyle}]`).checked = true;
  $("inlineTrigger").checked = s.inlineTrigger;
  $("triggerText").value = s.triggerText;
  $("channelId").value = s.channelId;
  preview();
  refreshCount();
  const sc = (await chrome.commands.getAll()).find(c => c.name === "open-picker")?.shortcut;
  $("shortcut").textContent = sc || "not set";
})();

document.addEventListener("input", preview);
$("save").onclick = async () => {
  const s = current();
  if (s.channelId && !/^UC[\w-]{22}$/.test(s.channelId)) { $("saved").textContent = "Channel ID should look like UC… (24 characters)."; $("saved").className = "status err"; return; }
  await chrome.storage.sync.set(s);
  $("saved").className = "status ok"; $("saved").textContent = "Saved ✓";
  setTimeout(() => ($("saved").textContent = ""), 2000);
};
$("changeShortcut").onclick = e => {
  e.preventDefault();
  const edge = navigator.userAgent.includes("Edg/");
  chrome.tabs.create({ url: edge ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts" });
};

$("export").onclick = async () => {
  const blob = new Blob([JSON.stringify({ videos: await M.getVideos(), settings: await M.getSettings() }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "ripplelink-backup.json"; a.click();
};
$("importBtn").onclick = () => $("importFile").click();
$("importFile").onchange = async e => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    const { added, updated } = await M.mergeVideos(data.videos || []);
    $("libStatus").className = "status ok";
    $("libStatus").textContent = `Restored: ${added} added, ${updated} updated.`;
    refreshCount();
  } catch { $("libStatus").className = "status err"; $("libStatus").textContent = "That file isn't a valid backup."; }
};
$("clear").onclick = async () => {
  if (!confirm("Remove all saved videos? (Export a backup first if unsure.)")) return;
  await M.saveVideos([]); refreshCount();
};
