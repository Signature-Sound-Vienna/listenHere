// Re-basing an alignment onto an edited score.
//
// An alignment's score tables (score_onset/score_offset in quarters, and the
// synth_onset/synth_offset seconds derived from them) belong to the MEI they
// were rendered from. When that MEI is edited afterwards — a tempo mark over
// grace notes, whose ~31 ms Verovio lead moves them in quarters, or a tie that
// lengthens an event — the stored quarters no longer match a fresh render.
// If every event is still recognisably the same event, the tables can be
// re-based onto the current score: the recording side (ref_onset, anchors'
// recording times) is untouched, only the score positions are refreshed.

/** Largest per-event onset shift, in quarters, that still counts as the same
 *  event. Verovio gives an unaccented grace note a fixed ~31 ms lead, so its
 *  quarter position moves with the tempo: 116 → 176 bpm moved Fledermaus's
 *  graces by 0.033 q; the whole lead is 0.125 q even at 240 bpm. */
export const MAX_EVENT_SHIFT_Q = 0.125;

const EPS_Q = 1e-6;

/** -1, 0, or 1: how event i+1 stands to event i (before, together, after). */
function _order(a, b) {
  return b - a > EPS_Q ? 1 : a - b > EPS_Q ? -1 : 0;
}

/**
 * Can the stored score tables be re-based onto a fresh render? Requires the
 * same event count, every onset within MAX_EVENT_SHIFT_Q of its stored value,
 * and no change of order between neighbouring events (an event that became
 * simultaneous with its neighbour, or stopped being, may have swapped places
 * with it in the sorted table). Offsets are not bounded: an added tie moves
 * an event's end by whole beats without changing which event it is.
 *
 * Returns { ok: true, onsetsMoved, offsetsMoved, maxOnsetShiftQ } or
 * { ok: false, reason }.
 */
export function planRebase(stored, fresh) {
  const on = stored.score_onset;
  const off = Array.isArray(stored.score_offset) ? stored.score_offset : null;
  if (!Array.isArray(on) || on.length !== fresh.qOn.length) {
    return { ok: false, reason: "the number of events differs" };
  }
  let onsetsMoved = 0;
  let offsetsMoved = 0;
  let maxOnsetShiftQ = 0;
  for (let i = 0; i < on.length; i++) {
    const dq = Math.abs(fresh.qOn[i] - on[i]);
    if (dq > MAX_EVENT_SHIFT_Q) {
      return {
        ok: false,
        reason:
          `event ${i} moved ${+dq.toFixed(4)} quarter, more than ` +
          `${MAX_EVENT_SHIFT_Q}`,
      };
    }
    if (dq > EPS_Q) onsetsMoved++;
    if (dq > maxOnsetShiftQ) maxOnsetShiftQ = dq;
    if (off && Math.abs(fresh.qOff[i] - off[i]) > EPS_Q) offsetsMoved++;
    if (
      i + 1 < on.length &&
      _order(on[i], on[i + 1]) !== _order(fresh.qOn[i], fresh.qOn[i + 1])
    ) {
      return {
        ok: false,
        reason: `events ${i} and ${i + 1} changed order`,
      };
    }
  }
  return { ok: true, onsetsMoved, offsetsMoved, maxOnsetShiftQ };
}

/** Overwrite table[key] in place, so anything holding the array sees it —
 *  also when the length changes (a re-base that added or removed events). */
function _overwrite(table, key, values) {
  const cur = table[key];
  if (Array.isArray(cur)) {
    if (cur.length === values.length) {
      for (let k = 0; k < values.length; k++) cur[k] = values[k];
    } else {
      cur.length = values.length;
      for (let k = 0; k < values.length; k++) cur[k] = values[k];
    }
  } else {
    table[key] = values.slice();
  }
}

/**
 * Re-base a score table in place: fresh quarters, and synth seconds from the
 * fresh tempo map (`fresh.sOn`/`fresh.sOff`). ref_onset/ref_offset are not
 * touched.
 */
export function rebaseScoreTable(table, fresh) {
  _overwrite(table, "score_onset", fresh.qOn);
  _overwrite(table, "score_offset", fresh.qOff);
  _overwrite(table, "synth_onset", fresh.sOn);
  _overwrite(table, "synth_offset", fresh.sOff);
}

/**
 * Point score↔ref anchors at their event's current quarter, in place. Anchors
 * without a quarter (gap endpoints carry q: null) are left alone. Returns how
 * many anchors moved.
 */
export function rebaseAnchorQuarters(anchors, qOn) {
  let moved = 0;
  for (const a of anchors || []) {
    if (a.q == null || !Number.isInteger(a.i) || qOn[a.i] === undefined) continue;
    if (Math.abs(a.q - qOn[a.i]) > EPS_Q) moved++;
    a.q = qOn[a.i];
  }
  return moved;
}

/**
 * The same for audio-to-audio anchors (`corrections.audio`, per recording):
 * their i/q are display hints for the onset group they were laid on, so q
 * follows the event; refT and t are recording times and are not touched.
 * Score-less anchors (no i) are left alone. Returns how many anchors moved.
 */
export function rebaseAudioAnchorQuarters(audio, qOn) {
  let moved = 0;
  for (const slot of Object.values(audio || {})) {
    for (const a of slot?.anchors || []) {
      if (!Number.isInteger(a.i) || qOn[a.i] === undefined) continue;
      if (a.q == null || Math.abs(a.q - qOn[a.i]) > EPS_Q) moved++;
      a.q = qOn[a.i];
    }
  }
  return moved;
}

// ---------------------------------------------------------------------------
// Re-basing across added and removed events
// ---------------------------------------------------------------------------
//
// An edit can change how many events the score has: three grace slides
// re-encoded from accented to unaccented in Fledermaus (#41) leave every
// stored event in place and add nine, since each principal note leaves the
// event it shared with another part. planRebase above compares by position and
// cannot follow that; planEventRebase matches the tables instead. Tried only
// when the counts differ, so a same-count table keeps planRebase's refusals.
//
// Matching is by score position, which identifies an event only while the
// edit moves nothing after it. A bar inserted or deleted, or a meter changed,
// shifts the rest of the piece, and in regular rhythm most stored positions
// still find a fresh event there — the wrong music. Simulated on Werner's
// Fledermaus alignment, one bar inserted past the 90 % rule's reach left
// 1,013 of 1,345 later events matched to the wrong bar. Such an edit always
// changes the piece's length, so a changed length is refused.

/** Least share of the stored events that must reappear in the fresh table:
 *  below it the score is not "the same score, edited" and re-basing would
 *  invent most of the alignment. */
export const MIN_MATCHED_FRACTION = 0.9;

const _key = (on, off) => `${on.toFixed(6)}:${off.toFixed(6)}`;

/**
 * Match the stored event table against a fresh render whose event count
 * differs. Events identical in (onset, offset) match first; both tables are
 * sorted by that pair, so these matches are in order. Between two such
 * matches, an equal number of stored and fresh events pair up by position
 * when each stays within MAX_EVENT_SHIFT_Q and keeps its neighbours' order
 * (planRebase's rules, for events an edit moved); otherwise the stored ones
 * count as removed and the fresh ones as added. Refused when fewer than
 * MIN_MATCHED_FRACTION of the stored events are matched, when an added or
 * removed event would fall inside an unscored gap (`gaps`: events i and i+1
 * stay adjacent, and both stay), or when the piece's length (its last offset)
 * moved by more than MAX_EVENT_SHIFT_Q.
 *
 * Returns { ok: true, map, added, removed, onsetsMoved, offsetsMoved,
 * maxOnsetShiftQ } — map[k] is stored event k's fresh index, or -1 when it
 * was removed; added lists the fresh indices nothing maps to — or
 * { ok: false, reason }.
 */
export function planEventRebase(stored, fresh, { gaps = [] } = {}) {
  const on = stored.score_onset;
  const off = stored.score_offset;
  if (!Array.isArray(on) || !Array.isArray(off) || off.length !== on.length) {
    return { ok: false, reason: "the stored table has no score offsets to match by" };
  }
  const n = on.length;
  const m = fresh.qOn.length;
  if (n && m) {
    const endS = Math.max(...off);
    const endF = Math.max(...fresh.qOff);
    if (Math.abs(endF - endS) > MAX_EVENT_SHIFT_Q) {
      const fmt = (q) => +q.toFixed(3);
      return {
        ok: false,
        reason:
          `the score's length changed from ${fmt(endS)} to ${fmt(endF)} quarters ` +
          `(a bar inserted or deleted, or a meter changed?), so its events can no ` +
          `longer be matched by position: align the recordings to it afresh`,
      };
    }
  }
  const freshAt = new Map();
  for (let j = 0; j < m; j++) freshAt.set(_key(fresh.qOn[j], fresh.qOff[j]), j);

  const map = new Int32Array(n).fill(-1);
  // Exact matches, kept only while they advance in both tables.
  let lastJ = -1;
  for (let k = 0; k < n; k++) {
    const j = freshAt.get(_key(on[k], off[k]));
    if (j !== undefined && j > lastJ) {
      map[k] = j;
      lastJ = j;
    }
  }

  let onsetsMoved = 0;
  let offsetsMoved = 0;
  let maxOnsetShiftQ = 0;
  // The runs between exact matches (and before the first, after the last).
  let k0 = 0;
  let j0 = 0;
  for (let k = 0; k <= n; k++) {
    if (k < n && map[k] < 0) continue;
    const j1 = k < n ? map[k] : m;
    const runS = k - k0;
    const runF = j1 - j0;
    if (runS > 0 && runS === runF) {
      let fits = true;
      for (let d = 0; d < runS && fits; d++) {
        const dq = Math.abs(fresh.qOn[j0 + d] - on[k0 + d]);
        if (dq > MAX_EVENT_SHIFT_Q) fits = false;
        else if (
          d + 1 < runS &&
          _order(on[k0 + d], on[k0 + d + 1]) !==
            _order(fresh.qOn[j0 + d], fresh.qOn[j0 + d + 1])
        ) {
          fits = false;
        }
      }
      if (fits) {
        for (let d = 0; d < runS; d++) {
          map[k0 + d] = j0 + d;
          const dq = Math.abs(fresh.qOn[j0 + d] - on[k0 + d]);
          if (dq > EPS_Q) onsetsMoved++;
          if (dq > maxOnsetShiftQ) maxOnsetShiftQ = dq;
          if (Math.abs(fresh.qOff[j0 + d] - off[k0 + d]) > EPS_Q) offsetsMoved++;
        }
      }
    }
    k0 = k + 1;
    j0 = j1 + 1;
  }

  const used = new Uint8Array(m);
  const removed = [];
  for (let k = 0; k < n; k++) {
    if (map[k] >= 0) used[map[k]] = 1;
    else removed.push(k);
  }
  const added = [];
  for (let j = 0; j < m; j++) if (!used[j]) added.push(j);

  const matched = n - removed.length;
  if (matched < MIN_MATCHED_FRACTION * n) {
    return {
      ok: false,
      reason:
        `only ${matched} of its ${n} events are found in the current score ` +
        `(at least ${Math.round(MIN_MATCHED_FRACTION * 100)} % must be)`,
    };
  }
  for (const g of gaps) {
    const a = map[g.i];
    const b = map[g.i + 1];
    if (!(a >= 0 && b === a + 1)) {
      return {
        ok: false,
        reason:
          `an added or removed event falls inside the unscored gap between ` +
          `events ${g.i} and ${g.i + 1}`,
      };
    }
  }
  return { ok: true, map, added, removed, onsetsMoved, offsetsMoved, maxOnsetShiftQ };
}

/**
 * Re-base a score table onto the fresh render by an event-matching plan, in
 * place: fresh quarters and synth seconds; a matched event keeps its
 * recording times; an added event takes them from its neighbours — those of
 * a matched event at the same onset when there is one, else interpolated
 * linearly in quarters between the nearest matched events either side (held
 * at the ends), with its end placed by the same local pace.
 */
export function rebaseScoreTableByMap(table, fresh, plan) {
  const m = fresh.qOn.length;
  const oldOn = table.ref_onset.slice();
  const oldOff = Array.isArray(table.ref_offset) ? table.ref_offset.slice() : null;
  const refOn = new Array(m).fill(NaN);
  const refOff = new Array(m).fill(NaN);
  const isMatched = new Uint8Array(m);
  for (let k = 0; k < plan.map.length; k++) {
    const j = plan.map[k];
    if (j < 0) continue;
    isMatched[j] = 1;
    refOn[j] = oldOn[k];
    if (oldOff) refOff[j] = oldOff[k];
  }
  const q = fresh.qOn;
  for (const j of plan.added) {
    let p = j - 1;
    while (p >= 0 && !isMatched[p]) p--;
    let nx = j + 1;
    while (nx < m && !isMatched[nx]) nx++;
    const hasP = p >= 0;
    const hasN = nx < m;
    // Seconds of recording per quarter here, for the event's end.
    let pace = null;
    if (hasP && hasN && q[nx] - q[p] > EPS_Q) {
      pace = (refOn[nx] - refOn[p]) / (q[nx] - q[p]);
    }
    let t;
    if (hasP && Math.abs(q[p] - q[j]) <= EPS_Q) t = refOn[p];
    else if (hasN && Math.abs(q[nx] - q[j]) <= EPS_Q) t = refOn[nx];
    else if (pace !== null) t = refOn[p] + (q[j] - q[p]) * pace;
    else t = hasP ? refOn[p] : refOn[nx];
    refOn[j] = t;
    if (pace === null || !(pace > 0)) {
      // No pace to borrow: the synth's own duration for the event.
      pace = (fresh.sOff[j] - fresh.sOn[j]) / Math.max(fresh.qOff[j] - q[j], EPS_Q);
    }
    refOff[j] = t + (fresh.qOff[j] - q[j]) * pace;
  }
  rebaseScoreTable(table, fresh);
  _overwrite(table, "ref_onset", refOn);
  if (oldOff) _overwrite(table, "ref_offset", refOff);
}

/**
 * Re-point score↔ref anchors by an event-matching plan, in place: an anchor
 * on a kept event takes its new index and quarter (gap endpoints keep q:
 * null); one on a removed event is dropped. Returns { moved, dropped }, moved
 * counting anchors whose index or quarter changed.
 */
export function remapAnchors(anchors, plan, qOn) {
  if (!Array.isArray(anchors)) return { moved: 0, dropped: 0 };
  let moved = 0;
  let dropped = 0;
  let w = 0;
  for (const a of anchors) {
    const j = Number.isInteger(a.i) ? plan.map[a.i] : undefined;
    if (j === undefined) {
      anchors[w++] = a;
      continue;
    }
    if (j < 0) {
      dropped++;
      continue;
    }
    const qChanged = a.q != null && Math.abs(a.q - qOn[j]) > EPS_Q;
    if (j !== a.i || qChanged) moved++;
    a.i = j;
    if (a.q != null) a.q = qOn[j];
    anchors[w++] = a;
  }
  anchors.length = w;
  return { moved, dropped };
}

/** Re-point unscored gaps by the plan, in place (planEventRebase has checked
 *  that both events of every gap stay, side by side). */
export function remapGaps(gaps, plan) {
  for (const g of gaps || []) g.i = plan.map[g.i];
}

/**
 * The same for audio-to-audio anchors' event hints: i and q follow a kept
 * event; on a removed one the hint is dropped and the anchor stays (its times
 * are recording times). Returns how many hints moved or were dropped.
 */
export function remapAudioAnchors(audio, plan, qOn) {
  let changed = 0;
  for (const slot of Object.values(audio || {})) {
    for (const a of slot?.anchors || []) {
      if (!Number.isInteger(a.i)) continue;
      const j = plan.map[a.i];
      if (j === undefined) continue;
      if (j < 0) {
        delete a.i;
        delete a.q;
        changed++;
        continue;
      }
      if (j !== a.i || a.q == null || Math.abs(a.q - qOn[j]) > EPS_Q) changed++;
      a.i = j;
      a.q = qOn[j];
    }
  }
  return changed;
}

/**
 * SHA-256 of an MEI text (UTF-8), as lowercase hex: the alignment's record of
 * which score it was made against, since its meiUri may be a moving target
 * such as a branch head. Null where Web Crypto is unavailable (an insecure,
 * non-localhost origin).
 */
export async function meiSha256(text) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof text !== "string") return null;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
