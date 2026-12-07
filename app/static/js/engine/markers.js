// engine/markers.js
//
// Marker rendering and interaction: draw the marker overlays on every waveform,
// keep the active one highlighted, keep marker clicks off the waveform
// underneath (listen.js tells a click from a drag), and persist the marker
// list into the alignment JSON.
//
// Holds NO state of its own — the marker list and the active index live in the
// DataSession (session.markers / session.activeMarkerIx), reached here through
// listen.js's live bindings and its setter. When those mirrors are retired
// (Wave C's scaffolding), these imports become direct session reads.
//
// Extracted from listen.js (Phase 1 refactor, increment 13). Behaviour-preserving.
//
// Deliberately left in listen.js: seekAndReveal (shared with region-start
// navigation), selectMarker/clearSelection (the selection cluster),
// updateMarkBtnTooltip (transport button, already part of the public API), the
// nudge constants (used by the keyboard handler), and _showMarkerDurations (it
// feeds _measureElements, so it belongs to the Shift-measure cluster).

import {
  wavesurfers,
  currentAudioIx,
  markers,
  activeMarkerIx,
  dragMarkersEnabled,
  loadedAlignmentJSON,
  getCorrespondingTime,
  seekAndReveal,
  updateMarkBtnTooltip,
} from "../listen.js";
import {
  ensureWfLabel,
  getZoomedWidth,
} from "./zoom-scroll.js";
import { waveformViews } from "./waveform-view.js";

// Redraws all markers on all wavesurfers, highlighting the selected marker
export function redrawAllMarkers() {
  const _style = getComputedStyle(document.documentElement);
  const markerColor       = _style.getPropertyValue("--color-marker").trim()        || "red";
  const markerActiveColor = _style.getPropertyValue("--color-marker-active").trim() || "#8b0000";
  Object.keys(wavesurfers).forEach((ws) => {
    clearMarkers(ws);
    ensureWfLabel(ws);
    markers.forEach((m, i) => {
      const t = getCorrespondingTime(ws, m);
      const color = activeMarkerIx === i ? markerActiveColor : markerColor;
      const el = addMarker(ws, { time: t, color, alignIx: m });
      // Delete acts on the selected marker, so it must stand out by more
      // than a darker red: .selected draws it wider (default.css).
      if (el && activeMarkerIx === i) el.classList.add("selected");
    });
  });
  // Re-apply draggable visual class after DOM recreation
  updateMarkerDraggableClass();
}

export function clearMarkers(filename) {
  const wfEl = document.querySelector(`.waveform[data-ix='${filename}']`);
  if (!wfEl) return;
  wfEl.querySelectorAll(".ws-marker").forEach((el) => el.remove());
}

export function addMarker(
  filename,
  { time, label, color = "red", position = "bottom", alignIx } = {},
) {
  const ws = wavesurfers[filename];
  if (!ws) return null;
  const duration = ws.getDuration();
  const wfEl = document.querySelector(`.waveform[data-ix='${filename}']`);
  if (!wfEl) return null;
  // Use pixel positioning on the full-width overlay inner div
  const fullW = getZoomedWidth(filename);
  const leftPx =
    duration > 0 ? Math.max(0, Math.min(fullW, (time / duration) * fullW)) : 0;
  const marker = document.createElement("div");
  marker.className = "ws-marker";
  marker.dataset.time = time;
  marker.dataset.position = position;
  if (alignIx != null) {
    marker.dataset.alignIx = alignIx;
    // A user marker is draggable from birth (always, since ruling D4), so its
    // widened hit area exists before any redraw toggles the class.
    if (dragMarkersEnabled) marker.classList.add("draggable");
  }
  marker.style.left = `${leftPx}px`;
  marker.style.color = color;
  if (label) {
    const lbl = document.createElement("span");
    lbl.className = "ws-marker-label";
    lbl.textContent = label;
    marker.appendChild(lbl);
  }
  // A click on a marker is listen.js's: the mousedown/mouseup pair on
  // #waveforms tells a click (select) from a drag (move). Stop it here so the
  // waveform underneath doesn't also take it as a click.
  marker.addEventListener("click", (ev) => ev.stopPropagation());
  // Append to the overlay inner div (scrolls with the waveform)
  const overlayInner = waveformViews[filename]?.ow?.inner;
  (overlayInner || wfEl).appendChild(marker);
  return marker;
}

export function seekToActiveMarker() {
  if (activeMarkerIx == null || !currentAudioIx) return;
  seekAndReveal(getCorrespondingTime(currentAudioIx, markers[activeMarkerIx]));
  updateMarkBtnTooltip();
}

/** Toggle .draggable class on all marker elements. */
export function updateMarkerDraggableClass() {
  const draggable = dragMarkersEnabled;
  document.querySelectorAll(".ws-marker[data-align-ix]").forEach((el) => {
    el.classList.toggle("draggable", draggable);
  });
}

/**
 * Mirror the marker array into loadedAlignmentJSON.header.markers.
 *
 * Persistence only — this does NOT mark the document dirty, despite an older
 * comment in listen.js that said it did. It used to call _markJsonDirty(); that
 * went when the dirty model became counter-based, and the change counter is now
 * moved by listen.js's undo/redo machinery (_pushUndo with commit = true, and
 * the redo path). Every call site pairs this with one of those, so calling it
 * alone records the markers without making the document look edited.
 */
export function persistMarkers() {
  if (!loadedAlignmentJSON) return;
  if (!loadedAlignmentJSON.header) loadedAlignmentJSON.header = {};
  loadedAlignmentJSON.header.markers = [...markers];
}
