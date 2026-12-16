import { test, expect } from '../support/fixtures';
import { play, pause } from '../support/helpers';

// ---------------------------------------------------------------------------
// Section 8 — Drag Markers. (The marker-drag "Fix alignment" mode this section
// once covered was removed in 0.61.0, ruling B4; alignment correction is fix
// mode's, specs 41–43.)
// ---------------------------------------------------------------------------

test.describe('8. Drag Markers', () => {

  // Helper: place a marker at current position
  async function placeMarker(page: import('@playwright/test').Page) {
    await page.keyboard.press('m');
    await page.waitForTimeout(200);
  }

  /** A placed marker on a visible waveform, with its centre point. */
  async function firstMarker(page: import('@playwright/test').Page) {
    const marker = page.locator('#waveforms .waveform .ws-marker[data-align-ix]').first();
    await expect(marker).toBeVisible();
    const box = (await marker.boundingBox())!;
    return { marker, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  /** Play briefly and place a marker, then return it. */
  async function placedMarker(page: import('@playwright/test').Page) {
    await play(page);
    await page.waitForTimeout(500);
    await pause(page);
    await placeMarker(page);
    return firstMarker(page);
  }

  // 8.1 Markers are always draggable (ruling D4, 2026-12-06)
  test('8.1 markers are always draggable; the Drag Markers checkbox is gone', async ({ loadedPage: page }) => {
    await placedMarker(page);
    expect(await page.locator('.ws-marker.draggable').count()).toBeGreaterThan(0);
    await expect(page.locator('#drag-markers-cb, #drag-marker-fieldset')).toHaveCount(0);
    // The legacy "Fix alignment" drag mode, its range fieldset, and the
    // per-waveform correction overlay are gone (0.61.0, ruling B4).
    await expect(page.locator('#drag-mode-fix, #radius-fieldset, .align-correction-overlay')).toHaveCount(0);
  });

  // 8.2 Drag a marker: ghost + shift label while dragging, toast after
  test('8.2 dragging a marker shows a ghost and the shift, then a toast', async ({ loadedPage: page }) => {
    const { marker, x, y } = await placedMarker(page);
    const before = await marker.getAttribute('data-align-ix');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 30, y, { steps: 6 });
    await page.mouse.move(x + 60, y, { steps: 6 });
    await expect(page.locator('.ws-marker-ghost')).toHaveCount(1);
    await expect(page.locator('.ws-marker-shift')).toHaveText(/^\+\d+\.\d\d s$/);
    await page.mouse.up();
    await expect(page.locator('.ws-marker-ghost, .ws-marker-shift')).toHaveCount(0);
    const after = await page.locator('#waveforms .waveform .ws-marker[data-align-ix]').first().getAttribute('data-align-ix');
    expect(Number(after)).toBeGreaterThan(Number(before));
    await expect(page.locator('#marker-toast')).toHaveClass(/marker-toast-show/);
    await expect(page.locator('#marker-toast')).toContainText(/Marker moved \+\d+\.\d\d s/);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: move marker');
  });

  // 8.2b Under the threshold, a press is a click: nothing moves
  test('8.2b a wobble under 5 px is a click, not a move', async ({ loadedPage: page }) => {
    const { marker, x, y } = await placedMarker(page);
    const before = await marker.getAttribute('data-align-ix');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 3, y, { steps: 3 });
    await page.mouse.up();
    expect(await page.locator('#waveforms .waveform .ws-marker[data-align-ix]').first().getAttribute('data-align-ix')).toBe(before);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: add marker');
    await expect(page.locator('#marker-toast.marker-toast-show')).toHaveCount(0);
  });

  // 8.2c Esc cancels a drag in progress
  test('8.2c Esc cancels a drag and records nothing', async ({ loadedPage: page }) => {
    const { marker, x, y } = await placedMarker(page);
    const before = await marker.getAttribute('data-align-ix');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, { steps: 8 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await page.locator('#waveforms .waveform .ws-marker[data-align-ix]').first().getAttribute('data-align-ix')).toBe(before);
    await expect(page.locator('.ws-marker-ghost, .ws-marker-shift')).toHaveCount(0);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: add marker');
  });

  // 8.2d The toast's Undo puts the marker back
  test("8.2d the toast's Undo puts the marker back", async ({ loadedPage: page }) => {
    const { marker, x, y } = await placedMarker(page);
    const before = await marker.getAttribute('data-align-ix');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, { steps: 8 });
    await page.mouse.up();
    await page.locator('#marker-toast button').click();
    expect(await page.locator('#waveforms .waveform .ws-marker[data-align-ix]').first().getAttribute('data-align-ix')).toBe(before);
    await expect(page.locator('#marker-toast.marker-toast-show')).toHaveCount(0);
  });

  // 8.7 Revert: not a listening control (ruling D3, 2026-12-06)
  test('8.7 revert is disabled until edits are made and hidden in listen mode', async ({ loadedPage: page }) => {
    const revertBtn = page.locator('#revert-all-btn');
    await expect(revertBtn).toBeDisabled();
    await expect(revertBtn).toBeHidden();
  });

  // 8.7b Revert lives in the correction chooser
  test('8.7b the correction chooser offers Revert, disabled while nothing changed', async ({ loadedPage: page }) => {
    const open = page.locator('#fix-chooser-open');
    await expect(open).toBeVisible();
    await open.click();
    const revert = page.locator('#fix-chooser-revert');
    await expect(revert).toBeVisible();
    await expect(revert).toHaveText('Revert to the alignment as loaded…');
    await expect(revert).toBeDisabled();
  });

  // 8.8 Undo/redo buttons start disabled
  test('8.8 undo and redo buttons start disabled', async ({ loadedPage: page }) => {
    await expect(page.locator('#undo-btn')).toBeDisabled();
    await expect(page.locator('#redo-btn')).toBeDisabled();
  });

  // 8.8b Undo becomes enabled after adding a marker
  test('8.8b undo becomes enabled after adding a marker', async ({ loadedPage: page }) => {
    await play(page);
    await page.waitForTimeout(500);
    await pause(page);
    await placeMarker(page);

    await expect(page.locator('#undo-btn')).toBeEnabled();
  });

});
