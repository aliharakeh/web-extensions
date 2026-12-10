// Shared by the content scripts and the popup (loaded before the other scripts).

const YTF_DEFAULTS = Object.freeze({
  filterEnabled: true,
  blockedChannels: [],
  blockedKeywords: [],
  pauseBackgroundAutoplay: true,
  showBlockButton: true,
  rememberSpeed: false, // true: savedSpeed applies to every new video
  savedSpeed: 1,
});

const YTF_SPEED = Object.freeze({ min: 0.25, max: 4, step: 0.25 });

/** Next speed on the 0.25 grid in `direction` (+1 / -1), clamped to the allowed range. */
function ytfStepSpeed(rate, direction) {
  const { min, max, step } = YTF_SPEED;
  const position = rate / step;
  const next = direction > 0 ? Math.floor(position + 1e-6) + 1 : Math.ceil(position - 1e-6) - 1;
  return Math.min(max, Math.max(min, next * step));
}

function ytfFormatSpeed(rate) {
  return `${Number(rate.toFixed(2))}×`;
}

/**
 * Adds or removes a rule in one of the lists, reading the latest stored value first so
 * edits made from several tabs don't overwrite each other. Returns the new list.
 */
async function ytfUpdateList(key, update) {
  const { [key]: current = [] } = await chrome.storage.sync.get(key);
  const next = update(current);
  await chrome.storage.sync.set({ [key]: next });
  return next;
}

function ytfHasRule(list, rule) {
  const normalized = ytfNormalize(rule);
  return list.some((r) => ytfNormalize(r) === normalized);
}

// All content scripts share one storage read per page; each caller gets its own copy.
let ytfSettingsRead = null;
async function ytfLoadSettings() {
  ytfSettingsRead ??= (async () => {
    try {
      return await chrome.storage.sync.get(YTF_DEFAULTS);
    } catch (err) {
      console.warn('[YouTube Filter] Could not load settings, using defaults.', err);
      return { ...YTF_DEFAULTS };
    }
  })();
  return { ...(await ytfSettingsRead) };
}

function ytfNormalize(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Turns "/pattern/flags" into a case-insensitive RegExp.
 * Returns null when the rule is not written as a regex; throws if the regex is invalid.
 */
function ytfParseRegexRule(rule) {
  const match = /^\/(.+)\/([a-z]*)$/s.exec(String(rule).trim());
  if (!match) return null;
  const flags = new Set(match[2].replace(/[gy]/g, '')); // g/y make .test() stateful
  flags.add('i');
  return new RegExp(match[1], [...flags].join(''));
}

/**
 * Compiles a keyword rule. Plain text matches as whole words/phrases, case-insensitive
 * ("ai" matches "New AI model" but not "said"). "/regex/" rules are used as-is.
 */
function ytfCompileKeyword(rule) {
  const regex = ytfParseRegexRule(rule);
  if (regex) return regex;
  const words = ytfNormalize(rule)
    .split(' ')
    .filter(Boolean)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}_])${words.join('\\s+')}(?![\\p{L}\\p{N}_])`, 'iu');
}
