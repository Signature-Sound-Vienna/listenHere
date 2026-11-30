// exhibit/drag-scroll.js
//
// A vertical scroller driven by the finger itself, for boxes inside the
// rotated stage (roadmap 29, the card in the side slot; user, 2026-11-25).
//
// WHY NOT NATIVE SCROLL: spike A (2026-11-19) measured that Chromium routes NO
// touch scroll through a `rotate(90deg)` — the box simply does not move — and
// the museum table turns its screen in CSS (`stageRotation`, ruled to stay so).
// So a card that is taller than its slot would be unreadable past its first
// screen. The content follows the finger 1:1 along the box's OWN vertical axis,
// then coasts on the release velocity and stops. The year timeline pages
// instead (timeline.js); both follow the finger by the same rules
// (finger-drag.js: local axes, slop, capture, the bubbling-capture trap).
//
// Mouse wheels keep working natively (the spike: wheel deltas arrive in local
// axes), and a mouse drag scrolls too, which the kiosk never sees but a desk does.

import { attachFingerDrag } from "./finger-drag.js";

/** Coasting: per-millisecond velocity decay, and the speed it stops under. */
const FRICTION = 0.0035;
const MIN_SPEED = 0.02; // px/ms

/**
 * @param {HTMLElement} el            the scrolling box (overflow-y: auto)
 * @param {() => number} rotationOf   the box's total rotation on screen, degrees
 * @returns {() => void} detach
 */
export function attachDragScroll(el, rotationOf) {
  el.dataset.dragScroll = "1";
  let coast = 0;
  let top = 0;

  const stopCoast = () => {
    cancelAnimationFrame(coast);
    coast = 0;
  };

  const detach = attachFingerDrag(el, {
    rotationOf,
    axis: "y",
    onPress: stopCoast,
    onStart: () => {
      top = el.scrollTop;
    },
    onMove: (d) => {
      el.scrollTop = top - d;
    },
    onEnd: ({ v, cancelled }) => {
      if (cancelled || Math.abs(v) < MIN_SPEED) return;
      let speed = v;
      let last = performance.now();
      const step = (now) => {
        const dt = Math.min(32, now - last);
        last = now;
        el.scrollTop -= speed * dt;
        speed *= Math.exp(-FRICTION * dt);
        const atEnd = el.scrollTop <= 0 || el.scrollTop >= el.scrollHeight - el.clientHeight;
        coast = Math.abs(speed) < MIN_SPEED || atEnd ? 0 : requestAnimationFrame(step);
      };
      coast = requestAnimationFrame(step);
    },
  });

  return () => {
    stopCoast();
    detach();
    delete el.dataset.dragScroll;
  };
}
