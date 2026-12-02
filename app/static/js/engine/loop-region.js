// engine/loop-region.js
//
// The loop region: one span that controls playback, shared by the views.
//
// It lives on the REFERENCE timeline (reference seconds, the axis every
// alignment grid is indexed by: the reference's own grid holds them), so a
// view playing another recording maps it through that recording's grid and
// the loop stays on the same music. The ends are the musical boundaries; a
// view adds any lead it plays before them. Correction mode reads and writes
// it (0.165.0); the main listening view may later (ruled 2026-12-02). It
// lasts for the page's session across both views and is never saved: not in
// the correction record, not in the remembered settings. A (re)loaded piece
// clears it (its reference timeline is another).
//
// Holds no DOM and imports nothing.

/** @type {{t0: number, t1: number, on: boolean} | null} */
let _loop = null;
const _listeners = new Set();

function _emit() {
  for (const fn of _listeners) fn(_loop);
}

/** The loop ({t0, t1, on}, reference seconds) or null. */
export function getLoop() {
  return _loop;
}

/** The loop while it is on, else null: what playback obeys. */
export function activeLoop() {
  return _loop?.on ? _loop : null;
}

/** Set the loop to [t0, t1] (reference seconds; either order) and turn it on. */
export function setLoop(t0, t1) {
  const a = Math.min(t0, t1);
  const b = Math.max(t0, t1);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(b > a)) return;
  _loop = { t0: a, t1: b, on: true };
  _emit();
}

/** Turn the loop on or off without forgetting it. */
export function setLoopOn(on) {
  if (!_loop || _loop.on === !!on) return;
  _loop = { ..._loop, on: !!on };
  _emit();
}

/** Forget the loop. */
export function clearLoop() {
  if (!_loop) return;
  _loop = null;
  _emit();
}

/** Call fn(loop) on every change; returns the unsubscribe. */
export function onLoopChange(fn) {
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}
