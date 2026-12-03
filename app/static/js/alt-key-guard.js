/**
 * alt-key-guard.js — keep a bare Alt from opening the browser's menu bar, on
 * every Listen Here! page (#42).
 *
 * Firefox on Windows and Linux shows its menu bar when Alt is released with no
 * other key in between — a mouse button held throughout does not count — and
 * takes the keyboard focus with it. Alt is ours: the main view numbers the
 * waveforms while it is held, and in correction mode it frees a dragged tick
 * from snapping. Preventing the default of the Alt key's own keydown and keyup
 * suppresses the menu bar; the events still propagate, so every handler sees
 * them. AltGr (key "AltGraph") is left alone, and so is Alt with another key
 * (each such key has its own event). F10 still opens the menu bar.
 */
(function () {
  function guard(e) {
    if (e.key === "Alt") e.preventDefault();
  }
  window.addEventListener("keydown", guard, true);
  window.addEventListener("keyup", guard, true);
})();
