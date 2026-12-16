import { test, expect, AUDIO_A, AUDIO_B } from '../support/fixtures';
import { type Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// Section 65 — The loop region in the listening view (step 2b of the
// listening-controls plan, 2026-12-06; engine/loop-view.js). The loop lives on
// the reference timeline (engine/loop-region.js), shared with correction mode.
// Drawn by dragging along a waveform's time ruler; a band on every waveform;
// L turns it off and on; Esc clears it (after any selection); playback that
// crosses its end from inside wraps to its start. A card click plays once;
// the active card's loop button (or L with no loop) loops the annotation.
// ---------------------------------------------------------------------------

/** The ruler strip over `file`'s tick band. */
const ruler = (page: Page, file: string) =>
  page.locator(`#waveforms .waveform[data-ix="${file}"] .wf-loop-ruler`);

/** The loop band on `file`'s waveform. */
const band = (page: Page, file: string) =>
  page.locator(`#waveforms .waveform[data-ix="${file}"] .wf-loop-band`);

/** Drag along `file`'s ruler from fraction `from` to `to` of its visible width. */
async function drawLoop(page: Page, file: string, from: number, to: number) {
  const box = (await ruler(page, file).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * ((from + to) / 2), y, { steps: 6 });
  await page.mouse.move(box.x + box.width * to, y, { steps: 6 });
  await page.mouse.up();
}

/** The loop as the shared module holds it (reference seconds), or null. */
const loop = (page: Page) =>
  page.evaluate(async () => {
    const m = await import('/static/js/engine/loop-region.js');
    return m.getLoop();
  });

/** `file`'s loop band ends in that file's seconds. */
const bandSeconds = (page: Page, file: string) =>
  page.evaluate((f) => {
    const t = (window as any)._listenTest;
    const wf = document.querySelector(`#waveforms .waveform[data-ix="${CSS.escape(f)}"]`)!;
    const b = wf.querySelector('.wf-loop-band') as HTMLElement;
    const r = wf.querySelector('.wf-loop-ruler') as HTMLElement;
    const fullW = r.getBoundingClientRect().width;
    const dur = t.wavesurfers[f].getDuration();
    const x0 = parseFloat(b.style.left);
    const x1 = x0 + parseFloat(b.style.width);
    return { t0: (x0 / fullW) * dur, t1: (x1 / fullW) * dur };
  }, file);

/** Playback time on `file`. */
const timeOn = (page: Page, file: string) =>
  page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].getCurrentTime(), file);

/** Make `file` the current recording via a plain click on its ruler. */
async function clickRuler(page: Page, file: string, frac: number) {
  const box = (await ruler(page, file).boundingBox())!;
  await page.mouse.click(box.x + box.width * frac, box.y + box.height / 2);
  await page.waitForTimeout(200);
}

test.describe('65. The loop region in the listening view', () => {

  // 65.1 Draw, see on every waveform, Esc clears
  test('65.1 dragging a ruler draws a loop on every waveform; Esc clears it', async ({ loadedPage: page }) => {
    await drawLoop(page, AUDIO_B, 0.3, 0.45);
    const L = await loop(page);
    expect(L.t1).toBeGreaterThan(L.t0); // set (there is no off state)
    await expect(band(page, AUDIO_A)).toHaveCount(1);
    await expect(band(page, AUDIO_B)).toHaveCount(1);

    await page.keyboard.press('Escape');
    expect(await loop(page)).toBeNull();
    await expect(band(page, AUDIO_B)).toHaveCount(0);
  });

  // 65.10 L: grow from the playhead, set and jump back, start again; Esc removes
  test('65.10 L grows a loop from the playhead, the next L sets it and jumps back, a third starts again', async ({ loadedPage: page }) => {
    await clickRuler(page, AUDIO_B, 0.3); // current = B, paused
    const tStart = await timeOn(page, AUDIO_B);
    const playing = () => page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].isPlaying(), AUDIO_B);

    await page.keyboard.press('l'); // playback starts, the loop grows
    await expect.poll(playing).toBe(true);
    await page.waitForTimeout(1500);
    await expect(band(page, AUDIO_B)).toHaveClass(/wf-loop-growing/);
    const grown = await bandSeconds(page, AUDIO_B);
    expect(Math.abs(grown.t0 - tStart)).toBeLessThan(0.2);
    expect(grown.t1 - grown.t0).toBeGreaterThan(0.8);

    await page.keyboard.press('l'); // set: back to its start, still playing
    await page.waitForTimeout(150);
    await expect(band(page, AUDIO_B)).not.toHaveClass(/wf-loop-growing/);
    const set = (await loop(page))!;
    expect(set).not.toBeNull();
    expect(await timeOn(page, AUDIO_B)).toBeLessThan(tStart + 0.5);
    expect(await playing()).toBe(true);

    // It loops: well past its length later, the playhead is still inside it.
    const s = await bandSeconds(page, AUDIO_B);
    await page.waitForTimeout((s.t1 - s.t0) * 1000 + 800);
    const tLater = await timeOn(page, AUDIO_B);
    expect(tLater).toBeGreaterThan(s.t0 - 0.2);
    expect(tLater).toBeLessThan(s.t1 + 0.2);

    await page.keyboard.press('l'); // set → removed; playback carries on
    expect(await loop(page)).toBeNull();
    await expect(band(page, AUDIO_B)).toHaveCount(0);
    expect(await playing()).toBe(true);

    await page.keyboard.press('l'); // a new loop grows from here
    await expect(band(page, AUDIO_B)).toHaveClass(/wf-loop-growing/, { timeout: 2000 });

    await page.keyboard.press('Escape'); // removes it, growing or not
    expect(await loop(page)).toBeNull();
    await expect(band(page, AUDIO_B)).toHaveCount(0);
    await page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].pause(), AUDIO_B);
  });

  // 65.12 The transport's loop button: L's cycle, its state on the button
  test('65.12 the transport loop button cycles like L and shows its state', async ({ loadedPage: page }) => {
    await clickRuler(page, AUDIO_B, 0.3);
    const btn = page.locator('#loop-btn');
    await expect(btn).toHaveAttribute('data-state', 'none');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'growing');
    await page.waitForTimeout(800);
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'set');
    expect(await loop(page)).not.toBeNull();
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'none');
    expect(await loop(page)).toBeNull();
    // A loop drawn on a ruler is "set" too.
    await drawLoop(page, AUDIO_B, 0.5, 0.6);
    await expect(btn).toHaveAttribute('data-state', 'set');
    await page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].pause(), AUDIO_B);
  });

  // 65.13 The band's loop sign removes the loop
  test("65.13 clicking the band's loop sign removes the loop", async ({ loadedPage: page }) => {
    await drawLoop(page, AUDIO_B, 0.3, 0.45);
    const sign = page.locator(`#waveforms .waveform[data-ix="${AUDIO_B}"] .wf-loop-icon`);
    await expect(sign).toBeVisible();
    await sign.hover();
    await expect(sign.locator('.loop-icon-strike')).toBeVisible();
    await sign.click();
    expect(await loop(page)).toBeNull();
    await expect(band(page, AUDIO_B)).toHaveCount(0);
  });

  // 65.11 A growing loop and seeks: forward keeps the start, back pulls the
  // end, before the start ends the loop (the user, 2026-12-07)
  test('65.11 while a loop grows, a jump forward keeps its start, back pulls its end, before its start ends it', async ({ loadedPage: page }) => {
    await clickRuler(page, AUDIO_B, 0.3);
    await page.keyboard.press('l');
    await page.waitForTimeout(600);
    const s0 = (await loop(page))!;
    expect(s0).not.toBeNull();

    await page.keyboard.press('ArrowRight'); // +10 s
    await page.waitForTimeout(300);
    const s1 = (await loop(page))!;
    expect(Math.abs(s1.t0 - s0.t0)).toBeLessThan(0.05); // start stayed
    expect(s1.t1 - s0.t1).toBeGreaterThan(8); // end jumped with the playhead

    await page.keyboard.press('Shift+ArrowLeft'); // -5 s: still after the start
    await page.waitForTimeout(300);
    const s2 = (await loop(page))!;
    expect(Math.abs(s2.t0 - s0.t0)).toBeLessThan(0.05);
    expect(s1.t1 - s2.t1).toBeGreaterThan(3); // end pulled back

    await page.keyboard.press('ArrowLeft'); // -10 s: before the start
    await page.waitForTimeout(300);
    expect(await loop(page)).toBeNull();
    await expect(band(page, AUDIO_B)).toHaveCount(0);
    // No longer growing: the next L starts a fresh loop rather than setting one.
    await page.keyboard.press('l');
    await page.waitForTimeout(400);
    await expect(band(page, AUDIO_B)).toHaveClass(/wf-loop-growing/);
    await page.keyboard.press('Escape');
    await page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].pause(), AUDIO_B);
  });

  // 65.2 A click on the ruler is a click on the waveform
  test('65.2 a click on a ruler makes that recording current and seeks; no loop', async ({ loadedPage: page }) => {
    await clickRuler(page, AUDIO_B, 0.5);
    expect(await page.evaluate(() => (window as any)._listenTest.currentAudioIx)).toBe(AUDIO_B);
    const dur = await page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].getDuration(), AUDIO_B);
    expect(Math.abs((await timeOn(page, AUDIO_B)) - dur * 0.5)).toBeLessThan(dur * 0.02);
    expect(await loop(page)).toBeNull();
  });

  // 65.3 Crossing the end from inside wraps to the start
  test('65.3 playback crossing the loop end from inside wraps to its start', async ({ loadedPage: page }) => {
    await drawLoop(page, AUDIO_B, 0.3, 0.4);
    await clickRuler(page, AUDIO_B, 0.35); // current = B, inside the loop
    const { t0, t1 } = await bandSeconds(page, AUDIO_B);
    await page.evaluate(({ f, t }) => (window as any)._listenTest.wavesurfers[f].setTime(t), { f: AUDIO_B, t: t1 - 0.5 });
    await page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].play(), AUDIO_B);
    await expect
      .poll(() => timeOn(page, AUDIO_B), { timeout: 5000, message: 'never wrapped' })
      .toBeLessThan(t0 + 1.0);
    expect(await timeOn(page, AUDIO_B)).toBeGreaterThan(t0 - 0.2);
    await page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].pause(), AUDIO_B);
  });

  // 65.4 Played from after the end, it runs on
  test('65.4 playback started after the loop end runs on', async ({ loadedPage: page }) => {
    await drawLoop(page, AUDIO_B, 0.3, 0.4);
    await clickRuler(page, AUDIO_B, 0.6);
    const { t1 } = await bandSeconds(page, AUDIO_B);
    const start = await timeOn(page, AUDIO_B);
    expect(start).toBeGreaterThan(t1);
    await page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].play(), AUDIO_B);
    await page.waitForTimeout(1200);
    expect(await timeOn(page, AUDIO_B)).toBeGreaterThan(start + 0.5);
    await page.evaluate((f) => (window as any)._listenTest.wavesurfers[f].pause(), AUDIO_B);
  });

  // 65.5 A press at an end moves that end only
  test('65.5 dragging from an end of the band moves that end only', async ({ loadedPage: page }) => {
    await drawLoop(page, AUDIO_B, 0.3, 0.4);
    const before = (await loop(page))!;
    const box = (await ruler(page, AUDIO_B).boundingBox())!;
    const b = (await band(page, AUDIO_B).boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(b.x + b.width - 1, y); // on the end tab
    await page.mouse.down();
    await page.mouse.move(b.x + b.width + 40, y, { steps: 6 });
    await page.mouse.up();
    const after = (await loop(page))!;
    expect(Math.abs(after.t0 - before.t0)).toBeLessThan(0.05);
    expect(after.t1).toBeGreaterThan(before.t1 + 1);
  });

  // 65.6 Loop an annotation with the card's button
  test('65.6 the card button loops its annotation, lights, and toggles', async ({ loadedPage: page }) => {
    await page.evaluate((f) => {
      const v = (window as any).__annotationV6;
      const id = v.state.createAnnotation({ label: 'Looped' });
      v.state.addRegion(id, f, 10, 14);
      v.state.setActiveAnnotation(id);
    }, AUDIO_A);
    const loopBtn = page.locator('.lh-v6-chip.active .lh-v6-chip-loop');
    await expect(loopBtn).toBeVisible();
    await loopBtn.click();
    await page.waitForTimeout(300);
    const s = await bandSeconds(page, AUDIO_A);
    expect(Math.abs(s.t0 - 10)).toBeLessThan(0.1);
    expect(Math.abs(s.t1 - 14)).toBeLessThan(0.1);
    // The button also plays it.
    expect(await page.evaluate(() => {
      const x = (window as any)._listenTest;
      return x.wavesurfers[x.currentAudioIx].isPlaying();
    })).toBe(true);
    await page.evaluate(() => {
      const x = (window as any)._listenTest;
      x.wavesurfers[x.currentAudioIx].pause();
    });

    // Lit while the loop is this annotation's; pressed again, the loop goes.
    await expect(loopBtn).toHaveClass(/lh-v6-chip-loop-on/);
    await loopBtn.click();
    expect(await loop(page)).toBeNull();
    await expect(page.locator('.lh-v6-chip-loop-on')).toHaveCount(0);

    // Looped again from the card.
    await loopBtn.click();
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const x = (window as any)._listenTest;
      x.wavesurfers[x.currentAudioIx].pause();
    });
    expect(await loop(page)).not.toBeNull();
    await expect(page.locator('.lh-v6-chip-loop-on')).toHaveCount(1);

    // Moving an end makes it no longer the annotation's loop: the button goes out.
    const box = (await ruler(page, AUDIO_A).boundingBox())!;
    const b = (await band(page, AUDIO_A).boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(b.x + b.width - 1, y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width + 30, y, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('.lh-v6-chip-loop-on')).toHaveCount(0);
  });

  // 65.8 Drawing or adjusting a loop puts the playhead at its start
  test('65.8 drawing a loop moves the playhead to its start', async ({ loadedPage: page }) => {
    await clickRuler(page, AUDIO_B, 0.1); // current = B, well before the loop
    await drawLoop(page, AUDIO_B, 0.5, 0.6);
    const { t0 } = await bandSeconds(page, AUDIO_B);
    expect(Math.abs((await timeOn(page, AUDIO_B)) - t0)).toBeLessThan(0.2);
  });

  // 65.9 The ruler is the loop's in annotation mode too
  test('65.9 in annotation mode, a drag on the ruler draws a loop, not a region', async ({ loadedPage: page }) => {
    await page.locator('.lh-v6-ribbon-new').click();
    await page.waitForSelector('body.lh-v6-edit-active');
    const regionsBefore = await page.evaluate(() => {
      const v = (window as any).__annotationV6;
      return v.state.getById(v.state.getActiveId())?.regions?.length ?? 0;
    });
    await drawLoop(page, AUDIO_B, 0.3, 0.4);
    expect(await loop(page)).not.toBeNull();
    const regionsAfter = await page.evaluate(() => {
      const v = (window as any).__annotationV6;
      return v.state.getById(v.state.getActiveId())?.regions?.length ?? 0;
    });
    expect(regionsAfter).toBe(regionsBefore);
  });

  // 65.7 Esc: the loop first, then the selection (the user, 2026-12-07)
  test('65.7 Esc clears the loop before a selected marker', async ({ loadedPage: page }) => {
    await drawLoop(page, AUDIO_B, 0.3, 0.4);
    await page.keyboard.press('m'); // places and selects a marker
    await expect(page.locator('.ws-marker.selected').first()).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await loop(page)).toBeNull();
    await expect(page.locator('.ws-marker.selected').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.ws-marker.selected')).toHaveCount(0);
  });

  // 65.13 The loop's start is a PageUp/PageDown stop (the user, 2026-12-07)
  test('65.13 PageDown and PageUp stop at the loop start, selecting nothing', async ({ loadedPage: page }) => {
    await drawLoop(page, AUDIO_B, 0.5, 0.6);
    const { t0 } = await bandSeconds(page, AUDIO_B);
    await clickRuler(page, AUDIO_B, 0.1); // before the loop
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    expect(Math.abs((await timeOn(page, AUDIO_B)) - t0)).toBeLessThan(0.1);
    await expect(page.locator('.ws-marker.selected')).toHaveCount(0);

    await clickRuler(page, AUDIO_B, 0.9); // after it
    await page.keyboard.press('PageUp');
    await page.waitForTimeout(300);
    expect(Math.abs((await timeOn(page, AUDIO_B)) - t0)).toBeLessThan(0.1);
    expect(await loop(page)).not.toBeNull(); // stepping there keeps the loop
  });

});
