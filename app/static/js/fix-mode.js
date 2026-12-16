// fix-mode.js — the alignment-correction screen (plan §14, increment 2).
//
// A per-waveform correction mode for a loaded score alignment: activating it on
// the score row or the reference row opens SCORE↔REF correction (the mode that
// edits ref_onset). The content pane is replaced by the full score rendered
// page-fit (~85% height, Verovio renderToSVG — the Spike B pattern) over a
// single waveform strip (~15%) showing the reference recording, whose viewport
// tracks the current score page's time span. Every onset of the current page
// draws as a faint tick with a connector from its score position; ◀/▶ skip the
// selection between onsets, and a score note-click selects its onset.
//
// Standard since 0.103.0: the entry shows for any alignment with a score. The
// prewarm (the fix layout and the engine's runtime) runs when the chooser
// opens; ?fixMode opts in to running it at load idle instead.
//
// Increment 2 built the SCREEN — inspection, selection, paging, and the
// correction-engine bootstrap (ref-audio decode + the worker's fix_begin).
// Increment 3 adds THE LOOP on top of it:
//   - the ORIENTATION slice: L/R audition playback (left = the real reference
//     recording, right = the score synth rendered through the CURRENT
//     corrected map, sample-locked — §13 ruling 2's construction, live), a
//     playback-following sounding-onset highlight, and seek-to-selected-note;
//   - the EDIT gestures: dragging a strip tick lays a hard anchor
//     (auto-realign of the flanking segments on release via the worker's
//     fix_realign, then auto-replay from just before the previous anchor),
//     and Enter APPROVEs the selected onset as a zero-drag anchor;
//   - GLOBAL undo: fix-anchor entries ride listen.js's unified stack with
//     snapshot semantics (before/after values stored — undo and redo never
//     need the alignment worker).
//
// Entry is gated by the item-T guard (plan §14 D1): the header's Verovio
// stamps must be compatible with the live toolkit, and a freshly rendered
// MIDI's event quarters must match the stored score_onset exactly — anchors
// laid on a skewed quarters basis are poisoned data, so a mismatch refuses
// entry with an error naming the stamp. A small mismatch from an edited score
// (every event still recognisably itself, or events added or removed around
// ones that are: engine/score-rebase.js) is offered as a re-base onto the
// current score instead.

import {
  tk,
  scoreAlignment,
  loadedAlignmentJSON,
  alignmentGrids,
  waveformPeaks,
  wavesurfers,
  fileBlobs,
  timemap,
  SYNTH_MEI_KEY,
  getReferenceAudioIx,
  getMeiXml,
  getMeiDOM,
  resolveAudioUrl,
  pushFixUndoEntry,
  refreshSynthAlignmentGrid,
  adoptRebasedSynthTables,
  refreshRecordingGrid,
  parseCssColor,
  bumpChangeCounter,
  updateDirtyState,
} from "./listen.js";
import {
  verifyQuarters,
  createCorrections,
  findAnchor,
  findGap,
  neighbourAnchors,
  setAnchor,
  setGap,
  removeGap,
  syncGapTimes,
  applySegment,
  applyAnchorValue,
  targetAnchors,
  targetSlot,
  hasTargetAnchors,
  findTargetAnchor,
  neighbourTargetAnchors,
  setTargetAnchor,
  applyGridSegment,
  applyTargetAnchorValue,
  rasterAfter,
  rasterBefore,
  anchorExactEdits,
  REF_T_EPS,
  addRefTick,
  removeRefTick,
  serialize as serializeCorrections,
  deserialize as deserializeCorrections,
} from "./engine/correction-model.js";
import { constantTempoTimes } from "./engine/distribute.js";
import {
  getLoop,
  activeLoop,
  setLoop,
  clearLoop,
  onLoopChange,
  isLoopGrowing,
  loopState,
  startGrowing,
  growTo,
  seekWhileGrowing,
  finishGrowing,
} from "./engine/loop-region.js";
import { loopIconSvg } from "./engine/loop-view.js";
import { parseMidi, tickToSec } from "./engine/mei-synth.js";
import {
  planRebase,
  planEventRebase,
  rebaseScoreTable,
  rebaseScoreTableByMap,
  rebaseAnchorQuarters,
  rebaseAudioAnchorQuarters,
  remapAnchors,
  remapGaps,
  remapAudioAnchors,
  meiSha256,
} from "./engine/score-rebase.js";
import { updateTransportIcons } from "./engine/transport.js";
import { drawRuler } from "./engine/time-axis.js";
import { meiSections } from "./engine/mei-sections.js";
import { alignWorkerUrl, createAlignWorker } from "./engine/align-worker-source.js";
import { confirmDialog } from "./annotation/ui-common.js";
import { recastAnnotationsToAlignment } from "./annotation/index.js";
import * as v6UiState from "./annotation/ui-state.js";
import WaveSurfer from "../vendor/wavesurfer.esm.js";

// ---------------------------------------------------------------------------
// Tunables (deliberately module constants, not options — measure, then tune).
// ---------------------------------------------------------------------------

/** Verovio scale for the page-fit render. Revisit if orchestral systems are
 *  illegible at pane-fit (plan §14 flags the page-turn model for that case). */
const FIX_SCALE = 40;
/** Strip viewport padding around the page's time span: at least this many
 *  seconds, or this fraction of the span, whichever is larger. */
const STRIP_PAD_SEC = 1.5;
const STRIP_PAD_FRAC = 0.08;
/** How far past the neighbouring pages' nearest ticks the strip window reaches. */
const STRIP_NEIGHBOUR_SEC = 0.25;
/** Tick hit radius for selecting an onset by clicking the strip (CSS px). */
const TICK_HIT_PX = 8;
/** Half the hit box around an anchored tick's 7 px base square (a click there unanchors). */
const ANCHOR_GLYPH_HIT_PX = 6;
/** Peak count for strip peaks derived from the bootstrap's decoded samples. */
const STRIP_PEAK_COUNT = 8000;
/** The aligner's sample rate — fix_begin expects ref samples at this rate. */
const FIX_SR = 22050;
/** The granular time-stretch worklet behind the nav's speed slider. */
const FIX_STRETCH_WORKLET_URL = "/static/js/fix-stretch-worklet.js";
/**
 * The audition's minimum SOUNDING length, the renderer's alone — it never
 * touches ref_offset. Alignment data legitimately holds very short notes
 * (11.6% of the Fledermaus HQ corpus is under 70 ms, 2.3% under 20 ms, the
 * shortest 0.6 ms: tremolo strokes, grace notes, collapsed offsets), and a
 * correction can shrink a note to the gap it was dropped into. Rendered at
 * their true length those notes are inaudible, and silence is the worst
 * possible symptom for a data problem: it reads as the tool ignoring the fix.
 * A floored note is heard as a short click — the problem stays audible AS a
 * problem, while the commit log and the degenerate canary name it.
 *
 * The floor is bounded by the gap to the next onset, because it is only the
 * ISOLATED short note that goes missing. 96% of that corpus's sub-70 ms notes
 * have their next onset within 70 ms (median 15 ms) — tremolo strokes and fast
 * runs — and lengthening each of those would smear the passage into a cluster
 * chord while fixing nothing: their neighbours already sound around them.
 */
const MIN_SOUND_SEC = 0.07;

/** Seek-to-selected-note lands the playhead this far before the onset. */
const SEEK_PREROLL_SEC = 0.5;
/** Auto-replay after a fix starts this far before the previous anchor. */
const REPLAY_PREROLL_SEC = 0.5;
/** ...but never more than this before the fix itself. The previous anchor can
 *  be a page away when anchoring into virgin territory, and the replay's
 *  principled start (the whole invalidated span) is then unusable — this is
 *  the ceiling that makes it predictable. */
const MAX_RUNUP_SEC = 2;
/** A mousedown that travels less than this is a tick CLICK, not a drag. */
const DRAG_THRESHOLD_PX = 3;
/**
 * The playhead BRACKET: two filled arrowheads marking the position from
 * either side of the waveform, with no line drawn across it. A vertical line
 * is the alignment tick's own shape, and the two read as one another on a
 * screen whose whole job is judging instants. Two opposed marks also read
 * more precisely than one — the eye interpolates the line between them.
 *
 * The TOP arrowhead sits just inside the strip's top edge rather than above
 * it: every onset group's score connector terminates exactly at the strip
 * top, so above the strip is the busiest region on the screen. The bottom
 * edge is clear, and the waveform stops short of it (`--fix-strip-gutter`)
 * so the lower arrowhead sits outside the waveform entirely.
 *
 * Shape vocabulary, which does more disambiguating work than colour:
 * hairline = alignment tick, filled triangle = playhead. That is also why
 * the selected tick's own cap is a bar, not the triangle it used to be.
 */
const PH_ARROW_HALF_W = 5.5;
const PH_ARROW_H = 8;
/** Keyboard nudge steps (the app's marker-nudge convention: Shift = coarse,
 *  Shift+Alt = fine). Nudges accumulate while any nudge key is held and
 *  commit as ONE anchor on full release — the keyup that leaves no nudge key
 *  down (per-keystroke realigns would spam worker and undo stack, and a
 *  quiet-period timer cut in while the user was still adjusting). */
const NUDGE_COARSE_SEC = 0.1;
const NUDGE_FINE_SEC = 0.02;
/** Arrow keys physically down right now (modifier state rides each keyup). */
const _heldArrows = new Set();
/** Anchor times clamp this far inside the neighbouring anchors' times. */
const ANCHOR_EPS_SEC = 0.01;
/** ...and this far past a raster sample an anchored previous tick holds. */
const KEPT_SAMPLE_EPS_SEC = 0.001;

// The v2 lanes (plan §14 Layout Q2): the strip is a LANE STACK under the
// waveform's one time→x mapping. The worker computes both lanes from the
// resident reference audio AFTER fix_ready, so arming never waits for them.
/** Lane resolution: samples per column at FIX_SR (~23 ms). */
const LANE_HOP = 512;
/** The onset curve's moving-average width in frames (1 = none). */
const ONSET_SMOOTH = 5;
/**
 * The onset detector's settings, from the correction screen's menu (UI note
 * 6, ruled 2026-11-11; the 0.126.0 trial's ?onsetHop / ?onsetSmooth are gone):
 * the onset curve's hop (128 | 256 | 512) and moving-average width (odd,
 * 1–9). The shipped 512 / 5 put piano onsets ~25 ms late; 256 / 1 ~1 ms, and
 * on Fledermaus it finds 73 % of the score's onsets within 100 ms against
 * 28 %, at 85 % precision against 97 %. Sticky for the page, like the
 * spectrogram's settings; a score-less file's saved record sets it on load.
 */
let _onsetSettings = { hop: LANE_HOP, smooth: ONSET_SMOOTH };
const ONSET_HOPS = [128, 256, 512];
const ONSET_SMOOTHS = [1, 3, 5, 7, 9];
function _onsetCfg() {
  return _onsetSettings;
}
/** The detector a score-less session's FREE ticks were made with, when not
 *  the shipped one: saved as header.corrections.refTickDetector so a reopened
 *  session detects the same free ticks again. Anchored and added ticks do not
 *  depend on it (_buildRefTickTable keeps them whatever the detector). null =
 *  the shipped LANE_HOP / ONSET_SMOOTH. */
let _refTickDetector = null;
function _validDetector(d) {
  return d && ONSET_HOPS.includes(d.hop) && ONSET_SMOOTHS.includes(d.smooth)
    ? { hop: d.hop, smooth: d.smooth }
    : null;
}
/**
 * The score refill's method (0.145.0; the worker's fix_realign_segment):
 * 'shift' keeps the stored alignment and takes the anchors' corrections,
 * fading over about a second; 'dlnco' re-runs the banded DTW with the onset
 * cost of the 0.143.0 score fine pass; 'chroma' is the DTW of 0.144 and
 * before. 'auto' picks by the alignment's header.scoreAligner: shift where the
 * wizard's fine pass made the table, dlnco on older tables. Measured against
 * 2,115 human anchors on 2026-11-19 (working-docs tools/refill-onsets-
 * 2026-11-19): on a fine-pass table chroma made it worse around every anchor.
 * Sticky for the page, like the onset detector; the methods a session used are
 * saved as header.corrections.refill.
 */
const REFILL_CHOICES = ["auto", "shift", "dlnco", "chroma"];
const REFILL_STORE_KEY = "listenHere_fixRefill";
const REFILL_SHIFT_TAU_SEC = 1; // = the worker's FIX_SHIFT_TAU_SEC, for the record
let _refillChoice = (() => {
  try {
    const v = localStorage.getItem(REFILL_STORE_KEY);
    return REFILL_CHOICES.includes(v) ? v : "auto";
  } catch (_) {
    return "auto";
  }
})();
/** The methods this session's score refills ran with (for the record). */
let _refillMethodsUsed = new Set();
/** What 'auto' means for the loaded alignment. */
function _autoRefillMethod() {
  const m = loadedAlignmentJSON?.header?.scoreAligner?.method;
  return m === "chroma-dtw+dlnco-fine" ? "shift" : "dlnco";
}
function _refillMethod() {
  return _refillChoice === "auto" ? _autoRefillMethod() : _refillChoice;
}
/** Score-less ticks: detected with the menu's settings, which the record of
 *  the session being detected for then names. */
function _refTickCfg() {
  const cfg = _onsetCfg();
  const shipped = cfg.hop === LANE_HOP && cfg.smooth === ONSET_SMOOTH;
  _refTickDetector = shipped ? null : { ...cfg };
  return { ...cfg };
}
const LANE_N_MELS = 64;
/** The onset curve is drawn relative to its running maximum over ±this many
 *  seconds (floored), so a quiet passage's onsets read at full height. */
const LANE_NORM_WIN_SEC = 2;
const LANE_NORM_FLOOR = 0.05;
/** Below this fraction of the mel range the spectrogram fades to transparent,
 *  so the theme's ground shows through the quiet parts on any theme. */
const LANE_ALPHA_KNEE = 0.25;
/** Detected onsets hang from the onset lane's top as marks this tall. */
const LANE_PEAK_MARK_H = 5;
/** Snap-to-onset: a dragged tick within this many px of a detected onset lands
 *  on it (Alt while dragging bypasses; the nav checkbox is the sticky switch). */
const SNAP_RADIUS_PX = 8;
/** "Move to nearest onset" (S) looks this far either side of each onset. */
const SNAP_CMD_RADIUS_SEC = 0.25;
/** Resizing: a lane keeps at least this much, and the score pane SCORE_MIN_PX. */
const LANE_MIN_PX = 12;
const SCORE_MIN_PX = 160;
/** Score zoom: + / − step, and the range, in percent of the page-fit size. */
const SCORE_ZOOM_STEP = 25;
const SCORE_ZOOM_MIN = 25;
// 800 %: a score pane squeezed small under tall lanes (the user, 2026-12-01).
// The widest continuous system stays far inside the browsers' element-size
// limits: Fledermaus at the widest stretch, 800 %, about 1.25 million px.
const SCORE_ZOOM_MAX = 800;
/** Auto-scroll keeps the selected notes this far inside the scroller's edges. */
const SCORE_SCROLL_MARGIN_PX = 24;
/** A detected onset within this much of an existing anchor is CLAIMED: it
 *  attracts no other mark (drag magnet and S alike). */
const OCCUPIED_EPS_SEC = 0.02;
/** Dispersal (S on several marks): two moved marks may not land closer than
 *  this fraction of their score-implied interval at the local tempo… */
const DISPERSE_ALPHA = 0.5;
/** …never closer than this; a mild penalty for tempo deviation; and the cost
 *  of leaving a mark to the realign instead (a move within the radius, which
 *  costs < 1, is always preferred to that). */
const DISPERSE_MIN_GAP_SEC = 0.03;
const DISPERSE_KAPPA = 0.25;
const DISPERSE_NONE_COST = 1.0;

/** Quantised quarter key — the 1e-6 rounding every quarters consumer uses. */
const qKey = (q) => Math.round(q * 1e6);

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

/** The active fix session, or null. One at a time by construction. */
let _fix = null;
/** The last entry refusal message (test surface; cleared per attempt). */
let _lastRefusal = null;
/** The last re-base offer: { offered, accepted, plan } (test surface; cleared
 *  per attempt). */
let _lastRebase = null;
/** The live MEI text's SHA-256, cached per text: { text, sha }. */
let _meiShaCache = { text: null, sha: null };
/** The correction worker. Outlives a fix session (Pyodide is expensive to
 *  boot), disposed of its audio state on exit, terminated on piece reset. */
let _worker = null;
let _workerFactory = null; // the test factory _worker came from, or null
let _workerHasSession = false;
/**
 * Piece-derived state that outlives a fix session: the guard's fresh event
 * table, the onset groups, and the page model + SVG cache for the current
 * pane size. Built by the load-idle prewarm (or by the first entry) so that
 * entering fix mode costs milliseconds, not the measured ~2 s of Verovio
 * layout + page attribution on an orchestral score. Invalidated whenever a
 * piece (re)loads.
 */
let _derived = null;
let _prewarmTimer = null;
/** How the last entry went (test + telemetry surface). */
let _lastEntry = { usedPrewarm: false, spinnerShown: false, ms: 0 };
/**
 * Piece-scoped correction state (plan §14 cluster B): the anchor/gap model
 * and the as-loaded ref tables for Revert (captured lazily at the first
 * commit). All of it outlives a fix-mode exit and dies with the piece
 * (fixModePrewarm resets it per load).
 */
let _corrections = createCorrections();
let _pristine = null; // { on: number[], off: number[] } — as-loaded ref tables
/** Recordings whose grids an audio-to-audio session changed and the main
 *  view has not redrawn yet (cluster C: once, at exit). */
const _dirtyGridFiles = new Set();
/** Base-alignment provenance for header.corrections (item-T's data). */
let _correctionsBase = null;
/** The as-loaded correction record, for Revert and dirtiness (JSON of
 *  {a: anchors, g: gaps}; "no record" is the empty pair, not null). */
let _loadedCorrectionsJson = JSON.stringify({ a: [], g: [], u: {}, r: [] });
/** The one in-flight fix_realign request, or null (the worker is serial). */
let _pendingRealign = null;
/** Bumped on every change to the correction record or the tables it governs;
 *  exit compares it with the entry value to decide the main-view recompute
 *  (plan §14 cluster C: once, via the corrected-tables path). */
let _correctionsEpoch = 0;
/** The gap band's diagonal hatch, cached per tick colour. */
let _hatch = null;
/** The last off-screen undo/redo announcement (test surface). */
let _lastAnnounce = null;
let _announceTimer = null;
/** Audition L/R balance, −1 (recording only) … +1 (synth only); 0 = even.
 *  A listening-ergonomics preference, so it survives sessions and pieces. */
let _audBalance = 0;
/** What the audition's second channel carries: "synth" (score-less, the
 *  warped reference) or "clicks" — one click on every tick, heard with the
 *  recording in both ears (UI note 5, ruled 2026-11-11). Like the balance, a
 *  listening preference that survives sessions and pieces. */
let _earMode = "synth";
/** Clicks mode's mix, −1 (the recording only) … +1 (the clicks only). */
let _clickMix = 0;
/** A remembered switch (localStorage), or `dflt` when unset or unavailable. */
function _prefBool(key, dflt) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? dflt : v === "true";
  } catch (_) {
    return dflt;
  }
}

function _savePrefBool(key, on) {
  try {
    localStorage.setItem(key, String(on));
  } catch (_) {}
}

/** Page-only playback: the audition stops at the current page's boundary
 *  instead of turning it. Offered as its inverse, "Auto-page" (on by
 *  default), and remembered across reloads (user, 2026-11-04). */
let _pageOnly = !_prefBool("fix-auto-page", true);
/** How far playback runs on past the page end when the page does not turn
 *  (Auto-page off, or a held playback): context to hear, without the score
 *  flipping (student usability feedback, ruled 2026-11-30). Remembered. The
 *  default is a quarter of a typical page: Fledermaus's 61 pages last 7.6 s
 *  at the median, 5.3 s at the 10th percentile, 3.7 s at the shortest. */
const RUN_ON_CHOICES = [0, 1, 2, 5];
let _runOnSec = (() => {
  try {
    const v = Number(localStorage.getItem("fix-run-on"));
    return localStorage.getItem("fix-run-on") !== null && RUN_ON_CHOICES.includes(v) ? v : 2;
  } catch (_) {
    return 2;
  }
})();
/**
 * The score's view (student usability feedback, item 8, ruled 2026-12-01):
 * "page" is one system per page, as ever; "scroll" is the CONTINUOUS score,
 * the whole piece as one system (Verovio breaks "none") that scrolls with a
 * strip at a FIXED time scale, the playhead held at the middle. An additional
 * view; the page view stays the default. Score-less sessions have no score to
 * lay out and stay on pages. Remembered.
 */
let _viewMode = "page";
const VIEW_MODES = ["page", "scroll"];
/** The continuous score's horizontal stretch: Verovio's spacingLinear. Its
 *  own default (0.25) packs the one system about 2.5 times tighter than the
 *  page view, whose encoded breaks justify some seven measures across the
 *  page (measured on Fledermaus, 2026-12-01). Remembered. */
const CONT_SPACING_CHOICES = [0.25, 0.5, 0.75, 1]; // Verovio's own range ends at 1
let _contSpacing = 0.75;
/** The continuous strip's time scale, in seconds per strip width; null
 *  matches the score (its median pixels per second), so the connectors stand
 *  near upright. Remembered. */
const CONT_SEC_CHOICES = [5, 10, 20, 30];
let _contSecPerView = null;
/** How the continuous view follows playback. "scroll": the playhead stands at
 *  the middle and the score passes under it. "page": the view stands still
 *  while the playhead crosses it, then glides one step on, the last whole bar
 *  becoming the first (the user, 2026-12-01; both "test and iterate").
 *  Remembered. */
const CONT_FOLLOW_MODES = ["scroll", "page"];
let _contFollow = "scroll";
/** Fit-to-height never draws the score larger than this many pixels per
 *  layout unit: the page view's own largest (a page fills the pane's width at
 *  exactly 1). Without it a two-staff score fills the pane's height with
 *  giant notes (ruled 2026-12-01). */
const CONT_MAX_SCALE = 1;
/** Seconds of view kept clear on either side of a selection before the view
 *  moves to it, as a fraction of the view. */
const CONT_EDGE_FRAC = 0.08;
/** How long the view takes to glide to a new place (a step, a jump, the
 *  follower catching up): quick, but never a cut. */
const CONT_GLIDE_MS = 320;
/** A step with no whole bar to carry over moves this much of a view. */
const CONT_STEP_FALLBACK = 0.85;
/** Keep the selected onset's notes in view: a score zoomed past its pane is
 *  scrolled so the onset's highest note shows (and the rest, where it fits) —
 *  in the page view sideways too. Off, the score stays where the hand left
 *  it. Both views; remembered (user, 2026-12-01). */
let _noteFollow = true;
/** The continuous view's up-and-down move to an onset's notes: short, so it
 *  reads as one motion with the score passing sideways. */
const NOTE_FOLLOW_MS = 180;
/** Suppress the AUTO-replay after a commit — offered as its inverse,
 *  "Auto-replay" (on by default), remembered like Auto-page. The commit
 *  itself always happens: it is being dragged back through the span that
 *  gets in the way in a tight cluster, not the anchoring. A sticky mode
 *  rather than a held modifier, because the nudge already owns Shift and
 *  Shift+Alt and commits on the keyup that leaves no nudge key down. */
let _replaySuppressed = !_prefBool("fix-auto-replay", true);
/** The v2 lanes and snap-to-onset: sticky across fix sessions, like the two
 *  above. The lane switches also size the strip (see _stripClassName). */
let _laneSpec = true;
let _laneOnset = true;
/** The recording's waveform lane (sticky). Off COLLAPSES it to zero height
 *  rather than hiding it: its WaveSurfer is the strip's zoom + scroll, the one
 *  time→x mapping every lane and tick reads, so it must keep its width. The
 *  strip keeps its height, and the other lanes take the room (student
 *  usability feedback, 2026-11-30). */
let _laneWave = true;
/** The score-less reference pane's lanes (sticky; all three on by default,
 *  user 2026-11-04). All three off hides the pane: the strip takes the height. */
let _refLaneOn = { wave: true, spec: true, onset: true };
/** What a plain click off a tick does on the reference pane: "seek" or
 *  "add" a tick (sticky; Shift+click adds either way — user, 2026-11-04). */
let _refClickMode = "seek";
/** An added tick snaps (Magnet on, no Alt) to the strongest local peak of the
 *  reference's onset curve within this many seconds of the click... */
const REF_ADD_SNAP_SEC = 0.06;
/** ...and a click that would land within this of an existing tick selects
 *  that tick instead (the detector's own minimum spacing). */
const REF_ADD_MIN_GAP_SEC = 0.05;
let _snapOnsets = true;
/** Spectrogram configuration (sticky): FFT size, window, overlap, mel bands. */
let _specCfg = {
  nFft: 2048,
  window: "hann",
  overlap: 0.75,
  nMels: 64,
  scale: "mel", // mel | log | linear
  labels: false, // Hz labels on the lane's left edge (display only)
};
/** Score zoom (sticky): fit | width | height | pct (percent of the fit). */
let _scoreZoom = { mode: "fit", pct: 100 };
/** What a snap lands on: the detected onset ("flux") or the perceived attack. */
let _snapTarget = "flux";
/**
 * Re-alignment after a fix (Werner Goebl's feedback, 2026-09-29). NOTHING
 * BEHIND A FIX IS RE-ALIGNED: a fix never refills the span before it. Forward,
 * the onsets behind it keep their values and only the previous notes' offsets
 * follow, linearly — except the ticks a BACKWARD drag bends back with it
 * (Bend, a one-sided Gaussian) or pushes along when it comes within
 * PUSH_BUFFER_SEC of them (the user's rulings, 2026-10-21 and 2026-10-27;
 * never an anchored tick). The refill runs AHEAD, to the next anchor or the HORIZON
 * (Reach), whichever comes first; the note at the horizon keeps its current
 * time as the refill's corner (unsaved). Measured on the HQ corpus before the
 * rule: an unbounded refill ran to the piece end at a ~96 ms hop and moved
 * ~99 % of all later events. Both settings sticky, like the ones above.
 */
let _autoRealign = true;
let _horizonSec = 30;
/** The horizon select's choices, seconds of the strip's audio (∞ = up to the
 *  next anchor or the end of the aligned music, the pre-2026-09-29 reach). */
const HORIZON_CHOICES = [10, 30, 60, 120, Infinity];
/** The Bend's width σ, seconds of the strip's audio (0 = off: only the ticks
 *  a backward drag would collide with are pushed). Sticky. */
let _bendSec = 0.6;
/** Its choices: off, then the legacy marker drag's Narrow / Medium / Wide
 *  (10 / 30 / 90 grid steps of 20 ms), and a wide one. */
const BEND_CHOICES = [0, 0.2, 0.6, 1.8, 5];
/** Whether a move (drag, nudge, S) anchors its tick. Off: the tick keeps its
 *  new time but stays free, so a later fix may move it again; a tick already
 *  anchored keeps its anchor, moved. Sticky. */
let _autoAnchor = true;
/** A user-resized strip (px) and lane weights; null = the CSS defaults. Both
 *  sticky, and both part of what the prewarm probe must reproduce. */
let _stripHeightPx = null;
let _laneWeights = null;
/** The score-less reference pane's lane weights, sticky like the strip's. */
let _refLaneWeights = null;
/** Score-less sessions keep their own strip height: there the strip shares
 *  the pane 50/50 with the reference, not 15 % with a score. */
let _scorelessStripHeightPx = null;

/** The sticky strip height of the session kind that is open. */
function _stripH() {
  return _fix?.scoreless ? _scorelessStripHeightPx : _stripHeightPx;
}

function _setStripH(px) {
  if (_fix?.scoreless) _scorelessStripHeightPx = px;
  else _stripHeightPx = px;
}

// ---------------------------------------------------------------------------
// Remembered settings (student usability feedback, ruled 2026-11-30): every
// sticky setting above survives a reload, in ONE localStorage entry, written
// whenever it changes (_savePrefsIfChanged, from each redraw and at pagehide).
// Playback speed is deliberately left out: a page that opens slowed down
// surprises. Four settings predate this and keep their own keys (Auto-page,
// Auto-replay, Run-on, Refill); Reset settings clears those too.
// ---------------------------------------------------------------------------

const PREFS_KEY = "listenHere_fixPrefs";
const PREFS_VERSION = 1;
const _isBool = (v) => typeof v === "boolean";
const _inRange = (lo, hi) => (v) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const _oneOf = (list) => (v) => list.includes(v);
const _pxOrNull = (v) => v === null || _inRange(40, 4000)(v);
const _weightsOrNull = (v) =>
  v === null ||
  (v && typeof v === "object" && ["wave", "spec", "onset"].every((k) => _inRange(0, 1000)(v[k])));
/** Each remembered setting: its name, how to read it, how to set it, and what
 *  a stored value must look like to be taken (anything else keeps the default). */
const PREF_FIELDS = [
  ["balance", () => _audBalance, (v) => (_audBalance = v), _inRange(-1, 1)],
  ["earMode", () => _earMode, (v) => (_earMode = v), _oneOf(["synth", "clicks"])],
  ["clickMix", () => _clickMix, (v) => (_clickMix = v), _inRange(-1, 1)],
  ["laneWave", () => _laneWave, (v) => (_laneWave = v), _isBool],
  ["laneSpec", () => _laneSpec, (v) => (_laneSpec = v), _isBool],
  ["laneOnset", () => _laneOnset, (v) => (_laneOnset = v), _isBool],
  [
    "refLaneOn",
    () => ({ ..._refLaneOn }),
    (v) => (_refLaneOn = { wave: v.wave, spec: v.spec, onset: v.onset }),
    (v) => v && ["wave", "spec", "onset"].every((k) => _isBool(v[k])),
  ],
  ["refClickMode", () => _refClickMode, (v) => (_refClickMode = v), _oneOf(["seek", "add"])],
  ["snapOnsets", () => _snapOnsets, (v) => (_snapOnsets = v), _isBool],
  ["snapTarget", () => _snapTarget, (v) => (_snapTarget = v), _oneOf(["flux", "perceived"])],
  [
    "specCfg",
    () => ({ ..._specCfg }),
    (v) => (_specCfg = { ..._specCfg, ...v }),
    (v) =>
      v &&
      [512, 1024, 2048, 4096].includes(v.nFft) &&
      ["hann", "hamming", "blackman", "rect"].includes(v.window) &&
      [0.5, 0.75, 0.875].includes(v.overlap) &&
      [32, 64, 96, 128].includes(v.nMels) &&
      ["mel", "log", "linear"].includes(v.scale) &&
      _isBool(v.labels),
  ],
  [
    "onset",
    () => ({ ..._onsetSettings }),
    (v) => (_onsetSettings = { hop: v.hop, smooth: v.smooth }),
    (v) => !!_validDetector(v),
  ],
  [
    "scoreZoom",
    () => ({ ..._scoreZoom }),
    (v) => (_scoreZoom = { mode: v.mode, pct: v.pct }),
    (v) => v && ["fit", "width", "pct"].includes(v.mode) && _inRange(SCORE_ZOOM_MIN, SCORE_ZOOM_MAX)(v.pct),
  ],
  ["autoRealign", () => _autoRealign, (v) => (_autoRealign = v), _isBool],
  // JSON has no Infinity: the "to next anchor" reach is stored as null.
  [
    "horizonSec",
    () => (Number.isFinite(_horizonSec) ? _horizonSec : null),
    (v) => (_horizonSec = v === null ? Infinity : v),
    (v) => (v === null ? true : HORIZON_CHOICES.includes(v)),
  ],
  ["bendSec", () => _bendSec, (v) => (_bendSec = v), _oneOf(BEND_CHOICES)],
  ["autoAnchor", () => _autoAnchor, (v) => (_autoAnchor = v), _isBool],
  ["stripHeightPx", () => _stripHeightPx, (v) => (_stripHeightPx = v), _pxOrNull],
  ["scorelessStripHeightPx", () => _scorelessStripHeightPx, (v) => (_scorelessStripHeightPx = v), _pxOrNull],
  ["laneWeights", () => (_laneWeights ? { ..._laneWeights } : null), (v) => (_laneWeights = v && { ...v }), _weightsOrNull],
  ["refLaneWeights", () => (_refLaneWeights ? { ..._refLaneWeights } : null), (v) => (_refLaneWeights = v && { ...v }), _weightsOrNull],
  ["viewMode", () => _viewMode, (v) => (_viewMode = v), _oneOf(VIEW_MODES)],
  ["contSpacing", () => _contSpacing, (v) => (_contSpacing = v), _oneOf(CONT_SPACING_CHOICES)],
  ["noteFollow", () => _noteFollow, (v) => (_noteFollow = v), _isBool],
  ["contFollow", () => _contFollow, (v) => (_contFollow = v), _oneOf(CONT_FOLLOW_MODES)],
  [
    "contSecPerView",
    () => _contSecPerView,
    (v) => (_contSecPerView = v),
    (v) => v === null || CONT_SEC_CHOICES.includes(v),
  ],
];

function _prefsSnapshot() {
  const out = { v: PREFS_VERSION };
  for (const [k, get] of PREF_FIELDS) out[k] = get();
  return out;
}

/** Take each stored value that passes its check; the rest keep the default.
 *  Returns how many were taken (test surface). */
function _applyPrefs(obj) {
  let taken = 0;
  if (!obj || typeof obj !== "object") return taken;
  for (const [k, , set, valid] of PREF_FIELDS) {
    if (!(k in obj)) continue;
    let ok = false;
    try {
      ok = !!valid(obj[k]);
    } catch (_) {}
    if (ok) {
      set(obj[k]);
      taken++;
    }
  }
  return taken;
}

/** The defaults, captured before anything stored is applied (Reset's target). */
const _PREF_DEFAULTS = _prefsSnapshot();
let _prefsSaved = null; // the JSON last written (or read), so unchanged frames write nothing
let _prefsTaken = 0;
(() => {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw === null) return;
    _prefsSaved = raw;
    const obj = JSON.parse(raw);
    if (obj?.v === PREFS_VERSION) _prefsTaken = _applyPrefs(obj);
  } catch (_) {}
})();

function _savePrefsIfChanged() {
  try {
    const json = JSON.stringify(_prefsSnapshot());
    if (json === _prefsSaved) return;
    localStorage.setItem(PREFS_KEY, json);
    _prefsSaved = json;
  } catch (_) {}
}
try {
  window.addEventListener("pagehide", () => _savePrefsIfChanged());
} catch (_) {}

/** The settings' own older keys, cleared by Reset with the entry above. */
const PREF_OWN_KEYS = ["fix-auto-page", "fix-auto-replay", "fix-run-on", REFILL_STORE_KEY];

/**
 * Reset settings: every remembered setting back to its default, the stored
 * copies removed (collapsed fieldsets included), and the open session reopened
 * on the same entry and page so the screen is built afresh from the defaults.
 * Refused while fixes wait for Re-align: closing would refill them first.
 */
async function _resetPrefs() {
  const f = _fix;
  if (!f) return false;
  if (f.pending.length) {
    _announce("Re-align the pending fixes first: reopening the screen would refill them.");
    return false;
  }
  const { entryFile, page } = f;
  const selIx = f.selGroupIx;
  try {
    localStorage.removeItem(PREFS_KEY);
    for (const k of PREF_OWN_KEYS) localStorage.removeItem(k);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith("fieldset-collapsed-fix-")) localStorage.removeItem(k);
    }
  } catch (_) {}
  _applyPrefs(_PREF_DEFAULTS);
  _pageOnly = false;
  _replaySuppressed = false;
  _runOnSec = 2;
  _refillChoice = "auto";
  _prefsSaved = null;
  exitFixMode();
  await enterFixMode(entryFile);
  const g = _fix;
  if (!g) return false;
  if (g.page !== page) _gotoPage(page);
  if (g.groups[selIx]) _select(selIx, { seek: false });
  _savePrefsIfChanged();
  _announce("Correction settings reset to their defaults.");
  g.lastReset = { at: Date.now() }; // test surface
  return true;
}
/** A running "move to nearest onset" batch: its commits collect into ONE
 *  history entry and replay once at the end. */
let _batch = null;
/** The last committed fix's replay span, so R can replay it on demand. */
let _lastReplay = null;

// ---------------------------------------------------------------------------
// Entry affordance
// ---------------------------------------------------------------------------

let _paramChecked = null;
function _fixModeParamPresent() {
  if (_paramChecked === null) {
    _paramChecked = new URLSearchParams(window.location.search).has("fixMode");
  }
  return _paramChecked;
}

/**
 * Whether `name` can be the TARGET of an audio-to-audio session: it has a
 * grid on the reference raster (same length as the reference's own grid).
 */
function _targetGridUsable(name) {
  const rg = alignmentGrids?.[getReferenceAudioIx()];
  const tg = alignmentGrids?.[name];
  return (
    Array.isArray(rg) && Array.isArray(tg) && rg.length === tg.length && rg.length >= 2
  );
}

// ---------------------------------------------------------------------------
// The entry: ONE nav button opens the chooser (plan §14's "wizard-like
// entry", ruled 2026-08-30, shaped 2026-09-11). Step 1 is the score ↔
// reference correction; step 2, the recordings against the reference, stays
// LOCKED until step 1 has been opened this load — or the file already carries
// a score↔ref record — or the user says the score↔ref alignment is already
// good. The order is not pedantry: the right ear in an audio-to-audio session
// is the score synth through the COMPOSED map, so a score↔ref error would be
// heard as the recording's. The per-row buttons this replaces were the
// provisional entry of increments 2–5. A score-less alignment (a later
// iteration) will show step 2 alone.
// ---------------------------------------------------------------------------

/** Step 1 counts as reviewed this load: opened, carried in from the file's
 *  record, or explicitly skipped. Reset per load (fixModePrewarm). */
let _scoreRefReviewed = false;
/** The open chooser's overlay, or null. */
let _chooserEl = null;

/** A score-less alignment (no score table): its sessions are audio-to-audio
 *  only, ticked by the reference's own detected onsets (plan 2026-11-03). */
function _scoreless() {
  return !scoreAlignment?.score_onset?.length;
}

/** Whether the loaded alignment can be corrected here at all: with a score,
 *  the score tables and a reference grid; score-less, a reference grid and
 *  one recording with a grid on its raster. */
function _entryUsable() {
  if (_scoreless()) {
    return (
      Array.isArray(alignmentGrids?.[getReferenceAudioIx()]) &&
      _targetCandidates().some((k) => _targetGridUsable(k))
    );
  }
  return (
    !!scoreAlignment?.score_onset?.length &&
    !!scoreAlignment?.ref_onset?.length &&
    Array.isArray(alignmentGrids?.[getReferenceAudioIx()])
  );
}

/**
 * Show or hide the nav's "Correct alignment…" button for the loaded piece.
 * Called at the end of every completed load (fixModePrewarm). The button is
 * hidden in the template until a load shows it is usable.
 */
export function installFixEntry() {
  const btn = document.getElementById("fix-chooser-open");
  if (!btn) return;
  btn.hidden = !_entryUsable();
  if (!btn.dataset.fixWired) {
    btn.dataset.fixWired = "1";
    btn.addEventListener("click", () => _openChooser());
  }
}

/** Step 2's rows: every recording in the alignment but the reference and the synth. */
function _targetCandidates() {
  const ref = getReferenceAudioIx();
  return Object.keys(alignmentGrids || {}).filter((k) => k !== SYNTH_MEI_KEY && k !== ref);
}

function _openChooser() {
  if (_fix || _chooserEl || !_entryUsable()) return;
  // The prewarm starts here unless ?fixMode ran it at load: the seconds spent
  // reading the chooser hide its layout and the engine's boot, and a visitor
  // who never opens it pays nothing (the user's ruling, 2026-10-29).
  if (!_derived) {
    clearTimeout(_prewarmTimer);
    _schedulePrewarm(0, 20);
  }
  const overlay = document.createElement("div");
  overlay.className = "fix-chooser-overlay";
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) _closeChooser();
  });
  const card = document.createElement("div");
  card.className = "fix-chooser";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-labelledby", "fix-chooser-title");
  overlay.appendChild(card);
  // Escape closes; captured so listen.js's global handler never sees it.
  overlay._onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      _closeChooser();
    }
  };
  document.addEventListener("keydown", overlay._onKey, true);
  _chooserEl = overlay;
  document.body.appendChild(overlay);
  _renderChooser(card);
}

function _closeChooser() {
  const overlay = _chooserEl;
  if (!overlay) return;
  _chooserEl = null;
  document.removeEventListener("keydown", overlay._onKey, true);
  overlay.remove();
}

function _renderChooser(card) {
  const ref = getReferenceAudioIx();
  // Score-less, there is no step 1 to review: the recordings stand alone.
  const scoreless = _scoreless();
  const reviewed = scoreless || _scoreRefReviewed;
  const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  card.innerHTML = "";

  const head = document.createElement("div");
  head.className = "fix-chooser-head";
  const title = document.createElement("h2");
  title.id = "fix-chooser-title";
  title.textContent = "Correct alignment";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "fix-chooser-close";
  close.textContent = "✕";
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", () => _closeChooser());
  head.append(title, close);

  // Step 1: the score against the reference recording.
  const s1 = document.createElement("section");
  s1.className = "fix-chooser-step";
  s1.dataset.step = "1";
  const h1 = document.createElement("h3");
  h1.textContent = "1 · Score ↔ reference";
  const row1 = document.createElement("div");
  row1.className = "fix-chooser-row";
  const name1 = document.createElement("span");
  name1.className = "fix-chooser-name";
  name1.textContent = ref;
  const count1 = document.createElement("span");
  count1.className = "fix-chooser-count";
  const na = _corrections.anchors.length;
  const ng = _corrections.gaps.length;
  count1.textContent =
    na || ng
      ? `${plural(na, "anchor")}, ${plural(ng, "gap")}`
      : reviewed
        ? "reviewed, no anchors"
        : "not yet reviewed";
  const go1 = document.createElement("button");
  go1.type = "button";
  go1.id = "fix-chooser-open-ref";
  go1.className = "fix-chooser-go";
  go1.textContent = "Open";
  go1.title = "Correct the score's alignment to the reference recording";
  go1.addEventListener("click", () => {
    _closeChooser();
    enterFixMode(ref);
  });
  row1.append(name1, _chooserTotalSpan(), count1, go1);
  s1.append(h1, row1);

  // Step 2: each recording against the reference.
  const s2 = document.createElement("section");
  s2.className = "fix-chooser-step" + (reviewed ? "" : " fix-chooser-locked");
  s2.dataset.step = "2";
  const h2 = document.createElement("h3");
  h2.textContent = scoreless
    ? `Recordings against the reference (${ref})`
    : "2 · Recordings against the reference";
  s2.appendChild(h2);
  if (!reviewed) {
    const note = document.createElement("p");
    note.className = "fix-chooser-note";
    note.id = "fix-chooser-lock-note";
    note.textContent =
      "Review the score ↔ reference alignment first: in these sessions the right ear " +
      "plays the score through the reference, so a score error would be heard as the " +
      "recording's.";
    const skip = document.createElement("button");
    skip.type = "button";
    skip.id = "fix-chooser-skip";
    skip.className = "fix-chooser-skip";
    skip.textContent = "Skip — the score ↔ reference alignment is already good";
    skip.addEventListener("click", () => {
      _scoreRefReviewed = true;
      _renderChooser(card);
    });
    s2.append(note, skip);
  }
  const list = document.createElement("div");
  list.className = "fix-chooser-list";
  const candidates = _targetCandidates();
  for (const file of candidates) {
    const usable = _targetGridUsable(file);
    const row = document.createElement("div");
    row.className = "fix-chooser-row";
    row.dataset.file = file;
    const name = document.createElement("span");
    name.className = "fix-chooser-name";
    name.textContent = file;
    const count = document.createElement("span");
    count.className = "fix-chooser-count";
    const k = targetAnchors(_corrections, file).length;
    count.textContent = !usable
      ? "no grid on the reference raster"
      : k
        ? plural(k, "anchor")
        : "no anchors";
    const go = document.createElement("button");
    go.type = "button";
    go.className = "fix-chooser-go";
    go.textContent = "Open";
    go.disabled = !reviewed || !usable;
    go.title = !usable
      ? "This recording has no alignment grid on the reference raster"
      : !reviewed
        ? "Review the score ↔ reference alignment first, or skip it above"
        : `Correct ${file}'s alignment to the reference recording`;
    go.addEventListener("click", () => {
      _closeChooser();
      enterFixMode(file);
    });
    row.append(name, ...(usable ? [_chooserTotalSpan()] : []), count, go);
    list.appendChild(row);
  }
  if (!candidates.length) {
    const none = document.createElement("p");
    none.className = "fix-chooser-note";
    none.textContent = "No other recordings in this alignment.";
    list.appendChild(none);
  }
  s2.appendChild(list);

  // Revert lives here, not among the listening controls (ruling D3,
  // 2026-12-06). It drives the nav's own #revert-all-btn (kept hidden on its
  // shelf, borrowed into a session's Edits panel), so the enable state, the
  // confirm, and the revert itself stay in one place.
  const navRevert = document.getElementById("revert-all-btn");
  const foot = document.createElement("div");
  foot.className = "fix-chooser-foot";
  const revert = document.createElement("button");
  revert.type = "button";
  revert.id = "fix-chooser-revert";
  revert.className = "fix-chooser-revert";
  revert.textContent = "Revert to the alignment as loaded…";
  revert.disabled = !navRevert || navRevert.disabled;
  revert.title = revert.disabled
    ? "Nothing to revert: the alignment is as loaded"
    : "Undo every alignment correction and restore the markers as loaded";
  revert.addEventListener("click", () => {
    navRevert?.click(); // confirms first; synchronous
    _renderChooser(card); // the counts and this button's state follow
  });
  foot.appendChild(revert);

  if (scoreless) card.append(head, s2, foot);
  else card.append(head, s1, s2, foot);
  _fillChooserTotals();
}

/**
 * How many alignment markers (ticks) a session would show, anchored or not,
 * or null while that is not known yet. With a score it is the onset-group
 * count, the same for step 1 and every recording, known once the prewarm (or
 * an entry) has built the groups. Score-less it is the size of the tick
 * table (_refTickTable: the detected onsets, the added and anchored ticks),
 * known once an entry this load has had the worker detect them with the
 * menu's current settings.
 */
function _chooserTotal() {
  if (!_scoreless()) return _derived ? _derived.groups.length : null;
  const c = _refOnsetCache;
  const cfg = _onsetCfg();
  if (!c || c.file !== getReferenceAudioIx() || c.cfg !== `${cfg.hop}/${cfg.smooth}`) return null;
  return _refTickTable(c).table.peaks.length;
}

/** An empty slot for a row's marker total, filled by _fillChooserTotals. */
function _chooserTotalSpan() {
  const el = document.createElement("span");
  el.className = "fix-chooser-total";
  return el;
}

/** Fill the open chooser's marker totals: in place, so a prewarm that lands
 *  while the chooser is open shows its count without a re-render. Unknown,
 *  a row stays as it was. */
function _fillChooserTotals() {
  if (!_chooserEl) return;
  const n = _chooserTotal();
  const text = n == null ? "" : `${n.toLocaleString("en-US")} marker${n === 1 ? "" : "s"} ·`;
  for (const el of _chooserEl.querySelectorAll(".fix-chooser-total")) {
    el.textContent = text;
    el.hidden = n == null;
  }
}

// ---------------------------------------------------------------------------
// The item-T entry guard (plan §14 D1)
// ---------------------------------------------------------------------------

/**
 * Render a fresh MIDI from the loaded MEI and build the aligner's event table
 * from it: notes deduplicated per unique (start, end) tick pair, sorted by
 * that pair — the same construction as score_align and fix_begin. sOn/sOff
 * are the events' synth seconds over the same MIDI's tempo map (a re-base's
 * synth_onset/synth_offset).
 */
function _freshEventTable() {
  const midiB64 = tk.renderToMIDI();
  if (!midiB64) throw new Error("Verovio produced empty MIDI output");
  const bin = atob(midiB64);
  const midiBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) midiBytes[i] = bin.charCodeAt(i);
  const { tpq, tempoChanges, notes } = parseMidi(midiBytes);
  const seen = new Set();
  const events = [];
  for (const n of notes) {
    const k = n.s + ":" + n.e;
    if (!seen.has(k)) {
      seen.add(k);
      events.push(n);
    }
  }
  events.sort((a, b) => a.s - b.s || a.e - b.e);
  return {
    qOn: events.map((e) => e.s / tpq),
    qOff: events.map((e) => e.e / tpq),
    sOn: events.map((e) => tickToSec(e.s, tpq, tempoChanges)),
    sOff: events.map((e) => tickToSec(e.e, tpq, tempoChanges)),
    midiBytes,
  };
}

/** The live MEI's SHA-256 (null where Web Crypto is unavailable). */
async function _liveMeiSha256() {
  const text = getMeiXml();
  if (_meiShaCache.text !== text) {
    _meiShaCache = { text, sha: await meiSha256(text) };
  }
  return _meiShaCache.sha;
}

/** Whether the alignment's stamped MEI hash and the live one tell an edit. */
function _meiHashDiffers(header, liveSha) {
  return !!(header?.meiSha256 && liveSha && header.meiSha256 !== liveSha);
}

/** The stamp half of the guard: null when compatible, else the refusal text. */
function _stampCheck(header) {
  const opts = header?.verovioOptions || null;
  // Live semantics are expandNever (no expansion); an absent stamp means the
  // alignment predates Verovio 6 here, which also rendered without expansion.
  if (opts && (opts.expand || opts.expandAlways)) {
    return (
      "its score MIDI was rendered with Verovio expansion options " +
      `${JSON.stringify(opts)}, but this app renders without expansion ` +
      "(expandNever)"
    );
  }
  const live = typeof tk.getVersion === "function" ? tk.getVersion() : null;
  const stamped = header?.verovioVersion || null;
  if (stamped && live && stamped !== live) {
    return (
      `its score MIDI was rendered by Verovio ${stamped}, but this app ` +
      `runs Verovio ${live}`
    );
  }
  return null;
}

/**
 * Run the full entry guard. Returns { fresh, rebase }: the fresh event table,
 * and — when the stored quarters differ from it only as far as an edited
 * score can move the same events — the re-base plan to offer (else null).
 * Throws with the honest refusal message otherwise. `liveSha` is the live
 * MEI's SHA-256, which names the cause when the alignment stamped one too.
 */
function _entryGuard(liveSha = null) {
  if (!tk) throw new Error("the score renderer (Verovio) is unavailable");
  if (!getMeiXml()) throw new Error("the score MEI is not loaded");
  const header = loadedAlignmentJSON?.header;
  const stampProblem = _stampCheck(header);
  if (stampProblem) throw new Error(stampProblem);
  const fresh = _freshEventTable();
  // With the stamp matching the live toolkit (the stamp check passed), the
  // renderer is ruled out: the MEI itself changed, typically under a moving
  // URI such as a branch head. The MEI hash, where both sides have one, says
  // so outright.
  const editCauses =
    "a tempo mark over grace notes (Verovio times them in milliseconds, so " +
    "their positions in quarters follow the tempo), or an edited rhythm or tie";
  const stampNote = _meiHashDiffers(header, liveSha)
    ? "the score's MEI has changed since this alignment was made (its " +
      `SHA-256 differs from the one stamped then): ${editCauses}`
    : header?.meiSha256 && liveSha
      ? "the score's MEI is the one this alignment was made against (same " +
        "SHA-256), so the rendering differs for a reason this check cannot name"
      : header?.verovioVersion
        ? `Verovio is the same (${header.verovioVersion}) as when the ` +
          "alignment was made, so the score's encoding has changed since: " +
          editCauses
        : "the alignment carries no Verovio version stamp";
  const fmtQ = (q) => +q.toFixed(4);
  for (const [name, stored, freshQ] of [
    ["score_onset", scoreAlignment.score_onset, fresh.qOn],
    ["score_offset", scoreAlignment.score_offset, fresh.qOff],
  ]) {
    if (!Array.isArray(stored)) continue; // ancient JSONs may lack offsets
    const v = verifyQuarters(stored, freshQ);
    if (v.ok) continue;
    const plan = planRebase(scoreAlignment, fresh);
    if (plan.ok) return { fresh, rebase: plan };
    if (v.lengthMismatch) {
      // Events added or removed by the edit: match the tables instead.
      const byEvent = planEventRebase(scoreAlignment, fresh, {
        gaps: _corrections.gaps,
      });
      if (byEvent.ok) return { fresh, rebase: byEvent };
      throw new Error(
        `the freshly rendered score MIDI has ${freshQ.length} events but ` +
          `the stored alignment has ${stored.length} — the score rendering ` +
          `has changed since this alignment was made (${stampNote}); too ` +
          `far to re-base onto the current score: ${byEvent.reason}`,
      );
    }
    const f = v.firstMismatch;
    throw new Error(
      `${v.mismatchCount} of ${stored.length} ${name} quarters differ from ` +
        `the freshly rendered score MIDI (first at event ${f.index}: stored ` +
        `${fmtQ(f.stored)}, fresh ${fmtQ(f.fresh)}); ${stampNote}; too far ` +
        `to re-base onto the current score: ${plan.reason}`,
    );
  }
  return { fresh, rebase: null };
}

/**
 * Offer to re-base the alignment onto the current score. Resolves true when
 * the user accepts.
 */
function _offerRebase(plan, liveSha) {
  const byEvent = !!plan.map;
  const summary = { ...plan };
  let anchorsToDrop = 0;
  if (byEvent) {
    delete summary.map;
    delete summary.added;
    delete summary.removed;
    summary.eventsAdded = plan.added.length;
    summary.eventsRemoved = plan.removed.length;
    anchorsToDrop = _corrections.anchors.filter((a) => plan.map[a.i] < 0).length;
    summary.anchorsToDrop = anchorsToDrop;
  }
  _lastRebase = { offered: true, accepted: null, plan: summary };
  const header = loadedAlignmentJSON?.header;
  const para = (text) => {
    const p = document.createElement("p");
    p.textContent = text;
    return p;
  };
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const changes = [];
  if (byEvent && plan.added.length) {
    changes.push(`${plural(plan.added.length, "event")} added`);
  }
  if (byEvent && plan.removed.length) {
    changes.push(`${plural(plan.removed.length, "event")} removed`);
  }
  if (plan.onsetsMoved) {
    changes.push(
      `${plural(plan.onsetsMoved, "event")} moved by at most ` +
        `${+plan.maxOnsetShiftQ.toFixed(4)} quarter`,
    );
  }
  if (plan.offsetsMoved) {
    changes.push(`the end of ${plural(plan.offsetsMoved, "event")} moved`);
  }
  const what = _meiHashDiffers(header, liveSha)
    ? "The score's MEI has changed since this alignment was made"
    : "The score has changed since this alignment was made";
  return confirmDialog({
    title: "Re-base onto the current score?",
    body: [
      para(`${what}: ${changes.join("; ")}. Re-base onto the current score?`),
      para(
        "Re-basing takes every event's score position from the current " +
          "score; the recording times and the corrections laid so far stay " +
          "as they are. It changes the alignment in memory only: save it " +
          "to keep it.",
      ),
      ...(byEvent && plan.added.length
        ? [
            para(
              "An added event takes its recording time from its neighbours " +
                "(interpolated by score position): check it and correct it " +
                "where needed.",
            ),
          ]
        : []),
      ...(anchorsToDrop
        ? [
            para(
              `${plural(anchorsToDrop, "anchor")} on removed events will be ` +
                "dropped.",
            ),
          ]
        : []),
    ],
    icon: "↻",
    confirmLabel: "Re-base",
    cancelLabel: "Cancel",
  });
}

/**
 * Re-base the loaded alignment onto the fresh event table, in memory: the
 * score tables, the anchors' quarters — score↔ref and the audio-to-audio
 * anchors' q hints — (live, durable, and Revert's baseline: Revert undoes
 * corrections, not the re-base), and the header's provenance. Recording times
 * are not touched.
 */
function _applyRebase(fresh, plan, liveSha) {
  if (plan.map) {
    _applyEventRebase(fresh, plan, liveSha);
    return;
  }
  rebaseScoreTable(scoreAlignment, fresh);
  adoptRebasedSynthTables(fresh.sOn, fresh.sOff);
  const anchorsMoved = rebaseAnchorQuarters(_corrections.anchors, fresh.qOn);
  const audioAnchorsMoved = rebaseAudioAnchorQuarters(_corrections.audio, fresh.qOn);
  const header = loadedAlignmentJSON?.header;
  if (header?.corrections) {
    rebaseAnchorQuarters(header.corrections.anchors, fresh.qOn);
    rebaseAudioAnchorQuarters(header.corrections.audio, fresh.qOn);
  }
  const loaded = JSON.parse(_loadedCorrectionsJson);
  rebaseAnchorQuarters(loaded.a, fresh.qOn);
  rebaseAudioAnchorQuarters(loaded.u, fresh.qOn);
  _loadedCorrectionsJson = JSON.stringify(loaded);
  if (header) {
    header.rebased = {
      at: new Date().toISOString(),
      onsetsMoved: plan.onsetsMoved,
      offsetsMoved: plan.offsetsMoved,
      maxOnsetShiftQ: +plan.maxOnsetShiftQ.toFixed(4),
      anchorsMoved,
      audioAnchorsMoved,
    };
    if (liveSha) header.meiSha256 = liveSha;
  }
  bumpChangeCounter();
  updateDirtyState();
  console.info(
    `fix mode: re-based onto the current score — ${plan.onsetsMoved} onsets ` +
      `and ${plan.offsetsMoved} offsets moved, ${anchorsMoved} anchors and ` +
      `${audioAnchorsMoved} audio-to-audio anchors followed`,
  );
}

/**
 * Re-base across added or removed events (planEventRebase's plan), in
 * memory: the score tables take the fresh render, matched events keep their
 * recording times and added ones are interpolated; every event index the
 * corrections hold is re-pointed — live, durable, and Revert's baseline —
 * anchors on removed events are dropped, and the main view's synth tables
 * follow. Recording times of kept events are not touched.
 */
function _applyEventRebase(fresh, plan, liveSha) {
  rebaseScoreTableByMap(scoreAlignment, fresh, plan);
  adoptRebasedSynthTables(fresh.sOn, fresh.sOff);
  const live = remapAnchors(_corrections.anchors, plan, fresh.qOn);
  remapGaps(_corrections.gaps, plan);
  const audioAnchorsMoved = remapAudioAnchors(_corrections.audio, plan, fresh.qOn);
  const header = loadedAlignmentJSON?.header;
  if (header?.corrections) {
    remapAnchors(header.corrections.anchors, plan, fresh.qOn);
    remapGaps(header.corrections.gaps, plan);
    remapAudioAnchors(header.corrections.audio, plan, fresh.qOn);
  }
  const loaded = JSON.parse(_loadedCorrectionsJson);
  remapAnchors(loaded.a, plan, fresh.qOn);
  remapGaps(loaded.g, plan);
  remapAudioAnchors(loaded.u, plan, fresh.qOn);
  _loadedCorrectionsJson = JSON.stringify(loaded);
  // A Revert baseline of the old length would no longer fit the tables.
  _pristine = null;
  // The main view's synth grid must be rebuilt at exit even if nothing is
  // corrected: its old one pairs the old events.
  _correctionsEpoch++;
  if (header) {
    header.rebased = {
      at: new Date().toISOString(),
      eventsAdded: plan.added.length,
      eventsRemoved: plan.removed.length,
      onsetsMoved: plan.onsetsMoved,
      offsetsMoved: plan.offsetsMoved,
      maxOnsetShiftQ: +plan.maxOnsetShiftQ.toFixed(4),
      anchorsMoved: live.moved,
      anchorsDropped: live.dropped,
      audioAnchorsMoved,
    };
    if (liveSha) header.meiSha256 = liveSha;
  }
  bumpChangeCounter();
  updateDirtyState();
  console.info(
    `fix mode: re-based onto the current score — ${plan.added.length} ` +
      `events added, ${plan.removed.length} removed, ${plan.onsetsMoved} ` +
      `moved; ${live.moved} anchors followed, ${live.dropped} dropped`,
  );
}

function _refuse(message, detail = null) {
  _lastRefusal = message;
  console.warn("fix mode refused:", message);
  // One paragraph each: bare strings would run together as adjacent text.
  const para = (text) => {
    const p = document.createElement("p");
    p.textContent = text;
    return p;
  };
  return confirmDialog({
    title: "Cannot correct this alignment",
    body: [
      para(`Correction mode refused: ${message}.`),
      para(
        detail ??
          "Corrections made against a score rendering that differs from the " +
            "one the aligner saw would silently corrupt the alignment, so fix " +
            "mode only opens when the two match exactly.",
      ),
    ],
    confirmLabel: "Close",
    cancelLabel: null,
  });
}

// ---------------------------------------------------------------------------
// Entry / exit
// ---------------------------------------------------------------------------

export function isFixModeActive() {
  return !!_fix;
}

/** Whether a fix's segment realign is in flight (undo/redo must wait: the
 *  commit's continuation still holds the data it will splice). */
export function fixRealignBusy() {
  return !!_fix?.realignBusy;
}

/** Let the just-shown loading overlay actually paint before synchronous
 *  Verovio work blocks the thread. rAF suspends in hidden panes, so a plain
 *  timeout races it as the backstop. */
function _paintFrame() {
  return Promise.race([
    new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))),
    new Promise((r) => setTimeout(r, 60)),
  ]);
}

/** The current pane size matches the derived cache closely enough to reuse
 *  it — the viewBox scaling absorbs small deltas as letterboxing. */
function _derivedFitsPane(w, h) {
  if (!_derived || !_derived.dims) return false;
  if (_derived.layoutKey !== _layoutKey()) return false; // laid out for the other view
  if (_contWanted()) return true; // one system: no pane size enters the layout
  const dw = Math.abs(_derived.dims.w - w);
  // Height is deliberately NOT compared: with one system per page and the page
  // box tracking content, the pane's height never enters the page model — the
  // CSS fit absorbs it as scale — so a sticky strip height (or a lane drag)
  // must not cost a cold entry. Width does break systems, so it is compared.
  void h;
  return dw <= Math.max(8, w * 0.02);
}

/** Enter score↔ref fix mode from a row's entry button. */
export async function enterFixMode(entryFile) {
  if (_fix) return;
  _lastRefusal = null;
  _lastRebase = null;
  const t0 = performance.now();

  const refFile = getReferenceAudioIx();
  const waveformsEl = document.getElementById("waveforms");
  const contentEl = document.getElementById("content");
  if (!waveformsEl || !contentEl) return;

  // The mode follows the row (plan §14 Q1): the score or reference row edits
  // ref_onset; any other recording edits THAT recording's grid against the
  // reference, on the same score pane with every onset projected through
  // the composed map into the recording's timeline.
  const scoreless = _scoreless();
  if (scoreless && (entryFile === refFile || entryFile === SYNTH_MEI_KEY)) {
    await _refuse(
      "this alignment has no score",
      "Without a score there is no score ↔ reference alignment to correct; open " +
        "a recording to correct it against the reference.",
    );
    return;
  }
  const audioMode = entryFile !== SYNTH_MEI_KEY && entryFile !== refFile;
  if (audioMode && !_targetGridUsable(entryFile)) {
    await _refuse(
      `${entryFile} has no alignment grid on the reference raster`,
      "An audio-to-audio correction edits the recording's grid against the " +
        "reference; without one there is nothing to correct. Re-run the " +
        "alignment with this recording included.",
    );
    return;
  }

  // The annotation drawer stands down while correcting — it pads the body by
  // 380 px, narrowing the score pane — and comes back as it was on the way
  // out (its annotation's edits are state, so closing it loses nothing).
  const drawerWasOpen = v6UiState.getDrawerOpen();
  const drawerScroll = document.querySelector(".lh-v6-drawer-body")?.scrollTop ?? 0;
  if (drawerWasOpen) v6UiState.setDrawerOpen(false);

  _fix = {
    mode: audioMode ? "audio" : "score-ref",
    /** No score: the ticks are the reference's detected onsets (refOnsets). */
    scoreless,
    refDetected: null, // score-less: { peaks, pat } from the worker, index-aligned
    refOnsets: null, // ...plus the added ticks: the tick table (_buildRefTickTable)
    drawerWasOpen,
    drawerScroll,
    entryFile,
    refFile,
    /** The recording being corrected (audio mode), or null. */
    targetFile: audioMode ? entryFile : null,
    /** Whose audio the strip and the audition's left ear carry. */
    stripFile: audioMode ? entryFile : refFile,
    targetInfo: null, // the worker's fix_target_ready {name, duration}
    fixReady: false, // fix_ready arrived (the reference session)
    targetReady: !audioMode, // fix_target_ready arrived (audio mode only)
    projOn: null, // audio mode: every event's onset projected into the target
    projOff: null,
    freeAnchorsDrawn: 0, // test surface: target anchors off any tick, drawn
    qOn: null,
    qOff: null,
    midiBytes: null,
    nEvents: 0,
    groups: [],
    page: 1,
    pageCount: 1,
    selGroupIx: 0,
    pageSvgCache: new Map(),
    pageIndex: new Map(), // xml:id → element, for the CURRENT page only
    stripWS: null,
    stripSource: null,
    stripPps: 0,
    chipState: "idle",
    els: {},
    resizeObserver: null,
    resizeDebounce: null,
    lastPaneSize: null,
    raf: 0,
    aud: null, // the L/R audition (built by the bootstrap's decode)
    drag: null, // an in-progress tick drag, or null
    engineReady: false, // fix_ready arrived with a matching event count
    realignBusy: false,
    soundingGroupIx: null,
    followFloor: null, // { ix, untilT } — holds the follower after a seek
    playHeld: false, // a marker interaction holds this playback (_holdPlayback)
    cont: null, // the continuous score's view state (_contMount), or null
    keydownHandler: null,
    keyupHandler: null,
    blurHandler: null,
    lastCommit: null, // test surface: what the last anchor commit did
    lanes: null, // the worker's fix_lanes reply (mel, onset curve, peaks)
    lanesError: null,
    lastDrag: null, // test surface: { rawT, t, snapped } of the last mouse drag
    multiSel: new Set(), // marquee / Shift+click selection of onset groups
    marquee: null, // an in-progress marquee drag on the strip
    resizing: null, // an in-progress strip or lane resize drag
    lastBatch: null, // test surface: the last "move to nearest onset" run
    lastEnterBatch: null, // test surface: the last Enter on a multi-selection
    lastDistribute: null, // test surface: the last Distribute (D)
    /** Fixes whose span AHEAD still waits for Re-align (auto re-align off):
     *  {i} (score↔ref) or {refT} (audio). Session-scoped: exit refills them. */
    pending: [],
    exitFlushTried: false, // an exit whose refill failed lets the next one through
    lastRealign: null, // test surface: the last Re-align of pending spans
    lastGap: null, // test surface: the last G (lay / remove)
    gapBands: 0, // test surface: gap bands painted on the last redraw
    epochAtEntry: _correctionsEpoch, // the exit recompute's baseline
    relayouts: 0, // test surface: Verovio relayouts since entry (pane resizes)
    refits: 0, // test surface: light re-fits since entry (strip / lane drags)
    lastLoading: null, // test surface: { text, corner } of the last overlay
  };
  const f = _fix;

  // The skeleton (with its loading overlay) goes up BEFORE any Verovio work,
  // so a slow entry looks like loading instead of a hang; one painted frame
  // is yielded for it. The prewarmed path removes the overlay ~instantly.
  _buildDom(contentEl, waveformsEl);
  if (f.scoreless) {
    _enterScoreless(f, t0);
    return;
  }
  const w = f.els.scoreEl.clientWidth;
  const h = f.els.scoreEl.clientHeight;
  const usePrewarm = _derivedFitsPane(w, h);
  if (!usePrewarm) {
    _showFixLoading("Preparing correction view…");
    _lastEntry = { usedPrewarm: false, spinnerShown: true, ms: 0 };
    await _paintFrame();
    if (_fix !== f) return; // exited (or replaced) during the yield
  } else {
    _lastEntry = { usedPrewarm: true, spinnerShown: false, ms: 0 };
  }

  if (!_derived) {
    // No (valid) prewarm: run the guard now. Refusal tears the skeleton down,
    // and so does declining a re-base onto an edited score.
    let guard, liveSha;
    try {
      liveSha = await _liveMeiSha256();
      if (_fix !== f) return;
      guard = _entryGuard(liveSha);
    } catch (e) {
      _teardownFixDom(f);
      await _refuse(e.message);
      return;
    }
    if (guard.rebase) {
      const accepted = await _offerRebase(guard.rebase, liveSha);
      _lastRebase.accepted = accepted;
      if (_fix !== f) return;
      if (!accepted) {
        _teardownFixDom(f);
        return;
      }
      _applyRebase(guard.fresh, guard.rebase, liveSha);
    }
    const fresh = guard.fresh;
    _derived = {
      fresh,
      groups: _buildGroupsFrom(fresh.qOn),
      dims: null,
      pageCount: 0,
      svgCache: new Map(),
    };
  }
  f.qOn = _derived.fresh.qOn;
  f.qOff = _derived.fresh.qOff;
  f.midiBytes = _derived.fresh.midiBytes;
  f.nEvents = f.qOn.length;
  f.groups = _derived.groups;
  f.pageSvgCache = _derived.svgCache; // shared: survives exit for re-entry
  if (f.mode === "audio") _recomputeProjection(f);

  if (!usePrewarm || !_derived.pageCount) {
    // Layout for THIS pane size (the expensive part prewarm normally covers).
    _applyFixLayoutAt(w, h);
    _derived.dims = { w, h };
    _derived.layoutKey = _layoutKey();
    _derived.pageCount = tk.getPageCount();
    _derived.svgCache.clear();
    _assignGroupPages(f.groups);
  }
  f.pageCount = _derived.pageCount;
  if (_contActive() && !f.pageSvgCache.has(1)) {
    // The one system is seconds of rendering on an orchestral score, even
    // when its layout was prewarmed: the overlay goes up (and paints) first.
    _showFixLoading("Rendering the continuous score…");
    _lastEntry.spinnerShown = true;
    await _paintFrame();
    if (_fix !== f) return;
  }
  // Opening the score↔ref correction is what "reviewing" it means to the
  // chooser's lock — whether or not an anchor is laid.
  if (f.mode === "score-ref") _scoreRefReviewed = true;

  _buildStrip(_stripSource());
  _renderPage(f.groups[0]?.page || 1);
  _select(0);
  _hideFixLoading();
  _lastEntry.ms = Math.round(performance.now() - t0);
  console.log(
    `fix mode: entered in ${_lastEntry.ms} ms` +
      (_lastEntry.usedPrewarm ? " (prewarmed)" : " (cold: layout + guard ran now)"),
  );
  _finishEntry(f);
  // The engine bootstrap (decode + fix_begin) runs in the background; the
  // screen is usable for inspection while it loads, and the loop's realign
  // and audition wait on it.
  _startBootstrap();
}

/**
 * Score-less entry: no score to lay out, and no ticks until the worker has
 * found the reference's onsets — so the bootstrap starts at once, behind the
 * loading overlay, and the ticks, pages, and selection follow its reply. A
 * re-entry on the same reference takes them from the cache.
 */
async function _enterScoreless(f, t0) {
  _lastEntry = { usedPrewarm: false, spinnerShown: true, ms: 0 };
  _showFixLoading("Finding the reference's onsets…");
  _buildStrip(_stripSource());
  f.refPeaks = _peaksSource(f.refFile); // the decode upgrades it (_bootstrap)
  const tickCfg = _refTickCfg();
  const cached =
    _refOnsetCache?.file === f.refFile && _refOnsetCache.cfg === `${tickCfg.hop}/${tickCfg.smooth}`
      ? _refOnsetCache
      : null;
  if (cached) f.refDetected = { peaks: cached.peaks, pat: cached.pat };
  else f.refOnsetsWait = _deferred();
  _startBootstrap();
  if (!cached) {
    try {
      await f.refOnsetsWait.promise;
    } catch (e) {
      if (_fix !== f) return;
      _teardownFixDom(f);
      await _refuse(`the reference's onsets could not be found (${e.message})`);
      return;
    }
  }
  if (_fix !== f) return; // exited while waiting
  _buildRefTickTable(f);
  const n = f.refOnsets.peaks.length;
  if (!n) {
    _teardownFixDom(f);
    await _refuse("no onsets were detected in the reference recording");
    return;
  }
  _buildScorelessGroups(f);
  _renderPage(1);
  _select(0);
  _hideFixLoading();
  _lastEntry.ms = Math.round(performance.now() - t0);
  console.log(
    `fix mode: entered score-less in ${_lastEntry.ms} ms ` +
      `(${n} reference onsets on ${f.pageCount} pages${cached ? ", cached" : ""})`,
  );
  _finishEntry(f);
}

/** Whether sorted `xs` holds a value within `eps` of `t`. */
function _sortedHasNear(xs, t, eps) {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < t - eps) lo = mid + 1;
    else hi = mid;
  }
  return lo < xs.length && xs[lo] <= t + eps;
}

/**
 * Score-less: the tick table, built from its parts (user's rulings,
 * 2026-11-18) — KEPT ticks whatever the detector: every tick an anchor holds
 * (any recording's, by peak or by perceived attack) and the ticks the user
 * added where the detector found none (header.corrections.refTicks); an
 * anchor no detected tick holds any more (the detector changed under it) is a
 * tick of its own. Then the FREE detected ticks, less any within the
 * detector's own minimum gap (REF_ADD_MIN_GAP_SEC) of a kept tick that is not
 * itself detected, so a re-detection never doubles a tick. In time order, as
 * index-aligned peaks/pat lists with an `added` flag; an added or
 * anchor-born tick has one time under both estimators.
 */
function _buildRefTickTable(f) {
  const { table, parts } = _refTickTable(f.refDetected);
  f.refOnsets = table;
  f.refTickParts = parts; // test surface
}

/** The tick table for detected onsets `det` and the live correction record
 *  (_buildRefTickTable's rules), with how it was made up. */
function _refTickTable(det) {
  const add = [...(_corrections.refTicks || [])].sort((a, b) => a - b);
  const anchorTs = [];
  for (const s of Object.values(_corrections.audio || {})) {
    for (const a of s.anchors || []) if (Number.isFinite(a.refT)) anchorTs.push(a.refT);
  }
  anchorTs.sort((a, b) => a - b);
  const peaks = Float64Array.from(det.peaks);
  const patSorted = Float64Array.from(det.pat).sort();
  const held = (i) =>
    _sortedHasNear(anchorTs, det.peaks[i], REF_T_EPS) || _sortedHasNear(anchorTs, det.pat[i], REF_T_EPS);
  // Anchors on no detected tick and no added one: ticks of their own.
  const orphans = anchorTs.filter(
    (t, k) =>
      (k === 0 || t - anchorTs[k - 1] > REF_T_EPS) &&
      !_sortedHasNear(peaks, t, REF_T_EPS) &&
      !_sortedHasNear(patSorted, t, REF_T_EPS) &&
      !_sortedHasNear(add, t, REF_T_EPS),
  );
  const own = [...add, ...orphans].sort((a, b) => a - b); // kept, not detected
  const rows = [];
  let dropped = 0;
  for (let i = 0; i < det.peaks.length; i++) {
    if (!held(i) && _sortedHasNear(own, det.peaks[i], REF_ADD_MIN_GAP_SEC - 1e-9)) {
      dropped++;
      continue;
    }
    rows.push({ peak: det.peaks[i], pat: det.pat[i], added: 0 });
  }
  for (const t of add) rows.push({ peak: t, pat: t, added: 1 });
  for (const t of orphans) rows.push({ peak: t, pat: t, added: 0 });
  rows.sort((a, b) => a.peak - b.peak);
  const n = rows.length;
  const out = { peaks: new Float64Array(n), pat: new Float64Array(n), added: new Uint8Array(n) };
  rows.forEach((r, k) => {
    out.peaks[k] = r.peak;
    out.pat[k] = r.pat;
    out.added[k] = r.added;
  });
  return {
    table: out,
    parts: { detected: det.peaks.length, added: add.length, anchorBorn: orphans.length, dropped },
  };
}

/** Score-less: one group per tick, time pages, and the projection. */
function _buildScorelessGroups(f) {
  const n = f.refOnsets.peaks.length;
  f.nEvents = n;
  f.groups = Array.from({ length: n }, (_, k) => ({ eventIxs: [k], ids: [], page: 1 }));
  f.pageCount = _assignTimePages(f.groups);
  _recomputeProjection(f);
}

/**
 * Score-less, after a tick was added or removed: rebuild the table and the
 * groups, and select the tick at `refT` (or the nearest), turning to its
 * page. Group indices shift, so whatever held one starts afresh.
 */
function _rebuildScorelessTicks(f, refT) {
  _buildRefTickTable(f);
  _buildScorelessGroups(f);
  f.multiSel.clear();
  f.followFloor = null;
  let best = 0;
  for (let k = 1; k < f.groups.length; k++) {
    if (Math.abs(_groupRefT(f.groups[k]) - refT) < Math.abs(_groupRefT(f.groups[best]) - refT)) best = k;
  }
  if (f.groups.length) _select(best, { seek: false });
  _renderPage(f.groups[best]?.page ?? 1);
}

/** A promise with its resolve/reject exposed. */
function _deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

function _startBootstrap() {
  _bootstrap().catch((e) => {
    console.error("fix-mode bootstrap failed:", e);
    _setChip("error", `Correction engine unavailable: ${e.message}`);
    _fix?.refOnsetsWait?.reject(e);
  });
}

/** The reference onsets of the last score-less session, per reference file:
 *  a re-entry (another recording, same reference) need not wait for them. */
let _refOnsetCache = null;

/** Score-less pages: about PAGE_SEC of reference time each, every page break
 *  at the first onset past the mark, so a page never splits a tick from its
 *  window. Returns the page count. */
const SCORELESS_PAGE_SEC = 8;
function _assignTimePages(groups) {
  const on = _fix.refOnsets.peaks;
  let page = 1;
  let pageStart = on[0];
  for (let k = 0; k < groups.length; k++) {
    if (on[k] - pageStart >= SCORELESS_PAGE_SEC) {
      page++;
      pageStart = on[k];
    }
    groups[k].page = page;
  }
  return page;
}

/** Seconds as "m:ss.s" — a score-less session's stand-in for bar numbers. */
function _fmtClock(s) {
  if (!Number.isFinite(s)) return "?";
  const m = Math.floor(s / 60);
  const rest = (s - m * 60).toFixed(1).padStart(4, "0");
  return `${m}:${rest}`;
}

/** The shared tail of both entries: resize tracking and the keyboard. */
function _finishEntry(f) {
  // The score pane can resize without a window resize — the nav collapsing,
  // the annotation drawer pushing, the pane becoming visible at all — and
  // every one of those invalidates the page-fit geometry wholesale.
  const paneSizeKey = () =>
    `${f.els.scoreEl.clientWidth}x${f.els.scoreEl.clientHeight}|` +
    `${f.els.stripWs.clientWidth}`;
  f.lastPaneSize = paneSizeKey();
  f.resizeObserver = new ResizeObserver(() => {
    if (_fix !== f) return;
    if (f.resizing) return; // a resize drag re-fits once, at its end
    const size = paneSizeKey();
    // A hidden (zero-sized) pane must not re-lay-out to the fallback page
    // dimensions; the relayout runs when it comes back.
    if (size === f.lastPaneSize || size.startsWith("0x0")) return;
    const prevW = f.lastPaneSize ? parseInt(f.lastPaneSize, 10) : null;
    f.lastPaneSize = size;
    const widthChanged = prevW === null || prevW !== parseInt(size, 10);
    clearTimeout(f.resizeDebounce);
    f.resizeDebounce = setTimeout(() => {
      if (_fix !== f) return;
      // One system per page with the page box tracking content: the pane's
      // HEIGHT never changes the page model, only the on-screen scale (the
      // CSS fit) — so a height-only change takes the light re-fit, and only
      // a width change pays for a relayout. Score-less, only the strip refits.
      // The continuous score is one system at any width: it only re-fits.
      if (f.scoreless) _refitStrip();
      else if (widthChanged && !_contActive()) _onResize();
      else _refitScorePane();
    }, 150);
  });
  f.resizeObserver.observe(f.els.scoreEl);
  f.resizeObserver.observe(f.els.stripWs);

  // Fix mode owns the keyboard while it is open: listen.js's global handler
  // stands down via isFixModeActive() (the conscious resolution of the
  // increment-2 deferral), and this document-level handler takes over.
  // Ctrl+Z / Ctrl+Shift+Z stay with listen.js — undo is GLOBAL by ruling.
  f.keydownHandler = (e) => {
    _onRefModifierKey(e); // Shift / Alt redraw the reference's add guide
    _onFixKeydown(e);
  };
  document.addEventListener("keydown", f.keydownHandler);
  // A floating keyboard nudge commits on full release (see _onFixKeyup); a
  // window blur can eat that keyup, so it commits the nudge instead — a
  // pending nudge is never silently abandoned.
  f.keyupHandler = (e) => {
    _onRefModifierKey(e);
    _onFixKeyup(e);
  };
  document.addEventListener("keyup", f.keyupHandler);
  f.blurHandler = () => {
    _heldArrows.clear();
    _commitPendingNudge();
  };
  window.addEventListener("blur", f.blurHandler);
}

/** Remove a session's DOM and renderer without any toolkit work. */
function _teardownFixDom(f) {
  if (_fix === f) _fix = null;
  f.resizeObserver?.disconnect();
  clearTimeout(f.resizeDebounce);
  if (f.raf) cancelAnimationFrame(f.raf);
  if (f.keydownHandler) {
    document.removeEventListener("keydown", f.keydownHandler);
    f.keydownHandler = null;
  }
  if (f.keyupHandler) {
    document.removeEventListener("keyup", f.keyupHandler);
    f.keyupHandler = null;
  }
  if (f.blurHandler) {
    window.removeEventListener("blur", f.blurHandler);
    f.blurHandler = null;
  }
  _heldArrows.clear();
  _endDrag(f);
  _endMarquee(f);
  _endLoopDrag(f);
  if (f.refMarquee) {
    window.removeEventListener("mousemove", f.refMarquee.onMove);
    window.removeEventListener("mouseup", f.refMarquee.onUp);
    f.refMarquee = null;
  }
  _endResize(f);
  _auditionDispose(f);
  if (_pendingRealign) {
    _pendingRealign.reject(new Error("fix mode exited"));
    _pendingRealign = null;
  }
  try {
    f.stripWS?.destroy();
  } catch (_) {}
  f.els.root?.remove();
  _returnNavActions(); // before the region goes, or they go with it
  f.els.navRegion?.remove();
  _restoreTransport();
  document.body.classList.remove("fix-mode-open");
  const waveformsEl = document.getElementById("waveforms");
  if (waveformsEl) waveformsEl.style.display = "";
  if (f.drawerWasOpen) {
    v6UiState.setDrawerOpen(true);
    // A frame later: the exit's annotation recast re-renders the body after this.
    requestAnimationFrame(() => {
      const body = document.querySelector(".lh-v6-drawer-body");
      if (body) body.scrollTop = f.drawerScroll;
    });
  }
}

/**
 * Leave fix mode. Deliberately NO toolkit restore: under ?fixMode the fix
 * layout stays RESIDENT between sessions (every remaining toolkit consumer —
 * renderToMIDI, timemap, getTimesForElement — is layout-independent), which
 * is what makes exit and re-entry cost milliseconds instead of a full
 * relayout each way. Until the chooser opens (or ?fixMode prewarms at load),
 * this module never touches the toolkit.
 */
export function exitFixMode({ discardPending = false } = {}) {
  if (!_fix) return;
  const f = _fix;
  // Spans still waiting for Re-align are refilled first, so the session never
  // closes half-applied (user ruling, 2026-09-29). Should that refill fail, the
  // screen stays open with the error, and the next exit goes through.
  if (!discardPending && f.pending.length && !f.exitFlushTried) {
    f.exitFlushTried = true;
    _realignPending().then((ok) => {
      if (_fix !== f) return;
      if (ok) exitFixMode();
      else {
        _announce(
          "Re-align failed, so the correction screen stays open; close it again " +
            "to leave the spans ahead as they are.",
        );
      }
    });
    return;
  }
  // The replay span belongs to THIS session's recording: a re-entry (or a
  // different reference row) must not let R seek to times that no longer
  // mean anything. The suppression MODE is deliberately sticky, unlike this.
  _lastReplay = null;
  _teardownFixDom(f);
  // The main view recomputes via the corrected-tables path ONCE, here, when
  // anything about the corrections changed during the session (cluster C) —
  // the synth grid for score↔ref edits, the edited recordings' grids for
  // audio-to-audio ones.
  if (_correctionsEpoch !== f.epochAtEntry || _dirtyGridFiles.size) _refreshMainView();
  // The worker keeps its Pyodide runtime for a cheap re-entry, but drops the
  // session's resident audio.
  if (_worker && _workerHasSession) {
    _workerHasSession = false;
    try {
      _worker.postMessage({ type: "fix_dispose" });
    } catch (_) {}
  }
}

/**
 * Save data's hook (listen.js): Re-align any spans still pending first, so a
 * saved file is never half-applied. Resolves false when that failed — the
 * save should not go ahead.
 */
export async function fixFlushPending() {
  if (!_fix || !_fix.pending.length) return true;
  return _realignPending();
}

/**
 * Piece teardown hook, called from listen.js's resetSession: a new piece
 * invalidates the fix session, the derived caches, AND the worker's resident
 * audio wholesale.
 */
export function fixModeOnPieceReset() {
  if (_fix) _fix.drawerWasOpen = false; // the outgoing piece's drawer stays shut
  exitFixMode({ discardPending: true });
  _closeChooser();
  _derived = null;
  _refOnsetCache = null;
  clearTimeout(_prewarmTimer);
  if (_worker) {
    try {
      _worker.terminate();
    } catch (_) {}
    _worker = null;
    _workerHasSession = false;
  }
}

// ---------------------------------------------------------------------------
// Load-idle prewarm
// ---------------------------------------------------------------------------

/**
 * Called by listen.js at the end of every completed load (setGrids): the old
 * derived state is stale now; under ?fixMode, rebuild it once the load has
 * settled, so the first entry into fix mode is instant. The prewarm runs the
 * guard, builds the onset groups, applies the fix layout (which then stays
 * resident), attributes groups to pages, and renders the first page — the
 * measured ~2 s of entry work, moved to idle time.
 */
export function fixModePrewarm() {
  _derived = null;
  _refOnsetCache = null;
  // A (re)loaded piece invalidates the piece-scoped correction state too.
  _corrections = createCorrections();
  _refTickDetector = null;
  _refillMethodsUsed = new Set();
  _pristine = null;
  _lastAnnounce = null;
  _correctionsBase = null;
  _dirtyGridFiles.clear();
  _scoreRefReviewed = false;
  clearLoop(); // its reference timeline was the old piece's
  _closeChooser();
  _loadedCorrectionsJson = JSON.stringify({ a: [], g: [], u: {}, r: [] });
  if (_pendingRealign) {
    _pendingRealign.reject(new Error("piece replaced"));
    _pendingRealign = null;
  }
  // A previously saved correction record resumes: its anchors join the live
  // model so this session's edits EXTEND the durable record instead of
  // clobbering it on the next save.
  const record = loadedAlignmentJSON?.header?.corrections;
  if (record) {
    try {
      const { state, base } = deserializeCorrections(record);
      _corrections = state;
      _correctionsBase = base;
      _refTickDetector = _validDetector(record.refTickDetector);
      // Additive since 0.145.0: a record without it was refilled by chroma.
      for (const m of record.refill?.methods || []) {
        if (REFILL_CHOICES.includes(m) && m !== "auto") _refillMethodsUsed.add(m);
      }
      // A score-less session reopens on the detector its free ticks came from.
      if (_scoreless() && (record.refTickDetector || hasTargetAnchors(state) || state.refTicks?.length)) {
        _onsetSettings = _refTickDetector || { hop: LANE_HOP, smooth: ONSET_SMOOTH };
      }
      _loadedCorrectionsJson = JSON.stringify({
        a: _corrections.anchors,
        g: _corrections.gaps,
        u: _corrections.audio,
        r: _corrections.refTicks,
      });
      const targets = Object.values(state.audio || {}).reduce(
        (n, s) => n + s.anchors.length,
        0,
      );
      console.log(
        `fix mode: resumed ${state.anchors.length} anchors, ${state.gaps.length} gaps, ` +
          `and ${targets} audio-to-audio anchors from header.corrections`,
      );
      // A file that already carries score↔ref corrections has had its step 1.
      if (state.anchors.length || state.gaps.length) _scoreRefReviewed = true;
    } catch (e) {
      console.warn("fix mode: could not resume header.corrections —", e.message);
    }
  }
  installFixEntry();
  clearTimeout(_prewarmTimer);
  if (_fixModeParamPresent()) _schedulePrewarm(2000, 20);
}

/**
 * Run the prewarm at idle after `delayMs`. `retries` covers the pane being
 * hidden (zero-sized) when the moment comes — a tab loaded in the background
 * measures 0×0 until the user switches to it, so the attempt reschedules
 * itself for a while instead of silently never prewarming.
 */
function _schedulePrewarm(delayMs, retries) {
  _prewarmTimer = setTimeout(() => {
    const run = () => {
      try {
        const outcome = _runPrewarm();
        if (outcome === "retry" && retries > 0) _schedulePrewarm(3000, retries - 1);
      } catch (e) {
        console.warn("fix mode: prewarm failed (entry will do the work):", e);
      }
    };
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(run, { timeout: 10000 });
    } else {
      setTimeout(run, 0);
    }
  }, delayMs);
}

function _runPrewarm() {
  if (_fix || _derived) return; // entered already, or a prewarm landed
  // Score-less: no layout to prepare; only the engine's runtime is worth warming.
  if (_scoreless()) {
    if (_entryUsable()) _warmRuntime();
    return;
  }
  if (!tk || !getMeiXml()) return;
  if (!scoreAlignment?.score_onset?.length || !scoreAlignment?.ref_onset?.length)
    return;
  const t0 = performance.now();
  let fresh;
  try {
    const guard = _entryGuard();
    if (guard.rebase) {
      // A re-base is the user's call, asked at entry; the layout waits for it.
      console.info("fix mode: prewarm skipped, the score has changed (entry offers a re-base)");
      return;
    }
    fresh = guard.fresh;
  } catch (e) {
    // The guard would refuse entry; leave everything untouched so the entry
    // click raises the honest dialog itself.
    console.warn("fix mode: prewarm skipped, guard refuses —", e.message);
    return;
  }
  const dims = _measurePaneDims();
  if (!dims) return "retry"; // hidden/zero pane — try again once it has size
  const groups = _buildGroupsFrom(fresh.qOn);
  _applyFixLayoutAt(dims.w, dims.h);
  const pageCount = tk.getPageCount();
  _assignGroupPages(groups);
  const svgCache = new Map();
  const firstPage = groups[0]?.page || 1;
  // The continuous score renders at entry, behind the loading overlay: its
  // one system is seconds of work that would freeze the listening screen.
  if (!_contWanted()) svgCache.set(firstPage, tk.renderToSVG(firstPage, {}));
  _derived = { fresh, groups, dims, layoutKey: _layoutKey(), pageCount, svgCache };
  _fillChooserTotals(); // the chooser that started this prewarm may be open
  // The engine's runtime is the other half of a slow entry: warm it now too.
  _warmRuntime();
  console.log(
    `fix mode: prewarmed in ${Math.round(performance.now() - t0)} ms ` +
      `(${pageCount} pages at ${dims.w}×${dims.h}; layout resident)`,
  );
}

/**
 * What the score pane WILL measure once fix mode's DOM exists, read from a
 * hidden throwaway skeleton laid out by the same CSS.
 */
function _measurePaneDims() {
  const content = document.getElementById("content");
  if (!content || !content.clientWidth || !content.clientHeight) return null;
  const probe = document.createElement("div");
  probe.id = "fix-mode";
  probe.style.cssText =
    "position:absolute;visibility:hidden;pointer-events:none;left:0;top:0;" +
    `width:${content.clientWidth}px;height:${content.clientHeight}px;`;
  // No header: the correction controls live in the nav, so the content pane
  // is score + gap + strip and nothing else. Keep this skeleton in step with
  // _buildDom's — a divergence here silently costs every entry its prewarm.
  const score = document.createElement("div");
  score.className = "fix-score";
  const gap = document.createElement("div");
  gap.className = "fix-gap";
  const strip = document.createElement("div");
  _applyStripSizing(strip); // the lane switches and any user resize size the strip
  probe.append(score, gap, strip);
  content.appendChild(probe);
  const dims = { w: score.clientWidth, h: score.clientHeight };
  probe.remove();
  return dims.w && dims.h ? dims : null;
}

// ---------------------------------------------------------------------------
// The event → onset-group model
// ---------------------------------------------------------------------------

/**
 * Group alignment events by distinct onset quarter. Events sharing an onset
 * (chord notes with different offsets) are one visual onset: one tick, one
 * connector, one selection stop — their ref_onset values coincide by
 * construction. Each group carries its member event indices (the anchor
 * model's unit in increment 3) and the xml:ids sounding at that quarter.
 * Pure derivation from the event quarters + the session timemap, so the
 * prewarm can build it outside any fix session.
 *
 * Only WRITTEN onsets are groups. A tremolo stroke (the MIDI writes a
 * measured tremolo out stroke by stroke; the timemap carries only the written
 * note) stays an event but is no group: no tick, no selection stop, no
 * anchor. It is an interior event of whatever span the written onsets around
 * it bound, and follows that span's refill. A stroke that already carries an
 * anchor (laid before strokes stopped being ticks) stays a group, attached to
 * its tremolo, so the anchor can still be seen and moved.
 */
/** MIDI quarters that may differ between the rendered MIDI and the timemap
 *  for the SAME notated event: grace notes land a tick or two apart, so the
 *  match is nearest-within-tolerance, far below any real inter-onset gap. */
const GROUP_MATCH_TOL_Q = 0.02;
/** A tremolo note's sounding span when the timemap has no `off` for it. */
const TREMOLO_FALLBACK_SPAN_Q = 4;
/** The namespace of the xml:id attribute. */
const XML_NS = "http://www.w3.org/XML/1998/namespace";

/**
 * The [qA, qB) spans of the tremolo notes in the session MEI: notes inside a
 * <bTrem> or <fTrem>, timed by the timemap. A stroke belongs to the tremolos
 * sounding at its quarter — NOT to whichever note was written last, which
 * hung each tremolo's strokes on a melody entering over it (Donau, m. 2: the
 * solo horn's quavers drew four ticks each, 2026-10-21).
 */
function _tremoloSpans() {
  const doc = getMeiDOM();
  if (!doc) return [];
  // By local name in any namespace, so a prefixed <mei:bTrem> counts too.
  const ids = new Set();
  for (const name of ["bTrem", "fTrem"]) {
    for (const trem of doc.getElementsByTagNameNS("*", name)) {
      for (const el of trem.getElementsByTagNameNS("*", "*")) {
        const id = el.getAttributeNS(XML_NS, "id");
        if (id) ids.add(id);
      }
    }
  }
  if (!ids.size) return [];
  const on = new Map();
  const off = new Map();
  for (const e of timemap) {
    if (!("qstamp" in e)) continue;
    for (const id of e.on || []) if (ids.has(id)) on.set(id, e.qstamp);
    for (const id of e.off || []) if (ids.has(id)) off.set(id, e.qstamp);
  }
  return [...on].map(([id, qA]) => ({
    id,
    qA,
    qB: off.get(id) ?? qA + TREMOLO_FALLBACK_SPAN_Q,
  }));
}

function _buildGroupsFrom(qOn) {
  // Do NOT filter out entries carrying measureOn (as the tempo derivation
  // does): a measure boundary coincides with a note onset, so such entries
  // carry the very ids this map exists for — q=0 always among them.
  const entries = timemap
    .filter((e) => "qstamp" in e && Array.isArray(e.on) && e.on.length)
    .map((e) => ({ q: e.qstamp, on: e.on }))
    .sort((a, b) => a.q - b.q);
  const tremolos = _tremoloSpans();
  const anchored = new Set(
    (loadedAlignmentJSON?.header?.corrections?.anchors || []).map((a) => a.i),
  );
  const nearestEntry = (q) => {
    let lo = 0;
    let hi = entries.length - 1;
    if (hi < 0) return null;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (entries[mid].q < q) lo = mid + 1;
      else hi = mid;
    }
    let best = entries[lo];
    if (lo > 0 && Math.abs(entries[lo - 1].q - q) < Math.abs(best.q - q)) {
      best = entries[lo - 1];
    }
    return Math.abs(best.q - q) <= GROUP_MATCH_TOL_Q ? best : null;
  };
  const groups = [];
  let cur = null; // the group (or hidden stroke) the current quarter opened
  let matched = 0;
  let strokes = 0; // hidden: events, not groups
  let keptStrokes = 0; // anchored strokes, kept as groups
  let orphaned = 0;
  for (let i = 0; i < qOn.length; i++) {
    const k = qKey(qOn[i]);
    if (!cur || cur.k !== k) {
      const q = qOn[i];
      const entry = nearestEntry(q);
      let ids;
      let stroke = false;
      if (entry) {
        ids = entry.on;
        matched++;
      } else {
        ids = tremolos.filter((t) => t.qA < q && q < t.qB).map((t) => t.id);
        stroke = ids.length > 0;
        if (stroke) strokes++;
        else orphaned++;
      }
      cur = { k, q, eventIxs: [], ids, page: 0, xScore: null, hidden: stroke };
      if (!stroke) groups.push(cur);
    }
    cur.eventIxs.push(i);
    if (cur.hidden && anchored.has(i)) {
      cur.hidden = false;
      groups.push(cur);
      strokes--;
      keptStrokes++;
    }
  }
  for (const g of groups) delete g.hidden;
  _lastGroupStats = { matched, strokes, keptStrokes, orphaned };
  if (strokes || keptStrokes || orphaned) {
    console.log(
      `fix mode: ${groups.length} onsets; ${strokes} tremolo strokes are ` +
        `events without ticks, ${keptStrokes} kept as ticks for their anchors, ` +
        `${orphaned} found nothing to attach to`,
    );
  }
  return groups;
}

/** How the last group build resolved score elements (test surface). */
let _lastGroupStats = null;

/**
 * The reference-time table the events are indexed into: the score's live
 * ref_onset, or — score-less — the reference's own detected onsets, as flux
 * peaks or perceived attacks after the snap toggle. A group's identity in audio
 * mode is its event's entry here (target anchors are keyed by it), so every
 * such read goes through these accessors. Read live, never cached on the
 * group: score↔ref edits move ref_onset in place.
 */
function _refOnsetTable() {
  const r = _fix?.refOnsets;
  if (r) return _snapTarget === "perceived" && r.pat.length ? r.pat : r.peaks;
  return scoreAlignment.ref_onset;
}

function _eventRefT(i) {
  return _refOnsetTable()[i];
}

function _groupRefT(group) {
  return _eventRefT(group.eventIxs[0]);
}

/**
 * Score-less: the target anchor on a group, laid under EITHER of its onset's
 * times (peak or perceived attack — the lists are index-aligned), so flipping
 * the snap toggle never detaches an anchor from its tick. Elsewhere the plain
 * lookup by the group's reference time.
 */
function _groupTargetAnchor(group) {
  const f = _fix;
  const a = findTargetAnchor(_corrections, f.targetFile, _groupRefT(group));
  if (a || !f.refOnsets) return a;
  const i = group.eventIxs[0];
  const alt = _refOnsetTable() === f.refOnsets.pat ? f.refOnsets.peaks : f.refOnsets.pat;
  return Number.isFinite(alt[i]) ? findTargetAnchor(_corrections, f.targetFile, alt[i]) : null;
}

/** The reference time a group's anchor is (or will be) stored under: its
 *  existing anchor's, so a re-commit or a neighbour search never splits it. */
function _groupKeyRefT(group) {
  if (!_fix?.refOnsets) return _groupRefT(group);
  return _groupTargetAnchor(group)?.refT ?? _groupRefT(group);
}

/**
 * A group's CURRENT time on the STRIP's timeline — read live, so refills show
 * through. Score↔ref: the reference onset itself. Audio-to-audio: that onset
 * projected through the target recording's live grid (score → ref → target,
 * the composed map). The strip, the ticks, the follower, the audition, and
 * every gesture read this and nothing else, so the two modes share the loop.
 */
function _groupStripTime(group) {
  return _eventStripTime(group.eventIxs[0]);
}

function _eventStripTime(i) {
  const f = _fix;
  if (f?.mode === "audio") return f.projOn ? f.projOn[i] : _refToTarget(_eventRefT(i));
  return _eventRefT(i);
}

function _eventStripOff(i) {
  const f = _fix;
  const off = scoreAlignment?.ref_offset;
  if (!Array.isArray(off)) return undefined;
  if (f?.mode === "audio") return f.projOff ? f.projOff[i] : _refToTarget(off[i]);
  return off[i];
}

/**
 * Reference time → the target recording's time through its LIVE grid:
 * piecewise-linear over the reference raster, edge-slope extrapolation beyond
 * it (engine/time-map.js's discipline — never clamped, since a late-starting
 * recording legitimately maps the reference's opening to negative seconds).
 */
function _refToTarget(refT) {
  const f = _fix;
  if (!Number.isFinite(refT) || !f?.targetFile) return refT;
  const rg = alignmentGrids[f.refFile];
  const tg = alignmentGrids[f.targetFile];
  if (!rg || !tg || rg.length !== tg.length || rg.length < 2) return refT;
  let k = _lowerBound(rg, refT); // first raster index with rg[k] >= refT
  if (k <= 0) k = 1;
  if (k >= rg.length) k = rg.length - 1;
  const x0 = rg[k - 1];
  const x1 = rg[k];
  return tg[k - 1] + ((refT - x0) / Math.max(x1 - x0, 1e-9)) * (tg[k] - tg[k - 1]);
}

/**
 * Target time → reference time through the target's LIVE grid: the inverse of
 * _refToTarget. A binary search finds the raster interval, the reference
 * raster is interpolated across it, and beyond the grid the edge slope
 * extrapolates. A flat stretch of the target grid (the recording holding
 * still while the reference moves on) maps to its FIRST sample. The
 * score-less reference playhead reads this; C's right ear will too.
 */
function _targetToRef(t) {
  const f = _fix;
  if (!Number.isFinite(t) || !f?.targetFile) return t;
  const rg = alignmentGrids[f.refFile];
  const tg = alignmentGrids[f.targetFile];
  if (!rg || !tg || rg.length !== tg.length || rg.length < 2) return t;
  let k = _lowerBound(tg, t); // first raster index with tg[k] >= t
  if (k <= 0) k = 1;
  if (k >= tg.length) k = tg.length - 1;
  const d = tg[k] - tg[k - 1];
  if (!(d > 1e-9)) return rg[k - 1]; // flat at an edge: nothing to extrapolate by
  return rg[k - 1] + ((t - tg[k - 1]) / d) * (rg[k] - rg[k - 1]);
}

/**
 * Audio mode: every event's onset and offset projected into the target's
 * timeline, refreshed after any change to the target's grid (commit, undo,
 * redo, revert). The audition renders from these tables and the ticks read
 * them, so what is heard and what is drawn come from one projection.
 */
function _recomputeProjection(f) {
  if (f.mode !== "audio") return;
  const on = _refOnsetTable();
  const off = scoreAlignment?.ref_offset;
  const n = on.length;
  const pOn = new Array(n);
  const pOff = new Array(n);
  for (let i = 0; i < n; i++) {
    pOn[i] = _refToTarget(on[i]);
    pOff[i] = Array.isArray(off) ? _refToTarget(off[i]) : undefined;
  }
  f.projOn = pOn;
  f.projOff = pOff;
  // Score-less: the warped right ear follows the same grids from its next grain.
  const a = f.aud;
  if (f.scoreless && a?.warp && a.stretch) {
    a.stretch.port.postMessage({ type: "warpGrid", ..._warpGrids(f), sentAt: a.ctx.currentTime });
    a.warp.gridPosts++; // test surface
    a.warp.lastPostAt = performance.now();
  }
}

/** The grids the warped right ear maps through, as copies for the worklet. */
function _warpGrids(f) {
  return {
    rg: Float64Array.from(alignmentGrids[f.refFile] || []),
    tg: Float64Array.from(alignmentGrids[f.targetFile] || []),
  };
}

/**
 * Score-less: the right ear is the reference recording itself, which the
 * stretch worklet warps onto the recording's time through the live grids
 * (pitch kept, its own WSOLA grain per channel-0 grain). Level-matched to the
 * recording by median frame RMS — both ears are recordings, so the gain is
 * near 1 — and never past the peak clamp. The worklet takes the samples.
 */
function _loadWarp(f, a, node) {
  const ref = f.refEarPcm;
  f.refEarPcm = null;
  const recLevel = _medianFrameRms(a.buffer.getChannelData(0));
  const refLevel = _medianFrameRms(ref);
  let peak = 0;
  for (let i = 0; i < ref.length; i++) {
    const v = ref[i] < 0 ? -ref[i] : ref[i];
    if (v > peak) peak = v;
  }
  const peakGain = peak > 1e-6 ? 0.98 / peak : 1;
  const gain = refLevel > 0 ? Math.min(peakGain, recLevel / refLevel) : 1;
  a.warp = { gain, levels: { rec: recLevel, ref: refLevel, peakGain }, gridPosts: 0 };
  node.port.postMessage({ type: "warp", ref, ..._warpGrids(f), gain }, [ref.buffer]);
  console.log(
    `fix mode: warped reference ear — reference ${refLevel.toFixed(4)} RMS, ` +
      `recording ${recLevel.toFixed(4)} → gain ${gain.toFixed(4)}`,
  );
}

/** The onset/offset tables the audition renders from: the live ref tables
 *  (score↔ref) or the projection into the target (audio-to-audio). */
function _audTables(f) {
  if (f.mode === "audio" && f.projOn) return { on: f.projOn, off: f.projOff };
  if (f.scoreless) return { on: [], off: [] }; // no projection yet, and no synth to render
  return { on: scoreAlignment.ref_onset, off: scoreAlignment.ref_offset };
}

/** The target recording's live grid (audio mode), looked up on every use:
 *  "Revert all" replaces the array, and the alignment JSON aliases it. */
function _targetGrid() {
  const f = _fix;
  return f?.targetFile ? alignmentGrids[f.targetFile] : null;
}

/** The STRIP recording's duration — the correction model's upper corner.
 *  The decoded audition is exact; the worker's readiness reply and the stored
 *  strip peaks agree to within a frame, which is all the corner bound needs. */
function _refDuration() {
  const f = _fix;
  return (
    f?.aud?.duration ??
    (f?.mode === "audio" ? f?.targetInfo?.duration : f?.workerEvents?.ref_duration) ??
    f?.stripSource?.duration ??
    0
  );
}

// ---------------------------------------------------------------------------
// DOM skeleton
// ---------------------------------------------------------------------------

/**
 * A nav checkbox in listen mode's own shape: <span><input><label></span>.
 * Returns [row, input] — the input keeps the id the specs and CSS know it by,
 * and `checked` is the state (these were aria-pressed buttons before).
 * It blurs itself after a click for the reason the sliders do: a focused
 * control swallows the keys fix mode's own handler needs (Space above all).
 */
function _navCheckbox(id, labelText, title, checked, onChange) {
  const row = document.createElement("span");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.id = id;
  input.title = title;
  input.checked = checked;
  const label = document.createElement("label");
  label.htmlFor = id;
  label.title = title;
  label.textContent = labelText;
  input.addEventListener("change", () => {
    onChange(input.checked);
    input.blur();
  });
  row.append(input, label);
  return [row, input];
}

/** A slider's end label: an emoji hint, in the manner of the zoom control's
 *  icon. Decorative — every slider carries its own aria-label. */
function _sliderIcon(glyph, title) {
  const el = document.createElement("span");
  el.className = "fix-slider-icon";
  el.textContent = glyph;
  el.title = title;
  el.setAttribute("aria-hidden", "true");
  return el;
}

/** Nav buttons on loan to the correction region, with the place to put each
 *  back (the parent AND the next sibling, so the row order survives). */
const FIX_BORROWED_IDS = [
  "undo-btn",
  "redo-btn",
  "revert-all-btn",
  "download-json-btn",
];
let _borrowedNav = null;

function _borrowNavActions(slots, fallback) {
  _borrowedNav = [];
  for (const id of FIX_BORROWED_IDS) {
    const el = document.getElementById(id);
    if (!el) continue;
    _borrowedNav.push({ el, parent: el.parentElement, next: el.nextSibling });
    (slots[id] || fallback).appendChild(el);
  }
}

function _returnNavActions() {
  for (const b of _borrowedNav || []) {
    try {
      b.parent?.insertBefore(b.el, b.next);
    } catch (_) {
      b.parent?.appendChild(b.el);
    }
  }
  _borrowedNav = null;
}

function _buildDom(contentEl, waveformsEl) {
  const f = _fix;
  waveformsEl.style.display = "none";
  // Annotation chrome stands down while correcting: the ribbon is irrelevant
  // here AND is fixed to the viewport bottom, where it covered the strip's
  // lower 40 px — the anchor glyphs among them. The pencil tab goes with it,
  // because the drawer it opens pads the body by 380 px, which would resize
  // the score pane (and its prewarmed fit) mid-session.
  document.body.classList.add("fix-mode-open");

  const root = document.createElement("div");
  root.id = "fix-mode";
  // Score-less: no score pane; the strip and its lanes take the height.
  if (_fix.scoreless) root.classList.add("fix-scoreless");

  // The correction controls live in the LEFT NAV, not in a header strip over
  // the score. Neither of the nav's own regions means anything while
  // correcting — Controls drives the hidden waveform pane, Waveforms lists
  // recordings that cannot be switched to — so both stand down (CSS, on
  // body.fix-mode-open) and this region takes their place. Two consequences
  // the build depends on: the content pane belongs entirely to the score and
  // the strip (no header, so _measurePaneDims has none either), and the main
  // transport stays exactly where it is and drives the audition instead of
  // the hidden recording (see fixTransport).
  const navRegion = document.createElement("div");
  navRegion.className = "nav-region";
  navRegion.id = "region-fix";
  const navCard = document.createElement("div");
  navCard.className = "nav-card";
  const navHead = document.createElement("div");
  navHead.className = "nav-section-header";
  navHead.textContent = "Correction";
  const navBody = document.createElement("div");
  navBody.className = "nav-section-body grow";
  navCard.append(navHead, navBody);
  navRegion.appendChild(navCard);

  // The exit is a round × at the score pane's top-right corner (user,
  // 2026-09-03: in a short window the nav's last button fell off screen), not
  // a nav button; Escape is its keyboard twin. Absolutely positioned inside
  // the root, so the pane's layout — and the prewarm fit — never move for it.
  const exitBtn = document.createElement("button");
  exitBtn.type = "button";
  exitBtn.id = "fix-exit";
  exitBtn.className = "fix-exit-corner";
  exitBtn.textContent = "✕";
  exitBtn.setAttribute("aria-label", "Exit correction mode");
  exitBtn.title =
    "Exit correction mode (Escape): closes the correction screen and returns " +
    "to the listening mode. Edits stay in the loaded alignment until you save.";
  exitBtn.addEventListener("click", () => exitFixMode());

  // The audition has no play button of its own: the main transport's is it
  // (fixTransport routes the click, _updatePlayBtn owns its glyph and its
  // disabled state while the session lasts, and _restoreTransport puts both
  // back at exit).
  const playBtn = document.getElementById("playpause");

  // Auto-page (remembered): playback turns the page at its end; off, it
  // stops at the page boundary.
  const [pageOnlyRow, pageOnlyBtn] = _navCheckbox(
    "fix-auto-page",
    "Auto-page",
    "Turn the page when playback reaches its end — off: play only the current " +
      "page, stopping at its boundary",
    !_pageOnly,
    (on) => {
      _pageOnly = !on;
      _savePrefBool("fix-auto-page", on);
      _scheduleRedraw(); // the run-on veil
    },
  );

  // Auto-replay (remembered): each fix replays its span; off, R replays the
  // last fix on demand.
  const [replayRow, replayBtn] = _navCheckbox(
    "fix-auto-replay",
    "Auto-replay",
    "Replay the span around each fix once it is committed — off: the fix is " +
      "still committed, and R replays the last fix on demand",
    !_replaySuppressed,
    (on) => {
      _replaySuppressed = !on;
      _savePrefBool("fix-auto-replay", on);
    },
  );

  // Snap-to-onset (sticky): a dragged tick lands on the nearest onset detected
  // in the recording within a few pixels; Alt while dragging places freely.
  const [snapRow] = _navCheckbox(
    "fix-snap-onsets",
    "Magnet",
    "A dragged onset snaps to the nearest detected onset within a few pixels" +
      (f.scoreless
        ? ", and a tick added on the reference lands on the onset curve's nearest peak"
        : "") +
      " — hold Alt to place freely",
    _snapOnsets,
    (on) => {
      _snapOnsets = on;
      _paintRefGuide();
    },
  );

  // The v2 lanes (sticky): each adds a lane beneath the waveform at the same
  // time→x mapping, and the strip grows to hold it. The waveform's switch
  // gives its room to the others instead (see _laneWave).
  const [waveRow] = _navCheckbox(
    "fix-lane-wave",
    "Waveform",
    "Show the recording's waveform — off, the strip keeps its height and the " +
      "other lanes take the room",
    _laneWave,
    (on) => _setLane("wave", on),
  );
  const [specRow] = _navCheckbox(
    "fix-lane-spec",
    "Spectrogram",
    "Show a mel spectrogram of the recording beneath the waveform",
    _laneSpec,
    (on) => _setLane("spec", on),
  );
  const [onsetRow] = _navCheckbox(
    "fix-lane-onset",
    "Onset curve",
    "Show the recording's onset-strength curve with its detected onsets " +
      "(the snap targets)",
    _laneOnset,
    (on) => _setLane("onset", on),
  );

  /** A compact nav select (blurs after a choice, like the checkboxes). */
  const mkSelect = (id, title, options, value, onChange) => {
    const sel = document.createElement("select");
    sel.id = id;
    sel.title = title;
    sel.setAttribute("aria-label", title);
    for (const [v, label] of options) {
      const o = document.createElement("option");
      o.value = String(v);
      o.textContent = label;
      sel.appendChild(o);
    }
    sel.value = String(value);
    sel.addEventListener("change", () => {
      onChange(sel.value);
      sel.blur();
    });
    return sel;
  };

  // What a snap lands on: the detected (spectral-flux) onset, or the perceived
  // attack — usually a little EARLIER, since the flux peaks late in the rise
  // (82 % of the Fledermaus corpus's onsets, median 24 ms; measured 2026-09-29).
  // Radios in the listening interface's own shape (user, round 2), on their
  // own row under the switch.
  const snapTargetRow = document.createElement("span");
  snapTargetRow.className = "fix-snap-target-row";
  snapTargetRow.id = "fix-snap-target";
  for (const [v, label, title] of [
    ["flux", "detected", "Snap to the detected onset (the spectral-flux peak)"],
    [
      "perceived",
      "perceived",
      "Snap to the perceived attack — usually a little earlier than the detected onset",
    ],
  ]) {
    const r = document.createElement("input");
    r.type = "radio";
    r.name = "fix-snap-target";
    r.id = `fix-snap-target-${v}`;
    r.value = v;
    r.checked = _snapTarget === v;
    r.title = title;
    r.addEventListener("change", () => {
      if (!r.checked) return;
      _snapTarget = v;
      r.blur();
      // Score-less, the ticks themselves follow the toggle.
      if (_fix?.refOnsets) _recomputeProjection(_fix);
      _scheduleRedraw();
    });
    const l = document.createElement("label");
    l.htmlFor = r.id;
    l.title = title;
    l.textContent = label;
    snapTargetRow.append(r, l);
  }

  // "Move to nearest onset" as an icon (arrow into a magnet) at the end of the
  // Snap row — the words live in its tooltip; S is the keyboard twin.
  const snapBtn = document.createElement("button");
  snapBtn.type = "button";
  snapBtn.id = "fix-snap-sel";
  snapBtn.className = "fix-icon-btn";
  snapBtn.textContent = "⚡\u{1F9F2}";
  snapBtn.setAttribute("aria-label", "Move to nearest onset");
  snapBtn.title =
    "Move to nearest onset (S): the selected onset — or the marquee / Shift+click " +
    "selection, A for the page — each to its nearest onset within 250 ms";
  snapBtn.addEventListener("mousedown", (e) => e.preventDefault());
  snapBtn.addEventListener("click", () => {
    _snapSelectionToOnsets().catch((err) =>
      console.error("fix mode: move to onset failed:", err),
    );
  });
  snapRow.appendChild(snapBtn);

  // Spectrogram configuration (sticky, re-requested from the engine on change;
  // shown only while the lane is).
  const specCfg = document.createElement("div");
  specCfg.className = "fix-spec-cfg";
  specCfg.hidden = !(_laneSpec || (f.scoreless && _refLaneOn.spec));
  const cfgRow1 = document.createElement("span");
  const cfgRow2 = document.createElement("span");
  cfgRow1.append(
    mkSelect(
      "fix-spec-nfft",
      "Spectrogram window size (FFT)",
      [
        [512, "512"],
        [1024, "1024"],
        [2048, "2048"],
        [4096, "4096"],
      ],
      _specCfg.nFft,
      (v) => _setSpecCfg({ nFft: Number(v) }),
    ),
    mkSelect(
      "fix-spec-window",
      "Spectrogram window type",
      [
        ["hann", "Hann"],
        ["hamming", "Hamming"],
        ["blackman", "Blackman"],
        ["rect", "Rect."],
      ],
      _specCfg.window,
      (v) => _setSpecCfg({ window: v }),
    ),
  );
  cfgRow2.append(
    mkSelect(
      "fix-spec-overlap",
      "Spectrogram window overlap",
      [
        [0.5, "50 %"],
        [0.75, "75 %"],
        [0.875, "87.5 %"],
      ],
      _specCfg.overlap,
      (v) => _setSpecCfg({ overlap: Number(v) }),
    ),
    mkSelect(
      "fix-spec-mels",
      "Spectrogram mel bands",
      [
        [32, "32 bands"],
        [64, "64 bands"],
        [96, "96 bands"],
        [128, "128 bands"],
      ],
      _specCfg.nMels,
      (v) => _setSpecCfg({ nMels: Number(v) }),
    ),
  );
  // Frequency scale and the optional Hz labels (labels are display-only).
  const cfgRow3 = document.createElement("span");
  cfgRow3.append(
    mkSelect(
      "fix-spec-scale",
      "Spectrogram frequency scale",
      [
        ["mel", "mel"],
        ["log", "log"],
        ["linear", "linear"],
      ],
      _specCfg.scale,
      (v) => _setSpecCfg({ scale: v }),
    ),
  );
  const [labelsRow] = _navCheckbox(
    "fix-spec-labels",
    "Hz",
    "Label the spectrogram's frequency axis",
    _specCfg.labels,
    (on) => _setSpecCfg({ labels: on }),
  );
  labelsRow.className = "fix-spec-labels-row";
  cfgRow3.appendChild(labelsRow);
  specCfg.append(cfgRow1, cfgRow2, cfgRow3);

  // Playback speed (pitch preserved via the stretch worklet). The % button
  // is the "back to 100%" affordance and lights up whenever speed ≠ 100%.
  const speed = document.createElement("span");
  speed.className = "fix-speed";
  speed.title =
    "Playback speed (pitch preserved) — click the % to return to 100%";
  const speedInput = document.createElement("input");
  speedInput.type = "range";
  speedInput.min = "50";
  speedInput.max = "100";
  speedInput.step = "5";
  speedInput.value = "100";
  speedInput.disabled = true; // enabled once the stretch worklet attaches
  speedInput.setAttribute("aria-label", "Playback speed (%)");
  const speedSlow = _sliderIcon("\u{1F422}", "Slower");
  const speedFast = _sliderIcon("\u{1F483}", "Full speed");
  const speedReset = document.createElement("button");
  speedReset.type = "button";
  speedReset.className = "fix-speed-reset";
  speedReset.textContent = "100%";
  speedReset.title = "Back to full speed";
  speedReset.disabled = true;
  speedInput.addEventListener("input", () => {
    _audSetRate(Number(speedInput.value) / 100);
  });
  // Give the keyboard back once the thumb is released (as the balance does).
  speedInput.addEventListener("pointerup", () => speedInput.blur());
  speedReset.addEventListener("mousedown", (e) => e.preventDefault());
  speedReset.addEventListener("click", () => {
    _audSetRate(1);
  });
  speed.append(speedSlow, speedInput, speedFast, speedReset);

  // What the second sound is: the synth (score-less, the reference) in the
  // right ear, or clicks on the ticks with the recording in both ears (UI
  // note 5). Radios in the snap target's shape, on their own row over the
  // slider they re-purpose.
  const earRow = document.createElement("span");
  earRow.className = "fix-snap-target-row fix-ear-row";
  earRow.id = "fix-ear";
  const earRadios = {};
  for (const [v, label, title] of [
    [
      "synth",
      f.scoreless ? "reference" : "synth",
      `Right ear: ${_rightEar()}; the slider is the balance between the ears`,
    ],
    [
      "clicks",
      "clicks",
      "Both ears: the recording, and a click on every tick where it stands now; " +
        "the slider mixes the two",
    ],
  ]) {
    const r = document.createElement("input");
    r.type = "radio";
    r.name = "fix-ear";
    r.id = `fix-ear-${v}`;
    r.value = v;
    r.checked = _earMode === v;
    r.title = title;
    r.addEventListener("change", () => {
      if (!r.checked) return;
      r.blur();
      _setEarMode(v);
    });
    const l = document.createElement("label");
    l.htmlFor = r.id;
    l.title = title;
    l.textContent = label;
    earRow.append(r, l);
    earRadios[v] = r;
  }

  // Real-time L/R balance: left ear = the recording, right ear = the synth;
  // in Clicks mode, the recording ↔ clicks mix (_syncEarControls).
  const balance = document.createElement("span");
  balance.className = "fix-balance";
  const balanceL = _sliderIcon("\u{1F3BB}", "");
  const balanceInput = document.createElement("input");
  balanceInput.type = "range";
  balanceInput.min = "-100";
  balanceInput.max = "100";
  balanceInput.step = "5";
  const balanceR = _sliderIcon("", "");
  balanceInput.addEventListener("input", () => {
    const v = Number(balanceInput.value) / 100;
    if (_earMode === "clicks") _clickMix = v;
    else _audBalance = v;
    if (_fix?.aud) _applyAudBalance(_fix.aud);
  });
  f.earEls = { radios: earRadios, balance, balanceInput, balanceL, balanceR };
  _syncEarControls(f);
  // Give the keyboard back to the fix screen once the thumb is released
  // (a focused range input would otherwise swallow the arrow keys).
  balanceInput.addEventListener("pointerup", () => balanceInput.blur());
  balance.append(balanceL, balanceInput, balanceR);

  const title = document.createElement("span");
  title.className = "fix-title";
  // The card is already headed "Correction", so the line carries only what
  // that header cannot: which two things are being aligned.
  title.textContent =
    f.mode === "audio" ? `${f.refFile} ↔ ${f.targetFile}` : `score ↔ ${f.refFile}`;

  // Page arrows of its own would duplicate the transport's skip buttons,
  // which turn pages while the session is open; what is left here is the
  // READOUT, beside the controls it belongs with.
  const pageCtl = document.createElement("span");
  pageCtl.className = "fix-page-ctl";
  // "Page n / N" with n an integer field: type a page and press Enter (the
  // user's ruling, 2026-11-11). Score-less, a clock range leads the line.
  const pageLabel = document.createElement("span");
  pageLabel.className = "fix-page-label";
  const pagePrefix = document.createElement("span");
  pagePrefix.className = "fix-page-prefix";
  const pageInput = document.createElement("input");
  pageInput.type = "number";
  pageInput.id = "fix-page-input";
  pageInput.className = "fix-page-input";
  pageInput.min = "1";
  pageInput.step = "1";
  pageInput.title = "Go to page: type a number and press Enter (Home / End: first / last page)";
  pageInput.setAttribute("aria-label", "Page number");
  const pageTotal = document.createElement("span");
  pageTotal.className = "fix-page-total";
  pageLabel.append(pagePrefix, pageInput, pageTotal);
  pageInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      _gotoPage(Number(pageInput.value));
      pageInput.blur(); // the keyboard goes back to the correction screen
    } else if (e.key === "Escape") {
      // Put the current page back BEFORE the blur, or the blur's change
      // event would go to the abandoned number.
      e.preventDefault();
      if (_fix) pageInput.value = String(_fix.page);
      pageInput.blur();
    }
  });
  // The spinner arrows (and a typed value left by Tab) turn the page too.
  pageInput.addEventListener("change", () => _gotoPage(Number(pageInput.value)));
  pageInput.addEventListener("blur", () => _syncPageInput());
  // Score zoom beside the page readout: fit, fill width / height, or a
  // percentage of the fit (+ / − step it); the pane scrolls when it overflows.
  const zoomSel = mkSelect(
    "fix-score-zoom",
    "Score zoom: fit the page, fill the width or height, or a percentage of the fit (+ / −)",
    [
      ["fit", "Fit page"],
      ["width", "Fill width"],
      [75, "75 %"],
      [100, "100 %"],
      [125, "125 %"],
      [150, "150 %"],
      [200, "200 %"],
      [300, "300 %"],
      [400, "400 %"],
      [500, "500 %"],
      [600, "600 %"],
      [800, "800 %"],
    ],
    _scoreZoom.mode === "pct" ? _scoreZoom.pct : _scoreZoom.mode,
    (v) => {
      if (v === "fit" || v === "width") _setScoreZoom(v);
      else _setScoreZoom("pct", Number(v));
    },
  );
  if (f.scoreless) pageCtl.append(pageLabel); // no score to zoom
  else pageCtl.append(pageLabel, zoomSel);
  // "Go to section": the MEI's sections, each leading to its first onset
  // with the seek's usual run-up (user, 2026-11-18; the 2026-11-11 ruling
  // said its first page). The menu shows the section being played, and
  // holds still while it is in use. Score-less, there is no MEI.
  const sections = f.scoreless ? [] : _scoreSections();
  f.sections = sections.length ? _withSectionSpans(sections) : [];
  const sectionSel = sections.length
    ? mkSelect(
        "fix-section",
        "Go to a section of the score: playback starts just before its first note",
        [
          ["", "Go to section…"],
          ...sections.map((s, k) => [k, s.name]),
        ],
        "",
        (v) => {
          if (v !== "") _gotoSection(f.sections[Number(v)]);
        },
      )
    : null;
  if (sectionSel) {
    // Opened, the menu offers every section afresh — the one being played
    // included, which a native select would not report as a change — and
    // follows playback again once it lets go (mkSelect blurs after a pick).
    // Nested sections are indented under their parent in the open list
    // only; closed, the menu shows the name alone (user, 2026-11-18).
    // Non-breaking spaces: an option's leading ordinary spaces collapse.
    const indent = (on) =>
      f.sections.forEach((s, k) => {
        if (!s.depth) return;
        sectionSel.options[k + 1].textContent = (on ? "\u00a0\u00a0\u00a0".repeat(s.depth) : "") + s.name;
      });
    sectionSel.addEventListener("focus", () => {
      sectionSel.value = "";
      indent(true);
    });
    sectionSel.addEventListener("blur", () => {
      indent(false);
      _syncSectionMenu();
    });
    sectionSel.addEventListener("animationend", () => sectionSel.classList.remove("fix-section-cue"));
    sectionSel.addEventListener("keydown", (e) => {
      // Escape lets go of the menu; it must not reach fix mode's own
      // handler, where a bare Escape exits the session.
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        sectionSel.blur();
      }
    });
  }
  f.sectionSel = sectionSel;

  const chip = document.createElement("span");
  chip.className = "fix-chip";
  chip.dataset.state = "idle";

  // The controls in FIELDSETS, the listening interface's own shape (user,
  // round 3): collapsible legends (listen.js's document-level delegation
  // toggles them and persists the state by id; the state is restored here),
  // one group per concern. Exit sits last, away from the controls used while
  // correcting.
  const fieldset = (id, label, title) => {
    const fs = document.createElement("fieldset");
    fs.className = "collapsible-fieldset fix-fs";
    fs.id = id;
    const legend = document.createElement("legend");
    legend.title = title;
    legend.append(label, " ");
    const arrow = document.createElement("span");
    arrow.className = "collapse-arrow";
    arrow.textContent = "▾";
    legend.appendChild(arrow);
    const body = document.createElement("div");
    body.className = "fieldset-body";
    fs.append(legend, body);
    try {
      if (localStorage.getItem(`fieldset-collapsed-${id}`) === "true") {
        fs.classList.add("collapsed");
      }
    } catch (_) {}
    return { fs, body };
  };
  const fsScore = f.scoreless
    ? fieldset("fix-fs-score", "Pages", "Collapse / expand the page readout")
    : fieldset("fix-fs-score", "Score", "Collapse / expand the score controls");
  fsScore.body.append(pageCtl);
  if (sectionSel) fsScore.body.append(sectionSel);
  // The view: by page, or the continuous score with its own two scales (the
  // score's stretch, the strip's seconds per view). Score-less has no score.
  let viewSel = null;
  let contRow = null;
  if (!f.scoreless) {
    const row = (cls, forId, text, sel) => {
      const r = document.createElement("div");
      r.className = `fix-nav-row ${cls}`;
      const l = document.createElement("label");
      l.htmlFor = forId;
      l.textContent = text;
      l.title = sel.title;
      r.append(l, sel);
      return r;
    };
    viewSel = mkSelect(
      "fix-view-mode",
      "How the score is laid out: one system per page, or continuous — the whole piece as " +
        "one system that scrolls under the playhead, over a strip at a fixed time scale",
      [
        ["page", "By page"],
        ["scroll", "Continuous"],
      ],
      _viewMode,
      (v) => {
        _setViewMode(v).catch((err) => console.error("fix mode: view change failed:", err));
      },
    );
    const spacingSel = mkSelect(
      "fix-cont-spacing",
      "How far the continuous score is stretched sideways (the score is laid out again)",
      CONT_SPACING_CHOICES.map((v) => [v, `${Math.round((v / 0.25) * 100)} %`]),
      _contSpacing,
      (v) => {
        _setContSpacing(Number(v)).catch((err) => console.error("fix mode: re-spacing failed:", err));
      },
    );
    const secSel = mkSelect(
      "fix-cont-zoom",
      "The strip's time scale in the continuous view: matched to the score's own pace, " +
        "or a fixed number of seconds across the strip",
      [["match", "match score"], ...CONT_SEC_CHOICES.map((v) => [v, `${v} s`])],
      _contSecPerView === null ? "match" : _contSecPerView,
      (v) => _setContSecPerView(v === "match" ? null : Number(v)),
    );
    const followSel = mkSelect(
      "fix-cont-follow",
      "How the view follows playback: scroll — the playhead stays at the middle and the " +
        "score passes under it; page — the view stands still while the playhead crosses " +
        "it, then moves on in one glide, the last whole bar becoming the first",
      [
        ["scroll", "Scroll"],
        ["page", "Page"],
      ],
      _contFollow,
      (v) => _setContFollow(v),
    );
    contRow = document.createElement("div");
    contRow.className = "fix-cont-row";
    contRow.hidden = _viewMode === "page";
    contRow.append(
      row("fix-cont-spacing-row", "fix-cont-spacing", "Stretch", spacingSel),
      row("fix-cont-zoom-row", "fix-cont-zoom", "Strip", secSel),
      row("fix-cont-follow-row", "fix-cont-follow", "Follow", followSel),
    );
    fsScore.body.append(row("fix-view-row", "fix-view-mode", "View", viewSel), contRow);
    const [followRow] = _navCheckbox(
      "fix-note-follow",
      "Keep notes in view",
      "Scroll a zoomed score so the selected or sounding notes stay visible, the highest " +
        "note first — off: the score stays where you scrolled it",
      _noteFollow,
      (on) => {
        _noteFollow = on;
        if (on && _fix) {
          _fix.noteFollowHeld = false;
          _followNotes();
        }
      },
    );
    followRow.classList.add("fix-note-follow-row");
    fsScore.body.append(followRow);
  }
  const fsPlayback = fieldset("fix-fs-playback", "Playback", "Collapse / expand playback options");
  const runOnSel = mkSelect(
    "fix-run-on",
    "When the page does not turn — Auto-page off, or after you work on a tick during " +
      "playback — playback runs on this far past the page end for context, then " +
      "stops back at the page end",
    RUN_ON_CHOICES.map((s) => [String(s), s > 0 ? `${s} s` : "off"]),
    _runOnSec,
    (v) => {
      _runOnSec = Number(v);
      try {
        localStorage.setItem("fix-run-on", String(_runOnSec));
      } catch (_) {}
      if (_fix) _updateStripWindow();
      _scheduleRedraw();
    },
  );
  const runOnRow = document.createElement("div");
  runOnRow.className = "fix-nav-row fix-run-on-row";
  const runOnLabel = document.createElement("label");
  runOnLabel.htmlFor = "fix-run-on";
  runOnLabel.textContent = "Run-on";
  runOnLabel.title = runOnSel.title;
  runOnRow.append(runOnLabel, runOnSel);
  fsPlayback.body.append(pageOnlyRow, runOnRow, replayRow, speed, earRow, balance);
  const fsSnap = fieldset("fix-fs-snap", "Snap to onsets", "Collapse / expand the snap-to-onset controls");
  // The onset detector (UI note 6): hop and smoothing of the onset curve,
  // whose peaks are the snap targets and, score-less, the ticks. With a score
  // the ticks are the score's, so only the lanes and the snap move.
  const ms = (hop) => `${Math.round((hop / FIX_SR) * 1000)} ms`;
  const onsetCfgRow = document.createElement("span");
  onsetCfgRow.className = "fix-onset-cfg";
  const word = (text, forId, title) => {
    const l = document.createElement("label");
    l.htmlFor = forId;
    l.textContent = text;
    l.title = title;
    return l;
  };
  const hopTitle = "Onset detector: the onset curve's hop — smaller finds onsets earlier and closer together";
  const smoothTitle =
    "Onset detector: the onset curve's smoothing, a moving average over this many frames (off = none)";
  // Each word with its select, unbreakable: in a narrow column the row wraps
  // between the pairs, never inside one.
  const pair = (...els) => {
    const p = document.createElement("span");
    p.className = "fix-onset-pair";
    p.append(...els);
    return p;
  };
  onsetCfgRow.append(
    pair(
      word("hop", "fix-onset-hop", hopTitle),
      mkSelect(
        "fix-onset-hop",
        hopTitle,
        ONSET_HOPS.map((h) => [h, ms(h)]),
        _onsetSettings.hop,
        (v) => _setOnsetCfg({ hop: Number(v) }),
      ),
    ),
    pair(
      word("smooth", "fix-onset-smooth", smoothTitle),
      mkSelect(
        "fix-onset-smooth",
        smoothTitle,
        ONSET_SMOOTHS.map((k) => [k, k === 1 ? "off" : String(k)]),
        _onsetSettings.smooth,
        (v) => _setOnsetCfg({ smooth: Number(v) }),
      ),
    ),
  );
  fsSnap.body.append(snapRow, snapTargetRow, onsetCfgRow);
  const fsLanes = fieldset("fix-fs-lanes", "Lanes", "Collapse / expand the strip's lanes");
  if (f.scoreless) {
    // Two panes, two sets of switches: the recording's (the strip, whose
    // waveform always shows) and the reference's, any of whose lanes may go.
    const subhead = (text) => {
      const d = document.createElement("div");
      d.className = "fix-nav-subhead";
      d.textContent = text;
      return d;
    };
    const refRow = (k, label, what) =>
      _navCheckbox(
        `fix-ref-lane-${k}`,
        label,
        `Show the reference recording's ${what} in the upper pane — with all ` +
          "three off the pane closes and the recording takes the height",
        _refLaneOn[k],
        (on) => _setRefLane(k, on),
      )[0];
    fsLanes.body.append(
      subhead("Recording"),
      waveRow,
      specRow,
      onsetRow,
      subhead("Reference"),
      refRow("wave", "Waveform", "waveform"),
      refRow("spec", "Spectrogram", "mel spectrogram"),
      refRow("onset", "Onset curve", "onset-strength curve"),
      specCfg, // one configuration for both panes' spectrograms
    );
  } else {
    fsLanes.body.append(waveRow, specRow, specCfg, onsetRow);
  }
  // Undo, redo, revert, and Save data are NOT listen-mode controls that
  // happen to sit in the nav — a correction session needs every one of them
  // (undo is unified onto listen.js's stack by ruling, and an unsaveable
  // session would be pointless). They are borrowed from the Controls region
  // rather than duplicated, so their enable/disable wiring keeps working
  // untouched, and handed back at exit.
  const fsEdits = fieldset("fix-fs-edits", "Edits", "Collapse / expand undo, revert, and save");
  const undoRow = document.createElement("div");
  undoRow.className = "fix-nav-row";
  // Unscored-audio gaps (increment 4): the button twin of G.
  const gapRow = document.createElement("div");
  gapRow.className = "fix-nav-row";
  const gapBtn = document.createElement("button");
  gapBtn.type = "button";
  gapBtn.id = "fix-gap-btn";
  gapBtn.textContent = "Gap (G)";
  gapBtn.title =
    "Unscored audio (G): lay a gap from the selected onset to the next — applause, a " +
    "pause, an unwritten repeat — or remove the gap the selected onset bounds. Drag " +
    "either endpoint to place its boundary.";
  gapBtn.addEventListener("mousedown", (e) => e.preventDefault());
  gapBtn.addEventListener("click", () => _toggleGap());
  if (f.mode === "audio") {
    gapBtn.disabled = true;
    gapBtn.title = "Unscored-audio gaps are laid in the score ↔ reference correction.";
  }
  gapRow.appendChild(gapBtn);
  // Distribute (D): the selected span to constant tempo in score time.
  const distBtn = document.createElement("button");
  distBtn.type = "button";
  distBtn.id = "fix-distribute-btn";
  distBtn.textContent = "Distribute (D)";
  distBtn.title =
    "Distribute (D): space the ticks from the first to the last selected at a constant " +
    "tempo in score time, so the rhythm is kept. The ends stay (a free end is anchored), " +
    "and any anchor inside stays and splits the span. The moved ticks are anchored as " +
    "distributed — protected, shown as unreviewed — until Enter or a drag.";
  distBtn.addEventListener("mousedown", (e) => e.preventDefault());
  distBtn.addEventListener("click", () => {
    _distribute().catch((err) => console.error("fix mode: distribute failed:", err));
  });
  if (f.scoreless) {
    distBtn.disabled = true;
    distBtn.title = "Distribute needs a score: it spaces ticks by the score's rhythm.";
  }
  gapRow.appendChild(distBtn);
  // Re-alignment: at once or on demand, and how far
  // ahead. Nothing behind a fix moves either way (see _autoRealign).
  const [autoRow] = _navCheckbox(
    "fix-auto-realign",
    "Re-align automatically",
    "Re-align the span ahead of each fix at once. Off: a fix only pins its tick, " +
      "which then moves only between its neighbours, and the span ahead waits for " +
      "Re-align (Shift+R). Nothing behind a fix ever moves.",
    _autoRealign,
    (on) => {
      _autoRealign = on;
      _syncRealignUi();
    },
  );
  const realignRow = document.createElement("div");
  realignRow.className = "fix-nav-row";
  const realignBtn = document.createElement("button");
  realignBtn.type = "button";
  realignBtn.id = "fix-realign-btn";
  realignBtn.title =
    "Re-align the spans ahead of the fixes pinned since the last re-alignment (Shift+R)";
  const [anchorRow] = _navCheckbox(
    "fix-auto-anchor",
    "Auto-anchor on drag",
    "Anchor each moved tick (drag, Shift+arrows, S), so later fixes cannot move it. " +
      "Off: the tick keeps its new time but stays free. Enter anchors the selected " +
      "tick; Enter again, Backspace, Delete, or a click on its base square unanchors it.",
    _autoAnchor,
    (on) => {
      _autoAnchor = on;
    },
  );
  realignBtn.addEventListener("mousedown", (e) => e.preventDefault());
  realignBtn.addEventListener("click", () => {
    _realignPending().catch((err) => console.error("fix mode: re-align failed:", err));
  });
  const horizonSel = mkSelect(
    "fix-horizon",
    "How far ahead of a fix the re-alignment reaches: to the next anchor or this " +
      "far, whichever comes first — the note there keeps its time",
    HORIZON_CHOICES.map((s) => [
      String(s),
      !Number.isFinite(s) ? "to next anchor" : s >= 60 ? `${s / 60} min ahead` : `${s} s ahead`,
    ]),
    _horizonSec,
    (v) => {
      _horizonSec = Number(v);
      _scheduleRedraw();
    },
  );
  realignRow.appendChild(realignBtn);
  const horizonRow = document.createElement("div");
  horizonRow.className = "fix-nav-row fix-horizon-row";
  const horizonLabel = document.createElement("label");
  horizonLabel.htmlFor = "fix-horizon";
  horizonLabel.textContent = "Reach";
  horizonLabel.title = horizonSel.title;
  horizonRow.append(horizonLabel, horizonSel);
  const bendSel = mkSelect(
    "fix-bend",
    "How far back a tick dragged back bends the ticks behind it: a smooth fall-off " +
      "of this width, reaching zero at the previous anchor. Off: only the ticks it " +
      "would collide with are pushed along",
    BEND_CHOICES.map((s) => [String(s), s > 0 ? `${s} s` : "off"]),
    _bendSec,
    (v) => {
      _bendSec = Number(v);
      _scheduleRedraw();
    },
  );
  const bendRow = document.createElement("div");
  bendRow.className = "fix-nav-row fix-bend-row";
  const bendLabel = document.createElement("label");
  bendLabel.htmlFor = "fix-bend";
  bendLabel.textContent = "Bend";
  bendLabel.title = bendSel.title;
  bendRow.append(bendLabel, bendSel);
  // How the score refill fills the span between anchors (see _refillChoice).
  const refillNames = { shift: "shift", dlnco: "onsets", chroma: "chroma" };
  const refillSel = mkSelect(
    "fix-refill",
    "How a re-alignment refills the notes between anchors. Shift: the stored " +
      "alignment keeps its shape and follows each fix over about a second. Onsets: a " +
      "fresh match of chroma and note onsets (DLNCO). Chroma: the match of 0.144 and " +
      "before. Auto: shift where the alignment wizard's fine pass made the alignment " +
      "(0.143.0 on), else onsets",
    REFILL_CHOICES.map((c) => [
      c,
      c === "auto" ? `auto (${refillNames[_autoRefillMethod()]})` : refillNames[c],
    ]),
    _refillChoice,
    (v) => {
      _refillChoice = v;
      try {
        localStorage.setItem(REFILL_STORE_KEY, v);
      } catch (_) {}
    },
  );
  const refillRow = document.createElement("div");
  refillRow.className = "fix-nav-row fix-refill-row";
  const refillLabel = document.createElement("label");
  refillLabel.htmlFor = "fix-refill";
  refillLabel.textContent = "Refill";
  refillLabel.title = refillSel.title;
  refillRow.append(refillLabel, refillSel);
  if (f.mode === "audio") {
    refillSel.disabled = true;
    refillSel.title = "The refill choice applies to the score ↔ reference correction.";
  }
  fsEdits.body.append(undoRow, gapRow, anchorRow, autoRow, realignRow, horizonRow, bendRow);
  if (!f.scoreless) fsEdits.body.append(refillRow);
  // Reset settings: a quiet control under the fieldsets, apart from the edit
  // buttons (Revert undoes alignment edits; this touches only the settings).
  const resetPrefsBtn = document.createElement("button");
  resetPrefsBtn.type = "button";
  resetPrefsBtn.id = "fix-reset-prefs";
  resetPrefsBtn.className = "fix-reset-prefs";
  resetPrefsBtn.textContent = "Reset settings";
  resetPrefsBtn.title =
    "Put every correction setting — lanes and their sizes, spectrogram, snap, playback, " +
    "re-alignment — back to its default, and forget the remembered ones. Alignment edits " +
    "are not touched.";
  resetPrefsBtn.addEventListener("mousedown", (e) => e.preventDefault());
  resetPrefsBtn.addEventListener("click", () => {
    _resetPrefs().catch((err) => console.error("fix mode: reset settings failed:", err));
  });
  navBody.append(title, chip, fsScore.fs, fsPlayback.fs, fsSnap.fs, fsLanes.fs, fsEdits.fs, resetPrefsBtn);
  // Any control's change is saved once its own handler has run (some switches
  // never redraw, so the per-frame save alone would wait for pagehide).
  navBody.addEventListener("change", () => setTimeout(_savePrefsIfChanged, 0));
  _borrowNavActions({ "undo-btn": undoRow, "redo-btn": undoRow }, fsEdits.body);

  const score = document.createElement("div");
  score.className = "fix-score";
  // The zoom's scroller sits INSIDE the measured pane, so a zoomed page and
  // its scrollbars never change the box the prewarm fit was measured against.
  const scoreScroll = document.createElement("div");
  scoreScroll.className = "fix-score-scroll";
  const scoreSvg = document.createElement("div");
  scoreSvg.className = "fix-score-svg";
  scoreScroll.appendChild(scoreSvg);
  score.appendChild(scoreScroll);
  // The continuous score's sticky column (_contBuildColumn): beside the
  // scroller, not in it, so it stays put while the score passes.
  const scoreLabels = document.createElement("div");
  scoreLabels.className = "fix-score-labels";
  scoreLabels.hidden = true;
  scoreLabels.addEventListener("wheel", (e) => _onContWheel(e, true), { passive: false });
  score.appendChild(scoreLabels);
  scoreSvg.addEventListener("click", (e) => _onScoreClick(e));
  scoreScroll.addEventListener("scroll", () => _onScoreScroll(), { passive: true });
  scoreScroll.addEventListener("wheel", (e) => _onContWheel(e, true), { passive: false });
  // Score-less: the reference recording's own lanes take the score's slot,
  // unwarped, over the page's reference-time window (canvases only — the pane
  // never scrolls on its own, so it needs no WaveSurfer).
  let refEls = {};
  if (f.scoreless) {
    const ref = document.createElement("div");
    ref.className = "fix-ref";
    const refLanes = document.createElement("div");
    refLanes.className = "fix-ref-lanes";
    const refWave = document.createElement("canvas");
    refWave.className = "fix-ref-wave";
    const refSpec = document.createElement("canvas");
    refSpec.className = "fix-ref-spec";
    const refOnset = document.createElement("canvas");
    refOnset.className = "fix-ref-onset";
    refLanes.append(refWave, refSpec, refOnset);
    // Ticks at the reference onsets, over the lanes. They select, never
    // drag (that is the recording's); a click off them seeks.
    const refTicks = document.createElement("canvas");
    refTicks.className = "fix-ref-ticks";
    refTicks.addEventListener("mousedown", (e) => _onRefMouseDown(e));
    refTicks.addEventListener("click", (e) => _onRefClick(e));
    refTicks.addEventListener("mousemove", (e) => _onRefHover(e));
    refTicks.addEventListener("mouseleave", (e) => _onRefHover(e));
    const refPlayhead = document.createElement("canvas");
    refPlayhead.className = "fix-ref-playhead";
    // Where a click would add a tick (_paintRefGuide).
    const refGuide = document.createElement("canvas");
    refGuide.className = "fix-ref-guide";
    // The strip's busy badge, for this pane's spectrogram recompute.
    const refBadge = document.createElement("div");
    refBadge.className = "fix-lane-badge";
    refBadge.hidden = true;
    const refSpin = document.createElement("span");
    refSpin.className = "fix-spin";
    refSpin.textContent = "⟳";
    refBadge.append(refSpin, " spectrogram…");
    // The reference's own time axis, in ITS seconds, along the pane's top.
    const refRuler = document.createElement("canvas");
    refRuler.className = "fix-ref-ruler";
    ref.append(refLanes, refRuler, refTicks, refPlayhead, refGuide, refBadge);
    // The same handles as the strip's, between neighbouring visible lanes.
    const refLaneHandles = [0, 1].map(() => {
      const h = document.createElement("div");
      h.className = "fix-lane-handle";
      h.dataset.stack = "ref";
      h.title = "Drag to resize the reference's lanes; double-click to reset";
      h.addEventListener("pointerdown", (e) => _onLaneHandlePointerDown(e, h));
      h.addEventListener("dblclick", () => _resetLaneWeights("ref"));
      ref.append(h);
      return h;
    });
    score.append(ref);
    refEls = { ref, refLanes, refRuler, refWave, refSpec, refOnset, refTicks, refPlayhead, refGuide, refBadge, refLaneHandles };
    _applyRefLaneSwitches(root, refEls);
    _applyLaneWeights(refEls, "ref");
  }

  // The gap doubles as the handle that drags the lane stack against the score.
  const gap = document.createElement("div");
  gap.className = "fix-gap";
  gap.title = `Drag to resize the lanes against the ${f.scoreless ? "reference" : "score"}; double-click to reset`;
  gap.addEventListener("pointerdown", (e) => _onGapPointerDown(e));
  gap.addEventListener("dblclick", () => _resetStripHeight());
  // Score-less: what a click on the reference does, where the eye already is.
  if (f.scoreless) {
    const modes = document.createElement("div");
    modes.className = "fix-ref-click";
    modes.title =
      "A click on the reference pane, off its ticks: seek the audition there, or add a tick " +
      "where the detector found none (the Magnet places it on the onset curve's nearest peak; " +
      "Alt, exactly). Shift+click adds in either mode.";
    const arrow = document.createElement("span");
    arrow.className = "fix-ref-click-arrow";
    arrow.textContent = "↑"; // it applies to the pane above
    arrow.setAttribute("aria-hidden", "true");
    modes.append(arrow);
    for (const [value, label] of [
      ["seek", "Click to seek"],
      ["add", "Click to add"],
    ]) {
      const lab = document.createElement("label");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "fix-ref-click";
      input.id = `fix-ref-click-${value}`;
      input.value = value;
      input.checked = _refClickMode === value;
      input.addEventListener("change", () => {
        _refClickMode = value;
        input.blur();
        _paintRefGuide();
      });
      lab.append(input, ` ${label}`);
      modes.append(lab);
    }
    // The gap is the resize handle: its controls must not start a resize.
    for (const type of ["pointerdown", "dblclick"]) {
      modes.addEventListener(type, (e) => e.stopPropagation());
    }
    gap.append(modes);
  }

  const strip = document.createElement("div");
  _applyStripSizing(strip);
  strip.addEventListener("wheel", (e) => _onContWheel(e, false), { passive: false });
  // The lane stack: waveform, mel spectrogram, onset curve — one column above
  // the playhead's gutter, all three at the waveform's zoom + scroll.
  const lanes = document.createElement("div");
  lanes.className = "fix-lanes";
  const stripWs = document.createElement("div");
  stripWs.className = "fix-strip-ws";
  stripWs.classList.toggle("fix-lane-collapsed", !_laneWave);
  const laneSpec = document.createElement("canvas");
  laneSpec.className = "fix-lane-spec";
  laneSpec.hidden = !_laneSpec;
  const laneOnset = document.createElement("canvas");
  laneOnset.className = "fix-lane-onset";
  laneOnset.hidden = !_laneOnset;
  lanes.append(stripWs, laneSpec, laneOnset);
  // "Work is happening": while a spectrogram recompute is pending the lane
  // dims and this badge sits on it (placed by _layoutLaneBadge).
  const laneBadge = document.createElement("div");
  laneBadge.className = "fix-lane-badge";
  laneBadge.hidden = true;
  const badgeSpin = document.createElement("span");
  badgeSpin.className = "fix-spin";
  badgeSpin.textContent = "⟳";
  laneBadge.append(badgeSpin, " spectrogram…");
  lanes.appendChild(laneBadge);
  _applyLaneWeights({ stripWs, laneSpec, laneOnset });
  // Handles between neighbouring visible lanes (placed by _layoutLaneHandles;
  // they sit above the tick canvas, which otherwise takes every strip click).
  const handleA = document.createElement("div");
  handleA.className = "fix-lane-handle";
  handleA.title = "Drag to resize the lanes; double-click to reset";
  const handleB = document.createElement("div");
  handleB.className = "fix-lane-handle";
  handleB.title = handleA.title;
  for (const h of [handleA, handleB]) {
    h.addEventListener("pointerdown", (e) => _onLaneHandlePointerDown(e, h));
    h.addEventListener("dblclick", () => _resetLaneWeights());
  }
  // The time axis: a ruler along the strip's top and bottom edges, the
  // playhead's two arrowheads between them (the user's ruling, 2026-11-11).
  // Beneath the tick canvas, so the alignment ticks cross the top ruler on
  // their way up to the score's connectors.
  const rulers = document.createElement("canvas");
  rulers.className = "fix-rulers";
  const ticks = document.createElement("canvas");
  ticks.className = "fix-ticks";
  ticks.addEventListener("mousedown", (e) => _onTickMouseDown(e));
  ticks.addEventListener("mousemove", (e) => _onStripHover(e));
  // The playhead (and drag ghosting) repaints every frame during playback; it
  // gets its own canvas so the tick/connector rebuild stays selection-rate.
  const playhead = document.createElement("canvas");
  playhead.className = "fix-playhead";
  const skipPrev = document.createElement("button");
  skipPrev.type = "button";
  skipPrev.className = "fix-onset-skip fix-onset-prev";
  skipPrev.title = "Previous onset";
  skipPrev.textContent = "◀";
  const skipNext = document.createElement("button");
  skipNext.type = "button";
  skipNext.className = "fix-onset-skip fix-onset-next";
  skipNext.title = "Next onset";
  skipNext.textContent = "▶";
  skipPrev.addEventListener("mousedown", (e) => e.preventDefault());
  skipNext.addEventListener("mousedown", (e) => e.preventDefault());
  skipPrev.addEventListener("click", () => _skipOnset(-1));
  skipNext.addEventListener("click", () => _skipOnset(1));
  // The loop's sign at its foot, the listening view's (0.175.0): on the blue
  // disc, green and glowing when set, amber while growing; struck through on
  // hover, and a click removes the loop, as Esc does.
  const loopSign = document.createElement("button");
  loopSign.type = "button";
  loopSign.className = "wf-loop-icon fix-loop-sign";
  loopSign.title = "Remove the loop (Esc)";
  loopSign.setAttribute("aria-label", "Remove the loop");
  loopSign.innerHTML = loopIconSvg({ size: 14, crossed: true });
  loopSign.hidden = true;
  loopSign.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  loopSign.addEventListener("click", (e) => {
    e.stopPropagation();
    if (clearLoop()) _announce("Loop removed.");
  });
  strip.append(lanes, rulers, ticks, playhead, handleA, handleB, skipPrev, skipNext, loopSign);
  // Score-less: two recordings on screen, each framed in its own colour and
  // named on a tab, so the one being aligned and its reference never blur.
  if (f.scoreless) {
    const tab = (role, file) => {
      const t = document.createElement("div");
      t.className = "fix-pane-tab";
      const b = document.createElement("b");
      b.textContent = role;
      t.append(b, ` · ${file}`);
      t.title =
        role === "Reference"
          ? `The reference recording, ${file}, unwarped: the recording below is aligned to it`
          : `The recording being aligned, ${file}: drag its ticks onto the onsets they belong to`;
      return t;
    };
    refEls.ref.append(tab("Reference", f.refFile));
    strip.append(tab("Recording", f.targetFile));
  }

  // Connector overlay spans the whole fix container so a polyline can run
  // from a note in the score pane down across the gap into the strip.
  const conn = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  conn.classList.add("fix-connectors");

  // Loading overlay: shown before any synchronous Verovio work, so a cold
  // entry (or a relayout after a resize) reads as loading, not a hang.
  const loading = document.createElement("div");
  loading.className = "fix-loading";
  loading.hidden = true;
  const loadingSpin = document.createElement("div");
  loadingSpin.className = "fix-loading-spin";
  const loadingText = document.createElement("div");
  loadingText.className = "fix-loading-text";
  loading.append(loadingSpin, loadingText);

  // The loop's bracket over the score: one element, moved, never rebuilt.
  const loopBracket = document.createElement("div");
  loopBracket.className = "fix-loop-bracket";
  loopBracket.hidden = true;

  root.append(score, gap, strip, conn, loopBracket, loading, exitBtn);
  contentEl.appendChild(root);
  // The region goes where Controls and Waveforms were, above the footer.
  const navFooter = document.getElementById("nav-footer");
  navFooter?.parentElement?.insertBefore(navRegion, navFooter);
  _takeOverTransport();

  f.els = {
    root,
    navRegion,
    scoreEl: score,
    scoreSvg,
    ...refEls,
    gap,
    scoreScroll,
    scoreLabels,
    zoomSel,
    viewSel,
    contRow,
    strip,
    lanes,
    stripWs,
    laneSpec,
    laneOnset,
    laneBadge,
    laneHandles: [handleA, handleB],
    specCfg,
    rulers,
    ticks,
    playhead,
    conn,
    loopBracket,
    loopSign,
    pageLabel,
    pagePrefix,
    pageInput,
    pageTotal,
    chip,
    title,
    playBtn,
    speedWrap: speed,
    speedInput,
    speedReset,
    loading,
    loadingText,
    realignBtn,
  };
  _syncRealignUi();
  f.playheadColor =
    getComputedStyle(document.documentElement)
      .getPropertyValue("--color-playhead")
      .trim() || "#2563eb";
}

// ---------------------------------------------------------------------------
// The main transport, while a session is open
// ---------------------------------------------------------------------------

/**
 * What each transport button means while correcting. Not invented here: every
 * one of these is the button's KEYBOARD twin in _onFixKeydown, so the two
 * routes cannot drift. The icons for the outer pair swap (CSS, on
 * body.fix-mode-open) because "to the start/end" would be a lie about a page
 * turn; the inner pair keep theirs, since a step icon still steps — one
 * onset instead of ten seconds.
 */
const FIX_TRANSPORT_TITLES = {
  "skip-back": "Previous page (Up arrow)",
  "seek-back": "Previous onset (Left arrow)",
  playpause:
    "Play audition (left ear: the recording, right ear: the aligned synth) — Space",
  "seek-fwd": "Next onset (Right arrow)",
  "skip-end": "Next page (Down arrow)",
};

/** The balance slider's value, icons, and words for the current ear mode. */
function _syncEarControls(f) {
  const e = f.earEls;
  if (!e) return;
  e.radios[_earMode].checked = true;
  const clicks = _earMode === "clicks";
  e.balanceInput.value = String(Math.round((clicks ? _clickMix : _audBalance) * 100));
  e.balanceInput.setAttribute(
    "aria-label",
    clicks ? "Audition mix (recording ↔ clicks)" : "Audition balance (recording ↔ synth)",
  );
  e.balance.title = clicks
    ? "Audition mix — both ears: the recording against the clicks on the ticks"
    : `Audition balance — left ear: the recording, right ear: ${_rightEar()}`;
  e.balanceL.title = clicks ? "The recording" : "Left ear: the recording";
  // The synth is a computer; score-less, the right ear is the reference —
  // the target; a click is a drumstick's tap.
  e.balanceR.textContent = clicks ? "\u{1F941}" : f.scoreless ? "\u{1F3AF}" : "\u{1F4BB}";
  e.balanceR.title = clicks ? "The clicks" : `Right ear: ${_rightEar()}`;
}

/** What the audition's right ear carries: the synth, or score-less the
 *  reference itself, warped to the recording by the stretch worklet. */
function _rightEar() {
  return _fix?.scoreless ? "the reference, warped to this recording" : "the aligned synth";
}

/** Titles displaced by the takeover, restored verbatim at exit. */
let _transportTitles = null;

function _takeOverTransport() {
  _transportTitles = {};
  for (const [id, title] of Object.entries(FIX_TRANSPORT_TITLES)) {
    const el = document.getElementById(id);
    if (!el) continue;
    _transportTitles[id] = el.title;
    el.title = id === "playpause" ? title.replace("the aligned synth", _rightEar()) : title;
  }
  // The audition is not playable until its buffers exist; _updatePlayBtn
  // releases the button when they do.
  const pp = document.getElementById("playpause");
  if (pp) pp.disabled = true;
  // A recording still playing when the session opens would have no stop:
  // the transport now belongs to the audition and the keyboard stands down.
  Object.values(wavesurfers).forEach((ws) => {
    try {
      if (ws?.isPlaying?.()) ws.pause();
    } catch (_) {}
  });
}

function _restoreTransport() {
  for (const [id, title] of Object.entries(_transportTitles || {})) {
    const el = document.getElementById(id);
    if (el) el.title = title;
  }
  _transportTitles = null;
  const pp = document.getElementById("playpause");
  if (pp) {
    pp.disabled = false;
    updateTransportIcons(false);
  }
}

/**
 * listen.js's transport handlers hand their click here first. Returns true
 * when a fix session took it, so the caller stops; false leaves listen mode's
 * behaviour untouched.
 */
export function fixTransport(action) {
  if (!_fix) return false;
  switch (action) {
    case "playpause":
      _commitPendingNudge();
      _audToggle();
      break;
    case "seek-back":
      _skipOnset(-1);
      break;
    case "seek-fwd":
      _skipOnset(1);
      break;
    case "skip-back":
      _turnPage(-1);
      break;
    case "skip-end":
      _turnPage(1);
      break;
    case "page-first":
      _gotoEdge(false);
      break;
    case "page-last":
      _gotoEdge(true);
      break;
    case "loop":
      // The loop button: L's cycle on the audition (0.175.0).
      _commitPendingNudge();
      _loopKey();
      break;
    case "mark":
      // The mark button is hidden while correcting (CSS, on
      // body.fix-mode-open); a click that reaches here anyway is swallowed,
      // or listen mode would lay a marker on the hidden waveform pane.
      break;
    default:
      return false;
  }
  return true;
}

/**
 * The loading overlay. Default: the full blanking overlay (entry, where there
 * is nothing to show yet). `corner`: a small spinner in the pane's top-right
 * with the stale page kept visible and dimmed beneath it — for a relayout
 * mid-session, where a stale page beats a blank one (user, 2026-09-03).
 */
function _showFixLoading(text, { corner = false } = {}) {
  if (!_fix) return;
  _fix.els.loadingText.textContent = text;
  _fix.els.loading.classList.toggle("fix-loading-corner", corner);
  _fix.els.root.classList.toggle("fix-relayout", corner);
  _fix.els.loading.hidden = false;
  _fix.lastLoading = { text, corner };
}

function _hideFixLoading() {
  if (!_fix) return;
  _fix.els.loading.hidden = true;
  _fix.els.loading.classList.remove("fix-loading-corner");
  _fix.els.root.classList.remove("fix-relayout");
}

function _setChip(state, text, full) {
  if (!_fix) return;
  _fix.chipState = state;
  _fix.els.chip.dataset.state = state;
  _fix.els.chip.textContent = text;
  // The chip is ellipsised on purpose (the nav column is narrow), so the
  // untruncated message lives in the tooltip — `full` when the short form
  // dropped something.
  _fix.els.chip.title = full || text;
}

/**
 * While the engine is arming, the strip reads as not-yet-live: the ticks dim
 * and the cursor says wait. The marker a user reaches for first is in the
 * strip and the chip is over in the nav, so "why will this not move" has to
 * be answerable without looking away from the marker.
 */
function _syncReadyAffordance() {
  const f = _fix;
  if (!f) return;
  const pending = !f.engineReady;
  f.els.strip.classList.toggle("fix-strip-pending", pending);
  f.els.ticks.classList.toggle("fix-ticks-pending", pending);
}

// ---------------------------------------------------------------------------
// Verovio layout + page model
// ---------------------------------------------------------------------------

function _redoLayout() {
  if (typeof tk.redoLayout === "function") tk.redoLayout();
  else tk.loadData(getMeiXml());
}

/**
 * Size the Verovio page to a score-pane box (page-fit) and re-lay-out.
 * adjustPageHeight is ON so the page box tracks actual content: a full
 * orchestral system can be TALLER than the target page height, and with a
 * fixed box Verovio overflows it — the viewBox then clips the overflow
 * instead of scaling it. With the box tracking content, svgViewBox + the
 * pane's CSS shrink every page fully into view (page heights — and so the
 * on-screen scale — may vary a little between pages).
 */
function _applyFixLayoutAt(w, h) {
  const factor = 100 / FIX_SCALE;
  if (_contWanted()) {
    // The continuous score: the whole piece as ONE system, at its natural
    // height and whatever width it needs. Nothing about it depends on the
    // pane, so a resize never lays it out again.
    tk.setOptions({
      scale: FIX_SCALE,
      pageWidth: Math.max(400, Math.floor((w || 800) * factor)),
      pageHeight: Math.max(400, Math.floor((h || 500) * factor)),
      adjustPageHeight: true,
      adjustPageWidth: true,
      breaks: "none",
      spacingLinear: _contSpacing,
      systemMaxPerPage: 1,
      footer: "none",
      header: "none",
      svgViewBox: true,
    });
    // redoLayout does NOT re-space a breaks-"none" layout whose spacing alone
    // changed (measured 2026-12-01: same width before and after, with or
    // without its cache reset); only a change of breaks or a reload does.
    if (_tkLayout && _tkLayout.startsWith("none:") && _tkLayout !== _layoutKey()) tk.loadData(getMeiXml());
    else _redoLayout();
    _tkLayout = _layoutKey();
    return;
  }
  _tkLayout = "page";
  tk.setOptions({
    adjustPageWidth: false,
    spacingLinear: _defaultSpacingLinear(),
    scale: FIX_SCALE,
    pageWidth: Math.max(400, Math.floor((w || 800) * factor)),
    pageHeight: Math.max(400, Math.floor((h || 500) * factor)),
    adjustPageHeight: true,
    // ONE system per page (user ruling, feedback round 2): several systems on
    // one page make the connectors cross along x, so a "page" in fix mode is
    // a single system — broken where the encoder put the sb/pb when the MEI
    // has encoded breaks, else where Verovio's auto layout breaks (an MEI
    // with no breaks at all must not collapse into one giant system).
    breaks: /<[sp]b[\s/>]/.test(getMeiXml() || "") ? "line" : "auto",
    systemMaxPerPage: 1,
    footer: "none",
    header: "none",
    svgViewBox: true,
  });
  _redoLayout();
}

/** Verovio's own spacingLinear, which the page view lays out with (asked of
 *  the toolkit once; 0.25 in every release this was checked against). */
let _spacingLinearDefault = null;
function _defaultSpacingLinear() {
  if (_spacingLinearDefault === null) {
    let v = NaN;
    try {
      v = Number(tk.getDefaultOptions?.().spacingLinear);
    } catch (_) {}
    _spacingLinearDefault = Number.isFinite(v) && v > 0 ? v : 0.25;
  }
  return _spacingLinearDefault;
}

/** What the toolkit's resident layout was last made as by _applyFixLayoutAt
 *  (a _layoutKey), or null before the first. */
let _tkLayout = null;

/** Whether the layout wanted now is the continuous one. */
function _contWanted() {
  return _viewMode !== "page" && !_scoreless();
}

/** Whether the open session shows the continuous score. */
function _contActive() {
  return !!_fix && !_fix.scoreless && _viewMode !== "page";
}

/** What the resident layout was made for: a cached one is only reused for
 *  the same view (and, continuous, the same stretch). */
function _layoutKey() {
  return _contWanted() ? `none:${_contSpacing}` : "page";
}

function _pageOfGroup(g) {
  for (const id of g.ids) {
    try {
      const p = tk.getPageWithElement(id);
      if (p > 0) return p;
    } catch (_) {
      /* try the next id */
    }
  }
  return 0;
}

/**
 * Ask the laid-out toolkit which page each onset group renders on. Score
 * order means pages are monotone over the groups, so the boundaries are
 * found by divide-and-conquer instead of one wasm call per group — measured
 * at ~0.7 ms per getPageWithElement call, the naive loop was ~1 s on the
 * Fledermaus corpus (~1,500 groups), most of the old entry cost after
 * layout.
 */
function _assignGroupPages(groups) {
  const known = [];
  for (let i = 0; i < groups.length; i++) {
    groups[i].page = 0;
    if (groups[i].ids.length) known.push(i);
  }
  if (known.length) {
    const first = known[0];
    const last = known[known.length - 1];
    groups[first].page = _pageOfGroup(groups[first]) || 1;
    groups[last].page = _pageOfGroup(groups[last]) || groups[first].page;
    const fill = (loK, hiK) => {
      if (hiK - loK <= 1) return;
      const pLo = groups[known[loK]].page;
      const pHi = groups[known[hiK]].page;
      if (pLo === pHi) {
        for (let k = loK + 1; k < hiK; k++) groups[known[k]].page = pLo;
        return;
      }
      const midK = (loK + hiK) >> 1;
      groups[known[midK]].page = _pageOfGroup(groups[known[midK]]) || pLo;
      fill(loK, midK);
      fill(midK, hiK);
    };
    fill(0, known.length - 1);
  }
  // Groups with no resolvable element inherit their neighbourhood's page,
  // so paging and the strip window stay monotonic.
  let lastPage = 1;
  for (const g of groups) {
    if (g.page > 0) lastPage = g.page;
    else g.page = lastPage;
  }
}

function _groupsOnPage(page) {
  return _fix.groups.filter((g) => g.page === page);
}

/** The page field shows the current page and its range, unless the user is
 *  typing in it. */
function _syncPageInput() {
  const f = _fix;
  const inp = f?.els?.pageInput;
  if (!inp) return;
  if (f.cont && _contActive()) {
    // The continuous score has no pages: the field is the BAR of the selected
    // onset, by the score's own measure numbers.
    const bars = f.cont.bars;
    const k = _contBarIxAtQ(f.groups[f.selGroupIx]?.q);
    f.els.pagePrefix.textContent = "Bar ";
    inp.title = "Go to bar: type a measure number and press Enter (Home / End: first / last bar)";
    inp.setAttribute("aria-label", "Bar number");
    inp.max = String(bars.length ? Math.max(bars.length, bars[bars.length - 1].n) : 1);
    f.els.pageTotal.textContent = bars.length ? ` / ${bars[bars.length - 1].n}` : "";
    if (document.activeElement !== inp) inp.value = k === -1 ? "" : String(bars[k].n);
    return;
  }
  if (!f.scoreless) f.els.pagePrefix.textContent = "Page ";
  inp.title = "Go to page: type a number and press Enter (Home / End: first / last page)";
  inp.setAttribute("aria-label", "Page number");
  inp.max = String(f.pageCount);
  f.els.pageTotal.textContent = ` / ${f.pageCount}`;
  if (document.activeElement !== inp) inp.value = String(f.page);
}

/** Render (or re-show) one score page and rebuild its per-page caches. */
function _renderPage(page) {
  const f = _fix;
  page = Math.min(Math.max(1, page), f.pageCount);
  f.page = page;
  if (f.scoreless) {
    // No score page to draw: the page is a stretch of reference time.
    const on = _groupsOnPage(page).map((g) => _groupRefT(g));
    f.els.pagePrefix.textContent = on.length
      ? `${_fmtClock(Math.min(...on))}–${_fmtClock(Math.max(...on))} · `
      : "";
    _syncPageInput();
    f.refWindow = _refPageWindow();
    _updateStripWindow();
    _scheduleRedraw();
    _schedulePlayheadFrame();
    return;
  }
  let svg = f.pageSvgCache.get(page);
  if (!svg) {
    svg = tk.renderToSVG(page, {});
    f.pageSvgCache.set(page, svg);
  }
  f.els.scoreSvg.innerHTML = svg;
  // Per-page id → element index (scoped lookup, the Spike B pattern).
  f.pageIndex.clear();
  f.els.scoreSvg.querySelectorAll("g[id]").forEach((g) => {
    f.pageIndex.set(g.id, g);
  });
  if (_contActive()) _contMount();
  else if (f.cont) {
    if (f.cont.animRaf) cancelAnimationFrame(f.cont.animRaf);
    f.cont = null;
    f.els.scoreEl.classList.remove("fix-score-cont");
    if (f.els.scoreLabels) {
      f.els.scoreLabels.replaceChildren();
      f.els.scoreLabels.hidden = true;
    }
  }
  _applyScoreZoom(); // size the page BEFORE the geometry reads its rects
  _buildPageGeometry(page);
  _syncViewControls();
  _syncPageInput();
  _updateStripWindow();
  _scheduleRedraw();
  _schedulePlayheadFrame();
}

/**
 * The outer page svg's letterboxed content box: where its viewBox actually
 * paints, in screen coordinates, plus the px-per-viewBox-unit scale. Plain
 * meet arithmetic on getBoundingClientRect + viewBox — deliberately NOT
 * getScreenCTM, which proved unreliable for nested SVGs across browsers
 * (Firefox mapped underlay x positions to the far left of the page; both
 * feedback-round bugs in this geometry traced to platform CTM reads).
 */
function _scoreContentBox() {
  const outer = _fix?.els.scoreSvg.querySelector("svg");
  if (!outer) return null;
  const oRect = outer.getBoundingClientRect();
  const vb = outer.viewBox?.baseVal;
  if (!(vb && vb.width > 0 && vb.height > 0 && oRect.width && oRect.height)) {
    return null;
  }
  const scale = Math.min(oRect.width / vb.width, oRect.height / vb.height);
  if (!(scale > 0)) return null;
  return {
    outer,
    scale,
    vbWidth: vb.width,
    vbHeight: vb.height,
    left: oRect.left + (oRect.width - vb.width * scale) / 2,
    top: oRect.top + (oRect.height - vb.height * scale) / 2,
  };
}

/**
 * Per-page connector geometry. The IN-SCORE part of each connector is a
 * vertical line spanning from the HIGHEST element sounding at the onset down
 * to the page box's bottom, injected into the page SVG as its first-painted
 * child — beneath every score element (staff lines included: one line cannot
 * sit between all staves' lines and all their notes in SVG paint order, and
 * at this width the difference is invisible). The lines live in the OUTER
 * svg's viewBox units, converted from screen rects by _scoreContentBox's
 * arithmetic. The overlay polyline continues from the content bottom to the
 * strip.
 */
/**
 * Where the letterboxed score content ends vertically, in SCREEN coordinates.
 * Computed fresh at every use — a value cached while the pane was hidden or
 * mid-transition paints connectors from the wrong height for the whole page.
 */
function _scoreContentBottomScreen() {
  const box = _scoreContentBox();
  return box ? box.top + box.vbHeight * box.scale : null;
}

function _buildPageGeometry(page) {
  const f = _fix;
  if (f.cont && _contActive()) return _contBuildGeometry();
  const rootRect = f.els.root.getBoundingClientRect();
  f.underlayByGroup = new Map();
  f.els.scoreSvg.querySelector(".fix-underlay")?.remove(); // idempotent
  const box = _scoreContentBox();
  // px per viewBox unit, inverted: attribute values (stroke width included)
  // are in the outer svg's user units.
  f.underlayUnitsPerPx = box ? 1 / box.scale : 0;
  const svgNS = "http://www.w3.org/2000/svg";
  const underlay = document.createElementNS(svgNS, "g");
  underlay.classList.add("fix-underlay");
  for (const g of f.groups) {
    g.xScore = null;
    if (g.page !== page || !g.ids.length) continue;
    let xSum = 0;
    let n = 0;
    let yTopScreen = Infinity;
    for (const id of g.ids) {
      const el = f.pageIndex.get(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      xSum += r.x + r.width / 2;
      yTopScreen = Math.min(yTopScreen, r.top);
      n++;
    }
    if (!n) continue;
    const xScreen = xSum / n;
    g.xScore = xScreen - rootRect.x;
    if (box) {
      // Screen → outer viewBox units by the same meet arithmetic that placed
      // the content. The bottom end is the page box's own bottom — a pure
      // SVG-space value, immune to whatever the pane was doing on screen.
      const x = (xScreen - box.left) / box.scale;
      const y1 = (yTopScreen - box.top) / box.scale;
      if (!(y1 < box.vbHeight)) continue; // degenerate geometry: no line
      const line = document.createElementNS(svgNS, "line");
      line.setAttribute("x1", x.toFixed(1));
      line.setAttribute("y1", y1.toFixed(1));
      line.setAttribute("x2", x.toFixed(1));
      line.setAttribute("y2", box.vbHeight.toFixed(1));
      f.underlayByGroup.set(g, line);
      underlay.appendChild(line);
    }
  }
  // First-painted child of the page svg: beneath the definition-scale svg
  // that holds every score element (desc/defs/style render nothing).
  if (underlay.childNodes.length && box) {
    box.outer.insertBefore(underlay, box.outer.firstChild);
  }
  _applyUnderlaySelection();
}

/** The selected onset's in-score line is emphasised; the rest stay faint. */
function _applyUnderlaySelection() {
  const f = _fix;
  if (!f?.underlayByGroup) return;
  const sel = f.groups[f.selGroupIx];
  if (f.cont && _contActive()) {
    // Every onset of the piece has a line here: the widths are set once per
    // scale, and a selection touches only the line it leaves and the one it
    // lands on (the follower selects several times a second).
    const c = f.cont;
    const u = f.underlayUnitsPerPx;
    if (c.underlayScale !== u) {
      for (const line of f.underlayByGroup.values()) {
        line.classList.remove("fix-underlay-sel");
        line.setAttribute("stroke-width", (1.2 * u).toFixed(1));
      }
      c.underlayScale = u;
      c.selLine = null;
    }
    const line = f.underlayByGroup.get(sel) || null;
    if (line === c.selLine) return;
    if (c.selLine) {
      c.selLine.classList.remove("fix-underlay-sel");
      c.selLine.setAttribute("stroke-width", (1.2 * u).toFixed(1));
    }
    if (line) {
      line.classList.add("fix-underlay-sel");
      line.setAttribute("stroke-width", (1.8 * u).toFixed(1));
    }
    c.selLine = line;
    return;
  }
  for (const [g, line] of f.underlayByGroup) {
    const selected = g === sel;
    line.classList.toggle("fix-underlay-sel", selected);
    line.setAttribute(
      "stroke-width",
      ((selected ? 1.8 : 1.2) * f.underlayUnitsPerPx).toFixed(1),
    );
  }
}

function _turnPage(delta) {
  if (_fix.cont && _contActive()) return _contStep(delta);
  _gotoPage(_fix.page + delta);
}

/** First / last: the page's, or continuous, the bar's. */
function _gotoEdge(last) {
  const f = _fix;
  if (f.cont && _contActive()) return _contGotoBarIx(last ? f.cont.bars.length - 1 : 0);
  _gotoPage(last ? f.pageCount : 1);
}

/** Go to a page (clamped): the transport's arrows, first / last, Home / End,
 *  and the page number field all land here. */
/** The live MEI's sections (engine/mei-sections.js), parsed once per text. */
let _sectionsCache = { text: null, list: [] };
function _scoreSections() {
  const text = getMeiXml();
  if (_sectionsCache.text !== text) _sectionsCache = { text, list: meiSections(text) };
  return _sectionsCache.list;
}

/** The sections with their spans in score quarters, from the timemap's
 *  measure starts: [startQ, endQ), endQ where the measure after the section's
 *  last begins (Infinity at the end). A measure the timemap lacks leaves the
 *  span null. */
function _withSectionSpans(sections) {
  const starts = timemap
    .filter((e) => "measureOn" in e && "qstamp" in e)
    .sort((a, b) => a.qstamp - b.qstamp);
  const qOf = new Map();
  const after = new Map();
  for (let k = 0; k < starts.length; k++) {
    const id = starts[k].measureOn;
    if (qOf.has(id)) continue;
    qOf.set(id, starts[k].qstamp);
    after.set(id, k + 1 < starts.length ? starts[k + 1].qstamp : Infinity);
  }
  return sections.map((s) => ({
    ...s,
    startQ: qOf.get(s.firstMeasureId) ?? null,
    endQ: after.get(s.lastMeasureId) ?? null,
  }));
}

/** Jump to a section: select its first onset and seek just before it (the
 *  seek-to-selected-note run-up). A section whose start the timemap lacks
 *  falls back to the page of its first measure. */
function _gotoSection(s) {
  const f = _fix;
  if (!f || !s) return;
  _commitPendingNudge();
  const ix =
    s.startQ === null ? -1 : f.groups.findIndex((g) => g.q >= s.startQ - GROUP_MATCH_TOL_Q);
  if (ix !== -1) {
    _select(ix, { seek: true });
    f.lastSectionJump = { name: s.name, groupIx: ix, page: f.page }; // test surface
    return;
  }
  let page = 0;
  try {
    page = tk.getPageWithElement(s.firstMeasureId);
  } catch (_) {}
  f.lastSectionJump = { name: s.name, groupIx: -1, page };
  if (page > 0) _gotoPage(page);
}

/** Show, in the section menu, the innermost section holding the selected
 *  onset — which the playback follower keeps at the playhead. Not while the
 *  menu is in use. */
function _syncSectionMenu() {
  const f = _fix;
  const sel = f?.sectionSel;
  if (!sel || document.activeElement === sel) return;
  const q = f.groups[f.selGroupIx]?.q;
  let best = -1;
  if (Number.isFinite(q)) {
    f.sections.forEach((s, k) => {
      if (s.startQ === null || s.endQ === null) return;
      if (q < s.startQ - GROUP_MATCH_TOL_Q || q >= s.endQ - GROUP_MATCH_TOL_Q) return;
      if (best === -1 || s.depth >= f.sections[best].depth) best = k;
    });
  }
  const v = best === -1 ? "" : String(best);
  if (sel.value === v) return;
  const was = sel.value;
  sel.value = v;
  // A brief glow when playback (or a selection) carries into another section.
  // Not when the menu comes back from its prompt: that change is the user's.
  if (was !== "" && v !== "") {
    sel.classList.remove("fix-section-cue");
    void sel.offsetWidth; // restart the animation
    sel.classList.add("fix-section-cue");
    f.sectionCues = (f.sectionCues || 0) + 1; // test surface
  }
}

function _gotoPage(page) {
  const f = _fix;
  if (f.cont && _contActive()) return _contGotoBar(page);
  _commitPendingNudge();
  page = Math.min(Math.max(1, Math.round(page)), f.pageCount);
  if (!Number.isFinite(page) || page === f.page) {
    _syncPageInput();
    return;
  }
  // Keep the selection meaningful: land it on the new page's first onset.
  const first = f.groups.findIndex((g) => g.page === page);
  if (first !== -1) _select(first, { seek: true });
  else _renderPage(page);
}

// ---------------------------------------------------------------------------
// The strip (peaks-only WaveSurfer, the exhibit's proven pattern)
// ---------------------------------------------------------------------------

/** Best available peaks + duration for the strip's recording. */
function _stripSource() {
  return _peaksSource(_fix.stripFile);
}

/** Best available peaks + duration for a recording before its decode: the
 *  stored envelope, else its listening WaveSurfer's. */
function _peaksSource(file) {
  const pk = waveformPeaks[file];
  if (pk?.peaks?.length && pk?.duration) {
    return { peaks: pk.peaks, duration: pk.duration };
  }
  const ws = wavesurfers[file];
  if (ws) {
    try {
      const duration = ws.getDuration();
      const exported = ws.exportPeaks?.({ maxLength: STRIP_PEAK_COUNT });
      if (duration && exported?.[0]?.length) {
        return { peaks: exported[0], duration };
      }
    } catch (_) {
      /* no decoded data — the bootstrap's decode will fill this in */
    }
  }
  return null;
}

function _buildStrip(source) {
  const f = _fix;
  if (f.stripWS) {
    try {
      f.stripWS.destroy();
    } catch (_) {}
    f.stripWS = null;
  }
  f.stripSource = source;
  f.els.stripWs.innerHTML = "";
  if (!source) {
    f.els.stripWs.dataset.placeholder =
      "Reference waveform appears when the audio has decoded…";
    return;
  }
  delete f.els.stripWs.dataset.placeholder;
  const style = getComputedStyle(document.documentElement);
  f.stripWS = WaveSurfer.create({
    container: f.els.stripWs,
    height: f.els.stripWs.clientHeight || 96,
    waveColor: style.getPropertyValue("--color-waveform").trim() || "violet",
    progressColor:
      style.getPropertyValue("--color-waveform-progress").trim() || "purple",
    cursorWidth: 0,
    normalize: false,
    interact: false,
    autoScroll: false,
    autoCenter: false,
    peaks: [source.peaks],
    duration: source.duration,
  });
  const scrollEl = f.stripWS.getWrapper().parentElement;
  scrollEl.addEventListener("scroll", () => _scheduleRedraw(), {
    passive: true,
  });
  // WaveSurfer decodes ASYNCHRONOUSLY even when the peaks and duration are
  // handed over at construction (loadAudio awaits before setting decodedData),
  // so the synchronous call below is refused — `zoom()` throws "No audio
  // loaded" — and the strip was left at whole-piece zoom until the next page
  // turn happened to call this again. The ticks meanwhile used the page
  // window's scale, so the waveform under them was a DIFFERENT stretch of
  // audio: the shape disagreed with every tick and with the playhead, which
  // is what "the playhead lags" turned out to be on first entry (user repro,
  // 2026-08-31: enter → page forward → page back gives three different
  // waveforms for the same page). Applying it again on `ready` is the fix;
  // the synchronous attempt stays because it sets the tick scale immediately.
  const ws = f.stripWS;
  ws.once("ready", () => {
    if (_fix !== f || f.stripWS !== ws) return;
    _updateStripWindow();
    _scheduleRedraw();
  });
  _updateStripWindow();
}

/** A page's tick times on the strip (finite ones only). */
function _pageTimes(page) {
  return _groupsOnPage(page)
    .map((g) => _groupStripTime(g))
    .filter((t) => Number.isFinite(t));
}

/**
 * The current page's reference-time window: the span of its onsets plus
 * padding, stretched to reach the previous page's last tick and the next
 * page's first (plus STRIP_NEIGHBOUR_SEC), so neighbouring windows always
 * overlap. The window is drawn from the alignment being fixed: where that
 * runs ahead or behind by more than the padding, a page's first notes would
 * otherwise sit beside audio that is not theirs, with theirs off the strip
 * (the user's report, 2026-10-28; the time-domain form of repeating a
 * page's last bar on the next).
 */
function _pageWindow() {
  const f = _fix;
  const dur = f.stripSource?.duration || 0;
  const w = _paddedPageWindow(_pageTimes, dur);
  // Room for the run-on past the page end, whether or not the page will turn
  // this time: a playback that becomes held must not rescale the strip.
  if (_runOnSec > 0 && f.page < f.pageCount) {
    const s = _pageTimeSlice();
    if (s && Number.isFinite(s.endT)) {
      w.t1 = Math.max(w.t1, Math.min(s.endT + _runOnSec + 0.1, dur || Infinity));
    }
  }
  return w;
}

/**
 * Score-less: the same window in REFERENCE time, for the reference pane. Set
 * once per page (_renderPage) and held: the reference is never warped, so
 * nothing on it moves out of the window while the page is open.
 */
function _refPageWindow() {
  const refTimes = (page) =>
    _groupsOnPage(page)
      .map((g) => _groupRefT(g))
      .filter((t) => Number.isFinite(t));
  return _paddedPageWindow(refTimes, _fix.refPeaks?.duration || 0);
}

function _paddedPageWindow(timesOf, duration) {
  const f = _fix;
  const times = timesOf(f.page);
  if (!times.length) return { t0: 0, t1: duration || 1 };
  let t0 = Math.min(...times);
  let t1 = Math.max(...times);
  const pad = Math.max(STRIP_PAD_SEC, (t1 - t0) * STRIP_PAD_FRAC);
  t0 -= pad;
  t1 += pad;
  const prev = f.page > 1 ? timesOf(f.page - 1) : [];
  const next = f.page < f.pageCount ? timesOf(f.page + 1) : [];
  if (prev.length) t0 = Math.min(t0, Math.max(...prev) - STRIP_NEIGHBOUR_SEC);
  if (next.length) t1 = Math.max(t1, Math.min(...next) + STRIP_NEIGHBOUR_SEC);
  return { t0, t1 };
}

/** Zoom + scroll the strip so the current page's window fills it. */
function _updateStripWindow() {
  if (_fix?.cont && _contActive()) return _contApplyView();
  const { t0, t1 } = _pageWindow();
  _applyStripWindow(t0, t1);
}

/**
 * After a re-alignment or an undo/redo hop: widen the strip only when some of
 * the page's ticks have left it, on the side they left by. Never shrinks or
 * shifts otherwise, so the view holds
 * still under the hands through a run of fixes; a page change starts afresh
 * (the user's report and ruling, 2026-10-29: the audio a page's last bar
 * needed appeared only after paging away and back).
 */
function _growStripWindow() {
  const f = _fix;
  if (!f?.stripWindow) return;
  if (_contActive()) return; // a fixed scale: nothing leaves by a refill
  const times = _pageTimes(f.page);
  if (!times.length) return;
  const { t0, t1 } = f.stripWindow;
  const outLeft = Math.min(...times) < t0;
  const outRight = Math.max(...times) > t1;
  if (!outLeft && !outRight) return;
  // Only the side a tick left by moves, out to where the page's fresh
  // window would put that edge.
  const fresh = _pageWindow();
  f.stripGrows = (f.stripGrows || 0) + 1; // test surface
  _applyStripWindow(outLeft ? Math.min(t0, fresh.t0) : t0, outRight ? Math.max(t1, fresh.t1) : t1);
}

function _applyStripWindow(t0, t1) {
  const f = _fix;
  if (!f.stripWS || !f.stripSource) return;
  const w = f.els.stripWs.clientWidth;
  if (!w) return;
  const span = Math.max(t1 - t0, 0.5);
  const pps = w / span;
  f.stripPps = pps;
  f.stripWindow = { t0, t1 };
  try {
    f.stripWS.zoom(pps);
  } catch (_) {
    return; // renderer not ready yet; the next window update will land
  }
  const scrollEl = f.stripWS.getWrapper().parentElement;
  // scrollLeft floors at 0, so a window opening before t=0 (a negative first
  // onset, or padding past the start) shows from 0 — ticks stay honest
  // because the mapping below reads the actual scrollLeft.
  scrollEl.scrollLeft = Math.max(0, t0 * pps);
}

/** Reference time → x in strip-viewport (and container) coordinates. */
function _timeToStripX(t) {
  const f = _fix;
  if (!f.stripWS) return null;
  // A redraw asks this for every tick while it is also adding connectors:
  // each scrollLeft read after a DOM write is a forced layout of the whole
  // document, which with the continuous score mounted cost 87 % of a frame
  // (profiled on Fledermaus, 2026-12-01). The redraw reads it once.
  if (f.stripLeftMemo !== null && f.stripLeftMemo !== undefined) return t * f.stripPps - f.stripLeftMemo;
  const scrollEl = f.stripWS.getWrapper().parentElement;
  return t * f.stripPps - scrollEl.scrollLeft;
}

function _stripXToTime(x) {
  const f = _fix;
  if (!f.stripWS || !f.stripPps) return null;
  const scrollEl = f.stripWS.getWrapper().parentElement;
  return (x + scrollEl.scrollLeft) / f.stripPps;
}

// ---------------------------------------------------------------------------
// The continuous score: one system, scrolling (student feedback, item 8)
//
// ONE state places both panes: the ANCHOR, a time (f.cont.t). The strip is
// linear in time at a fixed scale and shows the anchor at its middle; the
// score scrolls so that the anchor's place in the notation (interpolated
// between the onsets either side) sits directly above it. So a connector is
// upright at the anchor and leans away from it on either side, and the score
// moves unevenly while the strip moves evenly. Following playback moves the
// anchor with the playhead; steps and jumps glide it.
//
// The whole piece is one page to the page model (every group is on page 1),
// so nothing ever "turns": what the page was to drawing, selecting, and
// hit-testing is here the groups in view (_viewGroups).
// ---------------------------------------------------------------------------

const _easeInOut = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

/** A freshly mounted one-system svg: its size in layout units. The anchor is
 *  carried over a relayout (a new stretch must not lose the place). */
function _contMount() {
  const f = _fix;
  const outer = f.els.scoreSvg.querySelector("svg");
  const vb = outer?.viewBox?.baseVal;
  const prev = f.cont;
  if (prev?.animRaf) cancelAnimationFrame(prev.animRaf);
  f.cont = {
    outer,
    vbW: vb?.width || 0,
    vbH: vb?.height || 0,
    scale: 0, // px per layout unit (_contApplyZoom)
    padX: 0, // blank run-in either side, so either end can reach the anchor
    measures: [], // { el, x0, x1, on } in layout units: what the culling walks
    culled: 0,
    geomFor: null, // the svg the geometry below was read from
    unitsPerSec: 0, // the score's median pace, for "match the score"
    bars: [], // { id, q, n } in score order
    t: prev?.t ?? null, // THE ANCHOR
    ppsApplied: 0,
    wsApplied: null,
    anim: null, // a glide in progress: { from, to, at, ms }
    animRaf: 0,
    glide: null, // the follower catching up: { d0, at }
    prevPlayT: null,
    selLine: null,
    underlayScale: 0,
    paneH: 0, // the scroller's height, and its scrollTop, as last set or seen
    vTop: 0,
    vAnim: null, // an up-and-down glide: { from, to, at }
    anchorX: null, // the anchor's x in the score pane, and the pane's width, as last applied
    paneW: 0,
    xIx: null, // indices of the groups with a layout x (_contTimeAtX), for f.groups as of xIxFor
    xIxFor: null,
  };
  f.els.scoreEl.classList.add("fix-score-cont");
}

/** Size the one system: fitted to the pane's HEIGHT (capped, so two staves do
 *  not fill it with giant notes), times the zoom's percentage. */
function _contApplyZoom() {
  const f = _fix;
  const c = f.cont;
  const sc = f.els.scoreScroll;
  f.els.scoreEl.classList.remove("fix-score-zoomed");
  _syncZoomSelect();
  const W = sc.clientWidth;
  const H = sc.clientHeight;
  if (!(c.outer && c.vbW > 0 && c.vbH > 0 && W && H)) return;
  const s = (Math.min(H / c.vbH, CONT_MAX_SCALE) * _effectiveZoomPct()) / 100;
  const w = c.vbW * s;
  const h = c.vbH * s;
  c.scale = s;
  c.padX = Math.round(W / 2);
  c.outer.style.width = `${w}px`;
  c.outer.style.height = `${h}px`;
  const box = f.els.scoreSvg;
  box.style.boxSizing = "content-box";
  box.style.width = `${w}px`;
  box.style.height = `${h}px`;
  box.style.padding = `0 ${c.padX}px`;
  box.style.marginTop = h < H ? `${Math.round((H - h) / 2)}px` : "";
  c.paneH = H;
  c.vAnim = null;
  c.vTop = sc.scrollTop;
  f.underlayUnitsPerPx = 1 / s;
  if (c.geomFor) {
    _contSizeColumn();
    _applyUnderlaySelection();
    _contApplyView();
  }
}

/**
 * The one system's geometry, read ONCE per mounted svg, in layout units (a
 * zoom only rescales it): each onset group's x and its in-score line, and
 * each measure's extent for the culling. Read with every measure displayed —
 * a hidden element has no box.
 */
function _contBuildGeometry() {
  const f = _fix;
  const c = f.cont;
  if (!c?.outer) return;
  if (c.geomFor === c.outer) {
    _applyUnderlaySelection();
    return;
  }
  f.underlayByGroup = new Map();
  const s = c.scale;
  if (!(s > 0)) return; // the pane has no size yet: the next re-fit reads it
  const oRect = c.outer.getBoundingClientRect();
  c.measures = [...c.outer.querySelectorAll("g.measure")].map((el) => {
    const r = el.getBoundingClientRect();
    return { el, x0: (r.left - oRect.left) / s, x1: (r.right - oRect.left) / s, on: true };
  });
  const svgNS = "http://www.w3.org/2000/svg";
  const underlay = document.createElementNS(svgNS, "g");
  underlay.classList.add("fix-underlay");
  for (const g of f.groups) {
    g.xScore = null;
    g.xU = null;
    let xSum = 0;
    let n = 0;
    let yTop = Infinity;
    let yBot = -Infinity;
    g.yTopU = null;
    g.yBotU = null;
    for (const id of g.ids) {
      const el = f.pageIndex.get(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      xSum += r.x + r.width / 2;
      yTop = Math.min(yTop, r.top);
      yBot = Math.max(yBot, r.bottom);
      n++;
    }
    if (!n) continue;
    g.xU = (xSum / n - oRect.left) / s;
    const y1 = (yTop - oRect.top) / s;
    g.yTopU = y1;
    g.yBotU = (yBot - oRect.top) / s;
    if (!(y1 < c.vbH)) continue;
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", g.xU.toFixed(1));
    line.setAttribute("y1", y1.toFixed(1));
    line.setAttribute("x2", g.xU.toFixed(1));
    line.setAttribute("y2", c.vbH.toFixed(1));
    f.underlayByGroup.set(g, line);
    underlay.appendChild(line);
  }
  if (underlay.childNodes.length) c.outer.insertBefore(underlay, c.outer.firstChild);
  _contBuildColumn();
  _contSizeColumn();
  c.geomFor = c.outer;
  c.selLine = null;
  c.underlayScale = 0;
  // The score's pace, in layout units per second: the median over
  // neighbouring onsets (a mean would be dragged by fermatas and gaps).
  const rates = [];
  let prev = null;
  for (const g of f.groups) {
    if (g.xU === null) continue;
    const t = _groupStripTime(g);
    if (!Number.isFinite(t)) continue;
    if (prev && t - prev.t > 0.05 && g.xU > prev.x) rates.push((g.xU - prev.x) / (t - prev.t));
    prev = { t, x: g.xU };
  }
  rates.sort((a, b) => a - b);
  c.unitsPerSec = rates.length ? rates[rates.length >> 1] : 0;
  _contBuildBars();
  _applyUnderlaySelection();
}

/** MEI measure numbers by xml:id (the bar field shows the score's own). */
let _measureNCache = { text: null, map: new Map() };
function _measureNumbers() {
  const text = getMeiXml();
  if (_measureNCache.text !== text) {
    const map = new Map();
    for (const m of (text || "").matchAll(/<measure\b[^>]*>/g)) {
      const id = /\bxml:id="([^"]+)"/.exec(m[0]);
      const n = /\sn="([^"]+)"/.exec(m[0]);
      if (id && n) map.set(id[1], n[1]);
    }
    _measureNCache = { text, map };
  }
  return _measureNCache.map;
}

/** The bars, from the timemap's measure starts, in score order. */
function _contBuildBars() {
  const c = _fix.cont;
  const starts = timemap
    .filter((e) => "measureOn" in e && "qstamp" in e)
    .sort((a, b) => a.qstamp - b.qstamp);
  const nOf = _measureNumbers();
  const seen = new Set();
  c.bars = [];
  for (const e of starts) {
    if (seen.has(e.measureOn)) continue;
    seen.add(e.measureOn);
    const n = Number(nOf.get(e.measureOn));
    c.bars.push({ id: e.measureOn, q: e.qstamp, n: Number.isFinite(n) ? n : c.bars.length + 1 });
  }
}

/** The bar holding score quarter q (the last one starting at or before it). */
function _contBarIxAtQ(q) {
  const bars = _fix.cont?.bars || [];
  let lo = 0;
  let hi = bars.length - 1;
  if (hi < 0 || !Number.isFinite(q)) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid].q <= q + GROUP_MATCH_TOL_Q) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The strip time of score quarter q: an onset's own time when one starts
 *  there, else interpolated between the onsets either side. */
function _contTimeAtQ(q) {
  const gs = _fix.groups;
  let lo = 0;
  let hi = gs.length - 1;
  if (hi < 0) return NaN;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (gs[mid].q < q - GROUP_MATCH_TOL_Q) lo = mid + 1;
    else hi = mid;
  }
  const t = _groupStripTime(gs[lo]);
  if (lo === 0 || gs[lo].q <= q + GROUP_MATCH_TOL_Q) return t;
  const tp = _groupStripTime(gs[lo - 1]);
  if (!(gs[lo].q > gs[lo - 1].q) || !Number.isFinite(tp)) return t;
  return tp + ((t - tp) * (q - gs[lo - 1].q)) / (gs[lo].q - gs[lo - 1].q);
}

/** The score's x (layout units) at strip time t: between the onsets either
 *  side, linearly; beyond the first or last, at the score's median pace. */
function _contXAtTime(t) {
  const f = _fix;
  const c = f.cont;
  const gs = f.groups;
  let a = _groupIxAtTime(t);
  let b = a + 1;
  while (a >= 0 && gs[a].xU == null) a--;
  while (b < gs.length && (gs[b].xU == null || !Number.isFinite(_groupStripTime(gs[b])))) b++;
  if (a < 0 && b >= gs.length) return 0;
  if (a < 0) return gs[b].xU - (_groupStripTime(gs[b]) - t) * c.unitsPerSec;
  const ta = _groupStripTime(gs[a]);
  if (b >= gs.length) return gs[a].xU + (t - ta) * c.unitsPerSec;
  const tb = _groupStripTime(gs[b]);
  if (!(tb > ta)) return gs[a].xU;
  return gs[a].xU + ((gs[b].xU - gs[a].xU) * (t - ta)) / (tb - ta);
}

/** The strip time at the score's x (layout units): _contXAtTime turned round,
 *  between the onsets either side, beyond the ends at the score's median pace. */
function _contTimeAtX(x) {
  const f = _fix;
  const c = f.cont;
  const gs = f.groups;
  if (c.xIxFor !== gs) {
    c.xIx = [];
    gs.forEach((g, i) => {
      if (g.xU != null) c.xIx.push(i);
    });
    c.xIxFor = gs;
  }
  const ix = c.xIx;
  if (!ix.length || !(c.unitsPerSec > 0)) return NaN;
  const T = (k) => _groupStripTime(gs[ix[k]]);
  const X = (k) => gs[ix[k]].xU;
  let lo = 0;
  let hi = ix.length - 1;
  if (x <= X(0)) return T(0) - (X(0) - x) / c.unitsPerSec;
  if (x >= X(hi)) return T(hi) + (x - X(hi)) / c.unitsPerSec;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (X(mid) <= x) lo = mid;
    else hi = mid - 1;
  }
  let a = lo;
  let b = lo + 1;
  while (a > 0 && !Number.isFinite(T(a))) a--;
  while (b < ix.length - 1 && !Number.isFinite(T(b))) b++;
  const ta = T(a);
  const tb = T(b);
  if (!Number.isFinite(ta) || !Number.isFinite(tb) || !(X(b) > X(a))) return Number.isFinite(ta) ? ta : tb;
  return ta + ((tb - ta) * (x - X(a))) / (X(b) - X(a));
}

/**
 * What is in view, in strip time: the strip's window and the score's visible
 * stretch (right of the sticky column), each side the narrower of the two.
 * They part as soon as the score is zoomed off the strip's scale — at 300 %
 * over a 20 s strip the score shows a few seconds of it — and the steps, the
 * paging, and the reveal go by what is in view in BOTH (the user, 2026-12-01:
 * paging waited for bars past the score's right edge).
 */
function _contViewSpan() {
  const f = _fix;
  const c = f.cont;
  const w = f.stripWindow;
  if (!w || !c || c.t === null || !(c.scale > 0) || c.anchorX == null) return w;
  const xa = _contXAtTime(c.t);
  const col = c.col?.shown ? c.col.px : 0;
  const s0 = _contTimeAtX(xa - (c.anchorX - col) / c.scale);
  const s1 = _contTimeAtX(xa + (c.paneW - c.anchorX) / c.scale);
  return {
    t0: Number.isFinite(s0) ? Math.max(w.t0, s0) : w.t0,
    t1: Number.isFinite(s1) ? Math.min(w.t1, s1) : w.t1,
  };
}

/** The anchor that puts time L at the left of what is in view (the earlier of
 *  the strip's answer and the score's: the narrower pane decides). */
function _contAnchorForLeft(L) {
  const f = _fix;
  const c = f.cont;
  const w = f.stripWindow;
  let T = L + (w.t1 - w.t0) / 2;
  if (c.scale > 0 && c.anchorX != null) {
    const col = c.col ? c.col.px : 0; // shown wherever a step can land
    const x = _contXAtTime(L);
    let s = _contTimeAtX(x + (_contAnchorXAt(T) - col) / c.scale);
    // Near the start the strip stands still and the anchor moves off centre.
    if (s < (w.t1 - w.t0) / 2) {
      s = _contBisect(Math.max(0, s), 0, (v) => _contXAtTime(v) - (_contAnchorXAt(v) - col) / c.scale <= x);
    }
    if (Number.isFinite(s)) T = Math.min(T, s);
  }
  return T;
}

/** The anchor that puts time R at the right of what is in view. */
function _contAnchorForRight(R) {
  const f = _fix;
  const c = f.cont;
  const w = f.stripWindow;
  let T = R - (w.t1 - w.t0) / 2;
  if (c.scale > 0 && c.anchorX != null) {
    const s = _contTimeAtX(_contXAtTime(R) - (c.paneW - c.anchorX) / c.scale);
    if (Number.isFinite(s)) T = Math.max(T, s);
  }
  return T;
}

/** The left of what will be in view with the anchor at T (as _contViewSpan,
 *  ahead of the move). */
function _contLeftAt(T) {
  const f = _fix;
  const c = f.cont;
  const w = f.stripWindow;
  let L = T - (w.t1 - w.t0) / 2;
  if (c.scale > 0 && c.anchorX != null) {
    const col = c.col ? c.col.px : 0;
    const s = _contTimeAtX(_contXAtTime(T) - (_contAnchorXAt(T) - col) / c.scale);
    if (Number.isFinite(s)) L = Math.max(L, s);
  }
  return L;
}

/** The strip's fixed scale, px per second: the chosen seconds per view, or
 *  the score's own pace; never fewer than 2 s or more than 90 s across. */
function _contPps() {
  const f = _fix;
  const c = f.cont;
  const w = f.els.stripWs.clientWidth || 1;
  let pps = _contSecPerView ? w / _contSecPerView : c.unitsPerSec * c.scale;
  if (!(pps > 0)) pps = w / 10;
  return Math.min(w / 2, Math.max(w / 90, pps));
}

/** The anchor's x in the score pane, given its x in the strip: over its tick,
 *  but never so far left that the piece's first notes cannot stand clear of
 *  their own clefs (at the start the strip's tick is at the very edge, and
 *  the notes under it would be behind the sticky column). */
function _contAnchorXFor(stripX) {
  const c = _fix.cont;
  const first = _contXAtTime(0) * c.scale;
  const clear = Math.max(first, (c.col?.px || 0) + SCORE_SCROLL_MARGIN_PX);
  return Math.max(c.stripOff + stripX, Math.min(clear, c.paneW / 2));
}

/** _contAnchorXFor with the anchor at T, wherever the strip can stand for it:
 *  it stops at either end of the recording, and the anchor moves off centre. */
function _contAnchorXAt(T) {
  const f = _fix;
  const pps = _contPps();
  const w = f.els.stripWs.clientWidth || 0;
  const max = Math.max(0, (f.stripSource?.duration || 0) * pps - w);
  return _contAnchorXFor(T * pps - Math.min(max, Math.max(0, T * pps - w / 2)));
}

/** Where `ok` turns true between `no` (false there) and `yes` (true). */
function _contBisect(no, yes, ok) {
  for (let i = 0; i < 24; i++) {
    const mid = (no + yes) / 2;
    if (ok(mid)) yes = mid;
    else no = mid;
  }
  return yes;
}

/** Where the view may put the anchor: a view's half inside either end, so no
 *  travel is spent where the strip cannot scroll further — unless the score,
 *  magnified past the strip's scale, does not show that end of the piece yet;
 *  then as much nearer the end as brings it into the pane. */
function _contClampT(t) {
  const f = _fix;
  const c = f.cont;
  const dur = f.stripSource?.duration || 0;
  const half = (f.els.stripWs.clientWidth || 0) / (2 * _contPps());
  if (!(dur > 0)) return Math.max(0, t);
  let lo = half;
  let hi = dur - half;
  if (dur <= 2 * half) lo = hi = dur / 2;
  if (c?.scale > 0 && c.paneW > 0 && f.groups.length && (t < lo || t > hi || lo === hi)) {
    const startIn = (T) => _contXAtTime(T) * c.scale - _contAnchorXAt(T) <= 1;
    const last = f.groups[f.groups.length - 1];
    const endX = (last.xU ?? 0) * c.scale + SCORE_SCROLL_MARGIN_PX;
    const endIn = (T) => endX - _contXAtTime(T) * c.scale <= c.paneW - _contAnchorXAt(T);
    if (!startIn(lo)) lo = _contBisect(lo, 0, startIn);
    if (!endIn(hi)) hi = _contBisect(hi, dur, endIn);
  }
  return Math.min(hi, Math.max(lo, t));
}

/** Put both panes where the anchor says. */
function _contApplyView() {
  const f = _fix;
  const c = f?.cont;
  if (!c) return;
  const w = f.els.stripWs.clientWidth;
  if (!w) return;
  const pps = _contPps();
  if (c.t === null) {
    const tSel = f.groups[f.selGroupIx] ? _groupStripTime(f.groups[f.selGroupIx]) : 0;
    c.t = _contClampT(Number.isFinite(tSel) ? tSel : 0);
  }
  f.stripPps = pps;
  let left = Math.max(0, c.t * pps - w / 2);
  if (f.stripWS && f.stripSource) {
    // The zoom is a re-render of the waveform: once per scale, never per frame.
    if (c.ppsApplied !== pps || c.wsApplied !== f.stripWS) {
      try {
        f.stripWS.zoom(pps);
        c.ppsApplied = pps;
        c.wsApplied = f.stripWS;
      } catch (_) {
        /* renderer not ready yet; its `ready` comes back through here */
      }
    }
    const scrollEl = f.stripWS.getWrapper().parentElement;
    scrollEl.scrollLeft = left;
    left = scrollEl.scrollLeft; // where it could actually go (either end stops it)
  }
  f.stripWindow = { t0: left / pps, t1: (left + w) / pps };
  if (c.scale > 0) {
    const sc = f.els.scoreScroll;
    c.stripOff = f.els.strip.getBoundingClientRect().left - sc.getBoundingClientRect().left;
    c.paneW = sc.clientWidth;
    const anchorX = _contAnchorXFor(c.t * pps - left);
    c.anchorX = anchorX;
    sc.scrollLeft = Math.round(c.padX + _contXAtTime(c.t) * c.scale - anchorX);
    _contCull();
    _contSyncColumn();
  }
  _scheduleRedraw();
}

function _contSetAnchor(t) {
  const c = _fix?.cont;
  if (!c) return;
  c.t = t;
  _contApplyView();
}

/**
 * Hide the measures well outside the pane. The one system is some 190,000
 * svg elements on an orchestral score, and a browser walks them all to paint
 * a frame: about 28 ms each in Chromium, against under 17 ms with only the
 * measures within half a pane of the view displayed (measured 2026-12-01).
 */
function _contCull() {
  const f = _fix;
  const c = f.cont;
  if (!c.measures.length || !(c.scale > 0)) return;
  const sc = f.els.scoreScroll;
  const W = sc.clientWidth;
  const lo = (sc.scrollLeft - c.padX - W * 0.5) / c.scale;
  const hi = (sc.scrollLeft - c.padX + W * 1.5) / c.scale;
  let off = 0;
  for (const m of c.measures) {
    const on = m.x1 >= lo && m.x0 <= hi;
    if (on !== m.on) {
      m.el.style.display = on ? "" : "none";
      m.on = on;
    }
    if (!on) off++;
  }
  c.culled = off;
}

// --- The sticky column: who plays each staff, and under what signs ---

/** Verovio's cancelling natural in a key signature (SMuFL accidentalNatural):
 *  it says what the key WAS, so the column, which shows what the key IS,
 *  leaves it out. */
const _isNaturalUse = (u) => /^#E261/.test(u.getAttribute("href") || u.getAttribute("xlink:href") || "");

/**
 * The staff labels, brackets, clefs, and signatures exist once in a
 * one-system score, at its far left; scrolled into the piece, nothing says
 * which staff is which. One system also means every staff keeps ONE height
 * for the whole piece — so a column pinned at the pane's left can carry
 * clones of the labels and brackets at their own heights, and beside them,
 * per staff, the clef, key signature, and meter IN FORCE where the column's
 * right edge now stands (ruled 2026-12-01: it must follow the changes).
 *
 * Built once per mounted svg, from rects read while every measure is
 * displayed: each sign's place along the system, by staff row, in layout
 * units. Verovio keeps every clef, keySig, and meterSig inside its staff
 * (probed on Fledermaus: 23 / 133 / 190 of them).
 */
function _contBuildColumn() {
  const f = _fix;
  const c = f.cont;
  const host = f.els.scoreLabels;
  c.col = null;
  if (!host) return;
  host.replaceChildren();
  host.hidden = true;
  const outer = c.outer;
  const s = c.scale;
  const def = outer.querySelector("svg"); // Verovio's definition-scale svg
  const pm = outer.querySelector("g.page-margin");
  const first = c.measures[0]?.el;
  if (!def || !pm || !first || !(def.viewBox?.baseVal?.width > 0)) return;
  const k = def.viewBox.baseVal.width / c.vbW; // definition units per layout unit
  const oRect = outer.getBoundingClientRect();
  const span = (el) => {
    const r = el.getBoundingClientRect();
    return r.width || r.height ? { x0: (r.left - oRect.left) / s, x1: (r.right - oRect.left) / s } : null;
  };
  const fixed = [...outer.querySelectorAll("g.label, g.grpSym")];
  let labelsRight = 0;
  for (const el of fixed) labelsRight = Math.max(labelsRight, span(el)?.x1 ?? 0);

  const rowOf = new Map(); // staff element → its row in the system
  const measureOf = new Map();
  let rows = 0;
  for (const m of c.measures) {
    measureOf.set(m.el, m);
    let r = 0;
    for (const st of m.el.children) if (st.classList.contains("staff")) rowOf.set(st, r++);
    rows = Math.max(rows, r);
  }
  const mk = () => Array.from({ length: rows }, () => []);
  const sig = { clef: mk(), key: mk(), meter: mk() };
  const maxW = { clef: 0, key: 0, meter: 0 };
  for (const [kind, cls] of [["clef", "clef"], ["key", "keySig"], ["meter", "meterSig"]]) {
    for (const el of outer.querySelectorAll(`g.${cls}`)) {
      const r = rowOf.get(el.closest("g.staff"));
      if (r === undefined) continue;
      let drawn = span(el);
      // Where it takes force: its own left edge; a sign with nothing to
      // draw (a key of no accidentals) at its measure's.
      const at = drawn ? drawn.x0 : (measureOf.get(el.closest("g.measure"))?.x0 ?? null);
      if (at === null) continue;
      if (kind === "key") {
        let x0 = Infinity;
        let x1 = -Infinity;
        for (const u of el.querySelectorAll("use")) {
          if (_isNaturalUse(u)) continue;
          const q = span(u);
          if (!q) continue;
          x0 = Math.min(x0, q.x0);
          x1 = Math.max(x1, q.x1);
        }
        drawn = x1 > x0 ? { x0, x1 } : null;
      }
      if (drawn) maxW[kind] = Math.max(maxW[kind], drawn.x1 - drawn.x0);
      sig[kind][r].push({ at, x0: drawn ? drawn.x0 : null, el });
    }
    for (const list of sig[kind]) list.sort((a, b) => a.at - b.at);
  }
  // The slots, left to right: the labels and brackets where they are, then a
  // column each for clef, key, and meter, as wide as the widest in the piece.
  const firstClefs = sig.clef.map((l) => l[0]?.x0).filter((v) => Number.isFinite(v));
  const gap = (maxW.clef || 30) * 0.3;
  const clefX = Math.max(labelsRight + gap * 0.5, firstClefs.length ? Math.min(...firstClefs) : 0);
  const keyX = clefX + maxW.clef + gap;
  const meterX = keyX + (maxW.key ? maxW.key + gap : 0);
  const colU = meterX + (maxW.meter ? maxW.meter + gap : 0);
  // A change clef is drawn small; in the column every clef is full size.
  const scale0 = /scale\(([^)]*)\)/.exec(sig.clef.find((l) => l.length)?.[0].el.querySelector("use")?.getAttribute("transform") || "");

  const shell = outer.cloneNode(false);
  shell.removeAttribute("id");
  shell.removeAttribute("style");
  shell.setAttribute("viewBox", `0 0 ${colU} ${c.vbH}`);
  shell.setAttribute("class", "fix-score-labels-svg");
  const defC = def.cloneNode(false);
  defC.removeAttribute("id");
  defC.setAttribute("viewBox", `0 0 ${colU * k} ${c.vbH * k}`);
  const pmC = pm.cloneNode(false);
  pmC.removeAttribute("id");
  const svgNS = "http://www.w3.org/2000/svg";
  const stateLayer = document.createElementNS(svgNS, "g");
  stateLayer.setAttribute("class", "fix-labels-state");
  for (const el of fixed) pmC.appendChild(_contCloneBare(el));
  pmC.appendChild(stateLayer);
  defC.appendChild(pmC);
  shell.appendChild(defC);
  host.appendChild(shell);
  c.col = {
    host, shell, stateLayer, k, colU, rows, sig,
    slots: { clef: clefX, key: keyX, meter: meterX },
    clefScale: scale0 ? scale0[1] : null,
    px: 0, shown: false, top: null, key: null, drawn: 0,
  };
}

/** A deep clone without ids (the original keeps them; the page index and
 *  every lookup by id must go on finding the original). */
function _contCloneBare(el) {
  const n = el.cloneNode(true);
  n.removeAttribute("id");
  n.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
  return n;
}

/** The column at the score's current scale. */
function _contSizeColumn() {
  const c = _fix.cont;
  const col = c?.col;
  if (!col) return;
  col.px = Math.ceil(col.colU * c.scale);
  col.shell.style.width = `${col.px}px`;
  col.shell.style.height = `${c.vbH * c.scale}px`;
  col.host.style.width = `${col.px}px`;
  col.top = null;
}

/**
 * Keep the column true to where the score stands: shown once the system's
 * own left edge has gone under the pane's, level with the score (a zoomed
 * score scrolls up and down), and carrying each staff's signs in force at
 * its right edge. The signs are rebuilt only when one of them changes.
 */
function _contSyncColumn() {
  const f = _fix;
  const c = f.cont;
  const col = c?.col;
  if (!col || !(c.scale > 0)) return;
  const sc = f.els.scoreScroll;
  const shown = sc.scrollLeft - c.padX > 2;
  if (col.shown !== shown) {
    col.host.hidden = !shown;
    col.shown = shown;
  }
  if (!shown) return;
  const top = (parseFloat(f.els.scoreSvg.style.marginTop) || 0) - sc.scrollTop;
  if (col.top !== top) {
    col.shell.style.transform = `translateY(${top}px)`;
    col.top = top;
  }
  const edge = (sc.scrollLeft - c.padX) / c.scale + col.colU;
  const picks = [];
  let key = "";
  for (const kind of ["clef", "key", "meter"]) {
    for (let r = 0; r < col.rows; r++) {
      const list = col.sig[kind][r];
      let lo = -1;
      let hi = list.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (list[mid].at <= edge) lo = mid;
        else hi = mid - 1;
      }
      key += `${lo},`;
      if (lo >= 0 && list[lo].x0 !== null) picks.push([kind, list[lo]]);
    }
  }
  if (key === col.key) return;
  col.key = key;
  const svgNS = "http://www.w3.org/2000/svg";
  const frag = document.createDocumentFragment();
  for (const [kind, e] of picks) {
    const g = document.createElementNS(svgNS, "g");
    g.setAttribute("transform", `translate(${((col.slots[kind] - e.x0) * col.k).toFixed(1)},0)`);
    const n = _contCloneBare(e.el);
    if (kind === "key") {
      n.querySelectorAll("use").forEach((u) => {
        if (_isNaturalUse(u)) (u.closest("g.keyAccid") || u).remove();
      });
    } else if (kind === "clef" && col.clefScale) {
      const u = n.querySelector("use");
      const tr = u?.getAttribute("transform");
      if (tr) u.setAttribute("transform", tr.replace(/scale\([^)]*\)/, `scale(${col.clefScale})`));
    }
    g.appendChild(n);
    frag.appendChild(g);
  }
  col.stateLayer.replaceChildren(frag);
  col.drawn = picks.length;
  col.changes = (col.changes || 0) + 1; // test surface
}

/** Glide the view to anchor time t: quick, never a cut (the user's ruling,
 *  2026-12-01: an unanimated move is a rug-pull). */
function _contGlideTo(t) {
  const f = _fix;
  const c = f?.cont;
  if (!c) return;
  t = _contClampT(t);
  c.glide = null;
  if (c.t === null || document.hidden || Math.abs(t - c.t) * _contPps() < 1) {
    c.anim = null;
    _contSetAnchor(t);
    return;
  }
  c.anim = { from: c.t, to: t, at: performance.now(), ms: CONT_GLIDE_MS };
  _contAnimFrame();
}

function _contAnimFrame() {
  const f = _fix;
  const c = f?.cont;
  if (!c?.anim || c.animRaf) return;
  c.animRaf = requestAnimationFrame(() => {
    if (_fix !== f || f.cont !== c) return;
    c.animRaf = 0;
    const a = c.anim;
    if (!a) return;
    if ((f.drag && !f.drag.keyboard) || f.marquee) {
      c.anim = null; // the view holds still under a pressed mouse
      return;
    }
    const u = Math.min(1, (performance.now() - a.at) / a.ms);
    if (u >= 1) c.anim = null;
    _contSetAnchor(a.from + (a.to - a.from) * _easeInOut(u));
    if (c.anim) _contAnimFrame();
  });
}

/**
 * One playback frame. Following, the anchor IS the playhead, so the playhead
 * stands at the middle and the panes pass under it; a playhead in the view's
 * left half is waited for instead (no backward lurch at a play from the left
 * edge, or at the start of the piece), and one further off is glided to.
 * Held — a marker interaction, a hand scroll, or Auto-page off — the view
 * stays where it is and playback stops as the playhead leaves by the right
 * edge. Returns true when it stopped the playback.
 */
function _contFollowFrame(t) {
  const f = _fix;
  const c = f.cont;
  if (!c || c.t === null) return false;
  const w = _contViewSpan(); // its right edge is the score's where the score shows less
  const crossed = c.prevPlayT !== null && !!w && c.prevPlayT <= w.t1 && t > w.t1;
  c.prevPlayT = t;
  const loop = f.aud?.loopSpan;
  if (_pagesHeld()) {
    if (!crossed || _inLoop(t, loop)) return false; // a loop plays on, the view stays
    _audPause();
    _audSeek(Math.max(0, w.t1 - 0.01));
    return true;
  }
  if (_inLoop(t, loop) && _contLoopPinned(loop, w)) return false;
  if (_contFollow === "page") return _contPageFrame(t);
  c.anim = null; // the follower owns the view
  if (!c.glide) {
    if (w && t >= w.t0 - 0.05 && t <= c.t) return false;
    if (Math.abs(c.t - t) > 0.1) c.glide = { d0: c.t - t, at: performance.now() };
  }
  let off = 0;
  if (c.glide) {
    const u = (performance.now() - c.glide.at) / CONT_GLIDE_MS;
    if (u >= 1) c.glide = null;
    else off = c.glide.d0 * (1 - _easeInOut(u));
  }
  // At the start the view stands where the piece's first notes are in it, and
  // the playhead walks to the anchor.
  _contSetAnchor(Math.max(t + off, _contClampT(0)));
  return false;
}

/**
 * A loop that fits in the view holds it still, wrap and all: true while it
 * does (both follow modes). One not wholly in view is glided into it once,
 * its start at the paging lead; one wider than the view returns false and is
 * followed as any playback, the wrap a glide back like any jump.
 */
function _contLoopPinned(loop, w) {
  const c = _fix.cont;
  if (!w) return false;
  const span = w.t1 - w.t0;
  const m = span * CONT_EDGE_FRAC;
  if (loop.b - loop.a > span - 2 * m) return false;
  if (c.anim) return true; // the glide into it lands first
  c.glide = null;
  if (loop.a >= w.t0 + m - 1e-3 && loop.b <= w.t1 - m + 1e-3) return true;
  const to = _contClampT(_contAnchorForLeft(loop.a - m));
  if (Math.abs(to - c.t) * _contPps() < 1) return true; // as far as the piece's edge allows
  c.lastLoopPin = { from: w.t0, to: loop.a - m }; // test surface
  _contGlideTo(to);
  return true;
}

/**
 * Autopaging, one playback frame. The view stands still while the playhead
 * crosses it, and moves on once the playhead has passed the end of the last
 * bar wholly in view: that bar becomes the view's first, so the bar just heard
 * stays on screen. The move is the arrows' glide, never a cut (the user,
 * 2026-12-01: unanimated "it's a rug-pull"); playback goes on under it, the
 * playhead carried left with the score. A playhead outside the view (a seek,
 * a play from elsewhere) brings the view to its bar. Never selects or seeks.
 */
function _contPageFrame(t) {
  const f = _fix;
  const c = f.cont;
  c.glide = null;
  const v = _contViewSpan();
  if (c.anim || !v) return false; // a move under way lands first
  const span = v.t1 - v.t0;
  // Paging never seeks, so no run-up to keep clear: only the view's margin.
  // (The arrows' lead cost a third of a narrow view: a page a second.)
  const lead = span * CONT_EDGE_FRAC;
  const starts = c.bars.map((b) => _contTimeAtQ(b.q));
  let t0;
  if (t < v.t0 - 0.05 || t > v.t1) {
    let k = -1;
    while (k + 1 < starts.length && starts[k + 1] <= t) k++;
    t0 = (k >= 0 ? starts[k] : t) - lead;
  } else {
    const p = _contNextPage(v, lead, starts);
    // With no whole bar to carry over, the step the arrows take, fired when
    // the playhead would stand at the next view's lead.
    t0 = p ? p.t0 : v.t0 + span * CONT_STEP_FALLBACK;
    if (t < (p ? p.end : t0 + lead)) return false;
  }
  const to = _contClampT(_contAnchorForLeft(t0));
  if (Math.abs(to - c.t) * _contPps() < 1) return false; // the piece's end: nothing further
  c.lastPage = { from: v.t0, to: t0, at: t }; // test surface
  c.pages = (c.pages || 0) + 1;
  _contGlideTo(to);
  return false;
}

/** The next view forward: the last bar wholly in view, and starting clear of
 *  the lead, becomes the first. `t0` is that view's left edge and `end` where
 *  the carried bar ends; null with no whole bar to carry (one bar wider than
 *  the view, or no measure starts in the timemap). */
function _contNextPage(w, lead, starts) {
  let k0 = -1;
  for (let k = 0; k + 1 < starts.length && starts[k + 1] <= w.t1; k++) {
    if (starts[k] - lead > w.t0 + 1e-3) k0 = k;
  }
  return k0 === -1 ? null : { t0: starts[k0] - lead, end: starts[k0 + 1] };
}

/** Bring a selected onset into view (the user's own selections only: the
 *  follower's are at the playhead already). */
function _contReveal(g) {
  const f = _fix;
  const c = f.cont;
  if (!c || c.t === null || f.drag) return;
  if (f.aud?.playing && !_pagesHeld()) return;
  const t = _groupStripTime(g);
  const v = _contViewSpan();
  if (!Number.isFinite(t) || !v) return;
  const m = (v.t1 - v.t0) * CONT_EDGE_FRAC;
  // On the left, by less than a step or a jump leaves (_contLeadSec), or the
  // onset it has just landed on, exactly at that lead, would read as out of
  // view and pull the view to itself.
  const left = Math.max(m, _contLeadSec(v)) - _contLeadSlack();
  if (t >= v.t0 + left && t <= v.t1 - m) return;
  _contGlideTo(t);
}

/** The run-in left of a place the view is stepped, paged, or jumped to,
 *  inside what is in view (which already starts right of the sticky column):
 *  clear of the seek's own run-up, so the playhead starts inside the view. */
function _contLeadSec(v = _contViewSpan()) {
  return Math.max(v ? (v.t1 - v.t0) * CONT_EDGE_FRAC : 0, SEEK_PREROLL_SEC + 0.2);
}

/** 16 px of the more magnified pane, in seconds. */
function _contLeadSlack() {
  const c = _fix.cont;
  return 16 / Math.max(_contPps(), (c?.scale || 0) * (c?.unitsPerSec || 0));
}

/** Show the stretch of the piece that starts at time t0 on the left, with
 *  the selection on its first onset (as a page turn lands on the page's);
 *  `anchor` when the caller has already worked it out. */
function _contShowFrom(t0, anchor = null) {
  const f = _fix;
  if (!f.stripWindow) return;
  const T = anchor ?? _contAnchorForLeft(t0);
  const lead = _contLeadSec();
  const ix = f.groups.findIndex((g) => _groupStripTime(g) >= t0 + lead - 1e-3);
  if (ix !== -1) _select(ix, { seek: true, reveal: false });
  _contGlideTo(T);
}

/**
 * The transport's page arrows: one view on, less a bar. Forward, the last
 * bar wholly in view becomes the first; back, the first becomes the last.
 * With no whole bar to carry over (a bar wider than the view, or no measure
 * starts in the timemap), most of a view.
 */
function _contStep(dir) {
  const f = _fix;
  const c = f.cont;
  const v = _contViewSpan();
  if (!c || !v) return;
  _commitPendingNudge();
  const span = v.t1 - v.t0;
  const lead = _contLeadSec(v);
  const starts = c.bars.map((b) => _contTimeAtQ(b.q));
  let t0 = null;
  let anchor = null;
  if (dir > 0) {
    const p = _contNextPage(v, lead, starts);
    t0 = p ? p.t0 : v.t0 + span * CONT_STEP_FALLBACK;
  } else {
    for (let k = 0; k + 1 < starts.length && starts[k] < v.t1; k++) {
      if (starts[k] < v.t0) continue;
      if (starts[k + 1] + lead < v.t1 - 1e-3) {
        anchor = _contAnchorForRight(starts[k + 1] + lead);
        t0 = _contLeftAt(anchor);
      }
      break;
    }
    if (t0 === null) t0 = v.t0 - span * CONT_STEP_FALLBACK;
  }
  c.lastStep = { dir, from: v.t0, to: t0 }; // test surface
  _contShowFrom(t0, anchor);
}

/** Go to the k-th bar (0-based): its first onset selected, the bar at the
 *  view's left. */
function _contGotoBarIx(k) {
  const f = _fix;
  const c = f.cont;
  if (!c?.bars.length) return;
  _commitPendingNudge();
  k = Math.min(Math.max(0, k), c.bars.length - 1);
  const t = _contTimeAtQ(c.bars[k].q);
  if (Number.isFinite(t)) _contShowFrom(t - _contLeadSec());
  _syncPageInput();
}

/** The bar field: the score's own measure number, else the count along. */
function _contGotoBar(n) {
  const c = _fix.cont;
  if (!c?.bars.length || !Number.isFinite(n)) {
    _syncPageInput();
    return;
  }
  const k = c.bars.findIndex((b) => b.n === n);
  _contGotoBarIx(k !== -1 ? k : Math.round(n) - 1);
}

/**
 * The wheel. Up-and-down over the SCORE is the score's own scroll, in either
 * view and never the view's travel in time: a zoom taller than the pane moves,
 * anything else stays put. Over the strip — or sideways (a trackpad, Shift)
 * over the continuous score — it moves the view; during playback that is an
 * interaction like any other, and holds it. The listeners sit on the panes,
 * so the pointer's place decides, never the keyboard focus, and a dialog over
 * the panes takes the wheel for itself.
 */
function _onContWheel(e, onScore) {
  const f = _fix;
  if (!f || e.ctrlKey || e.metaKey) return;
  const vertical = onScore && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX);
  // A hand on the score while it plays: the notes are not chased until the next Play.
  if (vertical && f.aud?.playing) f.noteFollowHeld = true;
  const c = f.cont;
  if (!c || c.t === null || !_contActive()) return; // the page view scrolls natively
  if (vertical) {
    // Scrolled here, not by the browser: its own animated scroll is cut short
    // by the per-frame sideways scroll of a following view.
    const over = c.vbH * c.scale - (c.paneH || 0);
    if (!(over > 1)) return;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= c.paneH;
    e.preventDefault();
    _contScrollTopTo((c.vAnim ? c.vAnim.to : c.vTop) + dy, { glide: false });
    return;
  }
  let d = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (e.deltaMode === 1) d *= 16;
  else if (e.deltaMode === 2) d *= f.els.stripWs.clientWidth;
  if (!d) return;
  e.preventDefault();
  if (f.aud?.playing) _holdPlayback();
  c.anim = null;
  c.glide = null;
  _contSetAnchor(_contClampT(c.t + d / _contPps()));
}

/** Scroll the continuous score up or down to `top` (clamped), at once or in
 *  a short glide. `c.vTop` shadows the scroller's own scrollTop, so no frame
 *  has to ask the layout for it. */
function _contScrollTopTo(top, { glide = true } = {}) {
  const f = _fix;
  const c = f?.cont;
  if (!c) return;
  const max = Math.max(0, c.vbH * c.scale - (c.paneH || 0));
  const to = Math.min(max, Math.max(0, top));
  if (!glide || Math.abs(to - c.vTop) < 2) {
    c.vAnim = null;
    if (to !== c.vTop) {
      c.vTop = to;
      f.els.scoreScroll.scrollTop = to;
    }
    return;
  }
  const running = !!c.vAnim;
  c.vAnim = { from: c.vTop, to, at: performance.now() };
  if (running) return;
  const step = () => {
    if (_fix !== f || f.cont !== c || !c.vAnim) return;
    const a = c.vAnim;
    const u = Math.min(1, (performance.now() - a.at) / NOTE_FOLLOW_MS);
    c.vTop = a.from + (a.to - a.from) * _easeInOut(u);
    f.els.scoreScroll.scrollTop = c.vTop;
    if (u >= 1) c.vAnim = null;
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Keep the selected onset's notes in view (the "Keep notes in view" switch):
 * a short glide in either view — the page view's both ways, the continuous
 * view's up and down. `always` is a zoom change, which re-places the score
 * whatever the switch says, and at once, as a page turn does. A hand scroll
 * during playback suspends it until the next Play.
 */
function _followNotes({ always = false, glide = !always } = {}) {
  const f = _fix;
  if (!f || f.scoreless) return;
  if (!always && (!_noteFollow || (f.noteFollowHeld && f.aud?.playing))) return;
  if (!_contActive()) {
    if (_scoreZoom.mode === "fit") return;
    _scrollScoreToSelection({ glide });
    _updateScoreX();
    return;
  }
  const c = f.cont;
  const g = f.groups[f.selGroupIx];
  if (!c || !(c.scale > 0) || !g || g.yTopU == null) return;
  const H = c.paneH || 0;
  if (!(c.vbH * c.scale > H + 1)) return;
  const m = SCORE_SCROLL_MARGIN_PX;
  const lo = g.yTopU * c.scale - m;
  const hi = g.yBotU * c.scale + m;
  const cur = c.vAnim ? c.vAnim.to : c.vTop;
  let to = cur;
  if (hi - lo > H || lo < cur) to = lo; // the highest note first
  else if (hi > cur + H) to = hi - H;
  if (to !== cur) _contScrollTopTo(to, { glide });
}

/** The groups a redraw, a hit-test, or a selection gesture works over: the
 *  page's; continuous, those whose ticks are in or near the strip's window. */
function _viewGroups({ margin = 0.5 } = {}) {
  const f = _fix;
  if (!_contActive() || !f.cont) return _groupsOnPage(f.page);
  const w = f.stripWindow;
  if (!w || !f.groups.length) return [];
  const m = (w.t1 - w.t0) * margin;
  const lo = Math.max(0, _groupIxAtTime(w.t0 - m));
  const hi = _groupIxAtTime(w.t1 + m);
  return hi < lo ? [] : f.groups.slice(lo, hi + 1);
}

/** Switch between the page view and the continuous score: a relayout. */
async function _setViewMode(v) {
  if (!VIEW_MODES.includes(v) || v === _viewMode) return;
  _commitPendingNudge();
  _viewMode = v;
  _syncViewControls();
  const f = _fix;
  if (!f || f.scoreless) return;
  await _relayout(v === "page" ? "Laying out the pages…" : "Laying out the continuous score…");
  if (_fix === f) f.viewSwitches = (f.viewSwitches || 0) + 1; // test surface
}

async function _setContSpacing(v) {
  if (!CONT_SPACING_CHOICES.includes(v) || v === _contSpacing) return;
  _contSpacing = v;
  if (_contActive()) await _relayout("Re-spacing the score…");
}

function _setContFollow(v) {
  if (!CONT_FOLLOW_MODES.includes(v)) return;
  _contFollow = v;
  const c = _fix?.cont;
  if (c) c.glide = null; // the scroll follower's catch-up belongs to it alone
  _savePrefsIfChanged();
}

function _setContSecPerView(v) {
  _contSecPerView = CONT_SEC_CHOICES.includes(v) ? v : null;
  if (_contActive()) _contApplyView();
}

/** The continuous view's own controls show only while it is the view. */
function _syncViewControls() {
  const els = _fix?.els;
  if (!els) return;
  const cont = _contActive();
  if (els.viewSel) els.viewSel.value = _viewMode;
  if (els.contRow) els.contRow.hidden = !cont;
  // The zoom's fit is to the pane's height here, and there is no width to fill.
  // One system has no width to fill, its fit (to the pane's height) IS its
  // 100 %, and below that it only leaves the pane part empty.
  for (const o of els.zoomSel?.options || []) {
    if (o.value === "fit" || o.value === "width" || Number(o.value) < 100) {
      o.hidden = cont;
      o.disabled = cont;
    }
  }
  _syncZoomSelect();
  // Auto-page has no page to turn: it is whether the view follows playback.
  const auto = document.getElementById("fix-auto-page");
  if (auto) {
    const title = cont
      ? "Follow playback with the view — off: the view stays where it is, and " +
        "playback stops at its right edge"
      : "Turn the page when playback reaches its end — off: play only the current " +
        "page, stopping at its boundary";
    auto.title = title;
    const label = auto.parentElement?.querySelector("label");
    if (label) label.title = title;
  }
  // The run-on is context past a page end; a view has none to run past.
  const runOn = document.getElementById("fix-run-on");
  if (runOn) runOn.disabled = cont;
}

// ---------------------------------------------------------------------------
// Ticks + connectors + selection
// ---------------------------------------------------------------------------

function _scheduleRedraw() {
  const f = _fix;
  if (!f || f.raf) return;
  f.raf = requestAnimationFrame(() => {
    if (!_fix) return;
    _fix.raf = 0;
    // Checked here, not where the flag is set: the tick times (and in audio
    // mode the projection) are current by the frame, and never mid-drag.
    if (_fix.growPending && !_fix.drag) {
      _fix.growPending = false;
      _growStripWindow();
    }
    _redrawOverlays();
    _savePrefsIfChanged();
  });
}

/**
 * The lane stack's bottom edge inside the strip. The strip is taller than its
 * lanes by the CSS gutter the playhead's lower arrowhead lives in; ticks,
 * anchor glyphs and drag ghosts all stop here so that gutter stays the
 * playhead's alone. (Ticks deliberately cross every lane: a tick against the
 * spectrogram's attack edge is the comparison the lanes exist for.) Derived
 * from the two elements rather than a duplicated constant: the CSS is the
 * single source of the gutter's size.
 */
function _lanesBottomY() {
  const f = _fix;
  const h = f.els.strip.clientHeight;
  const lanesH = f.els.lanes?.clientHeight || 0;
  const bottom = (f.els.lanes?.offsetTop || 0) + lanesH;
  return lanesH > 0 && bottom <= h ? bottom : h;
}

/** The rulers' band height: the lane stack starts below the top one (CSS,
 *  `--fix-ruler-h`, is its only definition; read back off the element). */
function _stripRulerH() {
  return _fix?.els.lanes?.offsetTop || 0;
}

/** The strip's ruler bands' background opacity: the ticks beneath stay just visible. */
const RULER_BG_ALPHA = 0.8;

/** The loop on the strip's rulers (their own canvas, above the ticks): its
 *  stretch shaded, its end rules, and a grab tab inside each end (growing,
 *  the start's only). The tint over the lanes is the tick canvas's. */
function _paintLoopOnRulers(ctx, w, h, R, style) {
  const L = getLoop();
  if (!L) return;
  const xa = _timeToStripX(_refToTarget(L.t0));
  const xb = _timeToStripX(_refToTarget(L.t1));
  if (xa === null || xb === null || xb < -2 || xa > w + 2) return;
  const col = style.getPropertyValue("--color-focus-ring").trim() || "#2563eb";
  const a = Math.max(-2, xa);
  const b = Math.min(w + 2, xb);
  const tab = Math.min(LOOP_TAB_PX, xb - xa);
  ctx.save();
  const growing = isLoopGrowing();
  ctx.fillStyle = col;
  ctx.globalAlpha = 0.35;
  ctx.fillRect(a, 0, b - a, R);
  ctx.fillRect(a, h - R, b - a, R);
  ctx.globalAlpha = 0.8;
  for (const x of growing ? [xa] : [xa, xb]) {
    ctx.fillRect(Math.round(x) - 0.5, 0, 1.5, R);
    ctx.fillRect(Math.round(x) - 0.5, h - R, 1.5, R);
  }
  ctx.globalAlpha = 0.95;
  for (const y of [0, h - R]) {
    ctx.fillRect(xa, y, tab, R);
    if (!growing) ctx.fillRect(xb - tab, y, tab, R);
  }
  ctx.restore();
}

/** Score-less: where the reference pane's lanes end (below its ruler). */
function _refLanesBottom() {
  const L = _fix.els.refLanes;
  return L.offsetTop + L.offsetHeight;
}

/** Paint the time axes: the strip's two rulers (in the strip recording's
 *  seconds) and, score-less, the reference pane's own (in the reference's). */
function _paintRulers() {
  const f = _fix;
  const style = getComputedStyle(document.documentElement);
  const colors = {
    bg: style.getPropertyValue("--color-surface-alt").trim() || undefined,
    tick: style.getPropertyValue("--color-text-secondary").trim() || undefined,
    text: style.getPropertyValue("--color-text").trim() || undefined,
  };
  const c = f.els.rulers;
  const w = f.els.strip.clientWidth;
  const h = f.els.strip.clientHeight;
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  f.rulers = null; // test surface
  const R = _stripRulerH();
  const t0 = _stripXToTime(0);
  const t1 = _stripXToTime(w);
  if (R > 0 && f.stripPps > 0 && t0 !== null) {
    // Above the tick canvas, translucent: the alignment ticks show faintly
    // through the bands without crossing the labels or the loop's tabs.
    const common = { w, h: R, timeToX: (t) => _timeToStripX(t), t0, t1, pxPerSec: f.stripPps, colors, bgAlpha: RULER_BG_ALPHA };
    // The loop's marks go between the bands' background and their labels.
    drawRuler(ctx, { ...common, y0: 0, edge: "top", parts: "bg" });
    drawRuler(ctx, { ...common, y0: h - R, edge: "bottom", parts: "bg" });
    _paintLoopOnRulers(ctx, w, h, R, style);
    const top = drawRuler(ctx, { ...common, y0: 0, edge: "top", parts: "marks" });
    drawRuler(ctx, { ...common, y0: h - R, edge: "bottom", parts: "marks" });
    f.rulers = { h: R, major: top.major, minor: top.minor, labels: top.labels };
  }
  const rc = f.els.refRuler;
  if (!rc) return;
  const rw = f.els.ref.clientWidth;
  const rh = f.els.ref.clientHeight;
  if (rc.width !== rw) rc.width = rw;
  if (rc.height !== rh) rc.height = rh;
  const rctx = rc.getContext("2d");
  rctx.clearRect(0, 0, rw, rh);
  f.refRuler = null;
  const view = _refView();
  const RR = f.els.refLanes.offsetTop;
  if (!view || !rw || !(RR > 0) || f.els.root.classList.contains("fix-ref-off")) return;
  const win = f.refWindow;
  const pps = rw / Math.max(win.t1 - win.t0, 0.5);
  const r = drawRuler(rctx, {
    w: rw,
    y0: 0,
    h: RR,
    edge: "top",
    timeToX: (t) => view.timeToX(t),
    t0: win.t0,
    t1: win.t0 + rw / pps,
    pxPerSec: pps,
    colors,
  });
  f.refRuler = { h: RR, major: r.major, minor: r.minor, labels: r.labels };
}

// ---------------------------------------------------------------------------
// The v2 lanes: spectrogram + onset curve beneath the waveform, one time→x map
// ---------------------------------------------------------------------------

/**
 * The strip's class list. The lane switches ride on it so CSS sizes the strip
 * — and so the score pane — BEFORE anything is measured; _buildDom and the
 * prewarm probe _measurePaneDims must both use this, or the fit diverges and
 * every entry silently loses its prewarm.
 */
function _stripClassName() {
  return (
    "fix-strip" +
    (_laneSpec ? " fix-lanes-spec" : "") +
    (_laneOnset ? " fix-lanes-onset" : "")
  );
}

/**
 * A lane switch: resize the stack, rebuild the waveform at its new height (a
 * WaveSurfer sizes itself at creation), repaint. The score pane's height moved
 * too, and its ResizeObserver re-fits the page.
 */
function _setLane(which, on) {
  if (which === "spec") _laneSpec = on;
  else if (which === "wave") _laneWave = on;
  else _laneOnset = on;
  const f = _fix;
  if (!f) return;
  f.els.stripWs.classList.toggle("fix-lane-collapsed", !_laneWave);
  _applyStripSizing(f.els.strip);
  f.els.laneSpec.hidden = !_laneSpec;
  f.els.laneOnset.hidden = !_laneOnset;
  _syncSpecCfgShown(f);
  _buildStrip(f.stripSource);
  _scheduleRedraw();
}

/** The spectrogram settings show while any spectrogram lane does. */
function _syncSpecCfgShown(f) {
  f.els.specCfg.hidden = !(_laneSpec || (f.scoreless && _refLaneOn.spec));
}

/** The reference pane's lane switches onto its elements; with all three off
 *  the pane (and the gap handle) goes and the strip takes the height. */
function _applyRefLaneSwitches(root, els) {
  for (const [el, k] of _stackLanes(els, "ref")) el.hidden = !_refLaneOn[k];
  root.classList.toggle("fix-ref-off", !Object.values(_refLaneOn).some(Boolean));
}

/** A reference-pane lane switch (score-less sessions). */
function _setRefLane(which, on) {
  _refLaneOn = { ..._refLaneOn, [which]: on };
  const f = _fix;
  if (!f?.els.ref) return;
  const paneWas = !f.els.root.classList.contains("fix-ref-off");
  _applyRefLaneSwitches(f.els.root, f.els);
  _syncSpecCfgShown(f);
  if (paneWas !== !f.els.root.classList.contains("fix-ref-off")) {
    // The strip's height changed with the pane: its WaveSurfer sizes itself
    // at creation (the observer stands down on a zero-sized pane).
    _buildStrip(f.stripSource);
    _refitStrip();
  }
  _scheduleRedraw();
}

/** A spectrogram configuration change: sticky, and the mel is re-requested
 *  from the engine (the onset lane and its peaks are kept). */
function _setSpecCfg(patch) {
  _specCfg = { ..._specCfg, ...patch };
  const f = _fix;
  if (!f) return;
  const displayOnly = Object.keys(patch).every((k) => k === "labels");
  if (displayOnly) {
    for (const L of [f.lanes, f.refLanes]) if (L) L.lastKey = null; // repaint, no recompute
    _scheduleRedraw();
  } else if (f.engineReady) {
    _requestLanes(f, "mel");
  }
}

/**
 * An onset-detector change from the menu: sticky; the onset lanes (and with
 * them the snap targets) are recomputed, the spectrogram kept. Score-less the
 * ticks follow: the free ones are detected again, the anchored and added ones
 * stay (_buildRefTickTable).
 */
function _setOnsetCfg(patch) {
  _onsetSettings = { ..._onsetSettings, ...patch };
  const f = _fix;
  if (!f?.engineReady) return; // the entry's own requests carry the new settings
  _requestLanes(f, "onset");
  if (!f.scoreless || !f.refOnsets) return;
  const cfg = _refTickCfg();
  const key = `${cfg.hop}/${cfg.smooth}`;
  _syncCorrectionsHeader(); // a save records the new detector
  if (_refOnsetCache?.file === f.refFile && _refOnsetCache.cfg === key) {
    f.refDetected = { peaks: _refOnsetCache.peaks, pat: _refOnsetCache.pat };
    _rederiveRefTicks(f);
  } else {
    f.refRederive = key;
    _ensureWorker().postMessage({ type: "fix_ref_onsets", ...cfg });
  }
}

/** Score-less, after a new detection: the tick table again, the selection
 *  kept on (or nearest to) the onset it was on. */
function _rederiveRefTicks(f) {
  const sel = f.groups[f.selGroupIx];
  const refT = sel ? _groupRefT(sel) : 0;
  _rebuildScorelessTicks(f, refT);
  f.rederived = (f.rederived || 0) + 1; // test surface
}

/** The spectrogram's hop from its FFT size and overlap. */
function _melHop() {
  return Math.max(64, Math.round(_specCfg.nFft * (1 - _specCfg.overlap)));
}

/** Ask the worker for the lanes: everything, or the mel alone after a
 *  configuration change. The onset lane's hop is fixed (its peaks are the
 *  snap targets, at a resolution the spectrogram's choices must not move). */
function _requestLanes(f, what) {
  f.lanesPending = true;
  _scheduleRedraw(); // the spectrogram shows its busy state
  const post = (which) =>
    _ensureWorker().postMessage({
      type: "fix_lanes",
      what,
      which,
      hop: _onsetCfg().hop,
      smooth: _onsetCfg().smooth,
      nMels: _specCfg.nMels,
      nFft: _specCfg.nFft,
      window: _specCfg.window,
      scale: _specCfg.scale,
      melHop: _melHop(),
    });
  post(f.mode === "audio" ? "target" : "ref"); // the audio on the strip
  // Score-less: the reference pane's lanes too, whichever are showing, so a
  // lane switched on later has its data at once.
  if (f.scoreless) {
    f.refLanesPending = true;
    post("ref");
  }
}

/** Whether a fix_lanes reply (or its error) is the score-less reference
 *  pane's rather than the strip's. */
function _isRefLanesReply(f, d) {
  return f.mode === "audio" && d.which === "ref";
}

// --- Score zoom-and-scroll (fit | fill width | fill height | percent) ---

/** Size the rendered page for the zoom mode; fit lets the CSS letterbox it. */
function _applyScoreZoom() {
  const f = _fix;
  if (!f) return;
  f.scoreGlide = null; // a glide in flight was for the page as it stood
  if (f.cont && _contActive()) return _contApplyZoom();
  // (What the continuous view set on the page's box.)
  f.els.scoreSvg.style.padding = "";
  f.els.scoreSvg.style.marginTop = "";
  f.els.scoreSvg.style.boxSizing = "";
  if (_scoreZoom.mode === "height") _scoreZoom = { mode: "fit", pct: 100 }; // dropped (round 3)
  const svg = f.els.scoreSvg.querySelector("svg");
  const sc = f.els.scoreScroll;
  const zoomed = _scoreZoom.mode !== "fit";
  f.els.scoreEl.classList.toggle("fix-score-zoomed", zoomed);
  _syncZoomSelect();
  if (!svg) return;
  if (!zoomed) {
    svg.style.width = "";
    svg.style.height = "";
    f.els.scoreSvg.style.width = "";
    f.els.scoreSvg.style.height = "";
    sc.scrollLeft = 0;
    sc.scrollTop = 0;
    return;
  }
  const vb = svg.viewBox?.baseVal;
  const W = sc.clientWidth;
  const H = sc.clientHeight;
  if (!(vb && vb.width > 0 && vb.height > 0 && W && H)) return;
  const sFit = Math.min(W / vb.width, H / vb.height);
  const s = _scoreZoom.mode === "width" ? W / vb.width : (sFit * _scoreZoom.pct) / 100;
  const w = Math.round(vb.width * s);
  const h = Math.round(vb.height * s);
  svg.style.width = `${w}px`;
  svg.style.height = `${h}px`;
  f.els.scoreSvg.style.width = `${w}px`;
  f.els.scoreSvg.style.height = `${h}px`;
}

/** The current zoom as a percentage of the fit (fill modes included). */
function _effectiveZoomPct() {
  if (_contActive()) return _scoreZoom.mode === "pct" ? Math.max(100, _scoreZoom.pct) : 100;
  if (_scoreZoom.mode === "pct") return _scoreZoom.pct;
  if (_scoreZoom.mode === "fit") return 100;
  const f = _fix;
  const svg = f?.els.scoreSvg.querySelector("svg");
  const sc = f?.els.scoreScroll;
  const vb = svg?.viewBox?.baseVal;
  if (!(vb && vb.width > 0 && vb.height > 0 && sc?.clientWidth && sc?.clientHeight)) return 100;
  const sFit = Math.min(sc.clientWidth / vb.width, sc.clientHeight / vb.height);
  return Math.round((sc.clientWidth / vb.width / sFit) * 100); // "width"
}

function _setScoreZoom(mode, pct) {
  // Continuous, 100 % is the fit: stored as the fit, so the page view keeps its own.
  if (_contActive() && mode === "pct" && pct <= 100) mode = "fit";
  _scoreZoom = { mode, pct: mode === "pct" ? pct : mode === "fit" ? 100 : _scoreZoom.pct };
  const f = _fix;
  if (!f || f.scoreless) return;
  _applyScoreZoom();
  _followNotes({ always: true });
  _updateScoreX();
  _scheduleRedraw();
}

/** + / −: step the percentage from wherever the current mode effectively is. */
function _stepZoom(delta) {
  const cur = _effectiveZoomPct();
  const next = Math.min(
    SCORE_ZOOM_MAX,
    Math.max(
      _contActive() ? 100 : SCORE_ZOOM_MIN,
      Math.round(cur / SCORE_ZOOM_STEP) * SCORE_ZOOM_STEP + delta,
    ),
  );
  _setScoreZoom("pct", next);
}

/** The select shows the mode; a stepped percentage gets an option of its own. */
function _syncZoomSelect() {
  const sel = _fix?.els.zoomSel;
  if (!sel) return;
  const v = _contActive()
    ? String(_effectiveZoomPct())
    : _scoreZoom.mode === "pct"
      ? String(_scoreZoom.pct)
      : _scoreZoom.mode;
  if (![...sel.options].some((o) => o.value === v)) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = `${v} %`;
    const after = [...sel.options].find((x) => Number(x.value) > Number(v));
    sel.insertBefore(o, after || null);
  }
  sel.value = v;
}

/** A zoomed page scrolled: the connectors' score-side x moved. */
function _onScoreScroll() {
  const f = _fix;
  if (!f) return;
  if (f.cont && _contActive()) {
    if (!f.cont.vAnim) f.cont.vTop = f.els.scoreScroll.scrollTop; // a scrollbar drag, a key
    _contSyncColumn(); // level with a score scrolled up or down
  }
  _updateScoreX();
  _scheduleRedraw();
}

/** The score-side x of every page group, from the notes' current screen rects
 *  (the connector overlay's anchors; a zoom or a scroll moves them). */
function _updateScoreX() {
  const f = _fix;
  if (!f) return;
  if (_contActive()) return; // the redraw places each drawn group from its layout x
  const rootRect = f.els.root.getBoundingClientRect();
  for (const g of _groupsOnPage(f.page)) {
    let xSum = 0;
    let n = 0;
    for (const id of g.ids) {
      const el = f.pageIndex.get(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      xSum += r.x + r.width / 2;
      n++;
    }
    g.xScore = n ? xSum / n - rootRect.x : null;
  }
}

/** Zoomed: scroll the selected notes into the scroller's view (with margin),
 *  in a short glide unless told to cut (a zoom change, a page turn). */
function _scrollScoreToSelection({ glide = true } = {}) {
  const f = _fix;
  if (!f || _scoreZoom.mode === "fit" || _contActive()) return;
  const sc = f.els.scoreScroll;
  const sels = f.els.scoreSvg.querySelectorAll(".fix-note-sel");
  if (!sels.length) return;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const el of sels) {
    const r = el.getBoundingClientRect();
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
    top = Math.min(top, r.top);
    bottom = Math.max(bottom, r.bottom);
  }
  if (!Number.isFinite(left)) return;
  const sr = sc.getBoundingClientRect();
  const m = SCORE_SCROLL_MARGIN_PX;
  // From where the scroller stands now — mid-glide included, since the rects
  // were read there too.
  let dx = 0;
  let dy = 0;
  if (left < sr.left + m) dx = -(sr.left + m - left);
  else if (right > sr.right - m) dx = right - (sr.right - m);
  // Taller than the pane: the highest note first, as in the continuous view.
  // (Going by either edge, a chord re-selected flipped between its ends.)
  if (top < sr.top + m || bottom - top > sr.height - 2 * m) dy = top - (sr.top + m);
  else if (bottom > sr.bottom - m) dy = bottom - (sr.bottom - m);
  if (!dx && !dy) return;
  _scoreGlideTo(sc.scrollLeft + dx, sc.scrollTop + dy, glide && Math.max(Math.abs(dx), Math.abs(dy)) >= 2);
}

/** Move the page view's scroller to a place, at once or in a short glide
 *  (the browser clamps either end). Each frame's scroll event redraws the
 *  connectors, so they travel with the notes. */
function _scoreGlideTo(left, top, glide) {
  const f = _fix;
  const sc = f.els.scoreScroll;
  if (!glide) {
    f.scoreGlide = null;
    sc.scrollLeft = left;
    sc.scrollTop = top;
    return;
  }
  const running = !!f.scoreGlide;
  f.scoreGlide = { x0: sc.scrollLeft, y0: sc.scrollTop, x1: left, y1: top, at: performance.now() };
  if (running) return;
  const step = () => {
    const a = f.scoreGlide;
    if (_fix !== f || !a) return;
    const u = Math.min(1, (performance.now() - a.at) / NOTE_FOLLOW_MS);
    const e = _easeInOut(u);
    sc.scrollLeft = a.x0 + (a.x1 - a.x0) * e;
    sc.scrollTop = a.y0 + (a.y1 - a.y0) * e;
    if (u >= 1) f.scoreGlide = null;
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Boot the worker's Python runtime ahead of a session (idempotent there) —
 *  at the load-idle prewarm, and at entry before the decode, so the seconds
 *  it takes overlap work instead of being waited for. */
function _warmRuntime() {
  try {
    _ensureWorker().postMessage({ type: "fix_boot" });
  } catch (e) {
    console.warn("fix mode: runtime warm-up failed (entry will boot it):", e);
  }
}

// --- Resizing: the lane stack against the score, and the lanes against each other ---

/** The strip's classes and (when the user resized it) its fixed height. Both
 *  _buildDom and the prewarm probe go through here — see _stripClassName. */
function _applyStripSizing(el) {
  const px = _stripH();
  el.className = _stripClassName() + (px ? " fix-strip-sized" : "");
  if (px) el.style.setProperty("--fix-strip-h", `${Math.round(px)}px`);
  else el.style.removeProperty("--fix-strip-h");
}

/** User lane weights as inline flex-grow (px-proportional); none = CSS. A
 *  stack is the strip's lanes or the score-less reference pane's. */
function _applyLaneWeights(els, stack = "strip") {
  const w = stack === "ref" ? _refLaneWeights : _laneWeights;
  for (const [el, k] of _stackLanes(els, stack)) el.style.flexGrow = w ? String(w[k]) : "";
}

function _stackLanes(els, stack = "strip") {
  return stack === "ref"
    ? [
        [els.refWave, "wave"],
        [els.refSpec, "spec"],
        [els.refOnset, "onset"],
      ]
    : [
        [els.stripWs, "wave"],
        [els.laneSpec, "spec"],
        [els.laneOnset, "onset"],
      ];
}

function _visibleLanes(f, stack = "strip") {
  return _stackLanes(f.els, stack).filter(
    ([el]) => !el.hidden && !el.classList.contains("fix-lane-collapsed"),
  );
}

/** The spectrogram's busy state: a pending RECOMPUTE (a configuration change)
 *  dims the lane and shows the badge over it; the first computation has the
 *  lane's own "computing…" placeholder instead. */
function _layoutLaneBadge(f) {
  const b = f.els.laneBadge;
  if (!b) return;
  const busy = !!(f.lanesPending && f.lanes && !f.els.laneSpec.hidden);
  f.els.laneSpec.classList.toggle("fix-lane-busy", busy);
  if (b.hidden !== !busy) b.hidden = !busy; // an unchanged write still costs a style pass
  if (busy) b.style.top = `${f.els.laneSpec.offsetTop + 3}px`;
}

/** Realigning (a drag's commit, or S over several marks): the tick canvas
 *  pulses, the strip's cursor says so, and the magnet button stands down. */
function _setRealignBusy(f, on) {
  f.realignBusy = on;
  if (!on) {
    f.growPending = true; // the re-aligned ticks may have left the strip
    _scheduleRedraw();
  }
  f.els.strip?.classList.toggle("fix-realigning", on);
  const btn = document.getElementById("fix-snap-sel");
  if (btn) btn.disabled = on;
  _syncRealignUi();
}

/** One handle per boundary between visible lanes, on that boundary. */
function _layoutLaneHandles(f, stack = "strip") {
  const vis = _visibleLanes(f, stack);
  (stack === "ref" ? f.els.refLaneHandles : f.els.laneHandles).forEach((h, k) => {
    const upper = vis[k];
    const lower = vis[k + 1];
    if (!upper || !lower) {
      h.hidden = true;
      return;
    }
    h.hidden = false;
    // The lanes' offsets are within their stack, which starts below the ruler.
    const stackTop = (stack === "ref" ? f.els.refLanes : f.els.lanes).offsetTop;
    h.style.top = `${stackTop + upper[0].offsetTop + upper[0].offsetHeight}px`;
    h.dataset.upper = upper[1];
    h.dataset.lower = lower[1];
  });
}

function _onGapPointerDown(e) {
  const f = _fix;
  if (!f || e.button !== 0 || f.resizing) return;
  e.preventDefault();
  const paneH = f.els.root.clientHeight;
  const minH = _visibleLanes(f).length * LANE_MIN_PX + 12 + 8;
  f.resizing = {
    kind: "strip",
    startY: e.clientY,
    startH: f.els.strip.clientHeight,
    minH,
    maxH: Math.max(minH, paneH - f.els.gap.clientHeight - SCORE_MIN_PX),
    ..._wsHostAtDragStart(f),
    moved: false,
    onMove: (ev) => _onResizeMove(ev),
    onUp: (ev) => _onResizeUp(ev),
  };
  window.addEventListener("pointermove", f.resizing.onMove);
  window.addEventListener("pointerup", f.resizing.onUp);
}

function _onLaneHandlePointerDown(e, h) {
  const f = _fix;
  if (!f || e.button !== 0 || h.hidden || f.resizing) return;
  e.preventDefault();
  const stack = h.dataset.stack || "strip";
  const heights = {};
  for (const [el, k] of _visibleLanes(f, stack)) heights[k] = el.clientHeight;
  if (!(h.dataset.upper in heights) || !(h.dataset.lower in heights)) return;
  f.resizing = {
    kind: "lanes",
    stack,
    startY: e.clientY,
    upper: h.dataset.upper,
    lower: h.dataset.lower,
    heights,
    // The reference pane is canvases only: no WaveSurfer to scale and rebuild.
    ...(stack === "ref" ? {} : _wsHostAtDragStart(f)),
    moved: false,
    onMove: (ev) => _onResizeMove(ev),
    onUp: (ev) => _onResizeUp(ev),
  };
  window.addEventListener("pointermove", f.resizing.onMove);
  window.addEventListener("pointerup", f.resizing.onUp);
}

function _onResizeMove(e) {
  const f = _fix;
  const r = f?.resizing;
  if (!r) return;
  const dy = e.clientY - r.startY;
  if (Math.abs(dy) >= 1) r.moved = true;
  if (r.kind === "strip") {
    _setStripH(Math.min(r.maxH, Math.max(r.minH, r.startH - dy)));
    _applyStripSizing(f.els.strip);
  } else {
    const total = r.heights[r.upper] + r.heights[r.lower];
    const up = Math.min(total - LANE_MIN_PX, Math.max(LANE_MIN_PX, r.heights[r.upper] + dy));
    // Pixels as weights: every visible lane keeps its height, the two
    // neighbours trade; a hidden lane keeps a default-proportioned weight.
    const ref = r.stack === "ref";
    const w = { ...((ref ? _refLaneWeights : _laneWeights) || {}) };
    for (const k of Object.keys(r.heights)) w[k] = r.heights[k];
    w[r.upper] = up;
    w[r.lower] = total - up;
    const def = { wave: 10, spec: 10, onset: 4 };
    for (const k of Object.keys(def)) if (w[k] == null) w[k] = (def[k] * total) / 24;
    if (ref) _refLaneWeights = w;
    else _laneWeights = w;
    _applyLaneWeights(f.els, r.stack);
  }
  // The lanes are canvases repainted per frame; the WaveSurfer is sized at
  // creation and rebuilt on release. Until then, scale its host to the
  // waveform lane's live height so the strip follows the drag as one piece
  // (user, 2026-09-03); the rebuild replaces the scaled host.
  if (r.wsHost && r.wsH0) {
    const h = f.els.stripWs.clientHeight;
    r.wsHost.style.transformOrigin = "top left";
    r.wsHost.style.transform =
      h > 0 && Math.abs(h - r.wsH0) >= 1 ? `scaleY(${(h / r.wsH0).toFixed(4)})` : "";
  }
  _scheduleRedraw();
  // The playhead repaints only while playing; a paused one must follow the
  // new size too, or its bitmap is stretched to it until the next play.
  _schedulePlayheadFrame();
}

/** The WaveSurfer's host element and the waveform lane's height at a drag's start. */
function _wsHostAtDragStart(f) {
  return {
    wsHost: f.stripWS ? f.els.stripWs.firstElementChild : null,
    wsH0: f.els.stripWs.clientHeight,
  };
}

function _onResizeUp() {
  const f = _fix;
  const r = f?.resizing;
  if (!r) return;
  _endResize(f);
  if (!r.moved) return;
  if (r.stack !== "ref") _buildStrip(f.stripSource); // a WaveSurfer sizes itself at creation
  // The score pane moved: the LIGHT re-fit (the observer stood down during
  // the drag, and the CSS fit has already sized the page — no relayout).
  if (r.kind === "strip") _refitScorePane();
  _scheduleRedraw();
}

function _endResize(f) {
  const r = f.resizing;
  if (!r) return;
  window.removeEventListener("pointermove", r.onMove);
  window.removeEventListener("pointerup", r.onUp);
  f.resizing = null;
}

function _resetStripHeight() {
  _setStripH(null);
  const f = _fix;
  if (!f) return;
  _applyStripSizing(f.els.strip);
  _buildStrip(f.stripSource);
  _refitScorePane();
}

function _resetLaneWeights(stack = "strip") {
  if (stack === "ref") _refLaneWeights = null;
  else _laneWeights = null;
  const f = _fix;
  if (!f) return;
  _applyLaneWeights(f.els, stack);
  if (stack !== "ref") _buildStrip(f.stripSource);
  _scheduleRedraw();
}

/** Keep the worker's lanes for the session, derive the display curve, paint.
 *  Score-less sessions keep the reference pane's apart, in f.refLanes. */
function _installLanes(f, d) {
  const slot = _isRefLanesReply(f, d) ? "refLanes" : "lanes";
  const melPart = {
    sr: d.sr,
    nMels: d.n_mels,
    nFft: d.n_fft,
    window: d.window,
    scale: d.scale || "mel",
    bandHz: d.band_hz || null,
    labelsDrawn: 0,
    melHop: d.mel_hop,
    melFrames: d.mel_frames,
    melT0: d.mel_t0,
    mel: d.mel,
    img: null,
    scratch: null,
    lastKey: null,
  };
  if (d.what === "mel" && f[slot]) {
    // A configuration change: the onset lane and its peaks are kept.
    f[slot] = { ...f[slot], ...melPart };
  } else if (d.what === "onset" && !f[slot]) {
    // An onset-only reply with no lanes to merge into (a full request that
    // failed or is still on its way carries the onset lane too): nothing to do.
  } else {
    const onset = d.onset || new Float32Array(0);
    f[slot] = {
      // An onset-detector change: the spectrogram is kept.
      ...(d.what === "onset" ? f[slot] : melPart),
      onsetHop: d.onset_hop,
      onsetSmooth: d.onset_smooth,
      onsetFrames: d.onset_frames ?? onset.length,
      onsetT0: d.onset_t0,
      onset,
      onsetNorm: _localNormalise(
        onset,
        Math.round((LANE_NORM_WIN_SEC * d.sr) / d.onset_hop),
      ),
      peaks: Float64Array.from(d.peaks || []),
      pat: Float64Array.from(d.pat || []),
    };
  }
  if (slot === "refLanes") {
    f.refLanesError = null;
    f.refLanesPending = false;
  } else {
    f.lanesError = null;
    f.lanesPending = false;
  }
  _scheduleRedraw();
}

/** onset / its running maximum over ±win frames (floored): the tutti no longer
 *  flattens a quiet passage's onsets to nothing. ~n·win ops, once per session. */
function _localNormalise(onset, win) {
  const n = onset.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = 0;
    const lo = Math.max(0, i - win);
    const hi = Math.min(n - 1, i + win);
    for (let j = lo; j <= hi; j++) if (onset[j] > m) m = onset[j];
    out[i] = Math.min(1, onset[i] / Math.max(m, LANE_NORM_FLOOR));
  }
  return out;
}

let _melLutCache = null;
/** A 256-entry RGBA ramp (inferno-like), fading to transparent below the knee
 *  so the theme's ground shows through the quiet parts, light or dark. */
function _melLut() {
  _melLutCache ||= _rampLut([
    [0.0, 0, 0, 4],
    [0.13, 31, 12, 72],
    [0.25, 85, 15, 109],
    [0.38, 136, 34, 106],
    [0.5, 186, 54, 85],
    [0.63, 227, 89, 51],
    [0.75, 249, 140, 10],
    [0.88, 249, 201, 50],
    [1.0, 252, 255, 164],
  ]);
  return _melLutCache;
}

let _refMelLutCache = null;
/** The score-less reference pane's ramp: viridis-like, the cool counterpart
 *  of the recording's, with the same fade to transparent. */
function _refMelLut() {
  _refMelLutCache ||= _rampLut([
    [0.0, 68, 1, 84],
    [0.125, 71, 44, 122],
    [0.25, 59, 82, 139],
    [0.375, 44, 113, 142],
    [0.5, 33, 145, 140],
    [0.625, 39, 173, 129],
    [0.75, 92, 200, 99],
    [0.875, 170, 220, 50],
    [1.0, 253, 231, 37],
  ]);
  return _refMelLutCache;
}

function _rampLut(stops) {
  const lut = new Uint8ClampedArray(256 * 4);
  for (let v = 0; v < 256; v++) {
    const x = v / 255;
    let k = 0;
    while (k < stops.length - 2 && x > stops[k + 1][0]) k++;
    const [x0, r0, g0, b0] = stops[k];
    const [x1, r1, g1, b1] = stops[k + 1];
    const u = (x - x0) / (x1 - x0);
    lut[v * 4] = r0 + (r1 - r0) * u;
    lut[v * 4 + 1] = g0 + (g1 - g0) * u;
    lut[v * 4 + 2] = b0 + (b1 - b0) * u;
    lut[v * 4 + 3] = Math.min(1, x / LANE_ALPHA_KNEE) * 255;
  }
  return lut;
}

/** Paint both lanes for the current window (called from _redrawOverlays, so
 *  every scroll, zoom, resize, or selection redraw lands here too). */
function _paintLanes() {
  const f = _fix;
  if (!f?.els.lanes) return;
  _layoutLaneHandles(f);
  _layoutLaneBadge(f);
  const L = f.lanes;
  for (const [el, kind] of [
    [f.els.laneSpec, "spec"],
    [f.els.laneOnset, "onset"],
  ]) {
    if (el.hidden) continue;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) continue;
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    const ctx = el.getContext("2d");
    const view = L ? _stripView() : null;
    if (!view) {
      ctx.clearRect(0, 0, w, h);
      _paintLanePlaceholder(ctx, w, h, kind, f.lanesError);
      continue;
    }
    if (kind === "spec") _paintSpectrogram(ctx, L, w, h, view);
    else _paintOnsetLane(ctx, L, w, h, view);
  }
}

/**
 * What a lane painter draws through: the time ↔ x mapping, the repaint key
 * that mapping implies, and what the lane overlays. The strip's view reads
 * its WaveSurfer's zoom and scroll; the score-less reference pane builds its
 * own over a fixed window, so one set of painters serves both.
 */
function _laneView(left, pps, extra) {
  return {
    xToTime: (x) => (x + left) / pps,
    timeToX: (t) => t * pps - left,
    key: `${left}|${pps}`,
    marks: [], // onset marks hanging from the onset lane's top
    snapT: null, // the onset a drag is snapped to, ringed
    specEl: null, // the spectrogram canvas (its Hz labels dodge avoidEl)
    avoidEl: null,
    fill: null, // the onset curve's fill; null = the theme's waveform colour
    lut: null, // the spectrogram's ramp; null = the recording's (_melLut)
    ...extra,
  };
}

/** The strip's view, or null before its WaveSurfer has a zoom. */
function _stripView() {
  const f = _fix;
  if (!f.stripWS || !f.stripPps) return null;
  const scrollEl = f.stripWS.getWrapper().parentElement;
  return _laneView(scrollEl.scrollLeft, f.stripPps, {
    marks: _snapTargetList() || [],
    snapT: f.drag?.snapT ?? null,
    specEl: f.els.laneSpec,
    avoidEl: f.els.strip.querySelector(".fix-onset-prev"),
  });
}

/** The score-less reference pane's view: the page's reference window across
 *  the pane's width, or null before the page has one. */
function _refView() {
  const f = _fix;
  const win = f.refWindow;
  const w = f.els.ref?.clientWidth;
  if (!win || !w) return null;
  const pps = w / Math.max(win.t1 - win.t0, 0.5);
  return _laneView(win.t0 * pps, pps, {
    specEl: f.els.refSpec,
    fill: _refWaveColor(),
    lut: _refMelLut(),
  });
}

function _refWaveColor() {
  return (
    getComputedStyle(document.documentElement).getPropertyValue("--color-ref-waveform").trim() ||
    "#2a9d9f"
  );
}

/** Paint the score-less reference pane's lanes through its view. The onset
 *  lane carries no marks: the pane's ticks stand at those very onsets. */
function _paintRefPane() {
  const f = _fix;
  if (!f?.els.ref) return;
  _layoutLaneHandles(f, "ref");
  // A spectrogram recompute dims the lane and badges it, as on the strip; the
  // first computation has the lane's own "computing…" placeholder instead.
  const busy = !!(f.refLanesPending && f.refLanes && !f.els.refSpec.hidden);
  f.els.refSpec.classList.toggle("fix-lane-busy", busy);
  f.els.refBadge.hidden = !busy;
  if (busy) f.els.refBadge.style.top = `${f.els.refLanes.offsetTop + f.els.refSpec.offsetTop + 3}px`;
  const view = _refView();
  const L = f.refLanes;
  for (const [el, kind] of _visibleLanes(f, "ref")) {
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) continue;
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    const ctx = el.getContext("2d");
    if (kind === "wave") {
      ctx.clearRect(0, 0, w, h);
      if (view && f.refPeaks) _paintPeaksLane(ctx, f.refPeaks, w, h, view, view.fill);
    } else if (!L || !view) {
      ctx.clearRect(0, 0, w, h);
      _paintLanePlaceholder(ctx, w, h, kind, f.refLanesError);
    } else if (kind === "spec") {
      _paintSpectrogram(ctx, L, w, h, view);
    } else {
      _paintOnsetLane(ctx, L, w, h, view);
    }
  }
  _paintRefTicks(f, view);
  _paintRefGuide();
}

/**
 * The reference pane's ticks: one per onset of the page at its reference time
 * (the snap toggle's estimator), in the strip's colours — anchored, active,
 * multi-selected — but without the anchor glyphs, which are laid and lifted on
 * the recording. Each page group's xScore (root coordinates) is set here: the
 * connector to its strip tick starts there, as a score note's does.
 */
function _paintRefTicks(f, view) {
  const c = f.els.refTicks;
  // The pane's size, not the canvas's own: a positioned canvas keeps its
  // intrinsic width whatever its insets say.
  const w = f.els.ref.clientWidth;
  const h = f.els.ref.clientHeight;
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  for (const g of f.groups) g.xScore = null;
  f.refTicksDrawn = 0; // test surface
  if (!view || !w || f.els.root.classList.contains("fix-ref-off")) return;
  const lb = _refLanesBottom(); // the ticks stop where the lanes do
  const lt = f.els.refLanes.offsetTop; // and start below the pane's ruler
  const rootX = c.getBoundingClientRect().x - f.els.root.getBoundingClientRect().x;
  const style = getComputedStyle(document.documentElement);
  const tickColor = style.getPropertyValue("--color-alignment").trim() || "rgb(140,90,90)";
  const anchorColor = style.getPropertyValue("--color-alignment-anchor").trim() || "#4e1ca8";
  const selColor = style.getPropertyValue("--color-alignment-selected").trim() || "#ffa500";
  const selGroup = f.groups[f.selGroupIx] || null;
  const dragGroup = f.drag?.moved ? f.groups[f.drag.groupIx] : null;
  for (const g of _groupsOnPage(f.page)) {
    const x = view.timeToX(_groupRefT(g));
    if (!Number.isFinite(x) || x < -1 || x > w + 1) continue;
    g.xScore = rootX + x;
    const active = g === selGroup || g === dragGroup;
    const multi = f.multiSel.size > 0 && f.multiSel.has(f.groups.indexOf(g));
    const anchored = !!_groupTargetAnchor(g);
    const col = anchored ? anchorColor : tickColor;
    if (active) {
      // Cased, as on the strip: orange alone vanishes over the warm ramp.
      ctx.beginPath();
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#000";
      ctx.globalAlpha = 0.7;
      ctx.moveTo(x, lt);
      ctx.lineTo(x, lb);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.lineWidth = active ? 2.5 : anchored || multi ? 2 : 1;
    ctx.strokeStyle = active ? selColor : col;
    ctx.globalAlpha = active || multi ? 0.95 : anchored ? 0.8 : 0.35;
    ctx.moveTo(x, lt);
    ctx.lineTo(x, lb);
    ctx.stroke();
    if (g === selGroup) {
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = selColor;
      ctx.fillRect(x - 5, lt, 10, 3);
    } else if (multi) {
      ctx.globalAlpha = 0.95;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = col;
      ctx.strokeRect(x - 4.5, lt + 0.75, 9, 2.5);
    }
    f.refTicksDrawn++;
  }
  // A marquee in progress: the span it will select, as on the strip.
  const m = f.refMarquee;
  if (m?.moved) {
    const a = Math.min(m.x0, m.x1);
    const b = Math.max(m.x0, m.x1);
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = tickColor;
    ctx.fillRect(a, lt, b - a, lb - lt);
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1;
    ctx.strokeStyle = tickColor;
    ctx.strokeRect(a + 0.5, lt + 0.5, Math.max(0, b - a - 1), lb - lt - 1);
  }
  ctx.globalAlpha = 1;
}

/**
 * A click on the reference pane. On a tick (within the strip's hit radius) it
 * selects that onset, as a click on a score note does. Elsewhere it seeks the
 * audition to where that reference moment falls in the recording — or, in
 * "Click to add" mode or with Shift, adds a tick there (_refAddPoint says
 * where; a click that would crowd an existing tick selects that one).
 */
function _onRefClick(e) {
  const f = _fix;
  if (!f) return;
  if (f.refClickSwallow) {
    f.refClickSwallow = false; // the click that ends a marquee drag
    return;
  }
  _commitPendingNudge();
  const view = _refView();
  if (!view) return;
  const x = e.clientX - f.els.refTicks.getBoundingClientRect().x;
  const hit = _refTickHit(view, x);
  if (hit !== -1) {
    _clickGroup(hit, e.shiftKey);
    return;
  }
  if (_refAddMode(e.shiftKey)) {
    _holdPlayback();
    const p = _refAddPoint(view, x, e.altKey);
    if (p.dupIx !== -1) {
      _select(p.dupIx, { seek: false });
      _announce("A tick is already there: selected it.");
    } else {
      _addRefTickAt(p.refT);
    }
    return;
  }
  f.lastRefSeek = { refT: view.xToTime(x), t: _refToTarget(view.xToTime(x)) }; // test surface
  _audSeek(f.lastRefSeek.t);
  _schedulePlayheadFrame();
}

/**
 * A press off a tick on the reference pane may start a marquee, as on the
 * strip: dragged past DRAG_THRESHOLD_PX it selects the page ticks whose
 * reference times it spans, and the click that follows is swallowed; a press
 * that does not move stays a click (seek or add, _onRefClick).
 */
function _onRefMouseDown(e) {
  const f = _fix;
  const view = f && _refView();
  if (!view || e.button !== 0) return;
  const x = e.clientX - f.els.refTicks.getBoundingClientRect().x;
  if (_refTickHit(view, x) !== -1) return; // a tick: the click selects it
  e.preventDefault();
  f.refMarquee = {
    x0: x,
    x1: x,
    startX: e.clientX,
    moved: false,
    onMove: (ev) => {
      const m = f.refMarquee;
      if (!m) return;
      m.x1 = ev.clientX - f.els.refTicks.getBoundingClientRect().x;
      if (Math.abs(ev.clientX - m.startX) >= DRAG_THRESHOLD_PX) m.moved = true;
      _scheduleRedraw();
    },
    onUp: () => _onRefMarqueeUp(f),
  };
  window.addEventListener("mousemove", f.refMarquee.onMove);
  window.addEventListener("mouseup", f.refMarquee.onUp);
}

function _onRefMarqueeUp(f) {
  const m = f.refMarquee;
  if (!m) return;
  window.removeEventListener("mousemove", m.onMove);
  window.removeEventListener("mouseup", m.onUp);
  f.refMarquee = null;
  if (!m.moved) {
    _scheduleRedraw();
    return; // a click: _onRefClick has it
  }
  // The click event that follows on the pane is this drag's end, not a click;
  // released elsewhere there is none, so the swallow lapses at once.
  f.refClickSwallow = true;
  setTimeout(() => (f.refClickSwallow = false), 0);
  const view = _refView();
  const a = Math.min(m.x0, m.x1);
  const b = Math.max(m.x0, m.x1);
  const picked = [];
  if (view) {
    for (const g of _groupsOnPage(f.page)) {
      const gx = view.timeToX(_groupRefT(g));
      if (gx >= a && gx <= b) picked.push(f.groups.indexOf(g));
    }
  }
  f.multiSel = new Set(picked);
  _holdPlayback();
  if (picked.length && !f.multiSel.has(f.selGroupIx)) _select(picked[0], { seek: false });
  _scheduleRedraw();
}

/** Whether a click off a tick adds one (Shift adds in either mode). */
function _refAddMode(shift) {
  return _refClickMode === "add" || !!shift;
}

/** The page tick within the hit radius of pane x, or -1. */
function _refTickHit(view, x) {
  const f = _fix;
  let best = -1;
  let bestDist = TICK_HIT_PX + 1;
  for (const g of _groupsOnPage(f.page)) {
    const d = Math.abs(view.timeToX(_groupRefT(g)) - x);
    if (d < bestDist) {
      bestDist = d;
      best = f.groups.indexOf(g);
    }
  }
  return best;
}

/**
 * Where a click at pane x would add a tick: with the Magnet on and no Alt, on
 * the strongest local peak of the reference's onset curve within
 * REF_ADD_SNAP_SEC — a peak too weak for the detector is exactly what this is
 * for — else where clicked. `dupIx` is the tick within REF_ADD_MIN_GAP_SEC of
 * that place, which the click selects instead, or -1.
 */
function _refAddPoint(view, x, alt) {
  const f = _fix;
  const clicked = view.xToTime(x);
  const peak = _snapOnsets && !alt ? _refCurvePeakNear(clicked) : null;
  const refT = peak ?? clicked;
  let dupIx = -1;
  let bestD = REF_ADD_MIN_GAP_SEC;
  const table = _refOnsetTable();
  for (let k = _lowerBound(table, refT - REF_ADD_MIN_GAP_SEC); k < table.length && table[k] <= refT + REF_ADD_MIN_GAP_SEC; k++) {
    const d = Math.abs(table[k] - refT);
    if (d <= bestD) {
      bestD = d;
      dupIx = f.groups.findIndex((g) => g.eventIxs[0] === k);
    }
  }
  return { refT, snapped: peak != null, dupIx };
}

/** The strongest local maximum of the reference's onset curve within
 *  REF_ADD_SNAP_SEC of t, refined by a parabola, or null. */
function _refCurvePeakNear(t) {
  const L = _fix?.refLanes;
  if (!L?.onsetFrames) return null;
  const fr = L.sr / L.onsetHop;
  const c = Math.round((t - L.onsetT0) * fr);
  const r = Math.max(1, Math.round(REF_ADD_SNAP_SEC * fr));
  const env = L.onset;
  let best = -1;
  for (let i = Math.max(1, c - r); i <= Math.min(L.onsetFrames - 2, c + r); i++) {
    if (env[i] >= env[i - 1] && env[i] > env[i + 1] && (best === -1 || env[i] > env[best])) best = i;
  }
  if (best === -1) return null;
  const a = env[best - 1];
  const b = env[best];
  const d = env[best + 1];
  const den = a - 2 * b + d;
  const off = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - d)) / den)) : 0;
  return (best + off) / fr + L.onsetT0;
}

/**
 * The add-mode guide (while the pointer is over the pane and a click would
 * add): listening mode's alignment line — dashed straight down from the
 * pointer, then a solid slant to where the tick would land, straight when it
 * lands where clicked. Over a tick, or where it would select a crowded one,
 * the slant goes to that tick.
 */
function _paintRefGuide() {
  const f = _fix;
  const c = f?.els.refGuide;
  if (!c) return;
  const w = f.els.ref.clientWidth;
  const h = f.els.ref.clientHeight;
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  const hv = f.refHover;
  const adding = !!hv && _refAddMode(hv.shift) && !f.refMarquee?.moved; // not mid-marquee
  f.els.ref.classList.toggle("fix-ref-adding", adding);
  f.refGuide = null; // test surface
  const view = adding ? _refView() : null;
  if (!view || _refTickHit(view, hv.x) !== -1) return;
  const p = _refAddPoint(view, hv.x, hv.alt);
  const xs = view.timeToX(p.dupIx !== -1 ? _groupRefT(f.groups[p.dupIx]) : p.refT);
  // The full height of the pane, whatever the pointer's y: only its x means
  // anything, and a line starting at the pointer suggested otherwise.
  const lb = _refLanesBottom();
  const y0 = f.els.refLanes.offsetTop; // below the pane's ruler
  const yK = y0 + ((lb - y0) * 5) / 6;
  const rgb = parseCssColor(
    getComputedStyle(document.documentElement).getPropertyValue("--color-alignment").trim(),
  ) || { r: 140, g: 90, b: 90 };
  const col = `${rgb.r},${rgb.g},${rgb.b}`;
  // Salient, not subtle (user, 2026-11-04): where the click lands must be
  // obvious. Each stroke is CASED — a dark line under the colour — so it
  // reads over the spectrogram's ramp and on light and dark grounds alike.
  const cased = (path, width, alpha, dash = []) => {
    ctx.setLineDash(dash);
    ctx.lineWidth = width + 2;
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    path();
    ctx.stroke();
    ctx.lineWidth = width;
    ctx.strokeStyle = `rgba(${col},${alpha})`;
    path();
    ctx.stroke();
    ctx.setLineDash([]);
  };
  // The pointer's line: dashed straight down, then the slant to the landing.
  cased(
    () => {
      ctx.beginPath();
      ctx.moveTo(hv.x, y0);
      ctx.lineTo(hv.x, yK);
    },
    1.5,
    0.8,
    [4, 3],
  );
  cased(
    () => {
      ctx.beginPath();
      ctx.moveTo(hv.x, yK);
      ctx.lineTo(xs, lb);
    },
    2,
    0.95,
  );
  f.refGuide = { x: hv.x, xs, refT: p.refT, snapped: p.snapped, selects: p.dupIx !== -1 };
}

/** Pointer and modifier tracking for the guide. */
function _onRefHover(e) {
  const f = _fix;
  if (!f) return;
  if (e.type === "mouseleave") {
    f.refHover = null;
  } else {
    const r = f.els.refTicks.getBoundingClientRect();
    f.refHover = { x: e.clientX - r.x, y: e.clientY - r.y, shift: e.shiftKey, alt: e.altKey };
  }
  _paintRefGuide();
}

function _onRefModifierKey(e) {
  const f = _fix;
  if (!f?.refHover || (e.key !== "Shift" && e.key !== "Alt")) return;
  f.refHover.shift = e.shiftKey;
  f.refHover.alt = e.altKey;
  _paintRefGuide();
}

/**
 * A peaks envelope mirrored about the lane's middle, one column per pixel, at
 * the strip WaveSurfer's unnormalised scale (amplitude 1 fills half the
 * height) so the two waveforms read alike. Zoomed in past a pixel per peak
 * the envelope runs through the peak centres, as WaveSurfer's line does,
 * rather than stepping. Stored peaks may be signed.
 */
function _paintPeaksLane(ctx, src, w, h, view, color) {
  const { peaks, duration } = src;
  const n = peaks.length;
  if (!n || !duration) return;
  const perSec = n / duration;
  const mid = h / 2;
  const xs = [];
  const amp = [];
  const pxPerPeak = (view.timeToX(1) - view.timeToX(0)) / perSec;
  if (pxPerPeak > 1) {
    const a = Math.max(0, Math.floor(view.xToTime(0) * perSec) - 1);
    const b = Math.min(n, Math.ceil(view.xToTime(w) * perSec) + 1);
    for (let i = a; i < b; i++) {
      xs.push(view.timeToX((i + 0.5) / perSec));
      amp.push(Math.min(1, Math.abs(peaks[i])) * mid);
    }
  } else {
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, Math.floor(view.xToTime(x) * perSec));
      const b = Math.min(n, Math.max(a + 1, Math.floor(view.xToTime(x + 1) * perSec)));
      let m = 0;
      for (let i = a; i < b; i++) {
        const v = Math.abs(peaks[i]);
        if (v > m) m = v;
      }
      xs.push(x);
      amp.push(Math.min(1, m) * mid);
    }
  }
  if (!xs.length) return;
  ctx.beginPath();
  ctx.moveTo(xs[0], mid - amp[0]);
  for (let k = 1; k < xs.length; k++) ctx.lineTo(xs[k], mid - amp[k]);
  for (let k = xs.length - 1; k >= 0; k--) ctx.lineTo(xs[k], mid + amp[k]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function _paintLanePlaceholder(ctx, w, h, kind, error) {
  const style = getComputedStyle(document.documentElement);
  ctx.fillStyle = style.getPropertyValue("--color-text-muted").trim() || "#64748b";
  ctx.globalAlpha = 0.8;
  ctx.font = "11px sans-serif";
  ctx.textBaseline = "middle";
  const what = kind === "spec" ? "spectrogram" : "onsets";
  ctx.fillText(`${what} — ${error ? "unavailable" : "computing…"}`, 8, h / 2);
  ctx.globalAlpha = 1;
}

/**
 * The mel lane: the visible frames are looked up through the colour ramp into
 * an ImageData the size of the window (a few hundred to a few thousand
 * columns × the mel bins), put onto a scratch canvas, and drawn scaled onto
 * the lane with a fractional source rectangle so frame edges land exactly on
 * the waveform's time→x. The whole recording is never rasterised at once: a
 * ten-minute piece is ~26k columns, past what a canvas may be wide. Cached on
 * the view's (scroll, zoom) key plus the size — a selection or drag redraw
 * costs nothing. The cache lives on L, so each pane's lanes keep their own.
 */
function _paintSpectrogram(ctx, L, w, h, view) {
  const key = `${view.key}|${w}|${h}|${_specCfg.labels ? 1 : 0}`;
  if (L.lastKey === key) return;
  L.lastKey = key;
  ctx.clearRect(0, 0, w, h);
  L.labelsDrawn = 0;
  const t0 = view.xToTime(0);
  const t1 = view.xToTime(w);
  const fr = L.sr / L.melHop;
  // Frame i is centred at i / fr + melT0 and owns the cell [i − ½, i + ½).
  const F0 = Math.max(0, Math.floor((t0 - L.melT0) * fr - 0.5));
  const F1 = Math.min(L.melFrames, Math.ceil((t1 - L.melT0) * fr + 0.5) + 1);
  if (F1 <= F0) return;
  const nF = F1 - F0;
  const nM = L.nMels;
  if (!L.img || L.img.width !== nF) L.img = new ImageData(nF, nM);
  const data = L.img.data;
  const lut = view.lut || _melLut();
  const mel = L.mel;
  const stride = L.melFrames;
  for (let m = 0; m < nM; m++) {
    let o = (nM - 1 - m) * nF * 4; // the lowest band at the bottom
    let s = m * stride + F0;
    for (let i = 0; i < nF; i++, o += 4, s++) {
      const v = mel[s] * 4;
      data[o] = lut[v];
      data[o + 1] = lut[v + 1];
      data[o + 2] = lut[v + 2];
      data[o + 3] = lut[v + 3];
    }
  }
  if (!L.scratch) L.scratch = document.createElement("canvas");
  const sc = L.scratch;
  if (sc.width !== nF) sc.width = nF;
  if (sc.height !== nM) sc.height = nM;
  sc.getContext("2d").putImageData(L.img, 0, 0);
  const sx0 = (t0 - L.melT0) * fr + 0.5 - F0;
  const sx1 = (t1 - L.melT0) * fr + 0.5 - F0;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sc, sx0, 0, sx1 - sx0, nM, 0, 0, w, h);
  if (_specCfg.labels && L.bandHz?.length) L.labelsDrawn = _drawHzLabels(ctx, L, w, h, view);
}

/** Frequency labels on the lane's left edge: round values that have a band
 *  near them, spaced to stay legible, kept clear of the ◀ onset-skip button. */
function _drawHzLabels(ctx, L, w, h, view) {
  const nB = L.bandHz.length;
  const yOf = (m) => h * (1 - (m + 0.5) / nB);
  // The ◀ onset-skip button sits over the strip's middle, i.e. over this lane
  // in the default stack: labels start just right of it then (a vertical
  // exclusion zone starved a 49 px lane of every label but one).
  let x0 = 2;
  const btn = view.avoidEl;
  if (btn && view.specEl) {
    const br = btn.getBoundingClientRect();
    const lr = view.specEl.getBoundingClientRect();
    if (br.bottom > lr.top && br.top < lr.bottom) x0 = Math.max(2, br.right - lr.left + 4);
  }
  const wanted = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
  ctx.save();
  ctx.font = "9px sans-serif";
  ctx.textBaseline = "middle";
  let lastY = -Infinity;
  let drawn = 0;
  for (const hz of wanted) {
    let best = -1;
    let bestErr = Infinity;
    for (let m = 0; m < nB; m++) {
      const err = Math.abs(Math.log(L.bandHz[m] / hz));
      if (err < bestErr) {
        bestErr = err;
        best = m;
      }
    }
    if (best < 0 || bestErr > Math.log(1.3)) continue; // no band near this value
    const y = yOf(best);
    if (y < 6 || y > h - 6 || Math.abs(y - lastY) < 11) continue; // y falls as Hz rises
    const text = hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`;
    const tw = ctx.measureText(text).width;
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = "#000";
    ctx.fillRect(x0, y - 6, tw + 6, 12);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = "#fff";
    ctx.fillText(text, x0 + 3, y);
    lastY = y;
    drawn++;
  }
  ctx.restore();
  return drawn;
}

/**
 * The onset lane: the locally normalised onset curve as a filled area, the
 * detected onsets as marks hanging from the lane's top (they are the snap
 * targets), and a ring on the one a drag is currently snapped to.
 */
function _paintOnsetLane(ctx, L, w, h, view) {
  const f = _fix;
  ctx.clearRect(0, 0, w, h);
  const t0 = view.xToTime(0);
  const t1 = view.xToTime(w);
  if (!L.onsetFrames) return;
  const fr = L.sr / L.onsetHop;
  const F0 = Math.max(0, Math.floor((t0 - L.onsetT0) * fr) - 1);
  const F1 = Math.min(L.onsetFrames, Math.ceil((t1 - L.onsetT0) * fr) + 2);
  if (F1 <= F0) return;
  const style = getComputedStyle(document.documentElement);
  const fill = view.fill || style.getPropertyValue("--color-waveform").trim() || "violet";
  const tickColor =
    style.getPropertyValue("--color-alignment").trim() || "rgb(140,90,90)";
  const top = LANE_PEAK_MARK_H + 1; // the curve keeps below the marks' row
  const toX = view.timeToX;
  ctx.beginPath();
  ctx.moveTo(toX(F0 / fr + L.onsetT0), h);
  for (let i = F0; i < F1; i++) {
    ctx.lineTo(toX(i / fr + L.onsetT0), h - L.onsetNorm[i] * (h - top));
  }
  ctx.lineTo(toX((F1 - 1) / fr + L.onsetT0), h);
  ctx.closePath();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = tickColor;
  const pk = view.marks;
  for (let k = _lowerBound(pk, t0 - 1); k < pk.length && pk[k] <= t1 + 1; k++) {
    const x = toX(pk[k]);
    ctx.fillRect(Math.round(x) - 1, 0, 2, LANE_PEAK_MARK_H);
  }
  const snapT = view.snapT;
  if (snapT != null) {
    const x = toX(snapT);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = f.playheadColor;
    ctx.beginPath();
    ctx.arc(x, LANE_PEAK_MARK_H, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** The active snap-target list — detected onsets, or perceived attacks — or null. */
function _snapTargetList() {
  const L = _fix?.lanes;
  if (!L) return null;
  const list = _snapTarget === "perceived" && L.pat?.length ? L.pat : L.peaks;
  return list?.length ? list : null;
}

/** The nearest UNCLAIMED active snap target within `radius` seconds of t, or
 *  null. A target within OCCUPIED_EPS_SEC of another group's anchor is that
 *  anchor's: it attracts no second mark (the drag magnet and S alike). */
function _nearestOnsetPeak(t, radius, groupIx = null) {
  return _nearestIn(_snapTargetList(), t, radius, _occupiedTimes(groupIx));
}

/** Anchor times other than the given group's own (or than the given groups'). */
function _occupiedTimes(groupIxOrSet) {
  const f = _fix;
  if (!f) return [];
  const ixs =
    groupIxOrSet instanceof Set
      ? [...groupIxOrSet]
      : groupIxOrSet != null
        ? [groupIxOrSet]
        : [];
  if (f.mode === "audio") {
    const ownRef = new Set();
    for (const ix of ixs) {
      const g = f.groups[ix];
      if (g) ownRef.add(Math.round(_groupKeyRefT(g) * 1e6));
    }
    return targetAnchors(_corrections, f.targetFile)
      .filter((a) => !ownRef.has(Math.round(a.refT * 1e6)))
      .map((a) => a.t);
  }
  const own = new Set();
  for (const ix of ixs) {
    const g = f.groups[ix];
    if (g) own.add(_anchorEventOf(g));
  }
  return _corrections.anchors.filter((a) => !own.has(a.i)).map((a) => a.t);
}

function _isOccupied(t, occupied) {
  for (const o of occupied) if (Math.abs(o - t) < OCCUPIED_EPS_SEC) return true;
  return false;
}

function _nearestIn(pk, t, radius, occupied = []) {
  if (!pk?.length) return null;
  const k = _lowerBound(pk, t);
  let best = null;
  let bestD = radius;
  for (let j = Math.max(0, k - 3); j <= Math.min(pk.length - 1, k + 2); j++) {
    const c = pk[j];
    const dd = Math.abs(c - t);
    if (dd <= bestD && !_isOccupied(c, occupied)) {
      bestD = dd;
      best = c;
    }
  }
  return best;
}

/** Every unclaimed target within `radius` of t, in time order. */
function _targetsWithin(pk, t, radius, occupied) {
  const out = [];
  if (!pk?.length) return out;
  let j = _lowerBound(pk, t - radius);
  for (; j < pk.length && pk[j] <= t + radius; j++) {
    if (!_isOccupied(pk[j], occupied)) out.push(pk[j]);
  }
  return out;
}

/**
 * The local tempo as seconds per quarter — the yardstick for how far apart two
 * moved marks should end up. The MEDIAN of the consecutive inter-onset rates
 * (Δt/Δq) in the current alignment around events iLo..iHi (±8): a fitted
 * slope over that window was 3× off on the fixture (the window straddles a
 * tempo change), and a median also shrugs off the piled-up pairs the
 * dispersal exists to separate (they have Δt ≈ 0 and are skipped).
 * Score-less, positions are reference seconds (_eventPos), so the same median
 * is the local slope — target seconds per reference second — near 1.
 */
function _localSecondsPerQuarter(iLo, iHi) {
  const f = _fix;
  const fallback = f?.scoreless ? 1 : 0.5;
  if (!f || !(f.scoreless || scoreAlignment?.ref_onset)) return fallback;
  const lo = Math.max(0, iLo - 8);
  const hi = Math.min(f.nEvents - 1, iHi + 8);
  const rates = [];
  let prevQ = null;
  let prevT = null;
  for (let i = lo; i <= hi; i++) {
    const q = _eventPos(i);
    const t = _eventStripTime(i); // the STRIP recording's tempo
    if (!Number.isFinite(q) || !Number.isFinite(t)) continue;
    if (prevQ !== null && q > prevQ + 1e-6 && t > prevT + 0.02) {
      rates.push((t - prevT) / (q - prevQ));
    }
    prevQ = q;
    prevT = t;
  }
  if (!rates.length) return fallback;
  rates.sort((a, b) => a - b);
  const mid = rates.length >> 1;
  const med = rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2;
  return med > 0.05 ? med : fallback;
}

/** An event's musical position for spacing heuristics: its score quarter, or —
 *  score-less — its reference time in seconds. */
function _eventPos(i) {
  return _fix.qOn ? _fix.qOn[i] : _eventRefT(i);
}

/**
 * Which mark takes which target, for S on several marks: a monotonic
 * assignment (marks in time order, each target used once, targets in order)
 * minimising moved distance plus a mild tempo-deviation penalty, under the
 * dispersal constraint — two moved marks may not land closer than
 * DISPERSE_ALPHA × their score-implied interval at the local tempo. A mark
 * may be left unassigned (null) at DISPERSE_NONE_COST; the realign of its
 * neighbour's segment then places it from the audio. Shortest path over
 * (mark, candidate) nodes; N marks × M candidates is tiny.
 */
function _assignSnapTargets(marks, cands, spq) {
  const N = marks.length;
  const best = cands.map((cs) => cs.map(() => Infinity));
  const prev = cands.map((cs) => cs.map(() => null));
  const expected = (k, i) => {
    const dq = marks[i].q - marks[k].q;
    return dq > 0 ? dq * spq : 0;
  };
  const feasible = (k, ck, i, ci) => {
    const dt = ci.t - ck.t;
    if (dt <= 0) return false;
    return dt >= Math.max(DISPERSE_MIN_GAP_SEC, DISPERSE_ALPHA * expected(k, i));
  };
  const penalty = (k, ck, i, ci) => {
    const exp = expected(k, i);
    return exp > 0 ? DISPERSE_KAPPA * Math.abs(Math.log((ci.t - ck.t) / exp)) : 0;
  };
  for (let i = 0; i < N; i++) {
    for (let c = 0; c < cands[i].length; c++) {
      const ci = cands[i][c];
      let b = i * DISPERSE_NONE_COST + ci.cost; // straight from the start
      let p = null;
      for (let k = 0; k < i; k++) {
        for (let ck = 0; ck < cands[k].length; ck++) {
          if (!Number.isFinite(best[k][ck])) continue;
          const pk = cands[k][ck];
          if (!feasible(k, pk, i, ci)) continue;
          const v =
            best[k][ck] + (i - k - 1) * DISPERSE_NONE_COST + ci.cost + penalty(k, pk, i, ci);
          if (v < b) {
            b = v;
            p = [k, ck];
          }
        }
      }
      best[i][c] = b;
      prev[i][c] = p;
    }
  }
  let bestEnd = N * DISPERSE_NONE_COST; // nobody moves
  let end = null;
  for (let i = 0; i < N; i++) {
    for (let c = 0; c < cands[i].length; c++) {
      const v = best[i][c] + (N - 1 - i) * DISPERSE_NONE_COST;
      if (v < bestEnd) {
        bestEnd = v;
        end = [i, c];
      }
    }
  }
  const chosen = new Array(N).fill(null);
  for (let node = end; node; node = prev[node[0]][node[1]]) {
    chosen[node[0]] = cands[node[0]][node[1]].t;
  }
  return chosen;
}

/** First index whose value is ≥ v in a sorted array (the array's length if none). */
function _lowerBound(arr, v) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function _redrawOverlays() {
  const f = _fix;
  if (!f) return;
  f.stripLeftMemo = f.stripWS ? f.stripWS.getWrapper().parentElement.scrollLeft : null;
  try {
    _redrawOverlaysNow();
  } finally {
    f.stripLeftMemo = null;
  }
}

function _redrawOverlaysNow() {
  const f = _fix;
  _syncClicks(); // the clicks follow the ticks
  _audSyncLoop(); // ...and the loop its ends, through a changed grid too
  const strip = f.els.strip;
  const canvas = f.els.ticks;
  const w = strip.clientWidth;
  const h = strip.clientHeight;
  const wb = _lanesBottomY();
  // (An attribute written with its own value still schedules a style pass:
  // the canvas is resized only when its size changed, and cleared otherwise.)
  const ctx = canvas.getContext("2d");
  if (canvas.width !== w || canvas.height !== h || typeof ctx.reset !== "function") {
    canvas.width = w;
    canvas.height = h;
  } else {
    ctx.reset(); // cleared, and every drawing state back to its default
  }

  _paintLanes();
  _paintRefPane();
  _paintRulers();

  const rootRect = f.els.root.getBoundingClientRect();
  const stripRect = strip.getBoundingClientRect();
  const stripTopY = stripRect.y - rootRect.y;
  const scoreRect = f.els.scoreEl.getBoundingClientRect();
  const scoreBottomY = scoreRect.bottom - rootRect.y;
  // Score-less, a connector starts where the reference pane's ticks end.
  const _cbs = f.scoreless
    ? (f.els.refLanes?.getBoundingClientRect().bottom ?? null)
    : _scoreContentBottomScreen();
  const contentBottomY = _cbs === null ? null : _cbs - rootRect.y;

  const style = getComputedStyle(document.documentElement);
  const tickColor =
    style.getPropertyValue("--color-alignment").trim() || "rgb(140,90,90)";
  // Anchored ticks wear their own colour, chosen per theme as the most distinct
  // from the ticks, both playheads, the waveform, the pending band, and the
  // spectrogram ramp, the three dichromacies included (violet on the light
  // themes, cyan on Dark and Nord).
  const anchorColor = style.getPropertyValue("--color-alignment-anchor").trim() || "#4e1ca8";
  // The ACTIVE tick (selected, or being dragged) wears the score's selection
  // orange, so one colour marks the selection in both panes (the user's
  // request, 2026-10-29). Orange alone vanishes over the spectrogram's warm
  // ramp, so it is drawn CASED — a dark outline under the orange core, the
  // map-design device for a line that must read on any ground.
  const selColor = style.getPropertyValue("--color-alignment-selected").trim() || "#ffa500";

  // Connectors rebuilt wholesale — a page has at most a few hundred onsets.
  // Every layout read happens BEFORE the connectors are rebuilt: a read after
  // a DOM write forces a layout, and the loop below writes one per tick.
  const conn = f.els.conn;
  const rootW = f.els.root.clientWidth;
  const rootH = f.els.root.clientHeight;
  const contNow = f.cont && _contActive() && f.cont.scale > 0 ? f.cont : null;
  const contLeftNow = contNow ? contNow.outer.getBoundingClientRect().left - rootRect.x : 0;
  const setIf = (el, name, v) => {
    if (el.getAttribute(name) !== String(v)) el.setAttribute(name, v);
  };
  setIf(conn, "viewBox", `0 0 ${rootW} ${rootH}`);
  setIf(conn, "width", rootW);
  setIf(conn, "height", rootH);
  // The connector lines are REUSED from one redraw to the next, and only the
  // surplus removed at the end: a node inserted or removed makes the browser
  // re-check the document's structural selectors, which with the continuous
  // score's 190,000 elements mounted cost 3.5 ms a frame (traced 2026-12-01).
  let connUsed = 0;
  const trimConn = () => {
    while (conn.childElementCount > connUsed) conn.removeChild(conn.lastChild);
  };

  // No strip scale yet (the pane was zero-sized when the window was last
  // computed): draw nothing rather than a fan collapsed onto x = 0. The next
  // page render or resize recomputes the window and redraws.
  if (!f.stripPps) {
    f.ticksOnPage = 0;
    trimConn();
    return;
  }
  const pageGroups = _viewGroups();
  // Continuous: a drawn group's score-side x comes from its layout x and
  // where the one system stands now (no rect is read per group or per frame).
  const cont = contNow;
  const contLeft = contLeftNow;
  const colPx = cont?.col?.shown ? cont.col.px : 0; // a note under the sticky column has no connector
  const selGroup = f.groups[f.selGroupIx] || null;
  const dragGroup =
    f.drag && f.drag.moved && f.drag.editable
      ? f.groups[f.drag.groupIx]
      : null;
  let ticksDrawn = 0;

  // The loop: a tint over the lanes between its ends and a rule at each (a
  // growing loop has no end rule yet: its end is the playhead). Its marks on
  // the rulers (shading, grab tabs) are the ruler canvas's, above the ticks
  // (_paintLoopOnRulers); its sign is a button at its foot (_placeLoopSign).
  // Painted first: ticks sit on top.
  f.loopBand = null;
  const loopNow = getLoop();
  if (loopNow) {
    const xa = _timeToStripX(_refToTarget(loopNow.t0));
    const xb = _timeToStripX(_refToTarget(loopNow.t1));
    const R = _stripRulerH();
    if (xa !== null && xb !== null && xb >= -2 && xa <= w + 2 && R > 0) {
      const loopColor = style.getPropertyValue("--color-focus-ring").trim() || "#2563eb";
      const a = Math.max(-2, xa);
      const b = Math.min(w + 2, xb);
      const growing = isLoopGrowing();
      ctx.fillStyle = loopColor;
      ctx.globalAlpha = 0.1;
      ctx.fillRect(a, R, b - a, h - 2 * R);
      ctx.globalAlpha = 0.8;
      for (const x of growing ? [xa] : [xa, xb]) ctx.fillRect(Math.round(x) - 0.5, R, 1.5, h - 2 * R);
      ctx.globalAlpha = 1;
      f.loopBand = { x0: xa, x1: xb, growing }; // test surface
    }
  }
  _placeLoopSign(w);

  // Unscored-audio gaps: a hatched band across the lanes between the two
  // endpoint ticks — a SPAN, so none of the point glyphs — labelled when there
  // is room. Painted first, so ticks and glyphs sit on top of it. They live
  // on the REFERENCE's timeline: an audio-to-audio session shows none.
  let gapBands = 0;
  for (const gp of f.mode === "audio" ? [] : _corrections.gaps) {
    const xa = _timeToStripX(gp.tEnd);
    const xb = _timeToStripX(gp.tResume);
    if (xa === null || xb === null) continue;
    const a = Math.max(0, Math.min(xa, xb));
    const b = Math.min(w, Math.max(xa, xb));
    if (b - a < 1) continue;
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = _hatchPattern(ctx, tickColor);
    ctx.fillRect(a, 0, b - a, wb);
    if (b - a > 72) {
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = tickColor;
      ctx.font = "10px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("unscored", (a + b) / 2, _stripRulerH() + 4); // below the top ruler
      ctx.textAlign = "start";
      ctx.textBaseline = "alphabetic";
    }
    gapBands++;
  }
  f.gapBands = gapBands;
  // The run-on: when the page will not turn (Auto-page off, or a held
  // playback), the stretch played past the page end is veiled, with a rule
  // at the page end — so the veil appearing also says the playback is held.
  f.runOnBand = null;
  const runOnSlice = _pagesHeld() && _runOnSec > 0 && f.page < f.pageCount ? _pageTimeSlice() : null;
  // ...unless a loop runs across the page end: nothing stops there then.
  const loopCrossesEnd =
    !!runOnSlice && !!f.aud?.loopSpan && _inLoop(runOnSlice.endT, f.aud.loopSpan);
  if (runOnSlice && !loopCrossesEnd) {
    const s = runOnSlice;
    const xa = s && Number.isFinite(s.endT) ? _timeToStripX(s.endT) : null;
    const xb = xa === null ? null : _timeToStripX(s.endT + _runOnSec);
    if (xa !== null && xb !== null) {
      const a = Math.max(0, xa);
      const b = Math.min(w, xb);
      if (b - a >= 1) {
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = "#808080";
        ctx.fillRect(a, 0, b - a, wb);
        ctx.globalAlpha = 0.7;
        ctx.fillRect(Math.round(a), 0, 1, wb);
        f.runOnBand = { x0: a, x1: b }; // test surface
      }
    }
    ctx.globalAlpha = 1;
  }
  // Spans waiting for Re-align (auto re-align off): a tinted band from each
  // pinned fix to where its refill will reach — the next anchor or the
  // horizon, as they stand now — so what the button will change is on screen.
  const pendingSpans = [];
  for (const p of f.pending) {
    const a =
      f.mode === "audio"
        ? findTargetAnchor(_corrections, f.targetFile, p.refT)
        : findAnchor(_corrections, p.i);
    if (!a) continue;
    const tB = f.mode === "audio" ? _aheadGridSpan(a.refT, a.t).tB : _aheadSpan(a.i, a.t).tB;
    pendingSpans.push({ t0: a.t, t1: tB });
    const xa = _timeToStripX(a.t);
    const xb = _timeToStripX(tB);
    if (xa === null || xb === null) continue;
    const lo = Math.max(0, xa);
    const hi = Math.min(w, xb);
    if (hi - lo < 1) continue;
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = "#d97706";
    ctx.fillRect(lo, 0, hi - lo, wb);
    ctx.globalAlpha = 0.9;
    ctx.fillRect(lo, 0, hi - lo, 2);
    if (hi - lo > 110) {
      ctx.font = "10px sans-serif";
      ctx.textBaseline = "top";
      ctx.fillText("waits for Re-align", lo + 6, 5);
      ctx.textBaseline = "alphabetic";
    }
  }
  f.pendingSpans = pendingSpans;
  // A backward drag's live preview: the ticks it pushes already sit where the
  // release will put them (_pushPlan).
  const dr = dragGroup ? f.drag : null;
  const pushed = new Map();
  if (dr && dr.curT < dr.startT) {
    for (const m of _pushPlan(dr.groupIx, dr.curT).moves) pushed.set(f.groups[m.ix], m.to);
  } else if (!dr && f.landing) {
    // A released drag still committing stays where it was dropped (_commitDrop).
    for (const [g, t] of f.landing.pushed) pushed.set(g, t);
    pushed.set(f.landing.group, f.landing.t);
  }
  f.dragPushed = dr ? [...pushed.values()] : null; // test surface
  // The earlier pages' ticks inside the window, as ghosts: dashed, faint, not
  // grabbable — where the page before ended. Only the pages before: a later
  // page's ticks that a misalignment crowds into this window would otherwise
  // bury the page's own (the user's ruling, 2026-10-29). They follow a drag's
  // push preview like the page's own.
  let ghosts = 0;
  ctx.setLineDash([2, 3]);
  ctx.lineWidth = 1;
  for (let p = f.page - 2; p < f.page; p++) {
    if (p < 1) continue;
    for (const g of _groupsOnPage(p)) {
      const t = pushed.get(g) ?? _groupStripTime(g);
      const x = Number.isFinite(t) ? _timeToStripX(t) : null;
      if (x === null || x < -1 || x > w + 1) continue;
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = _groupAnchored(g) ? anchorColor : tickColor;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, wb);
      ctx.stroke();
      ghosts++;
    }
  }
  ctx.setLineDash([]);
  f.ghostTicksDrawn = ghosts; // test surface
  ctx.globalAlpha = 1;

  const capY = _stripRulerH(); // the caps sit just below the top ruler, which covers the ticks
  // Over the spectrogram's dense colours a faint tick reads as lying behind
  // it: there each tick gets a light halo and a stronger core.
  const specEl = f.els.laneSpec;
  const specBand =
    specEl && !specEl.hidden && specEl.offsetHeight > 0
      ? { y0: f.els.lanes.offsetTop + specEl.offsetTop, y1: f.els.lanes.offsetTop + specEl.offsetTop + specEl.offsetHeight }
      : null;
  for (const g of pageGroups) {
    if (cont) g.xScore = g.xU == null ? null : contLeft + g.xU * cont.scale;
    const dragging = g === dragGroup;
    const t = dragging ? f.drag.curT : pushed.get(g) ?? _groupStripTime(g);
    if (!Number.isFinite(t)) continue;
    const x = _timeToStripX(t);
    if (x === null) continue;
    const selected = g === selGroup;
    const multi = f.multiSel.size > 0 && f.multiSel.has(f.groups.indexOf(g));
    const anchor =
      f.mode === "audio"
        ? _groupTargetAnchor(g)
        : findAnchor(_corrections, _anchorEventOf(g));
    // Tick: the vertical line on the strip — the loop's drag handle.
    if (x >= -1 && x <= w + 1) {
      const active = selected || dragging;
      // A distributed anchor keeps the free ticks' colour: placed and
      // protected, but not reviewed (its glyph below is an open diamond).
      const col = anchor && !anchor.distributed ? anchorColor : tickColor;
      if (active) {
        ctx.beginPath();
        ctx.lineWidth = 5;
        ctx.strokeStyle = "#000";
        ctx.globalAlpha = 0.7;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, wb);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.lineWidth = active ? 2.5 : anchor || multi ? 2 : 1;
      ctx.strokeStyle = active ? selColor : col;
      ctx.globalAlpha = active || multi ? 0.95 : anchor ? 0.8 : 0.35;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, wb);
      if (specBand && !active) {
        ctx.stroke();
        const lw = ctx.lineWidth;
        ctx.beginPath();
        ctx.lineWidth = lw + 2;
        ctx.strokeStyle = "#fff";
        ctx.globalAlpha = 0.45;
        ctx.moveTo(x, specBand.y0);
        ctx.lineTo(x, specBand.y1);
        ctx.stroke();
        ctx.beginPath();
        ctx.lineWidth = lw;
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.9;
        ctx.moveTo(x, specBand.y0);
        ctx.lineTo(x, specBand.y1);
      }
      ctx.stroke();
      if (selected) {
        // A CAP, not the arrowhead this used to be: the filled triangle now
        // belongs to the playhead alone, and the two sat at the same height
        // in the same few pixels.
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = selColor;
        ctx.fillRect(x - 5, capY, 10, 3);
      } else if (multi) {
        // The multi-selection's members wear the cap in outline.
        ctx.globalAlpha = 0.95;
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = col;
        ctx.strokeRect(x - 4.5, capY + 0.75, 9, 2.5);
      }
      if (anchor) {
        // Anchored onsets carry a base glyph: solid square for a drag anchor,
        // open square for an approve (zero-drag) anchor, and a bracket facing
        // the unscored audio for a gap endpoint.
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = col;
        ctx.beginPath();
        if (anchor.kind === "gap") {
          const dir = _corrections.gaps.some((gp) => gp.i === anchor.i) ? 1 : -1;
          ctx.lineWidth = 1.6;
          ctx.moveTo(x + dir * 4, wb - 9);
          ctx.lineTo(x - dir * 1, wb - 9);
          ctx.lineTo(x - dir * 1, wb - 2);
          ctx.lineTo(x + dir * 4, wb - 2);
          ctx.stroke();
        } else if (anchor.distributed) {
          // Distributed: an open diamond, in the free ticks' colour.
          ctx.lineWidth = 1.6;
          ctx.moveTo(x, wb - 10);
          ctx.lineTo(x + 4, wb - 5.5);
          ctx.lineTo(x, wb - 1);
          ctx.lineTo(x - 4, wb - 5.5);
          ctx.closePath();
          ctx.stroke();
        } else {
          ctx.rect(x - 3.5, wb - 9, 7, 7);
          if (anchor.kind === "approve") {
            ctx.lineWidth = 1.6;
            ctx.stroke();
          } else {
            ctx.fillStyle = col;
            ctx.fill();
          }
        }
      }
      ticksDrawn++;
    }
    if (dragging) {
      // Ghost of the pre-drag position plus a live delta readout.
      const gx = _timeToStripX(f.drag.startT);
      if (gx !== null && gx >= -1 && gx <= w + 1) {
        ctx.beginPath();
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = tickColor;
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, wb);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const delta = f.drag.curT - f.drag.startT;
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = tickColor;
      ctx.font = "11px sans-serif";
      ctx.textAlign = x > w - 60 ? "right" : "left";
      ctx.fillText(
        `${delta >= 0 ? "+" : ""}${delta.toFixed(3)} s` +
          (f.drag.snapT != null ? " · onset" : ""),
        x + (x > w - 60 ? -6 : 6),
        14,
      );
      ctx.textAlign = "left";
    }
    ctx.globalAlpha = 1;
    // Connector continuation: the in-score half lives INSIDE the page SVG
    // (the underlay, beneath the score elements); this polyline takes over at
    // the rendered content's bottom edge, drops to the pane bottom, and bends
    // across the gap onto the strip tick (faint, selected emphasised).
    if (g.xScore != null) {
      const xt = stripRect.x - rootRect.x + x;
      if (xt < -40 || xt > rootW + 40) continue;
      // A zoomed page: a note scrolled out of the pane has no connector, and
      // one scrolled partly out starts at the pane's edge, not above it.
      const xs = g.xScore + rootRect.x;
      if (xs < scoreRect.left + colPx - 2 || xs > scoreRect.right + 2) continue;
      const yFrom = Math.max(
        scoreRect.top - rootRect.y,
        Math.min(contentBottomY ?? scoreBottomY, scoreBottomY),
      );
      let line = conn.children[connUsed];
      if (!line) {
        line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
        conn.appendChild(line);
      }
      connUsed++;
      setIf(line, "points", `${g.xScore},${yFrom} ${g.xScore},${scoreBottomY} ${xt},${stripTopY}`);
      setIf(line, "class", selected ? "fix-conn fix-conn-sel" : "fix-conn");
    }
  }
  trimConn();
  // Audio mode: a target anchor whose reference time no longer sits on any
  // tick (a later score↔ref edit moved the onset it was laid on) still
  // constrains the grid; it draws as a base glyph on a short stem, off any
  // tick, where the grid now carries it.
  let freeAnchors = 0;
  if (f.mode === "audio") {
    const onTicks = new Set(
      pageGroups.map((g) => Math.round(_groupKeyRefT(g) * 1e6)),
    );
    for (const a of targetAnchors(_corrections, f.targetFile)) {
      if (onTicks.has(Math.round(a.refT * 1e6))) continue;
      const x = _timeToStripX(_refToTarget(a.refT));
      if (x === null || x < -4 || x > w + 4) continue;
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = anchorColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, wb - 16);
      ctx.lineTo(x, wb - 9);
      ctx.stroke();
      ctx.beginPath();
      ctx.rect(x - 3.5, wb - 9, 7, 7);
      if (a.kind === "approve") {
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        ctx.fillStyle = anchorColor;
        ctx.fill();
      }
      freeAnchors++;
    }
    ctx.globalAlpha = 1;
  }
  f.freeAnchorsDrawn = freeAnchors;
  // A marquee in progress: the span it will select, over the lanes.
  if (f.marquee) {
    const a = Math.min(f.marquee.x0, f.marquee.x1);
    const b = Math.max(f.marquee.x0, f.marquee.x1);
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = tickColor;
    ctx.fillRect(a, 0, b - a, wb);
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1;
    ctx.strokeStyle = tickColor;
    ctx.strokeRect(a + 0.5, 0.5, Math.max(0, b - a - 1), wb - 1);
  }
  ctx.globalAlpha = 1;
  f.ticksOnPage = ticksDrawn;
  _placeLoopBracket(pageGroups, rootRect, scoreRect, colPx);
}

/**
 * The loop's sign: centred under the part of the band in view, sitting on
 * the bottom ruler, as the listening view's sits at its waveform's foot.
 * Hidden with no band in view. Only changed styles are written.
 */
function _placeLoopSign(w) {
  const f = _fix;
  const el = f.els.loopSign;
  if (!el) return;
  const b = f.loopBand;
  const a = b ? Math.max(0, b.x0) : 0;
  const z = b ? Math.min(w, b.x1) : 0;
  if (!b || z - a < 1) {
    if (!el.hidden) el.hidden = true;
    f.loopSignAt = null; // test surface
    return;
  }
  if (el.hidden) el.hidden = false;
  const lanes = f.els.lanes;
  const bottom = (lanes?.offsetTop || 0) + (lanes?.offsetHeight || 0); // the bottom ruler's top
  const disc = el.offsetHeight || 20;
  const left = `${Math.round((a + z) / 2)}px`;
  const top = `${Math.round(bottom - disc - 2)}px`;
  if (el.style.left !== left) el.style.left = left;
  if (el.style.top !== top) el.style.top = top;
  el.classList.toggle("loop-growing", !!b.growing);
  f.loopSignAt = { x: (a + z) / 2, growing: !!b.growing }; // test surface
}

/**
 * The loop's bracket over the score: from its first onset's note to the next
 * onset's after its end, open (no end tick) where the loop runs on past the
 * page or the view. One reused element; only changed styles are written.
 */
function _placeLoopBracket(groups, rootRect, scoreRect, colPx) {
  const f = _fix;
  const el = f.els.loopBracket;
  if (!el) return;
  const s = _loopStrip(getLoop()); // growing too: it is drawn as it grows
  let place = null;
  if (s && f.groups.length) {
    const paneL = scoreRect.left - rootRect.x + colPx;
    const paneR = scoreRect.right - rootRect.x;
    const inView = new Set(groups);
    const xOf = (ix) => {
      const g = f.groups[ix];
      return g && inView.has(g) && g.xScore != null && g.xScore >= paneL - 1 && g.xScore <= paneR + 1
        ? g.xScore
        : null;
    };
    // The first onset in the loop, and the first after it.
    let i0 = _groupIxAtTime(s.t0 - 1e-3) + 1;
    let i1 = _groupIxAtTime(s.t1 - 1e-3) + 1;
    let x0 = xOf(i0);
    let x1 = xOf(i1);
    const openL = x0 === null;
    const openR = x1 === null;
    // An open end runs to the pane's edge, if any of the loop is in view.
    let anyIn = !openL || !openR;
    for (let i = i0; !anyIn && i < i1; i++) if (xOf(i) !== null) anyIn = true;
    if (anyIn && i1 > i0) {
      if (openL) x0 = paneL;
      if (openR) x1 = paneR;
      if (x1 - x0 >= 4) place = { x0, x1, openL, openR };
    }
  }
  f.loopBracketAt = place; // test surface
  if (!place) {
    if (!el.hidden) el.hidden = true;
    return;
  }
  if (el.hidden) el.hidden = false;
  const top = `${Math.round(scoreRect.top - rootRect.y + 2)}px`;
  const left = `${Math.round(place.x0)}px`;
  const width = `${Math.round(place.x1 - place.x0)}px`;
  if (el.style.top !== top) el.style.top = top;
  if (el.style.left !== left) el.style.left = left;
  if (el.style.width !== width) el.style.width = width;
  el.classList.toggle("fix-loop-open-l", place.openL);
  el.classList.toggle("fix-loop-open-r", place.openR);
}

/**
 * Select onset group `ix`, turning the page to it when needed. A user gesture
 * passes `seek: true` — seek-to-selected-note, the orientation ruling: the
 * audition playhead lands just before the onset so pressing (or continuing)
 * play audits exactly the selected moment. The playback follower selects with
 * `seek: false` (it IS the playhead) and the entry/resize paths do too.
 */
function _select(ix, { seek = false, reveal = true } = {}) {
  const f = _fix;
  if (!f.groups.length) return;
  ix = Math.min(Math.max(0, ix), f.groups.length - 1);
  f.selGroupIx = ix;
  const g = f.groups[ix];
  const turned = g.page !== f.page;
  if (turned) {
    _renderPage(g.page);
  }
  // Score highlight: clear the previous onset's notes, mark this one's.
  f.els.scoreSvg.querySelectorAll(".fix-note-sel").forEach((el) => {
    el.classList.remove("fix-note-sel");
    el.classList.remove("fix-note-sounding");
  });
  for (const id of g.ids) {
    const el = f.pageIndex.get(id);
    if (el) el.classList.add("fix-note-sel");
  }
  if (!f.scoreless) _applyUnderlaySelection();
  _syncSectionMenu();
  _followNotes({ glide: !turned });
  if (f.cont && _contActive()) {
    _syncPageInput(); // the bar of the selection
    if (reveal) _contReveal(g);
  }
  _scheduleRedraw();
  if (seek) {
    const t = _groupStripTime(g);
    if (Number.isFinite(t) && f.aud?.ready) {
      // Hold the follower until the playhead reaches the selected onset, or
      // the very next preroll frame would re-select the PREVIOUS group and
      // yank the user's choice away.
      f.followFloor = { ix, untilT: t };
      _audSeek(Math.max(0, t - SEEK_PREROLL_SEC));
    }
  }
}

function _skipOnset(delta) {
  const f = _fix;
  _commitPendingNudge();
  _select(f.selGroupIx + delta, { seek: true });
}

function _onScoreClick(e) {
  const f = _fix;
  _commitPendingNudge();
  // Walk up from the clicked SVG node to an element the page index knows,
  // then to the onset group that sounds it.
  let el = e.target;
  while (el && el !== f.els.scoreSvg) {
    if (el.id && f.pageIndex.has(el.id)) {
      const ix = f.groups.findIndex((g) => g.ids.includes(el.id));
      if (ix !== -1) {
        _clickGroup(ix, e.shiftKey);
        return;
      }
    }
    el = el.parentElement;
  }
  // No note: an onset's in-score line, within the strip's tick hit radius.
  const ix = _underlayHit(e.clientX, e.clientY);
  if (ix !== -1) _clickGroup(ix, e.shiftKey);
}

/** A click on an onset from the score pane, as on its tick in the strip:
 *  select and seek; with Shift, toggle it in the multi-selection. */
function _clickGroup(ix, shift) {
  const f = _fix;
  _holdPlayback();
  if (shift) {
    if (f.multiSel.has(ix)) f.multiSel.delete(ix);
    else f.multiSel.add(ix);
    _scheduleRedraw();
    return;
  }
  f.multiSel.clear(); // a plain click selects this onset alone (issue #39)
  _select(ix, { seek: true });
}

/** The onset group whose in-score line is nearest to a screen point, within
 *  TICK_HIT_PX across and the line's own height; -1 for none. */
function _underlayHit(clientX, clientY) {
  const f = _fix;
  let best = -1;
  let bestDist = TICK_HIT_PX + 1;
  for (const [g, line] of f.underlayByGroup || []) {
    const r = line.getBoundingClientRect();
    if (clientY < r.top - TICK_HIT_PX || clientY > r.bottom) continue;
    const d = Math.abs(r.left + r.width / 2 - clientX);
    if (d < bestDist) {
      bestDist = d;
      best = f.groups.indexOf(g);
    }
  }
  return best;
}

/** The onset group whose tick is nearest to canvas-x, within the hit radius. */
function _tickHit(x) {
  const f = _fix;
  let best = -1;
  let bestDist = TICK_HIT_PX + 1;
  const pageGroups = _viewGroups();
  for (const g of pageGroups) {
    const t = _groupStripTime(g);
    if (!Number.isFinite(t)) continue;
    const gx = _timeToStripX(t);
    const d = Math.abs(gx - x);
    if (d < bestDist) {
      bestDist = d;
      best = f.groups.indexOf(g);
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Tick dragging — the correction gesture (a drag lays a hard anchor)
// ---------------------------------------------------------------------------

/**
 * The dragged tick's allowed time range: strictly between the neighbouring
 * anchors (open interval, ANCHOR_EPS inside), non-strictly within the piece
 * corners — the same bounds correction-model's validateAnchorTime enforces,
 * applied as a clamp so the gesture can never build an invalid anchor.
 * Backward, the ticks behind are pushed along (_pushPlan), so the bound is
 * where they would all sit at their buffers against the nearest anchored one
 * (_pushFloor). With auto re-align off, never past the NEXT tick (the span
 * ahead only follows at Re-align, so a crossed tick would sit out of order
 * until then).
 */
function _dragBounds(groupIx) {
  const f = _fix;
  const hasNext = groupIx + 1 < f.groups.length;
  if (f.mode === "audio") {
    // Neighbouring TARGET anchors (strict by reference time, so the group's
    // own anchor is never its own neighbour); the corners are the grid's
    // first and last samples, frozen.
    const refT = _groupKeyRefT(f.groups[groupIx]);
    const { prev, next } = neighbourTargetAnchors(_corrections, f.targetFile, refT);
    const tg = _targetGrid();
    let lo = Math.max(prev ? prev.t : tg[0], _pushFloor(groupIx, tg[0]));
    let hi = next ? next.t : tg[tg.length - 1];
    if (!_autoRealign && hasNext) hi = Math.min(hi, _nextLocalGridSpan(groupIx, refT, null).tCeil);
    lo += ANCHOR_EPS_SEC;
    hi -= ANCHOR_EPS_SEC;
    // Behind an anchored tick the first raster sample past it is held (see
    // _leftGridSpan): the commit refuses a drop before it, so the drag does too.
    const kept = _leftGridSpan(groupIx, refT, NaN).kept;
    if (kept !== null) lo = Math.max(lo, kept + KEPT_SAMPLE_EPS_SEC);
    return { lo, hi: Math.max(lo, hi) };
  }
  const i = _anchorEventOf(f.groups[groupIx]);
  const { prev, next } = neighbourAnchors(_corrections, i);
  const own = findAnchor(_corrections, i);
  const dur = _refDuration();
  // The corners stay ANCHOR_EPS inside [0, duration] too: an anchor at
  // exactly 0 or exactly the duration makes its corner segment a zero-width
  // span, which the worker rejects as reversed.
  let lo = Math.max(prev && prev !== own ? prev.t : 0, _pushFloor(groupIx, 0));
  let hi = next && next !== own ? next.t : dur;
  if (!_autoRealign && hasNext) hi = Math.min(hi, _groupStripTime(f.groups[groupIx + 1]));
  lo += ANCHOR_EPS_SEC;
  hi -= ANCHOR_EPS_SEC;
  return { lo, hi: Math.max(lo, hi) };
}

function _onTickMouseDown(e) {
  const f = _fix;
  _commitPendingNudge();
  if (e.button !== 0 || f.drag) return;
  const rect = f.els.ticks.getBoundingClientRect();
  const x = e.clientX - rect.x;
  // The rulers belong to the loop: a drag there draws one, or takes an end.
  if (_inStripRuler(e.clientY - rect.y, rect.height)) {
    _onLoopRulerDown(e, x);
    return;
  }
  const hit = _tickHit(x);
  if (hit !== -1) _holdPlayback();
  if (hit === -1) {
    // Empty strip: a marquee selects the ticks it spans; a plain click clears
    // the selection and seeks there.
    e.preventDefault();
    f.marquee = {
      x0: x,
      x1: x,
      startX: e.clientX,
      onMove: (ev) => _onMarqueeMove(ev),
      onUp: (ev) => _onMarqueeUp(ev),
    };
    window.addEventListener("mousemove", f.marquee.onMove);
    window.addEventListener("mouseup", f.marquee.onUp);
    return;
  }
  e.preventDefault();
  if (e.shiftKey) {
    // Shift+click toggles the tick's membership in the multi-selection.
    if (f.multiSel.has(hit)) f.multiSel.delete(hit);
    else f.multiSel.add(hit);
    _scheduleRedraw();
    return;
  }
  // A plain press (click or drag) on one tick drops the multi-selection, so
  // Enter, S, and Backspace all act on that tick alone (issue #39).
  f.multiSel.clear();
  // Editing needs the engine (auto-realign on release); before it is ready a
  // mousedown is only ever a click-select. Deliberately NOT the chip state:
  // a failed realign leaves an error chip standing, but the engine session
  // is intact and the next drag must stay possible (latching editing off on
  // the first error is how the first real-corpus run got stuck).
  const editable = f.engineReady && !f.realignBusy;
  const t0 = _groupStripTime(f.groups[hit]);
  // A press on an anchored tick's base square: released without moving, it
  // unanchors (a drag from it is still a drag).
  const y = e.clientY - rect.y;
  const wb = _lanesBottomY();
  const onGlyph =
    _groupAnchored(f.groups[hit]) &&
    !_gapAtGroup(f.groups[hit]) &&
    Math.abs(_timeToStripX(t0) - x) <= ANCHOR_GLYPH_HIT_PX &&
    Math.abs(y - (wb - 5.5)) <= ANCHOR_GLYPH_HIT_PX; // the 7 px square's centre
  f.drag = {
    groupIx: hit,
    startX: e.clientX,
    startT: t0,
    curT: t0,
    onGlyph,
    moved: false,
    editable,
    bounds: editable ? _dragBounds(hit) : null,
    onMove: (ev) => _onTickMouseMove(ev),
    onUp: (ev) => _onTickMouseUp(ev),
  };
  window.addEventListener("mousemove", f.drag.onMove);
  window.addEventListener("mouseup", f.drag.onUp);
  // Select on the press, so the score shows the grabbed onset's notes while
  // it is dragged; the seek waits for a plain click's release. (No reveal,
  // here or at the release: a tick under the mouse is in view, and the
  // continuous score must not move under the hand.)
  _select(hit, { seek: false, reveal: false });
}

function _onTickMouseMove(e) {
  const f = _fix;
  const d = f?.drag;
  if (!d) return;
  if (!d.moved && Math.abs(e.clientX - d.startX) < DRAG_THRESHOLD_PX) return;
  d.moved = true;
  if (!d.editable) {
    if (!d.refused) {
      d.refused = true; // once per gesture, not once per mousemove
      _announce(_notEditableWhy());
    }
    return;
  }
  const rect = f.els.ticks.getBoundingClientRect();
  const raw = _stripXToTime(e.clientX - rect.x);
  if (raw === null) return;
  // Snap-to-onset: magnetic within SNAP_RADIUS_PX of a detected onset, unless
  // Alt is held (free placement) or the sticky switch is off. The ghost shows
  // where the tick WILL land, so the release holds no surprise.
  let t = raw;
  d.snapT = null;
  if (_snapOnsets && !e.altKey) {
    const p = _nearestOnsetPeak(raw, SNAP_RADIUS_PX / f.stripPps, d.groupIx);
    if (p !== null) {
      t = p;
      d.snapT = p;
    }
  }
  d.rawT = raw;
  d.curT = Math.min(Math.max(t, d.bounds.lo), d.bounds.hi);
  if (d.curT !== t) d.snapT = null; // clamped off the onset by a neighbour
  _scheduleRedraw();
}

function _onTickMouseUp(e) {
  const f = _fix;
  const d = f?.drag;
  if (!d) return;
  _endDrag(f);
  if (!d.moved) {
    // A plain click: select (and seek to) the grabbed onset — and, on an
    // anchored tick's base square, unanchor it.
    _select(d.groupIx, { seek: !d.onGlyph, reveal: false });
    if (d.onGlyph) _unanchorGroup(d.groupIx);
    return;
  }
  if (!d.editable || !Number.isFinite(d.curT) || d.curT === d.startT) {
    _scheduleRedraw();
    return;
  }
  f.lastDrag = { rawT: d.rawT ?? d.curT, t: d.curT, snapped: d.snapT != null };
  _select(d.groupIx, { seek: false, reveal: false });
  _commitDrop(f, d, "drag");
}

/**
 * Commit a released drag (or keyboard nudge), holding the tick — and the
 * ticks its push moved — where it was dropped until the commit settles.
 * Without the hold the tick was drawn at its OLD time while the realign ran,
 * ~110 ms measured: a flash back before it settled (Werner, 2026-11-11). A
 * refused commit settles at once, and the tick returns.
 */
function _commitDrop(f, d, what) {
  const pushed = new Map();
  if (d.curT < d.startT) {
    for (const m of _pushPlan(d.groupIx, d.curT).moves) pushed.set(f.groups[m.ix], m.to);
  }
  const hold = { group: f.groups[d.groupIx], t: d.curT, pushed };
  f.landing = hold;
  _commitAnchor(d.groupIx, d.curT, "drag")
    .catch((err) => console.error(`fix mode: ${what} commit failed:`, err))
    .finally(() => {
      if (f.landing !== hold) return;
      f.landing = null;
      if (_fix === f) _scheduleRedraw();
    });
}

/** Why the marker would not move — the answer a refused gesture gives. */
function _notEditableWhy() {
  const f = _fix;
  if (f && !f.engineReady) {
    return f.chipState === "error"
      ? "Corrections are unavailable: the correction engine failed."
      : "Not ready yet — the correction engine is still preparing.";
  }
  return "Still realigning the last fix — one moment.";
}

/** Detach a drag's window listeners (teardown-safe). */
function _endDrag(f) {
  const d = f.drag;
  if (!d) return;
  if (d.onMove) window.removeEventListener("mousemove", d.onMove);
  if (d.onUp) window.removeEventListener("mouseup", d.onUp);
  f.drag = null;
}

// --- Marquee selection (a drag on empty strip), the multi-selection's gesture ---

function _onMarqueeMove(e) {
  const f = _fix;
  const m = f?.marquee;
  if (!m) return;
  const rect = f.els.ticks.getBoundingClientRect();
  m.x1 = e.clientX - rect.x;
  _scheduleRedraw();
}

function _onMarqueeUp(e) {
  const f = _fix;
  const m = f?.marquee;
  if (!m) return;
  _endMarquee(f);
  const rect = f.els.ticks.getBoundingClientRect();
  const x1 = e.clientX - rect.x;
  if (Math.abs(e.clientX - m.startX) < DRAG_THRESHOLD_PX) {
    // A plain click on empty strip deselects, and jumps the playhead there —
    // as a click on the reference pane does (user, 2026-11-04).
    f.multiSel.clear();
    const t = _stripXToTime(x1);
    if (t !== null && f.aud?.ready) {
      f.lastStripSeek = { t }; // test surface
      _audSeek(t);
      _schedulePlayheadFrame();
    }
    _scheduleRedraw();
    return;
  }
  const a = Math.min(m.x0, x1);
  const b = Math.max(m.x0, x1);
  const picked = [];
  for (const g of _viewGroups()) {
    const t = _groupStripTime(g);
    if (!Number.isFinite(t)) continue;
    const gx = _timeToStripX(t);
    if (gx !== null && gx >= a && gx <= b) picked.push(f.groups.indexOf(g));
  }
  f.multiSel = new Set(picked);
  _holdPlayback();
  if (picked.length && !f.multiSel.has(f.selGroupIx)) _select(picked[0], { seek: false });
  _scheduleRedraw();
}

function _endMarquee(f) {
  const m = f.marquee;
  if (!m) return;
  window.removeEventListener("mousemove", m.onMove);
  window.removeEventListener("mouseup", m.onUp);
  f.marquee = null;
}

// --- The loop region's gestures: the strip's rulers, L, Escape ---

/** Whether y (strip px from its top) lies on one of the strip's two rulers. */
function _inStripRuler(y, h) {
  const R = _stripRulerH();
  return R > 0 && (y < R || y >= h - R);
}

/** Which loop end x (strip px) would take: 0, 1, or null. */
function _loopEndAt(x) {
  const b = _fix.loopBand;
  if (!b) return null;
  const d0 = Math.abs(x - b.x0);
  const d1 = Math.abs(x - b.x1);
  if (Math.min(d0, d1) > LOOP_GRAB_PX) return null;
  return d0 <= d1 ? 0 : 1;
}

/** Strip x → strip time for a loop end: magnetic to a tick within the snap
 *  radius (Alt bypasses, as for a tick drag), inside the recording. */
function _loopTimeAtX(x, free) {
  const f = _fix;
  let t = _stripXToTime(x);
  if (t === null) return null;
  if (!free) {
    let best = SNAP_RADIUS_PX + 1;
    for (const g of _viewGroups()) {
      const gt = _groupStripTime(g);
      const gx = Number.isFinite(gt) ? _timeToStripX(gt) : null;
      if (gx !== null && Math.abs(gx - x) < best) {
        best = Math.abs(gx - x);
        t = gt;
      }
    }
  }
  return Math.min(Math.max(0, t), f.aud?.duration ?? _refDuration());
}

function _onLoopRulerDown(e, x) {
  const f = _fix;
  e.preventDefault();
  // A ruler press takes over from a loop growing under L, as in listening.
  if (isLoopGrowing()) clearLoop();
  const end = _loopEndAt(x);
  const L = getLoop();
  const d = {
    x0: x,
    startX: e.clientX,
    end,
    // The end that stays, in reference seconds (a fresh loop: the press).
    other: end === null ? null : end === 0 ? L.t1 : L.t0,
    moved: false,
    onMove: (ev) => _onLoopRulerMove(ev),
    onUp: (ev) => _onLoopRulerUp(ev),
  };
  f.loopDrag = d;
  window.addEventListener("mousemove", d.onMove);
  window.addEventListener("mouseup", d.onUp);
}

function _onLoopRulerMove(e) {
  const f = _fix;
  const d = f?.loopDrag;
  if (!d) return;
  if (!d.moved && Math.abs(e.clientX - d.startX) < DRAG_THRESHOLD_PX) return;
  d.moved = true;
  const rect = f.els.ticks.getBoundingClientRect();
  const t = _loopTimeAtX(e.clientX - rect.x, e.altKey);
  if (t === null) return;
  if (d.other === null) {
    const t0 = _loopTimeAtX(d.x0, e.altKey);
    if (t0 === null) return;
    d.other = _targetToRef(t0);
  }
  setLoop(d.other, _targetToRef(t));
}

function _onLoopRulerUp(e) {
  const f = _fix;
  const d = f?.loopDrag;
  if (!d) return;
  _endLoopDrag(f);
  if (d.moved) {
    const L = getLoop();
    if (L) {
      // Drawn or adjusted: the playhead goes to the loop's start (the user,
      // 2026-12-07), playing or not, as in the listening view.
      _seekToLoopStart();
      _announce(`Loop ${_loopLabel(L)}. L or Esc removes it.`);
    }
    return;
  }
  // A click on a ruler: the playhead goes there, as on the empty strip.
  const rect = f.els.ticks.getBoundingClientRect();
  const t = _stripXToTime(e.clientX - rect.x);
  if (t !== null && f.aud?.ready) {
    f.lastStripSeek = { t }; // test surface
    _audSeek(t);
    _schedulePlayheadFrame();
  }
}

function _endLoopDrag(f) {
  const d = f.loopDrag;
  if (!d) return;
  window.removeEventListener("mousemove", d.onMove);
  window.removeEventListener("mouseup", d.onUp);
  f.loopDrag = null;
}

/** The strip's cursor: an end of the loop on a ruler takes ew-resize, the
 *  rest of the rulers col-resize, the lanes their CSS default. */
function _onStripHover(e) {
  const f = _fix;
  if (!f || f.drag || f.marquee || f.loopDrag) return;
  const el = f.els.ticks;
  const rect = el.getBoundingClientRect();
  const x = e.clientX - rect.x;
  let c = "";
  if (_inStripRuler(e.clientY - rect.y, rect.height)) c = _loopEndAt(x) !== null ? "ew-resize" : "col-resize";
  if (el.style.cursor !== c) el.style.cursor = c;
}

/** The selection's loop in strip seconds, or null: a multi-selection spans
 *  its onsets up to the next one; a single onset (when `single`) its bar. */
function _selectionLoopSpan(single) {
  const f = _fix;
  const gs = f.groups;
  const timeOf = (ix) => (ix < gs.length ? _groupStripTime(gs[ix]) : (f.aud?.duration ?? _refDuration()));
  if (f.multiSel.size) {
    const ixs = [...f.multiSel].sort((a, b) => a - b);
    const t0 = timeOf(ixs[0]);
    const t1 = timeOf(ixs[ixs.length - 1] + 1);
    return Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0 ? { t0, t1, multi: true } : null;
  }
  const ix = f.selGroupIx;
  if (!single || ix == null || ix < 0 || !f.qOn) return null;
  const qOf = (k) => f.qOn[gs[k].eventIxs[0]];
  const q = qOf(ix);
  if (!Number.isFinite(q)) return null;
  const starts = _barStartsQ();
  let k = -1;
  while (k + 1 < starts.length && starts[k + 1] <= q + 1e-6) k++;
  const qa = k >= 0 ? starts[k] : -Infinity;
  const qb = k + 1 < starts.length ? starts[k + 1] : Infinity;
  let i0 = ix;
  while (i0 > 0 && qOf(i0 - 1) >= qa - 1e-6) i0--;
  let i1 = ix + 1;
  while (i1 < gs.length && qOf(i1) < qb - 1e-6) i1++;
  const t0 = timeOf(i0);
  const t1 = timeOf(i1);
  return Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0 ? { t0, t1, multi: false } : null;
}

/** The bars' start quarters, ascending (once per piece). */
function _barStartsQ() {
  const f = _fix;
  if (!f.barStartsQ) {
    const qs = new Set();
    for (const e of timemap || []) if ("measureOn" in e && "qstamp" in e) qs.add(e.qstamp);
    f.barStartsQ = [...qs].sort((a, b) => a - b);
  }
  return f.barStartsQ;
}

/**
 * L and the transport's loop button: the listening view's cycle (the user,
 * 2026-12-07; 0.175.0), on the audition's playhead.
 *   none    → L: a loop grows from the playhead; playback starts if stopped.
 *   growing → L: it is set at the playhead and playback jumps to its start.
 *   set     → L: it is removed; playback carries on.
 * The playhead frames grow it (_schedulePlayheadFrame), a seek moves its end
 * or removes it (_audSeek). It is not handed to the audition until set: a
 * growing loop's end is the playhead, which the worklet would wrap at once.
 */
function _loopKey() {
  const f = _fix;
  const a = f?.aud;
  if (!a?.ready) return;
  const state = loopState();
  if (state === "set") {
    clearLoop();
    _announce("Loop removed.");
    return;
  }
  if (state === "none") {
    if (!a.playing) _audToggle(); // as the play button: may snap into the page
    startGrowing(_targetToRef(_audPos()));
    _announce("Loop started: press L again to set its end.");
    return;
  }
  const L = finishGrowing(_targetToRef(_audPos()), LOOP_MIN_SEC);
  if (!L) {
    _announce("Loop too short: removed.");
    return;
  }
  _seekToLoopStart();
  _announce(`Loop ${_loopLabel(L)}.`);
}

/**
 * Shift+L: loop what is marked (ruled 2026-12-07, kept from 0.165.0's L): a
 * multi-selection up to the onset after it, or the selected onset's bar.
 * Pressed again on the loop it made, the loop goes. Score-less, a single
 * onset has no bar: several must be selected.
 */
function _loopSelectionKey() {
  const f = _fix;
  const L = activeLoop();
  const sel = _selectionLoopSpan(true);
  if (!sel) {
    _announce(
      f.qOn ? "Select an onset or several to loop them." : "Select several onsets to loop them.",
    );
    return;
  }
  const r = { t0: _targetToRef(sel.t0), t1: _targetToRef(sel.t1) };
  if (L && Math.abs(r.t0 - L.t0) < 1e-3 && Math.abs(r.t1 - L.t1) < 1e-3) {
    clearLoop();
    _announce("Loop removed.");
    return;
  }
  setLoop(r.t0, r.t1);
  _seekToLoopStart();
  const now = getLoop();
  if (now) _announce(`Loop ${_loopLabel(now)}.`);
}

/** The playhead to where the set loop plays from (its start, less the lead):
 *  after it is drawn, set, or made (the user, 2026-12-07). */
function _seekToLoopStart() {
  const a = _fix?.aud;
  if (!a?.ready) return;
  _audSyncLoop(); // the span may not have reached the audition yet
  const span = a.loopSpan;
  if (!span) return;
  _audSeek(span.a);
  _schedulePlayheadFrame();
}

/** "bars 12–14" (or a time span score-less) for announcements. */
function _loopLabel(L) {
  const f = _fix;
  const s = { t0: _refToTarget(L.t0), t1: _refToTarget(L.t1) };
  if (f.qOn) {
    const ixA = _groupIxAtTime(s.t0 + 1e-3);
    const ixB = _groupIxAtTime(s.t1 - 1e-3);
    const bA = ixA >= 0 ? _barOfQuarter(f.qOn[f.groups[ixA].eventIxs[0]]) : null;
    const bB = ixB >= 0 ? _barOfQuarter(f.qOn[f.groups[ixB].eventIxs[0]]) : null;
    if (bA && bB) return bA === bB ? `bar ${bA}` : `bars ${bA}–${bB}`;
  }
  return `${s.t0.toFixed(2)}–${s.t1.toFixed(2)} s`;
}

/** A: every onset on the page joins the multi-selection; again, none. */
function _toggleSelectAllOnPage() {
  const f = _fix;
  if (!f) return;
  // Continuous: the ticks in view (the strip's window, no margin).
  const ixs = _viewGroups({ margin: 0 })
    .filter((g) => {
      if (!_contActive()) return true;
      const t = _groupStripTime(g);
      return t >= f.stripWindow.t0 && t <= f.stripWindow.t1;
    })
    .map((g) => f.groups.indexOf(g));
  const all = ixs.length > 0 && ixs.every((ix) => f.multiSel.has(ix));
  f.multiSel = all ? new Set() : new Set(ixs);
  _scheduleRedraw();
}

// ---------------------------------------------------------------------------
// Keyboard nudging — a drag by arrows (Shift = coarse, Shift+Alt = fine)
// ---------------------------------------------------------------------------

/**
 * Move the selected onset's alignment point by one step. Nudges accumulate
 * into the SAME provisional drag state the mouse gesture uses (ghost + delta
 * readout on the strip) and commit as one anchor when the keyboard is fully
 * released (_onFixKeyup) — the keyboard twin of the mouse drag's mouseup, so
 * holding Shift keeps the nudge floating for as long as the user is thinking.
 */
function _nudge(dir, fine) {
  const f = _fix;
  if (!f) return;
  if (!f.engineReady || f.realignBusy) {
    _announce(_notEditableWhy());
    return;
  }
  if (f.drag && !f.drag.keyboard) return; // a mouse drag owns the gesture
  const g = f.groups[f.selGroupIx];
  if (!g) return;
  if (!f.drag) {
    const t0 = _groupStripTime(g);
    if (!Number.isFinite(t0)) return;
    f.drag = {
      groupIx: f.selGroupIx,
      startT: t0,
      curT: t0,
      moved: true,
      editable: true,
      keyboard: true,
      bounds: _dragBounds(f.selGroupIx),
      onMove: null,
      onUp: null,
    };
  }
  const d = f.drag;
  const step = (fine ? NUDGE_FINE_SEC : NUDGE_COARSE_SEC) * dir;
  d.curT = Math.min(Math.max(d.curT + step, d.bounds.lo), d.bounds.hi);
  _scheduleRedraw();
}

/**
 * The nudge's "mouseup": on every keyup, once no nudge key is left down —
 * no modifier (the keyup's own state) and no arrow (_heldArrows) — a
 * floating nudge commits. Runs unfiltered so a keyup can never be missed;
 * it only acts when a keyboard nudge is actually floating.
 */
function _onFixKeyup(e) {
  const f = _fix;
  if (!f) return;
  if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
    _heldArrows.delete(e.code);
  }
  if (!f.drag?.keyboard) return;
  if (!e.shiftKey && !e.altKey && _heldArrows.size === 0) {
    _commitPendingNudge();
  }
}

/** Commit an accumulated keyboard nudge now (also called before any other
 *  gesture, so a pending nudge can never be silently abandoned). */
function _commitPendingNudge() {
  const f = _fix;
  const d = f?.drag;
  if (!d?.keyboard) return;
  f.drag = null;
  if (!Number.isFinite(d.curT) || d.curT === d.startT) {
    _scheduleRedraw();
    return;
  }
  _commitDrop(f, d, "nudge");
}

/** Escape during a pending nudge drops it (the tick springs back). */
function _cancelPendingNudge() {
  const f = _fix;
  if (f?.drag?.keyboard) {
    f.drag = null;
    _scheduleRedraw();
  }
}

/**
 * The LIGHT re-fit, after a strip or lane drag (user, 2026-09-03: "everything
 * disappears on mouse-up"): the CSS fit has already sized the page to the new
 * pane (fit mode fills the box; the zoom modes size themselves), so nothing
 * about the resident layout changes — only the geometry that was measured in
 * screen pixels is stale, the connectors' score-side x's. No relayout, no
 * overlay; ticks and connectors redraw on the next frame.
 */
function _refitScorePane() {
  const f = _fix;
  if (!f) return;
  if (f.scoreless) return _refitStrip();
  _applyScoreZoom();
  _buildPageGeometry(f.page);
  f.refits = (f.refits || 0) + 1;
  _updateStripWindow();
  _scheduleRedraw();
  _schedulePlayheadFrame();
}

/** Score-less: a pane change only refits the strip to the page window. */
function _refitStrip() {
  const f = _fix;
  if (!f) return;
  f.refits = (f.refits || 0) + 1;
  _updateStripWindow();
  _scheduleRedraw();
  _schedulePlayheadFrame();
}

async function _onResize() {
  const f = _fix;
  if (!f) return;
  if (f.scoreless) return _refitStrip();
  return _relayout("Re-fitting the score…");
}

async function _relayout(text) {
  const f = _fix;
  if (!f || f.scoreless) return;
  // A pane resize (window, nav collapse, drawer) changes the page geometry
  // wholesale, and so does a change of view or of the continuous score's
  // stretch: re-lay-out, re-derive the page model, and re-render around the
  // current selection. On a large score that is seconds of synchronous wasm,
  // so the corner spinner goes up (and paints) first — over the stale page,
  // which stays visible and dimmed rather than blanked.
  _showFixLoading(text, { corner: true });
  await _paintFrame();
  if (_fix !== f) return;
  f.relayouts = (f.relayouts || 0) + 1;
  const w = f.els.scoreEl.clientWidth;
  const h = f.els.scoreEl.clientHeight;
  _applyFixLayoutAt(w, h);
  _assignGroupPages(f.groups);
  // Keep the shared derived cache describing the CURRENT resident layout.
  if (_derived) {
    _derived.dims = { w, h };
    _derived.layoutKey = _layoutKey();
    _derived.pageCount = tk.getPageCount();
    _derived.svgCache.clear();
  }
  f.pageSvgCache.clear();
  f.pageCount = tk.getPageCount();
  const g = f.groups[f.selGroupIx];
  _renderPage(g ? g.page : 1);
  _select(f.selGroupIx);
  _hideFixLoading();
}

// ---------------------------------------------------------------------------
// The L/R audition (left ear = the recording, right = the corrected-map synth)
// ---------------------------------------------------------------------------

/**
 * Build the audition: one stereo AudioBuffer at the aligner's rate whose left
 * channel is the decoded reference recording and whose right channel is the
 * score synth rendered THROUGH THE CURRENT CORRECTED MAP — every MIDI note
 * (chord voices included) plays from its event's live ref_onset to its
 * ref_offset, so the two ears are sample-locked by construction (§13 ruling
 * 2, the stand-in tool's mix, live in-app). Misalignment is heard as
 * inter-ear flams; after each fix only the changed span re-renders.
 *
 * The synchronous prefix copies the samples into the buffer BEFORE the caller
 * transfers them to the worker; the synth render then proceeds in yielded
 * chunks so a large score never freezes the screen.
 */
function _buildAudition(f, refSamples) {
  // Score-less: no synth. The right ear is the reference, warped by the
  // stretch worklet (_loadWarp); without the worklet it stays silent.
  if (f.scoreless) return _buildAuditionBuffer(f, refSamples, []);
  const refOff = scoreAlignment.ref_offset;
  if (!Array.isArray(refOff)) {
    console.warn("fix mode: no ref_offset table — audition disabled");
    return Promise.resolve();
  }
  // Every MIDI note maps to its event index by the SAME (start, end)-tick
  // dedup + sort that built the event table, so chord voices ride their
  // event's corrected times.
  const { notes } = parseMidi(f.midiBytes);
  const keys = new Set();
  const uniq = [];
  for (const n of notes) {
    const k = n.s + ":" + n.e;
    if (!keys.has(k)) {
      keys.add(k);
      uniq.push([n.s, n.e, k]);
    }
  }
  uniq.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const ixByKey = new Map(uniq.map((u, ix) => [u[2], ix]));
  if (uniq.length !== f.nEvents) {
    console.warn(
      `fix mode: audition event table disagrees (${uniq.length} vs ` +
        `${f.nEvents}) — audition disabled`,
    );
    return Promise.resolve();
  }
  const audNotes = notes.map((n) => ({
    p: n.p,
    v: n.v,
    ix: ixByKey.get(n.s + ":" + n.e),
  }));
  return _buildAuditionBuffer(f, refSamples, audNotes);
}

/** The audition's stereo buffer and gain graph around `refSamples` (the left
 *  ear), with the synth's notes (none, score-less) for the right. */
function _buildAuditionBuffer(f, refSamples, audNotes) {
  // A default-rate context resamples on output; the buffer itself lives at
  // FIX_SR so positions stay sample-locked to the aligner's timeline.
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const n = refSamples.length;
  const buffer = ctx.createBuffer(2, n, FIX_SR);
  buffer.copyToChannel(refSamples, 0);
  // Persistent per-ear gain graph: source → splitter → gainL/gainR → merger
  // → out. The gains move in real time from the nav's balance slider.
  const splitter = ctx.createChannelSplitter(2);
  const gainL = ctx.createGain();
  const gainR = ctx.createGain();
  const merger = ctx.createChannelMerger(2);
  splitter.connect(gainL, 0);
  splitter.connect(gainR, 1);
  gainL.connect(merger, 0, 0);
  gainR.connect(merger, 0, 1);
  // The cross routes, open only in Clicks mode: channel 0 (the recording)
  // into the right ear too, channel 1 (the clicks) into the left.
  const xR = ctx.createGain();
  const xL = ctx.createGain();
  splitter.connect(xR, 0);
  splitter.connect(xL, 1);
  xR.connect(merger, 0, 1);
  xL.connect(merger, 0, 0);
  merger.connect(ctx.destination);
  f.aud = {
    ctx,
    buffer,
    splitter,
    gainL,
    gainR,
    xL,
    xR,
    clickTimes: null, // the tick times the click track was last written for
    clickGain: 0,
    synthCh: new Float32Array(n), // raw synth; master gain applied on copy
    duration: n / FIX_SR,
    notes: audNotes,
    gain: 1,
    ready: false,
    rendering: true,
    playing: false,
    pos: 0,
    startedAt: 0,
    srcToken: 0,
    src: null,
    raf: 0,
    lastRenderWindow: null,
    stretch: null, // the time-stretch worklet node (null = source fallback)
    rate: 1, // playback speed, 1 = full; pitch preserved by the worklet
    workletPos: null, // the worklet's own head (test surface, ~12 Hz)
    loopSpan: null, // {a, b} strip seconds the audition wraps (_audSyncLoop)
  };
  _applyAudBalance(f.aud);
  return _finishAuditionRender(f);
}

/** The synth ear's typical level relative to the recording's (median frame
 *  RMS over non-silent frames): a little UNDER it, so the recording leads
 *  and the balance slider's middle is a real middle. */
const AUD_SYNTH_LEVEL = 0.7;
/** ~93 ms frames at FIX_SR; frames below this RMS count as silence. */
const AUD_LEVEL_FRAME = 2048;
const AUD_SILENCE_RMS = 1e-4;

/** Median RMS over the non-silent ~93 ms frames of a channel (0 if none). */
function _medianFrameRms(ch) {
  const vals = [];
  for (let i = 0; i + AUD_LEVEL_FRAME <= ch.length; i += AUD_LEVEL_FRAME) {
    let s = 0;
    for (let k = i; k < i + AUD_LEVEL_FRAME; k++) s += ch[k] * ch[k];
    const r = Math.sqrt(s / AUD_LEVEL_FRAME);
    if (r > AUD_SILENCE_RMS) vals.push(r);
  }
  if (!vals.length) return 0;
  vals.sort((x, y) => x - y);
  const mid = vals.length >> 1;
  return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
}

/** Constant-sum pan: the boosted ear stays at 1, the other attenuates. In
 *  Clicks mode the same law mixes the recording against the clicks, each
 *  sent to both ears. */
function _applyAudBalance(a) {
  if (_earMode === "clicks") {
    const rec = _clickMix > 0 ? 1 - _clickMix : 1;
    const clk = _clickMix < 0 ? 1 + _clickMix : 1;
    a.gainL.gain.value = rec;
    a.xR.gain.value = rec;
    a.gainR.gain.value = clk;
    a.xL.gain.value = clk;
    return;
  }
  a.gainL.gain.value = _audBalance > 0 ? 1 - _audBalance : 1;
  a.gainR.gain.value = _audBalance < 0 ? 1 + _audBalance : 1;
  a.xL.gain.value = 0;
  a.xR.gain.value = 0;
}

/**
 * The click is a synthesized COWBELL (user and Werner Goebl, 2026-11-18: a
 * salient musical sound beats a bare tick). The recipe follows Gordon Reid,
 * "Synthesizing Cowbells & Claves", Sound On Sound, September 2002 (Synth
 * Secrets), whose recreation of a Roland drum machine's cowbell uses two
 * triangle oscillators at about 587 and 845 Hz, the higher mixed louder for
 * "clank", through a 12 dB/octave band-pass at 2.64 kHz with a little
 * resonance, under a contour of a short loud impact and a longer tail. Reid
 * gives no times; the two decays here are ours, kept short (the sound is
 * gone by ~80 ms) so that fast passages — Fledermaus runs to well over ten
 * onsets a second — stay a string of strokes, not a wash. Synthesized, not
 * sampled: it starts on its first sample, exactly on the tick, where a
 * recording's attack would make every tick sound late, and there is no
 * licence or provenance to keep. Unit peak; the level is the track's gain.
 */
const CLICK_SEC = 0.08;
const CLICK_OSC_HZ = [587, 845];
const CLICK_OSC_MIX = [0.65, 1];
const CLICK_BP_HZ = 2640;
const CLICK_BP_Q = 1.4; // "a little resonance"
const CLICK_IMPACT_SEC = 0.006; // the impact's decay constant
const CLICK_TAIL_SEC = 0.022; // the tail's
const CLICK_TAIL_LEVEL = 0.35;
/** The click's peak relative to the recording's typical (median non-silent
 *  frame RMS) level, clamped below full scale. */
const CLICK_LEVEL = 4;
/**
 * Each click's level follows the music around it (student usability feedback,
 * ruled 2026-11-30): in a loud passage a fixed-level click is washed out. The
 * click tracks HALF the music's level change in dB — CLICK_FOLLOW, the
 * exponent on the local-to-typical RMS ratio — so it rises with a tutti
 * without matching it, and falls less than the music in a quiet passage, never
 * below CLICK_FOLLOW_FLOOR of the typical level (−12 dB). The local level is
 * the RMS over CLICK_LOCAL_SEC centred on the tick, from the recording's own
 * frames; the typical level is the median non-silent frame RMS, as before.
 */
const CLICK_FOLLOW = 0.5;
const CLICK_FOLLOW_FLOOR = 0.25;
const CLICK_LOCAL_SEC = 0.3;
const CLICK_ENV_HOP = 512; // ~23 ms frames for the local level
let _clickWave = null;
function _clickShape() {
  if (_clickWave) return _clickWave;
  const n = Math.round(CLICK_SEC * FIX_SR);
  const raw = new Float32Array(n);
  const tri = (ph) => 1 - 4 * Math.abs((ph % 1) - 0.5); // 0 → −1 … +1, period 1
  for (let i = 0; i < n; i++) {
    const t = i / FIX_SR;
    let v = 0;
    // Each triangle from its rising zero crossing, so the stroke starts at 0.
    for (let k = 0; k < 2; k++) v += CLICK_OSC_MIX[k] * tri(CLICK_OSC_HZ[k] * t + 0.75);
    raw[i] = v;
  }
  // RBJ band-pass biquad (constant 0 dB peak gain), 12 dB/octave skirts.
  const w0 = (2 * Math.PI * CLICK_BP_HZ) / FIX_SR;
  const alpha = Math.sin(w0) / (2 * CLICK_BP_Q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * Math.cos(w0)) / a0;
  const a2 = (1 - alpha) / a0;
  const out = new Float32Array(n);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < n; i++) {
    const x = raw[i];
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  // Impact plus tail, then a 5 ms fade so the truncation never clicks itself.
  let peak = 0;
  const fadeN = Math.round(0.005 * FIX_SR);
  for (let i = 0; i < n; i++) {
    const t = i / FIX_SR;
    let env =
      (1 - CLICK_TAIL_LEVEL) * Math.exp(-t / CLICK_IMPACT_SEC) +
      CLICK_TAIL_LEVEL * Math.exp(-t / CLICK_TAIL_SEC);
    if (i > n - fadeN) env *= (n - i) / fadeN;
    out[i] *= env;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < n; i++) out[i] /= peak;
  _clickWave = out;
  return out;
}

/** Every tick's live time on the strip recording, sorted. */
function _clickTimes(f) {
  const out = [];
  for (const g of f.groups) {
    const t = _groupStripTime(g);
    if (Number.isFinite(t)) out.push(t);
  }
  return Float64Array.from(out).sort();
}

/** Write the click track over [t0, t1) into channel 1 — the AudioBuffer and
 *  the stretch worklet's own copy — from the sorted tick times. */
/** The recording's mean-square per CLICK_ENV_HOP frame, built once. */
function _clickEnvelope(a) {
  if (a.clickEnv) return a.clickEnv;
  const ch = a.buffer.getChannelData(0);
  const n = Math.ceil(ch.length / CLICK_ENV_HOP);
  const env = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const lo = f * CLICK_ENV_HOP;
    const hi = Math.min(ch.length, lo + CLICK_ENV_HOP);
    let s = 0;
    for (let k = lo; k < hi; k++) s += ch[k] * ch[k];
    env[f] = s / Math.max(1, hi - lo);
  }
  a.clickEnv = env;
  return env;
}

/** A click's gain at time t: the track's gain × the local level's follow
 *  factor, clamped below full scale. */
function _clickGainAt(a, t) {
  const env = _clickEnvelope(a);
  const ref = a.clickLevelRef;
  if (!(ref > 0)) return a.clickGain;
  const per = CLICK_ENV_HOP / FIX_SR;
  const f0 = Math.max(0, Math.floor((t - CLICK_LOCAL_SEC / 2) / per));
  const f1 = Math.min(env.length - 1, Math.floor((t + CLICK_LOCAL_SEC / 2) / per));
  let s = 0;
  for (let f = f0; f <= f1; f++) s += env[f];
  const local = Math.sqrt(s / Math.max(1, f1 - f0 + 1));
  const factor = Math.max(CLICK_FOLLOW_FLOOR, (local / ref) ** CLICK_FOLLOW);
  return Math.min(0.9, a.clickGain * factor);
}

function _writeClickWindow(a, t0, t1, times) {
  const shape = _clickShape();
  const iLo = Math.max(0, Math.floor(t0 * FIX_SR));
  const iHi = Math.min(a.buffer.length, Math.ceil(t1 * FIX_SR));
  if (iHi <= iLo) return;
  const out = new Float32Array(iHi - iLo);
  let k = 0;
  let hi = times.length;
  const from = t0 - CLICK_SEC;
  while (k < hi) {
    const mid = (k + hi) >> 1;
    if (times[mid] < from) k = mid + 1;
    else hi = mid;
  }
  for (; k < times.length && times[k] < t1; k++) {
    const s0 = Math.round(times[k] * FIX_SR) - iLo;
    const gain = _clickGainAt(a, times[k]);
    for (let j = 0; j < shape.length; j++) {
      const idx = s0 + j;
      if (idx >= 0 && idx < out.length) out[idx] += shape[j] * gain;
    }
  }
  a.buffer.copyToChannel(out, 1, iLo);
  a.stretch?.port.postMessage({ type: "patch", ch: 1, offset: iLo, data: out }, [out.buffer]);
}

/**
 * Clicks mode: bring the click track up to date with the ticks. Called on
 * every overlay redraw — after any fix, undo, or added tick — so the clicks
 * follow edits live; only the spans around ticks that moved, appeared, or
 * went are rewritten (the first call writes the whole track).
 */
function _syncClicks() {
  const f = _fix;
  const a = f?.aud;
  if (!a?.ready || _earMode !== "clicks") return;
  const next = _clickTimes(f);
  const prev = a.clickTimes;
  a.clickTimes = next;
  if (!prev) {
    _writeClickWindow(a, 0, a.duration, next);
    return;
  }
  // The ticks in one list and not the other (both sorted).
  const dirty = [];
  let i = 0;
  let j = 0;
  while (i < prev.length || j < next.length) {
    if (j >= next.length || (i < prev.length && prev[i] < next[j])) dirty.push(prev[i++]);
    else if (i >= prev.length || next[j] < prev[i]) dirty.push(next[j++]);
    else {
      i++;
      j++;
    }
  }
  if (!dirty.length) return;
  dirty.sort((x, y) => x - y);
  let w0 = dirty[0];
  let w1 = w0 + CLICK_SEC;
  for (let k = 1; k <= dirty.length; k++) {
    const t = dirty[k];
    if (k < dirty.length && t <= w1 + 0.5) {
      w1 = Math.max(w1, t + CLICK_SEC);
      continue;
    }
    _writeClickWindow(a, w0, w1, next);
    if (k < dirty.length) {
      w0 = t;
      w1 = t + CLICK_SEC;
    }
  }
  a.clickWrites = (a.clickWrites || 0) + 1; // test surface
}

/** Switch the second channel between the synth (score-less: the warped
 *  reference) and the click track. */
function _setEarMode(mode) {
  _earMode = mode;
  const f = _fix;
  const a = f?.aud;
  if (f) _syncEarControls(f);
  if (!a) return;
  _applyAudBalance(a);
  if (!a.ready) return; // _finishAuditionRender applies the mode
  _applyEarMode(f, a);
}

function _applyEarMode(f, a) {
  a.stretch?.port.postMessage({ type: "ear", held: _earMode === "clicks" });
  if (_earMode === "clicks") {
    if (!a.clickGain) {
      const rec = _medianFrameRms(a.buffer.getChannelData(0));
      a.clickGain = Math.min(0.9, rec > 1e-5 ? CLICK_LEVEL * rec : 0.3);
      a.clickLevelRef = rec;
    }
    a.clickTimes = null;
    _syncClicks();
  } else {
    a.clickTimes = null;
    _copySynthToBuffer(f, 0, a.duration);
  }
}

async function _finishAuditionRender(f) {
  const a = f.aud;
  const STEP_SEC = 5;
  for (let s = 0; s < a.duration; s += STEP_SEC) {
    if (_fix !== f || f.aud !== a) return;
    _renderSynthWindow(f, s, Math.min(a.duration, s + STEP_SEC));
    await new Promise((r) => setTimeout(r, 0));
  }
  if (_fix !== f || f.aud !== a) return;
  // Master gain from the full render, kept for every later window re-render
  // so amplitude never steps at a re-render boundary. LEVEL-MATCHED to the
  // recording (user, 2026-09-03: "the sawtooth overwhelms the audio"): a
  // sawtooth peak-normalised to 0.9 has an RMS near 0.5, some 10 dB above a
  // classical recording's decoded samples, so the synth drowned the ear it
  // was meant to be compared with at every slider position. The synth's
  // typical frame level is set to AUD_SYNTH_LEVEL × the recording's — median
  // frame RMS over the non-silent frames of each, robust to lead-in silence
  // and to dynamics — and never past the peak clamp.
  const recLevel = _medianFrameRms(a.buffer.getChannelData(0));
  const synLevel = _medianFrameRms(a.synthCh);
  let peak = 0;
  for (let i = 0; i < a.synthCh.length; i++) {
    const v = Math.abs(a.synthCh[i]);
    if (v > peak) peak = v;
  }
  const peakGain = peak > 1e-6 ? 0.9 / peak : 1;
  a.gain =
    recLevel > 1e-5 && synLevel > 1e-6
      ? Math.min(peakGain, (AUD_SYNTH_LEVEL * recLevel) / synLevel)
      : peakGain;
  a.levels = { rec: recLevel, syn: synLevel, gain: a.gain, peakGain };
  console.log(
    `fix mode: audition levels — recording ${recLevel.toFixed(4)} RMS, synth ` +
      `${synLevel.toFixed(4)} raw → gain ${a.gain.toFixed(4)} (peak clamp ${peakGain.toFixed(3)})`,
  );
  _copySynthToBuffer(f, 0, a.duration);
  await _attachStretch(f, a);
  if (_fix !== f || f.aud !== a) return;
  a.rendering = false;
  a.ready = true;
  if (_earMode === "clicks") _applyEarMode(f, a);
  _updatePlayBtn();
  _schedulePlayheadFrame();
}

/**
 * Pitch-preserving speed: a granular time-stretch worklet feeds the balance
 * graph instead of a per-play BufferSource (which could only speed-change by
 * shifting pitch). On any failure the audition keeps the source path and the
 * speed control hides. Costs one more stereo copy of the piece (~2 × n
 * floats) held inside the worklet.
 */
async function _attachStretch(f, a) {
  try {
    await a.ctx.audioWorklet.addModule(FIX_STRETCH_WORKLET_URL);
    if (_fix !== f || f.aud !== a) return;
    const node = new AudioWorkletNode(a.ctx, "fix-stretch", {
      numberOfInputs: 0,
      outputChannelCount: [2],
    });
    node.port.onmessage = (e) => {
      if (_fix !== f || f.aud !== a) return;
      const m = e.data;
      if (m.type === "pos") {
        a.workletPos = m.pos;
        if (m.refPos != null) a.workletWarp = { refPos: m.refPos, gain: m.warpGain };
      } else if (m.type === "warpAck") {
        a.warpAck = { deliverMs: m.deliverMs, waitMs: m.waitMs, at: performance.now() }; // test surface
      } else if (m.type === "probe") {
        // What the worklet holds IS what the ear hears; the AudioBuffer beside
        // it can be right while this copy is stale.
        a.lastProbe = m;
        const pending = a.probePending;
        a.probePending = null;
        pending?.(m);
      } else if (m.type === "ended") {
        a.playing = false;
        a.pos = a.duration;
        _updatePlayBtn();
        _schedulePlayheadFrame();
      }
    };
    const ch0 = new Float32Array(a.buffer.getChannelData(0));
    const ch1 = _scaledSynth(a, 0, a.synthCh.length);
    node.port.postMessage({ type: "load", ch0, ch1, srcRate: FIX_SR }, [
      ch0.buffer,
      ch1.buffer,
    ]);
    if (f.scoreless && f.refEarPcm) _loadWarp(f, a, node);
    node.connect(a.splitter);
    a.stretch = node;
    if (a.loopSpan) _postLoop(a);
    f.els.speedInput.disabled = false;
    f.els.speedReset.disabled = false;
  } catch (err) {
    console.warn(
      "fix mode: time-stretch worklet unavailable — speed control disabled:",
      err,
    );
    f.refEarPcm = null; // no warped ear without the worklet
    if (f.els.speedWrap) f.els.speedWrap.hidden = true;
  }
}

/** Set the audition speed (pitch preserved). Re-anchors the position clock. */
function _audSetRate(v) {
  const f = _fix;
  const a = f?.aud;
  if (!a?.stretch) {
    _updateSpeedUi();
    return;
  }
  if (a.playing) {
    a.pos = _audPos();
    a.startedAt = a.ctx.currentTime;
  }
  a.rate = v;
  a.stretch.port.postMessage({ type: "rate", value: v });
  _updateSpeedUi();
}

function _updateSpeedUi() {
  const f = _fix;
  if (!f?.els.speedReset) return;
  const pct = Math.round((f.aud?.rate ?? 1) * 100);
  f.els.speedReset.textContent = `${pct}%`;
  f.els.speedReset.classList.toggle("fix-speed-off-unity", pct !== 100);
  if (Number(f.els.speedInput.value) !== pct) {
    f.els.speedInput.value = String(pct);
  }
}

/**
 * How long event k actually SOUNDS in the audition: its own length, floored
 * for audibility but never reaching past the next onset (see MIN_SOUND_SEC).
 * The single answer for the renderer, the commit audit, and the re-render
 * window — they must agree or the audit measures the wrong span.
 */
function _soundingDur(refOn, refOff, k) {
  const ts = refOn[k];
  const te = Array.isArray(refOff) ? refOff[k] : undefined;
  const natural = Number.isFinite(te) ? te - ts : 0;
  // ref onsets are monotone in event index (an alignment invariant), so the
  // next distinct onset is a short scan away — a chord's width at most.
  let gap = Infinity;
  for (let j = k + 1; j < refOn.length; j++) {
    if (refOn[j] > ts) {
      gap = refOn[j] - ts;
      break;
    }
  }
  return Math.max(natural, Math.min(MIN_SOUND_SEC, gap));
}

/** (Re)render the raw synth channel for [t0, t1): zero the window, then add
 *  every note's contribution clipped to it — envelope and phase are
 *  deterministic in the distance from the note's own start, so a clipped
 *  re-render reproduces the identical samples. */
function _renderSynthWindow(f, t0, t1) {
  const a = f.aud;
  const out = a.synthCh;
  const iLo = Math.max(0, Math.floor(t0 * FIX_SR));
  const iHi = Math.min(out.length, Math.ceil(t1 * FIX_SR));
  if (iHi <= iLo) return;
  out.fill(0, iLo, iHi);
  // The tables the right ear follows: the live ref tables, or (audio mode)
  // every event projected through the composed map into the target.
  const { on: refOn, off: refOff } = _audTables(f);
  const ATK_S = Math.round(0.01 * FIX_SR);
  const REL_S = Math.round(0.03 * FIX_SR);
  for (const note of a.notes) {
    const ts = refOn[note.ix];
    if (!Number.isFinite(ts)) continue;
    const noteDur = _soundingDur(refOn, refOff, note.ix);
    const iStart = Math.round(ts * FIX_SR);
    // The envelope is shaped on the note's INTENDED length, so a window that
    // clips the tail still reproduces the identical samples.
    const nFull = Math.max(1, Math.round(noteDur * FIX_SR));
    const iEnd = Math.min(out.length, iStart + nFull);
    const lo = Math.max(iStart, iLo);
    const hi = Math.min(iEnd, iHi);
    if (hi <= lo) continue;
    const amp = (note.v / 127) * 0.12;
    const phaseInc = (440 * Math.pow(2, (note.p - 69) / 12)) / FIX_SR;
    // Attack and release always FIT: a short note reaches full amplitude
    // instead of being caught mid-release (a 20 ms note used to peak at 0.47
    // of its amplitude, which is most of why a collapsed note vanished).
    const atk = Math.max(1, Math.min(ATK_S, Math.floor(nFull * 0.25)));
    const rel = Math.max(1, Math.min(REL_S, nFull - atk));
    const relStart = nFull - rel;
    let phase = ((lo - iStart) * phaseInc) % 1;
    for (let i = lo; i < hi; i++) {
      phase += phaseInc;
      if (phase >= 1) phase -= 1;
      const saw = 2 * phase - 1;
      const si = i - iStart;
      let env;
      if (si < atk) env = si / atk;
      else if (si >= relStart) env = Math.max(0, (nFull - si) / rel);
      else env = 1;
      out[i] += saw * amp * env;
    }
  }
}

/** Master-gained clip of the raw synth over [iLo, iHi) sample indices. */
function _scaledSynth(a, iLo, iHi) {
  const scaled = new Float32Array(iHi - iLo);
  for (let i = 0; i < scaled.length; i++) {
    const v = a.synthCh[iLo + i] * a.gain;
    scaled[i] = v > 1 ? 1 : v < -1 ? -1 : v;
  }
  return scaled;
}

/** Master-gained copy of a synth window into the stereo buffer's right ear
 *  (copyToChannel, not getChannelData writes — acquired-content semantics
 *  can never leave a playing buffer stale) AND, when the stretch worklet is
 *  attached, the same window patched into its own copy. */
function _copySynthToBuffer(f, t0, t1) {
  const a = f.aud;
  // Clicks mode holds channel 1; the synth keeps rendering for the way back.
  if (_earMode === "clicks") return;
  const iLo = Math.max(0, Math.floor(t0 * FIX_SR));
  const iHi = Math.min(a.synthCh.length, Math.ceil(t1 * FIX_SR));
  if (iHi <= iLo) return;
  const scaled = _scaledSynth(a, iLo, iHi);
  a.buffer.copyToChannel(scaled, 1, iLo);
  a.stretch?.port.postMessage({ type: "patch", ch: 1, offset: iLo, data: scaled }, [
    scaled.buffer,
  ]);
}

/** Ask the stretch worklet for peak/RMS over [t0, t1) of ITS OWN copy — the
 *  content playback actually reads. Null when the worklet is not attached. */
function _workletProbe(t0, t1) {
  const a = _fix?.aud;
  if (!a?.stretch) return Promise.resolve(null);
  return new Promise((resolve) => {
    a.probePending = resolve;
    a.stretch.port.postMessage({ type: "probe", t0, t1, tag: "audit" });
  });
}

/** One note's live span and the signal actually present in the synth ear over
 *  it — the audition's own answer to "why can I not hear the note I fixed". */
function _noteAudit(k) {
  const a = _fix?.aud;
  const tables = _fix ? _audTables(_fix) : { on: scoreAlignment.ref_onset, off: scoreAlignment.ref_offset };
  const on = tables.on[k];
  const off = Array.isArray(tables.off) ? tables.off[k] : undefined;
  const out = {
    i: k,
    on,
    off,
    dur: Number.isFinite(on) && Number.isFinite(off) ? off - on : null,
    bufferPeak: null,
    samples: 0,
    soundingEnd: null,
  };
  if (!a?.ready || !Number.isFinite(on)) return out;
  // Measure exactly the span the renderer wrote, floor included.
  const hi = on + _soundingDur(tables.on, tables.off, k);
  out.soundingEnd = hi;
  const data = a.buffer.getChannelData(1);
  const lo = Math.max(0, Math.floor(on * FIX_SR));
  const end = Math.min(data.length, Math.ceil(hi * FIX_SR));
  let peak = 0;
  for (let s = lo; s < end; s++) {
    const v = data[s] < 0 ? -data[s] : data[s];
    if (v > peak) peak = v;
  }
  out.bufferPeak = peak;
  out.samples = Math.max(0, end - lo);
  return out;
}

/** Re-render the right ear for the span a fix (or an undo hop) changed. */
function _auditionRerender(t0, t1) {
  const f = _fix;
  const a = f?.aud;
  if (!a?.ready) return;
  const pad = 0.05;
  t0 = Math.max(0, t0 - pad);
  t1 = Math.min(a.duration, t1 + pad);
  _renderSynthWindow(f, t0, t1);
  _copySynthToBuffer(f, t0, t1);
  a.lastRenderWindow = { t0, t1 };
}

function _auditionDispose(f) {
  const a = f.aud;
  if (!a) return;
  f.aud = null;
  if (a.raf) cancelAnimationFrame(a.raf);
  a.srcToken++;
  try {
    a.src?.stop();
  } catch (_) {}
  a.src = null;
  try {
    a.ctx?.close();
  } catch (_) {}
}

/** The audition playhead position in seconds. */
function _audPos() {
  const a = _fix?.aud;
  if (!a) return 0;
  if (!a.playing) return a.pos;
  let p = a.pos + (a.ctx.currentTime - a.startedAt) * (a.stretch ? a.rate : 1);
  // The loop wraps where the audition does: a crossing of its end from below.
  const L = a.loopSpan;
  if (L && a.pos < L.b && p >= L.b) p = L.a + ((p - L.b) % (L.b - L.a));
  return Math.min(a.duration, p);
}

function _audPlay() {
  const f = _fix;
  const a = f?.aud;
  if (!a?.ready || a.playing) return;
  if (a.ctx.state === "suspended") a.ctx.resume().catch(() => {});
  if (a.pos >= a.duration - 0.01) a.pos = 0;
  if (a.stretch) {
    a.stretch.port.postMessage({ type: "seek", pos: a.pos });
    a.stretch.port.postMessage({ type: "play" });
    a.startedAt = a.ctx.currentTime;
    a.playing = true;
    _updatePlayBtn();
    _schedulePlayheadFrame();
    return;
  }
  const src = a.ctx.createBufferSource();
  src.buffer = a.buffer;
  src.connect(a.splitter);
  const token = ++a.srcToken;
  src.onended = () => {
    // Natural end of the recording (seek/pause disarm via the token).
    if (_fix !== f || f.aud !== a || a.srcToken !== token) return;
    a.playing = false;
    a.pos = a.duration;
    a.src = null;
    _updatePlayBtn();
    _schedulePlayheadFrame();
  };
  _applyNativeLoop(a, src);
  src.start(0, a.pos);
  a.src = src;
  a.startedAt = a.ctx.currentTime;
  a.playing = true;
  _updatePlayBtn();
  _schedulePlayheadFrame();
}

function _audPause() {
  const a = _fix?.aud;
  if (!a?.playing) return;
  a.pos = _audPos();
  if (a.stretch) {
    a.stretch.port.postMessage({ type: "pause" });
    a.playing = false;
    _updatePlayBtn();
    return;
  }
  a.srcToken++;
  try {
    a.src?.stop();
  } catch (_) {}
  a.src = null;
  a.playing = false;
  _updatePlayBtn();
}

function _audSeek(t) {
  const a = _fix?.aud;
  if (!a?.ready) return;
  // A seek is a jump: the continuous view's "the playhead has left by the
  // right edge" compares successive frames, and must not read a jump past the
  // edge (a section picked while the view is held) as playback walking out.
  if (_fix.cont) _fix.cont.prevPlayT = null;
  t = Math.min(Math.max(0, t), a.duration);
  // A loop growing under L: its end follows the seek, or a seek to before
  // its start removes it (as in listening).
  if (isLoopGrowing()) seekWhileGrowing(_targetToRef(t));
  if (a.stretch) {
    a.pos = t;
    a.stretch.port.postMessage({ type: "seek", pos: t });
    if (a.playing) a.startedAt = a.ctx.currentTime;
    else _schedulePlayheadFrame();
    return;
  }
  if (a.playing) {
    a.srcToken++;
    try {
      a.src?.stop();
    } catch (_) {}
    a.src = null;
    a.playing = false;
    a.pos = t;
    _audPlay();
  } else {
    a.pos = t;
    _schedulePlayheadFrame();
  }
}

// ---------------------------------------------------------------------------
// The loop region (0.165.0). engine/loop-region.js holds it in REFERENCE
// seconds, so the main view can map it through its grids later; here it is
// strip time (the corrected recording's, through its live grid in audio
// mode). The audition wraps it inside the stretch worklet, whose grains
// crossfade the seam. A per-frame seek back clicked: probed over eight
// Fledermaus seams, +8.6 dB median at 100 % and +12.8 dB at 50 % over the
// music's own transients, against -1.8 / +1.3 dB for the worklet's wrap; and
// with no frames (a hidden pane) it would not wrap at all.
// ---------------------------------------------------------------------------

/** Each end plays this much before its boundary: the ends are onsets, the
 *  first to be heard whole and the one after the end not at all. */
const LOOP_LEAD_SEC = 0.03;
/** A loop shorter than this is not played (the wrap would be all crossfade). */
const LOOP_MIN_SEC = 0.1;
/** The grab tab inside each end, on both rulers, and how near a press must
 *  land to an end to take it. */
const LOOP_TAB_PX = 6;
const LOOP_GRAB_PX = 7;

/** A loop's musical ends in strip seconds, or null: by default the SET loop
 *  (what the audition wraps; none while one grows). */
function _loopStrip(L = activeLoop()) {
  if (!L || !_fix) return null;
  const t0 = _refToTarget(L.t0);
  const t1 = _refToTarget(L.t1);
  return Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0 ? { t0, t1 } : null;
}

/** What the audition wraps, {a, b} strip seconds: the ends less the lead,
 *  inside the recording; null without an active loop. */
function _loopPlaySpan() {
  const s = _loopStrip();
  const dur = _fix?.aud?.duration;
  if (!s || !(dur > 0)) return null;
  const a = Math.min(Math.max(0, s.t0 - LOOP_LEAD_SEC), dur);
  const b = Math.min(Math.max(0, s.t1 - LOOP_LEAD_SEC), dur);
  return b - a >= LOOP_MIN_SEC ? { a, b } : null;
}

/** Whether strip time t lies in the loop the audition plays. */
function _inLoop(t, span = _fix?.aud?.loopSpan) {
  return !!span && t >= span.a - 1e-3 && t < span.b;
}

/** Hand the loop to the audition: after a change to it, or to the target's
 *  grid (audio mode maps it through). Called from every redraw; cheap when
 *  nothing changed. Re-anchors the clock first, under the OLD span. */
function _audSyncLoop() {
  const a = _fix?.aud;
  if (!a?.ready) return;
  const span = _loopPlaySpan();
  const old = a.loopSpan || null;
  if ((span?.a ?? null) === (old?.a ?? null) && (span?.b ?? null) === (old?.b ?? null)) return;
  if (a.playing) {
    a.pos = _audPos();
    a.startedAt = a.ctx.currentTime;
  }
  a.loopSpan = span;
  if (a.stretch) _postLoop(a);
  else if (a.src) _applyNativeLoop(a, a.src);
}

function _postLoop(a) {
  const s = a.loopSpan;
  a.stretch.port.postMessage({ type: "loop", start: s ? s.a : null, end: s ? s.b : null });
}

/** The fallback path (no worklet): the buffer source's own loop, a hard
 *  splice. Only from before the loop's end: a source past it plays on. */
function _applyNativeLoop(a, src) {
  const s = a.loopSpan;
  if (s && a.pos < s.b) {
    src.loopStart = s.a;
    src.loopEnd = s.b;
    src.loop = true;
  } else src.loop = false;
}

// The loop belongs to the session, not to one entry: any change reaches the
// audition and the drawing of whichever correction is open.
onLoopChange(() => {
  if (!_fix) return;
  _audSyncLoop();
  _scheduleRedraw();
});

/**
 * The current page's playback slice: from its first group's live onset to
 * the next non-empty page's first onset (a page owns the music up to where
 * the next system begins; the last page runs to the end of the recording).
 * Null when the page carries no finite onset. Distinct from _pageWindow,
 * the strip's PADDED display window.
 */
function _pageTimeSlice() {
  const f = _fix;
  const own = _groupsOnPage(f.page);
  if (!own.length) return null;
  const startT = _groupStripTime(own[0]);
  if (!Number.isFinite(startT)) return null;
  let endT = f.aud?.duration ?? Infinity;
  for (let p = f.page + 1; p <= f.pageCount; p++) {
    const next = _groupsOnPage(p);
    if (next.length) {
      endT = _groupStripTime(next[0]);
      break;
    }
  }
  return { startT, endT };
}

/**
 * A marker interaction (a press or click on a tick, a score note, a marquee,
 * an edit key, a fix's replay) holds the playback it happens in: the page no
 * longer turns, the playback stops at the page end as with Auto-page off, and
 * the follower leaves the selection where the user put it. Auto-page itself
 * stays on; the next play the user starts (play button, Space) releases the
 * hold (student usability feedback, ruled by the user 2026-11-30: the page
 * used to turn on the mouseup that ended a drag).
 */
function _holdPlayback() {
  const f = _fix;
  if (!f) return;
  if (!f.playHeld) _scheduleRedraw(); // the run-on veil shows the hold
  f.playHeld = true;
}

/** Whether playback stops at the page end: Auto-page off, or a held playback. */
function _pagesHeld() {
  return _pageOnly || !!_fix?.playHeld;
}

/** In page-only mode an explicit play starts inside the page: a position
 *  outside the current page's slice snaps to its first onset − preroll. */
function _snapIntoPage() {
  const f = _fix;
  if (f.cont && _contActive()) {
    // Continuous: a play from outside the view starts at the view's left.
    const v = _contViewSpan();
    const at = _audPos();
    if (v && !(at >= v.t0 - 0.05 && at < v.t1 - 0.05)) _audSeek(Math.max(0, v.t0));
    return;
  }
  const w = _pageTimeSlice();
  if (!w) return;
  const pos = _audPos();
  if (pos >= w.startT - SEEK_PREROLL_SEC - 0.05 && pos < w.endT - 0.05) return;
  const ix = _groupIxAtTime(w.startT);
  if (ix !== -1) f.followFloor = { ix, untilT: w.startT };
  _audSeek(Math.max(0, w.startT - SEEK_PREROLL_SEC));
}

function _audToggle() {
  const a = _fix?.aud;
  if (!a?.ready) return;
  if (a.playing) _audPause();
  else {
    if (_fix.playHeld) _scheduleRedraw();
    _fix.playHeld = false; // a play the user starts is not held
    _fix.noteFollowHeld = false;
    if (_fix.cont) {
      _fix.cont.prevPlayT = null;
      _fix.cont.glide = null;
    }
    // A loop does not move the play (0.175.0, as in listening): from before
    // it, playback runs into it and loops; from after its end, it runs on.
    if (_pageOnly && !_fix.aud.loopSpan) _snapIntoPage();
    _audPlay();
  }
}

function _updatePlayBtn() {
  const f = _fix;
  if (!f || !f.els.playBtn) return;
  f.els.playBtn.disabled = !f.aud?.ready;
  updateTransportIcons(!!f.aud?.playing);
}

// ---------------------------------------------------------------------------
// Playback following (the orientation loop)
// ---------------------------------------------------------------------------

/** One playhead frame; keeps itself scheduled while playing. */
function _schedulePlayheadFrame() {
  const f = _fix;
  const a = f?.aud;
  if (!a || a.raf) return;
  a.raf = requestAnimationFrame(() => {
    if (_fix !== f || f.aud !== a) return;
    a.raf = 0;
    _paintPlayhead();
    if (a.playing) {
      // A loop growing under L: its end is the playhead.
      if (isLoopGrowing()) growTo(_targetToRef(_audPos()));
      _followPlayback();
      _schedulePlayheadFrame();
    }
  });
}

function _paintPlayhead() {
  const f = _fix;
  const canvas = f.els.playhead;
  const w = f.els.strip.clientWidth;
  const h = f.els.strip.clientHeight;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  const a = f.aud;
  _paintRefPlayhead(a?.ready ? _audPos() : null);
  if (!a?.ready) return;
  const x = _timeToStripX(_audPos());
  if (x === null || x < -PH_ARROW_HALF_W || x > w + PH_ARROW_HALF_W) return;
  // The bracket: one arrowhead just below the top ruler pointing down, one in
  // the gutter beneath the waveform (above the bottom ruler) pointing up, and
  // nothing between them.
  const R = _stripRulerH();
  ctx.fillStyle = f.playheadColor;
  ctx.globalAlpha = 0.95;
  _fillArrowhead(ctx, x, R + 1, 1);
  _fillArrowhead(ctx, x, h - R - 1, -1);
}

/**
 * Score-less: the reference pane's playhead, the same bracket as the strip's,
 * at the audition position mapped back through the recording's grid — so it
 * moves at warped speed, where the reference is at the moment heard.
 */
function _paintRefPlayhead(t) {
  const f = _fix;
  const canvas = f.els.refPlayhead;
  if (!canvas) return;
  const w = f.els.ref.clientWidth;
  const h = f.els.ref.clientHeight;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  f.refPlayhead = null; // test surface
  const view = t === null ? null : _refView();
  if (!view || !w) return;
  const refT = _targetToRef(t);
  const x = view.timeToX(refT);
  f.refPlayhead = { t, refT, x };
  if (!Number.isFinite(x) || x < -PH_ARROW_HALF_W || x > w + PH_ARROW_HALF_W) return;
  ctx.fillStyle =
    getComputedStyle(document.documentElement).getPropertyValue("--color-ref-playhead").trim() ||
    "#0d9488";
  ctx.globalAlpha = 0.95;
  _fillArrowhead(ctx, x, f.els.refLanes.offsetTop + 1, 1); // below the pane's ruler
  _fillArrowhead(ctx, x, h - 1, -1);
}

/** One filled arrowhead: base of width 2·PH_ARROW_HALF_W on `yBase`, apex
 *  PH_ARROW_H away in direction `dir` (+1 down, −1 up), apex exactly on x. */
function _fillArrowhead(ctx, x, yBase, dir) {
  ctx.beginPath();
  ctx.moveTo(x - PH_ARROW_HALF_W, yBase);
  ctx.lineTo(x + PH_ARROW_HALF_W, yBase);
  ctx.lineTo(x, yBase + dir * PH_ARROW_H);
  ctx.closePath();
  ctx.fill();
}

/**
 * The last onset group at or before reference time t (the groups' live ref
 * onsets are monotone — an alignment invariant), or -1 before the first.
 */
function _groupIxAtTime(t) {
  const gs = _fix.groups;
  if (!gs.length || _groupStripTime(gs[0]) > t) return -1;
  let lo = 0;
  let hi = gs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (_groupStripTime(gs[mid]) <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Selection follows the sounding onset during playback (pages turn with it),
 * and the sounding state — on at onset, off at offset, both read through the
 * corrected map — drives the score highlight's emphasis. After an explicit
 * seek-to-selected, the follower holds until the playhead reaches the
 * selected onset so the preroll cannot yank the selection backwards.
 */
function _followPlayback() {
  const f = _fix;
  const t = _audPos();
  if (f.cont && _contActive() && _contFollowFrame(t)) return;
  let ix = _groupIxAtTime(t);
  // A loop's played start lies its lead before the first onset: the onset
  // before it, perhaps a page back, is not the one sounding next.
  const loop = f.aud?.loopSpan;
  const inLoop = _inLoop(t, loop);
  if (inLoop) {
    const ls = _loopStrip();
    if (ls && t < ls.t0) ix = Math.max(ix, _groupIxAtTime(ls.t0 + 1e-6));
  }
  if (ix === -1) {
    _setSounding(false);
    return;
  }
  const floor = f.followFloor;
  if (floor && t < floor.untilT - 1e-3) {
    if (ix < floor.ix) {
      _setSounding(false);
      return;
    }
  } else if (floor) {
    f.followFloor = null;
  }
  // Inside a loop nothing stops playback but the loop's own wrap: held, or
  // with Auto-page off, the page stays and so does the selection.
  if (inLoop && _pagesHeld() && f.groups[ix].page !== f.page) {
    _setSounding(false);
    return;
  }
  // Page-only playback (Auto-page off, or held): pause at the page boundary
  // instead of turning the page.
  if (_pagesHeld() && f.groups[ix].page > f.page && !inLoop) {
    // The run-on: past the page end, playback goes on for _runOnSec with the
    // page and the selection left alone, then stops back at the page end.
    const endT = _pageTimeSlice()?.endT ?? _groupStripTime(f.groups[ix]);
    if (t < endT + _runOnSec) {
      _setSounding(false);
      return;
    }
    _audPause();
    _audSeek(Math.max(0, endT - 0.01));
    return;
  }
  // A pressed tick owns the selection until it is released: following here
  // would take the grabbed onset's highlight away mid-drag. A held playback
  // leaves it where the user put it for the rest of the playback.
  if (((f.drag && !f.drag.keyboard) || f.playHeld) && ix !== f.selGroupIx) {
    _setSounding(false);
    return;
  }
  if (ix !== f.selGroupIx) _select(ix, { seek: false, reveal: false });
  const g = f.groups[ix];
  let offEnd = Infinity;
  if (Array.isArray(scoreAlignment?.ref_offset)) {
    offEnd = -Infinity;
    for (const e of g.eventIxs) {
      const v = _eventStripOff(e);
      if (Number.isFinite(v) && v > offEnd) offEnd = v;
    }
  }
  _setSounding(t >= _groupStripTime(g) - 1e-3 && t <= offEnd);
}

function _setSounding(on) {
  const f = _fix;
  const target = on ? f.selGroupIx : null;
  if (f.soundingGroupIx === target) return;
  f.soundingGroupIx = target;
  f.els.scoreSvg.querySelectorAll(".fix-note-sel").forEach((el) => {
    el.classList.toggle("fix-note-sounding", on);
  });
}

// ---------------------------------------------------------------------------
// Anchor commits: model + worker realign + undo entry (the edit loop's core)
// ---------------------------------------------------------------------------

/**
 * Ask the worker to refill one segment; single in-flight by construction.
 *
 * The left anchor's chord voices (events after iA at the same quarter: rows
 * that differ only in their offset) are interior to the segment but belong to
 * the anchor's tick, so they take its time. Left to the worker they were
 * guided by their PRE-fix times, a stale knot at the segment's very start,
 * and came back where the old alignment had them: the tick moved, the synth
 * still sounded that note late (Donau m. 6, the horn under a coinciding
 * tremolo stroke, 2026-10-21).
 *
 * The method is _refillMethod()'s. priorA / priorB are the two bounding
 * events' times BEFORE this edit, which the 'shift' method needs to know what
 * each anchor corrected (omitted: no correction at that end, as for an anchor
 * that did not move, a horizon note, or a corner).
 */
async function _realignSegmentViaWorker(segment, priorRef, priorA = null, priorB = null) {
  const voices = _anchorVoiceCount(segment);
  const prior = priorRef.slice();
  for (let k = 0; k < voices; k++) prior[k] = segment.tA;
  const method = _refillMethod();
  const worker = _ensureWorker();
  const reply = await new Promise((resolve, reject) => {
    _pendingRealign = { resolve, reject };
    worker.postMessage({
      type: "fix_realign",
      iA: segment.iA,
      tA: segment.tA,
      iB: segment.iB,
      tB: segment.tB,
      priorRef: prior,
      method,
      priorA: Number.isFinite(priorA) ? priorA : null,
      priorB: Number.isFinite(priorB) ? priorB : null,
    });
  });
  for (let k = 0; k < voices; k++) reply.result.ref_onset[k] = segment.tA;
  _refillMethodsUsed.add(method);
  return reply;
}

/** How many events directly after a segment's left anchor share its quarter. */
function _anchorVoiceCount(segment) {
  const qOn = _fix?.qOn;
  if (!qOn || segment.iA < 0) return 0;
  const k = qKey(qOn[segment.iA]);
  let n = 0;
  while (segment.iA + 1 + n < segment.iB && qKey(qOn[segment.iA + 1 + n]) === k) n++;
  return n;
}

// ---------------------------------------------------------------------------
// The spans a fix changes (Werner Goebl's feedback, 2026-09-29): nothing
// BEHIND a fix moves — behind it only the offsets follow, linearly, and in
// audio mode the raster between the ticks; AHEAD, the refill reaches the next
// anchor or the horizon (auto re-align), or only the fix's own group until
// Re-align (auto re-align off). See _autoRealign.
// ---------------------------------------------------------------------------

/**
 * Where the reference's aligned music ends — the corner of a refill with no
 * anchor or horizon ahead. Open-ended alignment's alignedTo, not the file's
 * end: a corner there pulled the last notes +4.4 s into the applause on the
 * HQ corpus (2026-09-29).
 */
function _pieceEndT(tA) {
  const dur = _refDuration();
  const rec = loadedAlignmentJSON?.body?.audio?.[_fix.refFile];
  const to = rec && !Array.isArray(rec) ? Number(rec.alignedTo) : NaN;
  return Number.isFinite(to) && to > tA + ANCHOR_EPS_SEC && to < dur ? to : dur;
}

/** Score↔ref: the span behind a fix of event i — from the previous group's
 *  anchor event to i, its onsets KEPT, its offsets following linearly. Null
 *  for the first group. */
function _leftSpan(groupIx, i, t) {
  const prevG = _fix.groups[groupIx - 1];
  if (!prevG) return null;
  const iA = _anchorEventOf(prevG);
  if (!(iA < i)) return null;
  return {
    iA,
    tA: scoreAlignment.ref_onset[iA],
    iB: i,
    tB: t,
    interiorCount: i - iA - 1,
    local: true,
    keepOnsets: true,
  };
}

// ---------------------------------------------------------------------------
// Backward drags push (the user's ruling, 2026-10-21): automatic re-alignment
// stays future-only, but a tick may be dragged into the past. The ticks
// behind it stay put until the dragged one comes within PUSH_BUFFER_SEC of
// its neighbour; that neighbour is then pushed along, keeping the buffer, and
// so on back, one tick at a time. An anchored tick is never pushed: the drag
// stops short of the buffers it would need. Two ticks already closer than the
// buffer keep their own gap, so a touched tick never jumps.
//
// With Bend on (the user's ruling, 2026-10-27, after a discussion with Werner
// Goebl), the ticks behind also BEND back with it: each moves by the drag's
// displacement times a one-sided Gaussian of its distance behind the dragged
// tick, of width σ = Bend, scaled to reach exactly zero at the previous anchor
// (or 4σ back, or the wall, or the start, whichever is nearest), so nothing
// beyond moves. The legacy marker drag's warp (removed 0.61.0) was symmetric
// and never reached zero. A bend alone reverses neighbours once the drag
// exceeds ~1.65σ (the Gaussian's steepest slope is 1/(σ√e)), so two clamping
// passes follow it, each keeping the push's buffer: time stays monotonic.
// ---------------------------------------------------------------------------

/** The gap a backward drag keeps before it pushes the tick behind along. */
const PUSH_BUFFER_SEC = 0.03;
/** How far back the Bend reaches, in widths: g(4σ) ≈ 3·10⁻⁴, and the
 *  rescaling makes it exactly zero there. */
const BEND_REACH_SIGMAS = 4;

/** Whether a group carries an anchor (in audio mode: a target anchor on its
 *  reference onset). */
function _groupAnchored(g) {
  const f = _fix;
  if (f.mode === "audio") {
    return !!_groupTargetAnchor(g);
  }
  return g.eventIxs.some((e) => findAnchor(_corrections, e));
}

/** Audio mode: a target anchor behind refT that sits on no tick still bounds
 *  the push (its strip time), else -Infinity. */
function _pushWall(refT) {
  const f = _fix;
  if (f.mode !== "audio") return -Infinity;
  const { prev } = neighbourTargetAnchors(_corrections, f.targetFile, refT);
  return prev ? prev.t : -Infinity;
}

/**
 * The Bend's targets for a backward drag of group gix from t0 to t: a map
 * group index → bent time for every unanchored tick between the bend's floor
 * and the drag (empty with Bend off), already clamped from the floor forward
 * so no bent tick comes closer to the one behind it than the buffer (or than
 * their own gap, if already closer). The floor is the nearest of the previous
 * anchored tick, the wall, the start, and BEND_REACH_SIGMAS·σ back.
 */
function _bendTargets(gix, t0, t, wall) {
  const f = _fix;
  const bent = new Map();
  const sigma = _bendSec;
  if (!(sigma > 0) || !(t < t0)) return bent;
  const start = f.mode === "audio" ? _targetGrid()[0] : 0;
  let floor = Math.max(t0 - BEND_REACH_SIGMAS * sigma, wall, start);
  // The region: ticks strictly after the floor, back to the first anchored one.
  let k = gix - 1;
  for (; k >= 0; k--) {
    const old = _groupStripTime(f.groups[k]);
    if (!(old > floor)) break;
    if (_groupAnchored(f.groups[k])) {
      floor = old;
      break;
    }
  }
  const g = (d) => Math.exp(-(d * d) / (2 * sigma * sigma));
  const gF = g(t0 - floor);
  const dt = t - t0;
  // From the floor forward: the bend, then the lower clamp against the tick
  // or wall behind, keeping the buffer; the start bounds without one, as in
  // _pushFloor.
  const tk = k >= 0 ? _groupStripTime(f.groups[k]) : -Infinity;
  let prev = Math.max(tk, wall, start);
  let prevOld = prev;
  let prevGap = prev === tk || prev === wall;
  for (let j = k + 1; j < gix; j++) {
    const old = _groupStripTime(f.groups[j]);
    const w = Math.max(0, (g(t0 - old) - gF) / (1 - gF));
    const lo = prev + (prevGap ? Math.min(PUSH_BUFFER_SEC, Math.max(0, old - prevOld)) : 0);
    const to = Math.min(old, Math.max(old + dt * w, lo));
    bent.set(j, to);
    prev = to;
    prevOld = old;
    prevGap = true;
  }
  return bent;
}

/**
 * Which ticks a backward drag of group gix to strip time t moves, and where:
 * `moves` nearest first, each {ix, from, to} (a bent tick is listed even where
 * it barely moves, so the push map's knots hold it); `stopIx` the first group
 * left in place (-1: none), and `stopT` its time (or the wall / floor). The
 * upper clamp runs from the drag back: a tick is pushed when it comes within
 * the buffer of the one ahead of it, bent or not.
 */
function _pushPlan(gix, t) {
  const f = _fix;
  const wall = _pushWall(_groupKeyRefT(f.groups[gix]));
  const t0 = _groupStripTime(f.groups[gix]);
  const bent = _bendTargets(gix, t0, t, wall);
  const moves = [];
  let next = t;
  let nextOld = t0;
  let j = gix - 1;
  for (; j >= 0; j--) {
    const old = _groupStripTime(f.groups[j]);
    if (!(old > wall)) break;
    const limit = next - Math.min(PUSH_BUFFER_SEC, Math.max(0, nextOld - old));
    const isBent = bent.has(j);
    if ((!isBent && old <= limit) || _groupAnchored(f.groups[j])) break;
    const to = Math.min(isBent ? bent.get(j) : old, limit);
    moves.push({ ix: j, from: old, to });
    next = to;
    nextOld = old;
  }
  const stopT = j >= 0 ? Math.max(_groupStripTime(f.groups[j]), wall) : wall;
  return { moves, stopIx: j, stopT };
}

/**
 * The lowest strip time group gix may be dragged to: every tick behind it
 * pushed to its buffer against the next, up against the nearest anchored one
 * (or an audio-mode wall), else against `floor` (the file's start). An anchor
 * is never pushed, so no buffer is kept against it — only the ANCHOR_EPS the
 * bounds add: a grace note's anchor sat 40 ms (buffer + eps) ahead of its main
 * note, longer than the interval itself (Werner, m. 79, 2026-11-11).
 */
function _pushFloor(gix, floor) {
  const f = _fix;
  const wall = _pushWall(_groupKeyRefT(f.groups[gix]));
  let acc = 0;
  let nextOld = _groupStripTime(f.groups[gix]);
  for (let j = gix - 1; j >= 0; j--) {
    const old = _groupStripTime(f.groups[j]);
    if (!(old > wall)) return wall + acc;
    if (_groupAnchored(f.groups[j])) return old + acc;
    acc += Math.min(PUSH_BUFFER_SEC, Math.max(0, nextOld - old));
    nextOld = old;
  }
  return Math.max(floor, wall) + acc;
}

/**
 * The piecewise-linear map a push applies to times between the first tick
 * left in place and the fix: through every pushed tick's (from, to) and the
 * fix's (t0, t). Below the first knot it is the identity when a tick stayed
 * in place, else a shift; past t0 it shifts with the fix (an offset sounding
 * across the fix).
 */
function _pushMap(knots, t0, t) {
  return (v) => {
    if (v >= t0) return v + (t - t0);
    if (v <= knots[0].from) return v + (knots[0].to - knots[0].from);
    for (let k = 1; k < knots.length; k++) {
      const a = knots[k - 1];
      const b = knots[k];
      if (v <= b.from) {
        const span = b.from - a.from;
        return span > 0 ? a.to + ((v - a.from) * (b.to - a.to)) / span : b.to;
      }
    }
    return v + (t - t0);
  };
}

/** The knots of a push, ascending: the tick left in place (identity), the
 *  pushed ticks, and the fix. */
function _pushKnots(plan, t0, t, leftT) {
  const knots = [];
  if (Number.isFinite(leftT)) knots.push({ from: leftT, to: leftT });
  for (let k = plan.moves.length - 1; k >= 0; k--) {
    knots.push({ from: plan.moves[k].from, to: plan.moves[k].to });
  }
  knots.push({ from: t0, to: t });
  return knots;
}

/**
 * Score↔ref: the span a backward fix of event i (group gix) changes when it
 * pushes ticks: from the first tick left in place (its first event, so its
 * chord voices map onto themselves) to i. Every event between follows the
 * push map — a pushed tick's voices land on it, the events between ticks
 * (tremolo strokes) follow linearly between their neighbours.
 */
function _pushSpan(gix, i, t0, t, plan) {
  const f = _fix;
  const stop = plan.stopIx >= 0 ? f.groups[plan.stopIx] : null;
  const iA = stop ? stop.eventIxs[0] : -1;
  const knots = _pushKnots(plan, t0, t, stop ? plan.stopT : NaN);
  return {
    iA,
    tA: stop ? plan.stopT : knots[0].to,
    iB: i,
    tB: t,
    interiorCount: i - iA - 1,
    local: true,
    push: { knots, t0 },
  };
}

/** The push map applied to a push span's interior onsets and offsets. */
function _pushFill(seg) {
  const refOn = scoreAlignment.ref_onset;
  const refOff = scoreAlignment.ref_offset;
  const map = _pushMap(seg.push.knots, seg.push.t0, seg.tB);
  const on = [];
  const off = [];
  for (let e = seg.iA + 1; e < seg.iB; e++) {
    on.push(map(refOn[e]));
    off.push(map(refOff[e]));
  }
  return {
    ref_onset: on,
    ref_offset: off,
    anchor_a_offset: seg.iA >= 0 ? map(refOff[seg.iA]) : null,
    hop: 0,
  };
}

/** Score↔ref: the refill ahead of event i at time t — to the next anchor or
 *  the first onset group at or past the horizon, whichever comes first (that
 *  group's current time is the corner), else to where the music ends. */
function _aheadSpan(i, t) {
  const f = _fix;
  const refOn = scoreAlignment.ref_onset;
  const { next } = neighbourAnchors(_corrections, i);
  let iB = next ? next.i : f.nEvents;
  let horizon = false;
  if (Number.isFinite(_horizonSec)) {
    const tH = t + _horizonSec;
    for (let e = i + 1; e < iB; e++) {
      if (refOn[e] >= tH && f.qOn[e] > f.qOn[e - 1]) {
        iB = e;
        horizon = true;
        break;
      }
    }
  }
  const tB = horizon ? refOn[iB] : next ? next.t : _pieceEndT(t);
  return { iA: i, tA: t, iB, tB, interiorCount: Math.max(0, iB - i - 1), horizon };
}

/** Score↔ref, auto re-align off: the fix's own group follows it, up to the
 *  next group, which stays put until Re-align. */
function _nextLocalSpan(groupIx, i, t) {
  const f = _fix;
  const nextG = f.groups[groupIx + 1];
  const { next } = neighbourAnchors(_corrections, i);
  let iB = nextG ? nextG.eventIxs[0] : f.nEvents;
  if (next && next.i < iB) iB = next.i;
  const tB = iB < f.nEvents ? scoreAlignment.ref_onset[iB] : _pieceEndT(t);
  return { iA: i, tA: t, iB, tB, interiorCount: Math.max(0, iB - i - 1), local: true };
}

/**
 * Audio mode: the raster samples behind a fix at refT that follow it
 * linearly. The first sample past the previous tick is KEPT, and it is the
 * fill's left knot, so the previous tick's projection (interpolated from the
 * samples around it) cannot move. `tFloor` is the lowest target time the fix
 * may take: past the previous tick and past that kept sample.
 *
 * Only an ANCHORED previous tick needs that sample kept (moving it would undo
 * the anchor; _dragBounds stops a drag there, so the commit never refuses
 * what the drag allowed). A free one may move: a fix dropped before the kept
 * sample refills from the previous tick itself, and that tick shifts a little
 * with the sample it is interpolated from, as a pushed tick would — refusing
 * the drop ("not before the previous onset") snapped the tick back to where
 * the drag began (Werner, m. 79).
 */
function _leftGridSpan(groupIx, refT, t) {
  const f = _fix;
  const refGrid = alignmentGrids[f.refFile];
  const grid = _targetGrid();
  const prevG = f.groups[groupIx - 1];
  const { prev } = neighbourTargetAnchors(_corrections, f.targetFile, refT);
  let refPrev = prevG ? _groupKeyRefT(prevG) : refGrid[0];
  if (prev && prev.refT > refPrev) refPrev = prev.refT;
  const k0 = rasterAfter(refGrid, refPrev);
  const kHi = rasterBefore(refGrid, refT);
  const prevAnchored = !!prev && prev.refT >= refPrev - REF_T_EPS;
  const base = prevAnchored ? prev.t : _refToTarget(refPrev);
  if (k0 <= kHi && !prevAnchored && t > base && t <= grid[k0]) {
    return {
      refA: refPrev,
      tA: base,
      refB: refT,
      tB: t,
      kLo: k0,
      kHi,
      interiorCount: kHi - k0 + 1,
      local: true,
      tFloor: base,
    };
  }
  let tFloor = base;
  if (k0 <= kHi) tFloor = Math.max(tFloor, grid[k0]);
  const kLo = k0 + 1;
  return {
    refA: k0 <= kHi ? refGrid[k0] : refPrev,
    tA: k0 <= kHi ? grid[k0] : tFloor,
    refB: refT,
    tB: t,
    kLo,
    kHi,
    interiorCount: Math.max(0, kHi - kLo + 1),
    local: true,
    tFloor,
    // The sample an anchored previous tick holds in place: the drag's floor.
    kept: prevAnchored && k0 <= kHi ? grid[k0] : null,
  };
}

/**
 * Audio mode: the raster a backward fix that pushes ticks changes, the twin
 * of _pushSpan. Every sample after the first tick left in place (or the wall,
 * or the grid's frozen first sample), up to the fix, follows the push map —
 * except the first sample past it, KEPT when it lies before the pushed ticks,
 * so the projection of the tick left in place (an anchor, perhaps) cannot
 * move.
 */
function _pushGridSpan(refT, t0, t, plan) {
  const f = _fix;
  const refGrid = alignmentGrids[f.refFile];
  const grid = _targetGrid();
  const kHi = rasterBefore(refGrid, refT);
  const L = Number.isFinite(plan.stopT) ? Math.max(plan.stopT, grid[0]) : grid[0];
  let kLo = kHi + 1;
  while (kLo > 0 && grid[kLo - 1] > L) kLo--;
  let left = L;
  const earliest = plan.moves[plan.moves.length - 1].to;
  if (kLo <= kHi && grid[kLo] < earliest) {
    left = grid[kLo];
    kLo++;
  }
  return {
    refA: kLo > 0 ? refGrid[kLo - 1] : refGrid[0],
    tA: left,
    refB: refT,
    tB: t,
    kLo,
    kHi,
    interiorCount: Math.max(0, kHi - kLo + 1),
    local: true,
    push: { knots: _pushKnots(plan, t0, t, left), t0 },
    tFloor: left,
  };
}

/** Audio mode, auto re-align off: the raster samples between a fix and the
 *  next tick follow it linearly; the last sample before the next tick is kept
 *  (the next tick's projection cannot move). `tCeil` mirrors _leftGridSpan's
 *  floor. */
function _nextLocalGridSpan(groupIx, refT, t) {
  const f = _fix;
  const refGrid = alignmentGrids[f.refFile];
  const grid = _targetGrid();
  const last = refGrid.length - 1;
  const nextG = f.groups[groupIx + 1];
  const { next } = neighbourTargetAnchors(_corrections, f.targetFile, refT);
  let refNext = nextG ? _groupKeyRefT(nextG) : refGrid[last];
  if (next && next.refT < refNext) refNext = next.refT;
  const k1 = rasterBefore(refGrid, refNext);
  const kLo = rasterAfter(refGrid, refT);
  let tCeil = next && next.refT <= refNext + REF_T_EPS ? next.t : _refToTarget(refNext);
  if (k1 >= kLo) tCeil = Math.min(tCeil, grid[k1]);
  const kHi = k1 - 1;
  return {
    refA: refT,
    tA: t,
    refB: k1 >= kLo ? refGrid[k1] : refNext,
    tB: k1 >= kLo ? grid[k1] : tCeil,
    kLo,
    kHi,
    interiorCount: Math.max(0, kHi - kLo + 1),
    local: true,
    tCeil,
  };
}

/** Audio mode: the grid refill ahead of a fix at (refT, t) — to the next
 *  target anchor or the first raster sample at or past the horizon, whichever
 *  comes first (that sample keeps its value as the corner), else to the
 *  grid's frozen last sample. */
function _aheadGridSpan(refT, t) {
  const f = _fix;
  const refGrid = alignmentGrids[f.refFile];
  const grid = _targetGrid();
  const last = refGrid.length - 1;
  const { next } = neighbourTargetAnchors(_corrections, f.targetFile, refT);
  const kLo = rasterAfter(refGrid, refT);
  let kHi = next ? rasterBefore(refGrid, next.refT) : last - 1;
  let refB = next ? next.refT : refGrid[last];
  let tB = next ? next.t : grid[last];
  let horizon = false;
  if (Number.isFinite(_horizonSec)) {
    const tH = t + _horizonSec;
    for (let k = kLo; k <= kHi; k++) {
      if (grid[k] >= tH) {
        refB = refGrid[k];
        tB = grid[k];
        kHi = k - 1;
        horizon = true;
        break;
      }
    }
  }
  return {
    refA: refT,
    tA: t,
    refB,
    tB,
    kLo,
    kHi,
    interiorCount: Math.max(0, kHi - kLo + 1),
    horizon,
  };
}

/** The pending (not yet re-aligned) fixes: add / drop one by its key. */
function _addPending(f, key) {
  const same = (p) =>
    key.refT !== undefined ? Math.abs(p.refT - key.refT) <= REF_T_EPS : p.i === key.i;
  if (!f.pending.some(same)) f.pending.push({ ...key });
  f.exitFlushTried = false; // a new wait deserves its own refill at exit
}
function _dropPending(f, key) {
  f.pending = f.pending.filter((p) =>
    key.refT !== undefined ? Math.abs(p.refT - key.refT) > REF_T_EPS : p.i !== key.i,
  );
}

/**
 * Commit an anchor on a group: 'drag' pins event i at a new time t and
 * auto-realigns the flanking segments (worker fix_realign on cached features,
 * stored params — no fast parameters); 'approve' pins the CURRENT value with
 * zero data change. Both push one fix-anchor snapshot entry onto listen.js's
 * unified undo stack and re-serialize header.corrections, the durable record.
 * A drag ends with auto-replay from just before the previous anchor (RULED).
 */
async function _commitAnchor(groupIx, t, kind) {
  const f = _fix;
  if (!f || f.realignBusy || !Number.isFinite(t)) return;
  if (f.mode === "audio") return _commitGridAnchor(groupIx, t, kind);
  const g = f.groups[groupIx];
  if (!g) return;
  const i = _anchorEventOf(g);
  const refOn = scoreAlignment.ref_onset;
  const refOff = scoreAlignment.ref_offset;
  if (!Array.isArray(refOff)) {
    _announce("This alignment has no ref_offset table; corrections need one.");
    return;
  }
  const dur = _refDuration();
  if (!(dur > 0)) return;
  const ctx = { nEvents: f.nEvents, refDuration: dur };
  if (!_pristine) _pristine = { on: refOn.slice(), off: refOff.slice() };

  const prevRecord = findAnchor(_corrections, i);
  // A gap endpoint STAYS a gap endpoint (increment 4's ruling): a drag, an
  // approve, or S on it moves that boundary and keeps the label, so the
  // commit's kind becomes 'gap' — the zero-data branch below still keys on
  // what the gesture was.
  const approve = kind === "approve";
  if (prevRecord?.kind === "gap") kind = "gap";
  const entry = {
    type: "fix-anchor",
    i,
    q: f.qOn[i],
    t,
    kind,
    barHint: _barOfQuarter(f.qOn[i]),
    prevAnchor: prevRecord ? { ...prevRecord } : null,
    dissolvedGaps:
      prevRecord?.kind === "gap" && kind !== "gap"
        ? _corrections.gaps
            .filter((gp) => gp.i === i || gp.i + 1 === i)
            .map((gp) => ({ ...gp }))
        : [],
    selfBefore: { on: refOn[i], off: refOff[i] },
    selfAfter: null,
    segments: [],
    anchorOffsets: [],
    window: null,
  };
  // Behind a fix nothing is re-aligned. Every onset behind it keeps its value,
  // except the ticks a BACKWARD fix pushes along (the drag bounds keep it
  // short of any anchor). A commit that gets here out of bounds anyway is
  // refused before the model changes.
  const plan = !approve && t < refOn[i] ? _pushPlan(groupIx, t) : null;
  const left = plan?.moves.length
    ? _pushSpan(groupIx, i, refOn[i], t, plan)
    : _leftSpan(groupIx, i, t);
  if (!approve && left && !(left.tA < t)) {
    _announce("Cannot anchor here: not before the previous onset.");
    return;
  }
  let segs;
  try {
    setAnchor(_corrections, { i, q: entry.q, t, kind, ts: Date.now() }, ctx);
    // A drag, a nudge, S, or Enter on a DISTRIBUTED tick makes it an ordinary
    // anchor: the gesture is the review the distribution was waiting for.
    delete findAnchor(_corrections, i).distributed;
    segs = [
      ...(left ? [left] : []),
      _autoRealign ? _aheadSpan(i, t) : _nextLocalSpan(groupIx, i, t),
    ];
  } catch (err) {
    _announce(`Cannot anchor here: ${err.message}`);
    return;
  }

  if (approve) {
    entry.selfAfter = { ...entry.selfBefore };
    f.lastCommit = { kind, i, t, realigned: 0, linear: 0, degenerate: 0 };
    _pushCommitEntry(entry);
    _syncCorrectionsHeader();
    _scheduleRedraw();
    return;
  }

  _setRealignBusy(f, true);
  _setChip(
    "realign",
    _batch
      ? `Moving ${_batch.done + 1} of ${_batch.total} — realigning…`
      : "Realigning around the fix…",
  );
  applyAnchorValue(refOn, i, t);
  let linearFilled = 0;
  let localFilled = 0;
  let realigned = 0;
  try {
    for (const seg of segs) {
      let res;
      if (seg.interiorCount <= 0 || seg.local) {
        // Nothing to refill, but the left-boundary anchor's own OFFSET
        // still lives inside this span and must follow it: skipping here
        // left the offset stale, so a rightward drag beside an existing
        // anchor could leave offset ≤ onset and the synth rendered the
        // note as a 20 ms blip (the first-note stutter). A GAP span keeps
        // the note's length instead of stretching it across the applause.
        // A LOCAL span (behind the fix, or its own group with auto re-align
        // off) never goes to the worker: it follows linearly, or — behind a
        // backward fix that pushes ticks — by the push map, which may reach
        // back to the first onset.
        if (seg.iA < 0 && !seg.push) continue;
        res = seg.push
          ? _pushFill(seg)
          : seg.interiorCount <= 0 && findGap(_corrections, seg.iA)
            ? _gapSpanFill(seg, entry)
            : _linearFill(seg);
        if (seg.local) localFilled++;
      } else {
        const priorRef = refOn.slice(seg.iA + 1, seg.iB);
        // The fixed tick's time before this edit: what its anchor corrected.
        const was = entry.selfBefore.on;
        try {
          const reply = await _realignSegmentViaWorker(
            seg,
            priorRef,
            seg.iA === i ? was : null,
            seg.iB === i ? was : null,
          );
          if (_fix !== f) throw new Error("fix mode exited during the realign");
          res = reply.result;
          realigned++;
        } catch (err) {
          // A span squeezed between close anchors can have too few analysis
          // frames for DTW (the worker refuses honestly). At that scale a
          // linear fill IS the right refill — interior events sit within a
          // breath of both anchors — so the commit proceeds instead of
          // failing the whole gesture (first real-corpus session got stuck
          // exactly here, with every flanking segment eventually tiny).
          if (_fix === f && /too short to align/.test(err?.message || "")) {
            res = _linearFill(seg);
            linearFilled++;
          } else {
            throw err;
          }
        }
      }
      const before = applySegment(refOn, refOff, seg, res.ref_onset, res.ref_offset);
      entry.segments.push({
        iA: seg.iA,
        iB: seg.iB,
        interiorCount: seg.interiorCount,
        beforeOn: before.beforeOn,
        beforeOff: before.beforeOff,
        afterOn: res.ref_onset.slice(),
        afterOff: res.ref_offset.slice(),
      });
      // The left-boundary anchor's own OFFSET falls inside the segment and
      // comes back remapped; the dragged event's offset arrives this way too
      // (as the right segment's iA) and is covered by selfBefore/selfAfter.
      if (res.anchor_a_offset != null && seg.iA >= 0) {
        if (seg.iA !== i) {
          entry.anchorOffsets.push({
            i: seg.iA,
            before: refOff[seg.iA],
            after: res.anchor_a_offset,
          });
        }
        refOff[seg.iA] = res.anchor_a_offset;
      }
    }
  } catch (err) {
    _rollbackCommit(entry);
    // The chip truncates; the console gets the whole story (a PythonError
    // message carries the worker's full traceback).
    console.error(
      "fix mode: realign failed, fix rolled back — anchor",
      { i, t, kind },
      "segments",
      segs,
      "\n",
      err,
    );
    if (_fix === f) {
      _setRealignBusy(f, false);
      _setChip(
        "error",
        `Realign failed (${err.message}) — the fix was rolled back`,
      );
      _scheduleRedraw();
    }
    return;
  }
  entry.selfAfter = { on: refOn[i], off: refOff[i] };
  entry.window = { t0: segs[0].tA, t1: segs[segs.length - 1].tB };
  // Offsets may now legitimately reach past the window's right edge, so the
  // right ear is re-rendered out to the furthest offset the commit wrote —
  // otherwise a lengthened note keeps its old, shorter tail. And a canary on
  // the invariant every degenerate-offset bug has broken so far: an offset at
  // or before its own onset, which the synth floors at 20 ms and the ear hears
  // as a dropped note. Two real data bugs hid behind that floor; if this ever
  // fires there is a third.
  const iLo = Math.max(0, segs[0].iA);
  const iHi = Math.min(f.nEvents - 1, segs[segs.length - 1].iB);
  let degenerate = 0;
  let renderT1 = entry.window.t1;
  for (let k = iLo; k <= iHi; k++) {
    const onK = refOn[k];
    const offK = refOff[k];
    if (!Number.isFinite(onK)) continue;
    if (Number.isFinite(offK) && offK <= onK) degenerate++;
    // The renderer floors a note's sounding length, so the re-render has to
    // reach past a short note's data offset as well.
    const end = onK + _soundingDur(refOn, refOff, k);
    if (end > renderT1) renderT1 = end;
  }
  entry.renderT1 = renderT1;
  if (degenerate) {
    console.warn(
      `fix mode: commit left ${degenerate} event(s) in [${iLo}, ${iHi}] with ` +
        "ref_offset <= ref_onset — the synth will floor them at 20 ms",
      { i, t, kind },
    );
  }
  _setRealignBusy(f, false);
  f.lastCommit = { kind, i, t, realigned, linear: linearFilled, local: localFilled, degenerate };
  // Auto-anchor off: the anchor that bounded the realign comes off again —
  // the times stay, the tick is free. With nothing pinned, nothing waits.
  if (kind === "drag" && !_autoAnchor && !entry.prevAnchor) {
    entry.floating = true;
    const at = _corrections.anchors.findIndex((a) => a.i === i);
    if (at !== -1) _corrections.anchors.splice(at, 1);
  }
  // Auto re-align off: the span ahead waits for Re-align (Shift+R).
  const pending = !_autoRealign && !entry.floating;
  if (pending) {
    entry.pendingAhead = true;
    _addPending(f, { i, before: entry.selfBefore.on });
  }
  // The commit's console trail. Every "the note I fixed does not sound" report
  // so far has come down to one of three numbers: the note's duration (a
  // collapsed offset is floored at 20 ms), the peak actually rendered into the
  // synth ear, and — separately — what the stretch worklet holds, since
  // playback reads the worklet's own copy and not the AudioBuffer beside it.
  const fmt = (v) => (Number.isFinite(v) ? v.toFixed(4) : String(v));
  const audit = _noteAudit(i);
  const leftAudit = segs[0].iA >= 0 ? _noteAudit(segs[0].iA) : null;
  console.log(
    `fix mode: ${kind} on event ${i} (bar ${entry.barHint ?? "?"}) — onset ` +
      `${fmt(entry.selfBefore.on)} → ${fmt(audit.on)}, offset ` +
      `${fmt(entry.selfBefore.off)} → ${fmt(audit.off)}, duration ` +
      `${fmt(entry.selfBefore.off - entry.selfBefore.on)} → ${fmt(audit.dur)} s` +
      (audit.soundingEnd !== null && audit.soundingEnd - audit.on > audit.dur + 1e-3
        ? ` (sounding ${fmt(audit.soundingEnd - audit.on)} s — the audibility floor)`
        : "") +
      "; " +
      `synth ear over the note: peak ${fmt(audit.bufferPeak)} over ` +
      `${audit.samples} samples; realigned ${realigned}, linear ` +
      `${linearFilled}, degenerate ${degenerate}; re-render [` +
      `${fmt(entry.window.t0)}, ${fmt(entry.renderT1)}]` +
      (leftAudit
        ? `; previous anchor event ${leftAudit.i}: ${fmt(leftAudit.on)}–` +
          `${fmt(leftAudit.off)} (dur ${fmt(leftAudit.dur)} s, peak ` +
          `${fmt(leftAudit.bufferPeak)})`
        : ""),
  );
  if (f.aud?.stretch && Number.isFinite(audit.on)) {
    const pt1 = audit.soundingEnd ?? audit.on + MIN_SOUND_SEC;
    _workletProbe(audit.on, pt1)
      .then((p) => {
        if (!p?.ch1) return;
        const stale = audit.bufferPeak > 1e-4 && p.ch1.peak < 1e-4;
        const line =
          `fix mode: playback's own copy over event ${i} — synth peak ` +
          `${fmt(p.ch1.peak)}, recording peak ${fmt(p.ch0?.peak)}`;
        if (stale) {
          console.warn(
            `${line} — MISMATCH: the buffer holds the note but the worklet ` +
              "playback reads does not, so it will not sound",
          );
        } else {
          console.log(line);
        }
      })
      .catch(() => {});
  }
  _pushCommitEntry(entry);
  _syncCorrectionsHeader();
  _setChip(
    "ready",
    pending ? "Pinned — the span ahead waits for Re-align (Shift+R)" : "Correction engine ready",
  );
  _syncRealignUi();
  _auditionRerender(entry.window.t0, entry.renderT1);
  _scheduleRedraw();
  // Auto-replay from just before the previous tick: the changed span starts
  // there, so the ear re-checks exactly what the fix changed. Kept even when
  // suppressed, because R replays it on demand.
  _lastReplay = {
    t0: entry.window.t0,
    fixedT: entry.t,
  };
  if (_batch) {
    // A batch replays ONCE at its end, from its first fix to its last.
    _batch.first = _batch.first || _lastReplay;
  } else if (!_replaySuppressed) {
    _replayFix(_lastReplay, { auto: true });
  }
}

// ---------------------------------------------------------------------------
// Audio-to-audio commits (increment 5): a (reference time ↔ target time)
// anchor on the target recording's grid, refilled between its neighbours by
// the worker's fix_target_realign on the two recordings' cached PCM.
// ---------------------------------------------------------------------------

/** Ask the worker to refill one grid segment; single in-flight, like the
 *  score↔ref realign (the same pending slot resolves either reply). */
function _realignGridViaWorker(seg, rasterRef, priorT) {
  const worker = _ensureWorker();
  return new Promise((resolve, reject) => {
    _pendingRealign = { resolve, reject };
    worker.postMessage({
      type: "fix_target_realign",
      refA: seg.refA,
      tA: seg.tA,
      refB: seg.refB,
      tB: seg.tB,
      rasterRef,
      priorT,
    });
  });
}

/** Linear refill of a grid segment between its two anchors (the answer for a
 *  span too short for DTW, and the audio twin of _linearFill). */
function _linearGridFill(seg, rasterRef) {
  const rate = (seg.tB - seg.tA) / Math.max(seg.refB - seg.refA, 1e-9);
  return rasterRef.map((r) => seg.tA + (r - seg.refA) * rate);
}

/**
 * Commit an anchor on the target recording's grid: the selected group's
 * reference onset ↔ target time t. 'drag' refills the flanking grid segments
 * (worker, or linear when too short) IN PLACE — the loaded grid and the
 * alignment JSON's `times` are one array — and re-renders the projected
 * synth; 'approve' pins the current value with zero data change. One
 * fix-grid-anchor snapshot entry (grid slices before/after) rides listen.js's
 * unified stack. The key is the REFERENCE time, not the event, so the anchor
 * outlives a later score↔ref edit of the tick it was laid on.
 */
async function _commitGridAnchor(groupIx, t, kind) {
  const f = _fix;
  const g = f.groups[groupIx];
  if (!g) return;
  const file = f.targetFile;
  const grid = _targetGrid();
  const refGrid = alignmentGrids[f.refFile];
  if (!grid || !refGrid || grid.length !== refGrid.length) {
    _announce(`${file} has no grid on the reference raster; nothing to correct.`);
    return;
  }
  const i = g.eventIxs[0];
  const refT = _groupKeyRefT(g);
  if (!Number.isFinite(refT)) return;
  const tBefore = _eventStripTime(i); // for the trail: the projection is recomputed below
  const ctx = {
    refGrid,
    tLo: grid[0],
    tHi: grid[grid.length - 1],
    base: {
      gridLength: grid.length,
      duration: waveformPeaks[file]?.duration ?? f.targetInfo?.duration ?? null,
    },
  };
  const prevRecord = findTargetAnchor(_corrections, file, refT);
  const approve = kind === "approve";
  const entry = {
    type: "fix-grid-anchor",
    file,
    refT,
    i,
    q: f.qOn ? f.qOn[i] : undefined,
    t,
    kind,
    barHint: f.qOn ? _barOfQuarter(f.qOn[i]) : null,
    clockHint: f.scoreless ? _fmtClock(refT) : null,
    prevAnchor: prevRecord ? { ...prevRecord } : null,
    own: null, // {k, before, after} when refT sits ON a raster sample
    segments: [], // {kLo, kHi, interiorCount, before[], after[]}
    window: null, // the target-time span the commit changed
    renderT1: null,
  };
  // Behind a fix nothing is re-aligned: the raster follows linearly from the
  // previous tick (_leftGridSpan), unless a backward fix pushes ticks along
  // (_pushGridSpan). See _dragBounds.
  const tNow = _refToTarget(refT);
  const plan = !approve && t < tNow ? _pushPlan(groupIx, t) : null;
  const left = plan?.moves.length
    ? _pushGridSpan(refT, tNow, t, plan)
    : _leftGridSpan(groupIx, refT, t);
  if (!approve && !(left.tFloor < t)) {
    _announce("Cannot anchor here: not before the previous onset.");
    return;
  }
  let segs;
  try {
    setTargetAnchor(
      _corrections,
      file,
      { refT, t, kind, ts: Date.now(), i: f.scoreless ? undefined : i, q: entry.q },
      ctx,
    );
    // A distributed anchor re-committed (Enter, a drag) is reviewed now.
    delete findTargetAnchor(_corrections, file, refT)?.distributed;
    segs = [
      left,
      _autoRealign ? _aheadGridSpan(refT, t) : _nextLocalGridSpan(groupIx, refT, t),
    ];
  } catch (err) {
    _announce(`Cannot anchor here: ${err.message}`);
    return;
  }

  if (approve) {
    f.lastCommit = { kind, i, t, refT, file, realigned: 0, linear: 0, degenerate: 0 };
    _pushCommitEntry(entry);
    _syncCorrectionsHeader();
    _scheduleRedraw();
    return;
  }

  _setRealignBusy(f, true);
  _setChip(
    "realign",
    _batch
      ? `Moving ${_batch.done + 1} of ${_batch.total} — realigning…`
      : "Realigning around the fix…",
  );
  const own = applyTargetAnchorValue(grid, refGrid, refT, t);
  if (own) entry.own = { k: own.k, before: own.before, after: t };
  let realigned = 0;
  let linearFilled = 0;
  let localFilled = 0;
  try {
    for (const seg of segs) {
      if (seg.interiorCount <= 0) continue;
      const rasterRef = refGrid.slice(seg.kLo, seg.kHi + 1);
      const priorT = grid.slice(seg.kLo, seg.kHi + 1);
      let times;
      if (seg.push) {
        times = priorT.map(_pushMap(seg.push.knots, seg.push.t0, seg.tB));
        localFilled++;
      } else if (seg.local) {
        times = _linearGridFill(seg, rasterRef);
        localFilled++;
      } else {
        try {
          const reply = await _realignGridViaWorker(seg, rasterRef, priorT);
          if (_fix !== f) throw new Error("fix mode exited during the realign");
          times = reply.result.times;
          realigned++;
        } catch (err) {
          if (_fix === f && /too short to align/.test(err?.message || "")) {
            times = _linearGridFill(seg, rasterRef);
            linearFilled++;
          } else {
            throw err;
          }
        }
      }
      const before = applyGridSegment(grid, seg, times);
      entry.segments.push({
        kLo: seg.kLo,
        kHi: seg.kHi,
        interiorCount: seg.interiorCount,
        before: before.before,
        after: times.slice(),
      });
    }
  } catch (err) {
    _rollbackGridCommit(entry);
    console.error(
      "fix mode: grid realign failed, fix rolled back — anchor",
      { file, refT, t, kind },
      "segments",
      segs,
      "\n",
      err,
    );
    if (_fix === f) {
      _setRealignBusy(f, false);
      _setChip("error", `Realign failed (${err.message}) — the fix was rolled back`);
      _scheduleRedraw();
    }
    return;
  }
  f.lastExactEdits = _exactAnchorsInGrid(grid, refGrid, file, entry.segments, { refT, t });
  _dirtyGridFiles.add(file);
  _recomputeProjection(f);
  // The changed span in the TARGET's time, out to the furthest offset of any
  // event whose onset the refill moved (the audition's re-render window).
  const t0 = Math.min(segs[0].tA, entry.own ? Math.min(entry.own.before, t) : t);
  let t1 = segs[segs.length - 1].tB;
  const refA = segs[0].refA;
  const refB = segs[segs.length - 1].refB;
  const refOn = _refOnsetTable();
  const { on: pOn, off: pOff } = _audTables(f);
  const iLo = Math.max(0, _lowerBound(refOn, refA) - 1);
  for (let k = iLo; k < f.nEvents && refOn[k] <= refB + 1e-9; k++) {
    const end = pOn[k] + _soundingDur(pOn, pOff, k);
    if (Number.isFinite(end) && end > t1) t1 = end;
  }
  entry.window = { t0, t1: segs[segs.length - 1].tB };
  entry.renderT1 = t1;
  _setRealignBusy(f, false);
  f.lastCommit = {
    kind,
    i,
    t,
    refT,
    file,
    realigned,
    linear: linearFilled,
    local: localFilled,
    degenerate: 0,
  };
  if (kind === "drag" && !_autoAnchor && !entry.prevAnchor) {
    entry.floating = true; // see _commitAnchor
    const slot = targetSlot(_corrections, file, true);
    slot.anchors = slot.anchors.filter((a) => Math.abs(a.refT - refT) > 1e-6);
  }
  const pending = !_autoRealign && !entry.floating;
  if (pending) {
    entry.pendingAhead = true;
    _addPending(f, { refT });
  }
  const fmt = (v) => (Number.isFinite(v) ? v.toFixed(4) : String(v));
  console.log(
    `fix mode: ${kind} on ${file} at reference ${fmt(refT)} (event ${i}, bar ` +
      `${entry.barHint ?? "?"}) — target time ${fmt(tBefore)} → ${fmt(t)}; ` +
      `realigned ${realigned}, linear ${linearFilled}, raster samples ` +
      `${entry.segments.reduce((s, x) => s + x.interiorCount, 0)}; re-render [${fmt(t0)}, ${fmt(t1)}]`,
  );
  _pushCommitEntry(entry);
  _syncCorrectionsHeader();
  _setChip(
    "ready",
    pending ? "Pinned — the span ahead waits for Re-align (Shift+R)" : "Correction engine ready",
  );
  _syncRealignUi();
  _auditionRerender(t0, t1);
  _scheduleRedraw();
  _lastReplay = { t0, fixedT: t };
  if (_batch) {
    _batch.first = _batch.first || _lastReplay;
  } else if (!_replaySuppressed) {
    _replayFix(_lastReplay, { auto: true });
  }
}

/** Resolve once no realign or batch is running (an exit or a Save may ask
 *  for a Re-align while a commit is still in flight). */
async function _whenIdle(f, timeoutMs = 30000) {
  const t0 = performance.now();
  while ((f.realignBusy || _batch) && _fix === f && performance.now() - t0 < timeoutMs) {
    await new Promise((r) => setTimeout(r, 50));
  }
  return _fix === f && !f.realignBusy && !_batch;
}

/**
 * Re-align (Shift+R, the button; exit and Save call it too): refill the span
 * AHEAD of every pending fix, in time order, each to its next anchor or the
 * horizon as they stand now. One `fix-realign` history entry covers the lot,
 * so undo takes the refill back and leaves the pinned ticks. Resolves true
 * when nothing is left pending.
 */
async function _realignPending() {
  const f = _fix;
  if (!f || !f.pending.length) return true;
  if (!f.engineReady) {
    _announce(_notEditableWhy());
    return false;
  }
  if (!(await _whenIdle(f))) return false;
  const audio = f.mode === "audio";
  const file = f.targetFile;
  const refOn = scoreAlignment?.ref_onset;
  const refOff = scoreAlignment?.ref_offset;
  const grid = audio ? _targetGrid() : null;
  const refGrid = audio ? alignmentGrids[f.refFile] : null;
  const items = f.pending
    .map((p) => (audio ? findTargetAnchor(_corrections, file, p.refT) : findAnchor(_corrections, p.i)))
    .filter(Boolean)
    .sort((a, b) => a.t - b.t);
  const entry = {
    type: "fix-realign",
    mode: f.mode,
    file: audio ? file : null,
    keys: f.pending.map((p) => ({ ...p })),
    spans: [],
    i: items.length ? items[0].i : null,
    barHint: items.length && Number.isInteger(items[0].i) ? _barOfQuarter(f.qOn[items[0].i]) : null,
    window: null,
    renderT1: null,
  };
  _setRealignBusy(f, true);
  _setChip("realign", `Re-aligning ${items.length} span${items.length === 1 ? "" : "s"} ahead…`);
  let realigned = 0;
  let linearFilled = 0;
  try {
    for (const a of items) {
      if (audio) {
        const seg = _aheadGridSpan(a.refT, a.t);
        if (seg.interiorCount <= 0) continue;
        const rasterRef = refGrid.slice(seg.kLo, seg.kHi + 1);
        const priorT = grid.slice(seg.kLo, seg.kHi + 1);
        let times;
        try {
          const reply = await _realignGridViaWorker(seg, rasterRef, priorT);
          if (_fix !== f) throw new Error("fix mode exited during the realign");
          times = reply.result.times;
          realigned++;
        } catch (err) {
          if (_fix !== f || !/too short to align/.test(err?.message || "")) throw err;
          times = _linearGridFill(seg, rasterRef);
          linearFilled++;
        }
        const before = applyGridSegment(grid, seg, times);
        entry.spans.push({
          kLo: seg.kLo,
          interiorCount: seg.interiorCount,
          before: before.before,
          after: times.slice(),
          tA: seg.tA,
          tB: seg.tB,
          refA: seg.refA,
          refB: seg.refB,
        });
        continue;
      }
      const seg = _aheadSpan(a.i, a.t);
      let res;
      if (seg.interiorCount <= 0) {
        res = findGap(_corrections, seg.iA) ? _gapSpanFill(seg, { i: -1 }) : _linearFill(seg);
      } else {
        try {
          // The pending fix's time before it was made (recorded with it).
          const was = entry.keys.find((k) => k.i === a.i)?.before;
          const reply = await _realignSegmentViaWorker(seg, refOn.slice(seg.iA + 1, seg.iB), was);
          if (_fix !== f) throw new Error("fix mode exited during the realign");
          res = reply.result;
          realigned++;
        } catch (err) {
          if (_fix !== f || !/too short to align/.test(err?.message || "")) throw err;
          res = _linearFill(seg);
          linearFilled++;
        }
      }
      const before = applySegment(refOn, refOff, seg, res.ref_onset, res.ref_offset);
      const span = {
        iA: seg.iA,
        iB: seg.iB,
        interiorCount: seg.interiorCount,
        beforeOn: before.beforeOn,
        beforeOff: before.beforeOff,
        afterOn: res.ref_onset.slice(),
        afterOff: res.ref_offset.slice(),
        anchorOffset: null,
        tA: seg.tA,
        tB: seg.tB,
      };
      if (res.anchor_a_offset != null) {
        span.anchorOffset = { i: seg.iA, before: refOff[seg.iA], after: res.anchor_a_offset };
        refOff[seg.iA] = res.anchor_a_offset;
      }
      entry.spans.push(span);
    }
  } catch (err) {
    _undoRealignData(entry, { restorePending: false });
    console.error("fix mode: re-align of the pending spans failed, rolled back", err);
    if (_fix === f) {
      _setRealignBusy(f, false);
      _setChip("error", `Re-align failed (${err.message}) — the spans still wait`);
      _syncRealignUi();
      _scheduleRedraw();
    }
    return false;
  }
  if (audio) f.lastExactEdits = _exactAnchorsInGrid(grid, refGrid, file, entry.spans);
  _setRealignBusy(f, false);
  f.pending = [];
  f.lastRealign = { spans: entry.spans.length, realigned, linear: linearFilled };
  if (entry.spans.length) {
    const t0 = Math.min(...entry.spans.map((s) => s.tA));
    const t1 = Math.max(...entry.spans.map((s) => s.tB));
    entry.window = { t0, t1 };
    entry.renderT1 = _renderEndOf(t1, audio ? entry.spans[0].refA : null, audio ? entry.spans[entry.spans.length - 1].refB : null);
    if (audio) {
      _dirtyGridFiles.add(file);
      _recomputeProjection(f);
    }
    pushFixUndoEntry(entry);
    _syncCorrectionsHeader();
    _auditionRerender(t0, entry.renderT1);
    _lastReplay = { t0, fixedT: t0 };
    if (!_replaySuppressed) _replayFix(_lastReplay, { auto: true });
  }
  _setChip("ready", "Correction engine ready");
  _syncRealignUi();
  _scheduleRedraw();
  return true;
}

/** How far the right ear must be re-rendered after a change ending at t1:
 *  out to the furthest sounding end of any note starting before it (score↔ref
 *  onsets, or — audio mode — the projected notes whose reference onsets lie
 *  in [refA, refB]). */
function _renderEndOf(t1, refA, refB) {
  const f = _fix;
  const refOn = _refOnsetTable();
  let end = t1;
  if (f.mode === "audio") {
    const { on: pOn, off: pOff } = _audTables(f);
    const iLo = Math.max(0, _lowerBound(refOn, refA) - 1);
    for (let k = iLo; k < f.nEvents && refOn[k] <= refB + 1e-9; k++) {
      const e = pOn[k] + _soundingDur(pOn, pOff, k);
      if (Number.isFinite(e) && e > end) end = e;
    }
    return end;
  }
  const refOff = scoreAlignment.ref_offset;
  for (let k = 0; k < f.nEvents && refOn[k] <= t1 + 1e-9; k++) {
    const e = refOn[k] + _soundingDur(refOn, refOff, k);
    if (Number.isFinite(e) && e > end) end = e;
  }
  return end;
}

/** Undo a Re-align's data (snapshot semantics, reverse order); with a session
 *  on the same recording open, its spans wait again. */
function _undoRealignData(entry, { restorePending = true } = {}) {
  if (entry.mode === "audio") {
    const grid = alignmentGrids[entry.file];
    if (grid) {
      for (let s = entry.spans.length - 1; s >= 0; s--) {
        const sp = entry.spans[s];
        for (let k = 0; k < sp.interiorCount; k++) grid[sp.kLo + k] = sp.before[k];
      }
      _dirtyGridFiles.add(entry.file);
    }
  } else {
    const refOn = scoreAlignment?.ref_onset;
    const refOff = scoreAlignment?.ref_offset;
    if (refOn && refOff) {
      for (let s = entry.spans.length - 1; s >= 0; s--) {
        const sp = entry.spans[s];
        for (let k = 0; k < sp.interiorCount; k++) {
          refOn[sp.iA + 1 + k] = sp.beforeOn[k];
          refOff[sp.iA + 1 + k] = sp.beforeOff[k];
        }
        if (sp.anchorOffset) refOff[sp.anchorOffset.i] = sp.anchorOffset.before;
      }
    }
  }
  const f = _fix;
  if (restorePending && f && _sessionOwns(f, entry)) {
    for (const k of entry.keys) _addPending(f, k);
  }
}

/** Redo a Re-align's data; its spans no longer wait. */
function _redoRealignData(entry) {
  if (entry.mode === "audio") {
    const grid = alignmentGrids[entry.file];
    if (grid) {
      for (const sp of entry.spans) {
        for (let k = 0; k < sp.interiorCount; k++) grid[sp.kLo + k] = sp.after[k];
      }
      _dirtyGridFiles.add(entry.file);
    }
  } else {
    const refOn = scoreAlignment?.ref_onset;
    const refOff = scoreAlignment?.ref_offset;
    if (refOn && refOff) {
      for (const sp of entry.spans) {
        for (let k = 0; k < sp.interiorCount; k++) {
          refOn[sp.iA + 1 + k] = sp.afterOn[k];
          refOff[sp.iA + 1 + k] = sp.afterOff[k];
        }
        if (sp.anchorOffset) refOff[sp.anchorOffset.i] = sp.anchorOffset.after;
      }
    }
  }
  const f = _fix;
  if (f && _sessionOwns(f, entry)) {
    for (const k of entry.keys) _dropPending(f, k);
  }
  _syncCorrectionsHeader();
}

/** Whether a history entry changes a target recording's grid (audio mode). */
function _isGridEntry(entry) {
  return (
    entry.type === "fix-grid-anchor" ||
    ((entry.type === "fix-realign" || entry.type === "fix-unanchor") && entry.mode === "audio")
  );
}

/** Whether the open session is the one a history entry's pending spans
 *  belong to (the same mode, and in audio mode the same recording). */
function _sessionOwns(f, entry) {
  const audio = _isGridEntry(entry);
  return audio ? f.mode === "audio" && f.targetFile === entry.file : f.mode !== "audio";
}

/** A pinned-but-pending fix going back / forward through history: its span
 *  stops / starts waiting. */
function _pendingOnHop(entry, redo) {
  const f = _fix;
  if (!entry.pendingAhead || !f || !_sessionOwns(f, entry)) return;
  const key =
    entry.type === "fix-grid-anchor"
      ? { refT: entry.refT }
      : { i: entry.i, before: entry.selfBefore?.on };
  if (redo) _addPending(f, key);
  else _dropPending(f, key);
}

/** The Re-align button's state: enabled with a count while spans wait. */
function _syncRealignUi() {
  const f = _fix;
  const btn = f?.els?.realignBtn;
  if (!btn) return;
  const n = f.pending.length;
  btn.disabled = !n || f.realignBusy;
  btn.textContent = n ? `Re-align ${n} (Shift+R)` : "Re-align (Shift+R)";
}

/** Reverse a partially applied grid commit (worker error, exit mid-flight). */
function _rollbackGridCommit(entry) {
  _undoGridEntryData(entry);
}

/** Put a target anchor's slot back to its pre-entry state. */
function _restoreTargetAnchorState(entry) {
  const slot = targetSlot(_corrections, entry.file, true);
  slot.anchors = slot.anchors.filter((a) => Math.abs(a.refT - entry.refT) > 1e-6);
  if (entry.prevAnchor) slot.anchors.push({ ...entry.prevAnchor });
  slot.anchors.sort((a, b) => a.refT - b.refT);
  _syncCorrectionsHeader();
}

/** Undo a grid entry's data: the grid slices' before-values (in place) and
 *  the anchor state. Snapshot semantics — never the worker. */
function _undoGridEntryData(entry) {
  const grid = alignmentGrids[entry.file];
  if (grid && entry.kind !== "approve") {
    for (const s of entry.segments) {
      for (let k = 0; k < s.interiorCount; k++) grid[s.kLo + k] = s.before[k];
    }
    if (entry.own) grid[entry.own.k] = entry.own.before;
    _dirtyGridFiles.add(entry.file);
  }
  _restoreTargetAnchorState(entry);
}

/** Redo a grid entry's data: the after-values and the anchor. */
function _redoGridEntryData(entry) {
  const grid = alignmentGrids[entry.file];
  if (grid && entry.kind !== "approve") {
    for (const s of entry.segments) {
      for (let k = 0; k < s.interiorCount; k++) grid[s.kLo + k] = s.after[k];
    }
    if (entry.own) grid[entry.own.k] = entry.own.after;
    _dirtyGridFiles.add(entry.file);
  }
  if (entry.floating) return; // an auto-anchor-off move laid none
  const slot = targetSlot(_corrections, entry.file, true);
  slot.anchors = slot.anchors.filter((a) => Math.abs(a.refT - entry.refT) > 1e-6);
  const laid = { refT: entry.refT, t: entry.t, kind: entry.kind, ts: null, i: entry.i, q: entry.q };
  if (entry.distributed) laid.distributed = true;
  slot.anchors.push(laid);
  slot.anchors.sort((a, b) => a.refT - b.refT);
  _syncCorrectionsHeader();
}

/** A commit's history entry: onto listen.js's stack, or into a running batch. */
function _pushCommitEntry(entry) {
  if (_batch) _batch.entries.push(entry);
  else pushFixUndoEntry(entry);
}

/**
 * After a refill: make every target anchor that sits between raster samples
 * exact in the grid (anchorExactEdits), touching only the samples just
 * refilled — `parts` are the entry's segments or spans, whose `after` values
 * take the edits too, so redo replays them and undo's `before` still holds.
 * `extra` is the anchor just committed, which a floating drag (auto-anchor
 * off) does not leave in the record. Returns the number of samples edited.
 */
function _exactAnchorsInGrid(grid, refGrid, file, parts, extra = null) {
  const owner = (k) => parts.find((p) => k >= p.kLo && k < p.kLo + p.interiorCount) || null;
  const anchors = targetAnchors(_corrections, file).map((a) => ({ refT: a.refT, t: a.t }));
  if (extra && !anchors.some((a) => Math.abs(a.refT - extra.refT) <= REF_T_EPS)) anchors.push(extra);
  let edited = 0;
  for (const a of anchors) {
    for (const { k, value } of anchorExactEdits(grid, refGrid, a.refT, a.t, (k) => !!owner(k))) {
      const p = owner(k);
      grid[k] = value;
      p.after[k - p.kLo] = value;
      edited++;
    }
  }
  return edited;
}

/** Score-less: a tick added at reference time `refT` (one undo step). */
function _addRefTickAt(refT) {
  const f = _fix;
  if (!f?.scoreless || f.drag || f.realignBusy) return false;
  try {
    addRefTick(_corrections, refT);
  } catch (err) {
    _announce(`Cannot add a tick there: ${err.message.replace(/^correction-model: /, "")}.`);
    return false;
  }
  _syncCorrectionsHeader();
  pushFixUndoEntry({ type: "fix-ref-tick", op: "add", refT, clockHint: _fmtClock(refT) });
  _rebuildScorelessTicks(f, refT);
  f.lastRefTick = { op: "add", refT }; // test surface
  _announce(`Added a tick at ${_fmtClock(refT)} on the reference.`);
  return true;
}

/** Score-less: an added tick removed again — only while it holds no anchor. */
function _removeRefTick(groupIx) {
  const f = _fix;
  const g = f?.groups[groupIx];
  if (!g || !f.refOnsets?.added[g.eventIxs[0]]) return false;
  if (_groupTargetAnchor(g)) {
    _announce("Unanchor the tick before removing it.");
    return true;
  }
  const refT = _groupRefT(g);
  removeRefTick(_corrections, refT);
  _syncCorrectionsHeader();
  pushFixUndoEntry({ type: "fix-ref-tick", op: "remove", refT, clockHint: _fmtClock(refT) });
  _rebuildScorelessTicks(f, refT);
  f.lastRefTick = { op: "remove", refT };
  _announce(`Removed the added tick at ${_fmtClock(refT)}.`);
  return true;
}

/** Undo (or redo) an added/removed reference tick: the record changes, and an
 *  open score-less session rebuilds its ticks around it. */
function _refTickHop(entry, undo) {
  const adds = (entry.op === "add") !== undo;
  if (adds) {
    try {
      addRefTick(_corrections, entry.refT);
    } catch (_) {
      /* already there */
    }
  } else {
    removeRefTick(_corrections, entry.refT);
  }
  _syncCorrectionsHeader();
  const f = _fix;
  if (f?.scoreless) _rebuildScorelessTicks(f, entry.refT);
  _announce(
    `${undo ? "Undid" : "Redid"} ${entry.op === "add" ? "adding" : "removing"} the tick at ${entry.clockHint}.`,
  );
}

/**
 * Unanchor a tick (Enter on an anchored tick, Backspace / Delete, or a click
 * on its base square; the user's ruling, 2026-10-28): the anchor goes, the
 * times stay, and the tick is free again for a later fix's bend, push, or
 * re-alignment to move. A gap's endpoints belong to the gap: G removes it.
 */
function _unanchorGroup(groupIx) {
  const f = _fix;
  const g = f?.groups[groupIx];
  if (!g) return false;
  if (f.realignBusy) {
    _announce(_notEditableWhy());
    return false;
  }
  const audio = f.mode === "audio";
  const i = audio ? g.eventIxs[0] : _anchorEventOf(g);
  const a = audio
    ? _groupTargetAnchor(g)
    : findAnchor(_corrections, i);
  if (!a) {
    _announce("This onset is not anchored.");
    return false;
  }
  if (a.kind === "gap") {
    _announce("This onset bounds a gap: G removes the gap.");
    return false;
  }
  const entry = {
    type: "fix-unanchor",
    mode: f.mode,
    file: audio ? f.targetFile : null,
    i,
    refT: audio ? a.refT : null,
    barHint: f.qOn ? _barOfQuarter(f.qOn[i]) : null,
    clockHint: f.scoreless ? _fmtClock(a.refT) : null,
    removed: { ...a },
    pendingAhead: false,
    window: null,
  };
  const key = audio ? { refT: a.refT } : { i };
  entry.pendingAhead = f.pending.some((p) =>
    audio ? Math.abs(p.refT - a.refT) <= REF_T_EPS : p.i === i,
  );
  _unanchorData(entry, false);
  if (entry.pendingAhead) _dropPending(f, key); // nothing pinned, nothing waits
  _pushCommitEntry(entry);
  f.lastCommit = { kind: "unanchor", i, t: a.t, realigned: 0, linear: 0, degenerate: 0 };
  _syncRealignUi();
  _scheduleRedraw();
  _announce(
    `Unanchored ${_placeOf(entry)}: it keeps its time, and later fixes may move it.`,
  );
  return true;
}

/** Take an unanchor entry's anchor off (redo) or put it back (undo). */
function _unanchorData(entry, restore) {
  if (entry.mode === "audio") {
    const slot = targetSlot(_corrections, entry.file, true);
    slot.anchors = slot.anchors.filter((a) => Math.abs(a.refT - entry.refT) > 1e-6);
    if (restore) {
      slot.anchors.push({ ...entry.removed });
      slot.anchors.sort((a, b) => a.refT - b.refT);
    }
  } else {
    const at = _corrections.anchors.findIndex((a) => a.i === entry.i);
    if (at !== -1) _corrections.anchors.splice(at, 1);
    if (restore) {
      const ins = _corrections.anchors.findIndex((x) => x.i > entry.i);
      if (ins === -1) _corrections.anchors.push({ ...entry.removed });
      else _corrections.anchors.splice(ins, 0, { ...entry.removed });
    }
  }
  _syncCorrectionsHeader();
}

/** An unanchor entry through history: the anchor, and its waiting span. */
function _unanchorHop(entry, undo) {
  _unanchorData(entry, undo);
  const f = _fix;
  if (entry.pendingAhead && f && _sessionOwns(f, entry)) {
    const key = entry.mode === "audio" ? { refT: entry.refT } : { i: entry.i };
    if (undo) _addPending(f, key);
    else _dropPending(f, key);
  }
}

// ---------------------------------------------------------------------------
// Unscored-audio gaps (increment 4, plan §14 cluster B1): G lays a gap from
// the selected onset to the next, or removes the gap the selected onset bounds.
// ---------------------------------------------------------------------------

/**
 * The event index a group's anchor lives on. Anchors sit on a group's FIRST
 * event, except a gap's left endpoint, which sits on the group's LAST event
 * (the gap runs between events i and i+1, and i+1 is the next group's first
 * event). Chord groups make the two differ; every anchor lookup goes here.
 */
function _anchorEventOf(g) {
  const first = g.eventIxs[0];
  const last = g.eventIxs[g.eventIxs.length - 1];
  if (last !== first) {
    const a = findAnchor(_corrections, last);
    if (a && a.kind === "gap" && !findAnchor(_corrections, first)) return last;
  }
  return first;
}

/** The gap the group bounds (as either endpoint), or null. */
function _gapAtGroup(g) {
  const first = g.eventIxs[0];
  const last = g.eventIxs[g.eventIxs.length - 1];
  return _corrections.gaps.find((gp) => gp.i === last || gp.i + 1 === first) || null;
}

/**
 * G: lay an unscored-audio gap from the selected onset to the next one, or
 * remove the gap the selected onset bounds. Laying follows the Approve
 * precedent — a LABEL, no realign: the endpoints take the two events'
 * current times (the table already encodes the jump), and the endpoint drags
 * that follow realign with the right boundaries. The one data change: the
 * last note before the gap has its tail clamped to its notated length at the
 * local tempo, so it no longer rings across the applause in the right ear —
 * a silent right ear across the span is the check by ear that the gap sits
 * right. Removing a gap restores no tail; it only takes the label off.
 */
function _toggleGap() {
  const f = _fix;
  if (!f) return;
  if (f.mode === "audio") {
    // A gap labels unscored audio on the REFERENCE's timeline; a recording's
    // own extra or missing audio is two anchors on adjacent raster samples.
    _announce("Unscored-audio gaps are laid in the score ↔ reference correction.");
    return;
  }
  if (!f.engineReady || f.realignBusy || _batch) {
    _announce(_notEditableWhy());
    return;
  }
  const ix = f.selGroupIx;
  const g = f.groups[ix];
  if (!g) return;
  const refOn = scoreAlignment.ref_onset;
  const refOff = scoreAlignment.ref_offset;
  if (!Array.isArray(refOff)) {
    _announce("This alignment has no ref_offset table; corrections need one.");
    return;
  }
  const dur = _refDuration();
  if (!(dur > 0)) return;
  const ctx = { nEvents: f.nEvents, refDuration: dur };
  if (!_pristine) _pristine = { on: refOn.slice(), off: refOff.slice() };

  const existing = _gapAtGroup(g);
  if (existing) {
    const entry = {
      type: "fix-gap",
      op: "remove",
      i: existing.i,
      barHint: _barOfQuarter(f.qOn[existing.i]),
      gap: { ...existing },
      gapAnchors: _corrections.anchors
        .filter((a) => (a.i === existing.i || a.i === existing.i + 1) && a.kind === "gap")
        .map((a) => ({ ...a })),
      replaced: [],
      tails: [],
      window: null,
    };
    try {
      removeGap(_corrections, existing.i, ctx);
    } catch (err) {
      _announce(`Cannot remove the gap: ${err.message}`);
      return;
    }
    f.lastGap = { op: "remove", i: existing.i, tEnd: existing.tEnd, tResume: existing.tResume };
    _pushCommitEntry(entry);
    _syncCorrectionsHeader();
    _announce(`Gap removed after bar ${entry.barHint ?? "?"}: both onsets are plain again.`);
    _scheduleRedraw();
    return;
  }

  const next = f.groups[ix + 1];
  const iA = g.eventIxs[g.eventIxs.length - 1];
  const iB = iA + 1;
  if (!next) {
    _announce("No onset follows this one — a gap needs an onset on each side.");
    return;
  }
  if (next.eventIxs[0] !== iB) {
    // Tremolo strokes (events without ticks) run on between the two onsets.
    _announce("A tremolo runs on past this onset — a gap cannot be laid inside it.");
    return;
  }
  const tEnd = refOn[iA];
  const tResume = refOn[iB];
  if (!(Number.isFinite(tEnd) && Number.isFinite(tResume) && tEnd < tResume)) {
    _announce("These two onsets share a time — drag one apart before laying a gap.");
    return;
  }
  const entry = {
    type: "fix-gap",
    op: "lay",
    i: iA,
    q: f.qOn[iA],
    barHint: _barOfQuarter(f.qOn[iA]),
    gap: null,
    gapAnchors: [],
    replaced: _corrections.anchors.filter((a) => a.i === iA || a.i === iB).map((a) => ({ ...a })),
    tails: [],
    window: null,
  };
  try {
    setGap(_corrections, { i: iA, tEnd, tResume, ts: Date.now() }, ctx);
  } catch (err) {
    _announce(`Cannot lay a gap here: ${err.message}`);
    return;
  }
  entry.gap = { ..._corrections.gaps.find((gp) => gp.i === iA) };
  entry.gapAnchors = _corrections.anchors
    .filter((a) => (a.i === iA || a.i === iB) && a.kind === "gap")
    .map((a) => ({ ...a }));
  // The tail clamp, for every member of the last group (a chord's voices too).
  const spq = _localSecondsPerQuarter(iA, iA);
  let tailMax = -Infinity;
  for (const e of g.eventIxs) {
    const before = refOff[e];
    if (!Number.isFinite(before)) continue;
    const notated = Math.max((f.qOff[e] - f.qOn[e]) * spq, MIN_SOUND_SEC);
    const after = Math.min(before, refOn[e] + notated, tResume - ANCHOR_EPS_SEC);
    if (after < before) {
      entry.tails.push({ i: e, before, after });
      refOff[e] = after;
      tailMax = Math.max(tailMax, before);
    }
  }
  if (entry.tails.length) entry.window = { t0: tEnd, t1: tailMax };
  f.lastGap = { op: "lay", i: iA, tEnd, tResume, tails: entry.tails.length };
  _pushCommitEntry(entry);
  _syncCorrectionsHeader();
  if (entry.window) _auditionRerender(entry.window.t0, entry.window.t1);
  _announce(
    `Gap laid after bar ${entry.barHint ?? "?"}: ${(tResume - tEnd).toFixed(1)} s of ` +
      "unscored audio. Drag either endpoint to place its boundary.",
  );
  _scheduleRedraw();
}

/** Insert (or replace) an anchor record, keeping the list sorted by event. */
function _insertAnchorRecord(a) {
  const at = _corrections.anchors.findIndex((x) => x.i === a.i);
  if (at !== -1) _corrections.anchors.splice(at, 1);
  const ins = _corrections.anchors.findIndex((x) => x.i > a.i);
  if (ins === -1) _corrections.anchors.push(a);
  else _corrections.anchors.splice(ins, 0, a);
}

/** Undo a fix-gap entry by direct state edits (snapshot semantics, no worker). */
function _undoGapEntry(entry) {
  const refOff = scoreAlignment?.ref_offset;
  const gi = entry.gap.i;
  if (entry.op === "lay") {
    _corrections.gaps = _corrections.gaps.filter((gp) => gp.i !== gi);
    _corrections.anchors = _corrections.anchors.filter(
      (a) => !((a.i === gi || a.i === gi + 1) && a.kind === "gap"),
    );
    for (const a of entry.replaced) _insertAnchorRecord({ ...a });
    if (Array.isArray(refOff)) for (const t of entry.tails) refOff[t.i] = t.before;
  } else {
    for (const a of entry.gapAnchors) _insertAnchorRecord({ ...a });
    _corrections.gaps.push({ ...entry.gap });
    _corrections.gaps.sort((a, b) => a.i - b.i);
  }
  syncGapTimes(_corrections);
  _syncCorrectionsHeader();
}

/** Redo a fix-gap entry: the mirror of _undoGapEntry. */
function _redoGapEntry(entry) {
  const refOff = scoreAlignment?.ref_offset;
  const gi = entry.gap.i;
  if (entry.op === "lay") {
    _corrections.anchors = _corrections.anchors.filter((a) => !(a.i === gi || a.i === gi + 1));
    for (const a of entry.gapAnchors) _insertAnchorRecord({ ...a });
    _corrections.gaps.push({ ...entry.gap });
    _corrections.gaps.sort((a, b) => a.i - b.i);
    if (Array.isArray(refOff)) for (const t of entry.tails) refOff[t.i] = t.after;
  } else {
    _corrections.gaps = _corrections.gaps.filter((gp) => gp.i !== gi);
    _corrections.anchors = _corrections.anchors.filter(
      (a) => !((a.i === gi || a.i === gi + 1) && a.kind === "gap"),
    );
  }
  syncGapTimes(_corrections);
  _syncCorrectionsHeader();
}

/**
 * The zero-interior fill for a segment that IS a gap span (its left boundary
 * a gap's left endpoint): the linear fill would stretch the last note's
 * offset across the unscored audio at the span's absurd seconds-per-quarter.
 * The note keeps the length it had instead, ending before the resume.
 */
function _gapSpanFill(seg, entry) {
  const refOn = scoreAlignment.ref_onset;
  const refOff = scoreAlignment.ref_offset;
  const iA = seg.iA;
  const onNow = refOn[iA];
  const dur =
    iA === entry.i ? entry.selfBefore.off - entry.selfBefore.on : refOff[iA] - onNow;
  const off = Math.min(onNow + Math.max(dur, MIN_SOUND_SEC), seg.tB - ANCHOR_EPS_SEC);
  return {
    ref_onset: [],
    ref_offset: [],
    anchor_a_offset: Math.max(off, onNow + MIN_SOUND_SEC),
    hop: 0,
  };
}

/** The gap band's diagonal hatch as a canvas pattern (cached per colour). */
function _hatchPattern(ctx, color) {
  if (_hatch && _hatch.color === color) return _hatch.pattern;
  const c = document.createElement("canvas");
  c.width = 8;
  c.height = 8;
  const g = c.getContext("2d");
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(-1, 9);
  g.lineTo(9, -1);
  g.moveTo(-1, 1);
  g.lineTo(1, -1);
  g.moveTo(7, 9);
  g.lineTo(9, 7);
  g.stroke();
  _hatch = { color, pattern: ctx.createPattern(c, "repeat") };
  return _hatch.pattern;
}

/**
 * The main view recomputes via the corrected-tables path (plan §14 cluster
 * C): ONCE at exit when anything changed, and after a history hop or Revert
 * that lands while no session is open.
 */
function _refreshMainView() {
  try {
    if (refreshSynthAlignmentGrid()) {
      console.log("fix mode: main view's synth grid recomputed from the corrected tables");
    }
    // Recordings whose grids an audio-to-audio session (or a history hop)
    // changed: their grid overlay, tempo curve, and marker positions follow.
    for (const file of _dirtyGridFiles) {
      if (refreshRecordingGrid(file)) {
        console.log(`fix mode: main view's grid for ${file} redrawn from the corrected values`);
      }
    }
    _dirtyGridFiles.clear();
  } catch (err) {
    console.error("fix mode: main-view recompute failed:", err);
  }
  // Annotations placed through the old alignment follow the corrected one.
  try {
    const n = recastAnnotationsToAlignment();
    if (n) console.log(`fix mode: ${n} annotation(s) recast to the corrected alignment`);
  } catch (err) {
    console.error("fix mode: annotation recast failed:", err);
  }
}

/**
 * "Move to nearest onset" (S, and the nav button): the multi-selection — or,
 * with none, the selected onset — each to its nearest active snap target
 * within SNAP_CMD_RADIUS_SEC, as drag anchors committed in order (each realign
 * narrows the next one's bounds, so bounds are re-read per commit). Several
 * anchors make ONE history entry and one replay; the outcome is announced.
 */
async function _snapSelectionToOnsets() {
  const f = _fix;
  if (!f) return;
  if (!f.engineReady || f.realignBusy || _batch) {
    _announce(_notEditableWhy());
    return;
  }
  const targets = _snapTargetList();
  if (!targets) {
    _announce("No detected onsets yet — the lanes are still computing.");
    return;
  }
  f.lastBatch = null; // describes the last COMPLETED run only
  const ixs = f.multiSel.size ? [...f.multiSel].sort((a, b) => a - b) : [f.selGroupIx];
  const batch = {
    requested: ixs.length,
    moved: 0,
    noTarget: 0,
    shared: 0,
    blocked: 0,
    already: 0,
  };
  // One peak, one mark: targets already claimed by anchors OUTSIDE the
  // selection are off the table; within it, the assignment below decides.
  const occupied = _occupiedTimes(new Set(ixs));
  const marks = [];
  for (const ix of ixs) {
    const g = f.groups[ix];
    if (!g) continue;
    const t = _groupStripTime(g);
    if (!Number.isFinite(t)) continue;
    marks.push({ ix, t, q: _eventPos(g.eventIxs[0]), i: g.eventIxs[0] });
  }
  marks.sort((a, b) => a.t - b.t);
  const cands = marks.map((m) =>
    _targetsWithin(targets, m.t, SNAP_CMD_RADIUS_SEC, occupied).map((t) => ({
      t,
      cost: Math.abs(t - m.t) / SNAP_CMD_RADIUS_SEC,
    })),
  );
  const spq = marks.length
    ? _localSecondsPerQuarter(marks[0].i, marks[marks.length - 1].i)
    : 0.5;
  batch.spq = spq; // the local tempo the dispersal measured against (diagnostics)
  const chosen = _assignSnapTargets(marks, cands, spq);
  const plan = [];
  marks.forEach((m, k) => {
    const target = chosen[k];
    if (target === null) {
      if (cands[k].length) batch.shared++;
      else batch.noTarget++;
      return;
    }
    if (Math.abs(target - m.t) < ANCHOR_EPS_SEC) {
      batch.already++;
      return;
    }
    plan.push({ ix: m.ix, t: target });
  });
  _batch = { entries: [], first: null, done: 0, total: plan.length };
  try {
    for (const p of plan) {
      const b = _dragBounds(p.ix);
      if (p.t <= b.lo || p.t >= b.hi) {
        batch.blocked++;
        _batch.done++;
        continue;
      }
      const before = _batch.entries.length;
      await _commitAnchor(p.ix, p.t, "drag");
      if (_fix !== f) return;
      _batch.done++;
      if (_batch.entries.length > before) batch.moved++;
    }
  } finally {
    const b = _batch;
    _batch = null;
    if (b) {
      if (b.entries.length === 1) {
        pushFixUndoEntry(b.entries[0]);
      } else if (b.entries.length > 1) {
        pushFixUndoEntry({
          type: "fix-anchor-batch",
          entries: b.entries,
          count: b.entries.length,
          i: b.entries[0].i,
          barHint: b.entries[0].barHint,
        });
      }
      if (b.first) {
        _lastReplay = { t0: b.first.t0, fixedT: b.first.fixedT };
        if (!_replaySuppressed) _replayFix(_lastReplay, { auto: true });
      }
    }
  }
  f.lastBatch = batch;
  const label = _snapTarget === "perceived" ? "perceived attack" : "detected onset";
  const parts = [];
  if (batch.noTarget) {
    parts.push(`${batch.noTarget} had no ${label} within ${Math.round(SNAP_CMD_RADIUS_SEC * 1000)} ms`);
  }
  if (batch.shared) {
    parts.push(
      `${batch.shared} shared a ${label} with a neighbour and ${batch.shared === 1 ? "was" : "were"} left to the realign`,
    );
  }
  if (batch.blocked) parts.push(`${batch.blocked} blocked by a neighbour`);
  if (batch.already) parts.push(`${batch.already} already there`);
  _announce(
    `Moved ${batch.moved} of ${batch.requested} onset${batch.requested === 1 ? "" : "s"} ` +
      `to the nearest ${label}${parts.length ? ` (${parts.join(", ")})` : ""}.`,
  );
  _scheduleRedraw();
}

/**
 * Enter on a multi-selection (the user's ruling, 2026-11-11): if any selected
 * tick is free, every free one is anchored where it stands; only when all are
 * anchored does Enter unanchor them all — the shape of A's select-all toggle.
 * Gap endpoints stay out (G owns them). Neither gesture moves data, so nothing
 * is realigned; the whole batch is ONE history entry.
 */
async function _toggleAnchorSelection() {
  const f = _fix;
  if (!f) return;
  if (f.realignBusy || _batch) {
    _announce("Still realigning the last fix — one moment.");
    return;
  }
  const ixs = [...f.multiSel]
    .sort((a, b) => a - b)
    .filter((ix) => f.groups[ix] && !_gapAtGroup(f.groups[ix]));
  if (!ixs.length) {
    _announce("The selection holds only gap endpoints: G lays and removes gaps.");
    return;
  }
  // Distributed ticks are placed, not reviewed: Enter promotes them first.
  const free = ixs.filter(
    (ix) => !_groupAnchored(f.groups[ix]) || _groupDistributed(f.groups[ix]),
  );
  const op = free.length ? "approve" : "unanchor";
  const todo = free.length ? free : ixs;
  _batch = { entries: [], first: null, done: 0, total: todo.length };
  try {
    for (const ix of todo) {
      if (op === "approve") {
        await _commitAnchor(ix, _groupStripTime(f.groups[ix]), "approve");
        if (_fix !== f) return;
      } else {
        _unanchorGroup(ix);
      }
      _batch.done++;
    }
  } finally {
    const b = _batch;
    _batch = null;
    if (b?.entries.length === 1) pushFixUndoEntry(b.entries[0]);
    else if (b?.entries.length > 1) {
      pushFixUndoEntry({
        type: "fix-anchor-batch",
        op,
        entries: b.entries,
        count: b.entries.length,
        i: b.entries[0].i,
        barHint: b.entries[0].barHint,
      });
    }
    f.lastEnterBatch = { op, requested: ixs.length, done: b?.entries.length || 0 };
  }
  const n = f.lastEnterBatch.done;
  _announce(
    op === "approve"
      ? `Anchored ${n} onset${n === 1 ? "" : "s"} where ${n === 1 ? "it stands" : "they stand"}.`
      : `Unanchored ${n} onset${n === 1 ? "" : "s"}: ${n === 1 ? "it keeps its time" : "they keep their times"}, and later fixes may move ${n === 1 ? "it" : "them"}.`,
  );
  _syncRealignUi();
  _scheduleRedraw();
}

/** Whether a group's anchor is a DISTRIBUTED one (placed, not reviewed). */
function _groupDistributed(g) {
  const f = _fix;
  if (!f || f.scoreless) return false;
  if (f.mode === "audio") return !!_groupTargetAnchor(g)?.distributed;
  return g.eventIxs.some((e) => !!findAnchor(_corrections, e)?.distributed);
}

/**
 * Distribute (D, and the Edits button): the ticks from the first to the last
 * of the selection go to CONSTANT TEMPO IN SCORE TIME between fixed points
 * (engine/distribute.js) — Werner Goebl's round-1 item 3 and the student
 * tester's request, ruled 2026-11-30. Fixed: the two ends (a free end is
 * pinned as an approve anchor) and every ordinary anchor inside, which splits
 * the span ("anchors are not for automated moving"). The free ticks become
 * DISTRIBUTED anchors — kind "drag" with `distributed: true`, so a file opens
 * in versions without the flag — which no refill moves and which look
 * unreviewed until a gesture on them promotes them. A distributed tick
 * inside a new span is free again. Any session with a score: audio ↔
 * reference lays the anchors on the target's grid (_distributeOnGrid).
 * Score ↔ reference refuses a span with an unscored gap in it.
 *
 * Applied at once as ONE undo step: a batch of fix-anchor entries, one per
 * tick that changes, each owning the local linear fill (by quarter — the
 * same constant tempo) of the span to its left, or to its right where the
 * left neighbour is the fixed one. No worker call: nothing outside the span
 * moves, since its ends do not.
 */
async function _distribute() {
  const f = _fix;
  if (!f) return;
  const audio = f.mode === "audio";
  if (f.scoreless || !f.qOn) {
    _announce("Distribute needs a score: it spaces ticks by the score's rhythm.");
    return;
  }
  if (f.realignBusy || _batch) {
    _announce("Still realigning the last fix — one moment.");
    return;
  }
  const refOn = scoreAlignment?.ref_onset;
  const refOff = scoreAlignment?.ref_offset;
  if (!audio && (!Array.isArray(refOn) || !Array.isArray(refOff))) {
    _announce("This alignment has no ref_offset table; corrections need one.");
    return;
  }
  const sel = [...f.multiSel].filter((ix) => f.groups[ix]).sort((a, b) => a - b);
  if (sel.length < 2) {
    _announce(
      "Select the span to distribute first — a marquee, Shift+click, or A — from its first tick to its last.",
    );
    return;
  }
  const lo = sel[0];
  const hi = sel[sel.length - 1];
  if (hi - lo < 2) {
    _announce("Distribute needs at least one tick between the two ends.");
    return;
  }
  const iLoEv = _anchorEventOf(f.groups[lo]);
  const iHiEv = _anchorEventOf(f.groups[hi]);
  if (!audio && _corrections.gaps.some((gp) => gp.i >= iLoEv && gp.i < iHiEv)) {
    _announce("An unscored gap lies inside the span: distribute on either side of it.");
    return;
  }
  // Audio ↔ reference: the anchors are the target recording's, keyed by
  // reference time; the score's quarters still set the rhythm.
  const ticks = [];
  for (let ix = lo; ix <= hi; ix++) {
    const g = f.groups[ix];
    const i = _anchorEventOf(g);
    const prev = audio ? _groupTargetAnchor(g) : findAnchor(_corrections, i);
    const reviewed = audio
      ? !!prev && !prev.distributed
      : g.eventIxs.some((e) => {
          const a = findAnchor(_corrections, e);
          return a && !a.distributed;
        });
    ticks.push({
      ix,
      i,
      q: f.qOn[i],
      t: _groupStripTime(g),
      refT: audio ? _groupKeyRefT(g) : null,
      end: ix === lo || ix === hi,
      fixed: ix === lo || ix === hi || reviewed,
      prev,
    });
  }
  let times;
  try {
    times = constantTempoTimes(ticks.map((k) => ({ q: k.q, t: k.t, fixed: k.fixed })));
  } catch (err) {
    _announce(`Cannot distribute here: ${err.message.replace(/^distribute: /, "")}.`);
    return;
  }
  if (audio) {
    const res = _distributeOnGrid(f, ticks, times);
    if (res) _finishDistribute(f, ticks, times, lo, hi, res);
    return;
  }
  const dur = _refDuration();
  const ctx = { nEvents: f.nEvents, refDuration: dur };
  if (!_pristine) _pristine = { on: refOn.slice(), off: refOff.slice() };

  // One entry per tick that changes: the free ones (distributed), and a free
  // END (pinned, approve). Captured before anything is written.
  const entryOf = new Map();
  ticks.forEach((tk, k) => {
    const pin = tk.end && !tk.prev;
    if (tk.fixed && !pin) return;
    entryOf.set(k, {
      type: "fix-anchor",
      i: tk.i,
      q: tk.q,
      t: times[k],
      kind: pin ? "approve" : "drag",
      distributed: !pin,
      barHint: _barOfQuarter(tk.q),
      prevAnchor: tk.prev ? { ...tk.prev } : null,
      dissolvedGaps: [],
      selfBefore: { on: refOn[tk.i], off: refOff[tk.i] },
      selfAfter: null,
      segments: [],
      anchorOffsets: [],
      window: { t0: times[k], t1: times[k] },
    });
  });

  // The model: the span's old distributed anchors come off (they are being
  // replaced, and their old times would bound the new ones), then the ends,
  // then the free ticks in order.
  for (const [k] of entryOf) {
    const tk = ticks[k];
    if (tk.prev && tk.prev.distributed) {
      const at = _corrections.anchors.findIndex((a) => a.i === tk.i);
      if (at !== -1) _corrections.anchors.splice(at, 1);
    }
  }
  const order = [...entryOf.keys()].sort((a, b) => {
    const ea = ticks[a].end ? 0 : 1;
    const eb = ticks[b].end ? 0 : 1;
    return ea - eb || a - b;
  });
  try {
    for (const k of order) {
      const e = entryOf.get(k);
      setAnchor(_corrections, { i: e.i, q: e.q, t: e.t, kind: e.kind, ts: Date.now() }, ctx);
      const a = findAnchor(_corrections, e.i);
      if (e.distributed) a.distributed = true;
      else delete a.distributed;
    }
  } catch (err) {
    // Put the model back as it was: what was laid comes off, what was removed returns.
    for (const k of order) {
      const at = _corrections.anchors.findIndex((a) => a.i === ticks[k].i);
      if (at !== -1) _corrections.anchors.splice(at, 1);
    }
    for (const k of order) {
      const p = ticks[k].prev;
      if (p) _corrections.anchors.push({ ...p });
    }
    _corrections.anchors.sort((a, b) => a.i - b.i);
    _announce(`Cannot distribute here: ${err.message}`);
    return;
  }

  // The tables: each moved tick's onset, then a linear fill (by quarter) of
  // every span between consecutive ticks that touches a moved one.
  ticks.forEach((tk, k) => {
    if (!tk.fixed) applyAnchorValue(refOn, tk.i, times[k]);
  });
  let filled = 0;
  for (let k = 1; k < ticks.length; k++) {
    const A = ticks[k - 1];
    const B = ticks[k];
    const owner = entryOf.get(k) && !B.fixed ? entryOf.get(k) : entryOf.get(k - 1);
    if (A.fixed && B.fixed) continue; // both ends stay: nothing inside moves
    const seg = { iA: A.i, tA: times[k - 1], iB: B.i, tB: times[k], interiorCount: B.i - A.i - 1 };
    const res = _linearFill(seg);
    const before = applySegment(refOn, refOff, seg, res.ref_onset, res.ref_offset);
    owner.segments.push({
      iA: seg.iA,
      iB: seg.iB,
      interiorCount: seg.interiorCount,
      beforeOn: before.beforeOn,
      beforeOff: before.beforeOff,
      afterOn: res.ref_onset.slice(),
      afterOff: res.ref_offset.slice(),
    });
    owner.window.t0 = Math.min(owner.window.t0, seg.tA);
    owner.window.t1 = Math.max(owner.window.t1, seg.tB);
    if (res.anchor_a_offset != null) {
      if (seg.iA !== owner.i) {
        owner.anchorOffsets.push({ i: seg.iA, before: refOff[seg.iA], after: res.anchor_a_offset });
      }
      refOff[seg.iA] = res.anchor_a_offset;
    }
    filled++;
  }

  // The degenerate-offset canary over the span, and each entry's after-values.
  let degenerate = 0;
  let renderT1 = times[times.length - 1];
  for (let e = ticks[0].i; e <= ticks[ticks.length - 1].i; e++) {
    if (!Number.isFinite(refOn[e])) continue;
    if (Number.isFinite(refOff[e]) && refOff[e] <= refOn[e]) degenerate++;
    renderT1 = Math.max(renderT1, refOn[e] + _soundingDur(refOn, refOff, e));
  }
  if (degenerate) {
    console.warn(`fix mode: distribute left ${degenerate} event(s) with ref_offset <= ref_onset`);
  }
  const entries = [...entryOf.values()].sort((a, b) => a.i - b.i);
  for (const e of entries) {
    e.selfAfter = { on: refOn[e.i], off: refOff[e.i] };
    e.renderT1 = Math.max(e.window.t1, renderT1);
  }
  _finishDistribute(f, ticks, times, lo, hi, { entries, filled, degenerate, renderT1 });
}

/**
 * Distribute, audio ↔ reference: the free ticks become DISTRIBUTED target
 * anchors at their constant-tempo times (a free end, an approve pin), and the
 * target's grid between consecutive ticks that touch a moved one is filled
 * linearly — the ticks carry the tempo, so nothing outside the span moves.
 * One fix-grid-anchor entry per changed tick; each raster sample is owned by
 * exactly one (the moved tick to its right, else to its left). Returns
 * {entries, filled, degenerate, renderT1}, or null after announcing why not.
 */
function _distributeOnGrid(f, ticks, times) {
  const file = f.targetFile;
  const grid = _targetGrid();
  const refGrid = alignmentGrids[f.refFile];
  if (!grid || !refGrid || grid.length !== refGrid.length) {
    _announce(`${file} has no grid on the reference raster; nothing to distribute.`);
    return null;
  }
  const ctx = {
    refGrid,
    tLo: grid[0],
    tHi: grid[grid.length - 1],
    base: {
      gridLength: grid.length,
      duration: waveformPeaks[file]?.duration ?? f.targetInfo?.duration ?? null,
    },
  };
  const entryOf = new Map();
  ticks.forEach((tk, k) => {
    const pin = tk.end && !tk.prev;
    if (tk.fixed && !pin) return;
    entryOf.set(k, {
      type: "fix-grid-anchor",
      file,
      refT: tk.refT,
      i: tk.i,
      q: tk.q,
      t: times[k],
      kind: pin ? "approve" : "drag",
      distributed: !pin,
      barHint: _barOfQuarter(tk.q),
      clockHint: null,
      prevAnchor: tk.prev ? { ...tk.prev } : null,
      own: null,
      segments: [],
      window: { t0: times[k], t1: times[k] },
      renderT1: null,
    });
  });
  // The model: the span's old distributed anchors come off, then the ends,
  // then the free ticks in order (as the score ↔ reference path).
  const slot = targetSlot(_corrections, file, true);
  const drop = (refT) => {
    slot.anchors = slot.anchors.filter((a) => Math.abs(a.refT - refT) > 1e-6);
  };
  for (const [k] of entryOf) if (ticks[k].prev?.distributed) drop(ticks[k].prev.refT);
  const order = [...entryOf.keys()].sort((a, b) => (ticks[a].end ? 0 : 1) - (ticks[b].end ? 0 : 1) || a - b);
  try {
    for (const k of order) {
      const e = entryOf.get(k);
      setTargetAnchor(_corrections, file, { refT: e.refT, t: e.t, kind: e.kind, ts: Date.now(), i: e.i, q: e.q }, ctx);
      const a = findTargetAnchor(_corrections, file, e.refT);
      if (e.distributed) a.distributed = true;
      else delete a.distributed;
    }
  } catch (err) {
    for (const k of order) drop(ticks[k].refT);
    for (const k of order) if (ticks[k].prev) slot.anchors.push({ ...ticks[k].prev });
    slot.anchors.sort((a, b) => a.refT - b.refT);
    _syncCorrectionsHeader();
    _announce(`Cannot distribute here: ${err.message}`);
    return null;
  }
  // The grid: each moved tick's own sample (when it sits on one), then the
  // samples strictly between consecutive ticks where either moved.
  ticks.forEach((tk, k) => {
    const e = entryOf.get(k);
    if (!e || e.kind === "approve") return;
    const own = applyTargetAnchorValue(grid, refGrid, tk.refT, times[k]);
    if (own) e.own = { k: own.k, before: own.before, after: times[k] };
  });
  let filled = 0;
  const parts = [];
  for (let k = 1; k < ticks.length; k++) {
    const A = ticks[k - 1];
    const B = ticks[k];
    if (A.fixed && B.fixed) continue;
    const owner = !B.fixed ? entryOf.get(k) : entryOf.get(k - 1);
    const kLo = rasterAfter(refGrid, A.refT);
    const kHi = rasterBefore(refGrid, B.refT);
    owner.window.t0 = Math.min(owner.window.t0, times[k - 1]);
    owner.window.t1 = Math.max(owner.window.t1, times[k]);
    if (kHi < kLo) continue;
    const seg = { refA: A.refT, tA: times[k - 1], refB: B.refT, tB: times[k], kLo, kHi, interiorCount: kHi - kLo + 1 };
    const vals = _linearGridFill(seg, refGrid.slice(kLo, kHi + 1));
    const before = applyGridSegment(grid, seg, vals);
    const part = { kLo, kHi, interiorCount: seg.interiorCount, before: before.before, after: vals.slice() };
    owner.segments.push(part);
    parts.push(part);
    filled++;
  }
  f.lastExactEdits = _exactAnchorsInGrid(grid, refGrid, file, parts);
  _dirtyGridFiles.add(file);
  _recomputeProjection(f);
  const { on: pOn, off: pOff } = _audTables(f);
  let renderT1 = times[times.length - 1];
  for (let e = ticks[0].i; e <= ticks[ticks.length - 1].i; e++) {
    const end = pOn[e] + _soundingDur(pOn, pOff, e);
    if (Number.isFinite(end)) renderT1 = Math.max(renderT1, end);
  }
  const entries = [...entryOf.values()].sort((a, b) => a.refT - b.refT);
  for (const e of entries) e.renderT1 = Math.max(e.window.t1, renderT1);
  return { entries, filled, degenerate: 0, renderT1 };
}

/** Distribute's common close: one undo step, the test surface, the UI, the replay. */
function _finishDistribute(f, ticks, times, lo, hi, { entries, filled, degenerate, renderT1 }) {
  if (!entries.length) {
    _announce("Nothing to distribute: every tick in the span is anchored.");
    return;
  }
  if (entries.length === 1) pushFixUndoEntry(entries[0]);
  else {
    pushFixUndoEntry({
      type: "fix-anchor-batch",
      op: "distribute",
      entries,
      count: entries.length,
      i: entries[0].i,
      barHint: entries[0].barHint,
    });
  }
  const moved = ticks.filter((tk) => !tk.fixed).length;
  const splits = ticks.filter((tk) => tk.fixed && !tk.end).length;
  f.lastDistribute = {
    lo,
    hi,
    moved,
    splits,
    pinned: entries.filter((e) => e.kind === "approve").length,
    filled,
    degenerate,
    times: times.slice(),
  }; // test surface
  _syncCorrectionsHeader();
  _syncRealignUi();
  _auditionRerender(times[0], renderT1);
  _scheduleRedraw();
  _announce(
    `Distributed ${moved} tick${moved === 1 ? "" : "s"} at a constant tempo` +
      (splits ? `, split by ${splits} anchor${splits === 1 ? "" : "s"} inside` : "") +
      ": they are anchored as distributed until you review them (Enter or a drag).",
  );
  _lastReplay = { t0: times[0], fixedT: times[1] };
  if (!_replaySuppressed) _replayFix(_lastReplay, { auto: true });
}

/** One entry of a fix-anchor-batch through history. */
function _batchEntryHop(entry, undo) {
  if (entry.type === "fix-unanchor") _unanchorHop(entry, undo);
  else if (undo) _undoEntryData(entry);
  else _redoEntryData(entry);
}

/**
 * Where a fix's replay opens: half a second before the previous anchor, but
 * never more than MAX_RUNUP_SEC before the fix itself. `window.t0` is the
 * previous anchor's time — or 0 when there is none — so without the ceiling a
 * fix into virgin territory replays from the top of the recording.
 */
function _replayStartT(t0, fixedT) {
  return Math.max(0, Math.max(t0 - REPLAY_PREROLL_SEC, fixedT - MAX_RUNUP_SEC));
}

/** Replay the span a commit invalidated. Shared by the auto-replay and R. */
function _replayFix(r, { auto = false } = {}) {
  const f = _fix;
  if (!f || !r || !f.aud?.ready) return false;
  f.followFloor = null;
  // A fix inside a loop: the loop's next pass is its replay. Paused, the
  // loop starts (held, so it plays on without moving the view).
  const loop = f.aud.loopSpan;
  if (auto && _inLoop(r.fixedT, loop)) {
    _holdPlayback();
    if (!f.aud.playing) {
      _audSeek(loop.a);
      _audPlay();
    }
    return true;
  }
  // A replay belongs to its fix: it is held (_holdPlayback). Held, the
  // follower never turns back to an earlier page the replay starts on, so
  // the page-only pass replays once needed (until 0.149.0) is gone.
  _holdPlayback();
  _audSeek(_replayStartT(r.t0, r.fixedT));
  _audPlay();
  return true;
}

/**
 * Interior refill by proportion of score quarters — the honest answer for a
 * span too small for DTW (interior events sit within a breath of both
 * anchors, so the tempo curve between them is as good as linear). Same
 * clip-into-span discipline as the worker's refill, including the left
 * anchor's own offset remap (a stale offset can land before its onset).
 */
function _linearFill(seg) {
  const f = _fix;
  const refOn = scoreAlignment.ref_onset;
  const qA = seg.iA >= 0 ? f.qOn[seg.iA] : 0;
  const qB = seg.iB < f.nEvents ? f.qOn[seg.iB] : f.qOff[f.nEvents - 1];
  const scale = (seg.tB - seg.tA) / Math.max(qB - qA, 1e-9);
  const lin = (q) => seg.tA + (q - qA) * scale;
  const clip = (v) => Math.min(Math.max(v, seg.tA), seg.tB);
  // Onsets belong to this segment and clip into it. An OFFSET past qB —
  // a tie, a sustained note under a moving line; 8.3% of the Fledermaus HQ
  // corpus's onset groups at the adjacent-anchor spacing this path serves —
  // belongs to the music after the next anchor
  // and continues at the same rate (the worker's _map_off rule). Clipping it
  // to tB truncated the note, and for the dragged event's own offset it could
  // collapse the note onto its onset: the synth's 20 ms floor, heard as a
  // dropped note.
  const dur = _refDuration();
  const mapOff = (q) => (q <= qB ? clip(lin(q)) : Math.min(lin(q), dur));
  const on = [];
  const off = [];
  // keepOnsets: the span BEHIND a fix, where no TICK moves but the offsets —
  // the left anchor's chord voices. Tremolo strokes between the two ticks
  // have none of their own; they follow linearly, or a fix dragged back past
  // one would leave it sounding after the note it precedes.
  const kA = qKey(qA);
  for (let e = seg.iA + 1; e < seg.iB; e++) {
    const keep = seg.keepOnsets && qKey(f.qOn[e]) === kA;
    on.push(keep ? refOn[e] : clip(lin(f.qOn[e])));
    off.push(mapOff(f.qOff[e]));
  }
  return {
    ref_onset: on,
    ref_offset: off,
    anchor_a_offset: seg.iA >= 0 ? mapOff(f.qOff[seg.iA]) : null,
    hop: 0,
  };
}

/** Reverse a partially applied commit (worker error, exit mid-flight). */
function _rollbackCommit(entry) {
  const refOn = scoreAlignment?.ref_onset;
  const refOff = scoreAlignment?.ref_offset;
  if (!refOn || !refOff) return;
  for (const s of entry.segments) {
    for (let k = 0; k < s.interiorCount; k++) {
      refOn[s.iA + 1 + k] = s.beforeOn[k];
      refOff[s.iA + 1 + k] = s.beforeOff[k];
    }
  }
  for (const ao of entry.anchorOffsets) refOff[ao.i] = ao.before;
  refOn[entry.i] = entry.selfBefore.on;
  refOff[entry.i] = entry.selfBefore.off;
  _restoreAnchorState(entry);
}

/** Put the model back to its pre-entry state (shared by rollback and undo). */
function _restoreAnchorState(entry) {
  const at = _corrections.anchors.findIndex((a) => a.i === entry.i);
  if (at !== -1) _corrections.anchors.splice(at, 1);
  if (entry.prevAnchor) {
    const a = { ...entry.prevAnchor };
    const ins = _corrections.anchors.findIndex((x) => x.i > a.i);
    if (ins === -1) _corrections.anchors.push(a);
    else _corrections.anchors.splice(ins, 0, a);
  }
  for (const gp of entry.dissolvedGaps || []) {
    if (!_corrections.gaps.some((x) => x.i === gp.i)) {
      _corrections.gaps.push({ ...gp });
      _corrections.gaps.sort((a, b) => a.i - b.i);
    }
  }
  syncGapTimes(_corrections);
  _syncCorrectionsHeader();
}

/** Keep header.corrections — the durable hand-correction record — in step. */
function _syncCorrectionsHeader() {
  _correctionsEpoch++;
  const header = loadedAlignmentJSON?.header;
  if (!header) return;
  if (
    !_corrections.anchors.length &&
    !_corrections.gaps.length &&
    !hasTargetAnchors(_corrections) &&
    !_corrections.refTicks?.length
  ) {
    delete header.corrections;
    return;
  }
  if (!_correctionsBase) {
    _correctionsBase = {
      verovioVersion: header.verovioVersion ?? null,
      verovioOptions: header.verovioOptions ?? null,
      alignmentParams: header.alignmentParams ?? null,
      // Since 0.143.0: which score aligner made the base (absent = older).
      ...(header.scoreAligner ? { scoreAligner: header.scoreAligner } : {}),
    };
  }
  header.corrections = serializeCorrections(_corrections, _correctionsBase);
  if (_refTickDetector) header.corrections.refTickDetector = { ..._refTickDetector };
  if (_refillMethodsUsed.size) {
    header.corrections.refill = { methods: [..._refillMethodsUsed].sort() };
    if (_refillMethodsUsed.has("shift")) header.corrections.refill.shiftTauSec = REFILL_SHIFT_TAU_SEC;
  }
}

/** Where an entry happened, for announcements: near its bar, or — score-less —
 *  at its reference time. */
function _placeOf(entry) {
  if (entry.clockHint) return `at ${entry.clockHint}`;
  return `near bar ${entry.barHint ?? "?"}`;
}

/** Rough bar number for a quarter position (announcement copy only). */
function _barOfQuarter(q) {
  let bar = 0;
  for (const e of timemap) {
    if (!("measureOn" in e)) continue;
    if (e.qstamp > q + 1e-6) break;
    bar++;
  }
  return bar || null;
}

// ---------------------------------------------------------------------------
// Global undo integration (listen.js's unified stack calls these)
// ---------------------------------------------------------------------------

/**
 * Apply the UNDO of a fix-anchor entry: restore the before-values (snapshot
 * semantics — never the worker) and the model's previous anchor state. With
 * fix mode open the affected onset is selected so the change is visible; with
 * it closed the hop announces itself instead of changing data silently
 * off-screen (the cluster-B nicety).
 */
export function applyFixCorrectionUndo(entry) {
  if (entry.type === "fix-ref-tick") {
    _refTickHop(entry, true);
    return;
  }
  if (entry.type === "fix-unanchor") {
    _unanchorHop(entry, true);
    _afterHistoryHop(entry, "Undid");
    _syncRealignUi();
    return;
  }
  if (entry.type === "fix-gap") {
    _undoGapEntry(entry);
    _afterHistoryHop(entry, "Undid");
    return;
  }
  if (entry.type === "fix-realign") {
    _undoRealignData(entry);
    _afterHistoryHop(entry, "Undid", entry.spans.length);
    _syncRealignUi();
    return;
  }
  if (entry.type === "fix-anchor-batch") {
    // A "move to nearest onset" batch, or Enter on a multi-selection: its
    // entries come off in reverse, then one hop covering the whole span.
    for (let k = entry.entries.length - 1; k >= 0; k--) _batchEntryHop(entry.entries[k], true);
    _afterHistoryHop(entry.entries[0], "Undid", entry.entries.length, _batchWindow(entry));
    _syncRealignUi();
    return;
  }
  _undoEntryData(entry);
  _afterHistoryHop(entry, "Undid");
  _syncRealignUi();
}

function _undoEntryData(entry) {
  _pendingOnHop(entry, false);
  if (entry.type === "fix-grid-anchor") {
    _undoGridEntryData(entry);
    return;
  }
  const refOn = scoreAlignment?.ref_onset;
  const refOff = scoreAlignment?.ref_offset;
  if (!refOn) return;
  if (entry.kind !== "approve" && Array.isArray(refOff)) {
    for (const s of entry.segments) {
      for (let k = 0; k < s.interiorCount; k++) {
        refOn[s.iA + 1 + k] = s.beforeOn[k];
        refOff[s.iA + 1 + k] = s.beforeOff[k];
      }
    }
    for (const ao of entry.anchorOffsets) refOff[ao.i] = ao.before;
    refOn[entry.i] = entry.selfBefore.on;
    refOff[entry.i] = entry.selfBefore.off;
  }
  _restoreAnchorState(entry);
}

/** Apply the REDO of a fix-anchor entry: the after-values and the anchor. */
export function applyFixCorrectionRedo(entry) {
  if (entry.type === "fix-ref-tick") {
    _refTickHop(entry, false);
    return;
  }
  if (entry.type === "fix-unanchor") {
    _unanchorHop(entry, false);
    _afterHistoryHop(entry, "Redid");
    _syncRealignUi();
    return;
  }
  if (entry.type === "fix-gap") {
    _redoGapEntry(entry);
    _afterHistoryHop(entry, "Redid");
    return;
  }
  if (entry.type === "fix-realign") {
    _redoRealignData(entry);
    _afterHistoryHop(entry, "Redid", entry.spans.length);
    _syncRealignUi();
    return;
  }
  if (entry.type === "fix-anchor-batch") {
    for (const e of entry.entries) _batchEntryHop(e, false);
    _afterHistoryHop(entry.entries[0], "Redid", entry.entries.length, _batchWindow(entry));
    _syncRealignUi();
    return;
  }
  _redoEntryData(entry);
  _afterHistoryHop(entry, "Redid");
  _syncRealignUi();
}

function _redoEntryData(entry) {
  _pendingOnHop(entry, true);
  if (entry.type === "fix-grid-anchor") {
    _redoGridEntryData(entry);
    return;
  }
  const refOn = scoreAlignment?.ref_onset;
  const refOff = scoreAlignment?.ref_offset;
  if (!refOn) return;
  if (entry.kind !== "approve" && Array.isArray(refOff)) {
    for (const s of entry.segments) {
      for (let k = 0; k < s.interiorCount; k++) {
        refOn[s.iA + 1 + k] = s.afterOn[k];
        refOff[s.iA + 1 + k] = s.afterOff[k];
      }
    }
    for (const ao of entry.anchorOffsets) refOff[ao.i] = ao.after;
    refOn[entry.i] = entry.selfAfter.on;
    refOff[entry.i] = entry.selfAfter.off;
  }
  if (entry.floating) return; // an auto-anchor-off move laid none
  // Re-lay the anchor (and re-dissolve any gap it had replaced).
  const at = _corrections.anchors.findIndex((a) => a.i === entry.i);
  if (at !== -1) _corrections.anchors.splice(at, 1);
  for (const gp of entry.dissolvedGaps || []) {
    _corrections.gaps = _corrections.gaps.filter((x) => x.i !== gp.i);
  }
  const a = { i: entry.i, q: entry.q, t: entry.t, kind: entry.kind, ts: null };
  if (entry.distributed) a.distributed = true;
  const ins = _corrections.anchors.findIndex((x) => x.i > a.i);
  if (ins === -1) _corrections.anchors.push(a);
  else _corrections.anchors.splice(ins, 0, a);
  syncGapTimes(_corrections);
  _syncCorrectionsHeader();
}

/** The audition span a batch entry touched, from its first fix to its last. */
function _batchWindow(batch) {
  let t0 = Infinity;
  let t1 = -Infinity;
  for (const e of batch.entries) {
    if (!e.window) continue;
    t0 = Math.min(t0, e.window.t0);
    t1 = Math.max(t1, e.renderT1 ?? e.window.t1);
  }
  return Number.isFinite(t0) ? { t0, t1 } : null;
}

function _afterHistoryHop(entry, verb, count = 1, win = null) {
  const f = _fix;
  const gridEntry = _isGridEntry(entry);
  // A grid hop is visible only to a session on THAT recording; any other open
  // session neither shows nor plays it, so it is announced like an off-screen
  // hop and the main view catches up at exit.
  const visible = f && (!gridEntry || (f.mode === "audio" && f.targetFile === entry.file));
  if (visible) {
    if (gridEntry) _recomputeProjection(f);
    const ix = f.scoreless
      ? f.groups.findIndex((g) => Math.abs(_groupKeyRefT(g) - entry.refT) <= REF_T_EPS)
      : f.groups.findIndex((g) => g.eventIxs.includes(entry.i));
    if (ix !== -1) _select(ix, { seek: false });
    const w =
      win || (entry.window ? { t0: entry.window.t0, t1: entry.renderT1 ?? entry.window.t1 } : null);
    if (w) _auditionRerender(w.t0, w.t1);
    f.growPending = true;
    _scheduleRedraw();
  } else {
    const where = entry.barHint || entry.clockHint ? _placeOf(entry) : `at event ${entry.i}`;
    const what =
      entry.type === "fix-gap"
        ? "unscored-audio gap"
        : entry.type === "fix-realign"
          ? `re-alignment of ${count} span${count === 1 ? "" : "s"}` +
            (gridEntry ? ` of ${entry.file}` : "")
          : gridEntry
          ? `${count > 1 ? `${count} ` : ""}alignment correction${count > 1 ? "s" : ""} of ${entry.file}`
          : count > 1
            ? `${count} alignment corrections`
            : "alignment correction";
    _announce(`${verb} ${what} ${where}.`);
    // The hop changed data no open session shows: the main view catches up
    // now if none is open, or at exit (the dirty set) if another one is.
    if (!f) _refreshMainView();
  }
}

/** Transient toast for changes the user cannot currently see. */
function _announce(text) {
  _lastAnnounce = text;
  let el = document.getElementById("fix-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "fix-toast";
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add("fix-toast-show");
  clearTimeout(_announceTimer);
  _announceTimer = setTimeout(() => el.classList.remove("fix-toast-show"), 4000);
}

// ---------------------------------------------------------------------------
// Revert integration (listen.js's "Revert all" includes fix corrections)
// ---------------------------------------------------------------------------

/** Whether fix-mode corrections have changed anything since the piece loaded. */
export function fixCorrectionsDirty() {
  if (_pristine) {
    const on = scoreAlignment?.ref_onset || [];
    const off = scoreAlignment?.ref_offset || [];
    for (let k = 0; k < _pristine.on.length; k++) {
      if (on[k] !== _pristine.on[k] || off[k] !== _pristine.off[k]) return true;
    }
  }
  // The grids themselves are listen.js's to compare (its as-loaded copies
  // cover every recording); the record is this module's.
  return (
    JSON.stringify({
      a: _corrections.anchors,
      g: _corrections.gaps,
      u: _corrections.audio,
      r: _corrections.refTicks || [],
    }) !== _loadedCorrectionsJson
  );
}

/** Restore the as-loaded ref tables and correction record ("Revert all"). */
export function fixRevertCorrections() {
  if (_fix?.realignBusy) {
    _announce("A realign is still running — try Revert again in a moment.");
    return;
  }
  if (_pristine) {
    const on = scoreAlignment?.ref_onset;
    const off = scoreAlignment?.ref_offset;
    if (on) {
      for (let k = 0; k < _pristine.on.length; k++) {
        on[k] = _pristine.on[k];
        if (Array.isArray(off)) off[k] = _pristine.off[k];
      }
    }
    _pristine = null;
  }
  const loaded = _loadedCorrectionsJson
    ? JSON.parse(_loadedCorrectionsJson)
    : { a: [], g: [], u: {}, r: [] };
  _corrections = { anchors: loaded.a, gaps: loaded.g, audio: loaded.u || {}, refTicks: loaded.r || [] };
  _syncCorrectionsHeader();
  // The grids: listen.js's "Revert all" has already put every recording's
  // as-loaded grid back (it owns those copies), so this module only has to
  // stop remembering them as dirty and re-project what a session shows.
  _dirtyGridFiles.clear();
  const f = _fix;
  if (f) {
    if (f.scoreless) {
      const sel = f.groups[f.selGroupIx];
      _rebuildScorelessTicks(f, sel ? _groupRefT(sel) : 0);
    }
    _recomputeProjection(f);
    if (f.aud?.ready) _auditionRerender(0, f.aud.duration);
    _scheduleRedraw();
  } else {
    _refreshMainView();
  }
}

// ---------------------------------------------------------------------------
// The fix-mode keyboard
// ---------------------------------------------------------------------------

/**
 * Fix mode's keyboard (listen.js's global handler stands down while a fix
 * session is open — see enterFixMode). Ctrl/Cmd combinations pass through:
 * undo and redo stay global on listen.js's stack by ruling, and Ctrl+Arrow
 * is macOS Mission Control's anyway (the page never sees it). Bare Alt+Arrow
 * is deliberately left to the browser too (history navigation on
 * Windows/Linux) — the nudge modifiers are Shift and Shift+Alt, the app's
 * existing marker-nudge convention.
 */
function _onFixKeydown(e) {
  const f = _fix;
  if (!f) return;
  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  if (
    e.target.closest?.(
      ".gm-modal, #settings-drawer, .lh-v6-drawer, .lh-v6-confirm-overlay",
    )
  ) {
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  const hadPendingNudge = !!f.drag?.keyboard;
  let handled = true;
  switch (e.code) {
    case "Space":
      if (e.altKey) {
        handled = false;
        break;
      }
      _commitPendingNudge();
      _audToggle();
      break;
    case "ArrowLeft":
    case "ArrowRight": {
      _heldArrows.add(e.code);
      const dir = e.code === "ArrowLeft" ? -1 : 1;
      if (e.shiftKey) _nudge(dir, e.altKey);
      else if (e.altKey) handled = false;
      else _skipOnset(dir);
      break;
    }
    case "ArrowUp":
    case "ArrowDown":
      if (e.shiftKey || e.altKey) {
        handled = false;
        break;
      }
      _turnPage(e.code === "ArrowUp" ? -1 : 1);
      break;
    case "Home":
    case "End":
      if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) {
        handled = false;
        break;
      }
      _gotoEdge(e.code === "End");
      break;
    case "Enter": {
      if (e.altKey) {
        handled = false;
        break;
      }
      if (hadPendingNudge) {
        // Enter on a floating nudge means "commit it now", not "approve".
        _commitPendingNudge();
        break;
      }
      // A drag-selection of several ticks: anchor or unanchor them all at once.
      if (f.multiSel.size > 1) {
        _toggleAnchorSelection().catch((err) =>
          console.error("fix mode: batch anchor failed:", err),
        );
        break;
      }
      // Enter anchors the selected tick where it stands; Enter again unanchors.
      // A distributed tick is promoted to an ordinary anchor where it stands.
      const g = f.groups[f.selGroupIx];
      if (g && _groupAnchored(g) && !_gapAtGroup(g) && !_groupDistributed(g)) {
        _unanchorGroup(f.selGroupIx);
      } else if (g) {
        _commitAnchor(f.selGroupIx, _groupStripTime(g), "approve").catch((err) =>
          console.error("fix mode: approve failed:", err),
        );
      }
      break;
    }
    case "Backspace":
    case "Delete":
      if (e.altKey || e.shiftKey) {
        handled = false;
        break;
      }
      // A floating nudge is the move in hand: it is dropped, nothing else.
      // Score-less, an added tick with no anchor goes; an anchored one is
      // unanchored first, as any tick is.
      if (hadPendingNudge) _cancelPendingNudge();
      else if (f.groups[f.selGroupIx] && !_removeRefTick(f.selGroupIx)) _unanchorGroup(f.selGroupIx);
      break;
    case "KeyR":
      if (e.altKey) {
        handled = false;
        break;
      }
      if (e.shiftKey) {
        // Shift+R: Re-align the spans ahead of the pinned fixes (a floating
        // nudge commits first — it is a fix like the others).
        _commitPendingNudge();
        if (!f.pending.length) _announce("Nothing waits for Re-align.");
        else {
          _realignPending().catch((err) => console.error("fix mode: re-align failed:", err));
        }
        break;
      }
      // Deliberately does NOT commit a floating nudge: R means "let me hear
      // the last fix again", which is the whole point of suppressing the
      // automatic one, and a pending nudge is still being thought about.
      if (!_lastReplay) _announce("No fix to replay yet.");
      else if (!_replayFix(_lastReplay)) {
        _announce("The audition is still preparing.");
      }
      break;
    case "KeyA":
      if (e.altKey || e.shiftKey) {
        handled = false;
        break;
      }
      _commitPendingNudge();
      _toggleSelectAllOnPage();
      break;
    case "Equal":
    case "NumpadAdd":
      if (e.altKey) {
        handled = false;
        break;
      }
      _stepZoom(SCORE_ZOOM_STEP);
      break;
    case "Minus":
    case "NumpadSubtract":
      if (e.altKey) {
        handled = false;
        break;
      }
      _stepZoom(-SCORE_ZOOM_STEP);
      break;
    case "KeyS":
      if (e.altKey || e.shiftKey) {
        handled = false;
        break;
      }
      _commitPendingNudge();
      _snapSelectionToOnsets().catch((err) =>
        console.error("fix mode: move to onset failed:", err),
      );
      break;
    case "KeyG":
      if (e.altKey || e.shiftKey) {
        handled = false;
        break;
      }
      _commitPendingNudge();
      _toggleGap();
      break;
    case "KeyD":
      if (e.altKey || e.shiftKey) {
        handled = false;
        break;
      }
      _commitPendingNudge();
      _distribute().catch((err) => console.error("fix mode: distribute failed:", err));
      break;
    case "Escape":
      if (hadPendingNudge) _cancelPendingNudge();
      else if (f.loopDrag) _endLoopDrag(f);
      else if (clearLoop()) {
        // first Escape removes the loop, growing or set…
        _announce("Loop removed.");
      } else if (f.multiSel.size) {
        f.multiSel.clear(); // …the next drops the multi-selection…
        _scheduleRedraw();
      } else exitFixMode(); // …a bare one exits
      break;
    case "KeyL":
      if (e.altKey) {
        handled = false;
        break;
      }
      _commitPendingNudge();
      if (e.shiftKey) _loopSelectionKey(); // what is marked (ruled 2026-12-07)
      else _loopKey(); // the listening view's cycle
      break;
    default:
      handled = false;
  }
  // The edit keys hold the playback they happen in (_holdPlayback); the
  // transport's (Space, bare arrows, paging, zoom) do not.
  if (handled && (FIX_EDIT_KEYS.has(e.code) || (e.shiftKey && e.code.startsWith("Arrow")))) {
    _holdPlayback();
  }
  if (handled) {
    e.preventDefault();
    e.stopPropagation();
  }
}

/** Keys that edit or select markers (Shift+Arrow nudges count as well). */
const FIX_EDIT_KEYS = new Set(["Enter", "Backspace", "Delete", "KeyR", "KeyA", "KeyS", "KeyG", "KeyD"]);

// ---------------------------------------------------------------------------
// Correction-engine bootstrap (decode ref audio + the worker's fix_begin)
// ---------------------------------------------------------------------------

/** One line: where the arming seconds went. */
function _logArmingTrail(f) {
  const T = f.timing;
  if (!T?.readyMs) return;
  const s = (ms) => (ms == null ? "?" : `${(ms / 1000).toFixed(1)} s`);
  const w = T.worker || {};
  const b = w.boot;
  const runtime =
    w.bootMs == null
      ? "runtime ?"
      : w.bootMs < 50
        ? "runtime resident"
        : `runtime ${s(w.bootMs)}` +
          (b ? ` (pyodide ${s(b.pyodideMs)} + packages ${s(b.packagesMs)} + init ${s(b.initMs)})` : "");
  console.log(
    `fix mode: engine armed in ${s(T.readyMs)} — decode ${s(T.decodeMs)}, ` +
      `${runtime}, score synth ${s(w.beginMs)}; lanes +${s(T.lanesMs)}`,
  );
}

/** Decode the reference recording to mono Float32 at the aligner's rate —
 *  the same construction as align.js's decodeAudio. */
async function _decodeRefAudio(refFile) {
  const blob = fileBlobs.get(refFile);
  let arrayBuf;
  if (blob) {
    arrayBuf = await blob.arrayBuffer();
  } else {
    const url = resolveAudioUrl(refFile);
    if (!url) throw new Error("no audio source for the reference recording");
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`could not fetch reference audio (HTTP ${resp.status})`);
    arrayBuf = await resp.arrayBuffer();
  }
  const audioCtx = new AudioContext();
  const decoded = await audioCtx.decodeAudioData(arrayBuf);
  await audioCtx.close();
  const offlineCtx = new OfflineAudioContext(
    1,
    Math.ceil(decoded.duration * FIX_SR),
    FIX_SR,
  );
  const source = offlineCtx.createBufferSource();
  source.buffer = decoded;
  source.connect(offlineCtx.destination);
  source.start(0);
  const resampled = await offlineCtx.startRendering();
  return resampled.getChannelData(0);
}

/** Max-abs peaks from decoded samples, for a strip sharper than stored peaks. */
function _peaksFromSamples(samples, count = STRIP_PEAK_COUNT) {
  const peaks = new Array(count);
  const per = samples.length / count;
  for (let i = 0; i < count; i++) {
    const lo = Math.floor(i * per);
    const hi = Math.min(samples.length, Math.ceil((i + 1) * per));
    let m = 0;
    for (let j = lo; j < hi; j++) {
      const v = Math.abs(samples[j]);
      if (v > m) m = v;
    }
    peaks[i] = m;
  }
  return peaks;
}

/**
 * The alignment worker, created on first use. A test's worker factory that
 * arrives AFTER the load-idle prewarm already booted the real worker (the
 * prewarm fires ~2.2 s after navigation, so a load slower than that — 6.5 s
 * measured — left every stubbed spec talking to the real engine) replaces it
 * at the next use. Production never sets a factory, so this never fires there.
 */
function _ensureWorker() {
  const factory = window._listenTest?.fixWorkerFactory || null;
  if (_worker && _workerFactory === factory) return _worker;
  if (_worker) {
    try {
      _worker.terminate?.();
    } catch (_) {}
    _workerHasSession = false;
  }
  _workerFactory = factory;
  _worker = factory ? factory(alignWorkerUrl()) : createAlignWorker();
  return _worker;
}

async function _bootstrap() {
  const f = _fix;
  // The arming trail: where the seconds go, one console line once the lanes
  // land (and fixTestState().timing). The user's "loading times are fairly
  // high" (2026-09-02) is only answerable against these numbers.
  const T0 = performance.now();
  f.timing = { decodeMs: null, readyMs: null, worker: null, lanesMs: null };
  _warmRuntime(); // the runtime boots in the worker while the decode runs here
  _setChip(
    "decoding",
    "Step 1/4: reference audio…",
    "Preparing correction engine: decoding reference audio…",
  );
  _syncReadyAffordance();
  const refSamples = await _decodeRefAudio(f.refFile);
  if (!_fix || _fix !== f) return; // exited while decoding
  // Score-less: the reference pane's waveform at the strip's density, taken
  // now — the transfer to the worker below detaches the samples.
  if (f.scoreless) {
    f.refPeaks = { peaks: _peaksFromSamples(refSamples), duration: refSamples.length / FIX_SR };
    // A copy for the warped right ear, which the stretch worklet then takes.
    f.refEarPcm = refSamples.slice();
    _scheduleRedraw();
  }
  // Audio mode: the TARGET recording decodes too — it is the strip, the
  // audition's left ear, and the worker's second resident PCM. Sequential,
  // not parallel: two whole-recording decodes in flight double the peak.
  let targetSamples = null;
  if (f.mode === "audio") {
    _setChip(
      "decoding",
      "Step 1/4: target audio…",
      `Preparing correction engine: decoding ${f.targetFile}…`,
    );
    targetSamples = await _decodeRefAudio(f.targetFile);
    if (!_fix || _fix !== f) return;
  }
  f.timing.decodeMs = Math.round(performance.now() - T0);
  const samples = targetSamples || refSamples; // the STRIP recording's PCM

  // A decode also upgrades (or provides) the strip: peaks derived from the
  // full-rate samples beat the stored ~4k-point envelope at page zoom.
  const duration = samples.length / FIX_SR;
  _buildStrip({ peaks: _peaksFromSamples(samples), duration });
  _scheduleRedraw();

  // The audition copies the samples into its stereo buffer's left ear NOW —
  // the transfer below detaches them. Its synth render then chunks along in
  // the background; the play button arms when both ears are in.
  const auditionDone = _buildAudition(f, samples);
  auditionDone.catch((e) => {
    console.error("fix-mode audition build failed:", e);
  });

  _setChip(
    "loading",
    "Step 2/4: align runtime…",
    "Preparing correction engine: loading alignment runtime…",
  );
  const worker = _ensureWorker();
  worker.onmessage = (e) => {
    const d = e.data;
    // A pending realign owns the next fix_segment / fix_target_segment (or
    // error) regardless of which session is showing — the resolver's caller
    // re-checks the session.
    if (
      _pendingRealign &&
      (d.type === "fix_segment" || d.type === "fix_target_segment" || d.type === "error")
    ) {
      const p = _pendingRealign;
      _pendingRealign = null;
      if (d.type === "error") p.reject(new Error(d.message));
      else p.resolve(d);
      return;
    }
    if (!_fix || _fix !== f) return;
    if (d.type === "fix_lanes") {
      _installLanes(f, d);
      // The arming trail closes on the strip's FIRST, full reply; a
      // spectrogram re-request (what: "mel") is not part of arming, nor is
      // the score-less reference pane's.
      if (
        d.what !== "mel" &&
        !_isRefLanesReply(f, d) &&
        f.timing.readyAt &&
        f.timing.lanesMs == null
      ) {
        f.timing.lanesMs = Math.round(performance.now() - f.timing.readyAt);
        _logArmingTrail(f);
      }
    } else if (d.type === "fix_lanes_error") {
      // The lanes are a comfort, not the engine: the session stays live.
      console.warn("fix mode: lanes unavailable:", d.message);
      if (_isRefLanesReply(f, d)) {
        f.refLanesError = d.message;
        f.refLanesPending = false;
      } else {
        f.lanesError = d.message;
        f.lanesPending = false;
      }
      _scheduleRedraw();
    } else if (d.type === "progress" && !f.engineReady) {
      // fix_begin's one progress message is the score synth. Shortened to
      // fit the chip's 28ch; the full text stays in the tooltip.
      const short = /synthesis/i.test(d.message) ? "score synth…" : "working…";
      _setChip(
        "loading",
        `Step 3/4: ${short}`,
        `Preparing correction engine: ${d.message}`,
      );
    } else if (d.type === "fix_ref_onsets") {
      // Score-less: the reference's detected onsets — the session's ticks.
      const detected = { peaks: Float64Array.from(d.peaks), pat: Float64Array.from(d.pat) };
      const cfg = `${d.hop ?? LANE_HOP}/${d.smooth ?? ONSET_SMOOTH}`;
      _refOnsetCache = { file: f.refFile, cfg, ...detected };
      if (f.refOnsets) {
        // A live re-detection from the menu: only the one asked for last.
        if (f.refRederive === cfg) {
          f.refRederive = null;
          f.refDetected = detected;
          _rederiveRefTicks(f);
        }
      } else {
        f.refDetected = detected;
        f.refOnsetsWait?.resolve();
      }
    } else if (d.type === "fix_ref_onsets_error") {
      f.refOnsetsWait?.reject(new Error(d.message));
    } else if (d.type === "fix_ready" && f.scoreless) {
      _workerHasSession = true;
      if (!f.refDetected) worker.postMessage({ type: "fix_ref_onsets", ..._refTickCfg() });
      f.workerEvents = d.events;
      f.fixReady = true;
      f.timing.worker = d.timing || null;
      _maybeArm(f, T0);
    } else if (d.type === "fix_ready") {
      _workerHasSession = true;
      if (d.events?.n_events !== f.nEvents) {
        _setChip(
          "error",
          `Correction engine disagrees on the event count ` +
            `(${d.events?.n_events} vs ${f.nEvents}) — corrections disabled`,
        );
        return;
      }
      f.workerEvents = d.events;
      f.fixReady = true;
      f.timing.worker = d.timing || null;
      _maybeArm(f, T0);
    } else if (d.type === "fix_target_ready") {
      // Audio mode: the target recording is resident beside the reference.
      f.targetInfo = { name: d.name, duration: d.duration };
      f.targetReady = true;
      _maybeArm(f, T0);
    } else if (d.type === "fix_target_error") {
      _setChip("error", `Correction engine failed on ${f.targetFile}: ${d.message}`);
    } else if (d.type === "error") {
      _setChip("error", `Correction engine failed: ${d.message}`);
    }
  };
  worker.onerror = (e) => {
    if (!_fix || _fix !== f) return;
    _setChip("error", `Correction engine failed: ${e.message || "worker error"}`);
  };
  worker.postMessage(
    {
      type: "fix_begin",
      refSamples,
      meiMidi: f.midiBytes,
      options: loadedAlignmentJSON?.header?.alignmentParams || {},
    },
    [refSamples.buffer],
  );
  if (targetSamples) {
    worker.postMessage(
      { type: "fix_target_begin", name: f.targetFile, samples: targetSamples },
      [targetSamples.buffer],
    );
  }
}

/**
 * The engine is armed when every resident recording the session needs has
 * arrived: the reference (fix_ready, with the event count agreeing) and, in
 * audio mode, the target (fix_target_ready). Then the lanes are requested from
 * the audio on the strip — a few seconds of numpy the session never waits for.
 */
function _maybeArm(f, T0) {
  if (f.engineReady || !f.fixReady || !f.targetReady) return;
  f.engineReady = true;
  f.timing.readyMs = Math.round(performance.now() - T0);
  f.timing.readyAt = performance.now();
  _setChip("ready", "Ready to correct");
  _syncReadyAffordance();
  _requestLanes(f, "all");
}

// ---------------------------------------------------------------------------
// Test surface (read by listen.js's window._listenTest)
// ---------------------------------------------------------------------------

export function fixTestState() {
  const corrections = {
    anchors: _corrections.anchors.map((a) => ({ ...a })),
    gaps: _corrections.gaps.map((g) => ({ ...g })),
    gapCount: _corrections.gaps.length,
    audio: JSON.parse(JSON.stringify(_corrections.audio || {})),
    headerPresent: !!loadedAlignmentJSON?.header?.corrections,
  };
  const chooser = { open: !!_chooserEl, reviewed: _scoreRefReviewed };
  if (!_fix) {
    return {
      active: false,
      lastRefusal: _lastRefusal,
      lastRebase: _lastRebase ? { ..._lastRebase } : null,
      prewarmReady: !!(_derived && _derived.pageCount),
      lastEntry: { ..._lastEntry },
      corrections,
      chooser,
      lastAnnounce: _lastAnnounce,
    };
  }
  const f = _fix;
  const sel = f.groups[f.selGroupIx] || null;
  const selT = sel ? _groupStripTime(sel) : null;
  return {
    active: true,
    replaySuppressed: _replaySuppressed,
    lastReplay: _lastReplay
      ? { ..._lastReplay, startT: _replayStartT(_lastReplay.t0, _lastReplay.fixedT) }
      : null,
    lastRefusal: _lastRefusal,
    lastRebase: _lastRebase ? { ..._lastRebase } : null,
    prewarmReady: !!(_derived && _derived.pageCount),
    lastEntry: { ..._lastEntry },
    chooser,
    mode: f.mode,
    entryFile: f.entryFile,
    refFile: f.refFile,
    targetFile: f.targetFile,
    stripFile: f.stripFile,
    targetReady: f.targetReady,
    targetInfo: f.targetInfo ? { ...f.targetInfo } : null,
    freeAnchorsDrawn: f.freeAnchorsDrawn ?? 0,
    ghostTicksDrawn: f.ghostTicksDrawn ?? 0,
    gridAnchors: f.targetFile
      ? targetAnchors(_corrections, f.targetFile).map((a) => ({ ...a }))
      : [],
    selRefT: sel ? _groupRefT(sel) : null,
    nEvents: f.nEvents,
    groupCount: f.groups.length,
    page: f.page,
    pageCount: f.pageCount,
    pageGroupCount: _groupsOnPage(f.page).length,
    viewMode: _viewMode,
    noteFollow: _noteFollow,
    noteFollowHeld: !!f.noteFollowHeld,
    scoreGliding: !!f.scoreGlide,
    cont: f.cont
      ? {
          t: f.cont.t,
          pps: f.stripPps,
          window: f.stripWindow ? { ...f.stripWindow } : null,
          scale: f.cont.scale,
          width: f.cont.vbW * f.cont.scale,
          scoreScrollLeft: f.els.scoreScroll.scrollLeft,
          padX: f.cont.padX,
          anchorScoreX: f.cont.scale > 0 ? _contXAtTime(f.cont.t) * f.cont.scale : null,
          measures: f.cont.measures.length,
          culled: f.cont.culled,
          bars: f.cont.bars.length,
          gliding: !!(f.cont.anim || f.cont.glide),
          spacing: _contSpacing,
          secPerView: _contSecPerView,
          lastStep: f.cont.lastStep ? { ...f.cont.lastStep } : null,
          follow: _contFollow,
          view: _contViewSpan() ? { ..._contViewSpan() } : null,
          pages: f.cont.pages || 0,
          lastPage: f.cont.lastPage ? { ...f.cont.lastPage } : null,
          scrollTop: f.els.scoreScroll.scrollTop,
          vGliding: !!f.cont.vAnim,
          selY:
            sel && sel.yTopU != null
              ? { top: sel.yTopU * f.cont.scale, bottom: sel.yBotU * f.cont.scale }
              : null,
          column: f.cont.col
            ? {
                shown: f.cont.col.shown,
                px: f.cont.col.px,
                rows: f.cont.col.rows,
                drawn: f.cont.col.drawn,
                changes: f.cont.col.changes ?? 0,
                key: f.cont.col.key,
                signs: {
                  clef: f.cont.col.sig.clef.reduce((n, l) => n + l.length, 0),
                  key: f.cont.col.sig.key.reduce((n, l) => n + l.length, 0),
                  meter: f.cont.col.sig.meter.reduce((n, l) => n + l.length, 0),
                },
              }
            : null,
        }
      : null,
    viewSwitches: f.viewSwitches ?? 0,
    selGroup: f.selGroupIx,
    selQ: sel?.q ?? null,
    selPage: sel?.page ?? null,
    selEventIx: sel?.eventIxs[0] ?? null,
    selT,
    selTickX: Number.isFinite(selT) ? _timeToStripX(selT) : null,
    lanesBottomY: f.els?.strip ? _lanesBottomY() : null,
    ticksOnPage: f.ticksOnPage ?? 0,
    connectorCount: f.els.conn?.childElementCount ?? 0,
    stripWindow: f.stripWindow || null,
    stripHasWave: !!f.stripWS,
    stripPps: f.stripPps || 0,
    // The RENDERER's own geometry: scrollWidth is duration × pps once the zoom
    // has actually landed, and equals clientWidth while it has not — the one
    // observable that separates "the waveform shows this page" from "the
    // waveform shows the whole piece with this page's ticks over it".
    stripScroll: (() => {
      const el = f.stripWS?.getWrapper?.()?.parentElement;
      return el
        ? { left: el.scrollLeft, width: el.scrollWidth, client: el.clientWidth }
        : null;
    })(),
    chipState: f.chipState,
    chipText: f.els.chip?.title || f.els.chip?.textContent || null,
    groupStats: _lastGroupStats ? { ..._lastGroupStats } : null,
    corrections,
    lastAnnounce: _lastAnnounce,
    engineReady: f.engineReady,
    realignBusy: f.realignBusy,
    stripBusy: !!f.els.strip?.classList.contains("fix-realigning"),
    lanesPending: !!f.lanesPending,
    landing: f.landing ? { ix: f.groups.indexOf(f.landing.group), t: f.landing.t } : null,
    pendingNudge: f.drag?.keyboard
      ? { startT: f.drag.startT, curT: f.drag.curT }
      : null,
    lastCommit: f.lastCommit ? { ...f.lastCommit } : null,
    autoRealign: _autoRealign,
    horizonSec: _horizonSec,
    bendSec: _bendSec,
    autoAnchor: _autoAnchor,
    pending: f.pending.map((p) => ({ ...p })),
    pendingSpans: (f.pendingSpans || []).map((s) => ({ ...s })),
    dragPushed: f.dragPushed ? f.dragPushed.slice() : null,
    lastRealign: f.lastRealign ? { ...f.lastRealign } : null,
    lastGap: f.lastGap ? { ...f.lastGap } : null,
    gapBands: f.gapBands ?? 0,
    relayouts: f.relayouts ?? 0,
    refits: f.refits ?? 0,
    stripGrows: f.stripGrows ?? 0,
    lastLoading: f.lastLoading ? { ...f.lastLoading } : null,
    soundingGroup: f.soundingGroupIx,
    pageOnly: _pageOnly,
    playHeld: !!f.playHeld,
    runOnSec: _runOnSec,
    runOnBand: f.runOnBand ? { ...f.runOnBand } : null,
    loop: getLoop() ? { ...getLoop() } : null, // reference seconds
    loopStrip: _loopStrip(),
    loopSpan: f.aud?.loopSpan ? { ...f.aud.loopSpan } : null,
    loopBand: f.loopBand ? { ...f.loopBand } : null,
    loopBracket: f.loopBracketAt ? { ...f.loopBracketAt } : null,
    loopState: loopState(),
    loopSign: f.loopSignAt ? { ...f.loopSignAt } : null,
    loopPin: f.cont?.lastLoopPin ? { ...f.cont.lastLoopPin } : null,
    laneWave: _laneWave,
    prefsTaken: _prefsTaken,
    prefsStored: (() => {
      try {
        return JSON.parse(localStorage.getItem(PREFS_KEY));
      } catch (_) {
        return null;
      }
    })(),
    lastReset: f.lastReset ?? null,
    laneSpec: _laneSpec,
    laneOnset: _laneOnset,
    snapOnsets: _snapOnsets,
    lanes: f.lanes
      ? {
          hop: f.lanes.onsetHop,
          smooth: f.lanes.onsetSmooth,
          sr: f.lanes.sr,
          nMels: f.lanes.nMels,
          nFft: f.lanes.nFft,
          window: f.lanes.window,
          melHop: f.lanes.melHop,
          melFrames: f.lanes.melFrames,
          nFrames: f.lanes.melFrames,
          onsetFrames: f.lanes.onsetFrames,
          peakCount: f.lanes.peaks?.length ?? 0,
          patCount: f.lanes.pat?.length ?? 0,
          peaks: Array.from((f.lanes.peaks || new Float64Array(0)).subarray(0, 64)),
          scale: f.lanes.scale,
          bandHz: f.lanes.bandHz ? Array.from(f.lanes.bandHz) : null,
          labelsDrawn: f.lanes.labelsDrawn ?? 0,
        }
      : null,
    scoreZoom: { ..._scoreZoom },
    selXScore: sel ? sel.xScore : null,
    scoreContent: (() => {
      const box = _scoreContentBox();
      return box ? { w: box.vbWidth * box.scale, h: box.vbHeight * box.scale } : null;
    })(),
    scoreScroll: f.els.scoreScroll
      ? {
          left: f.els.scoreScroll.scrollLeft,
          top: f.els.scoreScroll.scrollTop,
          width: f.els.scoreScroll.scrollWidth,
          height: f.els.scoreScroll.scrollHeight,
          clientW: f.els.scoreScroll.clientWidth,
          clientH: f.els.scoreScroll.clientHeight,
        }
      : null,
    lanesError: f.lanesError,
    multiSel: [...f.multiSel].sort((a, b) => a - b),
    pageTicks: _viewGroups().map((g) => {
      const t = _groupStripTime(g);
      return {
        ix: f.groups.indexOf(g),
        eventIx: g.eventIxs[0],
        q: g.q,
        t,
        x: Number.isFinite(t) ? _timeToStripX(t) : null,
        refT: f.mode === "audio" ? _groupRefT(g) : null,
        anchored: f.mode === "audio" ? !!_groupTargetAnchor(g) : null,
        added: f.refOnsets ? !!f.refOnsets.added?.[g.eventIxs[0]] : null,
      };
    }),
    scoreless: !!f.scoreless,
    refOnsetCount: f.refOnsets ? f.refOnsets.peaks.length : null,
    onsetCfg: { ..._onsetSettings },
    refTickParts: f.refTickParts ? { ...f.refTickParts } : null,
    rederived: f.rederived ?? 0,
    addedRefTickCount: f.refOnsets ? f.refOnsets.added.reduce((n, v) => n + v, 0) : null,
    refWindow: f.refWindow ? { ...f.refWindow } : null,
    rulers: f.rulers ? { ...f.rulers, labels: f.rulers.labels.map((l) => ({ ...l })) } : null,
    refRuler: f.refRuler ? { ...f.refRuler, labels: f.refRuler.labels.map((l) => ({ ...l })) } : null,
    refPeakCount: f.refPeaks ? f.refPeaks.peaks.length : 0,
    refLanes: f.refLanes
      ? { melFrames: f.refLanes.melFrames, onsetFrames: f.refLanes.onsetFrames, labelsDrawn: f.refLanes.labelsDrawn }
      : null,
    refLanesPending: !!f.refLanesPending,
    refTicksDrawn: f.refTicksDrawn ?? 0,
    lastSectionJump: f.lastSectionJump ?? null,
    sectionShown: f.sectionSel ? f.sectionSel.value : null,
    sectionCues: f.sectionCues ?? 0,
    refClickMode: _refClickMode,
    refGuide: f.refGuide ? { ...f.refGuide } : null,
    lastRefTick: f.lastRefTick ? { ...f.lastRefTick } : null,
    addedRefTicks: [...(_corrections.refTicks || [])],
    lastRefSeek: f.lastRefSeek ? { ...f.lastRefSeek } : null,
    lastStripSeek: f.lastStripSeek ? { ...f.lastStripSeek } : null,
    refPlayhead: f.refPlayhead ? { ...f.refPlayhead } : null,
    refLanesError: f.refLanesError ?? null,
    refLaneOn: { ..._refLaneOn },
    refLaneWeights: _refLaneWeights ? { ..._refLaneWeights } : null,
    refLaneHeights: f.els.ref
      ? Object.fromEntries(_stackLanes(f.els, "ref").map(([el, k]) => [k, el.hidden ? 0 : el.clientHeight]))
      : null,
    scorelessStripHeightPx: _scorelessStripHeightPx,
    specCfg: { ..._specCfg },
    snapTarget: _snapTarget,
    stripHeightPx: _stripHeightPx,
    laneWeights: _laneWeights ? { ..._laneWeights } : null,
    lastBatch: f.lastBatch ? { ...f.lastBatch } : null,
    lastEnterBatch: f.lastEnterBatch ? { ...f.lastEnterBatch } : null,
    lastDistribute: f.lastDistribute ? { ...f.lastDistribute } : null,
    timing: f.timing ? { ...f.timing } : null,
    lastDrag: f.lastDrag ? { ...f.lastDrag } : null,
    laneHeights: {
      strip: f.els.strip?.clientHeight ?? 0,
      lanes: f.els.lanes?.clientHeight ?? 0,
      wave: f.els.stripWs?.clientHeight ?? 0,
      spec: f.els.laneSpec?.hidden ? 0 : (f.els.laneSpec?.clientHeight ?? 0),
      onset: f.els.laneOnset?.hidden ? 0 : (f.els.laneOnset?.clientHeight ?? 0),
    },
    pageWindow: (() => {
      const w = _pageTimeSlice();
      return w
        ? { startT: w.startT, endT: Number.isFinite(w.endT) ? w.endT : null }
        : null;
    })(),
    aud: f.aud
      ? {
          ready: f.aud.ready,
          rendering: f.aud.rendering,
          playing: f.aud.playing,
          time: _audPos(),
          duration: f.aud.duration,
          balance: _audBalance,
          earMode: _earMode,
          clickMix: _clickMix,
          clickCount: f.aud.clickTimes ? f.aud.clickTimes.length : null,
          clickGain: f.aud.clickGain,
          clickWrites: f.aud.clickWrites ?? 0,
          gains: {
            L: f.aud.gainL.gain.value,
            R: f.aud.gainR.gain.value,
            xL: f.aud.xL.gain.value,
            xR: f.aud.xR.gain.value,
          },
          rate: f.aud.rate,
          stretch: !!f.aud.stretch,
          workletPos: f.aud.workletPos,
          warp: f.aud.warp
            ? {
                gain: f.aud.warp.gain,
                gridPosts: f.aud.warp.gridPosts,
                lastPostAt: f.aud.warp.lastPostAt ?? null,
                levels: { ...f.aud.warp.levels },
              }
            : null,
          warpAck: f.aud.warpAck ? { ...f.aud.warpAck } : null,
          workletWarp: f.aud.workletWarp ? { ...f.aud.workletWarp } : null,
          gainL: f.aud.gainL.gain.value,
          gainR: f.aud.gainR.gain.value,
          levels: f.aud.levels ? { ...f.aud.levels } : null,
          renderWindow: f.aud.lastRenderWindow ? { ...f.aud.lastRenderWindow } : null,
        }
      : null,
  };
}

/**
 * Test-only controls (attached as _listenTest.fixCtl by listen.js): drive the
 * audition deterministically and probe the stereo buffer's actual content.
 */
export const fixTestControl = {
  /** Re-project the ticks after a test edited the target grid in place. */
  reproject() {
    if (_fix) _recomputeProjection(_fix);
    _scheduleRedraw();
  },
  seek(t) {
    if (_fix) _fix.followFloor = null;
    _audSeek(t);
  },
  play: () => _audPlay(),
  pause: () => _audPause(),
  pos: () => _audPos(),
  /** The loop region from strip seconds (null t0: forget it). */
  /** As a ruler draw: the loop set, the playhead at its start. */
  setLoop(t0, t1) {
    if (t0 == null) clearLoop();
    else {
      setLoop(_targetToRef(t0), _targetToRef(t1));
      _seekToLoopStart();
    }
  },
  /** The stretch worklet's own head (~12 Hz), or null. */
  workletPos: () => _fix?.aud?.workletPos ?? null,
  /** Peak/RMS of the STRETCH WORKLET's own copy over [t0, t1) — what playback
   *  reads, which channelRms (the AudioBuffer) cannot see. */
  workletProbe: (t0, t1) => _workletProbe(t0, t1),
  /** One channel's samples over [t0, t1) — for listening probes. */
  channelSlice(ch, t0, t1) {
    const a = _fix?.aud;
    if (!a) return null;
    const data = a.buffer.getChannelData(ch);
    return Array.from(data.subarray(Math.max(0, Math.floor(t0 * FIX_SR)), Math.ceil(t1 * FIX_SR)));
  },
  /** The click (cowbell) at unit peak, at the audition's rate. */
  clickShape: () => Array.from(_clickShape()),
  /** The click track's base gain and one click's gain at t (level follow). */
  clickGainAt: (t) => {
    const a = _fix?.aud;
    return a?.clickGain ? { base: a.clickGain, at: _clickGainAt(a, t), ref: a.clickLevelRef } : null;
  },
  /** RMS of one channel over [t0, t1] — proves an ear holds real signal. */
  channelRms(ch, t0, t1) {
    const a = _fix?.aud;
    if (!a) return null;
    const data = a.buffer.getChannelData(ch);
    const lo = Math.max(0, Math.floor(t0 * FIX_SR));
    const hi = Math.min(data.length, Math.ceil(t1 * FIX_SR));
    if (hi <= lo) return 0;
    let s = 0;
    for (let i = lo; i < hi; i++) s += data[i] * data[i];
    return Math.sqrt(s / (hi - lo));
  },
};
