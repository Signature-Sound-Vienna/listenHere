// exhibit/main.js
//
// The wiring. Everything interesting lives in the modules this pulls together;
// what is here is the geometry, the boot sequence, and the one loop that keeps
// sixteen cursors on the same musical moment.
//
// THE LOOP IS THE POINT OF THE WHOLE EXHIBIT, so it is worth being explicit about
// what it does. One recording is audible. Its player is the clock. Every frame, the
// clock's time is turned into an alignment index once, and that index is read back
// out of every other recording's grid — so a cursor on each strip stands at *the
// same place in the piece*, not at the same number of seconds. That is the thing
// visitors are being asked to see, and it is one call to `align-core` per frame
// rather than a reimplementation, because two consumers with their own copy of that
// arithmetic is how they start disagreeing about which moment an annotation is
// about.
//
// THE RULE: no import of `js/listen.js`, at any depth. Enforced by
// tests/e2e/33-exhibit-boundary.spec.ts, ratcheted at zero. Anything the engine
// will not give us gets copied WITH A ROW IN ENGINE-WANTS.md.

import {
  readConfig, rotationFor, bandOrientationFor, bandTapFor, viewsEnabled, DEFAULTS,
} from "./config.js";
import {
  hasString, i18nAttr, i18nText, langAttrs, languageInfo, offeredLanguages, repaintI18n,
  resolveText, setDebug, t,
} from "./strings.js";
import { installI18n } from "./i18n.js";
import {
  getClosestAlignmentIx,
  getCorrespondingTime,
} from "../js/engine/align-core.js";
import { configureGroupingCore, safeColor } from "../js/engine/grouping-core.js";
import { AUDIENCES, loadExhibitData, metadataFor, portraitUrl } from "./payload.js";
import { mountStrips } from "./strips.js";
import { createStrap } from "./strap.js";
import { createMarkerLayer } from "./marker.js";
import { syncRegions } from "./regions.js";
import { Transport } from "./audio.js";
import { TurnTaking, bandTapViewport } from "./turns.js";
import { createArbiter } from "./arbiter.js";
import { AudienceStore, buildAudienceSwitch } from "./audience.js";
import { createViewportZoom } from "./zoom.js";
import {
  applyTheme,
  annotationSeries,
  recolorAnnotations,
  sectionSeries,
  washAlphas,
} from "./themes.js";
import { createMiddleBand } from "./middle-band.js";
import { createAnnotationList, groupForFileIn, hasGroupStory } from "./annotation-list.js";
// The tour (roadmap 27): the drawing is SHARED with the listen interface — a
// zero-import module outside the exhibit, which the boundary test allows — and
// the exhibit's steps are data of its own.
import { createTour } from "../js/tour/tour.js";
import { buildTourSteps } from "./tour-steps.js";
import { concertRecordings, loadConcerts, loadDyk } from "./concerts.js";
import { createAttractLoop } from "./attract.js";
import { createLanding, prepareLanding } from "./landing.js";
import { attachDragScroll } from "./drag-scroll.js";
import { createRoom, ghostAngleFor, roomViewportId } from "./room.js";
import { bareAddressQuery } from "./staff-preset.js";

// Opened with no settings, the exhibit starts from the staff preset and the
// landing page (staff-preset.js). Rewritten in place, before anything reads it.
const bareQuery = bareAddressQuery(location.search, {
  portrait: window.innerHeight > window.innerWidth,
});
if (bareQuery) history.replaceState(history.state, "", location.pathname + bareQuery + location.hash);
const config = readConfig();
setDebug(config.debug);
// The language registry and the interface translations (i18n.js), installed
// before anything is painted.
installI18n({ drafts: config.i18nDrafts });
// ?explorers=zone (roadmap 29): the explorers live in an always-visible zone
// on top of each half and open their cards in the side slot, instead of being
// drawn over the half. Read once; config.js has already brought the slot.
const ZONE = config.explorers === "zone";

// ---------------------------------------------------------------------------
// The exhibit is a SECOND host for the grouping read model, and this is the whole
// point of the injected context: it hands over its own alignment and its own
// score key without listen.js being anywhere in the graph. The payload is not
// loaded yet, so this reads from a holder the loader fills.
// ---------------------------------------------------------------------------
const data = {
  alignment: null, // the merged exhibit payload, once the loader has run
  grids: {}, // filename -> number[] of times, for align-core
  exhibit: null, // the indexed view of it, from payload.js
  // The transport, for the few module-level renderers that need to know what
  // is AUDIBLE rather than what a viewport chose — the per-recording note is
  // the first (renderAnnotations). Same holder idiom as the payload above,
  // rather than threading the transport through every render signature.
  transport: null,
  // The turn machine, for the same reason: the by-year explorer's "listen"
  // tap is a bare recording switch made from a module-level view.
  turns: null,
  // The audience store, for the same reason again: an explorer's "did you
  // know?" story is told in the register its own reader is set to.
  audience: null,
};

/** The recording the shared clock is on, or null before the first selection. */
function activeFileForNotes() {
  return data.transport?.activeFile || null;
}

configureGroupingCore({
  getAlignment: () => data.alignment,
  // The exhibit's score view is an optional bonus (plan §8) and the synthesised
  // score is not part of the curated set, so nothing is ungroupable-by-key here.
  // Naming it explicitly beats inheriting a default we did not choose.
  SYNTH_MEI_KEY: null,
});

/**
 * Project a time in the active recording onto every other recording's timeline.
 *
 * This is the operation the stacked layout exists to show — the shared clock runs
 * on whichever recording is playing, and each other strip must show where that
 * moment falls in ITS OWN timeline. It is one line here because align-core is
 * shared rather than reimplemented; a copy is how two consumers start disagreeing
 * about what an alignment index means.
 *
 * @param {number} time          seconds in `activeFile`'s timeline
 * @param {string} activeFile    the recording the clock is running on
 * @param {string[]} others      recordings to project onto
 * @returns {Record<string, number|undefined>} per-recording seconds
 */
export function projectPlayhead(time, activeFile, others) {
  const ix = getClosestAlignmentIx(data.grids, time, activeFile);
  const out = {};
  for (const f of others) out[f] = getCorrespondingTime(data.grids, f, ix);
  return out;
}

/**
 * Cursor positions for every recording, given the clock.
 *
 * Differs from projectPlayhead in one deliberate way: the ACTIVE recording gets
 * the clock's exact time, not the time of the nearest grid entry. Rounding the
 * playing recording to its own grid would make its cursor advance in 20 ms
 * staircase steps while the audio ran smoothly — visible, and wrong in the one
 * place the exhibit has ground truth.
 */
function positionsFor(time, activeFile) {
  if (!activeFile) return {};
  const out = projectPlayhead(time, activeFile, data.exhibit.order);
  out[activeFile] = time;
  return out;
}

// ---------------------------------------------------------------------------
// The side slot's tenants (?sideSlot=<name>, feedback item 5). The screen has
// a MAIN CONTENT area (the strips, full width or sharing with the side panel)
// and a BELOW CONTENT area (the annotation chips, always — plus the
// commentary body whenever no tenant has taken it to the side). The slot, the
// CSS, and the parameter know nothing about annotations, because the Verovio
// score view (plan §2.3) is the confirmed second tenant — and when the score
// takes the panel, the annotations body simply stays below with the chips,
// which is its default rendering. A tenant is a function from a booted
// viewport to the element that fills the PANEL; adding one is an entry here
// plus its module.
// ---------------------------------------------------------------------------
const SIDE_TENANTS = {
  // First tenant: the commentary BODY (text + group story) — the chips stay
  // below the strips in either layout, so the same cards drive both.
  annotations: (vp) => vp.annList.bodyEl,
};

// ---------------------------------------------------------------------------
// Geometry. Two halves of a portrait screen, the far one rotated, with the middle
// band between them — carrying conductor, year, and portrait, and NO UI labels,
// because a caption would have to pick a language for a surface two people read
// from opposite sides (plan §6.3).
// ---------------------------------------------------------------------------
function buildScreen(root) {
  root.textContent = "";
  root.style.setProperty("--strip-height", config.stripHeight + "px");
  root.style.setProperty("--side-slot-w", config.sideSlotWidth + "%");
  // Rotated band text pays for its length vertically, so that orientation gets
  // a taller band by default — but an EXPLICIT ?middleBandHeight= always wins,
  // because the whole point of the orientation switch is comparing variants
  // whose geometry the user can still pin down per URL.
  const bandOrientation = bandOrientationFor(config);
  const bandHeight =
    bandOrientation === "rotated" && config.middleBandHeight === DEFAULTS.middleBandHeight
      ? config.middleBandHeightRotated
      : config.middleBandHeight;
  root.style.setProperty("--middle-band-height", bandHeight + "px");
  root.dataset.split = config.splitOrientation;
  if (config.tourCard === "light") root.dataset.tourCard = "light";
  // The uniform screen scale (config.js uiScale; exhibit.css #screen[data-ui-scale]).
  const uiScale = Number(config.uiScale) || 1;
  if (uiScale !== 1 && uiScale > 0.3 && uiScale <= 2) {
    root.dataset.uiScale = "on";
    root.style.setProperty("--ui-scale", String(uiScale));
  }
  // Fit the 1080×1920 design size (config.js fitDesign): the same --ui-scale,
  // worked out from the window and kept current, so a change of Edge's zoom
  // re-fits. Scale-aware code (finger-drag screenScale, marker) reads the
  // property live; the strips re-derive on resize.
  if (config.fitDesign) {
    const sideways = config.stageRotation === 90 || config.stageRotation === 270;
    const fit = () => {
      const w = sideways ? window.innerHeight : window.innerWidth;
      const h = sideways ? window.innerWidth : window.innerHeight;
      const k = Math.min(w / 1080, h / 1920);
      if (Math.abs(k - 1) < 0.005 || !(k > 0.3 && k <= 2)) {
        delete root.dataset.uiScale;
        root.style.removeProperty("--ui-scale");
      } else {
        root.dataset.uiScale = "on";
        root.style.setProperty("--ui-scale", k.toFixed(4));
      }
    };
    fit();
    window.addEventListener("resize", fit);
  }
  // The desktop-debug stage rotation (config.js). Only the two values the CSS
  // knows how to place are honoured — a typo'd angle silently painting the
  // screen off-viewport would be a miserable thing to debug on a rotated laptop.
  if (config.stageRotation) {
    if (config.stageRotation === 90 || config.stageRotation === 270) {
      root.dataset.stageRotation = String(config.stageRotation);
    } else {
      console.warn(
        `exhibit: stageRotation ${config.stageRotation} is not 90 or 270 — ignored`,
      );
    }
  }
  // The landing page (?landing=page): the screen stays hidden until its sheets
  // are built, so a visitor never sees the interface flash before them.
  if (config.landing === "page") prepareLanding(root);

  const viewports = [];
  const bands = [];
  // ONE BAND PER GAP is the two-sided rule, and with a single viewport there is
  // no gap — which used to mean no band at all. That was never a decision: the
  // band is also the only place the exhibit carries the discographic identity
  // (conductor, orchestra, year, portrait) and the ONLY play/pause and time
  // readout anywhere in the interface, so a single-viewport screen lost the
  // transport with them (Chanda, demo feedback 2026-09-01). The band is built
  // either way, so the whole bug was that nothing ever mounted it.
  //
  // It goes at the TOP for one reader — the "now playing" position — which
  // needs the plain column direction: the two-sided layout is column-REVERSE so
  // that viewport 0 sits at the near edge, and under that a first child renders
  // at the bottom. One viewport has nothing to reverse, so the attribute turns
  // the reversal off and DOM order is reading order again.
  if (config.viewports === 1) {
    root.dataset.singleViewport = "1";
    const slot = document.createElement("div");
    slot.className = "middle-band-slot";
    root.appendChild(slot);
    bands.push(slot);
  }
  for (let i = 0; i < config.viewports; i++) {
    if (i > 0) {
      // One band per gap. It is built later than the viewports because it needs
      // the metadata sidecar; until then the gap holds a placeholder of the right
      // height so the strips do not move when the data lands.
      const slot = document.createElement("div");
      slot.className = "middle-band-slot";
      root.appendChild(slot);
      bands.push(slot);
    }
    const vp = document.createElement("section");
    vp.className = "vp";
    vp.dataset.viewport = String(i);
    // Per-viewport, because the two halves resolve audience and language
    // independently and may differ at the same moment.
    vp.dataset.audience = config.audiences[i] ?? config.audiences[0];
    vp.dataset.activeStrip = config.activeStrip;
    vp.dataset.language = config.languages[i] ?? config.languages[0];
    // The half's language as the browser understands it (i18n step M0): screen
    // readers pick their voice, and hyphenation its rules, from `lang`; `dir`
    // comes from the language registry.
    stampLanguage(vp, vp.dataset.language);
    // Set BEFORE any strip mounts, like the side slot below: the strap's
    // reserved padding narrows the strips column, and WaveSurfer sizes its
    // canvases from the width it sees at creation. The button rail mounts
    // later (absolutely positioned, so it costs no re-measure); the leather
    // BAND — viewport-tall, sliding under the middle band — is pure paint
    // and mounts here.
    if (config.tapMode === "direct") vp.dataset.tapMode = "direct";
    // The strap has its own switch (config.strap, 2026-09-22): "auto" keeps
    // it coupled to direct mode, "on" mounts it in either tap mode.
    if (hasStrap(config)) {
      vp.dataset.strap = "on";
      const strapBand = document.createElement("div");
      strapBand.className = "vp-strap-band";
      vp.appendChild(strapBand);
    }
    // The marker's hook rail lives in the same reserved column as the strap,
    // and a configuration may have no strap — so the marker reserves the column
    // itself (the CSS unions the two selectors into one padding), and it must
    // do so HERE for the same canvas-sizing reason as the strap above.
    if (config.marker === "glass") vp.dataset.marker = "glass";
    // Set BEFORE any strip mounts, like the strap and the side slot above: the
    // caption column reserves the note dot's width, and reserving it later
    // would shift ten captions sideways after the visitor could already read
    // them. Pure paint, so unlike the strap it costs no canvas re-measure.
    if (config.targetNotes === "on") vp.dataset.targetNotes = "on";
    // The grouping edge's WIDTH is part of the strip's border box, so a
    // waveform sized at creation would be a few pixels wrong if this arrived
    // later — the same before-any-strip-mounts rule as the strap above, and
    // the reason this is set here rather than when a grouping first paints.
    if (config.groupIndicator !== "edge") vp.dataset.groupIndicator = config.groupIndicator;
    const rot = rotationFor(config, i);
    if (rot) vp.style.transform = `rotate(${rot}deg)`;

    // The explorer zone (?explorers=zone), built HERE for the side slot's
    // reason below: its row is part of the grid the strips are sized in, so
    // it must exist before WaveSurfer measures them. Its choosers arrive in
    // boot, when the modules and the sidecar have; the row is reserved now,
    // so nothing moves when they land.
    let zone = null;
    if (ZONE) {
      vp.dataset.explorers = "zone";
      zone = buildZoneShell(
        i,
        vp.dataset.language,
        (name) => setView(viewports[i], name, { card: false }),
        () => closeZone(viewports[i]),
      );
      vp.appendChild(zone.el);
    }

    const strips = document.createElement("div");
    strips.className = "strips";
    vp.appendChild(strips);

    // The side slot's shell is built HERE, before any strip mounts, because the
    // grid narrows the strips column and WaveSurfer sizes its canvases from the
    // width it sees at creation. The tenant's content arrives in boot; only a
    // KNOWN tenant reshapes the layout — an empty 40% column beside narrowed
    // waveforms is a worse failure than ignoring a typo.
    let sideSlot = null;
    if (config.sideSlot) {
      if (SIDE_TENANTS[config.sideSlot]) {
        vp.dataset.sideSlot = config.sideSlot;
        sideSlot = document.createElement("aside");
        sideSlot.className = "vp-side-slot";
        sideSlot.dataset.tenant = config.sideSlot;
        vp.appendChild(sideSlot);
      } else if (i === 0) {
        console.warn(`exhibit: unknown side-slot tenant "${config.sideSlot}" — ignored`);
      }
    }

    // Inside the strips container, absolutely positioned over it (exhibit.css):
    // out of the flow entirely, so the transient "Loading…" can never move a
    // strip — the stronger form of 34.10's reserved-height fix, adopted when
    // week 2's commentary panel needed the line's 30 px back.
    const status = document.createElement("p");
    status.className = "vp-status";
    status.textContent = t("state.loading", vp.dataset.language);
    strips.appendChild(status);

    // The turn-taking surface (turns.js): the request prompt on the holder's
    // half, the waiting note on the requester's, and the transient notices.
    // Overlaid like the status line, but interactive — it carries the grant
    // and deny buttons — so it is its own element rather than a status state.
    const turn = document.createElement("div");
    turn.className = "vp-turn";
    turn.hidden = true;
    strips.appendChild(turn);

    root.appendChild(vp);
    viewports.push({
      index: i,
      // This viewport's id in the ROOM (room.js): screen × viewports + index,
      // so the two windows of one PC name four viewports, 0–3.
      roomId: roomViewportId(config, i),
      el: vp,
      stripsEl: strips,
      statusEl: status,
      turnEl: turn,
      turnNotice: 0,
      sideSlotEl: sideSlot,
      language: vp.dataset.language,
      strips: new Map(),
      annList: null,
      // Focus state, split per the agreed definition (2026-08-25):
      //   washIds — the MOMENTARY wash: every annotation with a region under
      //             the playhead paints its strip-side surfaces (chip
      //             highlight, region emphasis, strip deemphasis) — the UNION
      //             at overlaps (ruled 2026-08-25). Under focusWash=clear it
      //             empties when the playhead leaves; under =sticky it holds
      //             the single latest-start winner, week 3's comparator.
      //   washId  — the latest-start PRIMARY of that set (null when empty):
      //             the one annotation whose group edges paint, and the one
      //             the detail follows.
      //   shownId — the STICKY detail: the annotation whose commentary shows.
      //             Exits never blank it — only the machine's unfocus (the
      //             below-layout toggle-off, the side panel's ×, an audience
      //             switch, a pin expiry) does, so text is never snatched
      //             mid-read.
      //   washEntries/washHold/washTimer — the minimum-lifetime bookkeeping
      //             (config.focusHoldMs): entry timestamps, exited ids held to
      //             their deadline, and the timer that repaints when a hold
      //             runs out.
      washIds: [],
      washId: null,
      shownId: null,
      washEntries: new Map(),
      washHold: new Map(),
      washTimer: 0,
      // The "Keep reading…" countdown (config.pinExpiry, config.panelFollow):
      // deadline, total, ticker, the ring element, and what a ring tap
      // re-arms — the pin's expiry clock or the wash's reading window,
      // whichever armed last.
      pinDeadline: null,
      pinTotalMs: 0,
      pinTicker: 0,
      turnTicker: 0,     // the grant ring's tick (paintTurn)
      turnPending: null, // the request the turn element currently shows
      expiryEl: null,
      ringRearm: null,
      // ?detailFade: the shown text's lifecycle — when it went on show, its
      // window, whether a ring tap bumped it to the full window, the bump's
      // deadline, a switch deferred by the focusHoldMs floor, the deadline a
      // time-jump pulled forward (the "Keep reading…" countdown, ruled
      // 2026-08-25 — relevance voids it), and the two timers (the 200 ms
      // ticker; the fade-out animation step). All stamps and deadlines are in
      // READING-CLOCK time (see boot), so the pause button freezes them.
      shownAt: null,
      shownMs: 0,
      shownBumped: false,
      fadeBumpUntil: 0,
      fadePending: false,
      fadeCapAt: 0,
      fadeTicker: 0,
      fadeTimer: 0,
      // ?focus=playhead (config.js): whether a tap has pinned the focus against
      // the follow machinery (paint AND detail hold on shownId), and the last
      // SET of annotations the playhead was inside (as a joined key) — the
      // edge detector that makes following event-driven rather than a
      // per-frame overwrite of whatever the visitor just did.
      focusPinned: false,
      followLast: null,
      panelOpen: false,
      // ?views / ?viewSwitch / ?bandTap (plan §11): which view this half
      // shows, the toolbar switch that changes it (the fallback entry), and
      // the explorers once built, by name — kept across switches so a
      // re-entry costs no rebuild.
      view: "listen",
      viewSwitchEl: null,
      views: {},
      // ?explorers=zone: the zone's parts, the tab it shows, and the card the
      // side slot holds over the annotation body — null when the slot belongs
      // to the annotations (see showCard). `zoneToken` drops a tab switch
      // that a later one overtook while its module loaded.
      zoneEl: zone?.el ?? null,
      zoneBodyEl: zone?.body ?? null,
      zoneTabsEl: zone?.tabs ?? null,
      explorerTab: null,
      zoneOpen: true,
      card: null,
      zoneToken: 0,
      sideCloseEl: null,
    });
  }
  return { viewports, bands };
}

// ---------------------------------------------------------------------------
// Views (plan §11). "listen" is the shipped interface; "years" and "conductors"
// draw an explorer OVER this viewport's strips and commentary (years-view.js
// says why over rather than instead). Per viewport and in-session: one half
// explores while the other keeps listening, and nothing reloads (user ruling
// 2026-09-02). The modules and the sidecar are fetched only when an entry is
// configured — the toolbar switch, or the band's tappable facts — so the
// default kiosk stays byte-identical on the wire.
//
// TWO WAYS IN, ONE WAY BACK (plan §11(f), ruled 2026-09-02). The ruled entry is
// the MIRRORED BAND: tap the year, tap the conductor, and the tapping reader's
// half opens the matching explorer on that fact — "current" is the audible
// recording's, which is what the band shows. The toolbar switch of 0.50.0
// stays as the debug and fallback entry (`?viewSwitch=1`). The way back is
// INSIDE the overlay: a close control this file adds to every explorer (the
// side panel's × precedent), so an explorer opened from the band can always be
// left, switch or no switch.
// ---------------------------------------------------------------------------
const VIEWS = ["listen", "years", "conductors"];
let viewModules = null;   // { years, conductors }: Promise<module> each, once an entry is configured
let concertsData;         // Promise<Concerts|null> once asked; undefined = never asked
let concertsResolved;     // the settled value of the above; undefined until it lands
let dykData;              // Promise<Dyk|null> — the museum's "did you know?" text, same rules
let dykResolved;          // its settled value; undefined until it lands
let bandHandle = null;    // the middle band, once built (its facts re-ask when the sidecar lands)
let attractLoop = null;   // the attract loop, once created (the study panel's demo button drives it)

/**
 * The series' conductor of a payload recording, or null when the series does
 * not know them — the payload's own name, checked against the sidecar's index
 * (the two archives spell every conductor the way the payload does today; a
 * spelling the series lacks simply makes the fact not tappable, never wrong).
 */
function concertConductorOf(file) {
  const name = file && data.exhibit ? metadataFor(data.exhibit, file).conductor : "";
  return name && concertsResolved?.byConductor.has(name) ? name : null;
}

function positionView(vp) {
  // THE OVERLAY FILLS THE HALF (user, 2026-09-18) and keeps a STRIP clear at the
  // top for the audience switch, which is painted over it (exhibit.css).
  //
  // It used to START below the toolbar, which left the strap showing above it,
  // below it, and down both sides — the overlay read as a panel that had landed
  // there rather than as the half's own content. Now the box is the half and the
  // strip is padding inside it, so the only thing above the overlay is the band.
  //
  // Layout values, not painted ones: the far half is rotated 180°, and
  // offsetTop/offsetHeight do not know that, which is exactly what makes them
  // right here.
  const bar = vp.el.querySelector(".vp-toolbar");
  if (!bar) return;
  vp.el.style.setProperty("--vp-view-strip", `${bar.offsetTop + bar.offsetHeight + 4}px`);
  reserveBack(vp, bar);
  fitViewStrip(vp);
}

/**
 * Keep the toolbar's controls clear of the explorer's Back button, which shares
 * their strip but is not one of them — it belongs to the overlay, which is drawn
 * UNDER the toolbar, so a control that reaches it simply paints over it.
 *
 * The first cut relied on the zoom control, standing down behind the overlay,
 * holding 137 px at that end. That was an assumption and it was wrong: the zoom
 * buttons are configurable (`?zoomControls=0`, spec 35.16), and without them the
 * audience switch ran to the toolbar's edge and swallowed the Back button whole
 * — reported from a kiosk where the control simply was not there.
 *
 * So the room is RESERVED, and measured from the button rather than guessed:
 * its own width plus the gap, as padding on the bar. Set before fitViewStrip
 * reads the controls' positions, because this moves them.
 */
function reserveBack(vp, bar) {
  const back = vp.el.querySelector(".vp-view .view-back");
  if (!back) return;
  const help = vp.el.querySelector(".vp-view .view-help");
  const helpWidth = help ? help.offsetWidth + 8 : 0;
  vp.el.style.setProperty("--vp-view-back", `${Math.ceil(back.offsetWidth + helpWidth) + 24}px`);
  // The "?" sits LEFT of Back, which keeps its own place (spec 46 measures it).
  vp.el.style.setProperty("--vp-view-help-right", `${Math.ceil(back.offsetWidth) + 12 + 8}px`);
}

/**
 * Lift the explorer's heading INTO the toolbar's strip when it fits beside the
 * controls — reclaiming its own row, and the row-gap under it, for the content.
 *
 * WHAT IT IS WORTH, measured at the kiosk geometry: 28 px, which is the heading
 * (22) plus the gap (6). Not the 56 px the strip is tall — the content still
 * cannot start until the strip ends, or the card would slide under the audience
 * switch painted over it. 28 px is close to what item 4's taller year cells took
 * (30), so this returns roughly that and no more.
 *
 * WHETHER IT FITS IS MEASURED, NOT ASSUMED, because it does not always. The
 * by-year heading is 424 px wide at the kiosk's 1 rem and the by-conductor one
 * 329 — and with `?viewSwitch=1` the toolbar carries a third control that eats
 * the room. Below roughly 730 px of half-width nothing fits either. So the
 * heading only moves where there is a measured gap for it, and stays on its own
 * row otherwise; a title is not a thing to truncate.
 *
 * A Range, not `scrollWidth`: the heading is a block filling the overlay, so its
 * scrollWidth is the overlay's width and says nothing about the TEXT.
 */
function fitViewStrip(vp) {
  const bar = vp.el.querySelector(".vp-toolbar");
  const view = vp.el.querySelector(".vp-view");
  if (!bar || !view) return;
  delete view.dataset.stripHeading;
  const heading = view.querySelector(".yv-heading, .cv-heading");
  if (!heading) return;
  // The leftmost control the heading has to clear. A control standing down
  // behind the overlay (the zoom) is hidden but still holds its place, so it
  // counts as an obstacle exactly as much as a visible one does. A control out
  // of the flow (the look switch, display: none) has no box and reports an
  // offsetLeft of 0, so it is skipped rather than read as a wall at the edge.
  let guard = Infinity;
  for (const control of bar.children) {
    if (control.offsetParent !== null) guard = Math.min(guard, control.offsetLeft);
  }
  if (!Number.isFinite(guard)) return;
  const range = document.createRange();
  range.selectNodeContents(heading);
  const text = range.getBoundingClientRect().width;
  const padding = parseFloat(getComputedStyle(view).paddingLeft) || 0;
  // 24 px of air between the title and the first control, so the two read as
  // two things rather than one crowded line.
  if (padding + text + 24 <= guard) view.dataset.stripHeading = "1";
}

// ---------------------------------------------------------------------------
// THE TOUR (roadmap 27; museum feedback 2026-09-22). ../js/tour/tour.js draws
// it, tour-steps.js says what it points at, and this is the exhibit's hosting:
// one tour per half, mounted INSIDE the half so the far reader's 180° carries
// it; text in that reader's language, with the kids twin where their audience
// is kids (declared once, at the audience switch); the "?" buttons per area;
// and the signals the steps complete on, raised from the paths the visitor's
// action already travels (the turn machine, the audience store, setView, the
// chip tap). Everything is behind ?tour, off by default (the A/B rule).
// ---------------------------------------------------------------------------
const TOUR_MODES = ["arrival", "buttons", "both"];
let _warnedTour = false;
function tourOn() {
  if (!config.tour || config.tour === "off") return false;
  if (!TOUR_MODES.includes(config.tour)) {
    if (!_warnedTour) console.warn(`exhibit: unknown tour "${config.tour}" — using "off"`);
    _warnedTour = true;
    return false;
  }
  return true;
}
const tourButtons = () => tourOn() && config.tour !== "arrival";
const tourArrival = () => tourOn() && config.tour !== "buttons";

/**
 * The audible recording as the tour names it — "Clemens Krauss, 1950, with the
 * Wiener Philharmoniker" — from catalogue templates, so the phrase translates.
 * A recording whose names are editorially blanked (the Scholz re-badge: its
 * credited conductor and orchestra are inventions) is "an unidentified
 * orchestra"; the file name is never shown (user, 2026-09-23).
 */
function recordingLabel(file, lang) {
  const m = data.exhibit ? metadataFor(data.exhibit, file) : {};
  const vars = { conductor: m.conductor || "", ensemble: m.ensemble || "", year: m.year ?? "" };
  let key = "tour.who.unidentified";
  if (vars.conductor && vars.ensemble) key = "tour.who";
  else if (vars.conductor) key = "tour.who.noEnsemble";
  else if (vars.ensemble) key = "tour.who.noConductor";
  let s = t(key, lang);
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

function mountTour(vp, store, transport) {
  if (!tourOn()) return;
  const text = (key, vars) => {
    const kids = store.get(vp.index) === "kids" && hasString(`${key}.kids`);
    let s = t(kids ? `${key}.kids` : key, vp.language);
    for (const [k, v] of Object.entries(vars || {})) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
  vp.tour = createTour({
    root: vp.el,
    // The loop paints in the screen, beside the halves and the band, so the
    // band (a sibling above the half) cannot cover it and the strap keeps
    // passing under the band as it should.
    skyRoot: vp.el.parentElement,
    loopHoldMs: Math.max(0, Number(config.tourLoopHoldMs) || 0),
    steps: buildTourSteps({
      vp,
      config,
      activeName: () => (transport.activeFile ? recordingLabel(transport.activeFile, vp.language) : ""),
    }),
    text,
    style: config.tourStyle === "loop" ? "loop" : "mask",
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    idleMs: Math.max(0, Number(config.tourIdleMs) || 0),
  });
}

/** A "?" that runs one fragment of this half's tour; 44 px like every other chip. */
function helpButton(vp, fragment, className) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.dataset.fragment = fragment;
  b.textContent = "?";
  i18nAttr(b, "aria-label", "tour.help", vp.language);
  b.addEventListener("click", () => vp.tour?.start(fragment));
  return b;
}

function paintViewSwitch(vp) {
  if (!vp.viewSwitchEl) return;
  for (const b of vp.viewSwitchEl.querySelectorAll(".view-btn")) {
    const on = b.dataset.view === vp.view;
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  }
}

/** The look switch's glyphs: blocks of sections; the waveform's bars over
 * faint blocks — its two neighbours combined, so the middle button reads as
 * "both" (the user's pick of three, 2026-11-17); and a waveform's bars. */
const LOOK_GLYPHS = {
  ghost:
    '<svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true">' +
    '<rect x="1" y="3" width="7" height="10" rx="1.5" fill="currentColor" opacity="0.45"/>' +
    '<rect x="9.5" y="3" width="8.5" height="10" rx="1.5" fill="currentColor" opacity="0.45"/>' +
    '<rect x="19.5" y="3" width="3.5" height="10" rx="1.2" fill="currentColor" opacity="0.45"/>' +
    '<path d="M2 7v2M5 5v6M8 2v12M11 6v4M14 3v10M17 5v6M20 7v2M22.5 6v4" ' +
    'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
  wave:
    '<svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true">' +
    '<path d="M2 7v2M5 5v6M8 2v12M11 6v4M14 3v10M17 5v6M20 7v2M22.5 6v4" ' +
    'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
  ribbon:
    '<svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true">' +
    '<rect x="1" y="3" width="7" height="10" rx="1.5" fill="currentColor" opacity="0.55"/>' +
    '<rect x="9.5" y="3" width="8.5" height="10" rx="1.5" fill="currentColor"/>' +
    '<rect x="19.5" y="3" width="3.5" height="10" rx="1.2" fill="currentColor" opacity="0.55"/></svg>',
};

/**
 * The waveform/ribbon switch (?ribbon, roadmap 28): glyphs and no words, the
 * toolbar's language-neutral rule, flipping THIS viewport's look — each
 * reader chooses their own. In the toolbar beside the audience chips (the
 * user's pick of three mocked placements, 2026-11-17), so it travels with the
 * toolbar when the split layout moves it down above the strips. Its middle
 * option, sections over a ghosted waveform (the user, 2026-11-17), is offered
 * only when ?ribbonGhost gives the ghost a strength.
 */
function buildLookSwitch(vp) {
  const bar = document.createElement("div");
  bar.className = "look-switch";
  const buttons = new Map();
  const paint = () => {
    for (const [look, b] of buttons) {
      const on = vp.el.dataset.look === look;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
  };
  // Sections first, waveforms last (the user, 2026-11-11), the blend between.
  const looks = config.ribbonGhost > 0 ? ["ribbon", "ghost", "wave"] : ["ribbon", "wave"];
  for (const look of looks) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "look-btn";
    b.dataset.look = look;
    i18nAttr(b, "aria-label", "look." + look, vp.language);
    b.innerHTML = LOOK_GLYPHS[look];
    b.addEventListener("click", () => vp.setLook(look, { remember: true }));
    bar.appendChild(b);
    buttons.set(look, b);
  }
  // A tapped look survives a reload in this tab (the user, 2026-11-17: the
  // study panel applies every change by reloading, and trying ghost strengths
  // should not mean switching back each time). Per viewport, session-scoped,
  // and forgotten by the attract sweep, so a new visitor still starts on the
  // configured look. Storage may be unavailable; the switch works without it.
  const key = `exhibit.look.${vp.index}`;
  // Also the attract sweep's way back to the configured first look.
  vp.setLook = (look, { remember = false } = {}) => {
    vp.el.dataset.look = look;
    try {
      if (remember) sessionStorage.setItem(key, look);
      else sessionStorage.removeItem(key);
    } catch (_) {
      /* no storage: the look simply does not outlive the page */
    }
    paint();
  };
  let kept = null;
  try {
    kept = sessionStorage.getItem(key);
  } catch (_) {
    /* as above */
  }
  if (kept && buttons.has(kept)) vp.el.dataset.look = kept;
  paint();
  return bar;
}

/** A globe: the one sign for "language" that belongs to no language (never a flag). */
const GLOBE_SVG =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" ' +
  'stroke="currentColor" stroke-width="1.6" stroke-linecap="round">' +
  '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/>' +
  '<path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9s1.3-6.4 3.8-9z"/></svg>';

let _warnedPicker = false;
/** Whether the halves get a language picker (?langPicker=globe, and two languages to offer). */
function langPickerOn() {
  if (config.langPicker === "off") return false;
  if (config.langPicker !== "globe") {
    if (!_warnedPicker) console.warn(`exhibit: unknown langPicker "${config.langPicker}" — using "off"`);
    _warnedPicker = true;
    return false;
  }
  return offeredLanguages().length >= 2;
}

/**
 * THE LANGUAGE PICKER (?langPicker=globe, 0.138.0; i18n design §4, P2). A globe
 * at the toolbar's far end opens a short list of the offered languages, each
 * by its own name and tagged with its own `lang`, so a visitor finds theirs
 * whatever the half is speaking now. A choice says THIS half again in that
 * language (relanguage); the other reader's half is untouched. A tap anywhere
 * else closes the list, and so does the attract sweep.
 */
function buildLanguagePicker(vp) {
  const wrap = document.createElement("div");
  wrap.className = "lang-picker";
  const globe = document.createElement("button");
  globe.type = "button";
  globe.className = "lang-globe";
  globe.innerHTML = GLOBE_SVG;
  globe.setAttribute("aria-haspopup", "menu");
  globe.setAttribute("aria-expanded", "false");
  i18nAttr(globe, "aria-label", "language.choose", vp.language);
  const menu = document.createElement("div");
  menu.className = "lang-menu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  const options = new Map();
  for (const code of offeredLanguages()) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "lang-option";
    b.dataset.lang = code;
    b.setAttribute("role", "menuitemradio");
    b.textContent = languageInfo(code)?.endonym || code;
    stampLanguage(b, code);
    b.addEventListener("click", () => {
      close();
      relanguage(vp, code);
    });
    menu.appendChild(b);
    options.set(code, b);
  }
  wrap.append(globe, menu);

  const paint = () => {
    for (const [code, b] of options) {
      const on = code === vp.language;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
    }
  };
  // A tap outside closes the list. Capture, so it is seen before whatever the
  // tap lands on acts; the tap itself still goes through.
  const outside = (e) => {
    if (!wrap.contains(e.target)) close();
  };
  function open() {
    paint();
    menu.hidden = false;
    globe.setAttribute("aria-expanded", "true");
    wrap.classList.add("is-open");
    document.addEventListener("pointerdown", outside, true);
  }
  function close() {
    if (menu.hidden) return;
    menu.hidden = true;
    globe.setAttribute("aria-expanded", "false");
    wrap.classList.remove("is-open");
    document.removeEventListener("pointerdown", outside, true);
  }
  globe.addEventListener("click", () => (menu.hidden ? open() : close()));
  paint();
  vp.langPicker = { el: wrap, paint, close };
  return wrap;
}

/**
 * Name the form and theme playing now above the strips; empty between them.
 * A change is marked by a quick fade (the user, 2026-11-17): the part that
 * CHANGED fades out, is replaced, and fades in — the form stays put while the
 * themes inside it move on. CSS transitions on a class, timed by setTimeout
 * rather than an animation's `finished` promise, which a hidden browser pane
 * never settles.
 */
const NOW_FADE_MS = 160;
function paintNowSection(vp, { form, theme }) {
  const el = vp.nowSectionEl;
  if (!el) return;
  const next = { "now-form": form, "now-theme": theme };
  const shown = (cls) => el.querySelector(`.${cls}`)?.textContent ?? null;
  const changed = Object.keys(next).filter((cls) => (next[cls] || null) !== shown(cls));
  if (!changed.length) return;
  const paint = (fadeIn) => {
    el.replaceChildren();
    for (const [cls, text] of Object.entries(next)) {
      if (!text) continue;
      const span = document.createElement("span");
      span.className = fadeIn && changed.includes(cls) ? `${cls} is-faded` : cls;
      span.textContent = text;
      el.appendChild(span);
    }
    if (!fadeIn) return;
    void el.offsetWidth; // commit the faded state, so removing it transitions
    for (const span of el.querySelectorAll(".is-faded")) span.classList.remove("is-faded");
  };
  clearTimeout(vp.nowSectionTimer);
  const leaving = changed.map((cls) => el.querySelector(`.${cls}`)).filter(Boolean);
  if (!leaving.length) return paint(true);
  for (const span of leaving) span.classList.add("is-faded");
  vp.nowSectionTimer = setTimeout(() => paint(true), NOW_FADE_MS);
}

function buildViewSwitch(vp) {
  const bar = document.createElement("div");
  bar.className = "view-switch";
  bar.dataset.viewport = String(vp.index);
  for (const name of VIEWS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "view-btn";
    b.dataset.view = name;
    i18nText(b, "view." + name, vp.language);
    b.addEventListener("click", () => setView(vp, name));
    bar.appendChild(b);
  }
  vp.viewSwitchEl = bar;
  paintViewSwitch(vp);
  return bar;
}

/**
 * Where an explorer opens: the fact the visitor tapped when there is one
 * (`opening.year` / `opening.conductor`, from the band), else what the audible
 * recording says — the band's own reading of "current" (§11(f)). Null leaves
 * the view its own resting choice.
 */
function openingFor(name, opening) {
  const file = data.transport?.activeFile;
  if (name === "years") return opening.year ?? concertsResolved?.yearOf(file) ?? null;
  if (name === "conductors") return opening.conductor ?? concertConductorOf(file);
  return null;
}

/** Build an explorer for `vp`, with the close control that is its way back. */
function buildView(name, m, vp, concerts, dyk, opening) {
  const exhibit = data.exhibit;
  const common = {
    viewport: vp.index,
    language: vp.language,
    concerts,
    // The museum's "did you know?" text, and the two things it needs to tell a
    // story in the right voice: this reader's audience (the store, so the
    // explorer re-renders when they change register without leaving it), and
    // whether the placeholder figures are drawn.
    dyk,
    audienceStore: data.audience,
    dykImages: config.dykImages !== "off",
    dykFont: config.dykFont,
    dykSkin: config.dykSkin,
    dykWidth: config.dykWidth,
    dykTilt: config.dykTilt,
    piece: exhibit.piece,
    portraitUrl: (path) => portraitUrl({ portrait: path }),
    // The way from a concert into its music: the BARE aligned switch a strip
    // tap makes (turns.request with no time — a standing marker catches it,
    // per the marker ruling), then back to the listening view so the reader
    // sees the recording they asked for.
    onListen: (file) => {
      if (vp.bareSwitch) vp.bareSwitch(file);
      else data.turns?.request(vp.roomId, file, undefined);
      // In the zone the strips are already in view beside the card, so the
      // card stays: there is no overlay to leave.
      if (!ZONE) setView(vp, "listen");
    },
    // THE EXPLORERS INTERLINK (user, 2026-09-18) — plan §11(f)'s "the facets
    // are marks, not buttons" is REVERSED, deliberately and by name: "I cannot
    // imagine that inter-explorer-navigation will not be wanted". A year on a
    // conductor's card opens by-year on that concert; the conductor on a year's
    // card opens by-conductor on them. Same viewport, replacing the overlay.
    //
    // Both explorers' modules are imported together the moment any entry is
    // configured (viewModules), so the far side of a link can never be missing
    // while the near side is on screen.
    onExplore: (view, at) => setView(vp, view, at),
    // The zone builds the chooser and the card apart (explorer-shell.js), and a
    // reader's tap in the chooser is what opens the card beside the strips.
    layout: ZONE ? "split" : "overlay",
    onPick: ZONE ? () => showCard(vp, name) : null,
    // ?timelineRuns (config.js): a multi-year run as one band, or its
    // medallion repeated in every year's column.
    timelineRuns: config.timelineRuns,
  };
  const at = openingFor(name, opening);
  const handle =
    name === "years"
      ? m.createYearsView({ ...common, initialYear: at })
      : m.createConductorsView({ ...common, initialConductor: at });
  // The zone needs no way back: it never covers anything, and the card's way
  // out is the side slot's own ×.
  if (ZONE) return handle;
  // The way back, inside the overlay (plan §11(f)): the band is the way in and
  // the toolbar switch only the fallback, so the overlay itself must be
  // leavable.
  //
  // IT SAYS "BACK" RATHER THAN "×" (user, 2026-09-19). An × says "dismiss this
  // thing" and leaves open what is underneath; this control returns to the
  // listening view, which is a destination, so it names the move. The explorers
  // are the surfaces ALLOWED to carry words — they live on one reader's half and
  // may speak that reader's language, unlike the shared band (§6.3).
  //
  // The user weighed the obvious objection and accepted it: "Back" can be read
  // as "the screen before", which since the explorers interlink might be the
  // other explorer rather than the music. Their reasoning is that a visitor who
  // wants the previous explorer has the reciprocal link right there on the card
  // — 1987 back to Karajan — and would reach for that in preference.
  const back = document.createElement("button");
  back.type = "button";
  back.className = "view-back";
  i18nText(back, "view.back", vp.language);
  // The longer sentence for a screen reader, which cannot see what it returns
  // to. It CONTAINS the visible word, so the two do not disagree.
  i18nAttr(back, "aria-label", "view.close", vp.language);
  back.addEventListener("click", () => setView(vp, "listen"));
  handle.el.appendChild(back);
  // The exploring "?" beside Back (roadmap 27); reserveBack keeps the toolbar's
  // controls clear of both.
  if (tourButtons()) handle.el.appendChild(helpButton(vp, "exploring", "view-help"));
  return handle;
}

/**
 * Switch one viewport's view, optionally onto a fact (`opening.year` /
 * `opening.conductor` — a band tap). Async only because the explorers' modules
 * and data load lazily; the switch paints at once, the overlay lands when
 * ready. Asking for the view already up is not a no-op when a fact comes with
 * it: the explorer moves to that fact, which is what a second band tap means.
 */
async function setView(vp, name, opening = {}) {
  if (!VIEWS.includes(name)) {
    console.warn(`exhibit: unknown view "${name}" — ignored`);
    return;
  }
  if (name !== "listen" && !viewModules) {
    console.warn(`exhibit: view "${name}" asked for with no entry configured — ignored`);
    return;
  }
  if (ZONE) return setZoneView(vp, name, opening);
  if (vp.view === name) {
    if (name !== "listen" && vp.views[name]) {
      const at = openingFor(name, opening);
      if (at != null) vp.views[name].select(at);
    }
    return;
  }
  // THE UNION PSEUDO-AUDIENCE DOES NOT SURVIVE THE DOOR (user, 2026-09-18).
  // "All" unions the annotation LISTS, which is a listening-view idea; a "did
  // you know?" story has no union — the three registers are three tellings of
  // one fact, and dyk.js has been quietly reading All as adults since 0.66.0.
  // So the control is made to agree with the content: entering an explorer
  // moves this reader to adults, and the position is hidden while they are in
  // there (exhibit.css). It does NOT revert on the way out (user): silently
  // restoring a control the reader can see would be the worse surprise.
  if (name !== "listen" && data.audience?.get(vp.index) === "all") {
    data.audience.set(vp.index, "adults");
  }
  const leaving = vp.view;
  vp.view = name;
  vp.el.dataset.view = name;
  if (name !== "listen") vp.tour?.signal("view", name);
  paintViewSwitch(vp);
  // This reader's band copy stands its cue down on the fact that opened the
  // view (mirrored only; the band decides). Also pushed when the band is built.
  bandHandle?.setCurrentView(vp.index, name);
  vp.views[leaving]?.el.remove();
  if (name === "listen") return;
  let handle = vp.views[name];
  if (!handle) {
    const [m, concerts, dyk] = await Promise.all([viewModules[name], concertsData, dykData]);
    if (vp.view !== name) return; // switched away while loading
    handle = vp.views[name] = buildView(name, m, vp, concerts, dyk, opening);
  } else {
    // Re-entering: onto the tapped fact, else the audible recording's.
    const at = openingFor(name, opening);
    if (at != null) handle.select(at);
  }
  // Append FIRST: positionView now also measures the overlay's own heading
  // against the toolbar (fitViewStrip), which it cannot do before the overlay is
  // in the document — and the strip it sets changes the height `refit` fits to,
  // so refit goes last.
  vp.el.appendChild(handle.el);
  positionView(vp);
  handle.refit?.();
}

// ---------------------------------------------------------------------------
// THE EXPLORER ZONE (?explorers=zone; roadmap 29, ruled 2026-11-19). Each half
// gets a full-width zone on top — tabs, and under them the chooser the tab
// names (the year grid, the conductor roster) — and the CARD of whatever a
// reader picks opens in the side slot, beside the waveforms, which stay in
// view. `data-view` keeps meaning "an overlay covers the half", so here it
// stays "listen"; the tab is `data-explorer-tab`, and setView stays the one
// entry (the tabs, band taps, interlinks, the attract sweep, the test hook).
//
// THE SLOT HAS TWO OCCUPANTS, and the rulings decide between them:
//   * The annotation machine keeps its own wish, vp.panelOpen, untouched:
//     showText, fadeOutDetail, the chip, the ×, pin expiry, the audience
//     switch, and the sweep all still call setPanelOpen.
//   * vp.card is a HOLD on top of it. The body stays mounted under the card
//     (hidden by CSS), so an AUTOMATIC entry only updates text nobody can see
//     — it never replaces a card a reader tapped — and a fade only drops the
//     annotations' wish, never the card.
//   * The LAST TAP wins: a pick, a band tap, or an interlink shows the card; a
//     chip tap closes it (chip tap, in boot). Closing a card — the slot's ×,
//     or the sweep — shows whatever the annotation machine holds NOW, or
//     closes the slot when it holds nothing (syncSlot).
// ---------------------------------------------------------------------------
const ZONE_TABS = ["years", "conductors"];

/**
 * The zone's frame: a tab row and a body for the choosers. The row ends in a
 * close control (user, 2026-11-25): the explorer folds away to its tab row and
 * the listening zone takes the half back; a tab reopens it.
 */
function buildZoneShell(index, language, onTab, onClose) {
  const el = document.createElement("div");
  el.className = "vp-zone";
  const tabs = document.createElement("div");
  tabs.className = "vp-zone-tabs";
  tabs.setAttribute("role", "tablist");
  i18nAttr(tabs, "aria-label", "zone.tabs", language);
  // The row's keyword (user, 2026-11-25): "Explore:" names what the tabs open,
  // which matters most when the zone is folded away and they are the only sign
  // of it. Decoration for a screen reader, which has the row's label.
  const lead = document.createElement("span");
  lead.className = "zone-lead";
  lead.setAttribute("aria-hidden", "true");
  i18nText(lead, "zone.lead", language);
  tabs.appendChild(lead);
  for (const name of ZONE_TABS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "zone-tab";
    b.dataset.view = name;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", "false");
    i18nText(b, "zone." + name, language);
    b.addEventListener("click", () => onTab(name));
    tabs.appendChild(b);
  }
  // The slot's × idiom: a 44 px ring, no words, a sentence for screen readers.
  const close = document.createElement("button");
  close.type = "button";
  close.className = "zone-close";
  close.textContent = "×";
  i18nAttr(close, "aria-label", "zone.close", language);
  close.addEventListener("click", onClose);
  tabs.appendChild(close);
  const body = document.createElement("div");
  body.className = "vp-zone-body";
  el.append(tabs, body);
  return { el, tabs, body };
}

/**
 * Fold the explorer away (the zone's ×): the card goes with it — the reader
 * asked for the listening view, full size — and the zone shrinks to its tab
 * row, which stays as the way back. Only heights change, never the strips'
 * width, so WaveSurfer keeps its canvases; the glass is re-placed because the
 * strips move down the half.
 */
function closeZone(vp) {
  closeCard(vp);
  setZoneOpen(vp, false);
}

function setZoneOpen(vp, open) {
  if (vp.zoneOpen === open) return;
  vp.zoneOpen = open;
  if (open) delete vp.el.dataset.zone;
  else vp.el.dataset.zone = "closed";
  paintZoneTabs(vp);
  vp.marker?.reposition();
}

function paintZoneTabs(vp) {
  for (const b of vp.zoneTabsEl?.querySelectorAll(".zone-tab") ?? []) {
    // Folded away, no tab is "on": both are simply ways back in.
    const on = vp.zoneOpen && b.dataset.view === vp.explorerTab;
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  }
}

/**
 * setView under the zone. "listen" closes the card (the sweep's and the old
 * Back's meaning); an explorer switches the tab, moves the chooser onto the
 * fact, and opens its card — unless `opening.card === false` (a tab tap),
 * which only switches the tab and leaves the chooser where the reader left it.
 */
async function setZoneView(vp, name, opening = {}) {
  if (name === "listen") {
    closeCard(vp);
    return;
  }
  const withCard = opening.card !== false;
  const token = ++vp.zoneToken;
  // Every way into an explorer (a tab, a band tap, an interlink) unfolds it.
  setZoneOpen(vp, true);
  vp.explorerTab = name;
  vp.el.dataset.explorerTab = name;
  paintZoneTabs(vp);
  // A card opening is the explorer being used; a tab flip (boot's included)
  // is not yet. The tour's explorer fragments are rewritten for the zone later.
  if (withCard) vp.tour?.signal("view", name);
  for (const [n, h] of Object.entries(vp.views)) if (h.chooserEl) h.chooserEl.hidden = n !== name;
  let handle = vp.views[name];
  if (!handle) {
    const [m, concerts, dyk] = await Promise.all([viewModules[name], concertsData, dykData]);
    // Built even when a later switch overtook this one (it is mounted hidden
    // and costs nothing again); only the showing waits on the token below.
    handle = vp.views[name];
    if (!handle) {
      handle = vp.views[name] = buildView(name, m, vp, concerts, dyk, withCard ? opening : {});
      vp.zoneBodyEl.appendChild(handle.chooserEl);
      handle.cardEl.hidden = true;
      vp.sideSlotEl.appendChild(handle.cardEl);
      // The card scrolls, and the year timeline pages, under the finger through
      // the turned stage, where native touch scrolling does not reach (both by
      // finger-drag.js's rules).
      const turn = () => rotationFor(config, vp.index) + (Number(config.stageRotation) || 0);
      attachDragScroll(handle.cardEl, turn);
      handle.timeline?.attach(turn);
    } else if (withCard) {
      // Built meanwhile by an earlier call (boot's tab flip, say), which had no
      // fact to open on: this call's fact still counts.
      const at = openingFor(name, opening);
      if (at != null) handle.select(at);
    }
    handle.chooserEl.hidden = vp.explorerTab !== name;
  } else if (withCard) {
    const at = openingFor(name, opening);
    if (at != null) handle.select(at);
  }
  if (token !== vp.zoneToken) return;
  if (withCard) showCard(vp, name);
  else handle.refit?.();
}

/** Show `name`'s card in the side slot, over the annotation body. */
function showCard(vp, name) {
  const handle = vp.views[name];
  if (!handle?.cardEl) return;
  vp.card = name;
  vp.el.dataset.card = name;
  for (const [n, h] of Object.entries(vp.views)) if (h.cardEl) h.cardEl.hidden = n !== name;
  // A new card starts at its head, not wherever the last one was scrolled to.
  handle.cardEl.scrollTop = 0;
  if (vp.sideCloseEl) i18nAttr(vp.sideCloseEl, "aria-label", "card.close", vp.language);
  syncSlot(vp);
  // The band's cue stands down on the fact whose card is SHOWING (ruled
  // 2026-11-19), not on the tab: the tab is always one of the two.
  bandHandle?.setCurrentView(vp.index, name);
  // The card's fits (the programme, the roster's story) measure, so they run
  // once the slot has its width.
  handle.refit?.();
  tellDykScroll(vp);
}

/**
 * Take the card off the slot. Returns whether there was one. `sync: false`
 * leaves the slot's open state to the caller's own setPanelOpen, so a chip
 * tap that replaces the card does not close and reopen the slot in one go.
 */
function closeCard(vp, { sync = true } = {}) {
  if (!vp.card) return false;
  vp.card = null;
  delete vp.el.dataset.card;
  for (const h of Object.values(vp.views)) if (h.cardEl) h.cardEl.hidden = true;
  if (vp.sideCloseEl) i18nAttr(vp.sideCloseEl, "aria-label", "panel.close", vp.language);
  if (sync) syncSlot(vp);
  bandHandle?.setCurrentView(vp.index, "listen");
  vp.dykScroll?.cardClosed();
  return true;
}

/** ?dykHome=scroll: the story drops in as a scroll of its own (dyk-scroll.js). */
async function mountDykScrolls(dyk) {
  const { createDykScroll } = await import("./dyk-scroll.js");
  for (const vp of viewports) {
    vp.dykScroll = createDykScroll(vp, {
      entryFor: (view, at) => (view === "years" ? dyk.forYear(at) : dyk.forConductor(at)),
      audienceStore: data.audience,
      rotationOf: () => rotationFor(config, vp.index) + (Number(config.stageRotation) || 0),
      delay: config.dykScrollDelay,
      font: config.dykFont,
      images: config.dykImages !== "off",
    });
    tellDykScroll(vp); // a card may have opened meanwhile
  }
}
/** Tell the scroll which card is showing. */
function tellDykScroll(vp) {
  if (!vp.card) return;
  const { year, conductor } = vp.views[vp.card].state();
  vp.dykScroll?.show(vp.card, vp.card === "years" ? year : conductor);
}

/**
 * The attract sweep's tidy for the zone: the first tab, each chooser back on
 * its resting choice (the audible recording's fact, as at first build). The
 * card itself has already gone with setView(vp, "listen").
 */
function resetZone(vp) {
  vp.dykScroll?.clear();
  const c = concertsResolved;
  const resting = (n) =>
    openingFor(n, {}) ??
    (n === "years" ? c?.lastInArchives ?? c?.first : c?.conductors.at(-1)?.name) ??
    null;
  for (const [n, h] of Object.entries(vp.views)) {
    const at = resting(n);
    if (at != null) h.select(at);
  }
  setZoneView(vp, ZONE_TABS[0], { card: false });
}

const root = document.getElementById("screen");
// Theme before anything renders: the CSS tokens flip instantly, and the wave
// colours have to exist before the first strip is created (they are WaveSurfer
// options, not CSS). Takes the whole config — the preset plus any per-category
// pins (themeWaves, themeBand, …).
const themeColors = applyTheme(config);
// Non-null only when ?annotationColors=theme: the diverging series that
// replaces the authored annotation/group colours at render time.
const annotationPalette =
  config.annotationColors === "theme" ? annotationSeries(config) : null;
// The theme's own wash strengths, or undefined for the shipped ones.
const themeWash = washAlphas(config);
const { viewports, bands } = buildScreen(root);
document.title = t("app.title", config.languages[0]);

// The staff-facing study panel, opt-in and lazily imported: visitors' kiosks
// never even fetch the module.
if (config.studyPanel) {
  import("./study-panel.js")
    .then((m) =>
      m.mountStudyPanel(config, {
        // Staff shortcut: start the loop now, whatever the idle clock says.
        attractNow: () => (attractLoop ? (attractLoop.force(), true) : false),
      }),
    )
    .catch((e) => console.warn("exhibit: study panel failed to load", e));
}

// Kiosk touch guards (plan §4.2). The declarative layers — `touch-action:
// pan-x pan-y` in exhibit.css (pinch and double-tap zoom both refused, panning
// kept) and the viewport meta's maximum-scale — cover every engine that honours
// them; iOS Safari's page pinch predates touch-action and can ignore both, and
// its proprietary gesture events are the reliable veto. Belt and braces,
// because the failure mode is a visitor pinching the whole exhibit sideways
// and the next visitor finding it that way.
for (const type of ["gesturestart", "gesturechange", "gestureend"]) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

// A single hook for the Playwright smoke tests, mirroring listen.js's
// `_listenTest` convention so the exhibit is drivable the same way. `ready`
// resolves when the boot sequence has finished, so a spec can await the load
// instead of polling for strips to appear.
let _signalReady;
window._exhibitTest = {
  config,
  data,
  viewports,
  annotationPalette,
  projectPlayhead,
  positionsFor,
  // Views (plan §11): which view each half shows, a programmatic switch (the
  // readingClock.advance precedent — the semantic path without the tap), and
  // the explorer's own state.
  view: (i) => viewports[i]?.view ?? null,
  setView: (i, name, opening) => setView(viewports[i], name, opening),
  dykScroll: (i) => viewports[i]?.dykScroll?.state() ?? null,
  yearsView: (i) => viewports[i]?.views.years?.state() ?? null,
  conductorsView: (i) => viewports[i]?.views.conductors?.state() ?? null,
  // The language picker (0.138.0): a half's language, and the semantic switch
  // a picker tap makes (resolves once the explorers are rebuilt).
  language: (i) => viewports[i]?.language ?? null,
  setLanguage: (i, code) => (viewports[i] ? relanguage(viewports[i], code) : Promise.resolve()),
  // ?explorers=zone: the tab showing, the card in the slot (or null), and the
  // slot's two wishes — the open state is their union (syncSlot).
  zone: (i) => {
    const vp = viewports[i];
    if (!vp) return null;
    return {
      tab: vp.explorerTab,
      open: vp.zoneOpen,
      card: vp.card,
      panelOpen: vp.panelOpen,
      slotOpen: vp.el.dataset.sideOpen === "1",
    };
  },
  // The zone's year timeline (timeline.js): page, offset, settle, selection,
  // runs, and the last release's decision; null outside the zone or unbuilt.
  timeline: (i) => viewports[i]?.views.years?.timeline?.state() ?? null,
  // The tour (roadmap 27): the half's tour object, or null when ?tour is off.
  tour: (i) => viewports[i]?.tour ?? null,
  ready: new Promise((resolve) => {
    _signalReady = resolve;
  }),
};

// ---------------------------------------------------------------------------
// Boot.
// ---------------------------------------------------------------------------
boot().then(
  (ok) => _signalReady(ok),
  (e) => {
    // The catch is here rather than inside boot so that a failure anywhere in the
    // sequence lands in one place and says the same thing on the glass.
    console.error("exhibit: boot failed", e);
    for (const vp of viewports) {
      vp.statusEl.textContent = t("state.dataError", vp.language);
      vp.statusEl.dataset.state = "error";
    }
    _signalReady(false);
  },
);

/** Put `lang` and `dir` on an element for a language code (i18n step M0). */
function stampLanguage(el, code) {
  const { lang, dir } = langAttrs(code);
  el.lang = lang;
  el.dir = dir;
}

// ---------------------------------------------------------------------------
// CHANGING A HALF'S LANGUAGE (the language picker, 0.138.0; i18n step M8).
// Everything in a half used to read its language once, when it was built. This
// says the half again in another language WITHOUT rebuilding it: the strips,
// the clock, the marker, the reader's place in the annotations and in an
// explorer all stay where they are. What carries words is said again:
//   * fixed labels painted with i18nText/i18nAttr — repaintI18n, in one pass;
//   * the annotation list (setLanguage, then a render: the shown text stays);
//   * the strips' captions and the ribbon's names (relabel);
//   * module labels given as strings (the strap, the glass, zoom) — below;
//   * the explorers, REBUILT at the year or conductor they show;
//   * the middle band's copy that faces this reader (mirrored), or the one
//     copy when this is the near half;
//   * a tour in progress ends — its words were laid out in the old language.
// Text shown in passing (status, turn notices) reads vp.language when shown.
// ---------------------------------------------------------------------------

/** The language a half starts in, and that the attract sweep returns it to. */
const configuredLanguage = (i) => config.languages[i] ?? config.languages[0];

/**
 * Say half `vp` in language `code`. Resolves once its explorers are rebuilt
 * (they wait on their lazily loaded modules and data). A no-op for the
 * language it already speaks.
 */
async function relanguage(vp, code) {
  if (!code || code === vp.language) return;
  const token = (vp.langToken = (vp.langToken || 0) + 1);
  vp.language = code;
  vp.el.dataset.language = code;
  stampLanguage(vp.el, code);
  if (vp.tour?.active()) vp.tour.skip();
  repaintI18n(vp.el, code);
  relabelModules(vp, code);
  vp.relabelStrips?.();
  if (vp.annList && data.audience) {
    vp.annList.setLanguage(code);
    renderAnnotations(vp, data.audience);
  }
  if (bandHandle && (bandOrientationFor(config) === "mirrored" || vp.index === 0)) {
    bandHandle.setLanguage(vp.index, code);
  }
  vp.langPicker?.paint();
  vp.dykScroll?.relanguage();
  await rebuildViews(vp, token);
}

/** The labels modules were handed as strings at build time. */
function relabelModules(vp, code) {
  const label = (el, key) => el?.setAttribute("aria-label", t(key, code));
  label(vp.el.querySelector(".strap-nav-up"), "strap.prev");
  label(vp.el.querySelector(".strap-nav-down"), "strap.next");
  label(vp.el.querySelector(".marker-glass"), "marker.glass");
  for (const g of vp.el.querySelectorAll(".marker-ghost")) label(g, "marker.ghost");
  label(vp.el.querySelector('.zoom-btn[data-zoom="zoom-out"]'), "zoom.out");
  label(vp.el.querySelector('.zoom-btn[data-zoom="zoom-in"]'), "zoom.in");
  // The strap's medallions are named by the strip caption, which may carry a
  // language map (the Scholz displayShort).
  if (data.exhibit) {
    for (const b of vp.el.querySelectorAll(".strap-btn[data-file]")) {
      b.setAttribute("aria-label", stripLabel(data.exhibit, b.dataset.file, code));
    }
  }
}

/**
 * Rebuild this half's explorers in its new language, each at the year or
 * conductor it shows, into the places the old ones held (and as visible or
 * hidden as they were). A newer change overtakes an older one (`token`).
 */
async function rebuildViews(vp, token) {
  const names = Object.keys(vp.views || {}).filter((n) => vp.views[n]);
  if (!names.length || !viewModules) return;
  const [concerts, dyk] = await Promise.all([concertsData, dykData]);
  for (const name of names) {
    const m = await viewModules[name];
    if (token !== vp.langToken) return;
    const old = vp.views[name];
    const state = old.state?.() ?? {};
    const at = name === "years" ? { year: state.year ?? undefined } : { conductor: state.conductor ?? undefined };
    const handle = buildView(name, m, vp, concerts, dyk, at);
    if (old.chooserEl) {
      // The zone: chooser and card apart, in the zone body and the side slot.
      handle.chooserEl.hidden = old.chooserEl.hidden;
      handle.cardEl.hidden = old.cardEl.hidden;
      old.chooserEl.replaceWith(handle.chooserEl);
      old.cardEl.replaceWith(handle.cardEl);
      const turn = () => rotationFor(config, vp.index) + (Number(config.stageRotation) || 0);
      attachDragScroll(handle.cardEl, turn);
      handle.timeline?.attach(turn);
    } else if (old.el?.isConnected) {
      old.el.replaceWith(handle.el);
    }
    old.destroy?.();
    vp.views[name] = handle;
    if (handle.el?.isConnected) positionView(vp);
    handle.refit?.();
  }
}

async function boot() {
  const exhibit = await loadExhibitData({ piece: config.piece, debug: config.debug });
  data.exhibit = exhibit;
  // grouping-core reads the payload through the holder, and align-core reads the
  // grids. Both are set before anything can ask a question of either.
  data.alignment = exhibit.payload;
  data.grids = exhibit.grids;
  window._exhibitTest.exhibit = exhibit;

  // The explorers' modules and the concerts sidecar, started now so the first
  // tap is instant — but only when an entry is configured (the toolbar switch
  // or the band's tappable facts): the shipped kiosk never fetches any of it.
  if (viewsEnabled(config)) {
    viewModules = {
      years: import("./years-view.js"),
      conductors: import("./conductors-view.js"),
    };
    concertsData = loadConcerts({ debug: config.debug });
    concertsData.then((c) => {
      concertsResolved = c;
      window._exhibitTest.concerts = c;
      // The band's facts could not lead anywhere until now.
      bandHandle?.refresh();
    });
    // The museum's "did you know?" text rides with the sidecar: same gate, so
    // the shipped listening kiosk still fetches neither.
    dykData = loadDyk({ debug: config.debug });
    dykData.then((d) => {
      dykResolved = d;
      window._exhibitTest.dyk = d;
      if (d && config.dykHome === "scroll") mountDykScrolls(d);
    });
    window.addEventListener("resize", () => {
      for (const vp of viewports) if (vp.view !== "listen") positionView(vp);
    });
  }

  // The landing page names the concert being heard, and the attract loop under it
  // moves between the concerts only (?attractSwitch=often), so it needs to know
  // which recordings they are. It also introduces the pieces the metadata sidecar
  // has not met: their concerts' conductor, year, and portrait come from the
  // archives here, or the band and the strips would show a bare file name.
  let concertFiles = new Map();
  if (config.landing === "page" || config.attractSwitch === "often") {
    concertsData ??= loadConcerts({ debug: config.debug });
    concertFiles = concertRecordings(exhibit.order, await concertsData);
    const known = exhibit.metadata?.recordings ?? {};
    const added = [...concertFiles].filter(([file]) => !known[file]);
    if (added.length) {
      exhibit.metadata = { ...exhibit.metadata, recordings: { ...known, ...Object.fromEntries(added) } };
    }
  }

  const store = new AudienceStore(
    Array.from({ length: config.viewports }, (_, i) =>
      config.audiences[i] ?? config.audiences[0],
    ),
    // ?audienceAll=1 appends the "all" pseudo-mode: the switch renders it like
    // any other position, and renderAnnotations unions the lists. The store's
    // own validation then also accepts ?audiences=all,adults as starting values
    // — but only when the option is offered at all.
    config.audienceAll ? [...AUDIENCES, "all"] : AUDIENCES,
  );
  window._exhibitTest.audience = store;
  // The same holder idiom as the transport and the turn machine above: the
  // explorers are built from a module-level function, and the story they tell
  // is told in the reader's own register (dyk.js).
  data.audience = store;

  const transport = new Transport({
    audio: exhibit.audio,
    durations: exhibit.durations,
    // The transport is handed the projection rather than importing align-core, so
    // it has no opinion about how a moment maps between recordings — it only knows
    // that switching recording should preserve one.
    project: (time, from, to) => projectPlayhead(time, from, [to])[to],
    playerCache: config.playerCache,
    boostDb: config.boost,
    debug: config.debug,
  });
  window._exhibitTest.transport = transport;
  // The module-level holder, so renderAnnotations can ask what is audible.
  data.transport = transport;

  // THE READING CLOCK (ruled 2026-08-25): every fade and expiry window counts
  // only time the music actually runs. The pause button freezes a reader's
  // remaining window and play resumes it where it stopped — so a paused table
  // never quietly expires what somebody may still be reading, and a silent
  // one never starts a countdown at all. One clock for the whole screen,
  // because there is one transport. `advance` is the test hook: specs drive
  // the timer machinery deterministically, the way seeks drive the follow
  // machinery, instead of waiting out real windows against real audio.
  let readingBase = 0;
  let readingMark = null; // performance.now() at last play start; null while silent
  const readingNow = () =>
    readingBase + (readingMark != null ? performance.now() - readingMark : 0);
  transport.subscribe((state) => {
    if (state.playing && readingMark == null) {
      readingMark = performance.now();
    } else if (!state.playing && readingMark != null) {
      readingBase += performance.now() - readingMark;
      readingMark = null;
    }
  });
  window._exhibitTest.readingClock = {
    now: readingNow,
    advance: (ms) => {
      readingBase += ms;
    },
  };

  // The room (room.js): the channel the windows of one PC share and the clock
  // that runs on it — the sync from the audible window, the muted mirror on the
  // others, the touch hand-off — and, under ?room=shared, the link to the room's
  // SharedWorker (room-worker.js), which holds the turn state and the speakers
  // for every window. Inert unless ?room=shared or the attract loop is
  // configured, so the shipped single kiosk opens no channel.
  const room = createRoom({ config, transport, store, viewports, exhibit });
  window._exhibitTest.room = room;

  // Every strip tap goes through the turn-taking machine (turns.js), which
  // decides — by the ?turnPolicy in force — whether it reaches the transport
  // now, announced, or as a request the other side grants. The default policy
  // is a transparent pass-through, so the shipped tap behaviour is unchanged.
  // Viewports are named by their ROOM ids (vp.roomId): with the room's worker
  // the machine is shared by every window of the PC and a take is executed on
  // the window that owns the taking viewport; without it the machine is this
  // window's and room ids equal local indices.
  const turns = new TurnTaking({
    transport,
    room,
    policy: config.turnPolicy,
    grantMs: config.turnGrantMs,
    denyCooldownMs: config.turnDenyCooldownMs,
    switchFadeMs: config.switchFadeMs,
  });
  window._exhibitTest.turns = turns;
  data.turns = turns;
  // The resolved configuration, so a spec can assert against the value in
  // force rather than restating it — the same discipline as reading the shown
  // set from the payload instead of hardcoding eight (the 34.13/38.4 lesson).
  window._exhibitTest.config = config;

  // Room-level audio arbitration (arbiter.js): claim on every silence-to-sound
  // transition, yield when another screen's claim wins. The default "local"
  // arbiter is inert, so this wiring costs nothing until ?arbiter=broadcast
  // opts in. The claim hangs off the transport's own state rather than off the
  // taps, so the band's shared play button claims exactly like a strip tap does.
  // AUDIBLE means playing AND not muted: a window mirroring the room's sound
  // muted (room.js, ruling R7) is not on the speakers and claims nothing.
  // The KIND is the loop's while a pass is driving the transport, a visitor's
  // otherwise — a visitor's claim outranks the loop's (arbiter.js).
  // Under the room machine the worker holds the speakers for every window
  // (arbiter.js RoomArbiter, the broadcast ranking); a room without its worker
  // still upgrades "local" to "broadcast" — a local arbiter there would let two
  // windows sound at once.
  const arbiterKind = room.worker
    ? "room"
    : room.universal && config.arbiter === "local"
      ? "broadcast"
      : config.arbiter;
  if (arbiterKind !== config.arbiter) {
    console.info(`exhibit: room=shared — arbiter "${config.arbiter}" replaced by "${arbiterKind}"`);
  }
  const arbiter = createArbiter(arbiterKind, room);
  window._exhibitTest.arbiter = arbiter;
  arbiter.onRevoked(() => {
    // A window that loses the speakers does not fall silent when the room's
    // clock can carry it: under the room machine, or on an idle screen with its
    // band up (R7), it mutes and mirrors what the room now hears. A live table
    // under room=off, as before, pauses.
    if (room.yieldAudio()) return;
    transport.pause();
  });
  {
    let wasAudible = false;
    transport.subscribe((state) => {
      const audible = state.playing && !state.muted;
      if (audible && !wasAudible) arbiter.claim(attractLoop?.drivesAudio() ? "loop" : "visitor");
      // Stopped on its own (the piece ended, a pause): stop defending the
      // speakers, or a finished visitor would still outrank the next pass.
      else if (!audible && wasAudible) arbiter.release();
      wasAudible = audible;
    });
  }

  // The middle band, once the sidecar is known. Shared per screen: there is one
  // audible recording, so there is one thing for it to say. The piece title's
  // language follows viewport 0 — see the documented tension in middle-band.js.
  const bandOrientation = bandOrientationFor(config);
  const band = createMiddleBand(exhibit, {
    language: config.languages[0],
    // The RESOLVED orientation, the same one buildScreen reserved height for
    // (config.js bandOrientationFor) — a single viewport cannot mirror or flip.
    orientation: bandOrientation,
    // How many readers the band faces: with one, its single cluster IS that
    // reader's, so a fact tap is attributable whatever the orientation.
    viewports: config.viewports,
    // A turn mark needs somebody to take a turn FROM: with one viewport the
    // holder is always the only reader, so the mark would be decoration that
    // never changes. Suppressed there rather than painted permanently.
    turnIndicator: config.viewports > 1 ? config.turnIndicator : "off",
    flipMotion: config.bandFlipMotion,
    // The band's shared play/pause. toggle() needs a fallback for the very
    // first tap of a session, before anything is active — the same resting
    // recording preselect names below.
    onToggle: () => transport.toggle(exhibit.piece.ref || exhibit.order[0]),
    // THE BAND AS THE INTERFACE (?bandTap; plan §11(f)). Resolved by config.js
    // to "off" unless the band is mirrored, because only mirrored copies can
    // say who tapped (turns.js bandTapViewport). A fact is tappable only
    // where the series can follow it: the year when the audible recording IS
    // that year's concert (a 1950 studio session is not one; nor is another
    // orchestra's 2010), the conductor when the series knows them — so a tap
    // never opens a card about something the visitor is not hearing.
    tap: bandTapFor(config),
    tappable: (fact, meta, file) => {
      const c = concertsResolved;
      if (!c) return false;
      if (fact === "year") return c.yearOf(file) != null;
      if (fact === "conductor") return Boolean(meta.conductor) && c.byConductor.has(meta.conductor);
      return false;
    },
    // Opens the TAPPING reader's half on the fact. The clock is untouched: a
    // view is per-viewport state, so this is not a turn (turns.js).
    onFact: (cluster, fact, meta, file) => {
      const ix = bandTapViewport(bandOrientation, cluster, config.viewports);
      const vp = ix == null ? null : viewports[ix];
      if (!vp || !concertsResolved) return;
      if (fact === "year") setView(vp, "years", { year: concertsResolved.yearOf(file) });
      else if (fact === "conductor") setView(vp, "conductors", { conductor: meta.conductor });
    },
  });
  for (const slot of bands) slot.replaceWith(band.el);
  bandHandle = band;
  // Mirrored, each reader's copy speaks their half's language (0.138.0); the
  // band was built in the near half's.
  if (bandOrientation === "mirrored" && viewports[1]) band.setLanguage(1, viewports[1].language);
  // A half may already be in a view (?views=…) before the band exists.
  // Under the zone, what stands the cue down is the card showing, not the view.
  for (const vp of viewports) band.setCurrentView(vp.index, ZONE ? vp.card || "listen" : vp.view);
  // The sidecar may have landed before the band existed: ask its facts again.
  if (concertsResolved !== undefined) band.refresh();
  window._exhibitTest.band = band;
  window._exhibitTest.marker = (i) => viewports[i]?.marker?.state() ?? null;
  // Programmatic placement for the specs (the readingClock.advance precedent):
  // the semantic path without the pointer choreography, so tests of the SNAP
  // and fade rules do not have to re-prove the gestures each time.
  window._exhibitTest.placeMarker = (i, file, time) => {
    if (viewports[i]?.marker) placeMarker(viewports[i], file, time);
  };

  // Where the detail header's "Jump to annotation" lands (ruled 2026-08-25):
  // the ACTIVE recording when the annotation targets it — a jump should not
  // lose the listening thread — else the first targeted strip in stack
  // order; at the earliest region start there (playback order, not authoring
  // order; zero-extent spans skipped, the playAnnotation precedent).
  const jumpTarget = (ann, vp) => {
    if (!ann) return null;
    const targeted = new Set((ann.targets || []).map((t) => t.file));
    const file = targeted.has(transport.activeFile)
      ? transport.activeFile
      : [...vp.strips.keys()].find((f) => targeted.has(f));
    if (!file) return null;
    const start = annotationStartOn(ann, file);
    return start == null ? null : { file, time: start };
  };
  // Where an annotation starts on one recording: its earliest non-empty
  // region there, from the payload's per-recording times — which carry the
  // hand-placed overrides, so this is the annotation's own word, not a grid
  // projection. null when the annotation does not target that recording.
  const annotationStartOn = (ann, file) => {
    const target = ann?.targets?.find((t) => t.file === file);
    if (!target) return null;
    let start = null;
    for (const region of ann.regions || []) {
      const span = target.regionTimes?.[region.id];
      if (span && span.end > span.start && (start == null || span.start < start)) {
        start = span.start;
      }
    }
    return start;
  };
  // Where this viewport's marker stands on `file`. A marker the Mark button
  // put on an annotation lands on that annotation's own start on each
  // recording it targets (user, 2026-10-20: a hand-placed override on one
  // recording must hold when the reader switches to it); anywhere else, and
  // for any other marker, it is the alignment's projection of its index. The
  // two agree wherever region times are derived from the grid.
  const markerTimeOn = (vp, file) => {
    const anchored = vp.markerFromAnnotation ? annotationStartOn(vp.markerAnn, file) : null;
    return anchored ?? getCorrespondingTime(exhibit.grids, file, vp.markerIx);
  };

  // ?marker=glass (week 4, ruled 2026-08-27): the SEMANTIC state — which
  // moment each viewport's marker names, as an alignment index — lives here
  // beside the machines that consume it; marker.js owns only the physical
  // object and reports gestures. Three rulings wired below:
  //   * placement, moving, and adoption are the reader's own JUMP (a placed
  //     glass plays there — "listen here" is the product; the turn policies
  //     arbitrate the audio exactly as for any tap, while the marker itself
  //     is per-viewport and never contended);
  //   * a bare switch with a marker up LANDS ON IT instead of carrying the
  //     moment (listen.js's swapCurrentAudio semantic — the marker's
  //     existence is the mode); explicit times still win;
  //   * every marker-driven jump is flagged so the discontinuity classifier
  //     reads it as a SEEK even when it switches recording (ruled: a
  //     deliberate jump to elsewhere, not a moment-preserving switch).
  let markerSeek = null; // { file, time } of the last marker-driven jump
  const markerJump = (vp, file, time) => {
    markerSeek = { file, time };
    turns.jump(vp.roomId, file, time);
  };
  // THE ROOM'S MARKERS. Every viewport's marker is published to the room's
  // worker (room-worker.js) as it changes, and every viewport's GHOSTS are the
  // other viewports' markers — this screen's other half from local truth
  // (synchronous, as before the room), the other windows' from the worker's
  // latest snapshot — each turned so its hilt points at its source (room.js
  // ghostAngleFor). Without the worker the room is this screen alone.
  const publishMarker = (vp) =>
    room.worker?.send({ type: "marker", viewport: vp.roomId, ix: vp.markerIx, file: vp.markerFile });
  const roomMarkers = () => {
    const out = {};
    const remote = room.state().snapshot?.markers ?? {};
    for (const [id, m] of Object.entries(remote)) if (m && m.ix != null && m.file) out[id] = m;
    for (const vp of viewports) {
      if (vp.markerIx != null) out[vp.roomId] = { ix: vp.markerIx, file: vp.markerFile };
      else delete out[vp.roomId];
    }
    return out;
  };
  const syncGhosts = () => {
    const all = roomMarkers();
    const local = new Set(viewports.map((v) => v.roomId));
    for (const vp of viewports) {
      const list = [];
      for (const [idStr, m] of Object.entries(all)) {
        const source = Number(idStr);
        if (source === vp.roomId) continue;
        list.push({ source, ix: m.ix, file: m.file, angle: ghostAngleFor(config, vp.roomId, source) });
      }
      // This screen's other half first: the one ghost a single screen has.
      list.sort((a, b) => Number(local.has(b.source)) - Number(local.has(a.source)) || a.source - b.source);
      vp.marker?.setGhosts(list);
    }
  };
  // `fromAnnotation` records HOW the marker got here (user, 2026-09-21): a
  // marker the Mark button put at an annotation's start follows the reader's
  // chip taps to the next annotation's start (onChipTap below); a marker the
  // reader placed by hand on the waveform is a moment they chose, and a chip
  // tap leaves it standing. Any hand placement, adoption, or removal ends the
  // following.
  const placeMarker = (vp, file, time, { fromAnnotation = false, ann = null } = {}) => {
    vp.markerIx = getClosestAlignmentIx(exhibit.grids, time, file);
    vp.markerFile = file;
    vp.markerFromAnnotation = fromAnnotation;
    vp.markerAnn = fromAnnotation ? ann : null;
    vp.marker.setMarker(vp.markerIx, file);
    publishMarker(vp);
    syncGhosts();
    markerJump(vp, file, time);
    // The tour's marker step completes on a placement of this reader's own.
    vp.tour?.signal("marked");
  };
  const adoptMarker = (vp, source) => {
    const all = roomMarkers();
    // The ghost names its source. It can vanish mid-gesture (its owner pulled
    // their glass off): then repaint what is true rather than adopting a moment
    // that is gone — never another reader's. A call without a source (nothing
    // in the exhibit makes one) takes whichever other marker stands.
    const key =
      source != null
        ? all[source] ? source : null
        : Object.keys(all).map(Number).find((id) => id !== vp.roomId);
    const other = key != null ? all[key] : null;
    if (!other) return vp.marker.setMarker(vp.markerIx, vp.markerFile);
    vp.markerIx = other.ix;
    vp.markerFile = other.file;
    vp.markerFromAnnotation = false;
    vp.markerAnn = null;
    vp.marker.setMarker(vp.markerIx, vp.markerFile);
    publishMarker(vp);
    syncGhosts();
    const landing = getCorrespondingTime(exhibit.grids, vp.markerFile, vp.markerIx);
    if (Number.isFinite(landing)) markerJump(vp, vp.markerFile, landing);
    vp.tour?.signal("marked"); // adopting another reader's moment places the glass too
  };
  const removeMarker = (vp) => {
    vp.markerIx = null;
    vp.markerFile = null;
    vp.markerFromAnnotation = false;
    vp.markerAnn = null;
    vp.marker.setMarker(null, null);
    publishMarker(vp);
    syncGhosts();
  };
  const markerSnapSwitch = (vp, file) => {
    const landing = markerTimeOn(vp, file);
    // A grid gap degrades to the aligned carry rather than a dead button.
    if (!Number.isFinite(landing)) return turns.request(vp.roomId, file, undefined);
    markerJump(vp, file, landing);
  };

  // The glass RIDES THE AUDIBLE STRIP (second iteration round, 2026-08-27,
  // superseding the first build's "the glass stays where the visitor put
  // it"): on any recording switch — a strap pick, an arrow, an aligned snap,
  // or the other side's action — each standing marker's glass hops to the
  // marker's projection on the newly audible strip, so the lens is always
  // over what is being heard. The marker itself (the index) never moves;
  // only its visual home does, on the position transition. Ghosts follow.
  if (config.marker === "glass") {
    let markerHome = null;
    transport.subscribe((state) => {
      if (!state.file || state.file === markerHome) return;
      markerHome = state.file;
      let moved = false;
      for (const vp of viewports) {
        if (vp.markerIx == null || vp.markerFile === state.file) continue;
        vp.markerFile = state.file;
        vp.marker?.setMarker(vp.markerIx, state.file);
        publishMarker(vp);
        moved = true;
      }
      if (moved) syncGhosts();
    });
    // The other windows' markers arrive with the room's snapshots: repaint the
    // ghosts on every one (a window leaving takes its glasses with it, and
    // that snapshot carries no marker event of its own).
    room.worker?.onMessage(() => syncGhosts());
  }

  // The section ribbon (?ribbon, roadmap 28) is built only when asked for and
  // the piece has sections, so the default leaves the strips' DOM untouched.
  const ribbonOn = config.ribbon !== "off" && exhibit.sections.length > 0;
  const sectionPalette = sectionSeries(config);
  if (ribbonOn) {
    root.style.setProperty("--ribbon-ghost", String(config.ribbonGhost));
    root.style.setProperty("--ribbon-pastel", `${config.ribbonMix}%`);
  }
  const stripsReady = [];
  for (const vp of viewports) {
    const mounted = mountStrips(vp.stripsEl, exhibit, config, {
      // Taps go through the turn machine, which owns the seek-vs-switch rule
      // (a tap's time is only honoured on the already-active strip — see
      // turns.request) and knows WHOSE tap this is, which the transport never
      // needs to. Under ?tapMode=direct the tap is instead taken literally on
      // both axes via the jump path (ruled 2026-08-25: explicit time honoured
      // across a switch, plays if paused, the reader's own seek to the fade
      // machinery) — the aligned switch moves to the strap below.
      onSelect: (file, time) => {
        // The lifted glass turns the next waveform tap into PLACEMENT
        // (marker.js's expect-placement mode) — reusing the strips' own
        // transform-proof tap→time mapping rather than growing a second one.
        if (vp.marker?.lifted) return placeMarker(vp, file, time);
        if (config.tapMode === "direct") {
          // Direct mode with a marker standing (second iteration round,
          // 2026-08-27, DIRECT ONLY by ruling): a waveform tap LIFTS the
          // glass into expect-placement instead of seeking — the strap owns
          // switching here, so while the marker is up the glass mediates
          // seeking, and the second tap places AND plays (R3). Aligned mode
          // below keeps the ruled snap semantics untouched.
          if (vp.markerIx != null) return vp.marker.lift();
          return turns.jump(vp.roomId, file, time);
        }
        // Aligned mode: a cross-strip tap is a bare switch, so a standing
        // marker catches it; a same-strip tap keeps its explicit time (ruled).
        if (vp.markerIx != null && file !== transport.activeFile) {
          return markerSnapSwitch(vp, file);
        }
        return turns.request(vp.roomId, file, time);
      },
      labelFor: (file) => stripLabel(exhibit, file, vp.language),
      colors: themeColors,
      sectionColors: ribbonOn ? sectionPalette : undefined,
      textFor: (value) => resolveText(value, { language: vp.language }),
      onNow: (now) => paintNowSection(vp, now),
    });
    vp.relabelStrips = mounted.relabel;
    // Where the music is, named above the strips (the user, 2026-11-17): the
    // form and theme the audible strip reports, in the slack between the
    // toolbar and the strips. Hung off .strips (positioned already, the box
    // the marker layer measures in) so it moves with them and takes no space.
    if (ribbonOn) {
      vp.nowSectionEl = document.createElement("div");
      vp.nowSectionEl.className = "vp-now-section";
      vp.nowSectionEl.setAttribute("aria-live", "polite");
      vp.stripsEl.append(vp.nowSectionEl);
    }
    // The strips' look (?ribbon), per viewport: each reader chooses their own.
    if (ribbonOn) {
      vp.el.dataset.look = config.ribbon === "first" ? "ribbon" : "wave";
      vp.el.dataset.ribbonTone = config.ribbonTone;
      vp.el.dataset.ribbonHeight = config.ribbonHeight;
      vp.el.dataset.ribbonNames = config.ribbonNames;
    }
    // The strip caption's look (?stripLabel, ?stripLabelSize; roadmap 33).
    vp.el.dataset.stripLabel = config.stripLabel;
    vp.el.dataset.strapUnder = config.strapUnder;
    vp.el.style.setProperty("--zone-height", `${config.zoneHeight}px`);
    if (config.zoneHeight < 386) vp.el.dataset.zoneCompact = "on";
    vp.el.style.setProperty("--strip-label-size", `${config.stripLabelSize}px`);
    vp.strips = mounted.strips;
    stripsReady.push(mounted.ready);

    // The switch strap (?tapMode=direct — alpha-tester feedback, 2026-08-26;
    // its own ?strap switch, 2026-09-22): one button per recording, beside its
    // strip, doing the aligned carry-the-moment switch — the one direct mode
    // removed from the strips, and in aligned mode the same switch a strip tap
    // makes, offered on the faces. A button tap is a request with no time.
    if (hasStrap(config)) {
      // A strap pick or arrow step is exactly the BARE switch the marker
      // ruling names, so a standing marker catches both (markerSnapSwitch);
      // without one they stay the aligned carry they always were.
      const bareSwitch = (file) =>
        vp.markerIx != null
          ? markerSnapSwitch(vp, file)
          : turns.request(vp.roomId, file, undefined);
      vp.strap = createStrap(vp.stripsEl, {
        files: [...mounted.strips.keys()],
        labelFor: (file) => strapLabel(exhibit, file),
        titleFor: (file) => stripLabel(exhibit, file, vp.language),
        // The medallion the initials were standing in for (plan §5.5). Same
        // resolver as the band's, so the two surfaces cannot end up showing a
        // recording two different faces.
        portraitFor: (file) => portraitUrl(metadataFor(exhibit, file)),
        onPick: bareSwitch,
        // The arrows: the same aligned switch, one strip up or down from the
        // audible recording, wrapping at the ends (always set post-boot — the
        // resting preselect names the reference).
        onNav: (delta) => {
          const files = [...mounted.strips.keys()];
          const ix = Math.max(0, files.indexOf(transport.activeFile));
          bareSwitch(files[(ix + delta + files.length) % files.length]);
        },
        navLabels: {
          up: t("strap.prev", vp.language),
          down: t("strap.next", vp.language),
        },
      });
    }

    // The listening marker (?marker=glass — marker.js has the design record;
    // the semantic-state helpers above have the routing).
    if (config.marker === "glass") {
      vp.markerIx = null;
      vp.markerFile = null;
      vp.marker = createMarkerLayer({
        stripsEl: vp.stripsEl,
        strips: mounted.strips,
        // The lens spans one strip top-to-bottom when placed.
        stripHeight: config.stripHeight,
        ixFor: (file, time) => getClosestAlignmentIx(exhibit.grids, time, file),
        // This marker's own index is drawn where it lands (markerTimeOn);
        // ghosts and a mid-drag hover are plain projections.
        timeFor: (file, ix) =>
          ix === vp.markerIx ? markerTimeOn(vp, file) : getCorrespondingTime(exhibit.grids, file, ix),
        // For the drag's client→local mapping: the viewport's own rotation
        // composed with the debug stage rotation (both right angles).
        rotationOf: () =>
          rotationFor(config, vp.index) + (Number(config.stageRotation) || 0),
        // Getters: a ghost first drawn after a language change is named in
        // the half's language then (relabelModules repaints the rest).
        labels: {
          get glass() { return t("marker.glass", vp.language); },
          get ghost() { return t("marker.ghost", vp.language); },
        },
        onPlace: (file, time) => placeMarker(vp, file, time),
        onAdopt: (source) => adoptMarker(vp, source),
        onRemove: () => removeMarker(vp),
      });
    }

    // One toolbar row above the strips: the audience switch and the zoom
    // buttons share it so the controls cost one strip-height of the column, not
    // two. The zoom controller needs the mounted strips, which is why the
    // toolbar is built after them even though it renders above.
    vp.zoom = createViewportZoom({
      viewport: vp.index,
      strips: mounted.strips,
      levels: config.zoomLevels,
      language: vp.language,
      project: (time, from, to) => projectPlayhead(time, from, [to])[to],
      // The playhead is the anchor: zoom keeps the moment the visitor is
      // hearing (or would hear) centred. See zoom.js's header for why not the
      // viewport centre.
      anchor: () => ({ file: transport.activeFile, time: transport.time }),
      // The minimum-width floor on regions is in SECONDS-per-pixel terms, so a
      // zoom change moves it: re-derive this viewport's regions at the new
      // scale rather than leaving kids-region slivers widened for a zoom level
      // that is no longer current. The marker's projections re-derive with
      // them — same scale, same reason.
      onChange: () => {
        renderAnnotations(vp, store);
        vp.marker?.reposition();
      },
    });
    const toolbar = document.createElement("div");
    toolbar.className = "vp-toolbar";
    toolbar.append(buildAudienceSwitch({ viewport: vp.index, store, language: vp.language }));
    // The buttons are optional (config.zoomControls); the controller above is
    // not — scroll sync and the setLevel API work with or without them.
    if (config.zoomControls) toolbar.append(vp.zoom.el);
    if (ribbonOn) toolbar.append(buildLookSwitch(vp));
    // The view switch (plan §11), first on the bar: it changes what the whole
    // half shows, so it reads before the controls that belong to one view.
    // Not under the zone, whose tabs are the switch and never cover the half.
    if (config.viewSwitch && !ZONE) toolbar.prepend(buildViewSwitch(vp));
    vp.el.insertBefore(toolbar, vp.stripsEl);
    // The language picker (?langPicker=globe), at the far end before the "?".
    if (langPickerOn()) toolbar.append(buildLanguagePicker(vp));
    // The tour (roadmap 27), and its listening "?" at the toolbar's far end.
    mountTour(vp, store, transport);
    if (tourButtons()) toolbar.append(helpButton(vp, "listening", "vp-help"));
    // The BARE recording switch, as one per-viewport function so a view built
    // outside this scope (the by-year explorer) makes exactly the switch a
    // strip tap or strap pick makes: a standing marker catches it
    // (markerSnapSwitch, the marker ruling); otherwise the aligned carry
    // through the turn machine, with no time.
    vp.bareSwitch = (file) =>
      vp.markerIx != null ? markerSnapSwitch(vp, file) : turns.request(vp.roomId, file, undefined);

    // The header's Jump and Mark, as functions, so ?chipTap=jump can do from
    // the chip exactly what the merged button does from the header.
    const jumpToAnn = (annId) => {
      const spot = jumpTarget(
        vp.currentAnnotations?.find((a) => a.id === annId),
        vp,
      );
      if (spot) turns.jump(vp.roomId, spot.file, spot.time);
    };
    const markAnn = (annId) => {
      if (!vp.marker) return;
      const ann = vp.currentAnnotations?.find((a) => a.id === annId);
      const spot = jumpTarget(ann, vp);
      if (spot) placeMarker(vp, spot.file, spot.time, { fromAnnotation: true, ann });
    };
    const CHIP_JUMPS = config.chipTap === "jump";
    vp.annList = createAnnotationList({
      viewport: vp.index,
      language: vp.language,
      split: !!vp.sideSlotEl,
      // ?detailTitle (ruled 2026-08-25): auto = title under playhead focus
      // only (the focusDim pattern), on/off force it either way.
      showTitle:
        config.detailTitle === "on" ||
        (config.detailTitle === "auto" && config.focus === "playhead"),
      // ?detailJump (ruled 2026-08-25, ON everywhere): routed through the
      // turn machine like any tap — the jump keeps its time across a
      // recording switch (turns.jump), plays if paused, and lands as this
      // reader's own seek for the fade machinery, whose relevance hold then
      // protects the very text they jumped from.
      // Under ?chipTap=jump the chip IS the jump (user, 2026-12-14): no header
      // Jump button, and no Mark either, since the chip sets the glass too.
      showJump: config.detailJump !== "off" && !CHIP_JUMPS,
      onJumpTap: jumpToAnn,
      // The MARK button lands this reader's marker on the annotation's first
      // region — the same target the jump uses, so the two buttons agree about
      // where the annotation "starts". Only offered when there is a marker to
      // place. It goes through placeMarker, so the audio follows exactly as it
      // does for a drag or a tap-placement: a placed glass plays there, by
      // ruling, and a marker that arrived silently would be the odd one out.
      showMark: config.marker === "glass" && !CHIP_JUMPS,
      // ?annButtons: one button that jumps and marks (merged, the default since
      // 2026-12-10, user), or the two side by side as before (split).
      mergeMark: config.annButtons !== "split",
      // ?reveal=peel: flagged annotations' per-recording answers lie under a
      // peel-off card (annotation-list.js, peel.js).
      reveal: config.reveal === "peel",
      onMarkTap: markAnn,
      // What a chip tap MEANS depends on the layout, so the machine lives
      // here, not in the component. Below the strips (default): a plain focus
      // toggle, as shipped. With the side panel: the chip is a pure PANEL
      // control and the panel's × is the only unfocus — tap to focus + open,
      // tap again to close KEEPING focus (highlights stay, waveforms back to
      // full width), tap once more to reopen. Chosen (user, 2026-08-24)
      // because it decouples "what is focused" from "is the panel showing":
      // focus is expected to become playhead-driven later (as in the main
      // listening interface), and chip-toggles-panel / ×-dismisses are the
      // two primitives that survive that change.
      onChipTap: (annId) => {
        // The LAST TAP WINS (ruled 2026-11-19): a card in the slot gives way
        // to the chip. Unsynced, because both side branches below set the
        // panel themselves, and the slot should not close and reopen between.
        const hadCard = closeCard(vp, { sync: false });
        // A tap takes manual control of the text: whatever fade window was
        // running is over, one way or the other.
        cancelDetailFade(vp);
        // The tour's chips step completes when this tap SHOWS an annotation
        // (a toggle-off shows none) — read after the branches below have run.
        queueMicrotask(() => {
          if (vp.shownId === annId) vp.tour?.signal("shown", annId);
        });
        // Under ?focus=playhead a tap also PINS: the visitor's choice outranks
        // the wash until the machine's unfocus (below: the toggle-off; side:
        // the ×) releases it. In manual mode the flag is set but never read.
        if (CHIP_JUMPS) {
          // ?chipTap=jump (user, 2026-12-14, in the museum): a chip tap SHOWS
          // its annotation, never toggles it off, and jumps + marks like the
          // merged header button; a second tap jumps back to the start again.
          // The side panel's × (below the strips: another chip) is the way out.
          vp.shownId = annId;
          vp.focusPinned = true;
          if (vp.sideSlotEl) setPanelOpen(vp, true);
          renderAnnotations(vp, store);
          jumpToAnn(annId);
          markAnn(annId);
          armPinExpiry(vp);
          return;
        }
        if (!vp.sideSlotEl) {
          const off = vp.shownId === annId;
          vp.shownId = off ? null : annId;
          // The unfocus takes the paint with it, but followLast still names
          // the regions the clock may be inside, so the wash resumes on the
          // NEXT entry rather than instantly re-grabbing this one.
          if (off) clearWash(vp);
          vp.focusPinned = !off;
        } else if (vp.shownId !== annId) {
          vp.shownId = annId;
          vp.focusPinned = true;
          setPanelOpen(vp, true);
        } else {
          // Toggling the panel on the shown chip is still engagement with
          // that annotation: it pins too, else the wash could swap the panel's
          // text mid-read the moment the clock crosses another region.
          vp.focusPinned = true;
          // Under a card the chip's text was hidden, so this tap SHOWS it
          // rather than toggling a panel the reader could not see.
          setPanelOpen(vp, hadCard ? true : !vp.panelOpen);
        }
        renderAnnotations(vp, store);
        // A marker the Mark button placed follows the reading (user,
        // 2026-09-21): showing another annotation moves it to that one's
        // start, through the same landing and the same placement as the
        // button, so the audio follows too. A hand-placed marker stays put,
        // and an unfocus (below-strips toggle-off) moves nothing.
        if (
          vp.marker &&
          vp.markerIx != null &&
          vp.markerFromAnnotation &&
          vp.shownId === annId
        ) {
          const ann = vp.currentAnnotations?.find((a) => a.id === annId);
          const spot = jumpTarget(ann, vp);
          if (spot) placeMarker(vp, spot.file, spot.time, { fromAnnotation: true, ann });
        }
        // Any tap is engagement: a pin (re-)arms its expiry clock, an
        // unfocus cancels it.
        armPinExpiry(vp);
      },
    });
    // The "Keep reading…" ring (config.pinExpiry, config.panelFollow),
    // hidden until a deadline nears; a tap re-arms whichever countdown is
    // running — the pin's expiry clock or the wash's reading window. It
    // lives in the BODY, so the split layout carries it into the side panel
    // along with the text it is warning about.
    if (config.pinExpiry !== "off" || config.detailFade !== "off") {
      const keep = document.createElement("button");
      keep.type = "button";
      keep.className = "pin-expiry";
      const arc = document.createElement("span");
      arc.className = "pin-ring";
      const lab = document.createElement("span");
      i18nText(lab, "panel.keepReading", vp.language);
      keep.append(arc, lab);
      keep.addEventListener("click", () => vp.ringRearm?.());
      vp.annList.bodyEl.appendChild(keep);
      vp.expiryEl = keep;
    }
    // The chips are BELOW CONTENT in either layout; the slot, when a tenant
    // claims it, receives that tenant's panel content plus the × that closes
    // the panel and clears focus — the machine's one unfocus.
    vp.el.appendChild(vp.annList.el);
    // The reading "?" (roadmap 27), at the panel's corner in either layout.
    if (tourButtons()) vp.annList.el.appendChild(helpButton(vp, "reading", "ann-help"));
    if (vp.sideSlotEl) {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "side-close";
      close.textContent = "×";
      i18nAttr(close, "aria-label", "panel.close", vp.language);
      vp.sideCloseEl = close;
      close.addEventListener("click", () => {
        // Over a card, the × closes the CARD: the slot then shows whatever the
        // annotation machine holds now, or closes (ruled 2026-11-19).
        if (closeCard(vp)) return;
        cancelDetailFade(vp);
        vp.shownId = null;
        clearWash(vp);
        // The machine's one unfocus also releases the playhead pin — but the
        // wash resumes on the NEXT region entry, not this frame: followLast
        // still names the regions the playhead may be inside, so an × mid-region
        // stays an unfocus rather than being instantly overwritten.
        vp.focusPinned = false;
        setPanelOpen(vp, false);
        renderAnnotations(vp, store);
        armPinExpiry(vp);
      });
      vp.sideSlotEl.append(close, SIDE_TENANTS[config.sideSlot](vp));
    }
    vp.statusEl.textContent = "";
    // ?views=years,listen — this half starts in the explorer. Not awaited: the
    // overlay lands when its module and sidecar arrive; the strips beneath
    // finish booting regardless.
    const startView = config.views[vp.index] ?? config.views[0];
    const exploring = Boolean(startView) && startView !== "listen";
    // The zone is always there: it starts on the first tab, or on the
    // ?views= explorer with that explorer's card open.
    if (ZONE) setView(vp, exploring ? startView : ZONE_TABS[0], { card: exploring });
    else if (exploring) setView(vp, startView);
  }

  // Every renderer has to know its own duration before a single region is added:
  // the regions plugin clamps to whatever duration it can see, and WaveSurfer's
  // peaks ingestion is not synchronous with `create()`. Skipping this wait does not
  // fail — it draws all nine annotations as two-pixel markers at the left edge of
  // every strip, with no error anywhere. See strips.js's `ready`.
  await Promise.all(stripsReady);
  for (const vp of viewports) renderAnnotations(vp, store);

  // The widened-region floor (regions.js) is derived from the strips' LIVE
  // width, and nothing guarantees that first render ran against a settled
  // layout: a window mid-resize during boot has been observed laying the strips
  // out a few pixels wide, inflating every region — regions.js caps the damage,
  // but an idle kiosk would keep the capped-yet-wrong regions forever, because
  // only a re-render repairs specs. WaveSurfer already owns the recovery
  // signal: its renderer re-renders on real container-width changes (100 ms
  // debounced, width-guarded) and re-emits "resize" AFTER the wrapper has its
  // new geometry, so re-deriving here always reads sane widths — a boot gate on
  // "plausible" strip width would be redundant, and could strand a kiosk that
  // never reaches one. rAF-coalesced per viewport: a column's eight strips
  // resize together and one re-derivation covers them all.
  for (const vp of viewports) {
    let rederiveQueued = false;
    const rederive = () => {
      if (rederiveQueued) return;
      rederiveQueued = true;
      requestAnimationFrame(() => {
        rederiveQueued = false;
        renderAnnotations(vp, store);
      });
    };
    for (const strip of vp.strips.values()) strip.ws.on("resize", rederive);
  }

  // The turn machine drives two per-viewport surfaces: the selection marks
  // ("what did MY side choose") and the turn element (prompt, waiting note,
  // transient notices). Both are per viewport because that is the whole point
  // — the two halves see different things at the same moment.
  turns.subscribe((state, event) => {
    for (const vp of viewports) {
      const chosen = state.selected[vp.roomId];
      for (const [file, strip] of vp.strips) strip.setSelected(file === chosen);
      paintTurn(vp, state, event, turns);
      // The tour's switch step completes on THIS reader's switch. The fact is
      // the state's `lastTake` — every take moves it, under every policy and
      // whether it executed at once or on a grant — where the `taken` EVENT is
      // attribution-only and names the side that LOST the clock. The words
      // change while a request waits or after a refusal.
      const take = state.lastTake;
      const takeAt = take ? `${take.viewport}:${take.at}` : null;
      if (takeAt !== vp.tourLastTake) {
        vp.tourLastTake = takeAt;
        if (take && take.viewport === vp.roomId) vp.tour?.signal("switched");
      }
      if (vp.tour && event) {
        if (event.type === "requested" && event.from === vp.roomId) vp.tour.signal("requested");
        else if ((event.type === "denied" || event.type === "cooldown") && event.to === vp.roomId) vp.tour.signal("denied");
      }
    }
    // …and the shared band, which is the surface both sides read: it carries
    // the turn mark in every orientation, and under ?bandOrientation=flip it
    // also turns to face the holder. The rotation comes from the viewport's
    // own configured angle, never a hardcoded 180 — the table's geometry is
    // configuration (§7.8), and a two-sided assumption here would be the one
    // place the exhibit stopped being one build.
    // A holder on the OTHER table has no edge of this band: no mark (agreed
    // 2026-09-11; an "elsewhere" mark is a possible later A/B).
    const holderHere = viewports.find((v) => v.roomId === state.holder) ?? null;
    band.setTurn(
      holderHere ? holderHere.index : null,
      holderHere ? rotationFor(config, holderHere.index) : 0,
      config.turnPolicy,
    );
  });

  // ?focus=playhead: the follow machinery. One subscriber watches the shared
  // clock and turns region ENTRIES on the audible recording into focus — per
  // viewport, in each viewport's own audience list. Event-driven by design:
  // `followViewport` acts only when the SET of annotations under the playhead
  // changes, so it can never fight a visitor mid-interaction by rewriting
  // focus per frame. Entries advance both surfaces (the wash and, via the
  // latest-start primary, the detail); an exit clears only the wash, and only
  // under focusWash=clear — the detail lingers either way, because blanking
  // the commentary at the moment the visitor started reading it is the worse
  // wash. Exits within config.focusHoldMs of their entry are HELD to that
  // bound, so a sub-frame region paints perceivably instead of blinking.
  // Containment runs on the AUTHORED spans, not the widened display spans —
  // the widening is a visibility affordance, not a musical claim.

  // Repaint when the earliest hold runs out — the one paint change that has
  // no transport event to carry it.
  const scheduleHoldSweep = (vp) => {
    clearTimeout(vp.washTimer);
    vp.washTimer = 0;
    if (!vp.washHold.size) return;
    const next = Math.min(...vp.washHold.values());
    vp.washTimer = setTimeout(() => {
      const now = performance.now();
      let dropped = false;
      for (const [id, deadline] of vp.washHold) {
        if (deadline <= now + 20) {
          vp.washHold.delete(id);
          dropped = true;
        }
      }
      if (dropped) renderAnnotations(vp, store);
      scheduleHoldSweep(vp);
    }, Math.max(30, next - performance.now()));
  };

  const followViewport = (vp, file, time, prevTime, jump = null) => {
    const now = performance.now();
    const { ids, primary } = annotationsUnder(vp.currentAnnotations, file, time, prevTime);
    const discontinuity = prevTime == null;
    const sticky = config.focusWash === "sticky";
    let dirty = false;
    // Jumps land, they do not carry: a seek or a recording switch drops any
    // paint still held past its exit.
    if (discontinuity && vp.washHold.size) {
      vp.washHold.clear();
      dirty = true;
    }
    // What a visitor's jump does to the shown TEXT (ruled 2026-08-25). The
    // text's owner keeps their agency: their own time-jump lands — it switches
    // to what it finds, or starts the "Keep reading…" countdown on unannotated
    // ground. The OTHER side's jump must never snatch text mid-read: it only
    // ever starts the countdown, and the catch-up at its end switches to
    // whatever is relevant then. A recording switch is exempt for the jumping
    // side (comparing interpretations mid-read is the exhibit's point), and
    // relevance is exempt for everyone — tickFade voids a countdown the moment
    // the playhead is back inside the shown annotation's spans. Only
    // fade-tracked text takes part: pins answer to pinExpiry alone, and
    // detailFade=off text stays immortal.
    const mine = !jump || jump.initiator == null || jump.initiator === vp.roomId;
    const tracked = vp.shownId && vp.shownAt != null && !vp.focusPinned;
    const stealGuard = jump && !mine && tracked;
    if (jump && tracked && !ids.includes(vp.shownId)) {
      if (jump.kind === "seek") armFadeCap(vp);
      else if (!mine && primary && primary !== vp.shownId) armFadeCap(vp);
    }
    const key = ids.join("|");
    if (key !== vp.followLast) {
      vp.followLast = key;
      // The pin holds paint and detail alike; the edge tracking above still
      // runs, so a release resumes the wash on the NEXT change, not this
      // frame. The wash set is left frozen here — it is unpainted while
      // pinned, and every release path empties it explicitly.
      if (!vp.focusPinned) {
        if (sticky) {
          // Week 3's comparator: the single latest-start winner, kept on exit.
          if (primary && primary !== vp.washId) {
            vp.washIds = [primary];
            vp.washId = primary;
            if (!stealGuard) advanceShown(vp, primary);
            dirty = true;
          }
        } else if (ids.length || vp.washIds.length) {
          // Entries stamp their time and cancel any hold on the same id;
          // exits within the bound are held to it.
          for (const id of ids) {
            if (!vp.washEntries.has(id)) vp.washEntries.set(id, now);
            vp.washHold.delete(id);
          }
          for (const id of vp.washIds) {
            if (ids.includes(id)) continue;
            const entered = vp.washEntries.get(id) ?? 0;
            if (!discontinuity && config.focusHoldMs > 0 && now - entered < config.focusHoldMs) {
              vp.washHold.set(id, entered + config.focusHoldMs);
            }
            vp.washEntries.delete(id);
          }
          vp.washIds = ids;
          vp.washId = primary;
          if (primary && !stealGuard) advanceShown(vp, primary);
          dirty = true;
        }
      }
    }
    if (dirty) renderAnnotations(vp, store);
    scheduleHoldSweep(vp);
  };

  // Pin auto-expiry (config.pinExpiry): a pin is a reader's hold, and an
  // abandoned one must not hold the table for the next visitor. Near the
  // deadline the "Keep reading…" ring counts down over the warning window; a
  // tap re-arms the full time. Expiry unfocuses AND re-derives the wash at
  // once — unlike the ×, a timeout is not a dismissal, so the table comes
  // back to life immediately with whatever is playing.
  const cancelPinExpiry = (vp) => {
    clearInterval(vp.pinTicker);
    vp.pinTicker = 0;
    vp.pinDeadline = null;
    vp.expiryEl?.classList.remove("is-live");
  };
  const expirePin = (vp) => {
    cancelPinExpiry(vp);
    vp.shownId = null;
    clearWash(vp);
    vp.focusPinned = false;
    setPanelOpen(vp, false);
    renderAnnotations(vp, store);
    if (config.focus === "playhead" && transport.activeFile) {
      vp.followLast = undefined;
      followViewport(vp, transport.activeFile, transport.time, null);
    }
  };
  const armPinExpiry = (vp) => {
    cancelPinExpiry(vp);
    if (config.pinExpiry === "off" || !vp.focusPinned || !vp.shownId) return;
    const ann = vp.currentAnnotations?.find((a) => a.id === vp.shownId);
    let ms =
      config.pinExpiry === "auto"
        ? readingTimeMs(ann, store.get(vp.index), vp.language)
        : Number(config.pinExpiry);
    if (!Number.isFinite(ms) || ms <= 0) return;
    // ?ringAfterMs: no ring before the reader has had that long; the expiry
    // moves out so the ring that follows still runs at least 4 s.
    const ringAfter = Number(config.ringAfterMs) || 0;
    if (ringAfter > 0) ms = Math.max(ms, ringAfter + 4000);
    const armedAt = readingNow();
    vp.pinTotalMs = ms;
    // Reading-clock time (ruled 2026-08-25): a pin's clock freezes with the
    // pause button too — it is the same reader's clock as the fade window.
    vp.pinDeadline = armedAt + ms;
    vp.ringRearm = () => armPinExpiry(vp);
    const warnAt = Math.min(12000, ms / 2);
    const tick = () => {
      const now = readingNow();
      const left = vp.pinDeadline - now;
      if (left <= 0) {
        expirePin(vp);
        return;
      }
      if (!vp.expiryEl) return;
      vp.expiryEl.classList.toggle("is-live", left <= warnAt && now - armedAt >= ringAfter);
      vp.expiryEl.style.setProperty("--pin-frac", String(Math.max(0, Math.min(1, left / warnAt))));
    };
    vp.pinTicker = setInterval(tick, 200);
    tick();
  };

  // ?detailFade (ruled 2026-08-25, edge rules same day): playback-triggered
  // text is MORTAL, but only on the READING CLOCK — its window drains while
  // the music runs and freezes with the pause button. Each text the wash puts
  // on show lives for its reading window, with three amendments to the plain
  // countdown:
  //   RELEVANCE — while the playhead sits inside one of the shown
  //     annotation's spans the text cannot expire: the deadline defers to the
  //     projected region exit, so the ring drains toward the exit and the
  //     fade lands with the end of the region, never inside it. Extends only
  //     — a 12 ms region never shortens a window.
  //   THE SQUEEZE — the ring is pulled earlier when the next annotation's
  //     region arrives sooner (only while playing; paused, nothing
  //     approaches), never below the focusHoldMs floor. Switchover is exempt
  //     from the relevance hold: at overlaps the next entry still takes over,
  //     ring first — the escape hatch, not a fade.
  //   THE JUMP COUNTDOWN (fadeCapAt) — a time-jump that leaves the shown
  //     annotation's spans pulls the deadline to one warning window out
  //     (sooner natural ends kept; spent windows still get the full
  //     warning), armed by followViewport per the ownership rule documented
  //     there. Relevance voids it.
  // A ring tap BUMPS the text to its full window, deferring any switch. At
  // the end the text catches up to whatever is relevant then (never
  // re-showing itself — its budget is spent), or fades out entirely.
  // Layout-agnostic: under sideSlot=annotations the same machine opens the
  // panel on entry and closes it on fade-out. Pins are exempt throughout; a
  // chip tap hands the ring to pinExpiry.
  const stopFadeTicker = (vp) => {
    clearInterval(vp.fadeTicker);
    vp.fadeTicker = 0;
  };
  const cancelDetailFade = (vp) => {
    stopFadeTicker(vp);
    clearTimeout(vp.fadeTimer);
    vp.fadeTimer = 0;
    vp.annList.bodyEl.classList.remove("is-fading");
    // null, not 0: the reading clock legitimately reads 0 on a silent table,
    // so a zero stamp must stay distinguishable from "no fade-tracked text".
    vp.shownAt = null;
    vp.shownBumped = false;
    vp.fadePending = false;
    vp.fadeCapAt = 0;
  };
  const showText = (vp, id) => {
    clearTimeout(vp.fadeTimer);
    vp.fadeTimer = 0;
    vp.annList.bodyEl.classList.remove("is-fading");
    vp.shownId = id;
    vp.shownAt = readingNow();
    vp.shownMs =
      config.detailFade === "auto"
        ? readingTimeMs(
            vp.currentAnnotations?.find((a) => a.id === id),
            store.get(vp.index),
            vp.language,
          )
        : Number(config.detailFade);
    vp.shownBumped = false;
    vp.fadePending = false;
    vp.fadeCapAt = 0;
    vp.ringRearm = () => bumpShown(vp);
    if (vp.sideSlotEl) setPanelOpen(vp, true);
    if (!vp.fadeTicker) vp.fadeTicker = setInterval(() => tickFade(vp), 200);
    renderAnnotations(vp, store);
  };
  const bumpShown = (vp) => {
    if (!vp.shownId || vp.focusPinned) return;
    vp.shownBumped = true;
    vp.fadeBumpUntil = readingNow() + (vp.shownMs || 15000);
    vp.fadePending = false;
    vp.fadeCapAt = 0;
    vp.expiryEl?.classList.remove("is-live");
  };
  // The jump countdown (see the block comment above): a qualifying jump
  // pulls the deadline to one warning window out — or to the text's own
  // sooner end, when less than that remains — and a window already spent
  // during a relevance hold still gets the full warning, because the
  // countdown is an escape hatch, never an instant vanish. The earliest
  // jump wins; a later jump never moves the deadline back out.
  const armFadeCap = (vp) => {
    const now = readingNow();
    const warnAt = Math.min(12000, vp.shownMs / 2);
    const baseEnd = vp.shownBumped ? vp.fadeBumpUntil : vp.shownAt + vp.shownMs;
    const remaining = baseEnd - now;
    const at = now + (remaining > 0 ? Math.min(remaining, warnAt) : warnAt);
    if (!vp.fadeCapAt || at < vp.fadeCapAt) vp.fadeCapAt = at;
  };
  // What a wash entry does to the DETAIL. detailFade off: follow at once (the
  // shipped loose coupling). On: a bump protects outright; a text younger
  // than the floor defers the switch to its floor moment; otherwise switch.
  const advanceShown = (vp, primary) => {
    if (!primary || primary === vp.shownId) return;
    if (config.detailFade === "off") {
      vp.shownId = primary;
      return;
    }
    const now = readingNow();
    if (vp.shownId && vp.shownAt != null) {
      if (vp.shownBumped && now < vp.fadeBumpUntil) return;
      if (now - vp.shownAt < config.focusHoldMs) {
        vp.fadePending = true;
        return;
      }
    }
    showText(vp, primary);
  };
  // The earliest start of a DIFFERENT annotation's span ahead of the clock on
  // the audible recording — what squeezes the ring while playing.
  const nextForeignStart = (vp) => {
    const file = transport.activeFile;
    const time = transport.time;
    let next = null;
    for (const ann of vp.currentAnnotations || []) {
      if (ann.id === vp.shownId) continue;
      const target = (ann.targets || []).find((t) => t.file === file);
      if (!target) continue;
      for (const region of ann.regions || []) {
        const span = target.regionTimes?.[region.id];
        if (span && span.start > time && (next == null || span.start < next)) next = span.start;
      }
    }
    return next;
  };
  // The furthest end among the shown annotation's spans containing the clock,
  // in the audible recording's own timeline — null when the playhead is
  // outside them all. Same containment rule as annotationsUnder (the AUTHORED
  // spans, boundaries inclusive), and computed from the spans rather than the
  // wash set: under focusWash=sticky the wash never empties, and the
  // relevance hold must release when the music actually leaves. Recomputed
  // per tick, so chained and nested spans extend the hold as the playhead
  // crosses into them.
  const relevanceExit = (vp) => {
    if (!vp.shownId) return null;
    const time = transport.time;
    const ann = (vp.currentAnnotations || []).find((a) => a.id === vp.shownId);
    const target = (ann?.targets || []).find((t) => t.file === transport.activeFile);
    if (!target) return null;
    let exit = null;
    for (const region of ann.regions || []) {
      const span = target.regionTimes?.[region.id];
      if (!span || span.start > time || span.end < time) continue;
      if (exit == null || span.end > exit) exit = span.end;
    }
    return exit;
  };
  const resolveFade = (vp) => {
    // Catch up to what is relevant NOW — the wash primary, or the freshest
    // still-held paint — but never re-show the text that just expired.
    const held = [...vp.washHold.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const target = vp.washId || held || null;
    if (target && target !== vp.shownId) showText(vp, target);
    else fadeOutDetail(vp);
  };
  const fadeOutDetail = (vp) => {
    stopFadeTicker(vp);
    vp.expiryEl?.classList.remove("is-live");
    vp.annList.bodyEl.classList.add("is-fading");
    vp.fadeTimer = setTimeout(() => {
      vp.annList.bodyEl.classList.remove("is-fading");
      vp.shownId = null;
      vp.shownAt = null;
      vp.shownBumped = false;
      vp.fadePending = false;
      vp.fadeCapAt = 0;
      if (vp.sideSlotEl) setPanelOpen(vp, false);
      renderAnnotations(vp, store);
    }, 400);
  };
  const tickFade = (vp) => {
    if (vp.focusPinned) return;
    if (!vp.shownId || vp.shownAt == null) {
      stopFadeTicker(vp);
      return;
    }
    const now = readingNow();
    const warnAt = Math.min(12000, vp.shownMs / 2);
    // The relevance hold: a relevant text cannot expire (extend-only), and
    // relevance voids any jump countdown. Projected in reading-clock terms —
    // paused, both the clock and the playhead stand still, so the hold
    // simply holds.
    const exitAt = relevanceExit(vp);
    if (exitAt != null) vp.fadeCapAt = 0;
    // A deferred switchover stands only while something foreign is still
    // under the playhead: if the entrant left before the floor, the handover
    // evaporates — else its floor deadline would fade a text the relevance
    // hold protects.
    if (vp.fadePending && (!vp.washId || vp.washId === vp.shownId)) vp.fadePending = false;
    const holdTo = exitAt != null ? now + (exitAt - transport.time) * 1000 : -Infinity;
    let end;
    if (vp.shownBumped) {
      end = Math.max(vp.fadeBumpUntil, holdTo);
    } else {
      end = Math.max(vp.shownAt + vp.shownMs, holdTo);
      if (vp.fadePending) {
        // A deferred switchover: exempt from the relevance hold (the N.b. —
        // the ring is the escape hatch for the handover, not a fade).
        end = Math.min(end, vp.shownAt + config.focusHoldMs);
      } else if (transport.playing) {
        const next = nextForeignStart(vp);
        if (next != null) {
          const wallAtNext = now + (next - transport.time) * 1000;
          end = Math.min(end, Math.max(wallAtNext, vp.shownAt + config.focusHoldMs));
        }
      }
    }
    // The armed countdown IS the deadline: armFadeCap already folded a sooner
    // natural end in, and a spent window's granted warning must not be
    // shortened back to a deadline that has already passed.
    if (vp.fadeCapAt) end = vp.fadeCapAt;
    const left = end - now;
    if (left <= 0) {
      resolveFade(vp);
      return;
    }
    if (!vp.expiryEl) return;
    // ?ringAfterMs does NOT apply here (user, 2026-12-14): a playback-shown
    // text's ring keeps counting down to the next annotation's start.
    vp.expiryEl.classList.toggle("is-live", left <= warnAt);
    vp.expiryEl.style.setProperty("--pin-frac", String(Math.max(0, Math.min(1, left / warnAt))));
  };

  if (config.focus === "playhead") {
    let prevFile = null;
    let prevTime = null;
    transport.subscribe((state) => {
      if (!state.file) return;
      // A file switch or a jump of more than a second is a discontinuity —
      // a seek, not playback — so only containment at the new position
      // counts; sweeping the gap would "enter" every region it skipped over.
      // Continuous frames sweep [prev, now] instead, so a region narrower
      // than one frame (D or E?'s 12 ms) still raises its entry.
      const switched = state.file !== prevFile && prevFile != null;
      const jumped =
        !switched && state.file === prevFile && prevTime != null &&
        Math.abs(state.time - prevTime) > 1;
      const jump =
        state.file !== prevFile || prevTime == null || Math.abs(state.time - prevTime) > 1;
      // Attribution for the ownership rule (followViewport): every real jump
      // is tap-driven, and turns.js sets its holder BEFORE it touches the
      // transport — the band's shared toggle never moves the clock by more
      // than a frame — so the holder at emit time is the jump's author. Null
      // means nothing has taken the clock yet (boot), where there is no text
      // to protect and every side counts as its own initiator.
      // A marker-driven jump that switches recording still counts as a SEEK
      // (ruled 2026-08-27): the visitor deliberately jumped elsewhere, so the
      // fade rules treat it like one — their own text gets the countdown on
      // unannotated ground, the other side's the steal guard. Matched on the
      // flagged landing rather than on a mode flag, so a request-policy grant
      // executing seconds later still classifies when it finally lands; any
      // other discontinuity spends the flag.
      const markerLanded =
        markerSeek != null &&
        markerSeek.file === state.file &&
        Math.abs(state.time - markerSeek.time) <= 1;
      const jumpInfo =
        switched || jumped
          ? { kind: switched && !markerLanded ? "switch" : "seek", initiator: turns.holder }
          : null;
      if (switched || jumped) markerSeek = null;
      for (const vp of viewports) {
        followViewport(vp, state.file, state.time, jump ? null : prevTime, jumpInfo);
      }
      prevFile = state.file;
      prevTime = state.time;
    });
  }

  store.subscribe((viewport) => {
    const vp = viewports[viewport];
    if (!vp) return;
    vp.tour?.signal("audience");
    // Focus does not survive a mode change: the annotation being read belongs to
    // the audience that was on screen, and carrying its id across would leave a
    // highlighted chip that is no longer in the list. The side panel closes
    // with it — it was showing that annotation's text.
    clearWash(vp);
    vp.shownId = null;
    vp.focusPinned = false;
    cancelPinExpiry(vp);
    cancelDetailFade(vp);
    setPanelOpen(vp, false);
    vp.el.dataset.audience = store.get(viewport);
    renderAnnotations(vp, store);
    // In playhead mode the wash re-derives against the NEW audience's list at
    // once — a mid-region switch refocuses (or honestly clears) rather than
    // waiting for the next entry edge.
    if (config.focus === "playhead" && transport.activeFile) {
      vp.followLast = undefined;
      followViewport(vp, transport.activeFile, transport.time, null);
    }
  });

  transport.subscribe(onTransport(band, store));

  // The resting state: the reference recording is the subject, so the band has a
  // conductor to show and one strip is marked as what a tap would play. No audio
  // is fetched — nine megabytes before anybody has touched the table would be
  // rude to the museum's network and pointless on a casual load. The KIOSK is
  // the opposite case, and says so with ?preload=on below.
  transport.preselect(exhibit.piece.ref || exhibit.order[0]);

  // ?preload=on: warm every recording's bytes after boot, reference first, so
  // the exhibit is never half-ready for its first visitor (user ruling
  // 2026-08-26). Kicked off a beat after boot returns — the specs' `ready`
  // gate stays a first-paint signal, not a 72 MB download — and exposed as a
  // promise so a spec (or the week-4 soak) can await the warm state.
  if (config.preload === "on") {
    const files = [...new Set([exhibit.piece.ref || exhibit.order[0], ...exhibit.order])];
    window._exhibitTest.preloaded = new Promise((resolve) => {
      setTimeout(() => transport.preloadAll(files).then(resolve), 0);
    });
  }

  if (config.debug) {
    console.log("exhibit: config", config);
    installFrameProbe(transport);
  }
  // One half tidied: back to the listening view with nothing shown, pinned,
  // marked, or zoomed, its glass on the hook. The attract sweep runs it on
  // every half; the landing page (?landing=page) on one half by itself.
  const sweepHalf = (vp) => {
    setView(vp, "listen");
    vp.marker?.reset();
    // The physical reset put the glass on its hook; the SEMANTIC marker
    // goes with it, or the next bare switch would snap to a moment nobody
    // can see (a v1 gap, closed with the room machine).
    if (vp.markerIx != null) {
      vp.markerIx = null;
      vp.markerFile = null;
      publishMarker(vp);
    }
    vp.zoom?.setLevel(config.zoomLevels[0] ?? 1);
    clearWash(vp);
    vp.shownId = null;
    vp.focusPinned = false;
    cancelPinExpiry(vp);
    cancelDetailFade(vp);
    setPanelOpen(vp, false);
    // A new visitor finds every answer covered again.
    vp.annList?.resetReveals();
    // …and the strips in the look the exhibit starts in (?ribbon), the
    // remembered one forgotten.
    vp.setLook?.(config.ribbon === "first" ? "ribbon" : "wave");
    // …and the language the half is configured in (the picker, 0.138.0):
    // its explorers are rebuilt in it, at the choices resetZone sets next.
    vp.langPicker?.close();
    relanguage(vp, configuredLanguage(vp.index));
    // …and the explorer zone on its first tab, each chooser at rest.
    if (ZONE) resetZone(vp);
    renderAnnotations(vp, store);
  };
  // THE ATTRACT LOOP (attract.js; plan §4.4, ruled 2026-09-07). Created only
  // when ?attractAfterIdleMs is set — the shipped default is off — so the
  // kiosk without it neither listens for idleness nor opens a channel. The
  // sweep is the loop's "tidy the table": every viewport back to the listening
  // view with nothing shown, pinned, marked, or zoomed, the glasses on their
  // hooks, and nobody holding the clock.
  if (config.attractAfterIdleMs > 0) {
    const sweepTable = () => {
      for (const vp of viewports) sweepHalf(vp);
      if (config.marker === "glass") syncGhosts();
      turns.reset();
    };
    attractLoop = createAttractLoop({
      config,
      exhibit,
      transport,
      room,
      viewports,
      store,
      host: root,
      bandEl: band.el,
      ixFor: (file, time) => getClosestAlignmentIx(data.grids, time, file),
      timeFor: (file, ix) => getCorrespondingTime(data.grids, file, ix),
      concertFiles: [...concertFiles.keys()],
      sweep: sweepTable,
    });
    window._exhibitTest.attract = attractLoop;
    // The arrival tour (roadmap 27): the touch that lowers the band starts the
    // walkthrough on the half that was touched, and only there. Under the
    // landing page the band never shows, so the sheet's lift starts it instead.
    if (tourArrival() && config.landing !== "page") {
      attractLoop.onArrive((i) => viewports[i]?.tour?.start("arrival"));
    }
  }
  // THE LANDING PAGE (landing.js; ?landing=page, ruled 2026-12-14): a sheet per
  // half in place of the attract band, each half returning to it by itself. The
  // loop above plays underneath from the load (user, 2026-12-15).
  if (config.landing === "page") {
    // What is being heard, for the sheet's portrait, year, and line; null in silence.
    const hearing = () => {
      const file = transport.activeFile;
      if (!file || !transport.sounding) return null;
      const meta = metadataFor(exhibit, file);
      const ix = getClosestAlignmentIx(exhibit.grids, transport.time, file);
      const at = (level) =>
        exhibit.sections.find((s) => s.level === level && s.label && s.indexPair[0] <= ix && ix < s.indexPair[1]);
      return {
        file,
        piece: exhibit.piece.title,
        sections: [at(1), at(2)].filter(Boolean).map((s) => ({ id: s.id, label: s.label })),
        name: meta.conductor || meta.displayShort || meta.ensemble || "",
        ensemble: meta.conductor ? meta.ensemble || "" : "",
        year: meta.year ?? null,
        concert: concertFiles.has(file),
        src: portraitUrl(meta),
        progress: attractLoop?.turnProgress() ?? null,
      };
    };
    const landing = createLanding({
      config,
      viewports,
      root,
      // The medallion's roster; the sidecar is fetched here if no explorer asked.
      concerts: concertsData ?? loadConcerts({ debug: config.debug }),
      portraitUrl: (path) => portraitUrl({ portrait: path }),
      hearing,
      languages: langPickerOn()
        ? offeredLanguages().map((code) => ({ code, name: languageInfo(code)?.endonym || code }))
        : [],
      setLanguage: (vp, code) => {
        relanguage(vp, code);
        attractLoop?.playAfterRefusal();
      },
      sweepHalf: (vp) => {
        sweepHalf(vp);
        if (config.marker === "glass") syncGhosts();
      },
      onEnter: (vp) => {
        attractLoop?.playAfterRefusal();
        if (tourArrival()) vp.tour?.start("arrival");
      },
    });
    window._exhibitTest.landing = landing;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Rendering.
// ---------------------------------------------------------------------------

/**
 * The caption on each strip: conductor, orchestra, and year, from the sidecar.
 *
 * The same facts as the middle band, and for the same reason — proper names and a
 * numeral are the things that need no translation (plan §6.3). Without them the
 * stack is eight identical grey rectangles, which makes "compare these
 * interpretations" an instruction nobody can follow. Conductor FIRST, because
 * most of the set shares an orchestra and a shared prefix would bury the one
 * word that tells the strips apart. The filename is the fallback so a missing
 * sidecar is visible rather than blank.
 */
function stripLabel(exhibit, file, language) {
  const meta = metadataFor(exhibit, file);
  // A sidecar `displayShort` (a language map) stands in for the ensemble —
  // the Scholz b-shape ruling (2026-08-27): "Unidentified orchestra" is a
  // decided display, not a missing fact, so it takes the ensemble's slot
  // rather than leaving the caption a bare year.
  const ensemble = meta.displayShort
    ? resolveText(meta.displayShort, { language })
    : meta.ensemble;
  const parts = [meta.conductor, ensemble, meta.year].filter(
    (v) => v != null && v !== "",
  );
  return parts.length ? parts.join(" · ") : file.replace(/\.wav$/i, "");
}

/**
 * The strap button's placeholder text until the gen-AI portrait excerpts exist
 * (plan §5.5): conductor initials and the year — "HvK ’87", "CK ’89" (ruled
 * 2026-08-26). Initials keep each name part's own case, so the particle in
 * "Herbert von Karajan" reads as the lowercase v it is, and hyphenated
 * surnames contribute each half ("Franz Bauer-Theussl" → FBT). The conductors
 * are distinct where several ensembles are not, which is why the conductor and
 * not the ensemble. The filename fallback keeps a missing sidecar visible, the
 * stripLabel precedent.
 */
/** Whether this configuration mounts the switch strap (config.js: `strap`). */
function hasStrap(config) {
  if (config.strap === "on") return true;
  if (config.strap === "off") return false;
  return config.tapMode === "direct";
}

function strapLabel(exhibit, file) {
  const meta = metadataFor(exhibit, file);
  // A YEAR THAT IS NOT A PLAIN FOUR DIGITS gets no apostrophe-year: the medallion
  // is built by taking the last two characters, so a range like "1951–1954" would
  // print "CK ’54" and assert one concert out of four. Initials alone are honest.
  // No curated recording needs this today — VPO-1951-1954's performance year came
  // off the liner notes as 1950 — but a compilation with an unresolved year is the
  // normal case for this corpus, so the guard stays.
  const yr = /^\d{4}$/.test(String(meta.year ?? "")) ? String(meta.year) : null;
  // An identity DECIDED to be unknown (the Scholz b-shape ruling, 2026-08-27,
  // confirmed by the author 2026-09-01) is not a missing sidecar: the medallion
  // owns up with a "?" rather than minting initials from a pseudonymous
  // filename. Distinguished from genuine absence by the display fields the
  // decision authored, so a broken sidecar still fails visibly below.
  if (!meta.conductor && (meta.displayShort || meta.displayNote)) {
    return yr ? `? ’${yr.slice(-2)}` : "?";
  }
  const name = meta.conductor || file.replace(/\.wav$/i, "");
  const initials = name
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("");
  return yr ? `${initials} ’${yr.slice(-2)}` : initials;
}

/**
 * Open or close one viewport's side panel. The CSS keys the two-column grid on
 * `data-side-open`, so this is also the moment the strips column changes width
 * — the current zoom level's geometry is re-run against the new widths, else a
 * zoomed strip keeps pixels-per-second derived from a container it no longer
 * has (the same failure spec 28 fixed for the listen page's resize).
 */
function setPanelOpen(vp, open) {
  vp.panelOpen = !!open;
  syncSlot(vp);
}

/**
 * The slot is open while EITHER occupant wants it: the annotation machine's
 * vp.panelOpen, or a card (?explorers=zone, showCard). The one writer of
 * `data-side-open`, so the two can never disagree about the strips' width.
 */
function syncSlot(vp) {
  const open = vp.panelOpen || Boolean(vp.card);
  const had = vp.el.dataset.sideOpen === "1";
  if (open === had) return;
  if (open) vp.el.dataset.sideOpen = "1";
  else delete vp.el.dataset.sideOpen;
  vp.zoom?.refit();
  vp.marker?.reposition();
}

/**
 * One viewport's turn surface (turns.js). Three shapes share the element: the
 * holder's prompt with the grant and deny buttons, the requester's waiting
 * note, and the transient notices ("taken", "denied", "cooldown") that outlive the state
 * that raised them by config.turnNoticeMs. The transients are addressed to ONE
 * side — the events carry the viewport they are for — while the pending shapes
 * are derived from state, so a repaint mid-notice must not clear a notice the
 * new state knows nothing about: hence the turnNotice guard on the clear.
 *
 * THE GRANT RING (user, 2026-09-15: the auto-grant "feels a bit of a rug-pull"):
 * while a request stands with a deadline (turnGrantMs > 0), both shapes carry a
 * depleting ring — the "Keep reading…" ring's twin — driven from the machine's
 * `pending.expiresAt`, a wall-clock stamp both windows of the room read, so the
 * holder and the requester see the same countdown. The pending shapes are
 * REBUILT ONLY WHEN THE REQUEST CHANGES (viewport, file, deadline): every
 * snapshot from the room's worker repaints, and recreating the buttons under
 * a finger on each would lose the press.
 */
function paintTurn(vp, state, event, turns) {
  if (event?.type === "taken" && event.from === vp.roomId) {
    flashTurnNotice(vp, t("turn.taken", vp.language));
    return;
  }
  if (event?.type === "denied" && event.to === vp.roomId) {
    flashTurnNotice(vp, t("turn.denied", vp.language));
    return;
  }
  // A tap inside the denial's cooldown: the same words, nobody prompted.
  if (event?.type === "cooldown" && event.to === vp.roomId) {
    flashTurnNotice(vp, t("turn.denied", vp.language));
    return;
  }
  const pending = state.pending;
  if (pending && vp.roomId === state.holder) {
    cancelTurnNotice(vp);
    if (samePendingShape(vp, pending, "prompt")) return;
    vp.turnEl.textContent = "";
    const label = document.createElement("span");
    i18nText(label, "turn.prompt", vp.language);
    const grant = document.createElement("button");
    grant.type = "button";
    grant.className = "turn-grant";
    i18nText(grant, "turn.grant", vp.language);
    grant.addEventListener("click", () => turns.grant());
    const deny = document.createElement("button");
    deny.type = "button";
    deny.className = "turn-deny";
    i18nText(deny, "turn.deny", vp.language);
    deny.addEventListener("click", () => turns.deny());
    vp.turnEl.append(label, grant, deny);
    vp.turnEl.dataset.role = "prompt";
    vp.turnEl.hidden = false;
    armTurnRing(vp, pending, "prompt");
  } else if (pending && vp.roomId === pending.viewport) {
    cancelTurnNotice(vp);
    if (samePendingShape(vp, pending, "waiting")) return;
    vp.turnEl.textContent = "";
    const words = document.createElement("span");
    i18nText(words, "turn.waiting", vp.language);
    vp.turnEl.append(words);
    vp.turnEl.dataset.role = "waiting";
    vp.turnEl.hidden = false;
    armTurnRing(vp, pending, "waiting");
  } else if (!vp.turnNotice) {
    cancelTurnRing(vp);
    vp.turnEl.hidden = true;
    vp.turnEl.textContent = "";
    delete vp.turnEl.dataset.role;
  }
}

/** The element already shows this very request in this shape: leave it (and its buttons) alone. */
function samePendingShape(vp, pending, role) {
  const p = vp.turnPending;
  return (
    p != null &&
    p.role === role &&
    vp.turnEl.dataset.role === role &&
    p.viewport === pending.viewport &&
    p.file === pending.file &&
    p.expiresAt === pending.expiresAt
  );
}

/**
 * The countdown ring on a pending shape, when the request has a deadline
 * (turnGrantMs > 0; none with explicit grants only). The fraction left of
 * the configured grant window, ticked every 200 ms like the pin's ring; the
 * machine's grant at the deadline repaints the element away.
 */
function armTurnRing(vp, pending, role) {
  cancelTurnRing(vp);
  vp.turnPending = { viewport: pending.viewport, file: pending.file, expiresAt: pending.expiresAt ?? null, role };
  if (pending.expiresAt == null) return; // explicit grants only: no deadline, no ring
  const expiresAt = Number(pending.expiresAt);
  if (!Number.isFinite(expiresAt)) return;
  const total = Math.max(1, Number(config.turnGrantMs) || expiresAt - Date.now());
  const ring = document.createElement("span");
  ring.className = "turn-ring";
  ring.setAttribute("aria-hidden", "true");
  vp.turnEl.prepend(ring);
  const tick = () => {
    const left = expiresAt - Date.now();
    ring.style.setProperty("--turn-frac", String(Math.max(0, Math.min(1, left / total))));
    if (left <= 0) cancelTurnRing(vp, { keepPending: true });
  };
  vp.turnTicker = setInterval(tick, 200);
  tick();
}

function cancelTurnRing(vp, { keepPending = false } = {}) {
  if (vp.turnTicker) clearInterval(vp.turnTicker);
  vp.turnTicker = 0;
  if (!keepPending) vp.turnPending = null;
}

function flashTurnNotice(vp, text) {
  cancelTurnNotice(vp);
  cancelTurnRing(vp);
  vp.turnEl.textContent = text;
  vp.turnEl.dataset.role = "notice";
  vp.turnEl.hidden = false;
  vp.turnNotice = setTimeout(() => {
    vp.turnNotice = 0;
    vp.turnEl.hidden = true;
    vp.turnEl.textContent = "";
    delete vp.turnEl.dataset.role;
  }, config.turnNoticeMs);
}

function cancelTurnNotice(vp) {
  if (vp.turnNotice) clearTimeout(vp.turnNotice);
  vp.turnNotice = 0;
}

/** Redraw one viewport's annotation chips, its regions, and its group colours. */
function renderAnnotations(vp, store) {
  const audience = store.get(vp.index);
  // "all" (?audienceAll=1) is the union in the payload's own authored order —
  // `annotations` IS that order, byAudience is just its partition — with each
  // chip marked by the audience it targets, since the union is the one mode
  // where that fact is not implied by the switch position.
  const showAll = audience === "all";
  let annotations = showAll
    ? data.exhibit.annotations
    : data.exhibit.byAudience[audience] || [];
  // The one seam where the theme's diverging series replaces the authored
  // colours: every consumer below (chips, region fills, group cards, strip
  // edges) reads colours off these objects, so recolouring COPIES here retints
  // all of them at once and the payload's own objects stay untouched.
  if (annotationPalette) annotations = recolorAnnotations(annotations, annotationPalette);
  const present = (id) => annotations.some((a) => a.id === id);
  if (vp.shownId && !present(vp.shownId)) vp.shownId = null;
  if (vp.washId && !present(vp.washId)) vp.washId = null;
  vp.washIds = vp.washIds.filter(present);
  for (const id of [...vp.washHold.keys()]) if (!present(id)) vp.washHold.delete(id);
  // The list the follow machinery (?focus=playhead) scans: exactly what this
  // viewport is showing, after the audience filter and any recolouring.
  vp.currentAnnotations = annotations;
  // The one derivation of "what paints": a pin holds every strip-side surface
  // on the visitor's choice; otherwise the UNION of the wash and any ids held
  // past their exit (focusHoldMs) paints. The detail (the commentary text and
  // its group cards) reads shownId instead — the agreed loose coupling, so
  // text outlives the paint rather than the reverse — and the group edges
  // follow the single PRIMARY, because one grouping must own the edges for
  // the legend cards to agree with them.
  const paintIds = vp.focusPinned
    ? vp.shownId
      ? [vp.shownId]
      : []
    : [...new Set([...vp.washIds, ...vp.washHold.keys()])];
  const paintPrimary = vp.focusPinned
    ? vp.shownId
    : paintIds.includes(vp.washId)
      ? vp.washId
      : paintIds.includes(vp.shownId)
        ? vp.shownId
        : (paintIds[0] ?? null);
  // The per-recording note follows the AUDIBLE recording, not this viewport's
  // selection: the note explains what you are hearing, and under the request
  // policy a side's selection can be a recording nobody is playing yet.
  const audible = config.targetNotes === "on" ? activeFileForNotes() : null;
  vp.annList.update(
    annotations,
    { paintIds, shownId: vp.shownId, pinned: vp.focusPinned },
    {
      markAudience: showAll,
      targetFile: audible,
      targetLabel: audible ? stripLabel(data.exhibit, audible, vp.language) : "",
    },
  );
  syncRegions(vp.strips, annotations, {
    minRegionPx: config.minRegionPx,
    activeIds: paintIds,
    alphas: themeWash,
  });
  paintGroups(vp, annotations, paintPrimary);
  paintDim(vp, annotations, paintIds);
  paintTargetNotes(vp, annotations, paintIds);
}

/**
 * Mark the strips that the painted annotation has something to say ABOUT.
 *
 * The exhibit's question is "the same moment, ten interpretations" — so the
 * question a visitor has, looking at ten stacked waveforms, is which of them
 * the annotator actually commented on. That fact is in the payload
 * (`targets[].description`) and was invisible: the strips looked identical
 * whether the annotator wrote 235 characters about a recording or nothing at
 * all. A dot, not text: a 38 px strip cannot hold a sentence, and the sentence
 * itself belongs in the panel where it can be read.
 *
 * Follows the WASH, like the group edges and the dimming, so the marks appear
 * with the annotation they belong to and leave with it — a permanent dot would
 * be claiming something about the strip rather than about this annotation. At
 * overlaps any painted annotation with a note for the strip lights it, the
 * same union rule paintDim uses.
 */
function paintTargetNotes(vp, annotations, paintIds) {
  const painted =
    config.targetNotes === "on" ? annotations.filter((a) => paintIds.includes(a.id)) : [];
  for (const [file, strip] of vp.strips) {
    const has = painted.some((a) =>
      (a.targets || []).some((t) => t.file === file && _hasNote(t.description)),
    );
    strip.el.classList.toggle("has-note", has);
  }
}

/** A non-empty authored value — plain string or language map (the list's rule). */
function _hasNote(v) {
  if (typeof v === "string") return v.trim() !== "";
  if (v && typeof v === "object")
    return Object.values(v).some((s) => typeof s === "string" && s.trim() !== "");
  return false;
}

/** Empty the wash set and its hold bookkeeping — every unfocus path's job. */
function clearWash(vp) {
  vp.washIds = [];
  vp.washId = null;
  vp.washEntries.clear();
  vp.washHold.clear();
  clearTimeout(vp.washTimer);
  vp.washTimer = 0;
}

/**
 * The "auto" pin-expiry heuristic (user, 2026-08-25): a reading time over
 * everything the pin puts on show — the commentary plus any group story —
 * scaled by the audience's pace (kids read slower). Six seconds of
 * orientation plus the word count at the audience's rate, clamped so a
 * two-line kids caption is never snatched at speed and no essay holds the
 * table past three minutes. The union pseudo-audience "all" reads at the
 * adult rate.
 */
function readingTimeMs(ann, audience, language) {
  if (!ann) return 30000;
  const bits = [resolveText(ann.description, { language })];
  for (const g of ann.grouping?.groups || []) {
    bits.push(resolveText(g.label, { language }));
    bits.push(resolveText(ann.groupNotes?.[g.groupId], { language }));
  }
  for (const c of ann.comparisons || []) bits.push(resolveText(c.text, { language }));
  const words = bits
    .filter(Boolean)
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
  const wpm = { kids: 110, adults: 220, expert: 240 }[audience] || 220;
  const ms = 6000 + (words / wpm) * 60000;
  return Math.max(15000, Math.min(180000, ms));
}

/**
 * Every annotation whose region the clock is inside — or swept through — on
 * the audible recording, for ?focus=playhead, plus the latest-start PRIMARY.
 *
 * `prevTime` non-null means a continuous playback frame: the whole interval
 * [prev, now] counts, so a region narrower than one frame still registers.
 * Null means a discontinuity (a seek, a recording switch, an audience change):
 * only containment at `time` counts. The full set paints (chips, region
 * emphasis, deemphasis — the union ruling, 2026-08-25); where several spans
 * qualify, the latest START is the primary — on a sweep that is the entry
 * closest to now, and on nested regions it is the inner one, the more
 * specific thing to say — and the primary is what the detail text and the
 * group edges follow.
 *
 * Containment uses the AUTHORED spans (`targets[].regionTimes`), not the
 * widened spans the strips draw — widening exists so a 12 ms region is
 * visible, not to claim 12 ms of music lasts four pixels' worth of seconds.
 *
 * @param {object[]} annotations  the viewport's current (audience-filtered) list
 * @param {string} file           the audible recording
 * @param {number} time           seconds, in `file`'s own timeline
 * @param {number|null} prevTime  the previous clock sample, or null
 * @returns {{ids: string[], primary: string|null}} ids in payload order;
 *   primary null when the set is empty
 */
function annotationsUnder(annotations, file, time, prevTime) {
  const lo = prevTime == null ? time : Math.min(prevTime, time);
  const hi = prevTime == null ? time : Math.max(prevTime, time);
  const ids = [];
  let primary = null;
  let bestStart = -Infinity;
  for (const ann of annotations || []) {
    const target = (ann.targets || []).find((t) => t.file === file);
    if (!target) continue;
    let inside = false;
    for (const region of ann.regions || []) {
      const span = target.regionTimes?.[region.id];
      if (!span) continue;
      if (span.end >= lo && span.start <= hi) {
        inside = true;
        if (span.start > bestStart) {
          bestStart = span.start;
          primary = ann.id;
        }
      }
    }
    if (inside) ids.push(ann.id);
  }
  return { ids, primary };
}

/**
 * Colour each strip's edge by the group it belongs to in the PAINTED annotation's
 * pinned grouping.
 *
 * Per annotation, not per screen, because that is what a grouping is here: "Die
 * Glocke" pins VPO against Other Orchestras, "The Viennese Lilt" pins Viennese
 * against Other. There is no such thing as the exhibit's current grouping, so
 * nothing is painted until an annotation paints — a visitor's pin or the wash —
 * and the answer comes from `resolveGroupFor`, never from reading `files` here.
 * Strip paint follows the wash (agreed 2026-08-25), so under focusWash=clear
 * the edges leave with the playhead while the panel's group cards, which read
 * shownId, may honestly outlive them.
 */
function paintGroups(vp, annotations, paintId) {
  let focused = annotations.find((a) => a.id === paintId) || null;
  // Same predicate as the group cards (annotation-list.js): edges only when
  // the annotation has something to say about its groups, so the legend and
  // the stripes appear and disappear together.
  if (focused && !hasGroupStory(focused)) focused = null;
  for (const [file, strip] of vp.strips) {
    const group = focused ? groupForFileIn(focused, file) : null;
    const colour = group ? safeColor(group.color) : null;
    strip.el.style.setProperty("--group-color", colour || "transparent");
    if (group) strip.el.dataset.group = group.groupId || "";
    else delete strip.el.dataset.group;
  }
}

/**
 * Deemphasize the strips the painted annotation does not TARGET — the second
 * half of the agreed focus definition (2026-08-25). Targeting is the payload's
 * own fact (`targets[].file`): an annotation is about the recordings it has
 * regions on, and while it paints, the other strips fade. Only the waveform
 * and the caption fade (.is-dimmed, exhibit.css): the background keeps the
 * strip present as a tap target, and the grouping edge stays at full strength
 * because "you are not hearing this strip's region" and "this strip is in the
 * story's Other group" are both true at once — the edge is the legend's
 * anchor, not part of the region paint.
 *
 * config.focusDim: "auto" dims only under ?focus=playhead, so the untouched
 * manual exhibit stays byte-for-byte the shipped behaviour per the A/B rule;
 * "on"/"off" force it either way (on = manual taps dim too; off = strips never
 * fade even in playhead mode). At overlaps the whole painted set counts (the
 * union ruling, 2026-08-25): a strip stays at full strength if ANY painted
 * annotation targets it.
 */
function paintDim(vp, annotations, paintIds) {
  const enabled =
    config.focusDim === "on" || (config.focusDim === "auto" && config.focus === "playhead");
  const painted = enabled ? annotations.filter((a) => paintIds.includes(a.id)) : [];
  for (const [file, strip] of vp.strips) {
    const dim =
      painted.length > 0 &&
      !painted.some((a) => (a.targets || []).some((t) => t.file === file));
    strip.el.classList.toggle("is-dimmed", dim);
  }
}

/**
 * THE SWITCH CUE (?switchCue=arrow; alpha-tester feedback 2026-09-10). A switch
 * of the audible recording, or a jump of more than a second within it, that a
 * viewport did not make itself — the other side's take, or the attract loop's —
 * is drawn on that viewport as an arrow FROM THE POSITION THAT WAS PLAYING to
 * the one now playing (user, 2026-09-10: time jumps as much as switches), then
 * gone. The taker's own viewport gets nothing: they chose the jump. Attribution
 * is turns.js's `lastTake` — a take within the last moments for this file names
 * its viewport; anything else (the loop calls the transport directly) is
 * nobody's, and every viewport is shown.
 *
 * Geometry in the strip stack's own coordinates (offsets, never client rects:
 * the far half is rotated), x from the same formula marker.js uses.
 */
function cueJump(fromFile, fromTime, toFile, toTime) {
  const take = data.turns?.lastTake;
  const taker = take && take.file === toFile && Date.now() - take.at < 2500 ? take.viewport : null;
  for (const vp of viewports) {
    if (vp.roomId === taker) continue;
    const a = vp.strips.get(fromFile);
    const b = vp.strips.get(toFile);
    if (!a || !b) continue;
    drawSwitchArrow(vp, a, fromTime, b, toTime);
  }
}

function stripPoint(strip, time) {
  const wrapper = strip.ws.getWrapper?.();
  const full = wrapper?.clientWidth || strip.host.clientWidth;
  const inner = Number.isFinite(time) && full
    ? Math.max(0, Math.min(strip.host.clientWidth, (time / strip.duration) * full - (strip.ws.getScroll?.() || 0)))
    : strip.host.clientWidth / 2;
  return {
    x: strip.el.offsetLeft + strip.host.offsetLeft + inner,
    y: strip.el.offsetTop + strip.el.offsetHeight / 2,
  };
}

function drawSwitchArrow(vp, fromStrip, fromTime, toStrip, toTime) {
  const NS = "http://www.w3.org/2000/svg";
  // The overlay exists ONLY while an arrow is on screen. Left in place it sat
  // over ten canvases repainting sixty times a second, and the far half — a
  // rotated layer — paid for it as visible jitter (alpha tester, 2026-09-10).
  if (!vp.cueEl) {
    vp.cueEl = document.createElementNS(NS, "svg");
    vp.cueEl.classList.add("switch-cue");
    vp.cueEl.setAttribute("aria-hidden", "true");
    vp.stripsEl.appendChild(vp.cueEl);
  }
  const p1 = stripPoint(fromStrip, fromTime);
  const p2 = stripPoint(toStrip, toTime);
  // Between rows: a loop out to the right and back, so the eye reads "left this
  // row, landed on that one" rather than a straight line through the strips
  // between. Within a row (a time jump): an arch over the strip from the old
  // position to the new. The head follows the curve's final tangent either way.
  let c1, c2;
  if (fromStrip === toStrip) {
    const lift = 34;
    const third = (p2.x - p1.x) / 3;
    c1 = { x: p1.x + third, y: p1.y - lift };
    c2 = { x: p2.x - third, y: p2.y - lift };
  } else {
    const bulge = 64;
    c1 = { x: p1.x + bulge, y: p1.y };
    c2 = { x: p2.x + bulge, y: p2.y };
  }
  const d = `M${p1.x},${p1.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
  const g = document.createElementNS(NS, "g");
  g.classList.add("cue");
  // Two strokes on one curve: a pale halo under a vermilion line, so the arrow
  // reads as drawn ON the interface, in no palette's colour, over any waveform
  // (user, 2026-09-10: offset it clearly; "foreign" is fine).
  const under = document.createElementNS(NS, "path");
  under.classList.add("cue-under");
  under.setAttribute("d", d);
  // A fainter copy that retreats a beat behind the line, so the retreating
  // edge fades over that beat instead of cutting off (a stroke cannot fade
  // along its own length).
  const ghost = document.createElementNS(NS, "path");
  ghost.classList.add("cue-ghost");
  ghost.setAttribute("d", d);
  const path = document.createElementNS(NS, "path");
  path.classList.add("cue-line");
  path.setAttribute("d", d);
  const dot = document.createElementNS(NS, "circle");
  dot.classList.add("cue-dot");
  dot.setAttribute("cx", p1.x);
  dot.setAttribute("cy", p1.y);
  dot.setAttribute("r", 5);
  // The head points along the curve's final tangent (towards p2 from the last control point).
  const ang = Math.atan2(p2.y - c2.y, p2.x - c2.x) * (180 / Math.PI);
  const head = document.createElementNS(NS, "path");
  head.classList.add("cue-head");
  head.setAttribute("d", "M0,0 L-11,-6 L-8,0 L-11,6 Z");
  head.setAttribute("transform", `translate(${p2.x},${p2.y}) rotate(${ang})`);
  g.append(under, ghost, dot, path, head);
  vp.cueEl.appendChild(g);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const len = path.getTotalLength?.() || 200;
  if (!reduced && path.animate) {
    for (const p of [under, ghost, path]) {
      p.style.strokeDasharray = String(len);
      p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: 480, easing: "ease-out", fill: "forwards" });
    }
    head.animate([{ opacity: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], { duration: 520, fill: "forwards" });
  }
  // The arrow leaves the way it came: the line retreats from A towards B (the
  // dash slides forward along the path), the dot going first and the head last
  // (user, 2026-09-10). Reduced motion fades it as one instead.
  //
  // THE OFFSETS STAY POSITIVE (iPad, 2026-09-21). The dash pattern is `len`
  // on, `len` off, so sliding the offset from 2·len to len is the same motion
  // as 0 to −len — but iOS WebKit paints a negative dash phase wrongly: the
  // whole line vanished at once, redrew itself towards the head, and only then
  // left. macOS Safari and Firefox rendered the negative form correctly, so a
  // desktop check does not cover this; it was found on the device.
  const linger = reduced ? 1600 : 1100;
  const wipe = 240; // twice the speed it appeared at (user, 2026-09-10: 160 felt aggressive)
  const tail = 40; // the ghost lags this much: the fading edge
  setTimeout(() => {
    if (g.animate && !reduced) {
      for (const p of [under, path]) {
        p.animate([{ strokeDashoffset: 2 * len }, { strokeDashoffset: len }], { duration: wipe, easing: "ease-in", fill: "forwards" });
      }
      ghost.animate([{ strokeDashoffset: 2 * len }, { strokeDashoffset: len }], { duration: wipe, delay: tail, easing: "ease-in", fill: "forwards" });
      dot.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 60, fill: "forwards" });
      // The head holds until the line has fully arrived at it, then fades over
      // the ghost's lag — "last" means after the line, not during its final quarter.
      head.animate([{ opacity: 1 }, { opacity: 1, offset: wipe / (wipe + tail) }, { opacity: 0 }], { duration: wipe + tail, fill: "forwards" });
    } else if (g.animate) {
      g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: "forwards" });
    }
    setTimeout(() => {
      g.remove();
      if (vp.cueEl && vp.cueEl.childElementCount === 0) {
        vp.cueEl.remove();
        vp.cueEl = null;
      }
    }, reduced ? 420 : wipe + tail + 20);
  }, linger);
}

/**
 * The per-frame handler. Positions every cursor, and touches the band and the
 * active-strip styling only when the audible recording actually changes — those
 * are DOM writes and a re-render, and doing them sixty times a second for a value
 * that changes on a tap is how a 60 fps interface stops being one.
 */
function onTransport(band, store) {
  let lastFile = null;
  let lastLoading = null;
  let graceTimer = 0;
  const showLoading = (show) => {
    for (const vp of viewports) {
      vp.statusEl.textContent = show ? t("state.loading", vp.language) : "";
      vp.statusEl.dataset.state = show ? "loading" : "";
    }
  };
  let lastPlaying = null;
  let lastTime = null;
  return (state) => {
    const positions = positionsFor(state.time, state.file);
    // For the "now playing" bars (?activeStrip=bars): one attribute, on change.
    if (state.playing !== lastPlaying) {
      lastPlaying = state.playing;
      root.dataset.playing = String(Boolean(state.playing));
    }
    for (const vp of viewports) {
      for (const [file, strip] of vp.strips) {
        const at = positions[file];
        if (at !== undefined) strip.setTime(at);
      }
    }
    // The band's play icon and mirrored time readouts — guarded on change
    // inside tick(), like everything else this handler drives per frame.
    band.tick(state);
    if (state.file !== lastFile) {
      const from = lastFile;
      lastFile = state.file;
      for (const vp of viewports) {
        for (const [file, strip] of vp.strips) strip.setActive(file === state.file);
        vp.strap?.setActive(state.file);
      }
      if (from && config.switchCue === "arrow") cueJump(from, lastTime, state.file, state.time);
      band.update(state.file);
      // The per-recording note is about the AUDIBLE recording, so a switch
      // changes which note (if any) the panel should be showing — the same
      // re-derivation a chip tap does, at tap frequency, not per frame. The
      // guard above is what keeps it there.
      if (config.targetNotes === "on") {
        for (const vp of viewports) renderAnnotations(vp, store);
      }
    }
    else if (
      config.switchCue === "arrow" && lastTime != null && Number.isFinite(state.time) &&
      Math.abs(state.time - lastTime) > 1
    ) {
      // A jump within the same recording — a seek, not playback (the same one-
      // second rule the playhead focus uses for a discontinuity).
      cueJump(state.file, lastTime, state.file, state.time);
    }
    lastTime = state.time;
    // Guarded like the band above, and for the same reason: this runs per frame
    // while playing, and the loading flag changes on a tap, not sixty times a
    // second. ?loadingGrace delays the text: a warm switch that completes
    // inside the grace never shows it — "Loading…" flashing between seamless
    // switches reads as a glitch (user, 2026-08-26) — while a genuine wait
    // still explains itself. The falling edge always clears immediately.
    const loading = !!state.loading;
    if (loading !== lastLoading) {
      lastLoading = loading;
      if (!loading) {
        if (graceTimer) {
          clearTimeout(graceTimer);
          graceTimer = 0;
        }
        showLoading(false);
      } else if (config.loadingGrace > 0) {
        // A single timer per rising edge; the loading FILE changing mid-wait
        // keeps the original deadline — the visitor has been waiting since then.
        if (!graceTimer) {
          graceTimer = setTimeout(() => {
            graceTimer = 0;
            if (lastLoading) showLoading(true);
          }, config.loadingGrace);
        }
      } else {
        showLoading(true);
      }
    }
  };
}

/**
 * `?debug=1` only: report the cost of the cursor loop, because it has never been
 * measured against the real thing.
 *
 * Spike C's playhead phase (plan §4.0a) drove 48 cursors at a steady 60 fps, but it
 * stood in for the alignment with `t * (1 + i * 0.004)` — arithmetic, not a grid
 * lookup. The real projection calls `getClosestAlignmentIx`, which scans a 29,121
 * entry grid with `Array.prototype.filter` and allocates the matching prefix, once
 * per frame. That is the one cost the spike did not measure, and guessing at it is
 * exactly what the spike existed to avoid. So it is instrumented rather than
 * asserted.
 */
function installFrameProbe(transport) {
  let frames = 0;
  let sum = 0;
  let worst = 0;
  let last = 0;
  transport.subscribe(() => {
    if (!transport.playing) {
      last = 0;
      return;
    }
    const now = performance.now();
    if (last) {
      const dt = now - last;
      frames++;
      sum += dt;
      if (dt > worst) worst = dt;
      if (frames % 120 === 0) {
        console.log(
          `exhibit frames: mean ${(sum / frames).toFixed(1)} ms ` +
            `(${(1000 / (sum / frames)).toFixed(0)} fps), worst ${worst.toFixed(0)} ms, ` +
            `${frames} frames, ${viewports.length * viewports[0].strips.size} cursors`,
        );
      }
    }
    last = now;
  });
  window._exhibitTest.frames = () => ({ frames, mean: sum / (frames || 1), worst });
}
