/**
 * Distributing onsets by the score's rhythm (correction mode's Distribute,
 * 0.159.0; Werner Goebl's round-1 item 3, the student tester's "distribute
 * markers in a selected range according to rhythm", ruled 2026-11-30).
 *
 * Pure and DOM-free. Constant tempo in score time between fixed points: a
 * free point at quarter q between fixed points (qA, tA) and (qB, tB) goes to
 * tA + (tB − tA) · (q − qA) / (qB − qA), so a dotted quaver keeps three times
 * a semiquaver's length. Fixed points never move: the span's ends, and any
 * anchor inside it, which splits the span into stretches of their own tempo
 * ("anchors are not for automated moving" — the user's ruling).
 */

/**
 * @param {{q: number, t: number, fixed: boolean}[]} points in score order:
 *   q strictly increasing; the first and the last fixed, with fixed times
 *   strictly increasing.
 * @returns {number[]} every point's time: fixed ones unchanged, free ones on
 *   the constant tempo between their fixed neighbours.
 */
export function constantTempoTimes(points) {
  const n = points.length;
  if (n < 2) throw new Error("distribute: need at least two points");
  if (!points[0].fixed || !points[n - 1].fixed) {
    throw new Error("distribute: the first and last points must be fixed");
  }
  for (let k = 0; k < n; k++) {
    const p = points[k];
    if (!Number.isFinite(p.q)) throw new Error(`distribute: point ${k} has no quarter`);
    if (p.fixed && !Number.isFinite(p.t)) throw new Error(`distribute: fixed point ${k} has no time`);
    if (k && !(p.q > points[k - 1].q)) {
      throw new Error(`distribute: quarters must increase (point ${k})`);
    }
  }
  const out = new Array(n);
  let a = 0; // the fixed point behind
  out[0] = points[0].t;
  for (let b = 1; b < n; b++) {
    if (!points[b].fixed) continue;
    const { q: qA, t: tA } = points[a];
    const { q: qB, t: tB } = points[b];
    if (!(tB > tA)) {
      throw new Error(`distribute: fixed times must increase (points ${a} and ${b})`);
    }
    const scale = (tB - tA) / (qB - qA);
    for (let k = a + 1; k < b; k++) out[k] = tA + (points[k].q - qA) * scale;
    out[b] = tB;
    a = b;
  }
  return out;
}
