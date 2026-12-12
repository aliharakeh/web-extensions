# YouTube Plus

A Manifest V3 extension for Chrome and Brave that cleans up YouTube.

## Features

- **Block channels.** Hide every video card from a channel, by display name (any letter case) or by `@handle`.
- **Block words.** Hide cards whose title or other card text (channel, badges, description snippet) contains a word or phrase. Plain entries match whole words: `ai` hides "New AI model" but not "said". Write `/pattern/` for a regular expression; matching is always case-insensitive.
- **Block from the video card.** Hover any video and click the small round block button in its bottom-right corner, then **Block channel "…"**. A toast confirms it and offers **Undo**. The button can be turned off in the popup.
- Applies to the home feed, search results, the watch-page sidebar, channel pages, subscriptions and Shorts shelves. Changes apply right away, without reloading the page.
- **Skip 10 seconds back / forward** with the ⟲10 / 10⟳ buttons in the player bar.
- **Playback speed in 0.25 steps** (0.25× to 4×), from a `− 1.25× +` control in the player bar or from the popup. Click the speed value to reset to 1×.
  - **Pin off (default):** the speed applies to the current video only; the next one starts at 1×.
  - **Pin on** ("Remember for all future videos" in the popup): the current speed is saved and every video you open afterwards starts at it, in all tabs. Changing the speed while pinned updates the saved speed.
- **No autoplay in background tabs** (on by default). A video opened in a tab you're not looking at starts paused. Your first click or key press on that page turns the guard off, so switching tabs later never pauses the video.

All settings live in the browser's synced extension storage. Nothing is sent anywhere.

## Install (unpacked)

1. Go to `chrome://extensions` (Chrome) or `brave://extensions` (Brave).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `youtube-plus/` folder.
4. Pin the extension and open its popup to add channels and words.

## How it works

| File | Role |
|---|---|
| `src/shared.js` | Default settings, text normalization, keyword/regex compilation (used by the content scripts and the popup). |
| `src/filter.js` | Marks matching video cards with `data-ytf-blocked`, and shows the floating block button, its menu and the undo toast. |
| `src/filter.css` | Hides marked cards. |
| `src/autoplay-guard.js` | If the page loaded in a hidden tab, pauses any video that starts until the user first clicks or presses a key on the page. |
| `src/speed.js`, `src/speed.css` | Speed control in the player bar; sets the video's playback rate, re-applies the remembered speed when a new video loads, and answers the popup's speed messages. |
| `popup/` | Settings UI. |
| `icons/`, `tools/make-icons.mjs` | Extension icons; regenerate with `node tools/make-icons.mjs` after editing the script. |

## Page-load impact

The extension is built to add as little work as possible to YouTube's page load:

- With no blocked channels or words (or hiding turned off), the filter doesn't watch the page at all.
- With rules, only cards that were just added or changed are checked, batched once per frame right before the page paints, so blocked cards never flash. Background tabs do no filtering work until you switch to them.
- The block button is a single element created on your first hover over a video; nothing is added to YouTube's own cards.
- The speed control loads after the page is ready and only looks for the player when a video starts or YouTube finishes navigating.
- Settings are read from storage once per page.

## Known limitations

- Only the desktop site (`www.youtube.com`) is covered, not `m.youtube.com` or embedded players on other sites.
- YouTube renames its card elements from time to time. If cards stop being hidden, update `CARD_SELECTOR` / `channelInfo()` in `src/filter.js`.
- Starting a background-opened video from the browser's or OS's media controls, without clicking or pressing a key on the page, is paused like autoplay. Click play on the page instead.
- The card button blocks by the channel's display name, since that appears on every kind of card (the sidebar cards don't link to the channel's @handle). Two channels with the exact same name would both be hidden.
- Speeds set by the extension aren't reflected in YouTube's own ⚙ speed menu (it may still say "Normal"). Picking a speed from that menu works and is followed by the extension.
- While the speed is pinned, a speed change made in YouTube's own menu during the first ~2 seconds of a new video is overridden by the remembered speed.
- Above 4× browsers mute the audio, so the range stops there.
- Each list is limited by Chrome's sync storage quota (about 8 KB per list, a few hundred entries).
