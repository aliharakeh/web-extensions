// Hides YouTube video cards whose channel or text matches the user's block lists,
// and shows a floating "block" button over the hovered card to block its channel.
//
// Built to stay out of the way of page load:
// - With no rules (or hiding turned off), nothing watches the page at all.
// - With rules, only cards that were added or changed are checked, once per frame,
//   right before paint (so blocked cards never flash). Hidden tabs do no work until shown.
// - The block button is a single element, created on the first hover over a card.
//   Nothing is inserted into YouTube's own cards.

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
  // YouTube's hover preview player sits on top of the card; hovering it still counts as the card.
  const PREVIEW_SELECTOR = 'ytd-video-preview, #video-preview';
  const BLOCKED_ATTR = 'data-ytf-blocked';

  let settings = { ...YTF_DEFAULTS };
  let rules = { keywords: [], names: new Set(), handles: new Set() };
  let filtering = false;
  let generation = 0; // bumped whenever rules change, invalidates the per-card cache
  const cache = new WeakMap(); // card -> { generation, text }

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

  /** Some cards wrap other cards (e.g. a home grid item around a lockup); use the outermost. */
  function outermostCard(el) {
    let card = el.closest(CARD_SELECTOR);
    if (!card) return null;
    for (let up = card.parentElement?.closest(CARD_SELECTOR); up; up = up.parentElement?.closest(CARD_SELECTOR)) {
      card = up;
    }
    return card;
  }

  function checkCard(card) {
    // YouTube recycles card elements for new videos, so re-check whenever the text changes.
    const text = card.textContent;
    const cached = cache.get(card);
    if (cached && cached.generation === generation && cached.text === text) return;
    cache.set(card, { generation, text });
    const blocked = isBlocked(card, text);
    if (blocked !== card.hasAttribute(BLOCKED_ATTR)) card.toggleAttribute(BLOCKED_ATTR, blocked);
  }

  // ---------------------------------------------------------------------------
  // Watching the page (only while there is something to filter)

  const addedNodes = new Set(); // check the node and everything inside it
  const changedNodes = new Set(); // check the card the node belongs to
  let frame = 0;

  function onMutations(records) {
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) if (node.nodeType === 1) addedNodes.add(node);
        changedNodes.add(record.target);
      } else if (record.target.parentElement) {
        changedNodes.add(record.target.parentElement);
      }
    }
    frame ||= requestAnimationFrame(processPending);
  }

  function processPending() {
    frame = 0;
    const cards = new Set();
    for (const node of addedNodes) {
      if (!node.isConnected) continue;
      const card = outermostCard(node);
      if (card) cards.add(card);
      // Cards inside a newly added container (e.g. a grid section).
      if (!card) for (const inner of node.querySelectorAll(CARD_SELECTOR)) cards.add(outermostCard(inner));
    }
    for (const node of changedNodes) {
      if (!node.isConnected || node === document.documentElement || node === document.body) continue;
      const card = outermostCard(node);
      if (card) cards.add(card);
    }
    addedNodes.clear();
    changedNodes.clear();
    for (const card of cards) checkCard(card);
  }

  const observer = new MutationObserver(onMutations);
  let observing = false;

  function fullScan() {
    const cards = new Set();
    for (const card of document.querySelectorAll(CARD_SELECTOR)) cards.add(outermostCard(card));
    for (const card of cards) checkCard(card);
  }

  function applySettings() {
    compileRules();
    if (filtering) {
      if (!observing) {
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
        observing = true;
      }
      fullScan();
    } else {
      if (observing) {
        observer.disconnect();
        observing = false;
        addedNodes.clear();
        changedNodes.clear();
      }
      for (const el of document.querySelectorAll(`[${BLOCKED_ATTR}]`)) el.removeAttribute(BLOCKED_ATTR);
    }
    if (!settings.showBlockButton) ui.hideButton();
  }

  // ---------------------------------------------------------------------------
  // Floating block button, menu and toast, in a shadow root so YouTube's CSS can't reach them

  const ui = (() => {
    let host, button, menu, menuButton, toast, toastText, toastUndo;
    let toastTimer = 0;
    let hoveredCard = null; // card the button is shown for
    let menuCard = null; // card the open menu is for
    let pending = null; // { rule } for the open menu
    let lastBlocked = null;

    const STYLE = `
      :host { all: initial; }
      .block-btn {
        position: fixed; left: 0; top: 0; z-index: 2147483000;
        display: grid; place-items: center;
        width: 26px; height: 26px; padding: 0;
        border: 0; border-radius: 50%;
        background: rgb(15 15 15 / 0.75); color: #fff;
        cursor: pointer;
      }
      .block-btn[hidden] { display: none; }
      .block-btn:hover { background: #cc0000; }
      .block-btn:focus-visible { outline: 2px solid #3ea6ff; outline-offset: 1px; }
      .block-btn svg {
        width: 16px; height: 16px; fill: none; stroke: currentColor;
        stroke-width: 2.4; stroke-linecap: round; pointer-events: none;
      }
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
      .toast button[hidden] { display: none; }
      * { --bg: #fff; --fg: #0f0f0f; --muted: #606060; --hover: rgb(0 0 0 / 0.08); }
      :host([dark]) * { --bg: #282828; --fg: #f1f1f1; --muted: #aaa; --hover: rgb(255 255 255 / 0.1); }
    `;

    function blockIcon() {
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

    function build() {
      if (host?.isConnected) return;
      host = document.createElement('ytf-ui');
      const root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = STYLE;

      button = document.createElement('button');
      button.type = 'button';
      button.className = 'block-btn';
      button.hidden = true;
      button.title = 'Block this channel';
      button.setAttribute('aria-label', 'Block this channel');
      button.append(blockIcon());
      button.addEventListener('click', () => hoveredCard && openMenu(hoveredCard));

      menu = document.createElement('div');
      menu.className = 'menu';
      menu.popover = 'auto';
      menu.setAttribute('role', 'menu');
      const label = document.createElement('div');
      label.className = 'label';
      label.textContent = 'YouTube Filter';
      menuButton = document.createElement('button');
      menuButton.type = 'button';
      menuButton.setAttribute('role', 'menuitem');
      menuButton.addEventListener('click', () => {
        menu.hidePopover();
        if (pending) blockChannel(pending.rule);
      });
      menu.append(label, menuButton);
      menu.addEventListener('toggle', (event) => {
        if (event.newState === 'closed') menuCard = null;
      });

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

      root.append(style, button, menu, toast);
      document.documentElement.append(host);
    }

    // --- Hover tracking: one passive listener, no work until a card is hovered ---

    function showButtonFor(card) {
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return hideButton();
      build();
      hoveredCard = card;
      // Bottom-right corner of the card, away from the thumbnail's preview and YouTube's buttons.
      button.style.translate = `${Math.round(rect.right - 30)}px ${Math.round(rect.bottom - 30)}px`;
      button.hidden = false;
    }

    function hideButton() {
      hoveredCard = null;
      if (button) button.hidden = true;
    }

    document.addEventListener(
      'pointerover',
      (event) => {
        if (!settings.showBlockButton || event.pointerType === 'touch') return;
        const target = event.target;
        if (target === host || !(target instanceof Element)) return; // over our own button
        if (hoveredCard && target.closest(PREVIEW_SELECTOR)) return;
        const card = outermostCard(target);
        if (card === hoveredCard) return;
        if (card) showButtonFor(card);
        else hideButton();
      },
      { passive: true }
    );

    // Cards move when the page scrolls; hide until the pointer moves onto a card again.
    window.addEventListener(
      'scroll',
      () => {
        if (hoveredCard) hideButton();
        if (menuCard && menu.matches(':popover-open')) menu.hidePopover();
      },
      { capture: true, passive: true }
    );

    // --- Menu and toast ---

    function openMenu(card) {
      host.toggleAttribute('dark', document.documentElement.hasAttribute('dark'));
      const { displayName, handles } = channelInfo(card);
      // Prefer the display name: it shows on every kind of card, the @handle doesn't.
      const rule = displayName || [...handles][0] || '';
      pending = rule ? { rule } : null;
      menuCard = card;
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
      hideButton();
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

    return { hideButton };
  })();

  // ---------------------------------------------------------------------------
  // Settings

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
