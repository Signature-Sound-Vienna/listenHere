// engine/loop-view.js
//
// The loop region in the main listening view (step 2b of the listening-controls
// plan, 2026-12-06). The loop itself lives in engine/loop-region.js, on the
// REFERENCE timeline, and is shared with correction mode: a loop drawn there
// shows here and the other way round. This module maps it through each
// recording's grid, draws it, lets the user draw and edit it on the waveforms'
// time rulers, and wraps playback at its end.
//
//  - Draw: drag along the tick band at the top of any waveform. Press near an
//    end of the band to move that end. A press without a drag is an ordinary
//    click there (the waveform becomes current and seeks to it).
//  - See: a band across every waveform, each mapped through its own grid.
//    There is no "off" state here (the user, 2026-12-07): a loop is there or
//    it is not. (Correction mode keeps its own L on/off; a loop it turned off
//    is not shown here.)
//  - L (the user's design, 2026-12-07): the first L starts playback if it is
//    not running and the loop GROWS from the playhead; the second sets it and
//    jumps back to its start, looping on; a further L starts a new one from
//    the playhead. Esc removes the loop at any point.
//  - Play: when playback crosses the loop's end from inside it, it jumps back
//    to the start. Played from after the end, it runs on; played from before
//    the start, it runs into the loop and then loops.
//
// The wrap is a seek. Correction mode measured that a seek-back clicks (+8.6 dB
// median over eight Fledermaus seams, against -1.8 dB for its worklet's
// crossfaded wrap) and wraps there inside its time-stretch worklet instead. The
// listening view plays through WindowedAudioPlayer (MP3/AAC) or the browser's
// own audio element (WAV and the rest), neither of which can crossfade yet, so
// this first version seeks; a seamless wrap in WindowedAudioPlayer is the
// follow-up if the seam bothers. The check runs on the playing waveform's
// audioprocess frames, so in a hidden tab (no frames) it does not wrap.

import {
  wavesurfers,
  alignmentGrids,
  currentAudioIx,
  getReferenceAudioIx,
  swapCurrentAudio,
} from "../listen.js";
import { waveformViews } from "./waveform-view.js";
import { getZoomedWidth } from "./zoom-scroll.js";
import { refTimeToFile, fileTimeToRef } from "./align-core.js";
import { getLoop, activeLoop, setLoop, clearLoop, onLoopChange } from "./loop-region.js";

/** Each end plays this much before its boundary, as in correction mode. */
const LOOP_LEAD_SEC = 0.03;
/** A loop shorter than this is not played. */
const LOOP_MIN_SEC = 0.1;
/** Movement that turns a press on the ruler into a drag. */
const DRAG_THRESHOLD_PX = 4;
/** How near an end of the band a press must land to take that end. */
const END_GRAB_PX = 7;

/**
 * The loop sign, drawn here (no third-party glyph or icon set): a circle
 * open at the upper right, its stroke ending in a filled arrowhead pointing
 * clockwise into the gap. `crossed` adds a strike line, shown by CSS (on
 * hover where the sign removes the loop). Uses currentColor.
 */
export function loopIconSvg({ size = 16, crossed = false } = {}) {
  return (
    `<svg class="loop-icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">` +
    // The circle, centre (12,12), r 7: from its right point clockwise round
    // to the upper right, where the arrowhead's base sits.
    '<path d="M19 12 A7 7 0 1 1 16.4 6.6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
    // The arrowhead: tip ahead along the clockwise tangent, base across it.
    '<path d="M21.16 9.42 L14.15 8.22 L18.34 3.21 Z" fill="currentColor"/>' +
    (crossed
      ? '<line class="loop-icon-strike" x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'
      : "") +
    "</svg>"
  );
}

/** Reference seconds → `file` seconds. */
function _refToFile(file, refT) {
  return refTimeToFile(alignmentGrids, getReferenceAudioIx(), file, refT);
}

/** `file` seconds → reference seconds. */
function _fileToRef(file, t) {
  return fileTimeToRef(alignmentGrids, getReferenceAudioIx(), file, t);
}

/** The loop's ends in `file` seconds ({t0, t1}), whether on or off; or null. */
function _loopOnFile(file, L = getLoop()) {
  if (!L) return null;
  const t0 = _refToFile(file, L.t0);
  const t1 = _refToFile(file, L.t1);
  // A loop outside a recording's aligned span maps onto (nearly) one point of
  // it: neither drawn nor played there, rather than a misleading sliver.
  return Number.isFinite(t0) && Number.isFinite(t1) && t1 - t0 >= LOOP_MIN_SEC
    ? { t0, t1 }
    : null;
}

/** Pixel geometry of `file`'s waveform: full zoomed width and duration. */
function _geom(file) {
  const ws = wavesurfers[file];
  const dur = ws?.getDuration() || 0;
  const fullW = getZoomedWidth(file) || 0;
  return dur > 0 && fullW > 0 ? { dur, fullW } : null;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** The ruler strip over `file`'s tick band, created once per overlay. */
function _ensureRuler(file, inner) {
  let ruler = inner.querySelector(":scope > .wf-loop-ruler");
  if (ruler) return ruler;
  ruler = document.createElement("div");
  ruler.className = "wf-loop-ruler";
  ruler.title = "Drag along the time ruler to loop a passage (or press L to start and set a loop while playing; Esc removes it)";
  ruler.addEventListener("mousedown", (e) => _onRulerDown(e, file, ruler));
  inner.appendChild(ruler);
  return ruler;
}

/** Draw (or update) the loop on one waveform. Cheap; safe to call often. */
export function drawLoopOn(file) {
  const inner = waveformViews[file]?.ow?.inner;
  if (!inner) return;
  _ensureRuler(file, inner);
  let band = inner.querySelector(":scope > .wf-loop-band");
  const L = activeLoop(); // no "off" state here: an off loop is not shown
  const span = _loopOnFile(file, L);
  const g = _geom(file);
  if (!span || !g) {
    band?.remove();
    return;
  }
  if (!band) {
    band = document.createElement("div");
    band.className = "wf-loop-band";
    band.innerHTML =
      '<span class="wf-loop-tab wf-loop-tab-start"></span>' +
      '<span class="wf-loop-tab wf-loop-tab-end"></span>' +
      `<button type="button" class="wf-loop-icon" title="Remove the loop (Esc)" aria-label="Remove the loop">${loopIconSvg({ size: 14, crossed: true })}</button>`;
    // The sign removes the loop, as Esc does (the user, 2026-12-07); on hover
    // it shows struck through.
    const icon = band.querySelector(".wf-loop-icon");
    icon.addEventListener("mousedown", (e) => e.stopPropagation());
    icon.addEventListener("click", (e) => {
      e.stopPropagation();
      removeLoop();
    });
    inner.appendChild(band);
  }
  const x0 = (span.t0 / g.dur) * g.fullW;
  const x1 = (span.t1 / g.dur) * g.fullW;
  band.style.left = `${x0}px`;
  band.style.width = `${Math.max(1, x1 - x0)}px`;
  band.classList.toggle("wf-loop-growing", !!_accum);
}

/** Draw the loop on every built waveform. */
export function drawLoopEverywhere() {
  for (const file of Object.keys(waveformViews)) drawLoopOn(file);
}

onLoopChange(() => drawLoopEverywhere());

// ---------------------------------------------------------------------------
// Drawing and editing the loop on a ruler
// ---------------------------------------------------------------------------

/** `file` seconds at clientX on its ruler, clamped to the recording. */
function _timeAtClientX(file, ruler, clientX) {
  const g = _geom(file);
  if (!g) return null;
  const r = ruler.getBoundingClientRect(); // spans the full zoomed width, scrolled
  const x = clientX - r.left;
  return Math.min(Math.max(0, (x / g.fullW) * g.dur), g.dur);
}

function _onRulerDown(e, file, ruler) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const g = _geom(file);
  if (!g) return;
  if (_accum) {
    _accum = null; // a ruler press takes over from a loop growing under L
    _notifyLoopState();
  }
  // Near an end of the band: take that end; the other one stays.
  let other = null;
  const L = getLoop();
  const span = _loopOnFile(file, L);
  if (span) {
    const r = ruler.getBoundingClientRect();
    const x = e.clientX - r.left;
    const x0 = (span.t0 / g.dur) * g.fullW;
    const x1 = (span.t1 / g.dur) * g.fullW;
    if (Math.abs(x - x0) <= END_GRAB_PX) other = L.t1;
    else if (Math.abs(x - x1) <= END_GRAB_PX) other = L.t0;
  }
  const d = { startX: e.clientX, moved: false, other, pressT: _timeAtClientX(file, ruler, e.clientX) };
  document.body.classList.add("loop-drawing");
  const onMove = (ev) => {
    if (!d.moved && Math.abs(ev.clientX - d.startX) < DRAG_THRESHOLD_PX) return;
    d.moved = true;
    const t = _timeAtClientX(file, ruler, ev.clientX);
    if (t === null) return;
    if (d.other === null) d.other = _fileToRef(file, d.pressT);
    setLoop(d.other, _fileToRef(file, t));
  };
  const onUp = (ev) => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    document.body.classList.remove("loop-drawing");
    if (d.moved) {
      // The release point is the end, even without a move event there.
      const tUp = _timeAtClientX(file, ruler, ev.clientX);
      if (tUp !== null && d.other !== null) setLoop(d.other, _fileToRef(file, tUp));
      // Drawn or adjusted: the playhead goes to the loop's start (the user,
      // 2026-12-07), on the current recording, playing or not.
      seekToLoopStart();
      return;
    }
    // A click on the ruler is a click on the waveform: make it current, seek.
    const t = _timeAtClientX(file, ruler, ev.clientX);
    const ws = wavesurfers[file];
    if (t === null || !ws) return;
    if (file !== currentAudioIx) swapCurrentAudio(file);
    ws.seekTo(t / g.dur);
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
}

/** Move the current recording's playhead to where the loop plays from. */
/**
 * Where playback enters the set loop on `file` (its start, less the lead the
 * wrap uses), in that file's seconds; null with no set loop there. A loop
 * still growing under L has none: a seek to its start would end it.
 */
export function loopStartOn(file) {
  if (_accum) return null;
  const span = _loopOnFile(file, activeLoop());
  return span ? Math.max(0, span.t0 - LOOP_LEAD_SEC) : null;
}

export function seekToLoopStart() {
  const file = currentAudioIx;
  const ws = file && wavesurfers[file];
  const span = ws && _loopOnFile(file);
  const dur = ws?.getDuration();
  if (!span || !(dur > 0)) return;
  ws.seekTo(Math.max(0, span.t0 - LOOP_LEAD_SEC) / dur);
}

// ---------------------------------------------------------------------------
// The wrap
// ---------------------------------------------------------------------------

/** Last audioprocess time per file, to tell playing across the end from a seek. */
const _lastT = {};

/**
 * A seek on `file`: the next frame is not a continuation of the last. While a
 * loop grows under L, its start stays put and its end follows the playhead:
 * forward or back (the user, 2026-12-07). A jump to before the start ends
 * the loop altogether.
 */
export function noteLoopSeek(file) {
  delete _lastT[file];
  if (!_accum || file !== currentAudioIx) return;
  const ws = wavesurfers[file];
  if (!ws) return;
  const nowRef = _fileToRef(file, ws.getCurrentTime());
  if (nowRef < _accum.startRef - 1e-3) {
    removeLoop();
    return;
  }
  if (nowRef > _accum.startRef) setLoop(_accum.startRef, nowRef);
  else clearLoop();
}

// ---------------------------------------------------------------------------
// L: grow a loop from the playhead, then set it (the user's design, 2026-12-07)
// ---------------------------------------------------------------------------

/** A loop growing under L: its start in reference seconds; null otherwise. */
let _accum = null;

/** Whether a loop is growing under L (the first L pressed, not the second). */
export function isLoopGrowing() {
  return !!_accum;
}

/** The loop's state as L and the transport button see it. */
export function loopState() {
  if (_accum) return "growing";
  return activeLoop() ? "set" : "none";
}

/**
 * The L key and the transport's loop button cycle through three states (the
 * user, 2026-12-07):
 *   none    → L: a loop grows from the playhead; playback starts if stopped.
 *   growing → L: it is set at the playhead and playback jumps to its start.
 *   set     → L: it is removed; playback carries on. (Any set loop: drawn on
 *             a ruler or from a card too.)
 * Returns whether L did anything (no current recording: nothing).
 */
export function loopKey() {
  const file = currentAudioIx;
  const ws = file && wavesurfers[file];
  if (!ws) return false;
  const state = loopState();
  if (state === "set") {
    removeLoop();
    return true;
  }
  if (state === "none") {
    _accum = { startRef: _fileToRef(file, ws.getCurrentTime()) };
    _annLoop = null;
    clearLoop();
    _notifyLoopState();
    if (!ws.isPlaying()) {
      const r = ws.play();
      if (r && typeof r.catch === "function") r.catch(() => {});
    }
    return true;
  }
  const startRef = _accum.startRef;
  _accum = null;
  const endRef = _fileToRef(file, ws.getCurrentTime());
  // Too short to play (L pressed twice in quick succession): no loop.
  if (!(endRef - startRef >= LOOP_MIN_SEC)) {
    clearLoop();
    _notifyLoopState();
    return true;
  }
  setLoop(startRef, endRef);
  _notifyLoopState();
  seekToLoopStart();
  return true;
}

/** Esc, the band's sign: remove the loop, growing or set. Returns whether
 *  there was one. */
export function removeLoop() {
  const had = !!_accum || !!getLoop();
  _accum = null;
  clearLoop();
  _notifyLoopState();
  return had;
}

/** The transport's loop button, kept to the state (none / growing / set). */
function _notifyLoopState() {
  const btn = document.getElementById("loop-btn");
  if (!btn) return;
  const state = loopState();
  if (btn.dataset.state === state) return;
  btn.dataset.state = state;
  btn.title =
    state === "none"
      ? "Loop (L): start a loop here; press again to set it"
      : state === "growing"
        ? "Loop (L): set the loop here and jump back to its start"
        : "Loop (L): remove the loop (playback carries on)";
}
onLoopChange(() => _notifyLoopState());

/**
 * Called on every audioprocess frame of `file`. While a loop grows under L,
 * extend it to the playhead. Otherwise, when the current recording, playing,
 * crosses the active loop's end from inside it, seek back to the start.
 */
export function maybeWrapLoop(file) {
  const ws = wavesurfers[file];
  if (!ws || file !== currentAudioIx || !ws.isPlaying()) {
    delete _lastT[file];
    return;
  }
  const t = ws.getCurrentTime();
  const last = _lastT[file];
  _lastT[file] = t;
  if (_accum) {
    const nowRef = _fileToRef(file, t);
    if (nowRef > _accum.startRef) setLoop(_accum.startRef, nowRef);
    return; // a growing loop never wraps
  }
  const L = activeLoop();
  const span = L && _loopOnFile(file, L);
  if (!span || last === undefined) return;
  const dur = ws.getDuration();
  const a = Math.min(Math.max(0, span.t0 - LOOP_LEAD_SEC), dur);
  const b = Math.min(Math.max(0, span.t1 - LOOP_LEAD_SEC), dur);
  if (b - a < LOOP_MIN_SEC) return;
  // Crossed b this frame, having been inside the loop: wrap.
  if (last >= a - 1e-3 && last < b && t >= b && t - last < 0.5) {
    delete _lastT[file];
    ws.seekTo(a / dur);
  }
}

// ---------------------------------------------------------------------------
// Loop an annotation
// ---------------------------------------------------------------------------

/**
 * Set the loop to an annotation's span (its first region's start to its last
 * region's end) on `file`, mapped to the reference timeline. Returns
 * {t0, t1} in `file` seconds, or null when it has no extent there.
 */
export function loopAnnotationOn(ann, file) {
  const target = ann?.targets?.find((t) => t.file === file);
  if (!target?.regionTimes) return null;
  let t0 = Infinity;
  let t1 = -Infinity;
  for (const r of ann.regions || []) {
    const rt = target.regionTimes[r.id];
    if (rt && rt.end > rt.start) {
      t0 = Math.min(t0, rt.start);
      t1 = Math.max(t1, rt.end);
    }
  }
  if (!(t1 > t0)) return null;
  const r0 = _fileToRef(file, t0);
  const r1 = _fileToRef(file, t1);
  // Recorded before setLoop, whose change listeners (the ribbon) ask at once.
  _annLoop = { annId: ann.id, t0: Math.min(r0, r1), t1: Math.max(r0, r1) };
  _accum = null; // the card takes over from a loop growing under L
  setLoop(r0, r1);
  return { t0, t1 };
}

/** The annotation whose span the loop was last set to, and that span. */
let _annLoop = null; // { annId, t0, t1 } reference seconds

/**
 * Whether the loop is `annId`'s: set from it, still on, and not moved since
 * (an end dragged, a new loop drawn, or L turning it off all end that).
 */
export function isAnnotationLooped(annId) {
  const L = getLoop();
  return (
    !!_annLoop &&
    _annLoop.annId === annId &&
    !!L &&
    L.on &&
    Math.abs(L.t0 - _annLoop.t0) < 1e-6 &&
    Math.abs(L.t1 - _annLoop.t1) < 1e-6
  );
}
