// Keeps a YouTube page that was opened in a background tab from autoplaying.
//
// The guard is armed only if this page loaded while its tab was hidden. While armed,
// any video that starts playing is paused. The first real click or key press by the
// user disarms it for good, so after that the video behaves normally: switching tabs
// later never pauses it.

(() => {
  if (document.visibilityState !== 'hidden') return; // opened in the foreground: do nothing

  let armed = true;

  // Hover previews on thumbnails are started by the user; leave them alone.
  const isThumbnailPreview = (media) =>
    !!media.closest('ytd-video-preview, #video-preview, #inline-preview-player');

  function onPlay(event) {
    const media = event.target;
    if (!armed || !(media instanceof HTMLMediaElement) || isThumbnailPreview(media)) return;
    media.pause();
  }

  function onUserGesture(event) {
    if (event.isTrusted) disarm();
  }

  function disarm() {
    if (!armed) return;
    armed = false;
    // Media events don't bubble, but capture-phase listeners on document still see them.
    document.removeEventListener('play', onPlay, true);
    document.removeEventListener('playing', onPlay, true);
    window.removeEventListener('pointerdown', onUserGesture, true);
    window.removeEventListener('keydown', onUserGesture, true);
  }

  document.addEventListener('play', onPlay, true);
  document.addEventListener('playing', onPlay, true);
  window.addEventListener('pointerdown', onUserGesture, true);
  window.addEventListener('keydown', onUserGesture, true);

  // Armed synchronously above so nothing slips through; drop it if the option is off.
  (async () => {
    const { pauseBackgroundAutoplay } = await ytfLoadSettings();
    if (!pauseBackgroundAutoplay) disarm();
  })();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.pauseBackgroundAutoplay?.newValue === false) disarm();
  });
})();
