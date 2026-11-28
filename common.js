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
