// exhibit/staff-preset.js
//
// The staff preset, and the bare address that starts from it. Two users of one
// list: the study panel's "Defaults" buttons, and main.js when the page is
// opened with no settings of its own. ZERO imports.

// THE STAFF DEBUG PRESET (user, 2026-08-25): what the footer's "Defaults"
// button resets the URL to — the most convenient configuration to debug with
// right now. These are NOT the shipped defaults: DEFAULTS (config.js) stays
// the A/B baseline and the • markers keep pointing at it; every parameter and
// value stays selectable. Update this object as debugging tastes change.
export const STUDY_PRESET = {
  // The landing page, where every visit starts (user, 2026-12-15).
  landing: "page",
  focus: "playhead",
  studyPanel: true,
  sideSlot: "annotations",
  detailFade: "auto",
  stageRotation: 90,
  zoomControls: false,
  bandOrientation: "mirrored",
  // The band as the interface (plan §11(f); user, 2026-09-03): the staff see the
  // explorers — and the AI-disclosure sentence at their foot — through the
  // tappable facts, wearing the shimmer cue. Needs the mirrored band above.
  bandTap: "shimmer",
  // The salon ground (user, 2026-11-17), succeeding parchment (2026-09-03):
  // the room's cobalt, brass, and honey wood, after the museum's feedback.
  theme: "salon",
  // The attract loop (user, 2026-09-07; one per-screen timer since 2026-09-16):
  // a screen untouched for 3 min; the shipped default stays 0 until release.
  attractAfterIdleMs: 180000,
  // The loop walks the three pieces, one per pass (user, 2026-12-15).
  attractPieces: "fledermaus,kaiserwalzer,pizzicato",
  attractSwitch: "often",
  attractFadeMs: 400,
  // Two screens of one PC share the speakers: the loop's muted mirror and the
  // tap hand-off (ruling R7) ride on the broadcast arbiter (2026-09-10).
  arbiter: "broadcast",
  // The room machine (2026-09-11): every window mirrors the audible one, band
  // or no band. Each window's URL adds its own `screen=`; the reset keeps it.
  room: "shared",
  // The switch cue (alpha-tester feedback, 2026-09-10).
  switchCue: "arrow",
  switchFadeMs: 120, // a tapped switch, just enough to close the gap (user, 2026-12-15)
  annotationColors: "theme",
  // For the museum session of 2026-12-10 (user): the split layout, the quiz
  // answers behind pull-tabs, the ribbon first (form labels only: the playing
  // theme's pill was taken out again the same day), and the tour's
  // hand-drawn loop.
  explorers: "zone",
  reveal: "peel",
  ribbon: "first",
  tourStyle: "loop",
  // The audible strip glows (user, 2026-12-10).
  activeStrip: "glow",
  // The strap under the explorer zone, a sheet laid over it (user, 2026-12-10:
  // "That's better. Add to preset for now").
  strapUnder: "zone",
  // A lower zone, so the glass's hook fits a 1080 x 1008 half (user, 2026-12-10).
  zoneHeight: 330,
  // The visitor's language picker, with the German drafts showing so it has two
  // languages to offer (user, 2026-12-10: "Language selection into study defaults").
  langPicker: "globe",
  i18nDrafts: true,
  // From the second day on the real panel (user, 2026-12-14; in the defaults
  // since 2026-12-15): a chip jumps to its annotation, a tapped text stays long
  // enough to be read, and every year on the timeline shows its own face.
  // NOT ?boost, a stop-gap for one quiet room.
  chipTap: "jump",
  ringAfterMs: 8000,
  timelineRuns: "repeat",
  // The story drops in as a scroll (user, 2026-12-15); the spiral notepad of
  // 2026-12-10 is what the card shows when the place is set back to "card".
  dykHome: "scroll",
  dykSkin: "coil",
  dykFont: "hand",
  // WHAT ALPHA TESTING HAS SETTLED ON (user, 2026-09-01). These four are no
  // longer "convenient to debug with" — they are the variants that keep
  // winning, so the button that resets the table now resets it to them:
  //   request  — the turn policy testers prefer; it is also the only policy
  //              under which the turn indicator means "allowed to play back"
  //              rather than "chose what you are hearing".
  //   direct   — a waveform tap taken literally on both axes, with the
  //              aligned switch on the strap of medallion buttons.
  //              REVERSED 2026-12-10 (user): a tap on a non-active waveform
  //              now just switches, carrying the musical moment across
  //              ("aligned"); the strap stays on regardless.
  //   glass    — the visitor's own listening marker on its hook.
  // (sideSlot: "annotations" above is the fourth, and it predates them.)
  turnPolicy: "request",
  tapMode: "aligned",
  // The faces whatever the tap mode (alpha testing, user, 2026-09-22).
  strap: "on",
  marker: "glass",
  // The tour (roadmap 27, 2026-09-23): the arrival walkthrough AND the "?"
  // buttons, so the staff table shows both entries; the attention style stays
  // the default until the A/B says otherwise.
  tour: "both",
  tourCard: "light", // the popups in the landing page's look (user, 2026-12-15)
  audienceAll: true,
  pinExpiry: "auto",
  // The warm-kiosk experience asked for on the iPad (2026-08-26): everything
  // fetched at boot, all eight players kept once built, no "Loading…" flash.
  preload: "on",
  playerCache: 8,
  loadingGrace: 500,
};

/**
 * Parameters that say WHICH window or room this is, not how the exhibit
 * behaves: an address carrying only these still counts as bare.
 */
const PLACE_KEYS = new Set(["screen", "boost"]);

/**
 * The query a bare address stands for: the staff preset (user, 2026-12-15).
 *
 * Any other parameter means somebody composed this address, and it is left
 * exactly as written, over the shipped DEFAULTS. That keeps every link, every
 * spec, and the study panel's "minimal diff" meaning what they did.
 *
 * The preset is spelled out in full rather than applied silently underneath, so
 * the address bar, the panel, and a copied link all agree about what is shown.
 *
 * @param {string} search    location.search
 * @param {object} [opts]
 * @param {boolean} [opts.portrait]  the window is taller than wide. The museum's
 *   panel is turned by Windows, so the stage must not turn it again; a landscape
 *   window keeps the preset's rotation.
 * @returns {string|null} the query to use instead, or null to leave it alone
 */
export function bareAddressQuery(search, { portrait = false } = {}) {
  const here = new URLSearchParams(search);
  for (const key of here.keys()) if (!PLACE_KEYS.has(key)) return null;
  const preset = { ...STUDY_PRESET, ...(portrait ? { stageRotation: 0 } : {}) };
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(preset)) params.set(key, String(value));
  for (const [key, value] of here) params.set(key, value);
  return `?${params}`;
}
