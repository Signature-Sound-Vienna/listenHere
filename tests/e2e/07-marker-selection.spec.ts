import { test, expect, AUDIO_A, AUDIO_B } from '../support/fixtures';
import { play, pause, waitForWaveformWidthSettled } from '../support/helpers';
import { type Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// Section 7 — Markers: the selection and its navigation.
// Close-listening mode was removed on 2026-12-06 (ruling D1): a marker or an
// annotation region start is SELECTED (click, PageUp/PageDown, a card click);
// Delete, Shift+arrows, and the Mark button act on the selected marker; one
// option, "Compare from marker", keeps the restart.
// A card click plays once (L1): it never loops.
// ---------------------------------------------------------------------------

// --- Helpers ----------------------------------------------------------------

/** Current playback time on the active waveform. */
const playhead = (page: Page) =>
  page.evaluate(() => {
    const t = (window as any)._listenTest;
    return t.wavesurfers[t.currentAudioIx]?.getCurrentTime() ?? 0;
  });

/**
 * The inline left-border the selection indicator paints on the active
 * annotation's region (empty string when that region is not selected).
 */
const regionBorder = (page: Page) =>
  page.evaluate((file) => {
    const v = (window as any).__annotationV6;
    const ann = v.state.getById(v.state.getActiveId());
    const plugin = v.waveformViews[file]?.regions;
    const r = plugin?.getRegions().find((x: any) => x._v6Meta && x._v6Meta.annId === ann.id);
    return r ? r.element.style.borderLeft : null;
  }, AUDIO_A);

/** Skip to the start, then wait for the playhead to actually arrive there.
 *  (The other sleeps in this file are deliberate: "play, then let the playhead
 *  travel for N ms" is the thing under test, not a wait for a settled state.) */
async function skipBackToStart(page: Page) {
  await page.evaluate(() => (document.getElementById('skip-back') as HTMLElement)?.click());
  await expect.poll(() => playhead(page), { timeout: 10_000 }).toBeLessThan(0.1);
}

/**
 * Create a fresh annotation and draw one region on AUDIO_A, then close the
 * editor drawer (the annotation stays active). Returns the region's start time
 * on AUDIO_A as recorded in V6 state.
 */
async function newAnnotationWithRegion(
  page: Page,
  span: { from: number; to: number } = { from: 0.3, to: 0.5 },
): Promise<number> {
  const wfA = page.locator(`#waveforms .waveform[data-ix="${AUDIO_A}"]`);
  await wfA.click({ position: { x: 10, y: 10 }, force: true });
  await page.waitForTimeout(150);
  await page.locator('.lh-v6-ribbon-new').click();
  await page.waitForSelector('body.lh-v6-edit-active');
  // The class lands on frame 0 of the drawer's 200ms padding-right animation,
  // which narrows this pane from 1047px to 667px. Measuring the box before that
  // settles makes the drag land on load-dependent pixels — which is what turned
  // the region overlap below into an intermittent failure rather than an
  // obvious one.
  await waitForWaveformWidthSettled(page, AUDIO_A);
  // Drag across `span` of the waveform to draw a region. Callers that draw a
  // SECOND region on this waveform must pass a span clear of the first one:
  // regions are drag/resize-enabled while their annotation is being edited, so
  // a pointerdown inside an existing region is claimed by that region and
  // never starts a new drag-selection — the gesture is swallowed and no region
  // is created. That overlap was the mechanism behind the 7.16 flake.
  const box = (await wfA.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * span.from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * span.to, y, { steps: 12 });
  await page.mouse.up();
  // Arrival, not a duration: wait for the drawn region to reach V6 state rather
  // than sleeping and hoping. Also turns a lost gesture into a legible timeout
  // instead of a "target is undefined" TypeError one line further down.
  await expect
    .poll(
      () =>
        page.evaluate((file) => {
          const v = (window as any).__annotationV6;
          const ann = v.state.getById(v.state.getActiveId());
          const rid = ann?.regions?.[0]?.id;
          const target = (ann?.targets ?? []).find((t: any) => t.file === file);
          return !!(rid && target?.regionTimes?.[rid]);
        }, AUDIO_A),
      { message: 'drag-drawn region never reached V6 state' },
    )
    .toBe(true);
  const start = await page.evaluate((file) => {
    const v = (window as any).__annotationV6;
    const ann = v.state.getById(v.state.getActiveId());
    const target = ann.targets.find((t: any) => t.file === file);
    return target.regionTimes[ann.regions[0].id].start;
  }, AUDIO_A);
  // Close the editor drawer; the annotation remains active. Closing runs the
  // same 200ms animation in reverse, so settle again before the caller (or the
  // next call) measures anything.
  await page.locator('#v6-annotation-drawer-btn').click();
  await waitForWaveformWidthSettled(page, AUDIO_A);
  return start;
}

/**
 * As newAnnotationWithRegion, but then overrides the region to a short, known
 * [start, end] span on AUDIO_A so playback reaches the loop point quickly.
 */
async function newAnnotationWithShortRegion(page: Page, start = 1.0, end = 2.5) {
  await newAnnotationWithRegion(page);
  await page.evaluate(
    ({ file, s, e }) => {
      const v = (window as any).__annotationV6;
      const id = v.state.getActiveId();
      const rid = v.state.getById(id).regions[0].id;
      v.state.updateRegionTime(id, file, rid, { start: s, end: e });
    },
    { file: AUDIO_A, s: start, e: end },
  );
  return { start, end };
}

/** Current playback time on the active waveform (terse, for loop assertions). */
const ct = (page: Page) =>
  page.evaluate(() => {
    const t = (window as any)._listenTest;
    return t.wavesurfers[t.currentAudioIx].getCurrentTime();
  });

/** Force the active waveform's playhead to a given time. */
const seekTo = (page: Page, time: number) =>
  page.evaluate((s) => {
    const t = (window as any)._listenTest;
    t.wavesurfers[t.currentAudioIx].setTime(s);
  }, time);

/** The currently-active waveform index (filename). */
const currentIx = (page: Page) =>
  page.evaluate(() => (window as any)._listenTest.currentAudioIx);

/** How many marker elements carry the selected look. */
const selectedCount = (page: Page) => page.locator('.ws-marker.selected').count();

/** Turn "Compare from marker" on. */
const restartOn = (page: Page) => page.locator('#restart-at-marker-cb').check({ force: true });

test.describe('7. Markers: selection and navigation', () => {

  async function placeMarker(page: Page) {
    await page.keyboard.press('m');
    await page.waitForTimeout(200);
  }

  /** Play briefly, pause, and place a marker; returns the playhead time there. */
  async function markHere(page: Page) {
    await play(page);
    await page.waitForTimeout(500);
    await pause(page);
    await placeMarker(page);
    return playhead(page);
  }

  /** Centre point of the first visible user marker. */
  async function markerPoint(page: Page) {
    const m = page.locator('#waveforms .waveform .ws-marker[data-align-ix]').first();
    await expect(m).toBeVisible();
    const b = (await m.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }

  // 7.1 A new marker is selected; Esc clears; a click selects and seeks
  test('7.1 a placed marker is selected; Esc deselects; clicking it selects and seeks', async ({ loadedPage: page }) => {
    const tMark = await markHere(page);
    expect(await selectedCount(page)).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(page.locator('.ws-marker.selected')).toHaveCount(0);

    // Move away, then click the marker: selected again, playhead at the marker.
    await page.evaluate(() => (document.getElementById('seek-fwd') as HTMLElement).click());
    await page.waitForTimeout(200);
    expect(await playhead(page)).toBeGreaterThan(tMark + 5);
    const { x, y } = await markerPoint(page);
    await page.mouse.click(x, y);
    await page.waitForTimeout(200);
    expect(await selectedCount(page)).toBeGreaterThan(0);
    expect(Math.abs((await playhead(page)) - tMark)).toBeLessThan(0.3);
  });

  // 7.2 The mode and its controls are gone; the option starts off
  test('7.2 no close-listening mode: no checkbox, C does nothing, the restart option is off', async ({ loadedPage: page }) => {
    await expect(page.locator('#close-listening-cb')).toHaveCount(0);
    await expect(page.locator('#restart-at-marker-cb')).not.toBeChecked();
    await markHere(page);
    await page.keyboard.press('Escape');
    const t0 = await playhead(page);
    await page.keyboard.press('c');
    await page.waitForTimeout(200);
    await expect(page.locator('.ws-marker.selected')).toHaveCount(0);
    expect(Math.abs((await playhead(page)) - t0)).toBeLessThan(0.1);
  });

  // 7.3 PageDown / PageUp step between markers; arrows always seek
  test('7.3 PageDown and PageUp step between markers; ArrowRight seeks', async ({ loadedPage: page }) => {
    await markHere(page);
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => (document.getElementById('seek-fwd') as HTMLElement).click());
    }
    await page.waitForTimeout(200);
    await placeMarker(page);
    await skipBackToStart(page);

    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    const t1 = await playhead(page);
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    const t2 = await playhead(page);
    expect(t2 - t1).toBeGreaterThan(5);
    expect(await selectedCount(page)).toBeGreaterThan(0);

    // ArrowRight seeks 10 s, it does not hunt for a marker.
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    expect(Math.abs((await playhead(page)) - (t2 + 10))).toBeLessThan(0.5);

    await page.keyboard.press('PageUp');
    await page.waitForTimeout(300);
    expect(Math.abs((await playhead(page)) - t2)).toBeLessThan(0.3);
  });

  // 7.4 Shift+arrows nudge the selected marker only while parked at it
  test('7.4 Shift+ArrowRight nudges the selected marker when parked at it, else seeks', async ({ loadedPage: page }) => {
    await markHere(page);
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForTimeout(300);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: move marker');

    // Move away (still selected, but not parked): Shift+ArrowRight seeks 5 s.
    await page.evaluate(() => (document.getElementById('seek-fwd') as HTMLElement).click());
    await page.waitForTimeout(200);
    const t0 = await playhead(page);
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForTimeout(300);
    expect(Math.abs((await playhead(page)) - (t0 + 5))).toBeLessThan(0.5);
  });

  // 7.5 The Mark button keeps its remove mode (the user's ruling, 2026-12-06)
  test('7.5 the Mark button removes the selected marker when paused at it', async ({ loadedPage: page }) => {
    await markHere(page);
    const mark = page.locator('#mark');
    await expect(mark).toHaveAttribute('data-mode', 'remove');
    const before = await page.locator('.ws-marker[data-align-ix]').count();
    await mark.click();
    await page.waitForTimeout(200);
    expect(await page.locator('.ws-marker[data-align-ix]').count()).toBeLessThan(before);
    await expect(mark).toHaveAttribute('data-mode', 'place');
  });

  // 7.6 M on an existing marker selects it rather than stacking a duplicate
  test('7.6 M where a marker already is selects it instead of adding another', async ({ loadedPage: page }) => {
    await markHere(page);
    const before = await page.locator('.ws-marker[data-align-ix]').count();
    await page.keyboard.press('Escape');
    await placeMarker(page);
    expect(await page.locator('.ws-marker[data-align-ix]').count()).toBe(before);
    expect(await selectedCount(page)).toBeGreaterThan(0);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: add marker');
  });

  // 7.7 Delete removes the selected marker; nothing stays selected
  test('7.7 Delete removes the selected marker, and a second Delete removes nothing', async ({ loadedPage: page }) => {
    await markHere(page);
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => (document.getElementById('seek-fwd') as HTMLElement).click());
    }
    await page.waitForTimeout(200);
    await placeMarker(page);
    const before = await page.locator('.ws-marker[data-align-ix]').count();

    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);
    const afterOne = await page.locator('.ws-marker[data-align-ix]').count();
    expect(afterOne).toBeLessThan(before);
    await expect(page.locator('.ws-marker.selected')).toHaveCount(0);

    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);
    expect(await page.locator('.ws-marker[data-align-ix]').count()).toBe(afterOne);
  });

  // 7.8 Undo marker deletion; the restored marker comes back selected
  test('7.8 Ctrl+Z undoes marker deletion and selects the restored marker', async ({ loadedPage: page }) => {
    await markHere(page);
    const before = await page.locator('.ws-marker[data-align-ix]').count();
    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);
    expect(await page.locator('.ws-marker[data-align-ix]').count()).toBeLessThan(before);

    await page.keyboard.press('Control+z');
    await page.waitForTimeout(300);
    expect(await page.locator('.ws-marker[data-align-ix]').count()).toBe(before);
    expect(await selectedCount(page)).toBeGreaterThan(0);
  });

  // 7.9 Undo marker addition
  test('7.9 Ctrl+Z undoes marker addition', async ({ loadedPage: page }) => {
    const before = await page.locator('.ws-marker').count();
    await markHere(page);
    expect(await page.locator('.ws-marker').count()).toBeGreaterThan(before);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(300);
    expect(await page.locator('.ws-marker').count()).toBe(before);
  });

  // 7.10 PageDown selects a region start (border + seek)
  test('7.10 PageDown selects an annotation region start (border + seek)', async ({ loadedPage: page }) => {
    const regionStart = await newAnnotationWithRegion(page);
    await skipBackToStart(page);
    expect(await regionBorder(page)).toBe('');

    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    expect(await regionBorder(page)).toMatch(/2px solid/);
    expect(Math.abs((await playhead(page)) - regionStart)).toBeLessThan(1.0);
  });

  // 7.11 A region start is a stop alongside markers
  test('7.11 PageDown steps from a marker to a region start', async ({ loadedPage: page }) => {
    const regionStart = await newAnnotationWithRegion(page);
    await skipBackToStart(page);
    await placeMarker(page); // selected, at the start
    expect(await regionBorder(page)).toBe('');

    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    expect(Math.abs((await playhead(page)) - regionStart)).toBeLessThan(1.0);
    expect(await regionBorder(page)).toMatch(/2px solid/);
  });

  // 7.12 Esc clears a region-start selection and leaves the playhead put
  test('7.12 Esc clears a selected region start without moving the playhead', async ({ loadedPage: page }) => {
    await newAnnotationWithRegion(page);
    await skipBackToStart(page);
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    const tBefore = await playhead(page);
    expect(tBefore).toBeGreaterThan(1);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    expect(Math.abs((await playhead(page)) - tBefore)).toBeLessThan(0.5);
    expect(await regionBorder(page)).toBe('');
  });

  // 7.13 Clicking a card plays from its first region; no per-card play buttons
  test('7.13 clicking an annotation card plays from its first region', async ({ loadedPage: page }) => {
    const { start } = await newAnnotationWithShortRegion(page);
    expect(await page.locator('.lh-v6-chip-play').count()).toBe(0);

    await page.locator('.lh-v6-chip').first().click();
    await page.waitForTimeout(400);
    const t = await ct(page);
    const playing = await page.evaluate(() => {
      const x = (window as any)._listenTest;
      return x.wavesurfers[x.currentAudioIx].isPlaying();
    });
    expect(playing).toBe(true);
    expect(t).toBeGreaterThan(start - 0.2);
    expect(t).toBeLessThan(start + 1.0);
    // The card's region start is now the selection.
    expect(await regionBorder(page)).toMatch(/2px solid/);
  });

  // 7.14 A card click plays once: playback runs on past the region end (L1)
  test('7.14 a card click plays once: playback continues past the region end', async ({ loadedPage: page }) => {
    const { end } = await newAnnotationWithShortRegion(page);
    await page.locator('.lh-v6-chip').first().click();
    await page.waitForTimeout(300);
    await seekTo(page, end - 0.1);
    await page.waitForTimeout(700);
    expect(await ct(page)).toBeGreaterThan(end);
  });

  // 7.15 What used to switch the loop on silently no longer does
  test('7.15 clicking a marker first does not make a card loop, nor does the restart option', async ({ loadedPage: page }) => {
    const { end } = await newAnnotationWithShortRegion(page);
    await skipBackToStart(page);
    await placeMarker(page);
    const { x, y } = await markerPoint(page);
    await page.mouse.click(x, y); // once entered close listening, silently
    await restartOn(page);
    await page.locator('.lh-v6-chip').first().click();
    await page.waitForTimeout(300);
    await seekTo(page, end - 0.1);
    await page.waitForTimeout(700);
    expect(await ct(page)).toBeGreaterThan(end);
  });

  // 7.16 Every annotation's region starts are stops, not just the active one's
  test('7.16 a non-active annotation region start is a navigable stop', async ({ loadedPage: page }) => {
    await newAnnotationWithRegion(page, { from: 0.30, to: 0.45 }); // ann1
    await newAnnotationWithRegion(page, { from: 0.55, to: 0.70 }); // ann2 (active)
    const { ann1Start, ann2Start } = await page.evaluate((file) => {
      const v = (window as any).__annotationV6;
      const [a1, a2] = v.state.getAll();
      v.state.updateRegionTime(a1.id, file, a1.regions[0].id, { start: 1.0, end: 2.0 });
      v.state.updateRegionTime(a2.id, file, a2.regions[0].id, { start: 3.0, end: 4.0 });
      v.state.setActiveAnnotation(a2.id);
      return { ann1Start: 1.0, ann2Start: 3.0 };
    }, AUDIO_A);

    await skipBackToStart(page);
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    expect(Math.abs((await playhead(page)) - ann1Start)).toBeLessThan(1.0);

    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    expect(Math.abs((await playhead(page)) - ann2Start)).toBeLessThan(1.0);
  });

  // 7.17 Annotation cards highlight while a region of theirs plays
  test('7.17 annotation cards highlight while their region plays', async ({ loadedPage: page }) => {
    await newAnnotationWithShortRegion(page, 1.0, 2.5);
    const chip = page.locator('.lh-v6-chip').first();
    expect(await chip.evaluate((el) => el.classList.contains('playing'))).toBe(false);
    await chip.click();
    await page.waitForTimeout(400);
    expect(await chip.evaluate((el) => el.classList.contains('playing'))).toBe(true);
    expect(await chip.evaluate((el) => el.classList.contains('active'))).toBe(true);
    await pause(page);
    await page.waitForTimeout(250);
    expect(await chip.evaluate((el) => el.classList.contains('playing'))).toBe(false);
  });

  /** One annotation region: AUDIO_A 3–8 s and, unless `onlyA`, AUDIO_B 1–5 s. */
  async function regionOnAB(page: Page, onlyA = false) {
    await newAnnotationWithRegion(page);
    await page.evaluate(
      ({ a, b, onlyA }) => {
        const v = (window as any).__annotationV6;
        const id = v.state.getActiveId();
        const rid = v.state.getById(id).regions[0].id;
        v.state.updateRegionTime(id, a, rid, { start: 3.0, end: 8.0 });
        if (!onlyA) v.state.addTarget(id, b, { regionTimes: { [rid]: { start: 1.0, end: 5.0 } } });
      },
      { a: AUDIO_A, b: AUDIO_B, onlyA },
    );
  }

  // 7.18 With the option on, switching restarts at the equivalent region start
  test('7.18 with the restart option, switching restarts at the equivalent region start', async ({ loadedPage: page }) => {
    await regionOnAB(page);
    await restartOn(page);
    await skipBackToStart(page);
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    expect(await regionBorder(page)).toMatch(/2px solid/);
    await seekTo(page, 6.0);
    await page.waitForTimeout(100);

    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(300);
    expect(await currentIx(page)).toBe(AUDIO_B);
    expect(Math.abs((await playhead(page)) - 1.0)).toBeLessThan(0.5);
  });

  // 7.18b Without the option (the default), switching carries the playhead
  test('7.18b without the restart option, switching carries the playhead', async ({ loadedPage: page }) => {
    await regionOnAB(page);
    await skipBackToStart(page);
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    await seekTo(page, 6.0);
    await page.waitForTimeout(100);

    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(300);
    expect(await currentIx(page)).toBe(AUDIO_B);
    expect(await playhead(page)).toBeGreaterThan(3.0);
  });

  // 7.19 With the option, a region absent on the new waveform carries the playhead
  test('7.19 switching carries the playhead when the region is absent on the new waveform', async ({ loadedPage: page }) => {
    await regionOnAB(page, true);
    await restartOn(page);
    await skipBackToStart(page);
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(300);
    await seekTo(page, 6.0);
    await page.waitForTimeout(100);

    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(300);
    expect(await currentIx(page)).toBe(AUDIO_B);
    expect(await playhead(page)).toBeGreaterThan(3.0);
  });

  // 7.20 With the option, switching restarts at a selected marker
  test('7.20 with the restart option, switching restarts at the selected marker', async ({ loadedPage: page }) => {
    await restartOn(page);
    await markHere(page); // selected, ~0.5 s
    await page.evaluate(() => (document.getElementById('seek-fwd') as HTMLElement).click());
    await page.waitForTimeout(200);

    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(300);
    // Restarted at the marker's own time on the new waveform (recordings have
    // different lead-ins, so compare with where the marker is drawn there).
    const { t, markerT } = await page.evaluate(() => {
      const x = (window as any)._listenTest;
      const file = x.currentAudioIx;
      const el = document.querySelector(
        `#waveforms .waveform[data-ix="${CSS.escape(file)}"] .ws-marker.selected`,
      ) as HTMLElement | null;
      return { t: x.wavesurfers[file].getCurrentTime(), markerT: Number(el?.dataset.time) };
    });
    expect(Number.isFinite(markerT)).toBe(true);
    expect(Math.abs(t - markerT)).toBeLessThan(0.3);
  });

  // 7.21 Letters by character: AZERTY's M key places a marker, its comma key does not
  test('7.21 M is read by the character typed, not the key position', async ({ loadedPage: page }) => {
    await play(page);
    await page.waitForTimeout(500);
    await pause(page);
    const count = () => page.locator('.ws-marker[data-align-ix]').count();
    const before = await count();
    const press = (key: string, code: string) =>
      page.evaluate(({ key, code }) => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }));
      }, { key, code });
    await press(',', 'KeyM'); // AZERTY: the US-M position types a comma
    await page.waitForTimeout(200);
    expect(await count()).toBe(before);
    await press('m', 'Semicolon'); // AZERTY: M sits on the US-semicolon position
    await page.waitForTimeout(200);
    expect(await count()).toBeGreaterThan(before);
  });

});
