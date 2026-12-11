// exhibit/finger-drag.js
//
// One finger, followed along a box's OWN axis through the rotated stage: the
// rules the card's drag-scroll (drag-scroll.js) and the year timeline's paging
// (timeline.js) share, kept in one place because each of them cost a round on
// the iPad to learn (roadmap 29; spike A, 2026-11-19; user, 2026-11-27).
//
// WHY BY HAND: native touch scrolling does not pass a CSS `rotate(90deg)` at
// all, and the museum table turns its screen in CSS (`stageRotation`, ruled to
// stay so). So the boxes that must move under a finger read pointer events and
// move themselves.
//
// THE RULES:
// - Client deltas are turned into the box's local axes through its TOTAL
//   rotation on screen (the stage's turn plus the half's own, main.js's marker
//   rule), so "along the box" means the same on both halves.
// - A press becomes a drag only past DRAG_SLOP along the followed axis; below it
//   a tap stays a tap. Distances are measured from the slop's edge, so the slop
//   never shows up as a jump.
// - The pointer is captured only once the press is a drag.
// - THE TRAP: on touch the browser implicitly captures the pointer to the
//   element under the finger (a cell, a button), and taking the capture makes
//   THAT element fire `lostpointercapture`, which BUBBLES here. Only the box's
//   own capture loss ends a drag (the iPad "catch", 2026-11-19).
// - The click that ends a drag is swallowed, so a drag is never a tap on
//   whatever lay under the finger.
// - The release velocity counts the lift as a sample: a finger that rests
//   before lifting has stopped, whatever its last moves were.

/** Movement before a press becomes a drag; below it, a tap stays a tap. */
export const DRAG_SLOP = 8;
/** The window the release velocity is measured over, ms. */
const VELOCITY_WINDOW = 100;

/**
 * A client (screen) delta in a box's local axes, given the box's total
 * rotation on screen in degrees. Right angles only, exactly — the stage and the
 * halves turn by 90° steps, and exact arithmetic keeps a settled offset at 0.
 * @returns {{x: number, y: number}}
 */
/**
 * The screen's uniform scale (`?uiScale`, exhibit.css #screen[data-ui-scale]):
 * pointer coordinates are screen pixels, layout is in CSS pixels before the
 * scale, so a finger's travel divides by this to become layout travel.
 */
export function screenScale() {
  const el = document.getElementById("screen");
  if (!el || el.dataset.uiScale !== "on") return 1;
  return parseFloat(el.style.getPropertyValue("--ui-scale")) || 1;
}

export function toLocal(dx, dy, rotation) {
  const rot = ((Math.round((Number(rotation) || 0) / 90) * 90) % 360 + 360) % 360;
  if (rot === 90) return { x: dy, y: -dx };
  if (rot === 180) return { x: -dx, y: -dy };
  if (rot === 270) return { x: -dy, y: dx };
  return { x: dx, y: dy };
}

/**
 * Follow a finger (or a mouse) along one of `el`'s local axes.
 *
 * @param {HTMLElement} el
 * @param {object} opts
 * @param {() => number} opts.rotationOf   the box's total rotation on screen, degrees
 * @param {"x"|"y"} [opts.axis]            the local axis followed
 * @param {boolean} [opts.touchGuard]      also cancel `touchmove` (WebKit may pan a
 *                                         rotated box despite touch-action; spike A)
 * @param {(e: PointerEvent) => void} [opts.onPress]   a press began (stop a coast/settle)
 * @param {() => void} [opts.onStart]      the press became a drag
 * @param {(d: number) => void} [opts.onMove]   local travel since the drag started
 * @param {(end: {d: number, v: number, cancelled: boolean}) => void} [opts.onEnd]
 *   the drag ended: total travel, release velocity (px/ms, same sign as d), and
 *   whether the system took the pointer (a cancel's coordinates are not trusted:
 *   d is the last sample's)
 * @returns {() => void} detach
 */
export function attachFingerDrag(el, { rotationOf, axis = "y", touchGuard = false, onPress, onStart, onMove, onEnd }) {
  let press = null; // { id, x, y, dragging, d0, samples: [{t, d}] }
  let swallowClick = false;

  const along = (e) =>
    toLocal(e.clientX - press.x, e.clientY - press.y, rotationOf())[axis] / screenScale();

  const onDown = (e) => {
    if (e.button !== 0 || press) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: false, d0: 0, samples: [] };
    onPress?.(e);
  };

  const onPointerMove = (e) => {
    if (!press || e.pointerId !== press.id) return;
    const raw = along(e);
    if (!press.dragging) {
      if (Math.abs(raw) < DRAG_SLOP) return;
      press.dragging = true;
      // The slop itself, not the first sample past it: a coarse first move
      // (one big jump) still moves the content by all but the slop.
      press.d0 = Math.sign(raw) * DRAG_SLOP;
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {
        /* the pointer may already be gone */
      }
      onStart?.();
    }
    const d = raw - press.d0;
    press.samples.push({ t: e.timeStamp, d });
    if (press.samples.length > 12) press.samples.shift();
    onMove?.(d);
    e.preventDefault();
  };

  const finish = (e, cancelled, dFromEvent) => {
    if (!press || e.pointerId !== press.id) return;
    const { dragging, samples } = press;
    const d = dFromEvent ?? (samples.length ? samples[samples.length - 1].d : 0);
    press = null;
    if (!dragging) return;
    swallowClick = true;
    setTimeout(() => (swallowClick = false), 0);
    // The release is a sample too: a finger held still sends no moves, so
    // without it a drag that rests before lifting would still read as a flick.
    if (!cancelled) samples.push({ t: e.timeStamp, d });
    // Velocity over the last ~100 ms of samples.
    let v = 0;
    if (samples.length > 1) {
      const last = samples[samples.length - 1];
      let first = samples[0];
      for (const s of samples) {
        if (last.t - s.t <= VELOCITY_WINDOW) {
          first = s;
          break;
        }
      }
      if (last.t > first.t) v = (last.d - first.d) / (last.t - first.t);
    }
    onEnd?.({ d, v, cancelled });
  };

  const onUp = (e) => finish(e, false, press?.dragging ? along(e) - press.d0 : undefined);
  const onCancel = (e) => finish(e, true);
  // A capture lost without an up (the pointer left the window, the OS took it):
  // settle from the last known position. ONLY this box's own capture.
  const onLost = (e) => {
    if (e.target === el) finish(e, false);
  };
  const onClick = (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopPropagation();
    e.preventDefault();
  };
  const onTouchMove = (e) => {
    if (e.cancelable) e.preventDefault();
  };

  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointermove", onPointerMove, { passive: false });
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", onCancel);
  el.addEventListener("lostpointercapture", onLost);
  el.addEventListener("click", onClick, true);
  if (touchGuard) el.addEventListener("touchmove", onTouchMove, { passive: false });
  return () => {
    press = null;
    el.removeEventListener("pointerdown", onDown);
    el.removeEventListener("pointermove", onPointerMove);
    el.removeEventListener("pointerup", onUp);
    el.removeEventListener("pointercancel", onCancel);
    el.removeEventListener("lostpointercapture", onLost);
    el.removeEventListener("click", onClick, true);
    if (touchGuard) el.removeEventListener("touchmove", onTouchMove);
  };
}
