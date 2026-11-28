# RippleLink

Easily add links to your videos in descriptions and replies to other comments for better internal linking and self-promotion.

## Install (Chrome or Edge, Windows)
1. Unzip `ripplelink.zip` somewhere permanent, e.g. `C:\Users\<you>\source\repos\ripplelink`.
2. Go to `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `ripplelink` folder.
4. Pin the extension's icon to the toolbar.

## Your library syncs itself
Open **YouTube Studio** once. RippleLink reads your channel from Studio and syncs all your public **videos, Shorts, live streams and playlists**. After that it refreshes automatically once a day. You can also click the toolbar icon → **Sync my channel** at any time.

- **Unlisted videos** aren't on your public channel pages. Add them from Studio → Content with toolbar icon → **Add / import videos** → **Import from this page**.
- **One-off items:** paste a video or playlist URL into the popup.

## Insert something
Click into any comment, reply or description box, then do one of these:
- press **Ctrl+Shift+K** (Alt+Shift+V also works)
- type **;;**
- right-click the box and choose **RippleLink: insert…**

A picker opens with filter tabs: **All · Videos · Playlists · Snippets**. Type to filter, press **Tab** to switch tabs, use ↑/↓ to choose, and press **Enter** to insert at your cursor.

- **Related videos block:** a list of your videos that share words with the video you're editing or watching, with your newest videos filling any gaps. Elsewhere it becomes a "latest videos" block.
- **Snippets:** reusable text such as a subscribe prompt, social links or a description footer. Manage them in Settings. Snippets can include `{related}`, `{subscribe}` and `{channel}`.

Click an item in the popup to copy its link instead.

## Settings (⚙ in the popup)
- Link template using `{title}`, `{url}` and `{id}` (default: `{title}: {url}`), plus short `youtu.be` or full `watch?v=` links.
- Related block heading and number of videos.
- Snippet editor.
- Change or turn off the `;;` trigger. To change the keyboard shortcut, go to `chrome://extensions/shortcuts` (or `edge://extensions/shortcuts`).
- Back up and restore your library and snippets as a JSON file.

Your library is saved only in your browser's extension storage. Your settings sync through your browser profile.
