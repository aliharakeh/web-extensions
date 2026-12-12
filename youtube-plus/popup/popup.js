const statusEl = document.getElementById('status');
let settings = { ...YTF_DEFAULTS };
const renderers = {}; // list key -> render()

function showError(message) {
  statusEl.textContent = message;
}

// Most failures here are the sync storage quota (about 8 KB per list) being exceeded.
async function guard(action) {
  try {
    await action();
    showError('');
    return true;
  } catch (err) {
    showError(`Could not save: ${err.message}`);
    return false;
  }
}

function setupToggle(key) {
  const input = document.getElementById(key);
  input.checked = settings[key];
  input.addEventListener('change', async () => {
    const ok = await guard(() => chrome.storage.sync.set({ [key]: input.checked }));
    if (!ok) input.checked = !input.checked;
  });
}

function setupList(section) {
  const key = section.dataset.key;
  const form = section.querySelector('.add-form');
  const input = form.elements.rule;
  const list = section.querySelector('.items');
  const count = section.querySelector('.count');

  function render() {
    const rules = settings[key];
    count.textContent = rules.length ? `(${rules.length})` : '';
    list.replaceChildren(
      ...rules.map((rule) => {
        const item = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = rule;
        label.title = rule;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Unblock ${rule}`);
        remove.addEventListener('click', () =>
          guard(() => ytfUpdateList(key, (current) => current.filter((r) => r !== rule)))
        );
        item.append(label, remove);
        return item;
      })
    );
  }
  renderers[key] = render;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const rule = input.value.trim();
    if (!rule) return;

    if (key === 'blockedKeywords') {
      try {
        ytfCompileKeyword(rule);
      } catch (err) {
        showError(`Invalid regular expression: ${err.message}`);
        return;
      }
    }
    if (ytfHasRule(settings[key], rule)) {
      showError(`"${rule}" is already in the list.`);
      return;
    }
    const ok = await guard(() =>
      ytfUpdateList(key, (current) => (ytfHasRule(current, rule) ? current : [...current, rule]))
    );
    if (ok) input.value = '';
  });

  render();
}

// ---------------------------------------------------------------------------
// Playback speed. With a video open in the current tab, the buttons change that video.
// Without one, they change the remembered speed used for future videos.

const speedEls = {
  down: document.getElementById('speedDown'),
  up: document.getElementById('speedUp'),
  reset: document.getElementById('speedReset'),
  value: document.getElementById('speedValue'),
  hint: document.getElementById('speedHint'),
  remember: document.getElementById('rememberSpeed'),
};
let tabRate = null; // speed of the video in the current tab, null if there is none

async function sendToTab(message) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return null;
    const response = await chrome.tabs.sendMessage(tab.id, message);
    if (response?.error) throw new Error(response.error);
    return response ?? null;
  } catch (err) {
    // No YouTube page (no content script) in this tab.
    if (!/Receiving end does not exist|Could not establish connection/.test(err.message)) {
      showError(`Speed: ${err.message}`);
    }
    return null;
  }
}

function renderSpeed() {
  const rate = tabRate ?? settings.savedSpeed;
  speedEls.value.textContent = ytfFormatSpeed(rate);
  speedEls.down.disabled = rate <= YTF_SPEED.min;
  speedEls.up.disabled = rate >= YTF_SPEED.max;
  speedEls.remember.checked = settings.rememberSpeed;
  if (tabRate !== null) {
    speedEls.hint.textContent = settings.rememberSpeed
      ? 'Changes this video and is remembered for all future videos.'
      : 'Changes this video only.';
  } else {
    speedEls.hint.textContent = settings.rememberSpeed
      ? 'No video in this tab: changes the speed used for future videos.'
      : 'Open a YouTube video to change its speed.';
  }
  const usable = tabRate !== null || settings.rememberSpeed;
  for (const el of [speedEls.down, speedEls.up, speedEls.reset]) {
    if (!usable) el.disabled = true;
  }
  if (usable) speedEls.reset.disabled = false;
}

async function changeSpeed(next) {
  if (tabRate !== null) {
    const response = await sendToTab({ type: 'ytf:speed:set', rate: next(tabRate) });
    tabRate = response?.rate ?? null;
  } else {
    await guard(() => chrome.storage.sync.set({ savedSpeed: next(settings.savedSpeed) }));
  }
  renderSpeed();
}

function setupSpeed() {
  speedEls.down.addEventListener('click', () => changeSpeed((r) => ytfStepSpeed(r, -1)));
  speedEls.up.addEventListener('click', () => changeSpeed((r) => ytfStepSpeed(r, 1)));
  speedEls.reset.addEventListener('click', () => changeSpeed(() => 1));
  speedEls.remember.addEventListener('change', async () => {
    const remember = speedEls.remember.checked;
    if (tabRate !== null) {
      // The page saves the current video's speed as the remembered one.
      await sendToTab({ type: 'ytf:speed:remember', remember });
    } else {
      await guard(() => chrome.storage.sync.set({ rememberSpeed: remember }));
    }
  });
  renderSpeed();
}

// ---------------------------------------------------------------------------

// Re-render on any change, including channels blocked from a YouTube tab.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  for (const [key, { newValue }] of Object.entries(changes)) {
    if (!(key in YTF_DEFAULTS)) continue;
    settings[key] = newValue ?? YTF_DEFAULTS[key];
    if (renderers[key]) renderers[key]();
    else if (key === 'rememberSpeed' || key === 'savedSpeed') renderSpeed();
    else {
      const toggle = document.getElementById(key);
      if (toggle) toggle.checked = settings[key];
    }
  }
});

(async () => {
  settings = await ytfLoadSettings();
  tabRate = (await sendToTab({ type: 'ytf:speed:get' }))?.rate ?? null;
  setupSpeed();
  setupToggle('filterEnabled');
  setupToggle('pauseBackgroundAutoplay');
  setupToggle('showBlockButton');
  document.querySelectorAll('.rule-list').forEach(setupList);
})();
