# RippleLink

Easily add links to your videos in descriptions and replies to other comments for better internal linking and self-promotion.

## Install (Chrome or Edge, Windows)
1. Unzip `ripplelink.zip` somewhere permanent, e.g. `C:\Users\<you>\source\repos\ripplelink`.
2. Go to `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `ripplelink` folder.
4. Pin the extension's icon to the toolbar.

## Build your video library
- **Studio:** open YouTube Studio, then **Content**. Click the extension icon, then **Add / import videos**, then **Import from this page**. Tick the videos you want and click **Add selected**. Set *Rows per page* to 50 and import each page.
- **Latest uploads:** **Fetch latest uploads** adds your 15 most recent public videos. Your channel ID is picked up automatically the first time you open the popup on Studio.
- **One video:** paste its URL or ID. The title is fetched for you. For a private video, type the title yourself.

## Insert a link
Click into any comment, reply or description box, then do one of these:
- press **Alt+Shift+V**
- type **;;**
- right-click the box and choose **Insert link to my video…**

Type to search, use ↑/↓ to choose, and press **Enter**. The link goes in where your cursor is. Videos you used recently appear first.
Click a video in the popup to copy its link instead.

## Settings (⚙ in the popup)
- Link template using `{title}`, `{url}` and `{id}` (default: `{title}: {url}`).
- Short `youtu.be` links or full `watch?v=` links.
- Change or turn off the `;;` trigger. To change the keyboard shortcut, go to `chrome://extensions/shortcuts`.
- Back up and restore your library as a JSON file.

Your library is saved only in your browser's extension storage. Your settings sync through your browser profile.
