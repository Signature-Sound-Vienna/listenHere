import { test, expect, type Page } from '@playwright/test';

// ---------------------------------------------------------------------------
// 65. The exhibit's German content (i18n steps M4 + M5, 0.140.0).
//
//   * The content sheets (content/i18n/de/) ride in the payloads: dyk.json
//     (prep_exhibit_dyk.py), <piece>.json (prep_exhibit_data.py: annotations,
//     section names, the piece title), and metadata.json
//     (prep_exhibit_metadata.py: the Scholz note). A reviewed unit lands as
//     "de", a draft as "de~draft".
//   * With ?i18nDrafts=1 a German half shows the drafts: chips, the shown
//     description, a target's note, the ribbon's section names, "Did you
//     know?" in every register, the band title (tagged lang="de"), and the
//     Scholz note. The English half is untouched.
//   * Without the flag nothing changes: a draft never shows (spec 63.2's rule);
//     only `existing` German does (the Kaiser-Walzer title).
//
// The expected German is READ FROM THE PAYLOADS, not written here: the drafts
// are Chanda's to proofread, and a test that pinned them would break on every
// correction. What is pinned is the RULE (which key, which half, which flag).
// ---------------------------------------------------------------------------

const DRAFTS = 'debug=1&languages=de,en&i18nDrafts=1';
const NO_DRAFTS = 'debug=1&languages=de,en';

// The kiosk's portrait screen: at Playwright's 1280×720 the middle band lies
// over both toolbars, so the audience switch could not be tapped (spec 64).
async function boot(page: Page, qs: string) {
  await page.setViewportSize({ width: 1080, height: 1920 });
  await page.goto(`/exhibit?${qs}`);
  const ok = await page.evaluate(() => (window as any)._exhibitTest.ready);
  expect(ok, 'exhibit boot promise resolved falsy — see console for the error').toBe(true);
}

const half = (page: Page, i: number) => page.locator(`.vp[data-viewport="${i}"]`);

type Map = Record<string, string> | null | undefined;
/** What a German half should show for a language map, with or without drafts. */
const german = (m: Map, drafts: boolean) => (m ? m.de ?? (drafts ? m['de~draft'] : undefined) ?? m.en : '');
/** dyk.js renders **bold** and *italic* as elements: the text loses the markers. */
const plain = (s: string) => s.replace(/\*\*|\*/g, '');

/** The adults annotations of the loaded piece, in chip order. */
async function adultsAnnotations(page: Page) {
  return page.evaluate(() =>
    (window as any)._exhibitTest.exhibit.payload.annotations.filter((a: any) => a.audience === 'adults'),
  );
}

/** Each half's ribbon names (level-1 sections), after switching it to the ribbon look. */
async function ribbonNames(page: Page, i: number) {
  await half(page, i).locator('.look-btn[data-look="ribbon"]').click();
  return page.evaluate((i) => {
    const vp = (window as any)._exhibitTest.viewports[i];
    const strip = [...vp.strips.values()][0] as any;
    return [...strip.ws.getWrapper().querySelectorAll('[part~="section-label"]')].map((e: any) => e.textContent);
  }, i);
}

test.describe('65. Exhibit German content', () => {
  // 65.1 Annotations, the ribbon, and the band title, in the German half only.
  test('65.1 with drafts, the German half shows the annotations, section names, and title in German', async ({ page }) => {
    await boot(page, DRAFTS);
    const anns = await adultsAnnotations(page);
    expect(anns.length).toBeGreaterThan(0);
    expect(anns.every((a: any) => a.label['de~draft'] || a.label.de), 'every chip has German').toBe(true);
    await expect(half(page, 0).locator('.ann-chip')).toHaveText(anns.map((a: any) => german(a.label, true)));
    await expect(half(page, 1).locator('.ann-chip')).toHaveText(anns.map((a: any) => a.label.en));

    // The shown description, then a target's note once that recording plays.
    const i = anns.findIndex((a: any) => a.targets.some((t: any) => t.description));
    const ann = anns[i];
    const target = ann.targets.find((t: any) => t.description);
    await half(page, 0).locator('.ann-chip').nth(i).click();
    await expect(half(page, 0).locator('.ann-detail')).toHaveText(german(ann.description, true));
    await page.evaluate((f) => (window as any)._exhibitTest.transport.select(f, 5, false), target.file);
    await expect(half(page, 0).locator('.ann-target-note')).toHaveText(german(target.description, true));

    // The band faces the near (German) half; its title says which language it is in.
    const title = await page.evaluate(() => (window as any)._exhibitTest.exhibit.payload.piece.title);
    expect(title['de~draft'], 'Die Fledermaus has a German title draft').toBeTruthy();
    const band = page.locator('.mb-piece-title');
    await expect(band).toHaveText(german(title, true));
    await expect(band).toHaveAttribute('lang', 'de');

    // The ribbon: German names in the German half, English in the other.
    const sections = await page.evaluate(() =>
      (window as any)._exhibitTest.exhibit.payload.sections.list.filter((s: any) => s.level === 1),
    );
    expect(await ribbonNames(page, 0)).toEqual(sections.map((s: any) => german(s.label, true)));
    expect(await ribbonNames(page, 1)).toEqual(sections.map((s: any) => s.label.en));
  });

  // 65.2 "Did you know?" in each register: register first, then language (#4).
  test('65.2 with drafts, a year story reads in German in every register', async ({ page }) => {
    await boot(page, `${DRAFTS}&explorers=zone`);
    const dyk = await page.evaluate(() => fetch('/static/exhibit/data/dyk.json').then((r) => r.json()));
    const entry = dyk.years['1945'];
    await page.evaluate(() => (window as any)._exhibitTest.setView(0, 'years', { year: 1945 }));
    const story = half(page, 0).locator('.vp-card[data-view="years"] .dyk');
    await expect(story.locator('.dyk-eyebrow')).toHaveText(german(entry.subtitle, true));
    for (const register of ['kids', 'adults', 'expert']) {
      await half(page, 0).locator(`.audience-switch .audience-btn[data-audience="${register}"]`).click();
      const text = entry.text[register];
      expect(text['de~draft'], `1945 ${register} has a German draft`).toBeTruthy();
      await expect(story.locator('.dyk-text'), register).toHaveText(plain(german(text, true)));
    }
  });

  // 65.3 The Scholz recording's explanation, in the band facing the German half.
  test('65.3 with drafts, the Scholz note in the band is German', async ({ page }) => {
    await boot(page, DRAFTS);
    const { file, note } = await page.evaluate(() => {
      const T = (window as any)._exhibitTest;
      const recs = T.exhibit.metadata.recordings;
      const f = T.exhibit.order.find((x: string) => recs[x]?.displayNote && !recs[x]?.conductor);
      return { file: f, note: recs[f]?.displayNote };
    });
    expect(file, 'fixture needs the decided-unknown (Scholz) recording').toBeTruthy();
    expect(note['de~draft']).toBeTruthy();
    await page.evaluate((f) => (window as any)._exhibitTest.transport.select(f, 5, false), file);
    await expect(page.locator('.mb-note')).toHaveText(german(note, true));
  });

  // 65.4 Without the flag a German half shows no draft anywhere — only the
  // German that existed before the sheets.
  test('65.4 without the flag, the content stays English; only existing German shows', async ({ page }) => {
    await boot(page, `${NO_DRAFTS}&explorers=zone`);
    const anns = await adultsAnnotations(page);
    await expect(half(page, 0).locator('.ann-chip')).toHaveText(anns.map((a: any) => a.label.en));
    await half(page, 0).locator('.ann-chip').first().click();
    await expect(half(page, 0).locator('.ann-detail')).toHaveText(anns[0].description.en);
    const band = page.locator('.mb-piece-title');
    await expect(band).toHaveText('Die Fledermaus — Overture');
    await expect(band).toHaveAttribute('lang', 'en');

    const dyk = await page.evaluate(() => fetch('/static/exhibit/data/dyk.json').then((r) => r.json()));
    await page.evaluate(() => (window as any)._exhibitTest.setView(0, 'years', { year: 1945 }));
    await expect(half(page, 0).locator('.vp-card[data-view="years"] .dyk-text')).toHaveText(
      plain(dyk.years['1945'].text.adults.en),
    );

    const { file, note } = await page.evaluate(() => {
      const T = (window as any)._exhibitTest;
      const recs = T.exhibit.metadata.recordings;
      const f = T.exhibit.order.find((x: string) => recs[x]?.displayNote && !recs[x]?.conductor);
      return { file: f, note: recs[f].displayNote };
    });
    await page.evaluate((f) => (window as any)._exhibitTest.transport.select(f, 5, false), file);
    await expect(page.locator('.mb-note')).toHaveText(note.en);

    // `existing` German is reviewed German: it shows without the flag.
    await boot(page, `${NO_DRAFTS}&piece=kaiserwalzer`);
    const kw = page.locator('.mb-piece-title');
    await expect(kw).toHaveText(/^Kaiser-Walzer\b/); // the band adds ", op. 437"
    await expect(kw).toHaveAttribute('lang', 'de');
  });
});
