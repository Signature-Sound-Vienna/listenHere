// exhibit/attract-switches.js
//
// WHEN THE ATTRACT LOOP CHANGES RECORDING under ?attractSwitch=often (user,
// 2026-12-15): every 10 to 15 seconds, on a section boundary wherever one can
// be reached at that pace, and only among the New Year's Concert recordings, so
// the landing page always has a conductor's portrait and a concert year to
// show. The shipped rule ("annotations": a switch at each annotation's moment)
// stays in attract.js. ZERO imports: pure planning over the alignment grids.

export const SWITCH_MIN_S = 10;
export const SWITCH_MAX_S = 15;
const NODE_S = 1; // where nothing in the score invites a switch, any second will do
// What landing on a boundary is worth, by section level: a new form section
// (Exposition) before a new theme inside one.
const WORTH = { 1: 3, 2: 2 };

/**
 * The switch points of one pass, as alignment indices in playing order.
 *
 * Every gap lies between SWITCH_MIN_S and SWITCH_MAX_S, so the plan cannot
 * simply take each boundary as it comes: the best chain is found over all of
 * them at once, scoring the boundaries it lands on. Times are the MEAN over
 * `files`, since the pass moves between recordings that run at different tempi.
 *
 * @param {object} opts
 * @param {string[]} opts.files                    the recordings the pass moves between
 * @param {Record<string, number[]>} opts.grids    file -> seconds by alignment index
 * @param {object[]} [opts.sections]               {level, indexPair}; may be empty
 * @param {number} [opts.fromIx]                   where the pass starts (a take-over: the playhead)
 * @returns {{ix: number, boundary: boolean}[]}
 */
export function planSwitches({ files, grids, sections = [], fromIx = 0 }) {
  const used = files.map((f) => grids[f]).filter((g) => g?.length);
  if (!used.length) return [];
  const last = Math.min(...used.map((g) => g.length)) - 1;
  const at = (ix) => used.reduce((sum, g) => sum + g[ix], 0) / used.length;
  const start = Math.max(0, Math.min(last, Math.round(fromIx)));
  const t0 = at(start);
  const tEnd = at(last);

  const worth = new Map(); // ix -> the best boundary starting there
  for (const s of sections) {
    const ix = s.indexPair?.[0];
    if (!WORTH[s.level] || !(ix > start) || ix > last) continue;
    worth.set(ix, Math.max(worth.get(ix) ?? 0, WORTH[s.level]));
  }
  const nodes = [...worth].map(([ix, w]) => ({ ix, t: at(ix), w }));
  for (let ix = start, next = t0 + NODE_S; ix <= last; ix++) {
    if (at(ix) < next) continue;
    if (!worth.has(ix)) nodes.push({ ix, t: at(ix), w: 0 });
    next += NODE_S;
  }
  nodes.sort((a, b) => a.t - b.t);

  const chain = [{ ix: start, t: t0, score: 0, prev: null }];
  for (const n of nodes) {
    if (n.t > tEnd - SWITCH_MIN_S) break; // no recording gets less than its turn at the end
    let best = null;
    for (let j = chain.length - 1; j >= 0; j--) {
      const gap = n.t - chain[j].t;
      if (gap > SWITCH_MAX_S) break;
      if (gap < SWITCH_MIN_S) continue;
      if (!best || chain[j].score > best.score) best = chain[j];
    }
    if (best) chain.push({ ix: n.ix, t: n.t, w: n.w, score: best.score + n.w, prev: best });
  }
  // The pass may end on any link with less than two turns left to play.
  const tail = chain.filter((c) => tEnd - c.t < 2 * SWITCH_MIN_S + NODE_S);
  let link = tail.reduce((a, b) => (!a || b.score > a.score ? b : a), null);
  const out = [];
  for (; link?.prev; link = link.prev) out.unshift({ ix: link.ix, boundary: link.w > 0 });
  return out;
}

/**
 * `n` recordings to move to, starting away from `current`: every one is heard
 * before any comes round again, in a fresh order each time, never twice running.
 * `fits(file, i)` may turn one down for the i-th turn (a passage it cuts); it
 * then waits in the bag for a later one.
 *
 * @param {string[]} files
 * @param {number} n
 * @param {string|null} [current]
 * @param {object} [opts]
 * @param {(file: string, i: number) => boolean} [opts.fits]
 * @param {() => number} [opts.random]
 */
export function switchOrder(files, n, current = null, { fits = () => true, random = Math.random } = {}) {
  const out = [];
  let bag = [];
  let prev = current;
  const shuffled = () => {
    const a = files.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  for (let i = 0; files.length && i < n; i++) {
    const good = (f) => f !== prev && fits(f, i);
    // The bag first; then any recording that fits; then stay where we are.
    let pick = bag.find(good);
    if (!pick) {
      bag = [...bag, ...shuffled().filter((f) => !bag.includes(f))];
      pick = bag.find(good) ?? prev ?? bag[0];
    }
    bag = bag.filter((f) => f !== pick);
    out.push(pick);
    prev = pick;
  }
  return out;
}

/**
 * Whether `file` really plays the passage between two alignment indices: a cut
 * squeezes it to almost nothing, and arriving there would jump across the gap.
 */
export function playsPassage(grid, fromIx, toIx) {
  const last = grid.length - 1;
  return grid[Math.min(last, toIx)] - grid[Math.min(last, fromIx)] >= SWITCH_MIN_S * 0.7;
}
