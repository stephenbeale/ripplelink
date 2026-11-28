// Shared helpers used by the content script, popup and options page.
globalThis.MVL = globalThis.MVL || {
  DEFAULTS: {
    template: "{title}: {url}",
    urlStyle: "short",        // "short" = youtu.be/ID, "long" = youtube.com/watch?v=ID
    inlineTrigger: true,      // type the trigger text in a box to open the picker
    triggerText: ";;",
    channelId: "",
    relatedHeader: "▶ More videos you might like:",
    relatedCount: 5
  },

  VID_RE: /(?:[?&]v=|\/video\/|\/shorts\/|youtu\.be\/|\/embed\/|\/live\/)([\w-]{11})(?![\w-])/,
  LIST_RE: /(?:[?&]list=|\/playlist\/)([\w-]{12,})/,

  // Returns {kind: "video"|"playlist", id} or null.
  parseRef(s) {
    s = (s || "").trim();
    if (/^[\w-]{11}$/.test(s)) return { kind: "video", id: s };
    const v = s.match(this.VID_RE);
    if (v) return { kind: "video", id: v[1] };
    const l = s.match(this.LIST_RE) || s.match(/^((?:PL|OL|UU)[\w-]{10,})$/);
    if (l && !/^(RD|WL$|LL$)/.test(l[1])) return { kind: "playlist", id: l[1] };
    return null;
  },
  parseId(s) { const r = this.parseRef(s); return r && r.kind === "video" ? r.id : null; },

  url(item, style) {
    if (item.kind === "playlist") return `https://www.youtube.com/playlist?list=${item.id}`;
    return style === "long" ? `https://www.youtube.com/watch?v=${item.id}` : `https://youtu.be/${item.id}`;
  },

  format(item, s) {
    return (s.template || "{url}")
      .replace(/\{title\}/g, item.title)
      .replace(/\{url\}/g, this.url(item, s.urlStyle))
      .replace(/\{id\}/g, item.id);
  },

  thumb(item) { return item.kind === "playlist" ? "" : `https://i.ytimg.com/vi/${item.id}/default.jpg`; },

  async getSettings() { return chrome.storage.sync.get(this.DEFAULTS); },

  // "videos" holds both videos and playlists (kind field).
  async getVideos() {
    const { videos = [] } = await chrome.storage.local.get("videos");
    for (const v of videos) v.kind = v.kind || "video";
    return videos;
  },
  async saveVideos(videos) { await chrome.storage.local.set({ videos }); },

  async getSnippets() { return (await chrome.storage.local.get("snippets")).snippets || []; },
  async saveSnippets(snippets) { await chrome.storage.local.set({ snippets }); },

  // list: [{id, title, kind?, published?}] in newest-first order -> {added, updated}
  async mergeVideos(list) {
    const videos = await this.getVideos();
    const byId = new Map(videos.map(v => [v.id, v]));
    let added = 0, updated = 0;
    const now = Date.now();
    list.forEach((n, i) => {
      if (!n.id) return;
      const e = byId.get(n.id);
      if (!e) {
        byId.set(n.id, { id: n.id, kind: n.kind || "video", title: n.title || n.id,
          published: n.published || 0, addedAt: now - i, lastUsed: 0 });
        added++;
      } else if (n.title && n.title !== e.title) {
        e.title = n.title;
        if (n.published) e.published = n.published;
        updated++;
      }
    });
    await this.saveVideos([...byId.values()]);
    return { added, updated };
  },

  async markUsed(id) {
    const videos = await this.getVideos();
    const v = videos.find(x => x.id === id);
    if (v) { v.lastUsed = Date.now(); await this.saveVideos(videos); }
  },

  newest: (a, b) => (b.published || b.addedAt || 0) - (a.published || a.addedAt || 0),

  search(items, q, textOf = v => v.title) {
    const toks = (q || "").toLowerCase().split(/\s+/).filter(Boolean);
    const r = toks.length
      ? items.filter(v => { const t = textOf(v).toLowerCase(); return toks.every(k => t.includes(k)); })
      : items.slice();
    return r.sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0) || this.newest(a, b));
  },

  // Latest ~15 public uploads from the channel's RSS feed.
  async fetchFeed(channelId) {
    const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`);
    if (!r.ok) throw new Error("feed " + r.status);
    const xml = await r.text();
    const dec = s => (s || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n));
    return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
      kind: "video",
      id: (e.match(/<yt:videoId>([^<]+)</) || [])[1],
      title: dec((e.match(/<title>([^<]*)</) || [])[1]),
      published: Date.parse((e.match(/<published>([^<]+)</) || [])[1] || "") || 0
    })).filter(v => v.id);
  },

  // ---------- full channel sync ----------
  // Reads the channel's public Videos / Shorts / Live / Playlists tabs (the same data
  // youtube.com shows) and follows "load more" continuations. Works in the service worker.

  // Pull a JSON object assigned to `name` in a page's inline <script>.
  extractJson(html, name) {
    const at = html.search(new RegExp(`(?:var\\s+${name}|window\\[["']${name}["']\\])\\s*=\\s*\\{`));
    if (at < 0) return null;
    let i = html.indexOf("{", at), depth = 0, inStr = false, esc = false;
    const start = i;
    for (; i < html.length; i++) {
      const c = html[i];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; }
      else if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; }
  },

  text(t) {
    if (!t) return "";
    if (typeof t === "string") return t;
    return t.simpleText || t.content || (t.runs || []).map(r => r.text).join("") || "";
  },

  // Walk any YouTube JSON, collecting items of `kind` into `out`; returns the next-page token.
  walkYt(node, out, kind) {
    let token = null;
    const visit = (n) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) { n.forEach(visit); return; }
      for (const [k, v] of Object.entries(n)) {
        if (!v || typeof v !== "object") continue;
        if (kind === "video") {
          if ((k === "videoRenderer" || k === "gridVideoRenderer") && v.videoId) {
            out.set(v.videoId, { kind, id: v.videoId, title: this.text(v.title) });
            continue;
          }
          if (k === "reelItemRenderer" && v.videoId) {
            out.set(v.videoId, { kind, id: v.videoId, title: this.text(v.headline) });
            continue;
          }
          if (k === "shortsLockupViewModel") {
            const id = v.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
            if (id) out.set(id, { kind, id, title: this.text(v.overlayMetadata?.primaryText) || this.text(v.accessibilityText) });
            continue;
          }
        }
        if (kind === "playlist" && (k === "gridPlaylistRenderer" || k === "playlistRenderer") && v.playlistId) {
          out.set(v.playlistId, { kind, id: v.playlistId, title: this.text(v.title) });
          continue;
        }
        if (k === "lockupViewModel" && v.contentId) {
          const isList = /PLAYLIST/.test(v.contentType || "");
          if (isList === (kind === "playlist")) {
            out.set(v.contentId, { kind, id: v.contentId,
              title: this.text(v.metadata?.lockupMetadataViewModel?.title) });
          }
          continue;
        }
        if (k === "continuationItemRenderer") {
          const find = (x) => {
            if (!x || typeof x !== "object" || token) return;
            if (x.continuationCommand?.token) { token = x.continuationCommand.token; return; }
            Object.values(x).forEach(find);
          };
          find(v);
          continue;
        }
        visit(v);
      }
    };
    visit(node);
    return token;
  },

  async scrapeTab(url, kind) {
    const r = await fetch(url, { credentials: "include", headers: { "Accept-Language": "en" } });
    if (!r.ok) return [];
    const html = await r.text();
    const data = this.extractJson(html, "ytInitialData");
    if (!data) return [];
    const key = (html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1];
    const ver = (html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/) || [])[1] || "2.20250101.00.00";
    const items = new Map();
    let token = this.walkYt(data, items, kind);
    for (let page = 0; token && page < 60; page++) {
      const res = await fetch(`https://www.youtube.com/youtubei/v1/browse?prettyPrint=false${key ? "&key=" + key : ""}`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: ver, hl: "en" } }, continuation: token })
      });
      if (!res.ok) break;
      token = this.walkYt(await res.json(), items, kind);
    }
    return [...items.values()].filter(v => v.title);
  },

  // Sync everything public on the channel into the library. Returns {added, updated, total}.
  async syncChannel(channelId) {
    const base = `https://www.youtube.com/channel/${channelId}`;
    const found = [];
    for (const [tab, kind] of [["videos", "video"], ["shorts", "video"], ["streams", "video"], ["playlists", "playlist"]]) {
      try { found.push(...await this.scrapeTab(`${base}/${tab}`, kind)); } catch (e) { /* tab missing or blocked */ }
    }
    if (!found.length) {
      // Fall back to the RSS feed (latest 15) if the channel pages couldn't be read.
      try { found.push(...await this.fetchFeed(channelId)); } catch (e) { /* ignore */ }
    }
    const res = await this.mergeVideos(found);
    await chrome.storage.local.set({ lastSync: { channelId, at: Date.now(), total: found.length } });
    return { ...res, total: found.length };
  },

  async needsSync(channelId) {
    const { lastSync } = await chrome.storage.local.get("lastSync");
    return !lastSync || lastSync.channelId !== channelId || Date.now() - lastSync.at > 24 * 3600 * 1000;
  },

  // ---------- related videos ----------
  STOP: new Set("the and for with you your this that from are was how what why when who our out not but all can get has have will just into about more best new video videos part episode ep official full".split(" ")),

  words(t) {
    return new Set((t || "").toLowerCase().split(/[^\p{L}\p{N}]+/u)
      .filter(w => w.length >= 3 && !this.STOP.has(w))
      .map(w => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w)));
  },

  // Videos most like `current` ({id, title}); newest ones fill any gaps. No current = newest.
  related(videos, current, n) {
    const pool = videos.filter(v => v.kind !== "playlist" && v.id !== current?.id);
    const cw = this.words(current?.title);
    const scored = pool.map(v => {
      let score = 0;
      for (const w of this.words(v.title)) if (cw.has(w)) score++;
      return { v, score };
    });
    scored.sort((a, b) => b.score - a.score || this.newest(a.v, b.v));
    return scored.slice(0, n).map(x => x.v);
  },

  relatedBlock(videos, current, s) {
    const list = this.related(videos, current, Number(s.relatedCount) || 5);
    if (!list.length) return "";
    return [s.relatedHeader, ...list.map(v => this.format(v, s))].filter(Boolean).join("\n");
  },

  expandSnippet(text, videos, current, s) {
    return text
      .replace(/\{related\}/g, () => this.relatedBlock(videos, current, s))
      .replace(/\{subscribe\}/g, s.channelId ? `https://www.youtube.com/channel/${s.channelId}?sub_confirmation=1` : "")
      .replace(/\{channel\}/g, s.channelId ? `https://www.youtube.com/channel/${s.channelId}` : "");
  }
};
