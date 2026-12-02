// Runs on youtube.com and studio.youtube.com.
// Opens a searchable picker next to the focused text box and inserts a link, snippet or
// related-videos block at the caret. Focus never leaves the text box (YouTube Studio
// dialogs trap focus), so the picker captures keystrokes itself while it is open.
(() => {
  if (window.__mvlLoaded) return;
  window.__mvlLoaded = true;
  const M = globalThis.MVL;

  let settings = { ...M.DEFAULTS };
  M.getSettings().then(s => (settings = s));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") for (const k in changes) settings[k] = changes[k].newValue;
  });

  // ---------- DOM helpers ----------
  const clean = s => (s || "").replace(/\s+/g, " ").trim();
  function deepAll(sel, root = document, out = []) {
    root.querySelectorAll(sel).forEach(e => out.push(e));
    root.querySelectorAll("*").forEach(e => { if (e.shadowRoot) deepAll(sel, e.shadowRoot, out); });
    return out;
  }
  const deepActive = () => {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };
  const isEditable = el =>
    !!el && (el.tagName === "TEXTAREA" ||
      (el.tagName === "INPUT" && /^(text|search|url)?$/i.test(el.getAttribute("type") || "")) ||
      el.isContentEditable);
  const getSel = el => {
    const root = el.getRootNode();
    return root !== document && root.getSelection ? root.getSelection() : window.getSelection();
  };

  function textBeforeCaret(el, n) {
    if (el.isContentEditable) {
      const sel = getSel(el);
      if (!sel || !sel.rangeCount) return "";
      const r = sel.getRangeAt(0);
      if (!r.collapsed) return "";
      const pre = document.createRange();
      pre.selectNodeContents(el);
      pre.setEnd(r.startContainer, r.startOffset);
      return pre.toString().slice(-n);
    }
    const p = el.selectionStart ?? 0;
    return el.value.slice(Math.max(0, p - n), p);
  }

  function caretRect(el) {
    if (el.isContentEditable) {
      const sel = getSel(el);
      if (sel && sel.rangeCount) {
        const r = sel.getRangeAt(0).getBoundingClientRect();
        if (r.top || r.bottom || r.left) return r;
      }
    }
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: Math.min(r.bottom, r.top + 32), left: r.left };
  }

  function insertText(el, text, erase) {
    el.focus();
    if (el.isContentEditable) {
      const sel = getSel(el);
      for (let i = 0; i < erase; i++) sel.modify("extend", "backward", "character");
      if (!document.execCommand("insertText", false, text)) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        r.insertNode(document.createTextNode(text));
        r.collapse(false);
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      }
    } else {
      const start = Math.max(0, el.selectionStart - erase), end = el.selectionEnd;
      el.setSelectionRange(start, end);
      if (!document.execCommand("insertText", false, text)) {
        el.setRangeText(text, start, end, "end");
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
  }

  // The video this page is about (watch page, or Studio /video/ID/...), if any.
  function currentVideo(videos) {
    const ref = M.parseRef(location.href);
    if (!ref || ref.kind !== "video") return null;
    const saved = videos.find(v => v.id === ref.id);
    if (saved) return saved;
    let title = "";
    if (location.hostname === "www.youtube.com") {
      title = clean(document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, ""));
    } else {
      title = clean(deepAll("#title-textarea #textbox")[0]?.textContent);
    }
    return { id: ref.id, title };
  }

  // Channel ID from the page (Studio URL or any /channel/UC… link, e.g. Studio's "Your channel").
  function detectChannelId() {
    if (location.hostname !== "studio.youtube.com") return "";
    const m = location.href.match(/\/channel\/(UC[\w-]{22})/);
    if (m) return m[1];
    for (const a of deepAll('a[href*="/channel/UC"]')) {
      // Only Studio's own nav links (studio.youtube.com/channel/<yours>/...), never links to other channels.
      const x = a.href.match(/^https:\/\/studio\.youtube\.com\/channel\/(UC[\w-]{22})/);
      if (x) return x[1];
    }
    return "";
  }

  // Remember the logged-in channel and keep the library synced (at most once a day).
  async function ensureSynced(force = false) {
    const id = detectChannelId() || settings.channelId;
    if (!id) return { error: "no-channel" };
    if (id !== settings.channelId) { settings.channelId = id; chrome.storage.sync.set({ channelId: id }); }
    return chrome.runtime.sendMessage({ type: "sync-channel", channelId: id, force }).catch(e => ({ error: String(e) }));
  }

  // Picker opened with an empty library: sync now and refresh when done.
  async function autoFill() {
    P.loading = true; render();
    const res = await ensureSynced(true);
    if (!P) return;
    P.loading = false;
    P.videos = await M.getVideos();
    if (P.videos.length) P.current = currentVideo(P.videos);
    P.note = res?.error === "no-channel" ? "no-channel" : res?.error ? "failed" : "";
    P.detail = res?.summary || res?.error || "";
    render(); position();
  }

  // Live sync progress (published by the background worker) → progress bar in the picker.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !P) return;
    if (changes.syncState) { P.sync = changes.syncState.newValue; if (P.loading) render(); }
  });

  // On Studio, sync quietly in the background shortly after the page loads.
  if (location.hostname === "studio.youtube.com" && window === window.top) {
    setTimeout(() => ensureSynced(false), 4000);
  }

  // ---------- toast ----------
  function toast(msg) {
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;z-index:2147483647;left:50%;bottom:32px;transform:translateX(-50%)";
    host.attachShadow({ mode: "open" }).innerHTML =
      `<div style="font:14px system-ui,sans-serif;background:#222;color:#fff;padding:10px 16px;border-radius:8px;box-shadow:0 4px 16px #0006">${msg}</div>`;
    document.documentElement.appendChild(host);
    setTimeout(() => host.remove(), 3000);
  }

  // ---------- picker ----------
  const FILTERS = [["all", "All"], ["video", "Videos"], ["playlist", "Playlists"], ["snippet", "Snippets"]];
  const CSS = `
    :host { all: initial; }
    .box { position: fixed; width: 420px; max-width: calc(100vw - 16px); background: #fff; color: #0f0f0f;
      border: 1px solid #d9d9d9; border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,.22);
      font: 14px/1.35 "Roboto", system-ui, sans-serif; overflow: hidden; }
    .q { display: flex; align-items: center; gap: 8px; padding: 10px 12px 6px; }
    .q .icon { opacity: .55; }
    .q .text { min-height: 19px; white-space: pre; overflow: hidden; }
    .q .ph { color: #888; }
    .q .caret { display: inline-block; width: 1px; height: 17px; background: #065fd4; vertical-align: -3px; animation: b 1s steps(1) infinite; }
    @keyframes b { 50% { opacity: 0; } }
    .tabs { display: flex; gap: 4px; padding: 0 10px 8px; border-bottom: 1px solid #eee; }
    .tabs span { padding: 3px 10px; border-radius: 14px; font-size: 12px; cursor: pointer; background: #f2f2f2; }
    .tabs span.on { background: #0f0f0f; color: #fff; }
    ul { list-style: none; margin: 0; padding: 4px; max-height: 320px; overflow-y: auto; }
    li { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
    li.on { background: #e8f0fe; }
    .pic { width: 64px; height: 36px; border-radius: 4px; flex: none; background: #eee; object-fit: cover;
      display: flex; align-items: center; justify-content: center; font-size: 18px; }
    .txt { min-width: 0; flex: 1; }
    .t { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .sub { font-size: 12px; color: #666; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .empty { padding: 14px 12px; color: #666; }
    .bar { height: 6px; margin-top: 10px; border-radius: 3px; background: #e5e5e5; overflow: hidden; }
    .bar i { display: block; height: 100%; background: #065fd4; transition: width .3s; }
    .detail { margin-top: 8px; font-size: 11px; color: #888; word-break: break-word; }
    .foot { padding: 6px 12px; font-size: 12px; color: #777; border-top: 1px solid #eee; background: #fafafa; }
    @media (prefers-color-scheme: dark) {
      .box { background: #282828; color: #f1f1f1; border-color: #444; }
      .tabs, .foot { border-color: #3a3a3a; } .foot { background: #212121; color: #aaa; }
      .tabs span { background: #3a3a3a; } .tabs span.on { background: #f1f1f1; color: #0f0f0f; }
      li.on { background: #3a4a63; } .empty, .sub { color: #aaa; } .pic { background: #444; }
    }`;

  let P = null; // open picker state

  async function openPicker(el, erase) {
    closePicker();
    const [videos, snippets] = await Promise.all([M.getVideos(), M.getSnippets()]);
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;top:0;left:0;z-index:2147483647";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style>
      <div class="box">
        <div class="q"><span class="icon">🔎</span><span class="text"></span><span class="caret"></span></div>
        <div class="tabs">${FILTERS.map(([k, l]) => `<span data-f="${k}">${l}</span>`).join("")}</div>
        <ul></ul>
        <div class="foot">Type to filter · Tab switch · ↑↓ choose · Enter insert · Esc close</div>
      </div>`;
    document.documentElement.appendChild(host);
    const box = root.querySelector(".box");
    box.addEventListener("mousedown", e => e.preventDefault()); // keep focus in the text box
    root.querySelectorAll(".tabs span").forEach(t => t.addEventListener("mousedown", () => setFilter(t.dataset.f)));

    P = { host, box, el, erase, videos, snippets, current: currentVideo(videos),
          query: "", filter: "all", sel: 0, results: [],
          textEl: root.querySelector(".text"), list: root.querySelector("ul"), tabs: root.querySelectorAll(".tabs span") };
    render();
    position();
    el.addEventListener("blur", onBlur, true);
    if (!videos.length) autoFill();
  }

  function setFilter(f) { P.filter = f; P.sel = 0; render(); }

  function buildResults() {
    const { query: q, filter: f, videos, snippets, current } = P;
    const out = [];
    const n = Number(settings.relatedCount) || 5;
    if ((f === "all" || f === "video") && videos.some(v => v.kind !== "playlist")) {
      const rel = current
        ? { type: "block", title: "Related videos block", sub: `${n} videos like "${current.title || "this video"}"` }
        : { type: "block", title: "Latest videos block", sub: `Your ${n} newest videos` };
      if (M.search([{ title: rel.title + " related latest" }], q).length) out.push(rel);
    }
    if (f === "all" || f === "snippet") {
      for (const s of M.search(snippets, q, s => s.name + " " + s.text)) {
        out.push({ type: "snippet", title: s.name, sub: s.text.split("\n")[0], snip: s });
      }
    }
    if (f !== "snippet") {
      const pool = f === "all" ? videos : videos.filter(v => v.kind === f);
      for (const v of M.search(pool, q)) out.push({ type: v.kind, title: v.title, item: v });
    }
    return out.slice(0, 100);
  }

  const EMPTY = {
    all: "Nothing saved yet. Click the RippleLink toolbar icon to import your videos.",
    video: "No matching videos.",
    playlist: "No playlists saved. Import them from Studio → Playlists, or your channel's Playlists tab.",
    snippet: "No snippets yet. Add them in RippleLink settings (⚙ in the toolbar popup)."
  };

  function render() {
    const { list, textEl } = P;
    textEl.innerHTML = P.query ? "" : '<span class="ph">Search videos, playlists, snippets…</span>';
    if (P.query) textEl.textContent = P.query;
    P.tabs.forEach(t => t.classList.toggle("on", t.dataset.f === P.filter));
    P.results = buildResults();
    list.textContent = "";
    if (!P.results.length) {
      const d = document.createElement("div");
      d.className = "empty";
      if (P.loading) {
        const st = P.sync || {};
        const pct = st.steps ? Math.round(100 * Math.min(1, (st.step + 0.5) / st.steps)) : 5;
        d.textContent = `Syncing your channel… ${st.label ? st.label + " – " : ""}${st.found || 0} found`;
        const bar = document.createElement("div"); bar.className = "bar";
        const fill = document.createElement("i"); fill.style.width = pct + "%";
        bar.appendChild(fill); d.appendChild(bar);
      } else {
        d.textContent = !P.videos.length && P.filter !== "snippet"
          ? (P.note === "no-channel"
              ? "Open YouTube Studio once so RippleLink can find your channel – it then syncs your videos automatically."
              : "Couldn't load your channel's videos. Use the RippleLink toolbar icon → Sync my channel to retry.")
          : P.query ? "No matches." : EMPTY[P.filter];
        if (!P.videos.length && P.detail && P.filter !== "snippet") {
          const det = document.createElement("div"); det.className = "detail"; det.textContent = "Details: " + P.detail;
          d.appendChild(det);
        }
      }
      list.appendChild(d);
      return;
    }
    P.results.forEach((r, i) => {
      const li = document.createElement("li");
      if (i === P.sel) li.className = "on";
      let pic;
      if (r.type === "video") { pic = document.createElement("img"); pic.src = M.thumb(r.item); pic.loading = "lazy"; pic.alt = ""; }
      else { pic = document.createElement("div"); pic.textContent = { playlist: "☰", snippet: "✎", block: "✨" }[r.type]; }
      pic.className = "pic";
      const txt = document.createElement("div"); txt.className = "txt";
      const t = document.createElement("div"); t.className = "t"; t.textContent = r.title;
      txt.appendChild(t);
      const subText = r.sub || (r.type === "playlist" ? "Playlist" : "");
      if (subText) { const s = document.createElement("div"); s.className = "sub"; s.textContent = subText; txt.appendChild(s); }
      li.title = r.title;
      li.append(pic, txt);
      li.addEventListener("mousedown", e => { e.preventDefault(); choose(i); });
      li.addEventListener("mousemove", () => { if (P && P.sel !== i) { P.sel = i; highlight(); } });
      list.appendChild(li);
    });
  }

  function highlight() {
    [...P.list.children].forEach((li, i) => li.classList.toggle("on", i === P.sel));
    P.list.children[P.sel]?.scrollIntoView({ block: "nearest" });
  }

  function position() {
    const r = caretRect(P.el), b = P.box, h = b.offsetHeight, w = b.offsetWidth;
    let top = r.bottom + 6;
    if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 6);
    const left = Math.min(Math.max(8, r.left), innerWidth - w - 8);
    b.style.top = top + "px"; b.style.left = left + "px";
  }

  function closePicker() {
    if (!P) return;
    P.el.removeEventListener("blur", onBlur, true);
    P.host.remove();
    P = null;
  }

  function onBlur() { setTimeout(() => { if (P && deepActive() !== P.el) closePicker(); }, 0); }

  function choose(i) {
    const r = P?.results[i];
    if (!r) return;
    const { el, erase, videos, current } = P;
    let text;
    if (r.type === "block") text = M.relatedBlock(videos, current, settings);
    else if (r.type === "snippet") text = M.expandSnippet(r.snip.text, videos, current, settings);
    else text = M.format(r.item, settings);
    closePicker();
    insertText(el, text, erase);
    if (r.item) M.markUsed(r.item.id);
  }

  window.addEventListener("keydown", e => {
    if (!P) return;
    const k = e.key;
    if (k === "Escape") closePicker();
    else if (k === "ArrowDown") { P.sel = Math.min(P.sel + 1, P.results.length - 1); highlight(); }
    else if (k === "ArrowUp") { P.sel = Math.max(P.sel - 1, 0); highlight(); }
    else if (k === "Tab") {
      const i = FILTERS.findIndex(([f]) => f === P.filter);
      setFilter(FILTERS[(i + (e.shiftKey ? FILTERS.length - 1 : 1)) % FILTERS.length][0]);
    }
    else if (k === "Enter") choose(P.sel);
    else if (k === "Backspace") {
      if (!P.query) { closePicker(); return; } // let the backspace through to the box
      P.query = P.query.slice(0, -1); P.sel = 0; render();
    }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { P.query += k; P.sel = 0; render(); }
    else return; // modifiers, shortcuts etc. pass through
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  window.addEventListener("resize", () => P && position());
  document.addEventListener("scroll", () => P && position(), true);

  // ---------- triggers ----------
  let lastOpen = 0;
  function trigger(erase = 0) {
    if (Date.now() - lastOpen < 300) return; // de-dupe browser shortcut vs fallback key listener
    lastOpen = Date.now();
    // After the extension is reloaded/updated, scripts left in already-open tabs lose their connection.
    if (!chrome.runtime?.id) { toast("RippleLink was updated – <b>refresh this page (F5)</b> to use it here."); return; }
    const el = deepActive();
    if (!isEditable(el)) { toast("Click into a comment or description box first, then press <b>Ctrl+Shift+K</b>."); return; }
    openPicker(el, erase);
  }

  // Fallback if the browser shortcut isn't registered (e.g. taken by another extension).
  window.addEventListener("keydown", e => {
    const ctrlK = (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === "KeyK";
    const altV = e.altKey && e.shiftKey && !e.ctrlKey && e.code === "KeyV";
    if ((ctrlK || altV) && isEditable(deepActive())) { e.preventDefault(); e.stopImmediatePropagation(); trigger(0); }
  }, true);

  // Inline trigger: type ";;" (configurable) in a box.
  document.addEventListener("input", e => {
    if (P || !settings.inlineTrigger || !settings.triggerText) return;
    if (e.inputType && !e.inputType.startsWith("insert")) return;
    const el = deepActive();
    if (!isEditable(el)) return;
    const tt = settings.triggerText;
    if (textBeforeCaret(el, tt.length) === tt) { lastOpen = 0; trigger(tt.length); }
  }, true);

  // ---------- page scanning (for "Import from this page") ----------
  const GENERIC = /^(analytics|comments|edit|details|video|watch|play|play all|copyright|monetization|editor|subtitles|view on youtube|watch on youtube|view full playlist|options|playlist|\d{1,2}(:\d{2}){1,2})$/i;

  function scanPage() {
    const found = new Map(); // id -> {id,kind,title,score}
    for (const a of deepAll("a[href]")) {
      const ref = M.parseRef(a.href);
      if (!ref) continue;
      let title, score;
      const tEl = a.querySelector('[id*="video-title"], [id*="playlist-title"], #title');
      if (/video-title|playlist-title/.test(a.id) || tEl) { title = (tEl && tEl.textContent) || a.getAttribute("title") || a.textContent; score = 3; }
      else if (a.getAttribute("title")) { title = a.getAttribute("title"); score = 2; }
      else { title = a.textContent; score = 1; }
      title = clean(title);
      if (title.length < 2 || GENERIC.test(title)) continue;
      const prev = found.get(ref.id);
      if (!prev || score > prev.score) found.set(ref.id, { ...ref, title, score });
    }
    const cur = location.hostname === "www.youtube.com" && M.parseId(location.href);
    if (cur && !found.has(cur)) {
      const t = clean(document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, ""));
      if (t && t !== "YouTube") found.set(cur, { id: cur, kind: "video", title: t, score: 0 });
    }
    return [...found.values()].map(({ id, kind, title }) => ({ id, kind, title }));
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === "open-picker") {
      if (document.hasFocus()) trigger(0);
    } else if (msg.type === "scan") {
      if (window === window.top) reply({ videos: scanPage(), url: location.href });
    }
  });
})();
