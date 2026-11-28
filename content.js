// Runs on youtube.com and studio.youtube.com.
// Opens a searchable picker next to the focused text box and inserts a link at the caret.
// Focus never leaves the text box (YouTube Studio dialogs trap focus), so the picker
// captures keystrokes itself while it is open.
(() => {
  if (window.__mvlLoaded) return;
  window.__mvlLoaded = true;
  const M = globalThis.MVL;

  let settings = { ...M.DEFAULTS };
  M.getSettings().then(s => (settings = s));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync") for (const k in changes) settings[k] = changes[k].newValue;
  });

  // ---------- focus / caret helpers ----------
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
    // For tall boxes (descriptions) anchor near the top-left rather than below the whole box.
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
  const CSS = `
    :host { all: initial; }
    .box { position: fixed; width: 400px; max-width: calc(100vw - 16px); background: #fff; color: #0f0f0f;
      border: 1px solid #d9d9d9; border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,.22);
      font: 14px/1.35 "Roboto", system-ui, sans-serif; overflow: hidden; }
    .q { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #eee; }
    .q .icon { opacity: .55; }
    .q .text { flex: 1; min-height: 19px; white-space: pre; overflow: hidden; }
    .q .text:empty::before { content: attr(data-ph); color: #888; }
    .q .caret { display: inline-block; width: 1px; height: 17px; background: #065fd4; vertical-align: -3px; animation: b 1s steps(1) infinite; }
    @keyframes b { 50% { opacity: 0; } }
    ul { list-style: none; margin: 0; padding: 4px; max-height: 300px; overflow-y: auto; }
    li { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
    li.on { background: #e8f0fe; }
    li img { width: 64px; height: 36px; object-fit: cover; border-radius: 4px; background: #eee; flex: none; }
    li .t { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .empty { padding: 14px 12px; color: #666; }
    .foot { padding: 6px 12px; font-size: 12px; color: #777; border-top: 1px solid #eee; background: #fafafa; }
    @media (prefers-color-scheme: dark) {
      .box { background: #282828; color: #f1f1f1; border-color: #444; }
      .q, .foot { border-color: #3a3a3a; } .foot { background: #212121; color: #aaa; }
      li.on { background: #3a4a63; } .empty { color: #aaa; } li img { background: #444; }
    }`;

  let P = null; // open picker state

  async function openPicker(el, erase) {
    closePicker();
    const videos = await M.getVideos();
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;top:0;left:0;z-index:2147483647";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style>
      <div class="box">
        <div class="q"><span class="icon">🔎</span><span class="text" data-ph="Type to search your videos…"></span><span class="caret"></span></div>
        <ul></ul>
        <div class="foot">↑↓ choose · Enter insert · Esc close</div>
      </div>`;
    document.documentElement.appendChild(host);
    const box = root.querySelector(".box");
    box.addEventListener("mousedown", e => e.preventDefault()); // keep focus in the text box

    P = { host, box, el, erase, videos, query: "", sel: 0, results: [],
          textEl: root.querySelector(".text"), list: root.querySelector("ul") };
    render();
    position();
    el.addEventListener("blur", onBlur, true);
  }

  function render() {
    const { list, textEl } = P;
    textEl.textContent = P.query;
    P.results = M.search(P.videos, P.query).slice(0, 60);
    list.textContent = "";
    if (!P.results.length) {
      const d = document.createElement("div");
      d.className = "empty";
      d.textContent = P.videos.length
        ? "No matching videos."
        : "No videos saved yet. Click the RippleLink toolbar icon to import your videos.";
      list.appendChild(d);
      return;
    }
    P.results.forEach((v, i) => {
      const li = document.createElement("li");
      if (i === P.sel) li.className = "on";
      const img = document.createElement("img");
      img.src = M.thumb(v.id); img.loading = "lazy"; img.alt = "";
      const t = document.createElement("span");
      t.className = "t"; t.textContent = v.title; li.title = v.title;
      li.append(img, t);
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
    const v = P?.results[i];
    if (!v) return;
    const { el, erase } = P;
    closePicker();
    insertText(el, M.format(v, settings), erase);
    M.markUsed(v.id);
  }

  window.addEventListener("keydown", e => {
    if (!P) return;
    const k = e.key;
    if (k === "Escape") closePicker();
    else if (k === "ArrowDown") { P.sel = Math.min(P.sel + 1, P.results.length - 1); highlight(); }
    else if (k === "ArrowUp") { P.sel = Math.max(P.sel - 1, 0); highlight(); }
    else if (k === "Enter" || k === "Tab") choose(P.sel);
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
    if (Date.now() - lastOpen < 300) return; // de-dupe shortcut vs fallback key listener
    lastOpen = Date.now();
    const el = deepActive();
    if (!isEditable(el)) { toast("Click into a comment or description box first, then press <b>Alt+Shift+V</b>."); return; }
    openPicker(el, erase);
  }

  // Fallback if the browser shortcut isn't registered (e.g. conflicts with another extension).
  window.addEventListener("keydown", e => {
    if (e.altKey && e.shiftKey && !e.ctrlKey && e.code === "KeyV") { e.preventDefault(); trigger(0); }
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
  function deepAll(sel, root = document, out = []) {
    root.querySelectorAll(sel).forEach(e => out.push(e));
    root.querySelectorAll("*").forEach(e => { if (e.shadowRoot) deepAll(sel, e.shadowRoot, out); });
    return out;
  }
  const clean = s => (s || "").replace(/\s+/g, " ").trim();
  const GENERIC = /^(analytics|comments|edit|details|video|watch|play|copyright|monetization|editor|subtitles|view on youtube|watch on youtube|options|\d{1,2}(:\d{2}){1,2})$/i;

  function scanPage() {
    const found = new Map(); // id -> {id,title,score}
    for (const a of deepAll("a[href]")) {
      const m = a.href.match(M.ID_RE);
      if (!m) continue;
      let title, score;
      const tEl = a.querySelector('[id*="video-title"]');
      if (/video-title/.test(a.id) || tEl) { title = (tEl && tEl.textContent) || a.getAttribute("title") || a.textContent; score = 3; }
      else if (a.getAttribute("title")) { title = a.getAttribute("title"); score = 2; }
      else { title = a.textContent; score = 1; }
      title = clean(title);
      if (title.length < 2 || GENERIC.test(title)) continue;
      const prev = found.get(m[1]);
      if (!prev || score > prev.score) found.set(m[1], { id: m[1], title, score });
    }
    // The video currently being watched on youtube.com
    const cur = location.hostname === "www.youtube.com" && M.parseId(location.href);
    if (cur && !found.has(cur)) {
      const t = clean(document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, ""));
      if (t && t !== "YouTube") found.set(cur, { id: cur, title: t, score: 0 });
    }
    return [...found.values()].map(({ id, title }) => ({ id, title }));
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === "open-picker") {
      if (document.hasFocus()) trigger(0);
    } else if (msg.type === "scan") {
      if (window === window.top) reply({ videos: scanPage(), url: location.href });
    }
  });
})();
