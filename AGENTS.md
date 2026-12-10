# AGENTS.md

This repository holds a collection of browser extensions.

## Layout

**Each extension lives in its own top-level subfolder.** One folder = one extension, fully self-contained:

```
web-extensions/
├── AGENTS.md
├── youtube-filter/        # one extension
│   ├── manifest.json
│   ├── README.md
│   └── ...
└── <next-extension>/      # another extension, same shape
```

Rules:

- Never put extension files at the repository root. The root only holds repo-wide files (`AGENTS.md`, `CLAUDE.md`, `.gitignore`, a future root `README.md`).
- A new extension gets a new kebab-case folder (e.g. `reddit-cleaner/`) with its own `manifest.json` and `README.md`.
- Extensions do not import files from each other. If code really needs sharing later, agree on a `shared/` folder first rather than reaching across extension folders.
- Each extension folder must be loadable as-is with "Load unpacked" (no build step) unless that extension's README documents one.

## Extensions

| Folder | What it does |
|---|---|
| `youtube-filter/` | Hides YouTube video cards by channel or keyword, adds 0.25-step playback speed control, and keeps videos opened in background tabs from autoplaying. |

Update this table when adding an extension.

## Conventions

- **Manifest V3 only.** `background.service_worker`, `chrome.action`, `chrome.scripting`; never MV2 APIs.
- **Target browsers: Chrome and Brave** (both Chromium). Don't use Firefox/Safari-only APIs; Firefox support can come later.
- Plain JavaScript, HTML and CSS; no bundler or framework unless an extension clearly needs one.
- Request the fewest permissions possible and scope content scripts / host permissions to specific sites.
- No inline scripts or inline event handlers in extension pages (MV3 CSP).
- Use `async`/`await`, not `.then()` chains.
- Only reference icon files that actually exist.
- Each extension's `README.md` covers: features, how to load it unpacked, and how it works / known limitations.

## Testing an extension locally

1. Open `chrome://extensions` (Chrome) or `brave://extensions` (Brave).
2. Enable **Developer mode**.
3. **Load unpacked** → select the extension's folder (e.g. `youtube-filter/`).
4. After editing files, press the reload icon on the extension card and reload the target page.
