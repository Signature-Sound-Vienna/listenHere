// engine/loop-region.js
//
// The loop region: one span that controls playback, shared by the views.
//
// It lives on the REFERENCE timeline (reference seconds, the axis every
// alignment grid is indexed by: the reference's own grid holds them), so a
// view playing another recording maps it through that recording's grid and
// the loop stays on the same music. The ends are the musical boundaries; a
// view adds any lead it plays before them. Correction mode (0.165.0) and the
// listening view (0.173.0) both read and write it, and behave alike (0.175.0).
// It lasts for the page's session across both views and is never saved: not
// in the correction record, not in the remembered settings. A (re)loaded
// piece clears it (its reference timeline is another).
//
// There is no "off" state (the user, 2026-12-07): a loop is there or it is
// not. A loop can be GROWING (the first L: it has a start, and its end
// follows the playhead of the view that is playing) or SET (the second L, a
// ruler drag, a card). Playback wraps only a set loop. The growing state is
// shared too, so the transport button and both views agree on it.
//
// Holds no DOM and imports nothing.

/** @type {{t0: number, t1: number} | null} */
let _loop = null;
/** A growing loop's start (reference seconds); null when none grows. */
let _growFrom = null;
const _listeners = new Set();

function _emit() {
  for (const fn of _listeners) fn(_loop);
}

/** The loop to draw ({t0, t1}, reference seconds), growing or set; or null.
 *  A loop that has just started growing has no extent yet: null. */
export function getLoop() {
  return _loop;
}

/** The SET loop, what playback wraps; null while one grows. */
export function activeLoop() {
  return _growFrom === null ? _loop : null;
}

/** Whether a loop is growing (L pressed once). */
export function isLoopGrowing() {
  return _growFrom !== null;
}

/** "none", "growing", or "set": what L and the transport button act on. */
export function loopState() {
  if (_growFrom !== null) return "growing";
  return _loop ? "set" : "none";
}

/** Set the loop to [t0, t1] (reference seconds; either order). A loop
 *  growing is replaced: a ruler drag or a card takes over from it. */
export function setLoop(t0, t1) {
  const a = Math.min(t0, t1);
  const b = Math.max(t0, t1);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(b > a)) return;
  _growFrom = null;
  _loop = { t0: a, t1: b };
  _emit();
}

/** Forget the loop, growing or set. Returns whether there was one. */
export function clearLoop() {
  if (!_loop && _growFrom === null) return false;
  _loop = null;
  _growFrom = null;
  _emit();
  return true;
}

/** Start a loop growing from `ref` (reference seconds); any loop goes. */
export function startGrowing(ref) {
  if (!Number.isFinite(ref)) return;
  _loop = null;
  _growFrom = ref;
  _emit();
}

/** A playhead frame at `ref` while a loop grows: its end follows. Before
 *  the start (no extent yet) the loop has nothing to draw. */
export function growTo(ref) {
  if (_growFrom === null || !Number.isFinite(ref)) return;
  if (ref > _growFrom) {
    if (_loop && _loop.t1 === ref) return;
    _loop = { t0: _growFrom, t1: ref };
  } else {
    if (!_loop) return;
    _loop = null;
  }
  _emit();
}

/**
 * A seek to `ref` while a loop grows: its start stays put and its end
 * follows, forward or back (the user, 2026-12-07); a jump to before its
 * start removes the loop altogether. Returns whether it was removed.
 */
export function seekWhileGrowing(ref) {
  if (_growFrom === null || !Number.isFinite(ref)) return false;
  if (ref < _growFrom - 1e-3) {
    clearLoop();
    return true;
  }
  growTo(ref);
  return false;
}

/**
 * The second L: set the growing loop to end at `ref`. Shorter than `minSec`
 * (L pressed twice in quick succession) leaves no loop. Returns the set loop
 * or null.
 */
export function finishGrowing(ref, minSec = 0) {
  if (_growFrom === null) return null;
  const t0 = _growFrom;
  _growFrom = null;
  _loop = Number.isFinite(ref) && ref - t0 >= minSec && ref > t0 ? { t0, t1: ref } : null;
  _emit();
  return _loop;
}

/** Call fn(loop) on every change; returns the unsubscribe. */
export function onLoopChange(fn) {
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}
