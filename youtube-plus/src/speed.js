// Playback speed in 0.25 steps, from a control in the player bar or the popup.
//
// "Remember" off: the speed applies to the current video only; the next video starts at 1×.
// "Remember" on:  the speed is saved and applied to every video that loads afterwards.

(() => {
  const AUTO_CHANGE_WINDOW_MS = 2500; // YouTube resets the speed itself right after a video loads
  const CONTROL_CLASS = 'ytf-speed';

  let settings = { ...YTF_DEFAULTS };
  let wanted = null; // the speed this script set for the current video
  let loadedAt = 0;

  // ---------------------------------------------------------------------------
  // Video and speed

  function isMainVideo(el) {
    return el instanceof HTMLVideoElement && el.matches('video.html5-main-video, #shorts-player video');
  }

  /** The video the user is watching: a visible main video, preferring one that's playing. */
  function getVideo() {
    const videos = [...document.querySelectorAll('video.html5-main-video, #shorts-player video')]
      .filter((v) => v.isConnected && v.offsetWidth > 0 && v.offsetHeight > 0);
    return videos.find((v) => !v.paused) ?? videos[0] ?? null;
  }

  function applyRate(video, rate) {
    wanted = rate;
    if (video.playbackRate !== rate) video.playbackRate = rate;
    updateControls();
  }

  async function setRate(rate) {
    const video = getVideo();
    if (!video) return null;
    rate = Math.min(YTF_SPEED.max, Math.max(YTF_SPEED.min, rate));
    applyRate(video, rate);
    if (settings.rememberSpeed && settings.savedSpeed !== rate) {
      settings.savedSpeed = rate;
      await chrome.storage.sync.set({ savedSpeed: rate });
    }
    return rate;
  }

  async function step(direction) {
    const video = getVideo();
    return video ? setRate(ytfStepSpeed(video.playbackRate, direction)) : null;
  }

  async function setRemember(remember) {
    const video = getVideo();
    const patch = { rememberSpeed: remember };
    if (remember && video) patch.savedSpeed = video.playbackRate;
    Object.assign(settings, patch);
    updateControls();
    await chrome.storage.sync.set(patch);
    const rate = ytfFormatSpeed(settings.savedSpeed);
    flash(remember ? `${rate} for all videos` : 'Speed for this video only');
  }

  // A new video (or ad) started loading in a main player.
  document.addEventListener(
    'loadstart',
    (event) => {
      const video = event.target;
      if (!isMainVideo(video)) return;
      loadedAt = performance.now();
      ensureControls();
      if (settings.rememberSpeed) {
        applyRate(video, settings.savedSpeed);
      } else if (wanted !== null) {
        // The previous speed was for that video only.
        const previous = wanted;
        wanted = null;
        if (video.playbackRate === previous && previous !== 1) video.playbackRate = 1;
        updateControls();
      }
    },
    true
  );

  document.addEventListener(
    'ratechange',
    (event) => {
      const video = event.target;
      if (!isMainVideo(video) || video.playbackRate === wanted) return updateControls();
      const justLoaded = performance.now() - loadedAt < AUTO_CHANGE_WINDOW_MS;
      if (settings.rememberSpeed && justLoaded) {
        // YouTube's own reset after loading: put the remembered speed back.
        applyRate(video, settings.savedSpeed);
        return;
      }
      // Changed from YouTube's own menu or shortcuts: follow it.
      wanted = video.playbackRate;
      if (settings.rememberSpeed && !justLoaded && settings.savedSpeed !== wanted) {
        settings.savedSpeed = wanted;
        chrome.storage.sync.set({ savedSpeed: wanted }).catch(() => {});
      }
      updateControls();
    },
    true
  );

  // ---------------------------------------------------------------------------
  // Control in the player bar:  [−] 1.25× [+] [pin] [⟲10] [10⟳]

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function icon(pathData) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    svg.append(path);
    return svg;
  }
  const ICON_MINUS = 'M6 11h12v2H6z';
  const ICON_PLUS = 'M11 6h2v5h5v2h-5v5h-2v-5H6v-2h5z';
  const ICON_BACK10 = 'M11.99 5V1l-5 5 5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6h-2c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z';
  const ICON_FWD10 = 'M12.01 5V1l5 5-5 5V7c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6h2c0 4.42-3.58 8-8 8s-8-3.58-8-8 3.58-8 8-8z';
  const SEEK_SECONDS = 10;
  const ICON_PIN = 'M16 3H8v2h1v6l-2 3v2h4.2v5h1.6v-5H17v-2l-2-3V5h1z';

  function makeButton(part, label, child) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${CONTROL_CLASS}-${part}`;
    button.dataset.ytfSpeed = part;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.append(child);
    return button;
  }

  // YouTube/Material "replay 10" and "forward 10" glyphs: circular arrow with "10" drawn as paths.
  const DIGITS_10 =
    'M10.9 15.8H9.8v-4.3l-1.3.4v-.9l2.3-.8h.1zM15.6 13.6c0 .7-.1 1.3-.4 1.7s-.7.6-1.3.6-1-.2-1.3-.6-.4-.9-.4-1.6v-.9c0-.7.1-1.3.4-1.7s.7-.6 1.3-.6 1 .2 1.3.6.4.9.4 1.6v.9zm-1.1-1c0-.4-.1-.8-.2-1s-.3-.3-.5-.3-.4.1-.5.3-.2.5-.2.9v1.2c0 .4.1.8.2 1s.3.3.5.3.4-.1.5-.3.2-.5.2-1v-1.1z';

  function seekIcon(pathData) {
    const svg = icon(pathData);
    const digits = document.createElementNS(SVG_NS, 'path');
    digits.setAttribute('d', DIGITS_10);
    svg.append(digits);
    return svg;
  }

  function seek(seconds) {
    const video = getVideo();
    if (!video || !Number.isFinite(video.currentTime)) return null;
    const end = Number.isFinite(video.duration) ? video.duration : Infinity;
    video.currentTime = Math.min(end, Math.max(0, video.currentTime + seconds));
    return video.currentTime;
  }

  function ensureControls() {
    let added = false;
    for (const bar of document.querySelectorAll('#movie_player .ytp-right-controls')) {
      if (bar.querySelector(`:scope > .${CONTROL_CLASS}`)) continue;
      added = true;
      const box = document.createElement('div');
      box.className = CONTROL_CLASS;
      box.append(
        makeButton('down', 'Slower (−0.25)', icon(ICON_MINUS)),
        makeButton('reset', 'Speed: click to reset to 1×', document.createTextNode('1×')),
        makeButton('up', 'Faster (+0.25)', icon(ICON_PLUS)),
        makeButton('pin', 'Remember this speed for all videos', icon(ICON_PIN)),
        makeButton('back', `Back ${SEEK_SECONDS} seconds`, seekIcon(ICON_BACK10)),
        makeButton('fwd', `Forward ${SEEK_SECONDS} seconds`, seekIcon(ICON_FWD10))
      );
      bar.prepend(box);
    }
    if (added) updateControls();
  }

  function updateControls() {
    const boxes = document.querySelectorAll(`.${CONTROL_CLASS}`);
    if (!boxes.length) return;
    const video = getVideo();
    const rate = video?.playbackRate ?? 1;
    for (const box of boxes) {
      box.querySelector('[data-ytf-speed="reset"]').textContent = ytfFormatSpeed(rate);
      box.querySelector('[data-ytf-speed="down"]').disabled = rate <= YTF_SPEED.min;
      box.querySelector('[data-ytf-speed="up"]').disabled = rate >= YTF_SPEED.max;
      const pin = box.querySelector('[data-ytf-speed="pin"]');
      pin.setAttribute('aria-pressed', String(settings.rememberSpeed));
      const pinLabel = settings.rememberSpeed
        ? `Remembering ${ytfFormatSpeed(settings.savedSpeed)} for all videos (click for this video only)`
        : 'Speed applies to this video only (click to remember for all videos)';
      pin.title = pinLabel;
      pin.setAttribute('aria-label', pinLabel);
    }
  }

  // Brief message over the player, like YouTube's own speed bezel.
  let flashTimer = 0;
  function flash(text) {
    const player = document.querySelector('#movie_player');
    if (!player) return;
    let note = player.querySelector(':scope > .ytf-speed-flash');
    if (!note) {
      note = document.createElement('div');
      note.className = 'ytf-speed-flash';
      note.setAttribute('role', 'status');
      player.append(note);
    }
    note.textContent = text;
    note.hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (note.hidden = true), 1400);
  }

  function onControlEvent(event) {
    const button = event.target instanceof Element && event.target.closest('[data-ytf-speed]');
    if (!button) return;
    // Keep YouTube from treating the click as play/pause or hiding the controls.
    event.stopPropagation();
    if (event.type !== 'click') return;
    event.preventDefault();
    (async () => {
      try {
        const action = button.dataset.ytfSpeed;
        if (action === 'pin') return await setRemember(!settings.rememberSpeed);
        if (action === 'back' || action === 'fwd') {
          const seconds = action === 'fwd' ? SEEK_SECONDS : -SEEK_SECONDS;
          if (seek(seconds) !== null) flash(`${seconds > 0 ? '+' : '−'}${SEEK_SECONDS}s`);
          return;
        }
        const rate = action === 'reset' ? await setRate(1) : await step(action === 'up' ? 1 : -1);
        if (rate !== null) flash(ytfFormatSpeed(rate));
      } catch (err) {
        console.warn('[YouTube Plus] Speed change failed', err);
      }
    })();
  }
  for (const type of ['click', 'dblclick', 'mousedown', 'pointerdown', 'mouseup']) {
    document.addEventListener(type, onControlEvent, true);
  }

  // The player bar exists once a video loads; YouTube also fires this after every in-app navigation.
  // Checking at these moments avoids watching the whole page for changes.
  document.addEventListener('yt-navigate-finish', ensureControls);
  document.addEventListener('playing', (event) => isMainVideo(event.target) && ensureControls(), true);

  // ---------------------------------------------------------------------------
  // Popup messages and settings

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (typeof message?.type !== 'string' || !message.type.startsWith('ytf:speed')) return;
    (async () => {
      try {
        if (message.type === 'ytf:speed:step') await step(message.direction);
        else if (message.type === 'ytf:speed:set') await setRate(message.rate);
        else if (message.type === 'ytf:speed:seek') seek(message.seconds);
        else if (message.type === 'ytf:speed:remember') await setRemember(message.remember);
        const video = getVideo();
        sendResponse({ rate: video ? video.playbackRate : null });
      } catch (err) {
        sendResponse({ error: err.message });
      }
    })();
    return true;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    let relevant = false;
    for (const key of ['rememberSpeed', 'savedSpeed']) {
      if (key in changes) {
        settings[key] = changes[key].newValue ?? YTF_DEFAULTS[key];
        relevant = true;
      }
    }
    if (relevant) updateControls();
  });

  (async () => {
    settings = await ytfLoadSettings();
    const video = getVideo();
    // Content scripts can start after the first video already began loading.
    if (video && settings.rememberSpeed && video.playbackRate !== settings.savedSpeed) {
      loadedAt = performance.now();
      applyRate(video, settings.savedSpeed);
    }
    ensureControls();
  })();
})();
