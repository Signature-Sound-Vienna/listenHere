// exhibit/landing.js
//
// THE LANDING PAGE (?landing=page; museum feedback 2026-12-10, ruled with the
// user 2026-12-14). A visitor walking up to the table, possibly a child, should
// see at once what this is and what to do, in as few words as the museum's
// other stations use: a white sheet over the HALF, with the station's title,
// one sentence, a conductor's portrait cycling through the series, and ONE tap
// target. The ruling is "one tap target for now — to be reconsidered".
//
// WHAT IS HEARD (user, 2026-12-15). While music plays, the column names the piece
// and the place in it, then the conductor being heard: the portrait, the name,
// and the concert's year, large. The change of recording is seamless to the ear,
// so the MEDALLION makes it an event for the eye: a ring fills round it as the
// recording's turn runs out, and as the music moves it turns over like a coin to
// the next conductor, whose name and year arrive with it. In silence (the pause between pieces, or
// a browser that will not play before the first tap) the portrait goes back to
// cycling through the series' conductors with the years they conducted.
//
// PER HALF. Each half has its own sheet, mounted INSIDE the `.vp`, so the far
// reader's 180° turn carries it and the interface underneath stays mounted (no
// canvas is re-measured when the sheet lifts). A tap anywhere on the sheet
// lifts it, except on the language row, which only re-languages the half. The
// half then counts its own touches: untouched for the attract loop's own
// window (attractAfterIdleMs, ruled "per half" 2026-12-14), it is tidied by
// itself (main.js sweepHalf) and its sheet comes down again, whatever the other
// half is doing.
//
// THE SHEETS ARE THE ATTRACT LOOP'S FACE (user, 2026-12-15). They take the place
// of its band over the middle band (landing.css hides that one); the loop itself
// (attract.js) runs exactly as before, from the moment the page loads: a piece
// plays, switching recordings at the annotations' moments, and the next piece
// follows the silence. The screen is idle once its later half is, and by then
// both sheets are down.
//
// THE MIDDLE BAND IS BLANK while every half is on its landing, its space kept
// (the user's idea, 2026-12-11; shown for a day and taken out again 2026-12-15),
// and fades in once one half is in use. Blank, it still takes a tap: that lifts
// the sheet of the reader it is nearer to, and never presses the play button
// nobody can see.

import { langAttrs, resolveText, t, translate } from "./strings.js";
// The attract band's marks (ruled 2026-12-14: "same logos as attract loop"),
// shared rather than copied.
import { LOGOS as LANDING_LOGOS } from "./attract.js";

const CYCLE_MS = 6000;   // one conductor's turn in the medallion
const HEAR_MS = 250;     // how often the sheet looks at what is playing
const SILENCE_MS = 2500; // a pause this short is a change of recording, not silence
const TURN_MS = 1100;    // the coin's half turn (landing.css .lp-coin)
const EVAL_MS = 1000;    // how often the per-half idle rule is evaluated
const FALLBACK_IDLE_MS = 180000; // the staff preset's attract window, when the loop is off

/**
 * Years as a reader says them: runs of three or more consecutive years become a
 * range ("1955–1979"), the rest stay single ("1988, 1991").
 *
 * @param {number[]} years
 */
export function formatYears(years) {
  const ys = [...new Set(years)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < ys.length; ) {
    let j = i;
    while (j + 1 < ys.length && ys[j + 1] === ys[j] + 1) j++;
    if (j - i >= 2) out.push(`${ys[i]}–${ys[j]}`);
    else for (let k = i; k <= j; k++) out.push(String(ys[k]));
    i = j + 1;
  }
  return out.join(", ");
}

/**
 * The medallion's roster: every conductor of the series with a portrait, in the
 * order of their first concert (concerts.js `conductors` is already in that
 * order), each with the years they conducted.
 *
 * @param {object|null} concerts   concerts.js index, or null
 * @param {(path: string) => string} portraitUrl
 */
export function rosterFrom(concerts, portraitUrl) {
  const out = [];
  for (const c of concerts?.conductors ?? []) {
    const path = c.portraits?.[0]?.path;
    if (!path || !c.years?.length) continue;
    out.push({ name: c.name, src: portraitUrl(path), years: c.years.slice() });
  }
  return out;
}

/**
 * @param {object} opts
 * @param {object} opts.config
 * @param {object[]} opts.viewports       main.js viewport records ({index, el, language})
 * @param {HTMLElement} opts.root         #screen
 * @param {Promise<object|null>|object|null} opts.concerts   the concerts sidecar (concerts.js)
 * @param {(path: string) => string} opts.portraitUrl
 * @param {() => object|null} [opts.hearing]   what plays now: {file, piece, sections, name, ensemble,
 *   year, concert, src}, or null in silence (main.js)
 * @param {{code: string, name: string}[]} [opts.languages]  the language row; fewer than two: none
 * @param {(vp: object, code: string) => void} [opts.setLanguage]
 * @param {(vp: object) => void} opts.sweepHalf   tidy one half (main.js)
 * @param {(vp: object) => void} [opts.onEnter]   a visitor lifted this half's sheet
 * @param {() => number} [opts.now]
 */
export function createLanding({
  config,
  viewports,
  root,
  concerts,
  portraitUrl,
  hearing = () => null,
  languages = [],
  setLanguage,
  sweepHalf,
  onEnter,
  now = () => Date.now(),
}) {
  const loaded = prepareLanding(root);
  const idleMs = Math.max(0, Number(config.attractAfterIdleMs) || 0) || FALLBACK_IDLE_MS;
  let roster = [];
  let heard = null;      // the last hearing() while music plays; null in silence
  let heardAt = 0;
  const halves = viewports.map((vp) => buildHalf(vp));
  const lastTouch = viewports.map(() => now());
  // Shown once the sheets are built AND styled; the band's fade is armed a frame
  // later, or every load would show it fading out.
  loaded.then(() => {
    reveal(root);
    requestAnimationFrame(() => requestAnimationFrame(() => (root.dataset.landingReady = "1")));
  });

  // ---- who touched which half -------------------------------------------------
  // The room's rule (room.js): trusted pointers only, never the study panel's
  // (staff tooling) or the turn prompt's (an answer, not an arrival). A touch
  // on the middle band counts for the reader its copy is turned to.
  const halfOf = (target) => {
    const vpEl = target?.closest?.(".vp");
    if (vpEl) return Number(vpEl.dataset.viewport);
    if (target?.closest?.(".middle-band, .middle-band-slot")) {
      const flipped = target.closest(".mb-flipped, .mb-time-flipped");
      const i = viewports.findIndex((v) => (Number(config.rotations?.[v.index]) || 0) === (flipped ? 180 : 0));
      return i >= 0 ? viewports[i].index : null;
    }
    return null;
  };
  const onPointer = (e) => {
    if (e.isTrusted === false && !e.detail?.landingTest) return;
    if (e.target?.closest?.(".study-panel, .study-cog, .vp-turn")) return;
    const i = halfOf(e.target);
    if (i != null && i >= 0 && i < lastTouch.length) lastTouch[i] = now();
  };
  window.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("keydown", onPointer, true);
  // The band while nobody is in: the tap that would press its button arrives.
  const onBandClick = (e) => {
    if (!halves.every((h) => h.down)) return;
    if (!e.target?.closest?.(".middle-band, .middle-band-slot")) return;
    e.stopPropagation();
    e.preventDefault();
    raise(halves[halfOf(e.target)] ?? halves[0]);
  };
  root.addEventListener("click", onBandClick, true);

  // ---- the idle rule, per half ---------------------------------------------------
  const evalTimer = setInterval(() => {
    for (const h of halves) {
      if (!h.down && now() - lastTouch[h.vp.index] >= idleMs) {
        try {
          sweepHalf(h.vp);
        } catch (err) {
          console.warn("exhibit landing: sweep threw", err);
        }
        lower(h);
      }
    }
  }, EVAL_MS);

  // ---- the roster ------------------------------------------------------------------
  Promise.resolve(concerts)
    .then((c) => {
      roster = rosterFrom(c, portraitUrl);
      for (const h of halves) {
        // The two halves start apart, so the table shows two faces, not one twice.
        h.at = roster.length ? (h.vp.index * Math.ceil(roster.length / 2)) % roster.length : 0;
        if (!heard) showFace(h, false);
      }
      // Warm the cache, so a crossfade never waits on a fetch.
      for (const r of roster) {
        const img = new Image();
        img.src = r.src;
      }
    })
    .catch((err) => console.warn("exhibit landing: no roster", err));
  const cycleTimer = setInterval(() => {
    if (!roster.length || heard) return;
    for (const h of halves) {
      if (!h.down) continue;
      h.at = (h.at + 1) % roster.length;
      showFace(h, true);
    }
  }, CYCLE_MS);

  // ---- what is heard ---------------------------------------------------------------
  // Polled rather than subscribed: the transport reports every frame, and the
  // sheet changes a few times a minute.
  const follow = () => {
    let next = null;
    try {
      next = hearing();
    } catch (err) {
      console.warn("exhibit landing: hearing threw", err);
    }
    if (next) heardAt = now();
    else if (heard && now() - heardAt < SILENCE_MS) return;
    for (const h of halves) progressRing(h, next?.progress ?? null);
    const key = (x) => x && [x.file, ...x.sections.map((s) => s.id)].join("|");
    if (key(next) === key(heard)) return;
    const faceChanged = next?.file !== heard?.file;
    heard = next;
    for (const h of halves) {
      if (faceChanged) showFace(h, true);
      hearingLine(h);
    }
  };
  const hearTimer = setInterval(follow, HEAR_MS);
  syncScreen();

  // ---- building --------------------------------------------------------------------
  function buildHalf(vp) {
    const el = document.createElement("div");
    el.className = "landing";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "false");
    const sheet = document.createElement("div");
    sheet.className = "lp-sheet";

    const eyebrow = document.createElement("p");
    eyebrow.className = "lp-eyebrow";
    const title = document.createElement("h1");
    title.className = "lp-title";
    const hook = document.createElement("p");
    hook.className = "lp-hook";

    const medallion = document.createElement("figure");
    medallion.className = "lp-medallion";
    const disc = document.createElement("div");
    disc.className = "lp-disc";
    // Two faces back to back; the coin turns half a turn per change.
    const coin = document.createElement("div");
    coin.className = "lp-coin";
    disc.innerHTML =
      '<svg class="lp-turn" viewBox="0 0 100 100" aria-hidden="true">' +
      '<circle class="lp-turn-track" cx="50" cy="50" r="48"/>' +
      '<circle class="lp-turn-run" cx="50" cy="50" r="48" pathLength="1"/></svg>';
    disc.prepend(coin);
    const faces = [0, 1].map(() => {
      const img = document.createElement("img");
      img.className = "lp-face";
      img.alt = "";
      img.decoding = "async";
      img.draggable = false;
      coin.appendChild(img);
      return img;
    });
    const caption = document.createElement("figcaption");
    caption.className = "lp-caption";
    const who = document.createElement("span");
    who.className = "lp-who";
    const when = document.createElement("span");
    when.className = "lp-when";
    caption.append(who, when);
    const performedEl = document.createElement("p");
    performedEl.className = "lp-head";
    medallion.append(performedEl, disc, caption);
    const hearingEl = document.createElement("div");
    hearingEl.className = "lp-hearing";
    const hearingHead = document.createElement("p");
    hearingHead.className = "lp-head";
    const pieceEl = document.createElement("p");
    pieceEl.className = "lp-piece";
    const placeEl = document.createElement("p");
    placeEl.className = "lp-place";
    hearingEl.append(hearingHead, pieceEl, placeEl);
    const concert = document.createElement("div");
    concert.className = "lp-concert";
    concert.append(hearingEl, medallion);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "lp-enter";
    button.innerHTML =
      '<svg class="lp-enter-glyph" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11m0-2a1.5 1.5 0 0 1 3 0v2m0-1a1.5 1.5 0 0 1 3 0v1m0 0a1.5 1.5 0 0 1 3 0v3.5c0 3.6-2.4 6-6 6h-1.5c-2 0-3.3-.8-4.4-2.2L6.2 15a1.5 1.5 0 0 1 2.3-1.9L9 14"/>' +
      '<circle class="lp-enter-ring" cx="10.5" cy="5.5" r="4.5"/></svg>';
    const words = document.createElement("span");
    button.appendChild(words);

    const text = document.createElement("div");
    text.className = "lp-text";
    text.append(eyebrow, title, hook, button);
    const main = document.createElement("div");
    main.className = "lp-main";
    main.append(concert, text);

    const foot = document.createElement("div");
    foot.className = "lp-foot";
    const logos = document.createElement("div");
    logos.className = "lp-logos";
    const fwf = document.createElement("p");
    fwf.className = "lp-fwf";
    const credits = document.createElement("div");
    credits.className = "lp-credits";
    credits.append(logos, fwf);
    foot.appendChild(credits);
    let langRow = null;
    if (languages.length >= 2 && setLanguage) {
      langRow = document.createElement("div");
      langRow.className = "lp-langs";
      langRow.setAttribute("role", "radiogroup");
      for (const { code, name } of languages) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "lp-lang";
        b.dataset.lang = code;
        b.setAttribute("role", "radio");
        b.textContent = name;
        const { lang, dir } = langAttrs(code);
        b.lang = lang;
        b.dir = dir;
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          if (code !== vp.language) setLanguage(vp, code);
          paint(h);
        });
        langRow.appendChild(b);
      }
      foot.appendChild(langRow);
    }

    sheet.append(main, foot);
    el.appendChild(sheet);
    // Any tap on the sheet lifts it; the button is the visible promise of that.
    el.addEventListener("click", () => raise(h));
    vp.el.appendChild(el);

    const h = {
      vp, el, eyebrow, title, hook, words, who, when, concert, hearingHead, pieceEl, placeEl, performedEl, disc, coin, caption,
      run: disc.querySelector(".lp-turn-run"), faces, logos, fwf, langRow, button,
      down: true, at: 0, front: 0, turns: 0, faceToken: 0, lang: null,
    };
    paint(h);
    return h;
  }

  /** Every line of the sheet in the half's language now (vp.language). */
  function paint(h) {
    const lang = h.vp.language || "en";
    const { lang: l, dir } = langAttrs(lang);
    h.el.lang = l;
    h.el.dir = dir;
    // The series is the headline and the question the small line over it (user,
    // 2026-12-15), the other way round from the attract band, whose strings these are.
    say(h.eyebrow, "attract.title", lang);
    say(h.title, "attract.eyebrow", lang);
    h.title.textContent = h.title.textContent.replace("New Year", "New\u00a0Year"); // never broken apart
    say(h.hook, "landing.hook", lang);
    say(h.words, "attract.tap", lang);
    say(h.fwf, "attract.fwf", lang);
    say(h.hearingHead, "landing.hearing", lang);
    say(h.performedEl, "landing.performed", lang);
    h.el.setAttribute("aria-label", t("attract.eyebrow", lang));
    if (h.lang !== lang) {
      h.logos.replaceChildren(...logoMarks(lang));
      h.lang = lang;
    }
    if (h.langRow) {
      for (const b of h.langRow.children) {
        const on = b.dataset.lang === lang;
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-checked", on ? "true" : "false");
      }
    }
    captionFor(h);
    hearingLine(h);
  }

  /** The piece, and "<section> – <subsection>" under it; gone in silence, their space kept. */
  function hearingLine(h) {
    h.concert.classList.toggle("is-heard", !!heard);
    if (!heard) return; // the words stay while the lines fade
    const language = h.vp.language || "en";
    const text = (value) => resolveText(value, { language });
    h.pieceEl.textContent = text(heard.piece);
    h.placeEl.textContent = heard.sections.map((s) => text(s.label)).filter(Boolean).join(" – ");
  }

  /** The ring round the medallion: how much of this recording's turn has run; null hides it. */
  function progressRing(h, progress) {
    h.disc.classList.toggle("has-turn", progress != null);
    if (progress != null) h.run.style.strokeDashoffset = String(1 - progress);
  }

  function logoMarks(lang) {
    const set = LANDING_LOGOS[lang] ?? LANDING_LOGOS[config.attractLogos] ?? LANDING_LOGOS.de;
    return set.map(({ src, ratio, scale = 1, name }) => {
      const mark = document.createElement("span");
      mark.className = "lp-mark";
      mark.style.setProperty("--lp-mark-src", `url("${src}")`);
      mark.style.setProperty("--lp-mark-ratio", String(ratio));
      mark.style.setProperty("--lp-mark-scale", String(scale));
      mark.setAttribute("role", "img");
      mark.setAttribute("aria-label", name);
      return mark;
    });
  }

  /** The conductor now in the medallion; `turn`: the coin turns over from the last. */
  function showFace(h, turn) {
    const r = heard ?? roster[h.at];
    if (!r) return;
    const token = ++h.faceToken; // a later face overtakes one still decoding
    if (!r.src) {
      // Heard, but nobody's portrait to show (a visitor at the other half chose
      // a recording that is not a concert's): the disc stays plain.
      h.coin.classList.add("is-blank");
      captionFor(h);
      return;
    }
    const next = turn ? 1 - h.front : h.front;
    const img = h.faces[next];
    const swap = () => {
      h.coin.classList.remove("is-blank");
      img.classList.add("is-front");
      if (next !== h.front) {
        h.faces[h.front].classList.remove("is-front");
        h.coin.style.transform = `rotateY(${180 * ++h.turns}deg)`;
        arrive(h);
      }
      h.front = next;
      captionFor(h);
    };
    if (img.getAttribute("src") === r.src) return swap();
    img.src = r.src;
    // decode() may never settle in a hidden pane; fall back to the load event.
    let done = false;
    const once = () => {
      if (done || token !== h.faceToken) return;
      done = true;
      swap();
    };
    img.decode?.().then(once, once);
    img.addEventListener("load", once, { once: true });
  }

  /** The new conductor's entrance: the name and year land as the coin comes round, and a ripple leaves the disc. */
  function arrive(h) {
    if (!h.down || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    h.caption.animate?.(
      [
        { opacity: 0, transform: "translateY(-0.6em) scale(0.96)" },
        { opacity: 0, transform: "translateY(-0.6em) scale(0.96)", offset: 0.3 },
        { opacity: 1, transform: "none", offset: 0.75 },
        { opacity: 1, transform: "none" },
      ],
      { duration: TURN_MS, easing: "ease-out" },
    );
    if (!heard) return; // the series going by in silence is no event
    const ripple = document.createElement("span");
    ripple.className = "lp-ripple";
    ripple.addEventListener("animationend", () => ripple.remove());
    h.disc.appendChild(ripple);
  }

  function captionFor(h) {
    if (heard) {
      const language = h.vp.language || "en";
      h.who.textContent = resolveText(heard.name, { language });
      const year = document.createElement("b");
      year.className = "lp-year";
      year.textContent = heard.year ?? "";
      // A recording that is not a concert's says who plays instead.
      fill(h.when, heard.concert ? t("landing.concert", language) : `${heard.ensemble} {year}`, "{year}", year);
      return;
    }
    const r = roster[h.at];
    if (!r) {
      h.who.textContent = "";
      h.when.textContent = "";
      return;
    }
    const lang = h.vp.language || "en";
    const thisYear = new Date(now()).getFullYear();
    const past = r.years.filter((y) => y <= thisYear);
    const future = r.years.filter((y) => y > thisYear);
    const parts = [];
    if (past.length) parts.push(t("landing.conducted", lang).replace("{years}", formatYears(past)));
    if (future.length) parts.push(t("landing.conducts", lang).replace("{years}", formatYears(future)));
    h.who.textContent = r.name;
    h.when.textContent = parts.join(" · ");
  }

  // ---- up and down -------------------------------------------------------------------
  function raise(h) {
    if (!h.down) return;
    h.down = false;
    lastTouch[h.vp.index] = now();
    h.el.classList.add("is-lifted");
    h.el.setAttribute("aria-hidden", "true");
    h.vp.el.dataset.landing = "lifted";
    syncScreen();
    try {
      onEnter?.(h.vp);
    } catch (err) {
      console.warn("exhibit landing: onEnter threw", err);
    }
  }

  function lower(h) {
    if (h.down) return;
    h.down = true;
    paint(h);
    h.el.classList.remove("is-lifted");
    h.el.removeAttribute("aria-hidden");
    h.vp.el.dataset.landing = "down";
    syncScreen();
  }

  /** Say which halves are on their landing, for the stylesheet and the specs. */
  function syncScreen() {
    for (const h of halves) h.vp.el.dataset.landing = h.down ? "down" : "lifted";
    root.dataset.landingAll = halves.every((h) => h.down) ? "down" : "some";
  }

  return {
    /** Lift one half's sheet, as a visitor's tap does. */
    enter: (i) => halves[i] && raise(halves[i]),
    /** Put one half's sheet down (the idle rule's path, without the sweep). */
    show: (i) => halves[i] && lower(halves[i]),
    isDown: (i) => !!halves[i]?.down,
    /** Repaint a half after its language changed elsewhere (the globe). */
    repaint: (i) => halves[i] && paint(halves[i]),
    roster: () => roster.slice(),
    idleMs,
    destroy() {
      clearInterval(evalTimer);
      clearInterval(cycleTimer);
      clearInterval(hearTimer);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onPointer, true);
      root.removeEventListener("click", onBandClick, true);
      for (const h of halves) h.el.remove();
      delete root.dataset.landing;
      delete root.dataset.landingAll;
      delete root.dataset.landingReady;
    },
  };
}

/** Set an element's text in `lang`, tagged with the language it is actually in. */
function say(el, key, lang) {
  const { text, language } = translate(key, lang);
  el.textContent = text;
  if (language !== lang) el.lang = language;
  else el.removeAttribute("lang");
}

/** Put `node` where `slot` stands in a sentence, whatever the language's word order. */
function fill(el, sentence, slot, node) {
  const [before, after = ""] = sentence.split(slot);
  el.replaceChildren(before, node, after);
}

const REVEAL_FALLBACK_MS = 8000; // never leave a kiosk blank if something hangs
let _styled = null;

/**
 * Called by main.js as soon as #screen exists: the screen is hidden until the
 * sheets are built and styled (createLanding reveals it), and the stylesheet
 * starts loading now. Returns the stylesheet's promise; idempotent.
 *
 * @param {HTMLElement} root   #screen
 */
export function prepareLanding(root) {
  if (_styled) return _styled;
  root.dataset.landing = "page";
  root.style.visibility = "hidden";
  setTimeout(() => reveal(root), REVEAL_FALLBACK_MS);
  _styled = new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL("./landing.css", import.meta.url).href;
    link.dataset.landingCss = "1";
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener("error", () => {
      console.warn("exhibit landing: landing.css failed to load");
      resolve();
    }, { once: true });
    document.head.appendChild(link);
  });
  return _styled;
}

function reveal(root) {
  root.style.visibility = "";
}
