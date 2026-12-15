import { test, expect, type Page } from '@playwright/test';

// 66. The landing page (?landing=page; landing.js) as the face of the attract
// loop (user, 2026-12-15): music from the load, the sheet naming the concert
// being heard, switches every 10 to 15 seconds among the New Year's Concerts
// only, and a first tap that walks into the music without touching it.

const BASE = 'debug=1&landing=page&attractSwitch=often&bandOrientation=mirrored&attractReload=0';

async function boot(page: Page, qs: string) {
  await page.setViewportSize({ width: 1080, height: 1920 });
  await page.goto(`/exhibit?${qs}`);
  expect(await page.evaluate(() => (window as any)._exhibitTest.ready)).toBe(true);
}

const state = (page: Page) =>
  page.evaluate(() => {
    const T = (window as any)._exhibitTest;
    const q = (s: string) => document.querySelector(`.vp[data-viewport="0"] .landing ${s}`) as HTMLElement;
    const a = T.attract?.state();
    return {
      phase: a?.phase,
      takenOver: a?.takenOver,
      steps: a?.steps as { ix: number; file: string }[],
      file: T.transport.activeFile as string,
      time: T.transport.time as number,
      playing: T.transport.playing as boolean,
      down: [0, 1].map((i) => T.landing.isDown(i)),
      who: q('.lp-who').textContent,
      when: q('.lp-when').textContent,
      head: q('.lp-hearing .lp-head').textContent,
      piece: q('.lp-piece').textContent,
      place: q('.lp-place').textContent,
      heard: q('.lp-concert').classList.contains('is-heard'),
      ring: q('.lp-disc').classList.contains('has-turn') ? 1 - parseFloat((q('.lp-turn-run') as any).style.strokeDashoffset) : null,
      coin: q('.lp-coin').style.transform,
    };
  });

const playing = (page: Page) =>
  expect.poll(async () => { const s = await state(page); return s.playing && s.time > 0.3; }, { timeout: 15000 }).toBe(true);

const CONCERTS: Record<string, [string, string]> = {
  'VPO-1987.wav': ['Herbert von Karajan', '1987'],
  'VPO-1989.wav': ['Carlos Kleiber', '1989'],
  'VPO-2002.wav': ['Seiji Ozawa', '2002'],
  'VPO-2010.wav': ['Georges Prêtre', '2010'],
  'VPO-2022.wav': ['Daniel Barenboim', '2022'],
};

test.describe('66. The landing page over the attract loop', () => {
  test('66.1 plays from the load, naming the concert heard, the band blank; only concerts are played', async ({ page }) => {
    await boot(page, `${BASE}&attractAfterIdleMs=180000`);
    await playing(page);
    const s = await state(page);
    expect(s.phase).toBe('attract');
    expect(s.down).toEqual([true, true]);
    await expect(page.locator('.middle-band').first()).toHaveCSS('opacity', '0'); // its space kept

    // Krauss's "VPO-1951-1954" is a studio recording of 1950, not a concert.
    expect(Object.keys(CONCERTS)).toContain(s.file);
    expect(s.steps.length).toBeGreaterThan(30);
    for (const step of s.steps) expect(Object.keys(CONCERTS)).toContain(step.file);
    // Never ending on the two that run on into 50 s of applause.
    expect(['VPO-1989.wav', 'VPO-2010.wav']).not.toContain(s.steps[s.steps.length - 1].file);

    await expect.poll(async () => (await state(page)).heard).toBe(true);
    expect(s.head).toBe('You are now hearing:');
    await expect(page.locator('.vp[data-viewport="0"] .lp-medallion > .lp-head')).toHaveText('Performed by:');
    const named = async () => {
      const n = await state(page);
      const [who, year] = CONCERTS[n.file];
      return n.who === who && n.when === `New Year's Concert ${year}`;
    };
    await expect.poll(named).toBe(true);

    // On to the next switch: another concert takes over, and the medallion turns
    // to it, its ring starting again.
    const { coin, file } = await state(page);
    await page.evaluate(() => {
      const T = (window as any)._exhibitTest;
      T.transport.seek(T.attract.state().nextAt - 0.6);
    });
    await expect.poll(async () => (await state(page)).file).not.toBe(file);
    await expect.poll(named).toBe(true);
    await expect.poll(async () => (await state(page)).coin).not.toBe(coin);
    expect((await state(page)).coin).toMatch(/^rotateY\(\d+deg\)$/);
    await expect.poll(async () => (await state(page)).ring).toBeLessThan(0.3);
    const ring = (await state(page)).ring!;
    await expect.poll(async () => (await state(page)).ring).toBeGreaterThan(ring);

    // Into the Exposition: the place follows, section and subsection.
    await page.evaluate(() => {
      const T = (window as any)._exhibitTest;
      const sec = T.exhibit.sections.find((x: any) => x.label?.en === 'First waltz');
      T.transport.seek(T.exhibit.grids[T.transport.activeFile][sec.indexPair[0]] + 0.5);
    });
    await expect
      .poll(async () => { const n = await state(page); return `${n.piece} | ${n.place}`; })
      .toBe('Die Fledermaus — Overture | Exposition – First waltz');
  });

  test('66.2 a tap where the band will be walks in without pausing or moving the music; the other half stays', async ({ page }) => {
    await boot(page, `${BASE}&attractAfterIdleMs=180000`);
    await playing(page);
    const before = await state(page);
    await page.locator('.middle-band button').first().click(); // unseen, under the blank
    await expect.poll(async () => (await state(page)).down).toEqual([false, true]);
    await page.waitForTimeout(700);
    const after = await state(page);
    expect(after.playing).toBe(true);
    expect(after.file).toBe(before.file);
    expect(after.time).toBeGreaterThan(before.time + 0.4);
    expect(after.phase).toBe('idle-wait'); // nothing switches under a visitor
    expect(after.ring).toBe(null);
    // Now that somebody is in, the band shows, and is a control again.
    await expect(page.locator('.middle-band').first()).toHaveCSS('opacity', '1');
    await page.locator('.middle-band button').first().click();
    await expect.poll(async () => (await state(page)).playing).toBe(false);
  });

  test('66.3 choosing a language keeps the sheet and the loop, and says the headings again', async ({ page }) => {
    await boot(page, `${BASE}&attractAfterIdleMs=180000&langPicker=globe&i18nDrafts=1`);
    await playing(page);
    await page.locator('.vp[data-viewport="0"] .lp-lang[data-lang="de"]').click();
    await expect.poll(async () => (await state(page)).head).toBe('Sie hören gerade:');
    const s = await state(page);
    expect(s.when).toMatch(/^Neujahrskonzert \d{4}$/);
    expect(s.phase).toBe('attract');
    expect(s.down).toEqual([true, true]);
  });

  test('66.4 left alone, the half returns and the loop carries on from the playhead', async ({ page }) => {
    await boot(page, `${BASE}&attractAfterIdleMs=2500`);
    await playing(page);
    await page.locator('.vp[data-viewport="0"] .lp-enter').click();
    await expect.poll(async () => (await state(page)).down[0]).toBe(false);
    const { time } = await state(page);
    await expect.poll(async () => { const s = await state(page); return s.down[0] && s.phase === 'attract'; }, { timeout: 8000 }).toBe(true);
    const s = await state(page);
    expect(s.takenOver).toBe(true);
    expect(s.playing).toBe(true);
    expect(s.time).toBeGreaterThan(time + 1);
  });

  test('66.5 in silence the portrait goes back to the series, and the headings leave', async ({ page }) => {
    await boot(page, 'debug=1&landing=page'); // no loop: nothing plays
    const s = await state(page);
    expect(s.heard).toBe(false);
    expect(s.ring).toBe(null);
    await expect.poll(async () => (await state(page)).when).toMatch(/^Conducted /);
  });

  test('66.6 the next piece follows the silence, still on its landing', async ({ page }) => {
    await boot(
      page,
      `${BASE.replace('attractReload=0', 'attractReload=1')}&attractAfterIdleMs=180000&attractGapMs=1600&attractPieces=fledermaus,kaiserwalzer`,
    );
    await playing(page);
    const reloaded = page.waitForEvent('load');
    await page.evaluate(() => {
      const T = (window as any)._exhibitTest;
      const grid = T.exhibit.grids[T.transport.activeFile];
      T.transport.seek(grid[grid.length - 1] - 0.3);
    });
    // The seek ran past the switch points, so the last of them fires first.
    await expect
      .poll(async () => page.evaluate(() => {
        const T = (window as any)._exhibitTest;
        if (T?.attract?.state().phase !== 'attract' || T.config.piece !== 'fledermaus') return true;
        const file = T.transport.activeFile;
        const a = T.attract.state();
        // Then to the end of the file itself, past the applause.
        const end = a.pointer < a.steps.length ? T.exhibit.grids[file].at(-1) : T.exhibit.durations[file];
        if (T.transport.playing && T.transport.time < end - 1) T.transport.seek(end - 0.3);
        return false;
      }).catch(() => true), { timeout: 15000 })
      .toBe(true);
    await reloaded;
    expect(await page.evaluate(() => (window as any)._exhibitTest.ready)).toBe(true);
    await playing(page);
    const s = await state(page);
    expect(s.down).toEqual([true, true]);
    await expect.poll(async () => (await state(page)).piece).toContain('Kaiser-Walzer');
    // These concerts are not in the metadata sidecar: the archives name them.
    const names = await page.evaluate(() => {
      const r = (window as any)._exhibitTest.exhibit.metadata.recordings;
      return ['VPO-2003.wav', 'VPO-2016.wav', 'VPO-2021.wav'].map((f) => `${r[f].conductor} ${r[f].year}`);
    });
    expect(names).toEqual(['Nikolaus Harnoncourt 2003', 'Mariss Jansons 2016', 'Riccardo Muti 2021']);
  });

  test('66.9 ?attractFadeMs crossfades the loop\'s own switches; a tap mid-fade, and a tapped switch, are clean', async ({ page }) => {
    await boot(page, `${BASE}&attractAfterIdleMs=180000&attractFadeMs=800`);
    await playing(page);
    // Watch both recordings through one switch.
    const seen = await page.evaluate(async () => {
      const T = (window as any)._exhibitTest;
      const X = T.transport;
      const from = X.activeFile;
      const { nextAt } = T.attract.state();
      X.seek(nextAt - 2);
      const level = (f: string) => X._players.get(f)?.getGainNode().gain.value;
      let both = 0, loudest = 0, quietest = 9;
      const t0 = performance.now();
      while (performance.now() - t0 < 6000) {
        await new Promise((r) => setTimeout(r, 10));
        const to = X.activeFile;
        if (to === from) continue;
        if (X._outgoing) {
          if (!X._players.get(from).paused && !X._players.get(to)?.paused) both += 1;
          const power = level(from) ** 2 + (level(to) ?? 0) ** 2;
          loudest = Math.max(loudest, power);
          quietest = Math.min(quietest, power);
        } else if (both) break;
      }
      return { from, to: X.activeFile, both, loudest, quietest, fromPaused: X._players.get(from).paused, toLevel: level(X.activeFile) };
    });
    expect(seen.to).not.toBe(seen.from);
    expect(seen.both).toBeGreaterThan(20);      // the two overlap…
    expect(seen.quietest).toBeGreaterThan(0.6); // …and the music never drops out between them
    expect(seen.loudest).toBeLessThan(1.1);
    expect(seen.fromPaused).toBe(true);
    expect(seen.toLevel).toBeCloseTo(1, 2);

    // The one that faded out comes back, by a tap, at full level. (Read while it
    // plays: Chromium does not update the gain of a player that is not sounding.)
    const back = await page.evaluate(async (file) => {
      const X = (window as any)._exhibitTest.transport;
      await X.select(file);
      await new Promise((r) => setTimeout(r, 300));
      const p = X._players.get(file);
      return { playing: !p.paused && X.activeFile === file, level: p.getGainNode().gain.value };
    }, seen.from);
    expect(back).toEqual({ playing: true, level: 1 });

    // Cut short by a tapped switch: only the tapped recording is left, at full level.
    const cut = await page.evaluate(async () => {
      const X = (window as any)._exhibitTest.transport;
      const a = X.activeFile;
      const [b, c] = ['VPO-1987.wav', 'VPO-1989.wav', 'VPO-2002.wav'].filter((f) => f !== a);
      const fade = X.select(b, undefined, true, { fadeMs: 3000 });
      while (!X._outgoing || X._players.get(b)?.paused !== false) await new Promise((r) => setTimeout(r, 10));
      await new Promise((r) => setTimeout(r, 400));
      await X.select(c);
      await fade;
      await new Promise((r) => setTimeout(r, 200));
      const sounding = [...X._players].filter(([, p]: any) => !p.paused).map(([f]: any) => f);
      return { c, sounding, level: X._players.get(c).getGainNode().gain.value, outgoing: !!X._outgoing };
    });
    expect(cut.sounding).toEqual([cut.c]);
    expect(cut.level).toBe(1);
    expect(cut.outgoing).toBe(false);
  });

  test('66.10 ?switchFadeMs crossfades a tapped switch, at once and without a gap; off by default', async ({ page }) => {
    const tapAcross = async () => {
      const files = ['VPO-2022.wav', 'VPO-1989.wav'];
      for (const f of files) await page.evaluate((x) => (window as any)._exhibitTest.transport.prepare(x), f);
      await page.evaluate((f) => (window as any)._exhibitTest.transport.select(f, 60), files[0]);
      await expect.poll(async () => page.evaluate(() => (window as any)._exhibitTest.transport.time)).toBeGreaterThan(60.3);
      return page.evaluate(async ([a, b]) => {
        const T = (window as any)._exhibitTest;
        const X = T.transport;
        const strip = document.querySelector(`.vp[data-viewport="0"] .strap-btn[data-file="${b}"]`) as HTMLElement;
        const t0 = performance.now();
        strip.click();
        let overlap = 0;
        let full = 0;
        while (performance.now() - t0 < 2000) {
          await new Promise((r) => setTimeout(r, 4));
          const [pa, pb] = [X._players.get(a), X._players.get(b)];
          if (!pa.paused && !pb.paused) overlap += 1;
          if (!full && pa.paused && !pb.paused && pb.getGainNode().gain.value > 0.99) full = performance.now() - t0;
        }
        return { file: X.activeFile, want: b, overlap, full, fromPaused: X._players.get(a).paused };
      }, files);
    };
    await boot(page, 'debug=1&strap=on&switchFadeMs=120');
    const faded = await tapAcross();
    expect(faded.file).toBe(faded.want);
    expect(faded.overlap).toBeGreaterThan(5);
    expect(faded.full).toBeGreaterThan(0);
    expect(faded.full).toBeLessThan(700);
    expect(faded.fromPaused).toBe(true);

    await boot(page, 'debug=1&strap=on');
    const cut = await tapAcross();
    expect(cut.file).toBe(cut.want);
    expect(cut.overlap).toBe(0);
  });

  // The test browsers allow sound without a tap, so the refusal is made here the
  // way the transport reports it (audio.js _awaitRunning). Seen for real in the
  // installed Firefox with its default "Block Audio", 2026-12-15.
  test('66.8 where the browser refuses sound before a tap, the first tap starts it', async ({ page }) => {
    await page.route('**/exhibit/audio.js*', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace(
        'async _awaitRunning(file, timeoutMs = RUNNING_WAIT_MS) {',
        `$& if (!window._tapped) { this.pause(); throw Object.assign(new Error('refused'), { name: 'NotAllowedError' }); }`,
      );
      await route.fulfill({ response: res, body });
    });
    await page.addInitScript(() => window.addEventListener('click', () => ((window as any)._tapped = true), true));
    await boot(page, `${BASE}&attractAfterIdleMs=180000`);
    await expect.poll(async () => (await state(page)).phase, { timeout: 15000 }).toBe('locked');
    expect((await state(page)).playing).toBe(false);
    await page.locator('.vp[data-viewport="0"] .lp-enter').click();
    await playing(page);
    const s = await state(page);
    expect(s.down).toEqual([false, true]);
    expect(Object.keys(CONCERTS)).toContain(s.file);
    expect(s.phase).toBe('idle-wait');
  });

  test('66.7 the plan: 10 to 15 s apart, on section boundaries where it can, and no recording in a passage it cuts', async ({ page }) => {
    await boot(page, 'debug=1&piece=kaiserwalzer');
    const r = await page.evaluate(async () => {
      const { planSwitches, switchOrder, playsPassage } = await import('/static/exhibit/attract-switches.js' as any);
      const X = (window as any)._exhibitTest.exhibit;
      const files = X.order.filter((f: string) => /^VPO-\d{4}\.wav$/.test(f));
      const plan = planSwitches({ files, grids: X.grids, sections: X.sections });
      const at = (ix: number) => files.reduce((s: number, f: string) => s + X.grids[f][ix], 0) / files.length;
      const times = [0, ...plan.map((p: any) => p.ix)].map(at);
      const order = switchOrder(files, plan.length, files[0], {
        fits: (f: string, i: number) => !plan[i + 1] || playsPassage(X.grids[f], plan[i].ix, plan[i + 1].ix),
      });
      const turns = plan.slice(1).map((p: any, i: number) => X.grids[order[i]][p.ix] - X.grids[order[i]][plan[i].ix]);
      const starts = new Set(X.sections.map((s: any) => s.indexPair[0]));
      return {
        files,
        gaps: times.slice(1).map((t, i) => t - times[i]),
        boundaries: plan.filter((p: any) => p.boundary).length,
        honest: plan.filter((p: any) => p.boundary).every((p: any) => starts.has(p.ix)),
        shortest: Math.min(...turns),
        repeats: order.filter((f: string, i: number) => i && f === order[i - 1]).length,
      };
    });
    expect(r.files).toHaveLength(4);
    expect(Math.min(...r.gaps)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...r.gaps)).toBeLessThanOrEqual(15);
    expect(r.boundaries).toBeGreaterThanOrEqual(8);
    expect(r.honest).toBe(true);
    expect(r.shortest).toBeGreaterThanOrEqual(7);
    expect(r.repeats).toBe(0);
  });
});
