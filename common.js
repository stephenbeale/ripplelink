// Shared helpers used by the content script, popup and options page.
globalThis.MVL = globalThis.MVL || {
  DEFAULTS: {
    template: "{title}: {url}",
    urlStyle: "short",        // "short" = youtu.be/ID, "long" = youtube.com/watch?v=ID
    inlineTrigger: true,      // type the trigger text in a box to open the picker
    triggerText: ";;",
    channelId: ""
  },

  ID_RE: /(?:[?&]v=|\/video\/|\/shorts\/|youtu\.be\/|\/embed\/|\/live\/)([\w-]{11})(?![\w-])/,

  parseId(s) {
    s = (s || "").trim();
    if (/^[\w-]{11}$/.test(s)) return s;
    const m = s.match(this.ID_RE);
    return m ? m[1] : null;
  },

  url(id, style) {
    return style === "long" ? `https://www.youtube.com/watch?v=${id}` : `https://youtu.be/${id}`;
  },

  format(video, settings) {
    return (settings.template || "{url}")
      .replace(/\{title\}/g, video.title)
      .replace(/\{url\}/g, this.url(video.id, settings.urlStyle))
      .replace(/\{id\}/g, video.id);
  },

  thumb(id) { return `https://i.ytimg.com/vi/${id}/default.jpg`; },

  async getSettings() { return chrome.storage.sync.get(this.DEFAULTS); },

  async getVideos() {
    const { videos = [] } = await chrome.storage.local.get("videos");
    return videos;
  },

  async saveVideos(videos) { await chrome.storage.local.set({ videos }); },

  // list: [{id, title, published?}] -> {added, updated}
  async mergeVideos(list) {
    const videos = await this.getVideos();
    const byId = new Map(videos.map(v => [v.id, v]));
    let added = 0, updated = 0;
    for (const n of list) {
      if (!n.id) continue;
      const e = byId.get(n.id);
      if (!e) {
        byId.set(n.id, { id: n.id, title: n.title || n.id, published: n.published || 0, addedAt: Date.now(), lastUsed: 0 });
        added++;
      } else if (n.title && n.title !== e.title) {
        e.title = n.title;
        if (n.published) e.published = n.published;
        updated++;
      }
    }
    await this.saveVideos([...byId.values()]);
    return { added, updated };
  },

  async markUsed(id) {
    const videos = await this.getVideos();
    const v = videos.find(x => x.id === id);
    if (v) { v.lastUsed = Date.now(); await this.saveVideos(videos); }
  },

  search(videos, q) {
    const toks = (q || "").toLowerCase().split(/\s+/).filter(Boolean);
    const r = toks.length
      ? videos.filter(v => { const t = v.title.toLowerCase(); return toks.every(k => t.includes(k)); })
      : videos.slice();
    return r.sort((a, b) =>
      (b.lastUsed || 0) - (a.lastUsed || 0) ||
      (b.published || b.addedAt || 0) - (a.published || a.addedAt || 0));
  }
};
