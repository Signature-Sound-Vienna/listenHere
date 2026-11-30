import { test, expect, type Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// Section 62 — The year timeline (?explorers=zone; roadmap 29 step D, 0.134.0)
//
// In the explorer zone the By-year chooser is a horizontal timeline, one decade
// per page, paged by the finger (timeline.js; the overlay keeps its grid). The
// contracts pinned here:
//
//   1. THE A/B RULE: only the zone builds the timeline; the overlay's grid is
//      unchanged (spec 45).
//   2. STRUCTURE FROM THE SIDECAR: a page per decade, a lone leading year
//      folded into the next, blank columns after `through`; a column per year,
//      carrying its own face only for a one-year conductor; a band per run of
//      two or more consecutive years.
//   3. PAGING (spike A): the track follows the finger along the timeline's own
//      axis through the turned stage, and a release turns at most one page —
//      at 18 % of the width or 0.35 px/ms — else springs back; a finger that
//      rests before lifting is not a flick; rubber band at both ends. At rest
//      the offset is exact.
//   4. THE PAGE FOLLOWS THE SELECTION (2026-11-27): a selection from outside
//      jumps at once, a chip animates, focus pages, the attract sweep returns
//      to the resting year's page.
//   5. PINNED RUN LABELS (2026-11-27): a run's one label holds at the window's
//      leading edge while its band passes under it, until the band's far end
//      pushes it out — through a drag as well as at rest.
//
// Directions are never assumed: the timeline's local +x on screen is read from
// the shown page's first and last columns, so the same steps run on the half
// turned by the stage and on the one turned 180° more.
// ---------------------------------------------------------------------------

const MUSEUM =
  'debug=1&focus=playhead&detailFade=auto&stageRotation=90&zoomControls=false' +
  '&bandOrientation=mirrored&bandTap=chip&theme=salon&tapMode=direct&strap=on&marker=glass';
const ZONE = `${MUSEUM}&explorers=zone`;

async function boot(page: Page, qs: string) {
  await page.goto(`/exhibit?${qs}`);
  const ok = await page.evaluate(() => (window as any)._exhibitTest.ready);
  expect(ok, 'exhibit boot promise resolved falsy — see console for the error').toBe(true);
}

async function awaitConcerts(page: Page) {
  await page.waitForFunction(() => (window as any)._exhibitTest.concerts != null, null, {
    timeout: 15_000,
  });
}

/** …and, in the zone, both halves' timelines built (later than the sidecar under load). */
async function awaitTimelines(page: Page) {
  await awaitConcerts(page);
  await page.waitForFunction(
    () => [0, 1].every((i) => (window as any)._exhibitTest.timeline(i) != null),
    null,
    { timeout: 15_000 },
  );
}

const vpSel = (i: number) => `.vp[data-viewport="${i}"]`;
const tlSel = (i: number) => `${vpSel(i)} .vp-chooser[data-view="years"] .tl`;

type Run = { conductor: string; from: number; to: number; pinned: boolean };
type TlState = {
  page: number;
  pages: number;
  decades: number[];
  years: number[];
  width: number;
  offset: number;
  settled: boolean;
  year: number | null;
  runs: Run[];
  release: { d: number; v: number; from: number; to: number } | null;
};

async function tl(page: Page, i: number): Promise<TlState> {
  return page.evaluate((i) => (window as any)._exhibitTest.timeline(i), i);
}

async function settledOn(page: Page, i: number, p: number) {
  await expect.poll(async () => {
    const s = await tl(page, i);
    return s.settled && s.page === p;
  }).toBe(true);
}

async function cardOf(page: Page, i: number) {
  return page.evaluate((i) => (window as any)._exhibitTest.zone(i).card as string | null, i);
}

/** The pages and runs the sidecar implies, worked out independently of timeline.js. */
async function expected(page: Page) {
  return page.evaluate(() => {
    const c = (window as any)._exhibitTest.concerts;
    const pages: number[][] = [];
    for (let d = Math.floor(c.first / 10) * 10; d <= Math.floor(c.through / 10) * 10; d += 10) {
      const ys: number[] = [];
      for (let y = d; y <= d + 9; y++) if (y >= c.first) ys.push(y);
      pages.push(ys);
    }
    if (pages.length > 1 && pages[0].length <= 1) pages[1].unshift(...pages.shift()!);
    const runs: { name: string; from: number; to: number }[] = [];
    for (const y of c.years as number[]) {
      const k = c.get(y);
      const who = k?.date ? k.conductor : null;
      const last = runs[runs.length - 1];
      if (who && last && last.name === who && last.to === y - 1) last.to = y;
      else if (who) runs.push({ name: who, from: y, to: y });
    }
    return { pages, runs, through: c.through as number };
  });
}

const pageOf = (pages: number[][], year: number) => pages.findIndex((ys) => ys.includes(year));

type Axis = { ux: number; uy: number; cx: number; cy: number; W: number };

/** The timeline's local +x on screen, and the window's centre and width. */
async function axisOf(page: Page, i: number): Promise<Axis> {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel) as HTMLElement;
    const win = root.querySelector('.tl-window') as HTMLElement;
    const pg = root.querySelector(`.tl-page[data-page="${root.dataset.page}"]`) as HTMLElement;
    const cols = pg.querySelectorAll('.tl-year');
    const mid = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const a = mid(cols[0]);
    const b = mid(cols[cols.length - 1]);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const w = mid(win);
    return { ux: (b.x - a.x) / len, uy: (b.y - a.y) / len, cx: w.x, cy: w.y, W: win.clientWidth };
  }, tlSel(i));
}

/** An element's leading and trailing edge along the timeline's axis, screen px. */
async function extent(page: Page, sel: string, ax: Axis) {
  return page.evaluate(
    ({ sel, ux, uy }) => {
      const r = (document.querySelector(sel) as HTMLElement).getBoundingClientRect();
      const ds = [r.left * ux + r.top * uy, r.right * ux + r.top * uy, r.left * ux + r.bottom * uy, r.right * ux + r.bottom * uy];
      return { lead: Math.min(...ds), trail: Math.max(...ds) };
    },
    { sel, ux: ax.ux, uy: ax.uy },
  );
}

/**
 * A mouse drag of `dist` px along the timeline's local axis (negative: toward
 * its start), from the window's centre, in `steps` moves; `hold` ms of rest
 * before the release; `during` runs while the button is still down.
 */
async function drag(
  page: Page,
  ax: Axis,
  dist: number,
  { steps = 3, hold = 0, during }: { steps?: number; hold?: number; during?: () => Promise<void> } = {},
) {
  await page.mouse.move(ax.cx, ax.cy);
  await page.mouse.down();
  for (let s = 1; s <= steps; s++) {
    await page.mouse.move(ax.cx + (ax.ux * dist * s) / steps, ax.cy + (ax.uy * dist * s) / steps);
  }
  if (hold) await page.waitForTimeout(hold);
  if (during) await during();
  await page.mouse.up();
}

async function showPage(page: Page, i: number, p: number) {
  await page.click(`${tlSel(i)} .tl-chip[data-page="${p}"]`);
  await settledOn(page, i, p);
}

test.describe('62. The year timeline', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  // 62.1 The A/B rule, the sidecar's structure, and the resting page.
  test('62.1 only the zone builds the timeline: a page per decade, a column per year, a band per run, resting on the selected year', async ({
    page,
  }) => {
    await boot(page, MUSEUM);
    await awaitConcerts(page);
    await expect(page.locator('.tl')).toHaveCount(0);
    expect(await tl(page, 0)).toBeNull();

    await boot(page, ZONE);
    await awaitTimelines(page);
    const want = await expected(page);
    const multi = want.runs.filter((r) => r.to > r.from);
    for (const i of [0, 1]) {
      const root = page.locator(tlSel(i));
      await expect(root).toBeVisible();
      await expect(page.locator(`${vpSel(i)} .yv-grid`)).toHaveCount(0);
      const s = await tl(page, i);
      expect(s.pages).toBe(want.pages.length);
      expect(s.years).toEqual(want.pages.map((ys) => ys.length));
      expect(s.decades).toEqual(want.pages.map((ys) => Math.floor(ys[ys.length - 1] / 10) * 10));
      await expect(root.locator('.tl-chip')).toHaveText(s.decades.map(String));

      // A column per year, in order; tappable through `through`, blank after.
      const dom = await page.evaluate((sel) => {
        return [...document.querySelectorAll(`${sel} .tl-page`)].map((pg) =>
          [...pg.querySelectorAll('.tl-year')].map((el) => ({
            year: Number((el as HTMLElement).dataset.year),
            button: el.tagName === 'BUTTON',
            who: !!el.querySelector('.tl-who'),
            inRun: (el as HTMLElement).dataset.inRun === '1',
          })),
        );
      }, tlSel(i));
      expect(dom.map((p) => p.map((c) => c.year))).toEqual(want.pages);
      const runOf = new Map<number, { from: number; to: number }>();
      for (const r of want.runs) for (let y = r.from; y <= r.to; y++) runOf.set(y, r);
      for (const col of dom.flat()) {
        expect(col.button, `${col.year}`).toBe(col.year <= want.through);
        const r = runOf.get(col.year);
        // Its own face only for a one-year run; a longer run is a band over it.
        expect(col.who, `${col.year} face`).toBe(!!r && r.from === r.to);
        expect(col.inRun, `${col.year} in a run`).toBe(!!r && r.to > r.from);
      }
      expect(s.runs.map(({ conductor, from, to }) => ({ name: conductor, from, to }))).toEqual(multi);
      await expect(root.locator('.tl-run-label')).toHaveCount(multi.length);

      // At rest: on the selected year's page, exactly, with its chip current.
      const year = (await page.evaluate((i) => (window as any)._exhibitTest.yearsView(i), i)).year as number;
      expect(s.year).toBe(year);
      expect(s.page).toBe(pageOf(want.pages, year));
      expect(s.settled).toBe(true);
      expect(s.offset).toBe(s.page * s.width);
      await expect(root.locator(`.tl-year[data-year="${year}"]`)).toHaveAttribute('aria-pressed', 'true');
      await expect(root.locator('.tl-chip[aria-current="true"]')).toHaveAttribute('data-page', String(s.page));
      expect(await cardOf(page, i)).toBeNull();
    }
  });

  // 62.2 The museum geometry: every column finger-sized, no name clipped.
  test('62.2 at the museum stage every column is at least 80 px and every surname fits on one line', async ({
    page,
  }) => {
    await boot(page, ZONE);
    await awaitTimelines(page);
    for (const i of [0, 1]) {
      const m = await page.evaluate((sel) => {
        const root = document.querySelector(sel) as HTMLElement;
        const cols = [...root.querySelectorAll('.tl-year')] as HTMLElement[];
        const names = [...root.querySelectorAll('.tl-name')] as HTMLElement[];
        // A surname may wrap anywhere rather than overflow: one line is the test.
        const lines = (n: HTMLElement) => Math.round(n.offsetHeight / parseFloat(getComputedStyle(n).lineHeight));
        return {
          narrowest: Math.min(...cols.map((c) => c.offsetWidth)),
          clipped: names.filter((n) => lines(n) !== 1 || n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent),
          window: (root.querySelector('.tl-window') as HTMLElement).clientWidth,
        };
      }, tlSel(i));
      expect(m.window).toBeGreaterThan(900);
      expect(m.narrowest).toBeGreaterThanOrEqual(80);
      expect(m.clipped).toEqual([]);
    }
  });

  // 62.3 Paging under the finger, on both halves.
  test('62.3 a drag pages on both halves through the rotation: a short rest springs back, 18 % or a flick turns one page, and no card opens', async ({
    page,
  }) => {
    await boot(page, ZONE);
    await awaitTimelines(page);
    for (const i of [0, 1]) {
      await showPage(page, i, 2);
      const ax = await axisOf(page, i);
      expect(Math.abs(ax.ux) + Math.abs(ax.uy)).toBeCloseTo(1, 2);

      // The track follows the finger 1:1, less the slop.
      let mid = 0;
      await drag(page, ax, -0.1 * ax.W, {
        hold: 200,
        during: async () => {
          mid = (await tl(page, i)).offset;
        },
      });
      expect(Math.abs(mid - (2 * ax.W + 0.1 * ax.W - 8)), `vp ${i}: follows the finger`).toBeLessThanOrEqual(1.5);
      // 10 % and a rest before the lift: no turn, back to the page exactly.
      await settledOn(page, i, 2);
      expect((await tl(page, i)).release).toMatchObject({ from: 2, to: 2, v: 0 });
      expect((await tl(page, i)).offset).toBe(2 * ax.W);

      // 25 % with the same rest: the distance turns the page (toward the start
      // drags the next decade in).
      await drag(page, ax, -0.25 * ax.W, { hold: 200 });
      await settledOn(page, i, 3);
      expect((await tl(page, i)).release).toMatchObject({ from: 2, to: 3, v: 0 });
      expect((await tl(page, i)).offset).toBe(3 * ax.W);

      // 10 % but quick: the flick turns it, the other way.
      await drag(page, ax, 0.1 * ax.W, { steps: 2 });
      await settledOn(page, i, 2);
      const r = (await tl(page, i)).release!;
      expect(r).toMatchObject({ from: 3, to: 2 });
      expect(r.v).toBeGreaterThan(0.35);
      expect((await tl(page, i)).offset).toBe(2 * ax.W);

      // Every drag began on a column: none of them picked it.
      expect(await cardOf(page, i), `vp ${i}: a drag is not a pick`).toBeNull();
    }
  });

  // 62.4 The rubber band at both ends.
  test('62.4 past either end the track follows at 0.35 and springs back', async ({ page }) => {
    await boot(page, ZONE);
    await awaitTimelines(page);
    for (const i of [0, 1]) {
      const last = (await tl(page, i)).pages - 1;
      for (const [p, sign] of [
        [0, 1],
        [last, -1],
      ] as const) {
        await showPage(page, i, p);
        const ax = await axisOf(page, i);
        const dist = 0.4 * ax.W;
        let mid = 0;
        await drag(page, ax, sign * dist, {
          hold: 200,
          during: async () => {
            mid = (await tl(page, i)).offset;
          },
        });
        const want = p * ax.W - sign * 0.35 * (dist - 8);
        expect(Math.abs(mid - want), `vp ${i} page ${p}: rubber band`).toBeLessThanOrEqual(1.5);
        await settledOn(page, i, p);
        expect((await tl(page, i)).offset).toBe(p * ax.W);
      }
    }
  });

  // 62.5 The page follows the selection, whoever makes it.
  test('62.5 chips animate, an outside selection jumps, a tap anywhere in a column picks it, and the attract sweep returns to the resting page', async ({
    page,
  }) => {
    await boot(page, `${ZONE}&attractAfterIdleMs=600000`);
    await awaitTimelines(page);
    const want = await expected(page);
    const resting = (await tl(page, 0)).page;

    // A chip animates there.
    await page.click(`${tlSel(0)} .tl-chip[data-page="1"]`);
    expect((await tl(page, 0)).settled).toBe(false);
    await settledOn(page, 0, 1);
    await expect(page.locator(`${tlSel(0)} .tl-chip[aria-current="true"]`)).toHaveAttribute('data-page', '1');

    // A selection from outside jumps at once.
    const run = want.runs.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
    const inRun = run.from + 5;
    await page.evaluate((y) => (window as any)._exhibitTest.setView(0, 'years', { year: y }), inRun);
    let s = await tl(page, 0);
    expect(s).toMatchObject({ page: pageOf(want.pages, inRun), settled: true, year: inRun });
    expect(s.offset).toBe(s.page * s.width);
    await page.click(`${vpSel(0)} .side-close`);
    await expect.poll(() => cardOf(page, 0)).toBeNull();

    // A tap on a column under the longest run's band picks that column's year.
    const other = inRun + 1;
    const cell = page.locator(`${tlSel(0)} .tl-year[data-year="${other}"]`);
    await expect(page.locator(`${tlSel(0)} .tl-run[data-from="${run.from}"]`)).toHaveCSS('pointer-events', 'none');
    await cell.click();
    await expect.poll(() => cardOf(page, 0)).toBe('years');
    expect(await page.evaluate(() => (window as any)._exhibitTest.yearsView(0))).toEqual({ year: other, available: true });
    await expect(cell).toHaveAttribute('aria-pressed', 'true');

    // The sweep: back to the resting year's page.
    await page.evaluate(() => (window as any)._exhibitTest.attract.force());
    await expect.poll(async () => (await tl(page, 0)).page).toBe(resting);
    s = await tl(page, 0);
    expect(s.settled).toBe(true);
    expect(s.offset).toBe(resting * s.width);
  });

  // 62.6 One label per run, pinned while its band passes.
  test('62.6 a run’s label holds at the leading edge on every page its band covers, through a drag, until the band’s end pushes it out', async ({
    page,
  }) => {
    await boot(page, ZONE);
    await awaitTimelines(page);
    const want = await expected(page);
    const spanning = want.runs.filter((r) => pageOf(want.pages, r.to) > pageOf(want.pages, r.from));
    expect(spanning.length, 'Krauss and Boskovsky at least').toBeGreaterThanOrEqual(2);

    for (const i of [0, 1]) {
      for (const r of spanning) {
        const band = `${tlSel(i)} .tl-run[data-from="${r.from}"]`;
        const label = `${band} .tl-run-label`;
        const first = pageOf(want.pages, r.from);
        const lastP = pageOf(want.pages, r.to);
        for (let p = first; p <= Math.min(lastP + 1, want.pages.length - 1); p++) {
          await showPage(page, i, p);
          const ax = await axisOf(page, i);
          const win = await extent(page, `${tlSel(i)} .tl-window`, ax);
          const b = await extent(page, band, ax);
          const l = await extent(page, label, ax);
          const w = l.trail - l.lead;
          // Never before its band's start; at the window's edge while the band
          // passes; pushed by the band's end.
          const at = Math.max(b.lead, Math.min(win.lead, b.trail - w - 8));
          expect(Math.abs(l.lead - at), `vp ${i} ${r.name} on page ${p}`).toBeLessThanOrEqual(1);
          const pinned = (await tl(page, i)).runs.find((x) => x.from === r.from)!.pinned;
          expect(pinned, `vp ${i} ${r.name} on page ${p}: pinned flag`).toBe(l.lead > b.lead + 1);
        }
      }

      // Mid-drag: halfway between two pages the longest run covers, its label
      // still sits at the edge while the columns slide under it.
      const run = spanning.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
      const p = pageOf(want.pages, run.from) + 2;
      await showPage(page, i, p);
      const ax = await axisOf(page, i);
      const label = `${tlSel(i)} .tl-run[data-from="${run.from}"] .tl-run-label`;
      let at = { lead: NaN, win: NaN };
      await drag(page, ax, 0.45 * ax.W, {
        steps: 5,
        during: async () => {
          at = {
            lead: (await extent(page, label, ax)).lead,
            win: (await extent(page, `${tlSel(i)} .tl-window`, ax)).lead,
          };
          expect((await tl(page, i)).settled).toBe(false);
        },
      });
      expect(Math.abs(at.lead - at.win), `vp ${i}: pinned mid-drag`).toBeLessThanOrEqual(1);
      await settledOn(page, i, p - 1);
    }
  });

  // 62.7 A desk's keys and wheel.
  test('62.7 arrow keys walk the years across a page boundary with the page following focus, and a wheel gesture turns one decade', async ({
    page,
  }) => {
    await boot(page, ZONE);
    await awaitTimelines(page);
    const want = await expected(page);
    const s0 = await tl(page, 0);
    const firstOnPage = want.pages[s0.page][0];
    await page.focus(`${tlSel(0)} .tl-year[data-year="${firstOnPage}"]`);
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator(`${tlSel(0)} .tl-year[data-year="${firstOnPage - 1}"]`)).toBeFocused();
    await settledOn(page, 0, s0.page - 1);
    const s1 = await tl(page, 0);
    expect(s1.offset).toBe(s1.page * s1.width);
    expect(await page.evaluate((sel) => document.querySelector(`${sel} .tl-window`)!.scrollLeft, tlSel(0))).toBe(0);
    // Focus is not a pick.
    expect(await cardOf(page, 0)).toBeNull();

    // A wheel gesture: one decade however many events it sends.
    await showPage(page, 0, 2);
    const ax = await axisOf(page, 0);
    await page.mouse.move(ax.cx, ax.cy);
    await page.mouse.wheel(0, 120);
    await page.mouse.wheel(0, 120);
    await page.mouse.wheel(0, 120);
    await settledOn(page, 0, 3);
    await page.waitForTimeout(250);
    await page.mouse.wheel(0, -120);
    await settledOn(page, 0, 2);
  });
});
