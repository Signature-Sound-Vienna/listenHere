// exhibit/dyk-scroll.js
//
// `?dykHome=scroll` — THE STORY AS A SCROLL THAT DROPS IN (user, 2026-12-15:
// the "Did you know?" stories are "totally hidden right now"; under the card's
// programme they start below the fold). Zone layout only.
//
// A moment after a card with a story opens, a rolled scroll falls from the
// top of the reader's half and lands on the card's foot with a small bounce, a
// little different every time. A tap unrolls it, a finger moves it anywhere on
// the half, and the × or a pull upwards on its foot rolls it up again.
//
// THE RULES (user, 2026-12-15):
// - The delay restarts with every new card, so paging through years summons
//   nothing; another card's story sends the old scroll away first.
// - HOW IT GOES: opened, it flies apart into confetti and champagne bubbles
//   (dyk-party.js); still rolled up, it is dumped off the bottom.
// - A card without a story, or no card, takes the scroll with it — unless the
//   visitor has moved it: then it is theirs until the next story, or until the
//   idle sweep (`clear`), which takes everything.
// - Ignored, it stirs three times, ten seconds apart, and then lies still.
//
// The story itself is dyk.js's block, unchanged, in its plain skin. The pictures
// (dyk-scroll/) were painted by an AI model from our own drawings, which the
// scroll says at its foot.
//
// Geometry is in the half's LOCAL pixels throughout (offsetLeft/offsetTop, which
// transforms do not touch); only the finger's travel comes from the screen, and
// finger-drag.js's toLocal turns it. Everything but the confetti animates
// transform and opacity only.

import { burst } from "./dyk-party.js";
import { createDyk } from "./dyk.js";
import { DRAG_SLOP, screenScale, toLocal } from "./finger-drag.js";
import { t } from "./strings.js";

const BASE = new URL("./dyk-scroll/", import.meta.url);

const WIDTH = 384; // the open scroll, knob to knob
const SMALL = 0.64; // its scale while rolled up
const REST = 42; // from the slot's foot up to the rolled scroll's top edge
const HALF = 118; // from the rolled scroll's middle to its knob's end
const ENDS = 56; // the two rollers' height beyond the paper
const CLOSE_AT = 0.67; // pulled up past this much of the paper, it rolls up
const STIRS = 3;
const STIR_EVERY = 10_000;

// Where each painted part sits round the middle of a roller: left, top, width, height.
const PARTS = {
  bare: [-184.37, -27.07, 369.06, 53.52],
  tied: [-184.37, -26.1, 369.06, 66.82],
};

const rnd = (a, b) => a + Math.random() * (b - a);
const sign = () => (Math.random() < 0.5 ? -1 : 1);
const at = (x, y, deg = 0) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${deg.toFixed(2)}deg)`;
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const finished = (animation) => animation.finished.catch(() => {});

function make(cls, parent, tag = "div") {
  const e = document.createElement(tag);
  e.className = cls;
  parent?.appendChild(e);
  return e;
}

function picture(name, parent) {
  const img = make("dks-part", parent, "img");
  img.alt = "";
  img.draggable = false;
  img.src = new URL(`${name}.webp`, BASE).href;
  const [x, y, w, h] = PARTS[name];
  img.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
  return img;
}

/** The stylesheet travels with the module: the shipped exhibit fetches neither. */
function loadStyles() {
  if (document.querySelector("link[data-dyk-scroll]")) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("./dyk-scroll.css", import.meta.url).href;
  link.dataset.dykScroll = "1";
  document.head.appendChild(link);
}

/**
 * One fall as keyframes: it comes down tilted, lands on one end (ker), slaps
 * down on the other (klunk), hops, rocks, and lies still at `p`. Every call
 * draws its own numbers, with a whole somersault now and then. The low end is
 * never below the shelf, because the tilt lifts the middle.
 */
export function fallFrames(p, from = -90) {
  const tilt = sign() * rnd(5, 13);
  const start = tilt * rnd(0.4, 2.2) + (Math.random() < 0.2 ? 360 * sign() : 0);
  const fall = rnd(430, 540);
  const drift = rnd(-90, 90);
  const skid = rnd(-9, 9);
  const beat = rnd(0.88, 1.16);
  const x1 = p.x + rnd(-14, 14);
  const tilts = [tilt, -tilt * rnd(0.38, 0.6), tilt * rnd(0.12, 0.24), 0];
  const rocks = [150 * beat, 170 * beat, 150 * beat];
  const hops = [[210 * beat, rnd(16, 34)], [120 * beat, rnd(4, 9)]];
  const settle = rocks[0] + rocks[1] + rocks[2];
  const duration = fall + settle;
  const lift = (deg) => HALF * Math.abs(Math.sin((deg * Math.PI) / 180));
  const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * u);
  const place = [];
  const turn = [];
  const n = Math.ceil(duration / 12);
  for (let k = 0; k <= n; k++) {
    const ms = (k / n) * duration;
    let deg, x, y;
    if (ms < fall) {
      const u = ms / fall;
      deg = start + (tilt - start) * u;
      x = x1 - skid + (drift + skid) * (1 - u);
      y = from + (p.y - lift(tilt) - from) * u * u;
    } else {
      const since = ms - fall;
      let i = 0;
      let m = since;
      while (i < 2 && m > rocks[i]) m -= rocks[i++];
      deg = tilts[i] + (tilts[i + 1] - tilts[i]) * ease(Math.min(1, m / rocks[i]));
      let hop = 0;
      let s = since;
      for (const [d, h] of hops) {
        if (s >= 0 && s < d) hop = 4 * h * (s / d) * (1 - s / d);
        s -= d;
      }
      x = x1 - skid * (1 - Math.min(1, since / settle)) ** 2;
      y = p.y - lift(deg) - hop;
    }
    place.push({ transform: at(x, y) });
    turn.push({ transform: `rotate(${deg.toFixed(2)}deg)` });
  }
  return { place, turn, duration, x: x1, y: p.y };
}

/**
 * The scroll of one half.
 *
 * @param {object} vp                     main.js's viewport: el, index, language, sideSlotEl
 * @param {object} opts
 * @param {(view: string, key: any) => object|null} opts.entryFor  a card's story, or null
 * @param {object} opts.audienceStore     the reader's register (audience.js)
 * @param {() => number} opts.rotationOf  the half's total rotation on screen, degrees
 * @param {number} [opts.delay]           seconds from a card to its scroll
 * @param {string} [opts.font]            `?dykFont`
 * @param {boolean} [opts.images]         `?dykImages`
 */
export function createDykScroll(vp, { entryFor, audienceStore, rotationOf, delay = 1, font = "print", images = true }) {
  loadStyles();
  vp.el.dataset.dykHome = "scroll";
  const layer = make("dks-layer", vp.el);
  // In the cache before the first fall.
  for (const n of ["bare", "tied", "paper"]) new Image().src = new URL(`${n}.webp`, BASE).href;

  let cardKey = null; // the card showing, whether or not it has a story
  let scroll = null; // the one on the half, see build()
  let pos = { x: 0, y: 0 };
  let timer = 0;
  let stirring = 0;

  // --- where things are ------------------------------------------------------
  function slotBox() {
    let x = 0;
    let y = 0;
    for (let n = vp.sideSlotEl; n && n !== vp.el; n = n.offsetParent) {
      x += n.offsetLeft;
      y += n.offsetTop;
    }
    return { x, y, w: vp.sideSlotEl.offsetWidth, h: vp.sideSlotEl.offsetHeight };
  }
  /** The card's foot, where the rolled scroll lies. */
  function shelf() {
    const s = slotBox();
    return { x: s.x + s.w / 2 - WIDTH / 2, y: s.y + s.h - REST };
  }
  /** Over the card, below the card's own head where the story is short enough. */
  function readingPlace(openH) {
    const s = slotBox();
    const head = vp.sideSlotEl.querySelector(".vp-card:not([hidden]) :is(.yv-head, .cv-head)")?.offsetHeight ?? 40;
    return {
      x: s.x + s.w / 2 - WIDTH / 2,
      y: Math.max(6, Math.min(s.y + 52 + head, s.y + s.h - openH - 6)),
    };
  }
  /** Keep the scroll on the half: whole when open, reachable when rolled. */
  function clamp(p, s, open = s.phase === "open") {
    const inset = open ? 0 : (WIDTH * (1 - SMALL)) / 2;
    const h = open ? s.H + ENDS : 40;
    return {
      x: Math.max(-inset, Math.min(vp.el.offsetWidth - WIDTH + inset, p.x)),
      y: Math.max(0, Math.min(vp.el.offsetHeight - h, p.y)),
    };
  }
  function put(s, p) {
    pos = p;
    s.el.style.transform = at(p.x, p.y);
  }
  function setPhase(s, phase) {
    s.phase = phase;
    s.el.dataset.phase = phase;
    s.el.setAttribute("aria-expanded", phase === "open" || phase === "opening" ? "true" : "false");
  }

  // --- building one ----------------------------------------------------------
  function build(key, entry, subject) {
    const el = make("dks", layer);
    el.tabIndex = 0;
    el.setAttribute("role", "group");
    const swing = make("dks-swing", el);
    const size = make("dks-size", swing);
    size.style.transform = `scale(${SMALL})`;
    const pane = make("dks-pane", size);
    const sheet = make("dks-sheet", pane);
    const top = make("dks-roller", size);
    picture("bare", make("dks-mid", top));
    const foot = make("dks-roller dks-foot", size);
    const mid = make("dks-mid", foot);
    picture("bare", mid);
    const ties = picture("tied", mid);
    const label = make("dks-label", foot);
    make("dks-hit", size);
    const s = { key, entry, subject, el, swing, size, pane, sheet, foot, ties, label, story: null, q: 0, H: 0, moved: false, phase: "" };
    tell(s);
    pane.style.visibility = "hidden";
    unroll(s, 0);
    setPhase(s, "falling");
    followFinger(s);
    return s;
  }

  /** (Re)write the story in the half's present language. */
  function tell(s) {
    s.sheet.textContent = "";
    const story = createDyk({
      language: vp.language, images, font, skin: "plain",
      audience: () => audienceStore?.get(vp.index),
    });
    s.story = story;
    s.sheet.appendChild(story.el);
    story.setEntry(s.entry);
    const heading = story.el.querySelector(".dyk-heading");
    const subject = make("dks-subject", null, "p");
    subject.textContent = s.subject;
    heading.after(subject);
    const close = make("dks-close", s.sheet, "button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", t("card.close", vp.language));
    close.addEventListener("click", () => rollUp(s));
    const note = make("dks-note", s.sheet, "p");
    note.textContent = t("dyk.aiScroll", vp.language);
    s.label.textContent = heading.textContent;
    s.label.toggleAttribute("data-long", heading.textContent.length > 14);
    s.el.setAttribute("aria-label", `${heading.textContent} ${s.subject}`);
    measure(s);
  }
  /** The paper's height; the longest stories step their type down to fit the half. */
  function measure(s) {
    for (const step of ["0", "1", "2"]) {
      s.sheet.dataset.step = step;
      s.H = s.sheet.offsetHeight;
      if (s.H + ENDS <= vp.el.offsetHeight - 8) break;
    }
    s.pane.style.height = `${s.H}px`;
  }

  // --- rolling and unrolling -------------------------------------------------
  /** How much of the paper is out, 0 to 1: the one writer of the three parts. */
  function unroll(s, q) {
    s.q = q;
    const up = (1 - q) * s.H;
    s.pane.style.transform = `translateY(${-up}px)`;
    s.sheet.style.transform = `translateY(${up}px)`;
    s.foot.style.transform = `translateY(${s.H - up}px)`;
  }
  async function glide(s, q, duration, easing) {
    const { H } = s;
    const a = (1 - s.q) * H;
    const b = (1 - q) * H;
    unroll(s, q);
    if (still()) return;
    const move = (n, f) => finished(n.animate([{ transform: f(a) }, { transform: f(b) }], { duration, easing }));
    await Promise.all([
      move(s.pane, (u) => `translateY(${-u}px)`),
      move(s.sheet, (u) => `translateY(${u}px)`),
      move(s.foot, (u) => `translateY(${H - u}px)`),
    ]);
  }
  function tie(s, on) {
    for (const n of [s.ties, s.label]) n.style.opacity = on ? "1" : "0";
  }
  function moveTo(s, p, scaleTo, easing) {
    const from = pos;
    const was = scaleTo === 1 ? SMALL : 1;
    put(s, p);
    s.size.style.transform = `scale(${scaleTo})`;
    if (still()) return Promise.resolve();
    const o = { duration: 420, easing };
    s.size.animate([{ transform: `scale(${was})` }, { transform: `scale(${scaleTo})` }], o);
    return finished(s.el.animate([{ transform: at(from.x, from.y) }, { transform: at(p.x, p.y) }], o));
  }

  async function open(s) {
    if (s.phase !== "rolled") return;
    setPhase(s, "opening");
    measure(s);
    unroll(s, 0);
    tie(s, false);
    s.pane.style.visibility = "";
    // Over its card; one the visitor has moved unrolls where they put it.
    moveTo(s, s.moved ? clamp(pos, s, true) : readingPlace(s.H + ENDS), 1, "cubic-bezier(.2,.8,.3,1)");
    await glide(s, 1, 1150, "cubic-bezier(.45,.05,.25,1)");
    if (s === scroll && s.phase === "opening") setPhase(s, "open");
  }

  /** From wherever the paper stands: the ×, or a pull from below. */
  async function rollUp(s) {
    if (s.phase !== "open") return;
    // Without its card there is no shelf to go back to.
    if (cardKey !== s.key) return leave();
    setPhase(s, "closing");
    await glide(s, 0, 160 + 440 * s.q, "cubic-bezier(.4,0,.5,1)");
    if (s !== scroll) return;
    s.pane.style.visibility = "hidden";
    tie(s, true);
    s.moved = false;
    await moveTo(s, shelf(), SMALL, "ease-in-out");
    if (s === scroll) setPhase(s, "rolled");
  }

  // --- coming and going ------------------------------------------------------
  async function arrive(key, entry, subject) {
    const s = build(key, entry, subject);
    scroll = s;
    const p = shelf();
    put(s, { x: p.x, y: -200 }); // over the top edge until its pictures are in
    await Promise.all([...s.el.querySelectorAll(".dks-part")].map((i) => i.decode().catch(() => {})));
    if (s !== scroll) return;
    if (still()) {
      put(s, p);
      await finished(s.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400 }));
    } else {
      const f = fallFrames(p);
      put(s, { x: f.x, y: f.y });
      const o = { duration: f.duration, easing: "linear" };
      s.swing.animate(f.turn, o);
      await finished(s.el.animate(f.place, o));
    }
    if (s !== scroll) return;
    setPhase(s, "rolled");
    let left = STIRS;
    stirring = setInterval(() => {
      if (s.phase !== "rolled" || !left--) return clearInterval(stirring);
      if (still()) return;
      s.swing.animate(
        [[0, 0], [-3, -7], [2.4, 0], [-1.4, -2], [0.6, 0], [0, 0]].map(([deg, y]) => ({ transform: at(0, y, deg) })),
        { duration: 620, easing: "ease-in-out" },
      );
    }, STIR_EVERY);
  }

  function stopClocks() {
    clearTimeout(timer);
    clearInterval(stirring);
    timer = 0;
  }

  /** Send the scroll away: a party if it was opened, off the bottom if not. */
  function leave() {
    clearInterval(stirring);
    const s = scroll;
    scroll = null;
    if (!s) return;
    s.el.style.pointerEvents = "none";
    const opened = ["open", "opening", "closing"].includes(s.phase);
    const gone = () => s.el.remove();
    if (still()) {
      finished(s.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: "forwards" })).then(gone);
    } else if (opened) {
      burst(layer, { x: pos.x, y: pos.y, w: WIDTH, h: s.H * s.q + ENDS });
      s.size.animate([{ transform: "scale(1)" }, { transform: "scale(1.06)" }], { duration: 140, fill: "forwards" });
      finished(s.el.animate([{ opacity: 1 }, { opacity: 0.9, offset: 0.35 }, { opacity: 0 }], { duration: 170, fill: "forwards" })).then(gone);
    } else {
      // From wherever it is, on the shelf or still falling.
      const now = new DOMMatrix(getComputedStyle(s.el).transform);
      for (const n of [s.el, s.swing]) n.getAnimations().forEach((a) => a.cancel());
      const tip = sign() * rnd(14, 40);
      const far = Math.max(0, vp.el.offsetHeight + 130 - now.f);
      const o = { duration: 160 + 14 * Math.sqrt(far), easing: "cubic-bezier(.5,0,.9,.6)", fill: "forwards" };
      s.swing.animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${tip}deg)` }], o);
      finished(s.el.animate([{ transform: at(now.e, now.f) }, { transform: at(now.e + tip, now.f + far) }], o)).then(gone);
    }
  }

  // --- the finger ------------------------------------------------------------
  // finger-drag.js follows one axis; a scroll moves on both, so it keeps that
  // module's rules here: local deltas, the slop, capture only once it is a drag,
  // and the click that ends a drag swallowed.
  function followFinger(s) {
    let press = null;
    let swallow = false;
    const travel = (e) => {
      const d = toLocal(e.clientX - press.x, e.clientY - press.y, rotationOf());
      const k = screenScale();
      return { x: d.x / k, y: d.y / k };
    };
    s.el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || press || e.target.closest(".dks-close")) return;
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, from: pos, foot: s.foot.contains(e.target), as: null, v: 0, t: e.timeStamp, y0: 0 };
    });
    s.el.addEventListener("pointermove", (e) => {
      if (!press || e.pointerId !== press.id || (s.phase !== "open" && s.phase !== "rolled")) return;
      const d = travel(e);
      if (!press.as) {
        if (Math.hypot(d.x, d.y) < DRAG_SLOP) return;
        // The foot pushed UP rolls the paper up; anything else moves the scroll.
        press.as = s.phase === "open" && press.foot && -d.y > Math.abs(d.x) ? "roll" : "move";
        try {
          s.el.setPointerCapture(e.pointerId);
        } catch (_) {
          /* the pointer may already be gone */
        }
      }
      if (press.as === "roll") {
        unroll(s, Math.max(0, Math.min(1, 1 + (d.y + DRAG_SLOP) / s.H)));
        if (e.timeStamp > press.t) press.v = 0.6 * ((d.y - press.y0) / (e.timeStamp - press.t)) + 0.4 * press.v;
        press.t = e.timeStamp;
        press.y0 = d.y;
      } else {
        s.moved = true;
        put(s, clamp({ x: press.from.x + d.x, y: press.from.y + d.y }, s));
      }
      e.preventDefault();
    }, { passive: false });
    const end = (e) => {
      if (!press || e.pointerId !== press.id) return;
      const { as, v, t: last } = press;
      press = null;
      if (as) {
        swallow = true;
        setTimeout(() => (swallow = false), 0);
      }
      if (as === "roll") {
        const flick = e.timeStamp - last < 80 && v < -0.5;
        if (s.q < CLOSE_AT || flick) rollUp(s);
        else glide(s, 1, 300, "cubic-bezier(.2,.8,.3,1)");
      } else if (!as && e.type === "pointerup") open(s);
    };
    s.el.addEventListener("pointerup", end);
    s.el.addEventListener("pointercancel", end);
    s.el.addEventListener("lostpointercapture", (e) => e.target === s.el && end(e));
    s.el.addEventListener("click", (e) => {
      if (!swallow) return;
      swallow = false;
      e.stopPropagation();
      e.preventDefault();
    }, true);
    s.el.addEventListener("keydown", (e) => {
      if (e.target !== s.el) return;
      if (e.key === "Enter" || e.key === " ") open(s);
      else if (e.key === "Escape") rollUp(s);
      else return;
      e.preventDefault();
    });
  }

  audienceStore?.subscribe((i) => {
    if (i === vp.index && scroll) retell();
  });
  /** The same story in another register or language, rolled or open. */
  function retell() {
    const s = scroll;
    tell(s);
    unroll(s, s.q);
    if (s.phase === "open") put(s, clamp(pos, s));
  }
  // A resized half moves the shelf; a scroll nobody has touched goes with it.
  window.addEventListener("resize", () => {
    if (scroll?.phase === "rolled" && !scroll.moved) put(scroll, shelf());
  });

  return {
    /** A card has been opened, or turned to another year or conductor. */
    show(view, subject) {
      const key = `${view}:${subject}`;
      if (key === cardKey) return;
      cardKey = key;
      const entry = entryFor(view, subject);
      // Its shelf at once, so the card does not shift when the scroll lands.
      vp.el.toggleAttribute("data-dyk-shelf", Boolean(entry));
      clearTimeout(timer);
      timer = 0;
      if (scroll?.key === key) return; // the visitor kept this very story
      if (entry || !scroll?.moved) leave();
      if (entry) {
        timer = setTimeout(() => {
          timer = 0;
          arrive(key, entry, String(subject));
        }, delay * 1000);
      }
    },
    /** The card has closed. */
    cardClosed() {
      cardKey = null;
      vp.el.removeAttribute("data-dyk-shelf");
      clearTimeout(timer);
      timer = 0;
      if (!scroll?.moved) leave();
    },
    /** The idle sweep: everything goes at once, without a show. */
    clear() {
      stopClocks();
      cardKey = null;
      vp.el.removeAttribute("data-dyk-shelf");
      scroll = null;
      layer.replaceChildren();
    },
    relanguage() {
      if (scroll) retell();
    },
    /** For the specs. */
    state: () => ({
      phase: scroll?.phase ?? (timer ? "waiting" : null),
      key: scroll?.key ?? null,
      moved: Boolean(scroll?.moved),
      q: scroll?.q ?? 0,
      x: pos.x,
      y: pos.y,
      party: layer.querySelectorAll("canvas").length,
      left: layer.querySelectorAll(".dks").length,
    }),
  };
}
