// exhibit/timeline.js
//
// The by-year chooser of the split layout (`?explorers=zone`, roadmap 29 step D,
// 0.134.0): every New Year's Concert as a horizontal timeline, ONE DECADE PER
// PAGE across the explorer zone (~98 px a year at the museum stage), paged by
// the finger. The overlay explorer keeps its decade grid (years-view.js
// buildGrid): it is the A/B baseline.
//
// WHAT IS ON A PAGE (10 November rulings, refined 19 and 27 November):
// - A column per year: the year in full, the two grid marks (♪ the exhibit can
//   play this concert, the book: it has a story), and its conductor — portrait
//   above surname — when that conductor led only this one year in a row.
//   SINGLE YEARS ARE THE NORM (38 of the sidecar's 43 runs), so the column is
//   the base unit and holds its own face.
// - A RUN of two or more consecutive years by one conductor is a merged band
//   across those columns instead (Krauss 1941–45, Boskovsky 1955–79, …), its
//   ONE label — portrait, surname, years — PINNED to the window's leading edge
//   while its band passes underneath, through the drag and the settle alike,
//   until the band's far end pushes it out (Boskovsky stays put while the
//   1950s, 1960s, and 1970s slide under him; Krauss likewise across 1949/50 —
//   user, 2026-11-27). By JS: sticky positioning needs a real scroller, and
//   this one pages by transform; and so the settle is animated by JS too.
// - 1939, the founding concert, sits on the 1940s page (eleven columns): a lone
//   year does not get a page of its own. Years after the sidecar's `through`
//   are blank, so the last page keeps ten columns of the same width.
// - Gap years (no concert in 1940; 2024 on, not yet in the archives) are dimmed
//   columns with no conductor, tappable like the grid's, so the card says why.
// - Decade chips above the track jump between pages.
//
// A TAP ANYWHERE IN A COLUMN — year, marks, face, name, or the run band over it
// — picks that year (ruling 2026-11-27): the band is drawn without pointer
// events, so the column under the finger takes the tap. The timeline never
// switches the tab; the year's card names its conductor and links on.
//
// THE PAGE FOLLOWS THE SELECTED YEAR (ruling 2026-11-27): whatever selects —
// a reader's tap, a band tap, an interlink, the attract sweep — the timeline
// shows that year's decade; a selection from outside jumps there at once,
// a chip or a swipe animates.
//
// PAGING, NOT SCROLLING (spike A, 2026-11-19, iPad-confirmed): native touch
// scroll does not pass the stage's CSS rotation, and scroll-snap on a 180°
// half springs back. So the track follows the finger 1:1 along the timeline's
// own axis (finger-drag.js, shared with the card's drag-scroll), and on release
// turns AT MOST ONE decade — committed at 18 % of the width or 0.35 px/ms —
// easing into place over 320 ms, with a rubber band at both ends.
//
// AT REST THE OFFSET IS A PERCENTAGE (`translateX(-page × 100%)`), and the
// bands are placed in percentages too, so a chooser built hidden, behind the
// other tab, shows the right page without a measurement; pixels are used only
// in motion, and to pin the labels (re-pinned when the window gets a width).

import { t } from "./strings.js";
import { initials } from "./middle-band.js";
import { attachFingerDrag } from "./finger-drag.js";

/** The fraction of a page's width that commits a turn, and the flick speed that does. */
export const PAGE_COMMIT = 0.18;
export const PAGE_FLICK = 0.35; // px/ms
/** The settle's duration, ms (driven frame by frame, see goPage). */
export const SETTLE_MS = 320;
/** How far past either end the track follows the finger, as a fraction of the travel. */
const RUBBER = 0.35;
/** A wheel gesture ends after this long without an event (a trackpad's inertia included). */
const WHEEL_QUIET_MS = 150;

/** A conductor's surname, for a ~98 px column: the last word ("Welser-Möst", "Karajan"). */
function surnameOf(name) {
  const parts = String(name || "").trim().split(/\s+/);
  return parts[parts.length - 1] || "";
}

/** The pages: one per decade, a lone leading year folded into the next. */
function pagesOf(concerts) {
  const pages = [];
  const firstDecade = Math.floor(concerts.first / 10) * 10;
  const lastDecade = Math.floor(concerts.through / 10) * 10;
  for (let d = firstDecade; d <= lastDecade; d += 10) {
    const years = [];
    for (let y = d; y <= d + 9; y++) if (y >= concerts.first) years.push(y);
    pages.push({ decade: d, years });
  }
  if (pages.length > 1 && pages[0].years.length <= 1) {
    const lead = pages.shift();
    pages[0].years.unshift(...lead.years);
  }
  return pages;
}

/** Runs of consecutive concert years with one conductor (a gap year breaks a run). */
function runsOf(concerts) {
  const runs = [];
  for (const y of concerts.years) {
    const who = concerts.get(y)?.date ? concerts.get(y)?.conductor : null;
    const last = runs[runs.length - 1];
    if (who && last && last.name === who && last.to === y - 1) last.to = y;
    else if (who) runs.push({ name: who, from: y, to: y });
  }
  return runs;
}

/**
 * @param {object} opts
 * @param {import("./concerts.js").Concerts} opts.concerts
 * @param {string} opts.language
 * @param {import("./concerts.js").Dyk|null} [opts.dyk]
 * @param {(path: string) => string} opts.portraitUrl
 * @param {"band"|"repeat"} [opts.runs]  "band" (default): a run of 2+ years is
 *   one band over its columns, its label pinned while the pages slide;
 *   "repeat" (user, 2026-12-14, in the museum): no bands, every year's column
 *   carries its conductor's own medallion and name, as a single year does.
 */
export function createTimeline({ concerts, language, dyk = null, portraitUrl, runs: runStyle = "band" }) {
  const repeat = runStyle === "repeat";
  const pages = pagesOf(concerts);
  const runs = runsOf(concerts);
  const runOfYear = new Map();
  for (const r of runs) for (let y = r.from; y <= r.to; y++) runOfYear.set(y, r);
  const pageOfYear = new Map();
  pages.forEach((p, i) => p.years.forEach((y) => pageOfYear.set(y, i)));

  const root = document.createElement("div");
  root.className = "tl";
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", t("years.chooseYear", language));

  const chipsRow = document.createElement("div");
  chipsRow.className = "tl-chips";
  const win = document.createElement("div");
  win.className = "tl-window";
  const track = document.createElement("div");
  track.className = "tl-track";
  const runsEl = document.createElement("div");
  runsEl.className = "tl-runs";
  win.appendChild(track);
  root.append(chipsRow, win);

  const face = (name) => {
    const med = document.createElement("span");
    med.className = "tl-face";
    const path = concerts.byConductor.get(name)?.portraits?.[0]?.path;
    if (path) {
      const img = document.createElement("img");
      img.className = "tl-portrait";
      img.alt = "";
      // A press on an <img> starts the browser's own image drag, which takes the
      // pointer from finger-drag.js: a page whose middle columns carry faces (the
      // 2020s, once 2024–2027 had conductors) would not turn under a mouse drag.
      img.draggable = false;
      img.decoding = "async";
      img.src = portraitUrl(path);
      med.appendChild(img);
      med.dataset.portrait = "1";
    } else {
      med.textContent = initials(name);
    }
    return med;
  };

  const cells = new Map();
  const chips = [];
  let pick = () => {};

  pages.forEach((pg, p) => {
    const page = document.createElement("div");
    page.className = "tl-page";
    page.dataset.page = String(p);
    page.style.setProperty("--tl-cols", String(pg.years.length));
    for (const year of pg.years) {
      if (year > concerts.through) {
        const blank = document.createElement("span");
        blank.className = "tl-year tl-blank";
        blank.dataset.year = String(year);
        page.appendChild(blank);
        continue;
      }
      const c = concerts.get(year);
      const b = document.createElement("button");
      b.type = "button";
      // `yv-cell` keeps the grid's marks, its story-hint pulse, and its test
      // selectors; `tl-year` lays it out as a column.
      b.className = "yv-cell tl-year";
      b.dataset.year = String(year);
      b.dataset.state = c?.date ? "concert" : "gap";
      if (c?.founding) b.dataset.founding = "1";
      if (c?.playable?.length) b.dataset.playable = "1";
      if (dyk?.forYear(year)) b.dataset.dyk = "1";
      const label = c?.date && c.conductor ? `${year}, ${c.conductor}` : String(year);
      b.setAttribute("aria-label", label);
      b.setAttribute("aria-pressed", "false");
      const num = document.createElement("span");
      num.className = "tl-num";
      num.textContent = String(year);
      b.appendChild(num);
      const run = runOfYear.get(year);
      // The column carries its own face only when its conductor's run is this
      // one year; a longer run is drawn once, as a band over its columns —
      // unless ?timelineRuns=repeat, where every column carries its own.
      if (run && (repeat || run.from === run.to)) {
        const who = document.createElement("span");
        who.className = "tl-who";
        const name = document.createElement("span");
        name.className = "tl-name";
        name.textContent = surnameOf(run.name);
        who.append(face(run.name), name);
        b.appendChild(who);
      } else if (run) {
        b.dataset.inRun = "1";
      }
      b.addEventListener("click", () => pick(year));
      page.appendChild(b);
      cells.set(year, b);
    }
    track.appendChild(page);

    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "tl-chip";
    chip.dataset.page = String(p);
    // Numerals only, like the grid's decade labels: "1980s" would need a language.
    chip.textContent = String(pg.decade);
    chip.addEventListener("click", () => goPage(p, { animate: true }));
    chipsRow.appendChild(chip);
    chips.push(chip);
  });

  // The run bands, positioned in units of one page's width (the track's own
  // width, so percentages hold whether or not the chooser has been measured).
  const xOf = (year) => {
    const p = pageOfYear.get(year);
    const pg = pages[p];
    return p + pg.years.indexOf(year) / pg.years.length;
  };
  const wOf = (year) => 1 / pages[pageOfYear.get(year)].years.length;
  const bands = [];
  for (const r of runs) {
    if (r.from === r.to || repeat) continue;
    const left = xOf(r.from);
    const right = xOf(r.to) + wOf(r.to);
    const band = document.createElement("div");
    band.className = "tl-run";
    band.dataset.conductor = r.name;
    band.dataset.from = String(r.from);
    band.dataset.to = String(r.to);
    band.style.left = `${left * 100}%`;
    band.style.width = `${(right - left) * 100}%`;
    const lab = document.createElement("span");
    lab.className = "tl-run-label";
    const text = document.createElement("span");
    text.className = "tl-run-text";
    const name = document.createElement("span");
    name.className = "tl-name";
    name.textContent = surnameOf(r.name);
    const span = document.createElement("span");
    span.className = "tl-run-years";
    span.textContent = `${r.from}–${String(r.to).slice(2)}`;
    text.append(name, span);
    lab.append(face(r.name), text);
    band.appendChild(lab);
    runsEl.appendChild(band);
    bands.push({ band, lab, left, right });
  }
  track.appendChild(runsEl);

  // ---------------------------------------------------------------------------
  // Paging.
  // ---------------------------------------------------------------------------
  let page = 0;
  let cur = 0; // the offset on screen, px (page × width at rest)
  let settled = true;
  let settleTimer = 0;
  let anim = 0;
  let selected = null;

  const width = () => win.clientWidth;

  /**
   * Hold each run's label at the window's leading edge while its band passes
   * under it — through a drag AND through the settle — and let the band's far
   * end push it out (user, 2026-11-27: Boskovsky stays put while the 1950s,
   * 1960s, and 1970s slide underneath him).
   */
  function pin(x) {
    const W = width();
    if (!W) return;
    for (const { band, lab, left, right } of bands) {
      const shift = Math.max(0, Math.min(x - left * W, (right - left) * W - lab.offsetWidth - 8));
      lab.style.transform = shift ? `translateX(${shift}px)` : "";
      band.dataset.pinned = shift ? "1" : "0";
    }
  }

  function paintChips() {
    chips.forEach((c, k) => c.setAttribute("aria-current", k === page ? "true" : "false"));
    root.dataset.page = String(page);
  }

  /** In motion: the track at `x` px, the labels pinned against it. */
  function setX(x) {
    cur = x;
    track.style.transform = `translateX(${-x}px)`;
    pin(x);
  }

  /** At rest: the page as a percentage (right even unmeasured), labels pinned. */
  function rest() {
    track.style.transform = `translateX(${-page * 100}%)`;
    cur = page * width();
    pin(cur);
  }

  function stopSettle() {
    cancelAnimationFrame(anim);
    anim = 0;
    clearTimeout(settleTimer);
  }

  // THE SETTLE IS DRIVEN FRAME BY FRAME, not by a CSS transition: the pinned
  // labels have to know where the track IS on every frame, and a transition
  // only tells JS where it will end (the label then jumped there first).
  function goPage(p, { animate = false } = {}) {
    p = Math.max(0, Math.min(pages.length - 1, p));
    page = p;
    win.scrollLeft = 0;
    paintChips();
    stopSettle();
    const W = width();
    if (!animate || !W) {
      settled = true;
      rest();
      return;
    }
    settled = false;
    const from = cur;
    const to = p * W;
    const t0 = performance.now();
    const finish = () => {
      stopSettle();
      settled = true;
      rest();
    };
    const step = (now) => {
      const k = Math.min(1, Math.max(0, (now - t0) / SETTLE_MS));
      // Ease-out cubic, close to the spike's cubic-bezier(.2, .7, .2, 1).
      setX(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) anim = requestAnimationFrame(step);
      else finish();
    };
    anim = requestAnimationFrame(step);
    // A timer as well as the frames: a hidden pane runs no rAF.
    settleTimer = setTimeout(finish, SETTLE_MS + 40);
  }

  // The browser scrolls even an overflow-hidden box to bring a focused (or
  // scrolled-into-view) cell on screen, which would ADD to the transform: undo
  // it, and page to the focused cell instead.
  win.addEventListener("scroll", () => {
    if (win.scrollLeft) win.scrollLeft = 0;
  });
  root.addEventListener("focusin", (e) => {
    const y = Number(e.target?.dataset?.year);
    win.scrollLeft = 0;
    if (pageOfYear.has(y) && pageOfYear.get(y) !== page) goPage(pageOfYear.get(y), { animate: true });
  });
  // Arrows walk the years (and so the pages); the timeline is a row of buttons.
  root.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const y = Number(e.target?.dataset?.year);
    if (!cells.has(y)) return;
    const next = cells.get(y + (e.key === "ArrowRight" ? 1 : -1));
    if (!next) return;
    e.preventDefault();
    next.focus();
  });
  // A desk's wheel or trackpad: one decade per GESTURE, whichever axis leads
  // (deltas arrive in the timeline's own axes, the spike measured).
  let wheelQuiet = 0;
  let wheelBusy = false;
  win.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      clearTimeout(wheelQuiet);
      wheelQuiet = setTimeout(() => (wheelBusy = false), WHEEL_QUIET_MS);
      if (wheelBusy) return;
      const dlt = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(dlt) < 4) return;
      wheelBusy = true;
      goPage(page + Math.sign(dlt), { animate: true });
    },
    { passive: false },
  );

  let lastRelease = null;
  let detachFinger = null;
  /** Install the finger, given the timeline's total rotation on screen. */
  function attach(rotationOf) {
    if (detachFinger) return;
    let base = 0;
    detachFinger = attachFingerDrag(win, {
      rotationOf,
      axis: "x",
      touchGuard: true,
      // A drag that starts during a settle catches the track where it is
      // (a tap lets the settle finish).
      onStart: () => {
        stopSettle();
        base = settled ? page * width() : cur;
        settled = false;
      },
      onMove: (d) => {
        const W = width();
        const max = (pages.length - 1) * W;
        let x = base - d;
        if (x < 0) x *= RUBBER;
        else if (x > max) x = max + (x - max) * RUBBER;
        setX(x);
      },
      onEnd: ({ d, v }) => {
        const W = width();
        let p = page;
        if (d < -PAGE_COMMIT * W || v < -PAGE_FLICK) p = page + 1;
        else if (d > PAGE_COMMIT * W || v > PAGE_FLICK) p = page - 1;
        lastRelease = { d: Math.round(d), v: Number(v.toFixed(3)), from: page, to: Math.max(0, Math.min(pages.length - 1, p)) };
        // Settle from where the finger left the track, not from the page.
        goPage(p, { animate: true });
      },
    });
  }

  paintChips();
  rest();
  // The labels measure once the chooser has a width (it may be built hidden,
  // behind the other tab), and again whenever that width changes.
  const ro =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          if (settled) rest();
        })
      : null;
  ro?.observe(win);

  return {
    el: root,
    onPick: (fn) => {
      pick = fn;
    },
    /** Mark the selected year, and show its decade (at once). */
    paint: (year) => {
      selected = year;
      for (const [y, b] of cells) {
        const on = y === year;
        b.classList.toggle("is-selected", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      }
      if (pageOfYear.has(year) && pageOfYear.get(year) !== page) goPage(pageOfYear.get(year));
    },
    goPage,
    attach,
    /** Re-pin the labels against a fresh measurement (the view's refit). */
    refit: () => {
      if (settled) rest();
    },
    state: () => {
      const W = width();
      return {
        page,
        pages: pages.length,
        decades: pages.map((p) => p.decade),
        years: pages.map((p) => p.years.length),
        width: W,
        offset: settled ? page * W : cur,
        settled,
        year: selected,
        runs: bands.map(({ band }) => ({
          conductor: band.dataset.conductor,
          from: Number(band.dataset.from),
          to: Number(band.dataset.to),
          pinned: band.dataset.pinned === "1",
        })),
        release: lastRelease,
      };
    },
    destroy: () => {
      ro?.disconnect();
      detachFinger?.();
      stopSettle();
      clearTimeout(wheelQuiet);
    },
  };
}
