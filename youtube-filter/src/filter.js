// Hides YouTube video cards whose channel or text matches the user's block lists,
// and adds a small "block" button to each card for blocking its channel in one click.

(() => {
  // Every kind of video card YouTube renders (home, search, sidebar, channel pages, Shorts).
  const CARD_SELECTOR = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-reel-item-renderer',
    'yt-lockup-view-model',
    'ytm-shorts-lockup-view-model',
    'ytm-shorts-lockup-view-model-v2',
  ].join(',');
  const BLOCKED_ATTR = 'data-ytf-blocked';
  const CARD_ATTR = 'data-ytf-card';
  const BUTTON_CLASS = 'ytf-block-btn';
  const SCAN_INTERVAL_MS = 150;

  let settings = { ...YTF_DEFAULTS };
  let rules = { keywords: [], names: new Set(), handles: new Set() };
  let filtering = false;
  let generation = 0; // bumped whenever rules change, invalidates the per-card cache
  const cache = new WeakMap(); // card -> { generation, text }
  let scanTimer = 0;

  // ---------------------------------------------------------------------------
  // Rules and matching

  function compileRules() {
    const keywords = [];
    for (const rule of settings.blockedKeywords) {
      try {
        const regex = ytfCompileKeyword(rule);
        if (regex) keywords.push(regex);
      } catch (err) {
        console.warn(`[YouTube Filter] Ignoring invalid keyword rule ${rule}`, err);
      }
    }
    const names = new Set();
    const handles = new Set();
    for (const raw of settings.blockedChannels) {
      const rule = ytfNormalize(raw);
      if (!rule) continue;
      (rule.startsWith('@') ? handles : names).add(rule);
    }
    rules = { keywords, names, handles };
    filtering =
      settings.filterEnabled && (keywords.length > 0 || names.size > 0 || handles.size > 0);
    generation++;
  }

  function safeDecode(text) {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  }

  /**
   * Collects what identifies the card's channel. `displayName` is the name as shown on the
   * card (original letter case); `names`/`handles` are normalized for matching.
   */
  function channelInfo(card) {
    let displayName = '';
    const names = new Set();
    const handles = new Set();
    const addName = (text) => {
      const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      displayName ||= clean;
      names.add(ytfNormalize(clean));
    };

    for (const el of card.querySelectorAll('ytd-channel-name #text, #channel-name #text')) {
      addName(el.textContent);
    }
    // Newer "lockup" cards: the first metadata row holds the channel name.
    const firstRow = card.querySelector('yt-content-metadata-view-model [class*="metadata-row"]');
    if (firstRow) addName(firstRow.textContent.split(/[•·]/)[0]);

    for (const link of card.querySelectorAll(
      'a[href^="/@"], a[href^="/channel/"], a[href^="/c/"], a[href^="/user/"]'
    )) {
      addName(link.textContent);
      const parts = link.getAttribute('href').split(/[?#]/)[0].split('/').filter(Boolean);
      if (parts[0]?.startsWith('@')) handles.add(ytfNormalize(safeDecode(parts[0])));
      else if (parts[0] !== 'channel' && parts[1]) addName(safeDecode(parts[1]));
    }
    return { displayName, names, handles };
  }

  function isBlocked(card, text) {
    if (rules.names.size || rules.handles.size) {
      const { names, handles } = channelInfo(card);
      for (const name of names) if (rules.names.has(name)) return true;
      for (const handle of handles) {
        if (rules.handles.has(handle) || rules.names.has(handle.slice(1))) return true;
      }
    }
    if (rules.keywords.length) {
      const haystack = ytfNormalize(text);
      for (const regex of rules.keywords) if (regex.test(haystack)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Block button on each card

  function createBlockIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '8.5');
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '6');
    line.setAttribute('y1', '18');
    line.setAttribute('x2', '18');
    line.setAttribute('y2', '6');
    svg.append(circle, line);
    return svg;
  }

  function ensureButton(card) {
    if (card.querySelector(`:scope > .${BUTTON_CLASS}`)) return;
    card.setAttribute(CARD_ATTR, '');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = BUTTON_CLASS;
    button.title = 'Block this channel';
    button.setAttribute('aria-label', 'Block this channel');
    button.append(createBlockIcon());
    card.append(button);
  }

  function removeButtons() {
    for (const button of document.querySelectorAll(`.${BUTTON_CLASS}`)) button.remove();
    for (const card of document.querySelectorAll(`[${CARD_ATTR}]`)) card.removeAttribute(CARD_ATTR);
  }

  // One listener for all buttons. Capture phase so YouTube's own handlers never see the click.
  function onButtonEvent(event) {
    const button = event.target instanceof Element && event.target.closest(`.${BUTTON_CLASS}`);
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'click') ui.openMenu(button, button.parentElement);
  }
  for (const type of ['click', 'mousedown', 'pointerdown', 'mouseup']) {
    document.addEventListener(type, onButtonEvent, true);
  }

  // ---------------------------------------------------------------------------
  // Menu and toast, rendered in a shadow root so YouTube's CSS can't affect them

  const ui = (() => {
    let host, menu, menuText, menuButton, toast, toastText, toastUndo;
    let toastTimer = 0;
    let pending = null; // { rule } for the open menu
    let lastBlocked = null;

    const STYLE = `
      :host { all: initial; }
      .menu {
        position: fixed; inset: auto; margin: 0;
        min-width: 200px; max-width: 300px; padding: 6px;
        border: 1px solid rgb(128 128 128 / 0.3); border-radius: 10px;
        background: var(--bg); color: var(--fg);
        box-shadow: 0 6px 24px rgb(0 0 0 / 0.25);
        font: 14px/1.35 Roboto, Arial, system-ui, sans-serif;
      }
      .label { padding: 6px 10px 4px; color: var(--muted); font-size: 12px; }
      .menu button {
        display: block; width: 100%; padding: 8px 10px;
        border: 0; border-radius: 6px; background: transparent; color: inherit;
        font: inherit; text-align: left; cursor: pointer;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .menu button:hover, .menu button:focus-visible { background: var(--hover); outline: none; }
      .menu button:disabled { color: var(--muted); cursor: default; background: transparent; }
      .toast {
        position: fixed; left: 24px; bottom: 24px; z-index: 2147483647;
        display: flex; align-items: center; gap: 16px;
        max-width: min(480px, calc(100vw - 48px)); padding: 12px 16px;
        border-radius: 8px; background: #323232; color: #fff;
        box-shadow: 0 4px 16px rgb(0 0 0 / 0.3);
        font: 14px/1.35 Roboto, Arial, system-ui, sans-serif;
      }
      .toast[hidden] { display: none; }
      .toast span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .toast button {
        flex: none; padding: 4px 8px; border: 0; border-radius: 4px;
        background: transparent; color: #3ea6ff; font: inherit; font-weight: 500; cursor: pointer;
      }
      .toast button:hover { background: rgb(255 255 255 / 0.1); }
      * { --bg: #fff; --fg: #0f0f0f; --muted: #606060; --hover: rgb(0 0 0 / 0.08); }
      :host([dark]) * { --bg: #282828; --fg: #f1f1f1; --muted: #aaa; --hover: rgb(255 255 255 / 0.1); }
    `;

    function build() {
      if (host?.isConnected) return;
      host = document.createElement('ytf-ui');
      const root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = STYLE;

      menu = document.createElement('div');
      menu.className = 'menu';
      menu.popover = 'auto';
      menu.setAttribute('role', 'menu');
      menuText = document.createElement('div');
      menuText.className = 'label';
      menuText.textContent = 'YouTube Filter';
      menuButton = document.createElement('button');
      menuButton.type = 'button';
      menuButton.setAttribute('role', 'menuitem');
      menuButton.addEventListener('click', () => {
        menu.hidePopover();
        if (pending) blockChannel(pending.rule);
      });
      menu.append(menuText, menuButton);

      toast = document.createElement('div');
      toast.className = 'toast';
      toast.hidden = true;
      toast.setAttribute('role', 'status');
      toastText = document.createElement('span');
      toastUndo = document.createElement('button');
      toastUndo.type = 'button';
      toastUndo.textContent = 'Undo';
      toastUndo.addEventListener('click', undo);
      toast.append(toastText, toastUndo);

      root.append(style, menu, toast);
      document.documentElement.append(host);
      // Close the menu when the page scrolls, since it's positioned to the button.
      window.addEventListener('scroll', () => menu.matches(':popover-open') && menu.hidePopover(), {
        capture: true,
        passive: true,
      });
    }

    function openMenu(button, card) {
      build();
      host.toggleAttribute('dark', document.documentElement.hasAttribute('dark'));
      const { displayName, handles } = channelInfo(card);
      // Prefer the display name: it shows on every kind of card, the @handle doesn't.
      const rule = displayName || [...handles][0] || '';
      pending = rule ? { rule } : null;
      menuButton.disabled = !rule;
      menuButton.textContent = rule ? `Block channel "${rule}"` : 'Channel not found on this card';
      menuButton.title = menuButton.textContent;

      menu.showPopover();
      const anchor = button.getBoundingClientRect();
      const { width, height } = menu.getBoundingClientRect();
      const left = Math.max(8, Math.min(anchor.right - width, innerWidth - width - 8));
      const below = anchor.bottom + 4;
      const top = below + height > innerHeight - 8 ? Math.max(8, anchor.top - height - 4) : below;
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
      menuButton.focus();
    }

    function showToast(message, canUndo) {
      build();
      toastText.textContent = message;
      toastUndo.hidden = !canUndo;
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => (toast.hidden = true), 6000);
    }

    async function blockChannel(rule) {
      try {
        let added = false;
        await ytfUpdateList('blockedChannels', (list) => {
          if (ytfHasRule(list, rule)) return list;
          added = true;
          return [...list, rule];
        });
        lastBlocked = added ? rule : null;
        const note = settings.filterEnabled ? '' : ' (hiding is turned off in the extension)';
        showToast(
          added ? `Blocked "${rule}"${note}` : `"${rule}" was already blocked${note}`,
          added
        );
      } catch (err) {
        showToast(`Could not block "${rule}": ${err.message}`, false);
      }
    }

    async function undo() {
      const rule = lastBlocked;
      if (!rule) return;
      lastBlocked = null;
      try {
        await ytfUpdateList('blockedChannels', (list) => list.filter((r) => r !== rule));
        showToast(`Unblocked "${rule}"`, false);
      } catch (err) {
        showToast(`Could not undo: ${err.message}`, false);
      }
    }

    return { openMenu };
  })();

  // ---------------------------------------------------------------------------
  // Scanning

  function unblockAll() {
    for (const el of document.querySelectorAll(`[${BLOCKED_ATTR}]`)) {
      el.removeAttribute(BLOCKED_ATTR);
    }
  }

  function isEnabled() {
    return filtering || settings.showBlockButton;
  }

  function scan() {
    scanTimer = 0;
    if (!isEnabled()) return;
    for (const card of document.querySelectorAll(CARD_SELECTOR)) {
      // Some cards wrap other cards (e.g. a home grid item around a lockup); use the outermost.
      if (card.parentElement?.closest(CARD_SELECTOR)) continue;
      if (settings.showBlockButton) ensureButton(card);
      if (!filtering) continue;
      // YouTube recycles card elements for new videos, so re-check whenever the text changes.
      const text = card.textContent;
      const cached = cache.get(card);
      if (cached && cached.generation === generation && cached.text === text) continue;
      cache.set(card, { generation, text });
      card.toggleAttribute(BLOCKED_ATTR, isBlocked(card, text));
    }
  }

  function scheduleScan() {
    if (isEnabled() && !scanTimer) scanTimer = setTimeout(scan, SCAN_INTERVAL_MS);
  }

  function applySettings() {
    compileRules();
    if (!filtering) unblockAll();
    if (!settings.showBlockButton) removeButtons();
    scan();
  }

  new MutationObserver(scheduleScan).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    let relevant = false;
    for (const key of ['filterEnabled', 'blockedChannels', 'blockedKeywords', 'showBlockButton']) {
      if (key in changes) {
        settings[key] = changes[key].newValue ?? YTF_DEFAULTS[key];
        relevant = true;
      }
    }
    if (relevant) applySettings();
  });

  (async () => {
    settings = await ytfLoadSettings();
    applySettings();
  })();
})();
