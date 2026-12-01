import { test, expect, type Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// 63. Exhibit i18n groundwork (design-2026-11-28-exhibit-i18n.md, steps M0, M1,
//     M3, and the drafts flag; scope (b), user 2026-11-30).
//
//   * M0: each half carries `lang` and `dir` (the attract copies: 47.12).
//   * M1: the language registry (content/i18n/languages.json, compiled to
//     data/i18n/languages.js) is the only list of languages: the study panel's
//     rows and the year card's date locale read it.
//   * M3: the interface translations live in content/i18n/<lang>/ui.md and reach
//     the page as data/i18n/ui.js. The German the exhibit showed before M3 (12
//     strings, then in strings.js) must come out of the sheets unchanged.
//   * Drafts: unreviewed translations show only with ?i18nDrafts=1 (staff);
//     without it a German half shows exactly what it showed before.
//
// Nothing here changes the default: both halves English (spec 35 and friends pin
// that with their English literals).
// ---------------------------------------------------------------------------

async function boot(page: Page, qs: string) {
  await page.goto(`/exhibit?${qs}`);
  const ok = await page.evaluate(() => (window as any)._exhibitTest.ready);
  expect(ok, 'exhibit boot promise resolved falsy — see console for the error').toBe(true);
}

/** strings.js, the same module instance the exhibit uses (one URL, one module). */
async function strings<T>(page: Page, fn: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    async ({ fn, args }) => {
      const m: any = await import('/static/exhibit/strings.js');
      return m[fn](...args);
    },
    { fn, args },
  );
}

// The German shown before M3, verbatim from strings.js at 3839e7b.
const GERMAN_BEFORE_M3: Record<string, string> = {
  'attract.eyebrow': 'Die Wiener Neujahrskonzerte',
  'attract.intro':
    'Jedes Jahr am Neujahrstag spielen die Wiener Philharmoniker Stücke aus dem Strauss-Repertoire für ein Millionenpublikum in aller Welt – und nie zweimal gleich. Hören Sie sich an dieser Station durch die Aufnahmen, Note für Note aneinander ausgerichtet. Wechseln Sie mitten in der Phrase zwischen ihnen und entdecken Sie die Unterschiede!',
  'attract.tap': 'Tippen Sie, um loszulegen',
  'attract.fwf':
    'Dieses Wissenschaftskommunikationsprojekt wurde durch den Wissenschaftsfond FWF finanziert: https://doi.org/10.55776/SCP1556025',
  'dyk.heading': 'Wussten Sie schon?',
  'dyk.aiImages': 'Bilder mit {sigil} wurden mit KI erzeugt (Google Gemini).',
  'dyk.enlarge': 'Bild vergrößern',
  'dyk.closeImage': 'Bild schließen',
  'about.portraitsPhoto': 'Die Dirigentenporträts sind Fotografien von Wikimedia Commons.',
  'about.portraitCredit': 'Foto: {artist} ({licence}).',
  'about.portraitsIllustrated':
    'Die Dirigentenporträts sind von einem KI-Modell erzeugte Illustrationen nach Fotografien von Wikimedia Commons.',
  'about.portraitCreditAfter': 'Nach einem Foto von {artist} ({licence}).',
};

test.describe('63. Exhibit i18n groundwork', () => {
  // 63.1 The default is untouched: two English halves, now saying so.
  test('63.1 by default both halves are English, with lang and dir, and the registry is loaded', async ({ page }) => {
    await boot(page, 'debug=1');
    const halves = await page.locator('.vp').evaluateAll((els) =>
      els.map((el) => ({ lang: el.getAttribute('lang'), dir: el.getAttribute('dir') })),
    );
    expect(halves).toEqual([
      { lang: 'en', dir: 'ltr' },
      { lang: 'en', dir: 'ltr' },
    ]);
    expect(await strings(page, 'languageCodes')).toEqual(['en', 'de']);
    expect(await strings(page, 'localeFor', 'de')).toBe('de-AT');
    await expect(page.locator('.vp-toolbar .audience-switch').first()).toContainText('Adults');
  });

  // 63.2 M3 moved the German out of strings.js into the sheets; what reaches
  // the page must be exactly what was there before, and nothing more.
  test('63.2 a German half shows exactly the German it showed before M3', async ({ page }) => {
    await boot(page, 'debug=1&languages=de,en');
    await expect(page.locator('.vp').first()).toHaveAttribute('lang', 'de');
    await expect(page.locator('.vp').nth(1)).toHaveAttribute('lang', 'en');
    for (const [key, german] of Object.entries(GERMAN_BEFORE_M3)) {
      expect(await strings(page, 't', key, 'de'), key).toBe(german);
    }
    // Every other key falls back to English: a draft is invisible without the flag.
    const missing: string[] = await strings(page, 'missingFor', 'de');
    const keys: string[] = await strings(page, 'catalogueKeys');
    expect(keys.length - missing.length).toBe(Object.keys(GERMAN_BEFORE_M3).length);
    expect(await strings(page, 't', 'listen.nowPlaying', 'de')).toBe('Now playing');
    await expect(page.locator('.vp').first().locator('.audience-switch')).toContainText('Adults');
  });

  // 63.3 ?i18nDrafts=1 shows the unreviewed German, in the German half only, from
  // the first paint (the zone's tabs are built before boot).
  test('63.3 with ?i18nDrafts=1 the German half reads the drafts and the English half is unchanged', async ({ page }) => {
    await boot(page, 'debug=1&languages=de,en&i18nDrafts=1&explorers=zone');
    const de = page.locator('.vp').first();
    const en = page.locator('.vp').nth(1);
    await expect(de.locator('.audience-switch')).toContainText('Erwachsene');
    await expect(de.locator('.vp-zone')).toContainText('Nach Jahr');
    await expect(en.locator('.audience-switch')).toContainText('Adults');
    await expect(en.locator('.vp-zone')).toContainText('By year');
    expect(await strings(page, 't', 'listen.nowPlaying', 'de')).toBe('Jetzt zu hören');
    // A reviewed string is still the reviewed one.
    expect(await strings(page, 't', 'dyk.heading', 'de')).toBe('Wussten Sie schon?');
    // The draft key never leaks into a language map read without the flag:
    // resolveText's last resort ("any language") skips drafts unless shown.
    await page.evaluate(async () => {
      const m: any = await import('/static/exhibit/strings.js');
      m.setDrafts(false);
    });
    expect(await strings(page, 'resolveText', { 'de~draft': 'Entwurf' }, { language: 'de' })).toBe('');
  });

  // 63.4 M1: the year card's date takes its locale from the registry.
  test('63.4 the year card dates in the registry locale of each half', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await boot(page, 'debug=1&languages=de,en&explorers=zone');
    // Whichever year rests on the card: every concert is on New Year's Day, so
    // the form alone tells the locale (de-AT "1. Jänner", en-GB "1 January").
    await expect(page.locator('.vp').first().locator('.yv-date').first()).toHaveText(/^1\. Jänner \d{4}$/);
    await expect(page.locator('.vp').nth(1).locator('.yv-date').first()).toHaveText(/^1 January \d{4}$/);
  });

  // 63.5 The study panel's language rows list the registry's languages (a
  // language not yet published says so), and the Drafts row sits beside them.
  test('63.5 the study panel lists the registry languages and offers the Drafts row', async ({ page }) => {
    await boot(page, 'debug=1&studyPanel=true');
    await page.click('.study-cog');
    await page.click('.study-tab[data-tab="layout"]');
    const row = (label: string) =>
      page.locator('.study-row').filter({ has: page.locator('.study-label', { hasText: label }) });
    await expect(row('Near half language').locator('.study-option')).toHaveText(['English •', 'Deutsch (draft)']);
    await expect(row('Far half language').locator('.study-option')).toHaveText(['English •', 'Deutsch (draft)']);
    await expect(row('Drafts').locator('.study-option')).toHaveText(['hide •', 'show']);
    await row('Drafts').locator('.study-option', { hasText: 'show' }).click();
    await page.waitForURL(/i18nDrafts=true/);
  });
});
