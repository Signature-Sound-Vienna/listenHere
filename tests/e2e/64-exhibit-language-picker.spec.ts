import { test, expect, type Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// 64. The visitor's language picker (?langPicker=globe, 0.138.0; i18n design
//     §4, P2, and step M8; user 2026-11-30).
//
//   * Off by default: the exhibit's language is fixed by staff (P0).
//   * A globe per half lists the OFFERED languages by their own names, each
//     tagged with its own `lang`: the published ones, and the drafts under
//     ?i18nDrafts=1. Fewer than two to offer, no globe — German is a draft
//     today, so without the flag there is nothing to pick.
//   * A choice says THAT half again in the language (relanguage): its labels,
//     its annotation text, its explorer card — at the year it showed — and the
//     band copy facing it. The other half is untouched, and so is the listening
//     state.
//   * The attract sweep returns every half to its configured language.
// ---------------------------------------------------------------------------

const PICKER = 'debug=1&langPicker=globe&i18nDrafts=1';

// The kiosk's portrait screen. At Playwright's 1280×720 the middle band lies
// over both toolbars (the audience switch's too), so no toolbar tap lands there.
async function boot(page: Page, qs: string) {
  await page.setViewportSize({ width: 1080, height: 1920 });
  await page.goto(`/exhibit?${qs}`);
  const ok = await page.evaluate(() => (window as any)._exhibitTest.ready);
  expect(ok, 'exhibit boot promise resolved falsy — see console for the error').toBe(true);
}

const half = (page: Page, i: number) => page.locator(`.vp[data-viewport="${i}"]`);

/** The picker tap: the globe, then a language by its endonym. */
async function pick(page: Page, i: number, endonym: string) {
  await half(page, i).locator('.lang-globe').click();
  await half(page, i).locator('.lang-option', { hasText: endonym }).click();
}

test.describe('64. Exhibit language picker', () => {
  // 64.1 Off unless asked for, and hidden while there is only one language to offer.
  test('64.1 the globe appears only with ?langPicker=globe and two languages to offer', async ({ page }) => {
    await boot(page, 'debug=1');
    await expect(page.locator('.lang-globe')).toHaveCount(0);
    await boot(page, 'debug=1&langPicker=globe');
    await expect(page.locator('.lang-globe')).toHaveCount(0); // German is a draft
    await boot(page, PICKER);
    await expect(page.locator('.lang-globe')).toHaveCount(2);
    const options = half(page, 0).locator('.lang-option');
    await expect(options).toHaveText(['English', 'Deutsch']);
    expect(await options.evaluateAll((els) => els.map((e) => e.getAttribute('lang')))).toEqual(['en', 'de']);
    await expect(half(page, 0).locator('.lang-menu')).toBeHidden();
    await half(page, 0).locator('.lang-globe').click();
    await expect(half(page, 0).locator('.lang-menu')).toBeVisible();
    await expect(half(page, 0).locator('.lang-option[data-lang="en"]')).toHaveAttribute('aria-checked', 'true');
    // A tap anywhere else closes it, and changes nothing.
    await half(page, 1).locator('.audience-switch').click({ position: { x: 2, y: 2 } });
    await expect(half(page, 0).locator('.lang-menu')).toBeHidden();
    expect(await page.evaluate(() => (window as any)._exhibitTest.language(0))).toBe('en');
  });

  // 64.2 A choice changes that half, and only that half.
  test('64.2 picking Deutsch says the near half in German and leaves the far half English', async ({ page }) => {
    await boot(page, `${PICKER}&explorers=zone`);
    await pick(page, 0, 'Deutsch');
    await expect(half(page, 0).locator('.lang-menu')).toBeHidden();
    await expect(half(page, 0)).toHaveAttribute('lang', 'de');
    await expect(half(page, 1)).toHaveAttribute('lang', 'en');
    await expect(half(page, 0).locator('.audience-switch')).toContainText('Erwachsene');
    await expect(half(page, 0).locator('.vp-zone')).toContainText('Nach Jahr');
    await expect(half(page, 0).locator('.lang-globe')).toHaveAttribute('aria-label', 'Sprache wählen');
    await expect(half(page, 0).locator('.ann-detail')).toHaveText('Tippen Sie auf eine Aufnahme, um sie zu hören');
    await expect(half(page, 1).locator('.audience-switch')).toContainText('Adults');
    await expect(half(page, 1).locator('.vp-zone')).toContainText('By year');
    await expect(half(page, 1).locator('.lang-globe')).toHaveAttribute('aria-label', 'Choose a language');
    // …and back again.
    await pick(page, 0, 'English');
    await expect(half(page, 0)).toHaveAttribute('lang', 'en');
    await expect(half(page, 0).locator('.audience-switch')).toContainText('Adults');
  });

  // 64.3 The explorer is rebuilt in the new language, at the year it showed.
  test('64.3 an open year card stays open on its year and is said again in German', async ({ page }) => {
    await boot(page, `${PICKER}&explorers=zone`);
    await page.evaluate(() => (window as any)._exhibitTest.setView(0, 'years', { year: 1987 }));
    const card = half(page, 0).locator('.vp-card[data-view="years"]');
    await expect(card.locator('.yv-date')).toHaveText('1 January 1987');
    await page.evaluate(() => (window as any)._exhibitTest.setLanguage(0, 'de'));
    await expect(card).toBeVisible();
    await expect(card.locator('.yv-date')).toHaveText('1. Jänner 1987');
    expect(await page.evaluate(() => (window as any)._exhibitTest.yearsView(0).year)).toBe(1987);
    expect(await page.evaluate(() => (window as any)._exhibitTest.zone(0).card)).toBe('years');
    await expect(half(page, 0).locator('.vp-card[data-view="years"]')).toHaveCount(1); // rebuilt, not duplicated
  });

  // 64.4 Mirrored, the band copy facing a half follows it; the piece title is
  // tagged with the language it is actually in (German since M5, 0.140.0: the
  // Fledermaus title is a draft, and PICKER shows drafts).
  test('64.4 mirrored, the band copy facing the far half takes its language', async ({ page }) => {
    await boot(page, `${PICKER}&bandOrientation=mirrored`);
    await pick(page, 1, 'Deutsch');
    const clusters = page.locator('.mb-cluster');
    await expect(clusters.nth(0)).toHaveAttribute('lang', 'en');
    await expect(clusters.nth(1)).toHaveAttribute('lang', 'de');
    await expect(clusters.nth(0).locator('.mb-piece-title')).toHaveAttribute('lang', 'en');
    await expect(clusters.nth(1).locator('.mb-piece-title')).toHaveAttribute('lang', 'de');
  });

  // 64.5 A running tour ends: its words were laid out in the old language.
  test('64.5 a tour in progress ends when its half changes language', async ({ page }) => {
    await boot(page, `${PICKER}&tour=buttons`);
    await half(page, 0).locator('.vp-help').click();
    await expect(half(page, 0).locator('.tour-layer')).toHaveCount(1);
    await pick(page, 0, 'Deutsch');
    await expect(half(page, 0).locator('.tour-layer')).toHaveCount(0);
    await expect(half(page, 0).locator('.vp-help')).toHaveAttribute('aria-label', 'Wie funktioniert das?');
  });

  // 64.6 The attract sweep hands the table to the next visitor in the
  // configured languages, menus closed.
  test('64.6 the attract sweep returns each half to its configured language', async ({ page }) => {
    await boot(page, `${PICKER}&languages=en,de&attractAfterIdleMs=600000&explorers=zone`);
    await pick(page, 0, 'Deutsch');
    await pick(page, 1, 'English');
    await half(page, 1).locator('.lang-globe').click(); // left open
    expect(await page.evaluate(() => [0, 1].map((i) => (window as any)._exhibitTest.language(i)))).toEqual(['de', 'en']);
    await page.evaluate(() => (window as any)._exhibitTest.attract.force());
    await expect(half(page, 0)).toHaveAttribute('lang', 'en');
    await expect(half(page, 1)).toHaveAttribute('lang', 'de');
    await expect(half(page, 0).locator('.audience-switch')).toContainText('Adults');
    await expect(half(page, 1).locator('.audience-switch')).toContainText('Erwachsene');
    await expect(page.locator('.lang-menu:visible')).toHaveCount(0);
  });
});
