import { test, expect, AUDIO_A } from '../support/fixtures';
import { loadLocalAlignment, waitForWaveformsReady } from '../support/helpers';
import type { Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// Section 61 — A bare Alt does not reach the browser (#42, 0.165.1)
// ---------------------------------------------------------------------------
// Firefox on Windows and Linux opens its menu bar when Alt is released alone,
// even with a mouse button held throughout (a tick drag freed from snapping).
// alt-key-guard.js prevents the default of the Alt key's own keydown and
// keyup on every page. The menu bar itself cannot be observed here (macOS has
// none, and Playwright drives the page, not the browser chrome), so these
// tests pin the mechanism: both events arrive default-prevented and still
// propagate, AltGr is untouched, and the main view's Alt numbering works.

/** Record, in the bubbling phase at the document, whether each key event
 *  arrived default-prevented. */
async function recordKeys(page: Page) {
  await page.evaluate(() => {
    const log: string[] = [];
    (window as any)._altLog = log;
    for (const type of ['keydown', 'keyup']) {
      document.addEventListener(type, (e) => {
        const k = e as KeyboardEvent;
        log.push(`${k.type}:${k.key}:${k.defaultPrevented}`);
      });
    }
  });
}

const altLog = (page: Page) => page.evaluate(() => (window as any)._altLog as string[]);

test.describe('61: a bare Alt does not open the browser menu bar', () => {
  test('61.1 landing page: Alt keydown and keyup arrive default-prevented', async ({ page }) => {
    await page.goto('/');
    await recordKeys(page);
    await page.keyboard.press('Alt');
    expect(await altLog(page)).toEqual(['keydown:Alt:true', 'keyup:Alt:true']);
  });

  test('61.2 listen view: Alt numbers the waveforms while held, and keydown and keyup are default-prevented, with a mouse button held too', async ({
    page,
  }) => {
    await loadLocalAlignment(page);
    await waitForWaveformsReady(page);
    await recordKeys(page);

    // The waveform numbering (listen.js) still sees the event; it needs a
    // current recording, which a click on its waveform makes.
    const wfA = page.locator(`#waveforms .waveform[data-ix="${AUDIO_A}"]`);
    await wfA.click({ position: { x: 10, y: 10 }, force: true });
    await page.keyboard.down('Alt');
    await expect(page.locator('.wf-alt-number').first()).toBeVisible();
    await page.keyboard.up('Alt');
    await expect(page.locator('.wf-alt-number')).toHaveCount(0);

    // Alt pressed and released while the left button is held (the drag case).
    const box = (await wfA.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.keyboard.press('Alt');
    await page.mouse.up();

    expect(await altLog(page)).toEqual([
      'keydown:Alt:true',
      'keyup:Alt:true',
      'keydown:Alt:true',
      'keyup:Alt:true',
    ]);
  });

  test('61.3 AltGr and other keys are left alone', async ({ page }) => {
    await page.goto('/');
    await recordKeys(page);
    await page.evaluate(() => {
      for (const key of ['AltGraph', 'a']) {
        for (const type of ['keydown', 'keyup']) {
          document.body.dispatchEvent(
            new KeyboardEvent(type, { key, bubbles: true, cancelable: true }),
          );
        }
      }
    });
    expect(await altLog(page)).toEqual([
      'keydown:AltGraph:false',
      'keyup:AltGraph:false',
      'keydown:a:false',
      'keyup:a:false',
    ]);
  });
});
