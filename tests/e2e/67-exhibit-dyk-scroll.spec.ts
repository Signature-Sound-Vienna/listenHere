import { test, expect, type Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// Section 67 — The "Did you know?" story as a scroll (?dykHome=scroll; dyk-scroll.js)
//
// A rolled scroll drops onto the card's foot some seconds after a card with a
// story opens (user, 2026-12-15). The contracts pinned here:
//
//   1. THE A/B RULE: without ?dykHome the story stays in the card and the module
//      is not fetched; without the explorer zone the setting falls back.
//   2. The delay restarts with every card; a card without a story brings none.
//   3. Rolled and opened by a tap; rolled up again by the × or a pull upwards on
//      its foot; moved by a finger — on BOTH halves, one of them turned 180°.
//   4. HOW IT GOES: opened, in confetti (a canvas); rolled up, off the bottom (no
//      canvas). Nothing is left behind either way.
//   5. A scroll the visitor moved outlives its card, but not the next story or
//      the idle sweep.
//   6. It speaks the half's language and register, also when they change, and the
//      longest story fits the half.
//
// The falls are random, so nothing here asserts a path: only that a fall never
// sinks under the shelf and always ends at rest.
// ---------------------------------------------------------------------------

const BASE =
  'debug=1&focus=playhead&detailFade=auto&stageRotation=0&zoomControls=false&bandOrientation=mirrored' +
  '&bandTap=shimmer&theme=salon&strap=on&strapUnder=zone&zoneHeight=330&marker=glass&audienceAll=true' +
  '&langPicker=globe&i18nDrafts=true&languages=en,de&explorers=zone';
const SCROLL = `${BASE}&dykHome=scroll&dykScrollDelay=0.2`;

test.use({ viewport: { width: 1080, height: 1920 } });

type Scroll = {
  phase: string | null; key: string | null; moved: boolean; q: number;
  x: number; y: number; party: number; left: number;
};

async function boot(page: Page, qs: string) {
  await page.goto(`/exhibit?${qs}`);
  const ok = await page.evaluate(() => (window as any)._exhibitTest.ready);
  expect(ok, 'exhibit boot promise resolved falsy — see console for the error').toBe(true);
  await page.waitForFunction(() => (window as any)._exhibitTest.dyk != null, null, { timeout: 15_000 });
}
async function bootScroll(page: Page, qs = SCROLL) {
  await boot(page, qs);
  await page.waitForFunction(() => (window as any)._exhibitTest.dykScroll(1) != null);
}
const scroll = (page: Page, i: number): Promise<Scroll> =>
  page.evaluate((i) => (window as any)._exhibitTest.dykScroll(i), i);
const phase = (page: Page, i: number, want: string | null) =>
  expect.poll(async () => (await scroll(page, i)).phase, { timeout: 8_000 }).toBe(want);
const card = (page: Page, i: number, view: string, at: object = {}) =>
  page.evaluate(([i, v, at]) => (window as any)._exhibitTest.setView(i, v, at), [i, view, at] as const);
const vpSel = (i: number) => `.vp[data-viewport="${i}"]`;

/** The middle of a piece of the scroll, on the screen. */
async function middle(page: Page, i: number, sel: string) {
  const b = (await page.locator(`${vpSel(i)} ${sel}`).first().boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
async function tapOpen(page: Page, i: number) {
  const m = await middle(page, i, '.dks-hit');
  await page.mouse.click(m.x, m.y);
  await phase(page, i, 'open');
}
/** Drag from a piece of the scroll by a LOCAL distance (the far half is turned). */
async function drag(page: Page, i: number, sel: string, dx: number, dy: number, stage = 0, scale = 1) {
  const a = ((stage + (i === 1 ? 180 : 0)) * Math.PI) / 180;
  const sx = scale * (dx * Math.cos(a) - dy * Math.sin(a));
  const sy = scale * (dx * Math.sin(a) + dy * Math.cos(a));
  const m = await middle(page, i, sel);
  await page.mouse.move(m.x, m.y);
  await page.mouse.down();
  await page.mouse.move(m.x + sx / 2, m.y + sy / 2, { steps: 5 });
  await page.mouse.move(m.x + sx, m.y + sy, { steps: 5 });
  await page.waitForTimeout(120); // held still: no flick
  await page.mouse.up();
}

test.describe('67 the Did-you-know scroll', () => {
  test('67.1 without ?dykHome the story stays in the card and the module is not fetched; without the zone the setting falls back', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (r) => asked.push(r.url()));
    await boot(page, BASE);
    await card(page, 0, 'years', { year: 1945 });
    await expect(page.locator(`${vpSel(0)} .vp-card .dyk`).first()).toBeVisible();
    expect(await page.evaluate(() => (window as any)._exhibitTest.dykScroll(0))).toBeNull();
    expect(asked.filter((u) => /dyk-(scroll|party)/.test(u))).toEqual([]);

    await boot(page, SCROLL.replace('explorers=zone', 'explorers=overlay'));
    expect(await page.evaluate(() => (window as any)._exhibitTest.config.dykHome)).toBe('card');
  });

  test('67.2 a card with a story drops a scroll onto its foot after the delay; another card restarts the wait; no story, no scroll', async ({ page }) => {
    await bootScroll(page, SCROLL.replace('dykScrollDelay=0.2', 'dykScrollDelay=1.5'));
    await card(page, 0, 'years', { year: 1945 });
    await expect(page.locator(`${vpSel(0)} .vp-card .dyk`).first()).toBeHidden();
    expect((await scroll(page, 0)).phase).toBe('waiting');
    await page.waitForTimeout(900);
    await card(page, 0, 'years', { year: 1982 });
    await page.waitForTimeout(900); // 1.8 s after the first card, 0.9 s after the second
    expect((await scroll(page, 0)).phase).toBe('waiting');
    await phase(page, 0, 'rolled');
    expect((await scroll(page, 0)).key).toBe('years:1982');

    // It lies on the card's foot, inside the slot.
    const slot = (await page.locator(`${vpSel(0)} .vp-side-slot`).boundingBox())!;
    const roll = (await page.locator(`${vpSel(0)} .dks-foot .dks-part`).first().boundingBox())!;
    expect(roll.x).toBeGreaterThanOrEqual(slot.x);
    expect(roll.x + roll.width).toBeLessThanOrEqual(slot.x + slot.width);
    expect(Math.abs(slot.y + slot.height - (roll.y + roll.height))).toBeLessThan(14);
    // …and the card's own text ends above it.
    const body = (await page.locator(`${vpSel(0)} .vp-card[data-view="years"]`).boundingBox())!;
    expect(body.y + body.height).toBeLessThanOrEqual(roll.y + 2);

    await card(page, 0, 'years', { year: 1983 });
    expect((await scroll(page, 0)).phase).toBeNull();
    await page.waitForTimeout(1900);
    expect(await scroll(page, 0)).toMatchObject({ phase: null, left: 0 });
  });

  test('67.3 a tap unrolls it in the half’s own language, and the × rolls it back onto its shelf, on both halves', async ({ page }) => {
    await bootScroll(page);
    for (const [i, heading] of [[0, 'Did you know?'], [1, 'Wussten Sie schon?']] as const) {
      await card(page, i, 'conductors', { conductor: 'Carlos Kleiber' });
      await phase(page, i, 'rolled');
      const before = await scroll(page, i);
      await tapOpen(page, i);
      await expect(page.locator(`${vpSel(i)} .dks .dyk-heading`)).toHaveText(heading);
      await expect(page.locator(`${vpSel(i)} .dks .dyk-text`)).toBeVisible();
      await page.locator(`${vpSel(i)} .dks-close`).click();
      await phase(page, i, 'rolled');
      const after = await scroll(page, i);
      expect(after.q).toBe(0);
      expect(Math.abs(after.y - before.y)).toBeLessThan(1);
    }
  });

  test('67.4 the foot pulled up rolls it shut, a short pull springs back, and any other drag moves it with the finger, on both halves', async ({ page }) => {
    await bootScroll(page);
    for (const i of [0, 1]) {
      await card(page, i, 'conductors', { conductor: 'Carlos Kleiber' });
      await phase(page, i, 'rolled');
      await tapOpen(page, i);

      await drag(page, i, '.dks-foot', 0, -90);
      await expect.poll(async () => (await scroll(page, i)).q).toBe(1);
      expect((await scroll(page, i)).phase).toBe('open');

      const was = await scroll(page, i);
      await drag(page, i, '.dks-foot', -120, 10);
      const now = await scroll(page, i);
      expect(now.moved).toBe(true);
      expect(now.phase).toBe('open');
      expect(Math.abs(now.x - was.x + 120)).toBeLessThan(2);
      expect(Math.abs(now.y - was.y - 10)).toBeLessThan(2);

      await page.waitForTimeout(350); // the paper has stopped
      await drag(page, i, '.dks-foot', 0, -320);
      await phase(page, i, 'rolled');
    }
  });

  test('67.10 a drag follows the finger on a turned stage and a scaled screen', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await bootScroll(page, `${SCROLL.replace('stageRotation=0', 'stageRotation=90')}&uiScale=0.9`);
    for (const i of [0, 1]) {
      await card(page, i, 'conductors', { conductor: 'Carlos Kleiber' });
      await phase(page, i, 'rolled');
      await tapOpen(page, i);
      const was = await scroll(page, i);
      await drag(page, i, '.dks-foot', -120, 10, 90, 0.9);
      const now = await scroll(page, i);
      expect(Math.abs(now.x - was.x + 120)).toBeLessThan(2);
      expect(Math.abs(now.y - was.y - 10)).toBeLessThan(2);
      await page.waitForTimeout(350);
      await drag(page, i, '.dks-foot', 0, -320, 90, 0.9);
      await phase(page, i, 'rolled');
    }
  });

  test('67.5 rolled up it is dumped off the bottom, opened it goes in confetti, and nothing is left either way', async ({ page }) => {
    await bootScroll(page);
    for (const i of [0, 1]) {
      await card(page, i, 'years', { year: 1945 });
      await phase(page, i, 'rolled');
      await card(page, i, 'listen');
      expect(await scroll(page, i)).toMatchObject({ phase: null, party: 0, left: 1 });
      await expect.poll(async () => (await scroll(page, i)).left).toBe(0);

      await card(page, i, 'years', { year: 1945 });
      await phase(page, i, 'rolled');
      await tapOpen(page, i);
      await card(page, i, 'listen');
      expect(await scroll(page, i)).toMatchObject({ phase: null, party: 1 });
      await expect.poll(async () => (await scroll(page, i)).left).toBe(0);
      await expect.poll(async () => (await scroll(page, i)).party, { timeout: 8_000 }).toBe(0);
    }
  });

  test('67.6 a scroll the visitor moved outlives its card, but not the next story, nor the idle sweep', async ({ page }) => {
    await bootScroll(page, `${SCROLL}&attractAfterIdleMs=600000`);
    await card(page, 0, 'years', { year: 1945 });
    await phase(page, 0, 'rolled');
    await drag(page, 0, '.dks-hit', -300, -200);
    await card(page, 0, 'listen');
    await page.waitForTimeout(900);
    const left = await scroll(page, 0);
    expect(left).toMatchObject({ phase: 'rolled', key: 'years:1945', moved: true });
    // It unrolls where the visitor put it, kept whole on the half.
    await tapOpen(page, 0);
    expect(Math.abs((await scroll(page, 0)).x - left.x)).toBeLessThan(1);

    await card(page, 0, 'years', { year: 1982 });
    await expect.poll(async () => (await scroll(page, 0)).key).toBe('years:1982');
    await phase(page, 0, 'rolled');
    await tapOpen(page, 0);
    await drag(page, 0, '.dks-roller', -80, 20);
    await page.evaluate(() => (window as any)._exhibitTest.attract.force());
    await expect.poll(() => scroll(page, 0)).toMatchObject({ phase: null, party: 0, left: 0 });
  });

  test('67.7 it retells itself when the reader changes register or language', async ({ page }) => {
    await bootScroll(page);
    await card(page, 0, 'years', { year: 1945 });
    await phase(page, 0, 'rolled');
    await tapOpen(page, 0);
    const text = page.locator(`${vpSel(0)} .dks .dyk-text`);
    const adults = await text.textContent();
    await page.evaluate(() => (window as any)._exhibitTest.audience.set(0, 'kids'));
    await expect(text).not.toHaveText(adults!);
    await page.evaluate(() => (window as any)._exhibitTest.setLanguage(0, 'de'));
    await expect(page.locator(`${vpSel(0)} .dks .dyk-heading`)).toHaveText('Wussten Sie schon?');
    await expect(page.locator(`${vpSel(0)} .dks-note`)).toContainText('KI');
    expect(await scroll(page, 0)).toMatchObject({ phase: 'open', q: 1 });
  });

  // In handwriting as well: the staff preset's `dykFont=hand`.
  for (const font of ['print', 'hand']) test(`67.8 the longest stories fit the half, in every register and both languages (${font})`, async ({ page }) => {
    test.setTimeout(120_000);
    await bootScroll(page, `${SCROLL.replace('dykScrollDelay=0.2', 'dykScrollDelay=0.01')}&dykFont=${font}`);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const subjects = await page.evaluate(() => {
      const T = (window as any)._exhibitTest;
      const all = [
        ...[1945, 1959, 1968, 1982, 2005, 2021].map((y) => ['years', { year: y }, T.dyk.forYear(y)]),
        ...T.concerts.conductors.map((c: any) => ['conductors', { conductor: c.name }, T.dyk.forConductor(c.name)]),
      ].filter((s) => s[2]);
      // The five longest are the ones that can fail.
      return all
        .sort((a, b) => JSON.stringify(b[2].text).length - JSON.stringify(a[2].text).length)
        .slice(0, 5)
        .map(([v, at]) => [v, at]);
    });
    for (const [view, at] of subjects as [string, object][]) {
      await card(page, 0, view, at);
      await phase(page, 0, 'rolled');
      await tapOpen(page, 0);
      for (const lang of ['en', 'de']) {
        await page.evaluate((l) => (window as any)._exhibitTest.setLanguage(0, l), lang);
        for (const aud of ['kids', 'adults', 'expert']) {
          await page.evaluate((a) => (window as any)._exhibitTest.audience.set(0, a), aud);
          const fit = await page.evaluate((sel) => {
            const half = (document.querySelector(sel) as HTMLElement).getBoundingClientRect();
            const foot = document.querySelector(`${sel} .dks-foot .dks-part`)!.getBoundingClientRect();
            return half.bottom - foot.bottom;
          }, vpSel(0));
          expect(fit, `${JSON.stringify(at)} ${lang} ${aud}`).toBeGreaterThanOrEqual(0);
        }
      }
      await card(page, 0, 'listen');
      await expect.poll(async () => (await scroll(page, 0)).left).toBe(0);
    }
  });

  test('67.11 over the landing page: a half left alone takes its open scroll away with it', async ({ page }) => {
    await bootScroll(page, `${SCROLL}&landing=page&attractAfterIdleMs=8000&attractReload=0`);
    const down = (i: number) => page.evaluate((i) => (window as any)._exhibitTest.landing.isDown(i), i);
    expect(await down(0)).toBe(true);
    await page.mouse.click(540, 1500);
    await expect.poll(() => down(0)).toBe(false);
    await card(page, 0, 'conductors', { conductor: 'Willi Boskovsky' });
    await phase(page, 0, 'rolled');
    await tapOpen(page, 0);
    expect(await down(1)).toBe(true); // the other half never noticed
    await expect.poll(() => down(0), { timeout: 20_000 }).toBe(true);
    await phase(page, 0, null);
    expect((await scroll(page, 0)).left).toBe(0);
  });

  test('67.9 no fall sinks under the shelf, and every one ends at rest', async ({ page }) => {
    await bootScroll(page);
    const r = await page.evaluate(async () => {
      const { fallFrames } = await import('/static/exhibit/dyk-scroll.js' as any);
      const num = (s: string) => s.match(/-?\d+(\.\d+)?/g)!.map(Number);
      let deepest = -Infinity;
      let restless = 0;
      for (let n = 0; n < 2000; n++) {
        const f = fallFrames({ x: 600, y: 760 });
        f.place.forEach((p: any, k: number) => {
          const y = num(p.transform)[1];
          const deg = num(f.turn[k].transform)[0];
          deepest = Math.max(deepest, y + 118 * Math.abs(Math.sin((deg * Math.PI) / 180)) - 760);
        });
        if (Math.abs(num(f.place.at(-1).transform)[1] - 760) > 0.2 || Math.abs(num(f.turn.at(-1).transform)[0]) > 0.01) restless++;
      }
      return { deepest, restless };
    });
    expect(r.deepest).toBeLessThan(0.2);
    expect(r.restless).toBe(0);
  });
});
