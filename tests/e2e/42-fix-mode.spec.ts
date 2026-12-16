// 42. Alignment-correction increment 2 (plan §14) — the fix-mode correction
// screen in listen.js: the ?fixMode-gated per-row entry affordance, the
// item-T entry guard (Verovio stamps + exact quarters match, honest refusals),
// the 85/15 score-over-strip layout with page-fit rendering and page turns,
// onset ticks + score-to-strip connectors, onset-skip selection, and the
// correction-engine bootstrap wiring (ref-audio decode + the worker's
// fix_begin) — the worker JS fix-message plumbing spec 41 deferred to here.
//
// The worker is STUBBED via the _listenTest.fixWorkerFactory seam in every
// test that enters fix mode: the real worker boots Pyodide (served from
// tests/fixtures/ since 0.115.1, but still seconds per test). The stub
// records the messages the app posts (42.13 asserts the fix_begin payload shape) and replies like the real
// worker would. The real-worker path was verified manually end to end
// (Pyodide boot → fix_begin → fix_ready) during the increment's build.
import { test, expect } from '../support/fixtures';
import { stubExternalMei, FIXTURES_DIR } from '../support/helpers';
import { env } from '../support/env';
import type { Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';

const SYNTH_ROW = 'Score (synthesised from MEI)';
const REF_ROW = 'audio-b.mp3';

/** Navigate with ?fixMode, optionally patching the alignment JSON en route. */
async function gotoFixMode(
  page: Page,
  patch?: (json: any) => void,
  { fixMode = true }: { fixMode?: boolean } = {},
) {
  await stubExternalMei(page);
  if (patch) {
    // Predicate matcher, deliberately not a glob: the navigation URL carries
    // /static/test/ inside its ?align= query, and a glob would intercept the
    // navigation itself (the spec-39 trap).
    await page.route(
      (url) => url.pathname === '/static/test/alignment.json',
      async (route) => {
        const resp = await route.fetch();
        const json = await resp.json();
        patch(json);
        await route.fulfill({ response: resp, json });
      },
    );
  }
  const params =
    `?align=${env.baseUrl}/static/test/alignment.json` +
    `&useLocal=${env.baseUrl}/static/test` +
    (fixMode ? '&fixMode' : '');
  await page.goto(`/${params}`);
  await page.waitForFunction(
    () => ((window as any)._listenTest?.loadGeneration ?? 0) > 0,
  );
}

/**
 * Install the worker stub. Replies to fix_begin with the app's own event
 * count (read from the live fix session) unless `nEvents` overrides it;
 * `silent` never replies (the error path is driven by the test instead).
 */
async function installWorkerStub(
  page: Page,
  opts: {
    nEvents?: number;
    silent?: boolean;
    error?: string;
    /** Answer fix_lanes at once with synthetic lanes carrying these onset
     *  peaks (perceived attacks = peaks + patShift), echoing the request's
     *  spectrogram parameters; without it the test calls
     *  __fixStub.sendLanes(peaks, opts) itself. */
    lanes?: { peaks: number[]; patShift?: number };
  } = {},
) {
  await page.evaluate((o) => {
    const lt = (window as any)._listenTest;
    lt.fixWorkerFactory = (url: string) => {
      const w: any = {
        url,
        onmessage: null,
        onerror: null,
        posted: [] as any[],
        terminated: false,
      };
      // Synthetic v2 lanes (the real worker's fix_lanes reply shape): a mel
      // gradient at the requested resolution, a near-silent onset curve with
      // a spike per given peak, and a perceived-attack time per peak.
      w.sendLanes = (peaks: number[], opts: any = {}) => {
        const sr = 22050;
        const onsetHop = 512;
        const melHop = opts.melHop ?? 512;
        const nMels = opts.nMels ?? 64;
        const nFft = opts.nFft ?? 2048;
        const what = opts.what ?? 'all';
        const dur = 200;
        const melFrames = Math.floor((dur * sr) / melHop);
        const onsetFrames = Math.floor((dur * sr) / onsetHop);
        const mel = new Uint8Array(nMels * melFrames);
        for (let m = 0; m < nMels; m++) {
          for (let i = 0; i < melFrames; i++) mel[m * melFrames + i] = (i * 3 + m * 4) & 255;
        }
        const onsetT0 = 1024 / 2 / sr;
        let onset: Float32Array | null = null;
        if (what !== 'mel') {
          onset = new Float32Array(onsetFrames).fill(0.01);
          for (const t of peaks) {
            const i = Math.round(((t - onsetT0) * sr) / onsetHop);
            if (i >= 0 && i < onsetFrames) onset[i] = 1;
          }
        }
        const sorted = peaks.slice().sort((a, b) => a - b);
        const bandHz = Array.from({ length: nMels }, (_, m) => 30 * Math.pow(11025 / 30, (m + 0.5) / nMels));
        w.onmessage?.({
          data: {
            type: 'fix_lanes',
            what,
            sr,
            n_mels: nMels,
            n_fft: nFft,
            window: opts.window ?? 'hann',
            scale: opts.scale ?? 'mel',
            band_hz: bandHz,
            mel_hop: melHop,
            mel_frames: melFrames,
            mel_t0: nFft / 2 / sr,
            mel,
            onset_hop: onsetHop,
            onset_frames: onsetFrames,
            onset_t0: onsetT0,
            onset,
            peaks: what === 'mel' ? null : sorted,
            pat: what === 'mel' ? null : sorted.map((t) => t + (opts.patShift ?? 0)),
          },
        });
      };
      w.postMessage = (msg: any) => {
        w.posted.push({
          type: msg.type,
          refLen: msg.refSamples?.length ?? null,
          refIsF32: msg.refSamples instanceof Float32Array,
          midiLen: msg.meiMidi?.length ?? null,
          midiIsU8: msg.meiMidi instanceof Uint8Array,
          options: msg.options ?? null,
          hop: msg.hop ?? null,
          nMels: msg.nMels ?? null,
          nFft: msg.nFft ?? null,
          window: msg.window ?? null,
          scale: msg.scale ?? null,
          melHop: msg.melHop ?? null,
          what: msg.what ?? null,
        });
        if (msg.type === 'fix_lanes') {
          if (o.lanes) {
            setTimeout(
              () =>
                w.sendLanes(o.lanes!.peaks ?? [], {
                  nFft: msg.nFft,
                  window: msg.window,
                  scale: msg.scale,
                  melHop: msg.melHop,
                  nMels: msg.nMels,
                  what: msg.what,
                  patShift: o.lanes!.patShift,
                }),
              5,
            );
          }
          return;
        }
        if (msg.type !== 'fix_begin' || o.silent) return;
        setTimeout(() => {
          if (o.error) {
            w.onmessage?.({ data: { type: 'error', message: o.error } });
          } else {
            const n = o.nEvents ?? lt.fix?.nEvents;
            w.onmessage?.({
              data: {
                type: 'fix_ready',
                events: { n_events: n },
                timing: { bootMs: 0, beginMs: 1, boot: null },
              },
            });
          }
        }, 5);
      };
      w.terminate = () => {
        w.terminated = true;
      };
      (window as any).__fixStub = w;
      return w;
    };
  }, opts);
}

/**
 * Enter fix mode through the chooser (increment 5's entry) and wait for the
 * screen (stub pre-installed). The score row and the reference row both mean
 * step 1, score↔ref; any other recording is a step-2 row — the score↔ref
 * review is skipped when that row is still locked.
 */
async function enterFix(page: Page, row: string) {
  await page.click('#fix-chooser-open');
  await page.waitForSelector('.fix-chooser');
  if (row === REF_ROW || row === SYNTH_ROW) {
    await page.click('#fix-chooser-open-ref');
  } else {
    const go = page.locator(`.fix-chooser-row[data-file="${row}"] .fix-chooser-go`);
    if (await go.isDisabled()) await page.click('#fix-chooser-skip');
    await go.click();
  }
  await page.waitForFunction(() => (window as any)._listenTest.fix.active);
  // The first overlay paint is rAF-scheduled; wait for the ticks to land so
  // geometry assertions read a drawn screen, not a scheduled one.
  await page.waitForFunction(
    () => (window as any)._listenTest.fix.ticksOnPage > 0,
  );
}

const fixState = (page: Page) =>
  page.evaluate(() => (window as any)._listenTest.fix);

test.describe('42: alignment-correction fix mode (increment 2)', () => {
  test('42.1 without ?fixMode the entry still shows, nothing is prewarmed at load, and opening the chooser starts the prewarm', async ({
    page,
  }) => {
    await gotoFixMode(page, undefined, { fixMode: false });
    await page.waitForSelector(`.waveform[data-ix="${SYNTH_ROW}"]`);
    await page.waitForSelector(`.waveform[data-ix="${REF_ROW}"]`);
    await expect(page.locator('#fix-chooser-open')).toBeVisible();
    expect(await page.locator('.wf-fix-btn').count()).toBe(0); // the per-row buttons are gone for good
    expect(await page.locator('.fix-chooser').count()).toBe(0);
    // ?fixMode's load-idle prewarm fires at 2 s; past it, nothing was built.
    await page.waitForTimeout(3500);
    expect((await fixState(page)).prewarmReady, 'no prewarm before the chooser').toBe(false);
    await page.click('#fix-chooser-open');
    await page.waitForSelector('.fix-chooser');
    await page.waitForFunction(() => (window as any)._listenTest.fix.prewarmReady, null, { timeout: 15_000 });
  });

  test('42.2 with ?fixMode ONE nav button opens the chooser: step 1 is the score against the reference, step 2 lists every other recording — locked until step 1 is reviewed or skipped — and the per-row buttons are gone', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await page.waitForSelector(`.waveform[data-ix="${SYNTH_ROW}"]`);
    expect(await page.locator('.wf-fix-btn').count()).toBe(0);
    const open = page.locator('#fix-chooser-open');
    await expect(open).toBeVisible();
    await open.click();
    await page.waitForSelector('.fix-chooser');
    const r = await page.evaluate(() => {
      const q = (s: string) => document.querySelector(s) as HTMLElement | null;
      const rows = [...document.querySelectorAll('.fix-chooser-row[data-file]')].map((el) => ({
        file: (el as HTMLElement).dataset.file,
        count: el.querySelector('.fix-chooser-count')!.textContent,
        disabled: (el.querySelector('.fix-chooser-go') as HTMLButtonElement).disabled,
      }));
      return {
        step1Name: q('.fix-chooser-step[data-step="1"] .fix-chooser-name')!.textContent,
        step1Count: q('.fix-chooser-step[data-step="1"] .fix-chooser-count')!.textContent,
        step1Enabled: !(q('#fix-chooser-open-ref') as HTMLButtonElement).disabled,
        locked: !!q('.fix-chooser-step[data-step="2"].fix-chooser-locked'),
        note: q('#fix-chooser-lock-note')?.textContent ?? null,
        skip: !!q('#fix-chooser-skip'),
        rows,
        chooser: (window as any)._listenTest.fix.chooser,
      };
    });
    expect(r.step1Name).toBe(REF_ROW);
    expect(r.step1Count).toBe('not yet reviewed');
    expect(r.step1Enabled).toBe(true);
    expect(r.locked).toBe(true);
    expect(r.note).toMatch(/score ↔ reference alignment first/);
    expect(r.skip).toBe(true);
    expect(r.rows.map((x: any) => x.file).sort()).toEqual(
      ['audio-a.mp3', 'audio-c.mp3', 'audio-short.mp3'].sort(),
    );
    for (const row of r.rows) {
      expect(row.disabled).toBe(true);
      expect(row.count).toBe('no anchors');
    }
    expect(r.chooser).toEqual({ open: true, reviewed: false });
    // Skip unlocks step 2 in place; Escape closes the chooser.
    await page.click('#fix-chooser-skip');
    await expect(page.locator('#fix-chooser-skip')).toHaveCount(0);
    await expect(page.locator('.fix-chooser-step[data-step="2"].fix-chooser-locked')).toHaveCount(0);
    await expect(
      page.locator('.fix-chooser-row[data-file="audio-a.mp3"] .fix-chooser-go'),
    ).toBeEnabled();
    await expect(page.locator('.fix-chooser-step[data-step="1"] .fix-chooser-count')).toHaveText(
      'reviewed, no anchors',
    );
    await page.keyboard.press('Escape');
    await expect(page.locator('.fix-chooser')).toHaveCount(0);
    expect((await fixState(page)).chooser).toEqual({ open: false, reviewed: true });
    expect((await fixState(page)).active).toBe(false);
  });

  test('42.3 entry refused on a Verovio version-stamp mismatch, naming both versions', async ({
    page,
  }) => {
    await gotoFixMode(page, (json) => {
      json.header.verovioVersion = '5.11.0';
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    await page.waitForSelector('.lh-v6-confirm-dialog');
    const st = await fixState(page);
    expect(st.active).toBe(false);
    expect(st.lastRefusal).toContain('Verovio 5.11.0');
    expect(st.lastRefusal).toContain('runs Verovio');
    await page.click('.lh-v6-confirm-ok');
    // The app is untouched: the pane still shows the waveforms.
    await expect(page.locator('#waveforms')).toBeVisible();
    expect(await page.locator('#fix-mode').count()).toBe(0);
  });

  test('42.4 entry refused on an expansion-options stamp', async ({
    page,
  }) => {
    await gotoFixMode(page, (json) => {
      json.header.verovioOptions = { expand: 'expansion-default' };
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    await page.waitForSelector('.lh-v6-confirm-dialog');
    const st = await fixState(page);
    expect(st.active).toBe(false);
    expect(st.lastRefusal).toContain('expansion-default');
    expect(st.lastRefusal).toContain('expandNever');
  });

  test('42.5 entry refused when stored quarters differ from a fresh render', async ({
    page,
  }) => {
    await gotoFixMode(page, (json) => {
      json.body.score.score_onset[3] += 0.25;
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    await page.waitForSelector('.lh-v6-confirm-dialog');
    const st = await fixState(page);
    expect(st.active).toBe(false);
    expect(st.lastRefusal).toMatch(/1 of 725 score_onset quarters differ/);
    expect(st.lastRefusal).toContain('first at event 3');
    expect(st.lastRefusal).toContain('no Verovio version stamp');
  });

  // An edited score (a tempo mark over grace notes, a tie) moves events a
  // little in quarters. Simulated by nudging the STORED tables instead: events
  // 6 and 14 (both well clear of their neighbours) sit 0.05 q early, event 7's
  // end 0.5 q late, and event 6's synth time is stale.
  const STALE_SHA = '0'.repeat(64);
  const nudge = (json: any) => {
    const s = json.body.score;
    const orig = {
      on6: s.score_onset[6],
      on10: s.score_onset[10],
      on14: s.score_onset[14],
      synth6: s.synth_onset[6],
      ref: s.ref_onset.slice(),
    };
    s.score_onset[6] -= 0.05;
    s.score_onset[14] -= 0.05;
    s.score_offset[7] += 0.5;
    s.synth_onset[6] += 1;
    json.header.meiSha256 = STALE_SHA;
    json.header.corrections = {
      version: 1,
      base: null,
      anchors: [
        { i: 6, q: s.score_onset[6], t: s.ref_onset[6], kind: 'approve', ts: null },
        { i: 10, q: s.score_onset[10], t: s.ref_onset[10], kind: 'approve', ts: null },
      ],
      gaps: [],
      // An audio-to-audio anchor laid on (nudged) event 14: its q is a hint.
      audio: {
        'audio-a.mp3': {
          base: null,
          anchors: [
            {
              refT: s.ref_onset[14],
              t: s.ref_onset[14] + 0.3,
              kind: 'drag',
              ts: null,
              i: 14,
              q: s.score_onset[14],
            },
          ],
        },
      },
    };
    return orig;
  };

  test('42.36 a score edited since the alignment is offered a re-base: Cancel leaves it untouched, Re-base takes the fresh quarters, the anchors follow, recording times stay', async ({
    page,
  }) => {
    let orig: any;
    await gotoFixMode(page, (json) => {
      orig = nudge(json);
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    const dialog = page.locator('.lh-v6-confirm-dialog');
    await expect(dialog).toContainText(
      "The score's MEI has changed since this alignment was made: 2 events " +
        'moved by at most 0.05 quarter; the end of 1 event moved. Re-base ' +
        'onto the current score?',
    );
    let st = await fixState(page);
    expect(st.lastRefusal).toBeNull();
    expect(st.lastRebase.plan).toMatchObject({
      onsetsMoved: 2,
      offsetsMoved: 1,
    });

    // Cancel: no entry, nothing changed.
    await page.click('.lh-v6-confirm-cancel');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.lastRebase?.accepted === false,
    );
    st = await fixState(page);
    expect(st.active).toBe(false);
    expect(await page.locator('#fix-mode').count()).toBe(0);
    let json = await page.evaluate(() => (window as any)._listenTest.alignmentJSON);
    expect(json.body.score.score_onset[6]).toBeCloseTo(orig.on6 - 0.05, 9);
    expect(json.header.rebased).toBeUndefined();
    expect(json.header.meiSha256).toBe(STALE_SHA);

    // Re-base: the entry proceeds on the current score.
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    await page.click('.lh-v6-confirm-ok');
    await page.waitForFunction(() => (window as any)._listenTest.fix.active);
    st = await fixState(page);
    expect(st.lastRefusal).toBeNull();
    expect(st.lastRebase.accepted).toBe(true);
    expect(st.nEvents).toBe(725);

    json = await page.evaluate(() => (window as any)._listenTest.alignmentJSON);
    const s = json.body.score;
    expect(s.score_onset[6]).toBeCloseTo(orig.on6, 9);
    expect(s.score_onset[14]).toBeCloseTo(orig.on14, 9);
    expect(s.synth_onset[6]).toBeCloseTo(orig.synth6, 3);
    expect(s.ref_onset).toEqual(orig.ref);
    // The anchor on a moved event follows it; the other was already right.
    const anchors = json.header.corrections.anchors;
    expect(anchors.find((a: any) => a.i === 6).q).toBeCloseTo(orig.on6, 9);
    expect(anchors.find((a: any) => a.i === 10).q).toBeCloseTo(orig.on10, 9);
    expect(
      st.corrections.anchors.find((a: any) => a.i === 6).q,
    ).toBeCloseTo(orig.on6, 9);
    // The audio-to-audio anchor's q hint follows too; its times stay.
    for (const target of [
      json.header.corrections.audio['audio-a.mp3'].anchors[0],
      st.corrections.audio['audio-a.mp3'].anchors[0],
    ]) {
      expect(target.q).toBeCloseTo(orig.on14, 9);
      expect(target.refT).toBe(orig.ref[14]);
      expect(target.t).toBe(orig.ref[14] + 0.3);
      expect(target.kind).toBe('drag');
    }
    expect(json.header.rebased).toMatchObject({
      onsetsMoved: 2,
      offsetsMoved: 1,
      maxOnsetShiftQ: 0.05,
      anchorsMoved: 1,
      audioAnchorsMoved: 1,
    });
    expect(Date.parse(json.header.rebased.at)).not.toBeNaN();
    // 2c: the hash now names the MEI the tables were re-based onto.
    const mei = fs.readFileSync(
      path.join(FIXTURES_DIR, 'Schumann-Clara_Romanze-ohne-Opuszahl_a-Moll.mei'),
    );
    expect(json.header.meiSha256).toBe(
      createHash('sha256').update(mei).digest('hex'),
    );
    // In memory only, so there is unsaved work to save.
    expect(
      await page.evaluate(() => (window as any)._listenTest.hasUnsavedWork),
    ).toBe(true);
  });

  test('42.37 a shift beyond what an edit can move an event still refuses, naming the MEI change', async ({
    page,
  }) => {
    await gotoFixMode(page, (json) => {
      json.body.score.score_onset[6] -= 0.2;
      json.header.meiSha256 = STALE_SHA;
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    await page.waitForSelector('.lh-v6-confirm-dialog');
    const st = await fixState(page);
    expect(st.active).toBe(false);
    expect(st.lastRebase).toBeNull();
    expect(st.lastRefusal).toMatch(/1 of 725 score_onset quarters differ/);
    expect(st.lastRefusal).toContain(
      "the score's MEI has changed since this alignment was made",
    );
    expect(st.lastRefusal).toContain(
      'too far to re-base onto the current score: event 6 moved 0.2 quarter',
    );
  });

  test('42.38 a small shift that changes the order of neighbouring events still refuses', async ({
    page,
  }) => {
    await gotoFixMode(page, (json) => {
      // Events 3–5 share an onset: moving 4 alone off it could pair events
      // with the wrong neighbours.
      json.body.score.score_onset[4] += 0.05;
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    await page.waitForSelector('.lh-v6-confirm-dialog');
    const st = await fixState(page);
    expect(st.active).toBe(false);
    expect(st.lastRebase).toBeNull();
    expect(st.lastRefusal).toContain('events 3 and 4 changed order');
  });

  // An edit that changes the number of events (#41: accented grace slides
  // re-encoded as unaccented, each principal leaving the event it shared).
  // Simulated on the stored tables: two events missing from them are events
  // the current score ADDED; one extra event in them is one it REMOVED.
  const TABLE_KEYS = [
    'score_onset',
    'score_offset',
    'ref_onset',
    'ref_offset',
    'synth_onset',
    'synth_offset',
  ];

  test('42.49 a score that gained events is offered a re-base: kept events keep their recording times, the added ones are interpolated from their neighbours, the anchors follow their events, and the main view rebuilds its synth grid at exit', async ({
    page,
  }) => {
    let orig: any;
    const logs: string[] = [];
    page.on('console', (m) => logs.push(m.text()));
    await gotoFixMode(page, (json) => {
      const s = json.body.score;
      orig = Object.fromEntries(TABLE_KEYS.map((k) => [k, s[k].slice()]));
      // Events 22 and 23 (quarters 9 and 9.5, each alone at its onset).
      for (const k of TABLE_KEYS) s[k].splice(22, 2);
      json.header.meiSha256 = STALE_SHA;
      json.header.corrections = {
        version: 1,
        base: null,
        anchors: [
          { i: 10, q: s.score_onset[10], t: s.ref_onset[10], kind: 'approve', ts: null },
          { i: 26, q: s.score_onset[26], t: s.ref_onset[26], kind: 'drag', ts: null },
        ],
        gaps: [],
      };
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    const dialog = page.locator('.lh-v6-confirm-dialog');
    await expect(dialog).toContainText(
      "The score's MEI has changed since this alignment was made: 2 events " +
        'added. Re-base onto the current score?',
    );
    await expect(dialog).toContainText('An added event takes its recording time from its neighbours');
    await expect(dialog).not.toContainText('dropped');
    let st = await fixState(page);
    expect(st.lastRefusal).toBeNull();
    expect(st.lastRebase.plan).toMatchObject({ eventsAdded: 2, eventsRemoved: 0, anchorsToDrop: 0 });

    await page.click('.lh-v6-confirm-ok');
    await page.waitForFunction(() => (window as any)._listenTest.fix.active);
    st = await fixState(page);
    expect(st.nEvents).toBe(725);
    const json = await page.evaluate(() => (window as any)._listenTest.alignmentJSON);
    const s = json.body.score;
    expect(s.score_onset).toEqual(orig.score_onset);
    expect(s.score_offset).toEqual(orig.score_offset);
    expect(s.synth_onset.length).toBe(725);
    for (let k = 0; k < 725; k++) {
      if (k === 22 || k === 23) continue;
      expect(s.ref_onset[k]).toBe(orig.ref_onset[k]);
      expect(s.ref_offset[k]).toBe(orig.ref_offset[k]);
    }
    // Interpolated in quarters between events 21 (8.5 q) and 24 (10 q).
    const pace = (orig.ref_onset[24] - orig.ref_onset[21]) / (10 - 8.5);
    for (const k of [22, 23]) {
      const t = orig.ref_onset[21] + (orig.score_onset[k] - 8.5) * pace;
      expect(s.ref_onset[k]).toBeCloseTo(t, 9);
      expect(s.ref_offset[k]).toBeCloseTo(
        t + (orig.score_offset[k] - orig.score_onset[k]) * pace,
        9,
      );
    }
    // The anchors follow their events: 10 stays, stored 26 is now 28.
    const want = [
      { i: 10, q: orig.score_onset[10] },
      { i: 28, q: orig.score_onset[28] },
    ];
    for (const list of [json.header.corrections.anchors, st.corrections.anchors]) {
      expect(list.map((a: any) => ({ i: a.i, q: a.q }))).toEqual(want);
    }
    expect(json.header.rebased).toMatchObject({
      eventsAdded: 2,
      eventsRemoved: 0,
      onsetsMoved: 0,
      anchorsMoved: 1,
      anchorsDropped: 0,
    });
    expect(json.header.meiSha256).not.toBe(STALE_SHA);

    // Nothing corrected, yet the synth grid is rebuilt from the new tables.
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await expect
      .poll(() => logs.some((l) => l.includes("main view's synth grid recomputed")))
      .toBe(true);
    expect(logs.filter((l) => l.includes('recompute failed'))).toEqual([]);
  });

  test('42.50 a score that lost an event: the re-base drops it, warns of the anchor on it, and drops that anchor', async ({
    page,
  }) => {
    let orig: any;
    await gotoFixMode(page, (json) => {
      const s = json.body.score;
      orig = Object.fromEntries(TABLE_KEYS.map((k) => [k, s[k].slice()]));
      // An extra stored event at 11.75 q, between events 29 and 30.
      const extra: any = {
        score_onset: 11.75,
        score_offset: 11.875,
        ref_onset: (s.ref_onset[29] + s.ref_onset[30]) / 2,
        ref_offset: s.ref_onset[30],
        synth_onset: (s.synth_onset[29] + s.synth_onset[30]) / 2,
        synth_offset: s.synth_onset[30],
      };
      for (const k of TABLE_KEYS) s[k].splice(30, 0, extra[k]);
      json.header.meiSha256 = STALE_SHA;
      json.header.corrections = {
        version: 1,
        base: null,
        anchors: [
          { i: 30, q: 11.75, t: extra.ref_onset, kind: 'drag', ts: null },
          { i: 40, q: s.score_onset[40], t: s.ref_onset[40], kind: 'drag', ts: null },
        ],
        gaps: [],
      };
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    const dialog = page.locator('.lh-v6-confirm-dialog');
    await expect(dialog).toContainText('changed since this alignment was made: 1 event removed.');
    await expect(dialog).toContainText('1 anchor on removed events will be dropped.');
    await page.click('.lh-v6-confirm-ok');
    await page.waitForFunction(() => (window as any)._listenTest.fix.active);
    const st = await fixState(page);
    expect(st.nEvents).toBe(725);
    const json = await page.evaluate(() => (window as any)._listenTest.alignmentJSON);
    expect(json.body.score.score_onset).toEqual(orig.score_onset);
    expect(json.body.score.ref_onset).toEqual(orig.ref_onset);
    for (const list of [json.header.corrections.anchors, st.corrections.anchors]) {
      expect(list.map((a: any) => a.i)).toEqual([39]);
    }
    expect(json.header.rebased).toMatchObject({
      eventsAdded: 0,
      eventsRemoved: 1,
      anchorsDropped: 1,
    });
  });

  test('42.51 an added event inside an unscored gap refuses, naming the gap', async ({
    page,
  }) => {
    await gotoFixMode(page, (json) => {
      const s = json.body.score;
      for (const k of TABLE_KEYS) s[k].splice(22, 1);
      // The gap spans stored events 21 and 22 — the fresh event 22 lies between.
      json.header.corrections = {
        version: 1,
        base: null,
        anchors: [
          { i: 21, q: null, t: s.ref_onset[21], kind: 'gap', ts: null },
          { i: 22, q: null, t: s.ref_onset[22], kind: 'gap', ts: null },
        ],
        gaps: [{ i: 21, tEnd: s.ref_onset[21], tResume: s.ref_onset[22], ts: null }],
      };
    });
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.click('#fix-chooser-open-ref');
    await page.waitForSelector('.lh-v6-confirm-dialog');
    const st = await fixState(page);
    expect(st.active).toBe(false);
    expect(st.lastRebase).toBeNull();
    expect(st.lastRefusal).toContain('has 725 events but the stored alignment has 724');
    expect(st.lastRefusal).toContain(
      'too far to re-base onto the current score: an added or removed event ' +
        'falls inside the unscored gap between events 21 and 22',
    );
  });

  test('42.6 entry replaces the content pane with the score over the strip', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await expect(page.locator('#fix-mode')).toBeVisible();
    await expect(page.locator('#waveforms')).toBeHidden();
    // A real page-fit score render with notes, not an empty svg.
    expect(
      await page.locator('.fix-score-svg g.note').count(),
    ).toBeGreaterThan(20);
    await expect(page.locator('.fix-page-label')).toHaveText(/^Page\s*\/ \d+$/);
    await expect(page.locator('#fix-page-input')).toHaveValue('1');
    const st = await fixState(page);
    expect(st.mode).toBe('score-ref');
    expect(st.refFile).toBe(REF_ROW);
    expect(st.nEvents).toBe(725);
    expect(st.pageCount).toBeGreaterThan(1);
    expect(st.stripHasWave).toBe(true);
    // The first onset is selected and its notes are highlighted in the score.
    expect(st.selGroup).toBe(0);
    expect(
      await page.locator('.fix-score-svg .fix-note-sel').count(),
    ).toBeGreaterThan(0);
    // The score pane dominates the layout (~85/15 ruling).
    const heights = await page.evaluate(() => ({
      score: document.querySelector('.fix-score')!.clientHeight,
      strip: document.querySelector('.fix-strip')!.clientHeight,
      root: document.getElementById('fix-mode')!.clientHeight,
    }));
    expect(heights.score).toBeGreaterThan(heights.strip * 3);
    expect(heights.score + heights.strip).toBeGreaterThan(heights.root * 0.7);
  });

  test('42.7 every onset of the current page draws a tick; connectors span to the strip', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, SYNTH_ROW); // the score row means step 1: score↔ref on the reference
    const st = await fixState(page);
    expect(st.entryFile).toBe(REF_ROW);
    expect(st.mode).toBe('score-ref');
    expect(st.pageGroupCount).toBeGreaterThan(10);
    expect(st.ticksOnPage).toBe(st.pageGroupCount);
    expect(st.connectorCount).toBeGreaterThan(0);
    expect(st.connectorCount).toBeLessThanOrEqual(st.pageGroupCount);
    // The strip viewport covers the page's onsets: a real sub-window of the
    // recording, not the whole piece.
    const dur = await page.evaluate(
      () =>
        (window as any)._listenTest.session.waveformPeaks['audio-b.mp3']
          .duration,
    );
    expect(st.stripWindow.t1 - st.stripWindow.t0).toBeLessThan(dur * 0.5);
  });

  test('42.8 onset-skip buttons move the selection and the highlight follows', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    const before = await page.evaluate(() =>
      [...document.querySelectorAll('.fix-note-sel')].map((n) => n.id),
    );
    await page.click('.fix-onset-next');
    await page.click('.fix-onset-next');
    let st = await fixState(page);
    expect(st.selGroup).toBe(2);
    await page.click('.fix-onset-prev');
    st = await fixState(page);
    expect(st.selGroup).toBe(1);
    const after = await page.evaluate(() =>
      [...document.querySelectorAll('.fix-note-sel')].map((n) => n.id),
    );
    expect(after.length).toBeGreaterThan(0);
    expect(after).not.toEqual(before);
  });

  test('42.9 clicking a score note selects its onset', async ({ page }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    // Click notes until one resolves to an onset group (a note without a
    // timemap entry is legal and simply not selectable); the fixture's page 1
    // resolves almost all, so this settles on the first or second try.
    const result = await page.evaluate(() => {
      const notes = [
        ...document.querySelectorAll('.fix-score-svg g.note'),
      ] as SVGGElement[];
      for (let i = 10; i < Math.min(notes.length, 60); i++) {
        notes[i].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        if (notes[i].classList.contains('fix-note-sel')) {
          return {
            clicked: notes[i].id,
            sel: (window as any)._listenTest.fix.selGroup,
          };
        }
      }
      return null;
    });
    expect(result).not.toBeNull();
    expect(result!.sel).toBeGreaterThan(0);
  });

  test('42.10 page turn advances the score and the strip window follows', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    const before = await fixState(page);
    await page.click('#skip-end');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 2,
    );
    const after = await fixState(page);
    expect(after.page).toBe(2);
    // Selection lands on the new page's first onset…
    expect(after.selPage).toBe(2);
    expect(after.selGroup).toBeGreaterThan(before.pageGroupCount - 1);
    // …and the strip viewport moved forward in reference time.
    expect(after.stripWindow.t0).toBeGreaterThan(before.stripWindow.t0);
    await expect(page.locator('#fix-page-input')).toHaveValue('2');
  });

  test('42.40 first / last page sit at the transport\'s two ends (the loop button after the last) in correction mode only; Home and End do the same; the page number is a field that takes a typed page', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await expect(page.locator('#fix-page-first')).toBeHidden();
    await expect(page.locator('#fix-page-last')).toBeHidden();
    await enterFix(page, REF_ROW);
    const n = (await fixState(page)).pageCount;
    expect(n).toBeGreaterThan(2);
    // At the row's ends (the loop button follows last page, 0.175.0), spaced
    // like their neighbours (skip-back sits flush against seek-back, so first
    // page sits flush against skip-back).
    const ends = await page.evaluate(() => {
      const r = (id: string) => document.getElementById(id)!.getBoundingClientRect();
      return {
        before: r('skip-back').left - r('fix-page-first').right,
        after: r('fix-page-last').left - r('skip-end').right,
        inner: r('seek-back').left - r('skip-back').right,
      };
    });
    expect(Math.abs(ends.before - ends.inner)).toBeLessThan(1);
    expect(Math.abs(ends.after - ends.inner)).toBeLessThan(1);
    const at = async (p: number) => {
      await page.waitForFunction((p) => (window as any)._listenTest.fix.page === p, p);
      await expect(page.locator('#fix-page-input')).toHaveValue(String(p));
      expect((await fixState(page)).selPage).toBe(p); // the selection lands on that page
    };
    await page.click('#fix-page-last');
    await at(n);
    await page.click('#fix-page-first');
    await at(1);
    await page.keyboard.press('End');
    await at(n);
    await page.keyboard.press('Home');
    await at(1);
    // The field: a typed page and Enter goes there; out of range clamps;
    // Escape abandons the typing and shows the current page again.
    await page.fill('#fix-page-input', '2');
    await page.press('#fix-page-input', 'Enter');
    await at(2);
    await page.fill('#fix-page-input', '999');
    await page.press('#fix-page-input', 'Enter');
    await at(n);
    await page.fill('#fix-page-input', '1');
    await page.press('#fix-page-input', 'Escape');
    await expect(page.locator('#fix-page-input')).toHaveValue(String(n));
    expect((await fixState(page)).page).toBe(n);
    // Typing in the field does not reach the correction screen's keys.
    await page.fill('#fix-page-input', '');
    await page.press('#fix-page-input', 'Home');
    expect((await fixState(page)).page).toBe(n);
    await page.press('#fix-page-input', 'Escape');
    await page.click('#fix-exit');
    await expect(page.locator('#fix-page-first')).toBeHidden();
  });

  test('42.41 the chooser reports each row\'s total markers once the prewarm has built the onset groups: the same count for step 1 and every recording, the count a session then shows; before that the rows read as before', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await page.waitForSelector('.fix-chooser');
    const totals = () =>
      page.evaluate(() => ({
        ready: (window as any)._listenTest.fix.prewarmReady,
        spans: [...document.querySelectorAll('.fix-chooser-total')].map((el) => ({
          hidden: (el as HTMLElement).hidden,
          text: el.textContent,
          row: (el.closest('.fix-chooser-row') as HTMLElement).dataset.file ?? 'step1',
        })),
      }));
    const before = await totals();
    // Step 1 and every recording with a grid on the reference raster.
    expect(before.spans.map((s) => s.row).sort()).toEqual(
      ['step1', 'audio-a.mp3', 'audio-c.mp3', 'audio-short.mp3'].sort(),
    );
    if (!before.ready) {
      for (const s of before.spans) expect(s).toMatchObject({ hidden: true, text: '' });
    }
    // The prewarm lands while the chooser is open: the totals fill in place.
    await page.waitForFunction(() => (window as any)._listenTest.fix.prewarmReady);
    await expect(page.locator('.fix-chooser-total').first()).toBeVisible();
    const after = await totals();
    const text = after.spans[0].text!;
    expect(text).toMatch(/^\d{1,3}(,\d{3})* markers ·$/);
    for (const s of after.spans) expect(s).toMatchObject({ hidden: false, text });
    await expect(page.locator('.fix-chooser-step[data-step="1"] .fix-chooser-count')).toHaveText(
      'not yet reviewed',
    );
    // The count is the ticks a session shows.
    await page.click('#fix-chooser-open-ref');
    await page.waitForFunction(() => (window as any)._listenTest.fix.active);
    const n = (await fixState(page)).groupCount;
    expect(text).toBe(`${n.toLocaleString('en-US')} markers ·`);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
  });

  test('42.42 "Go to section" lists the MEI\'s sections (not a wrapper around the whole score) and jumps to a section\'s first onset, the playhead the usual run-up before it; the menu names the section being played, but holds still while in use; names are @label, else @xml:id, else the measure range', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    // The fixture: one wrapper section around sections A1, B, and A2.
    const opts = await page.$$eval('#fix-section option', (os) =>
      os.map((o) => ({ value: (o as HTMLOptionElement).value, text: o.textContent })),
    );
    expect(opts).toEqual([
      { value: '', text: 'Go to section…' },
      { value: '0', text: 'A1' },
      { value: '1', text: 'B' },
      { value: '2', text: 'A2' },
    ]);
    expect((await fixState(page)).page).toBe(1);
    // On entry the menu already names the section being played.
    await expect(page.locator('#fix-section')).toHaveValue('0');
    // B: its first onset is selected and the playhead sits the usual run-up
    // before it; the menu then names B.
    // (The seek needs the audition buffer.)
    await page.waitForFunction(() => (window as any)._listenTest.fix.aud?.ready);
    await page.selectOption('#fix-section', '1');
    let st = await fixState(page);
    expect(st.lastSectionJump.name).toBe('B');
    const ixB = st.lastSectionJump.groupIx;
    expect(ixB).toBeGreaterThan(0);
    expect(st.selGroup).toBe(ixB);
    expect(st.page).toBe(st.selPage);
    expect(st.page).toBeGreaterThan(1);
    const pos = await page.evaluate(() => (window as any)._listenTest.fixCtl.pos());
    expect(pos).toBeCloseTo(st.selT - 0.5, 2);
    await expect(page.locator('#fix-section')).toHaveValue('1');
    // The onset before B's first lies in A1: the menu follows the selection
    // (which the playback follower keeps at the playhead).
    const cues = (await fixState(page)).sectionCues;
    await page.keyboard.press('ArrowLeft');
    expect((await fixState(page)).selGroup).toBe(ixB - 1);
    await expect(page.locator('#fix-section')).toHaveValue('0');
    // …with a brief cue that it changed.
    expect((await fixState(page)).sectionCues).toBe(cues + 1);
    await expect(page.locator('#fix-section')).toHaveClass(/fix-section-cue/);
    // A2 lies further on.
    await page.selectOption('#fix-section', '2');
    st = await fixState(page);
    expect(st.lastSectionJump.name).toBe('A2');
    const ixA2 = st.lastSectionJump.groupIx;
    expect(ixA2).toBeGreaterThan(ixB);
    const tA2 = st.selT;
    await expect(page.locator('#fix-section')).toHaveValue('2');
    // In use, the menu holds still: playback from B into A2 leaves it on its
    // prompt (so re-picking the section being played still jumps), and
    // Escape lets go of it — without leaving the session — and it catches up.
    await page.keyboard.press('ArrowLeft');
    await page.focus('#fix-section');
    await expect(page.locator('#fix-section')).toHaveValue('');
    await page.evaluate((t) => {
      const c = (window as any)._listenTest.fixCtl;
      c.seek(t - 0.3);
      c.play();
    }, tA2);
    await page.waitForFunction(
      (ix) => (window as any)._listenTest.fix.selGroup >= ix,
      ixA2,
      { timeout: 5000 },
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await expect(page.locator('#fix-section')).toHaveValue('');
    const cuesHeld = (await fixState(page)).sectionCues;
    await page.press('#fix-section', 'Escape');
    expect((await fixState(page)).active).toBe(true);
    await expect(page.locator('#fix-section')).toHaveValue('2');
    // Back from its prompt is the user's own change: no cue.
    expect((await fixState(page)).sectionCues).toBe(cuesHeld);
    // A1 goes back to the start.
    await page.selectOption('#fix-section', '0');
    expect((await fixState(page)).page).toBe(1);
    // The naming rules, on small MEI documents.
    const names = await page.evaluate(async () => {
      const { meiSections } = await import('/static/js/engine/mei-sections.js');
      const m = (id: string, n?: string) =>
        `<measure xml:id="${id}"${n ? ` n="${n}"` : ''}/>`;
      const doc = (body: string) =>
        `<?xml version="1.0"?><mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score>${body}</score></mdiv></body></music></mei>`;
      return meiSections(
        doc(
          '<section xml:id="whole">' +
            `<section label="Intro" xml:id="s1">${m('m1', '1')}${m('m2', '2')}</section>` +
            `<section xml:id="s2"><section>${m('m3', '3')}${m('m4', '7')}</section>${m('m5', '8')}</section>` +
            `<section>${m('m6', '9')}</section>` +
            '<section xml:id="empty"/>' +
            '</section>',
        ),
      );
    });
    expect(names).toEqual([
      { name: 'Intro', depth: 0, firstMeasureId: 'm1', lastMeasureId: 'm2' },
      { name: 's2', depth: 0, firstMeasureId: 'm3', lastMeasureId: 'm5' },
      { name: 'mm. 3–7', depth: 1, firstMeasureId: 'm3', lastMeasureId: 'm4' },
      { name: 'm. 9', depth: 0, firstMeasureId: 'm6', lastMeasureId: 'm6' },
    ]);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
  });

  test('42.21 the strip WAVEFORM gets the page window on first entry, not only after a page turn', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    // The decode rebuilds the strip with full-rate peaks; that rebuild is the
    // one the user hit, so wait for the engine (which the decode precedes).
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 45_000 },
    );
    const dur = await page.evaluate(
      () =>
        (window as any)._listenTest.session.waveformPeaks['audio-b.mp3']
          .duration,
    );
    // WaveSurfer decodes asynchronously even when handed peaks + duration at
    // construction, so the window applied synchronously in _buildStrip was
    // refused and the strip sat at WHOLE-PIECE zoom — with this page's ticks
    // drawn over a different stretch of audio. scrollWidth is the witness: it
    // equals clientWidth while the zoom has not landed, and duration × pps
    // once it has.
    const entry = await fixState(page);
    expect(entry.page).toBe(1);
    expect(entry.stripScroll.width).toBeGreaterThan(
      entry.stripScroll.client * 3,
    );
    expect(Math.abs(entry.stripScroll.width - dur * entry.stripPps)).toBeLessThan(3);
    expect(
      Math.abs(
        entry.stripScroll.left -
          Math.max(0, entry.stripWindow.t0 * entry.stripPps),
      ),
    ).toBeLessThan(2);

    // The user's repro as an assertion: page 1 must look the same on the way
    // back as it did on entry (it used to show the whole piece, then the page).
    await page.click('#skip-end');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 2,
    );
    await page.click('#skip-back');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 1,
    );
    const back = await fixState(page);
    expect(back.stripPps).toBeCloseTo(entry.stripPps, 6);
    expect(back.stripScroll.width).toBe(entry.stripScroll.width);
    expect(back.stripScroll.left).toBe(entry.stripScroll.left);
  });

  test('42.11 skipping back from a page\'s first onset turns the page back', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await page.click('#skip-end');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 2,
    );
    await page.click('.fix-onset-prev');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 1,
    );
    const st = await fixState(page);
    expect(st.selPage).toBe(1);
  });

  test('42.12 exit restores the pane; the fix layout stays resident for a cheap re-entry', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    const scaleBefore = await page.evaluate(
      () => (window as any)._listenTest.session.tk.getOptions().scale,
    );
    await enterFix(page, REF_ROW);
    // Fix mode re-lays the toolkit out for the pane…
    const scaleDuring = await page.evaluate(
      () => (window as any)._listenTest.session.tk.getOptions().scale,
    );
    expect(scaleDuring).not.toBe(scaleBefore);
    // Let the bootstrap reach the (stubbed) engine before exiting, so the
    // exit has a live worker session to dispose — the assertion below.
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    await page.click('#fix-exit');
    await page.waitForFunction(
      () => !(window as any)._listenTest.fix.active,
    );
    expect(await page.locator('#fix-mode').count()).toBe(0);
    await expect(page.locator('#waveforms')).toBeVisible();
    expect(await page.locator('#waveforms .waveform').count()).toBe(5);
    // …and deliberately KEEPS it at exit: under ?fixMode the fix layout is
    // resident (every remaining consumer is layout-independent), which is
    // what makes exit and re-entry cost milliseconds instead of a relayout
    // each way.
    const scaleAfter = await page.evaluate(
      () => (window as any)._listenTest.session.tk.getOptions().scale,
    );
    expect(scaleAfter).toBe(scaleDuring);
    // The worker outlives the session but its audio state is dropped.
    const disposed = await page.evaluate(() =>
      (window as any).__fixStub.posted.map((p: any) => p.type),
    );
    expect(disposed).toContain('fix_dispose');
    // Re-entry rides the derived cache the first entry built.
    await enterFix(page, REF_ROW);
    const st = await fixState(page);
    expect(st.lastEntry.usedPrewarm).toBe(true);
  });

  test('42.16 the load-idle prewarm makes the first entry instant', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    // The prewarm runs ~2 s after the load settles, at idle; it applies the
    // fix layout (resident from then on) and caches the page model.
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.prewarmReady,
      undefined,
      { timeout: 20_000 },
    );
    const scalePreEntry = await page.evaluate(
      () => (window as any)._listenTest.session.tk.getOptions().scale,
    );
    expect(scalePreEntry).toBe(40); // FIX_SCALE — the layout is already up
    await enterFix(page, REF_ROW);
    const st = await fixState(page);
    expect(st.lastEntry.usedPrewarm).toBe(true);
    expect(st.pageCount).toBeGreaterThan(1);
    expect(st.ticksOnPage).toBeGreaterThan(0);
  });

  test('42.17 a cold entry shows the loading overlay instead of appearing hung', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    // Entering immediately beats the 2 s load prewarm, and both clicks land in
    // ONE task, before the prewarm the chooser schedules can run: the slow
    // path, guard + layout at entry behind the painted overlay.
    await page.evaluate(() => {
      (document.getElementById('fix-chooser-open') as HTMLButtonElement).click();
      (document.getElementById('fix-chooser-open-ref') as HTMLButtonElement).click();
    });
    await page.waitForFunction(() => (window as any)._listenTest.fix.active);
    await page.waitForFunction(() => (window as any)._listenTest.fix.ticksOnPage > 0);
    const st = await fixState(page);
    expect(st.lastEntry.usedPrewarm).toBe(false);
    expect(st.lastEntry.spinnerShown).toBe(true);
    // The overlay is gone once the screen is drawn.
    await expect(page.locator('.fix-loading')).toBeHidden();
  });

  test('42.18 one system per page, broken at the encoded breaks', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    // Several systems on one page make the connectors cross along x, so a
    // fix-mode "page" is exactly one system (the fixture MEI has 14 sb).
    expect(await page.locator('.fix-score-svg g.system').count()).toBe(1);
    expect((await fixState(page)).pageCount).toBeGreaterThanOrEqual(10);
    await page.click('#skip-end');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 2,
    );
    expect(await page.locator('.fix-score-svg g.system').count()).toBe(1);
  });

  test('42.19 in-score connector halves paint beneath the score, emphasis follows selection', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    const read = () =>
      page.evaluate(() => {
        const outer = document.querySelector(
          '.fix-score-svg svg',
        ) as SVGSVGElement;
        const sel = outer.querySelector(
          '.fix-underlay line.fix-underlay-sel',
        ) as SVGLineElement | null;
        const vb = outer.viewBox?.baseVal;
        // Painted-position cross-check: the browser's OWN render of the
        // selected line must sit at the selected notes' x. This is the
        // assertion that catches coordinate-space bugs per engine — Firefox's
        // nested-svg getScreenCTM mapped every line to the far left of the
        // page on the first orchestral run.
        let paintedDx: number | null = null;
        if (sel) {
          const lineRect = sel.getBoundingClientRect();
          const notes = [
            ...document.querySelectorAll('.fix-score-svg .fix-note-sel'),
          ];
          if (notes.length) {
            const meanX =
              notes.reduce((s, n) => {
                const r = n.getBoundingClientRect();
                return s + r.x + r.width / 2;
              }, 0) / notes.length;
            paintedDx = Math.abs(lineRect.x + lineRect.width / 2 - meanX);
          }
        }
        return {
          // Beneath every score element = first-painted: the underlay must be
          // the page SVG's first child.
          firstIsUnderlay:
            outer.firstElementChild?.classList.contains('fix-underlay') ??
            false,
          lineCount: outer.querySelectorAll('.fix-underlay line').length,
          selCount: outer.querySelectorAll('.fix-underlay line.fix-underlay-sel')
            .length,
          selX: sel?.getAttribute('x1') ?? null,
          selY1: Number(sel?.getAttribute('y1')),
          selY2: Number(sel?.getAttribute('y2')),
          vbHeight: vb?.height ?? 0,
          paintedDx,
        };
      });
    const before = await read();
    expect(before.firstIsUnderlay).toBe(true);
    expect(before.lineCount).toBeGreaterThan(5);
    expect(before.selCount).toBe(1);
    // The line runs DOWNWARD from the onset's highest element to the page
    // box's bottom — the first orchestral run caught lines pointing up and
    // out of the page (a screen-space bottom read mid-transition).
    expect(before.selY2).toBeGreaterThan(before.selY1);
    expect(before.selY2).toBeGreaterThan(0);
    expect(before.selY2).toBeLessThanOrEqual(before.vbHeight + 1);
    // …and it PAINTS where the selected notes are.
    expect(before.paintedDx).not.toBeNull();
    expect(before.paintedDx!).toBeLessThan(3);
    // Every onset attaches to a score element: directly, or (tremolo strokes,
    // whose notes exist only in the expanded MIDI) via its generating note.
    const stats = (await fixState(page)).groupStats;
    expect(stats.orphaned).toBe(0);
    await page.click('.fix-onset-next');
    const after = await read();
    expect(after.selCount).toBe(1);
    expect(after.selX).not.toBe(before.selX);
  });

  test('42.20 the annotation chrome stands down while fix mode is open', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await expect(page.locator('.lh-v6-ribbon')).toBeVisible();
    await expect(page.locator('.lh-v6-pull-tab')).toBeVisible();
    await enterFix(page, REF_ROW);
    await expect(page.locator('.lh-v6-ribbon')).toBeHidden();
    await expect(page.locator('.lh-v6-pull-tab')).toBeHidden();
    // The point of it: the ribbon is FIXED to the viewport bottom, so it used
    // to cover the strip's lower 40 px — the anchor glyphs among them, and
    // now the playhead's lower arrowhead. The strip's own bottom edge must
    // be the thing under the cursor there.
    const atBottom = await page.evaluate(() => {
      const r = document.querySelector('.fix-strip')!.getBoundingClientRect();
      const el = document.elementFromPoint(r.x + r.width / 2, r.bottom - 3);
      return { cls: el?.className ?? null, inFix: !!el?.closest('#fix-mode') };
    });
    expect(atBottom.inFix).toBe(true);
    expect(atBottom.cls).toContain('fix-');
    // Exit gives the annotation UI back.
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await expect(page.locator('.lh-v6-ribbon')).toBeVisible();
    await expect(page.locator('.lh-v6-pull-tab')).toBeVisible();
  });

  test('42.22 the nav consolidates: Controls and Waveforms stand down, the Correction region takes their place', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    // Computed display, not toBeVisible: at this viewport the Waveforms
    // region is flex-squeezed to zero height by Controls above it, so it is
    // already "not visible" while being perfectly present — and it is the
    // display the consolidation actually changes.
    const shown = () =>
      page.evaluate(() =>
        ['region-controls', 'region-waveforms'].map(
          (id) => getComputedStyle(document.getElementById(id)!).display,
        ),
      );
    expect((await shown()).every((d) => d !== 'none')).toBe(true);
    expect(await page.locator('#region-fix').count()).toBe(0);
    await enterFix(page, REF_ROW);
    // Both regions drive things fix mode has hidden, so neither may sit there
    // inert: they go, and the correction controls arrive in their place.
    expect(await shown()).toEqual(['none', 'none']);
    await expect(page.locator('#region-fix')).toBeVisible();
    // Everything the header used to carry is in the region — and IN it, not
    // merely present somewhere on the page. The exit alone is not: it is the
    // round × at the score pane's top-right (a nav button fell off screen in
    // a short window), inside the fix root, with Escape as its keyboard twin.
    await expect(page.locator('#region-fix #fix-exit')).toHaveCount(0);
    await expect(page.locator('#fix-mode > #fix-exit.fix-exit-corner')).toHaveCount(1);
    await expect(page.locator('#fix-exit')).toHaveAttribute('title', /returns to the listening mode/);
    for (const sel of [
      '#fix-auto-page',
      '#fix-auto-replay',
      '.fix-speed',
      '.fix-balance',
      '.fix-title',
      '.fix-page-label',
    ]) {
      await expect(page.locator(`#region-fix ${sel}`)).toHaveCount(1);
    }
    // No header over the score: the content pane is score + gap + strip, and
    // _measurePaneDims's skeleton has to agree with that or every entry
    // silently loses its prewarm.
    expect(await page.locator('.fix-header').count()).toBe(0);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    expect((await shown()).every((d) => d !== 'none')).toBe(true);
    expect(await page.locator('#region-fix').count()).toBe(0);
  });

  test('42.23 the main transport drives the correction screen, and is given back at exit', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    const titlesBefore = await page.evaluate(() =>
      ['skip-back', 'seek-back', 'playpause', 'seek-fwd', 'skip-end', 'mark'].map(
        (id) => document.getElementById(id)!.title,
      ),
    );
    await enterFix(page, REF_ROW);
    // Every button says what it now does; the outer pair also swap their
    // glyphs, since "to the start / to the end" would be a lie about a page.
    const titlesDuring = await page.evaluate(() =>
      ['skip-back', 'seek-back', 'playpause', 'seek-fwd', 'skip-end', 'mark'].map(
        (id) => document.getElementById(id)!.title,
      ),
    );
    expect(titlesDuring[0]).toContain('Previous page');
    expect(titlesDuring[1]).toContain('Previous onset');
    expect(titlesDuring[4]).toContain('Next page');
    // toBeVisible, not isVisible(): the glyph swap is a CSS class change on
    // <body>, and only the retrying assertion waits for it to resolve (the
    // one-shot read is green on Chromium and racy on Firefox).
    await expect(page.locator('#skip-end .icon-fix-mode')).toBeVisible();
    await expect(page.locator('#skip-end .icon-listen-mode')).toBeHidden();
    // Markers are listen mode's: the mark button stands down while correcting.
    await expect(page.locator('#mark')).toBeHidden();
    // The outer pair turn pages…
    const p0 = (await fixState(page)).page;
    await page.click('#skip-end');
    await page.waitForFunction(
      (p) => (window as any)._listenTest.fix.page > p,
      p0,
    );
    await page.click('#skip-back');
    await page.waitForFunction(
      (p) => (window as any)._listenTest.fix.page === p,
      p0,
    );
    // …and the inner pair step onsets.
    const sel0 = (await fixState(page)).selGroup;
    await page.click('#seek-fwd');
    await page.waitForFunction(
      (s) => (window as any)._listenTest.fix.selGroup !== s,
      sel0,
    );
    await page.click('#seek-back');
    expect((await fixState(page)).selGroup).toBe(sel0);
    // Exit hands the transport back, titles and glyphs included.
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    expect(
      await page.evaluate(() =>
        ['skip-back', 'seek-back', 'playpause', 'seek-fwd', 'skip-end', 'mark'].map(
          (id) => document.getElementById(id)!.title,
        ),
      ),
    ).toEqual(titlesBefore);
    await expect(page.locator('#skip-end .icon-listen-mode')).toBeVisible();
    await expect(page.locator('#skip-end .icon-fix-mode')).toBeHidden();
    await expect(page.locator('#playpause')).toBeEnabled();
    await expect(page.locator('#mark')).toBeVisible();
  });

  test('42.13 the bootstrap posts fix_begin with decoded samples, the MIDI, and the stored params', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    // Decode of the reference recording runs first; allow it real time. (The
    // runtime warm-up's fix_boot lands before it, so wait for fix_begin itself.)
    await page.waitForFunction(
      () =>
        ((window as any).__fixStub?.posted ?? []).some((p: any) => p.type === 'fix_begin'),
      undefined,
      { timeout: 30_000 },
    );
    const { posted, duration } = await page.evaluate(() => ({
      posted: (window as any).__fixStub.posted,
      duration: (window as any)._listenTest.session.waveformPeaks[
        'audio-b.mp3'
      ].duration,
    }));
    const begin = posted.find((p: any) => p.type === 'fix_begin');
    expect(begin).toBeTruthy();
    // Mono Float32 at the aligner's 22050 Hz — the align.js decode contract.
    expect(begin.refIsF32).toBe(true);
    expect(begin.refLen).toBeGreaterThan((duration - 2) * 22050);
    expect(begin.refLen).toBeLessThan((duration + 2) * 22050);
    expect(begin.midiIsU8).toBe(true);
    expect(begin.midiLen).toBeGreaterThan(1000);
    // The STORED alignmentParams ride along — no "fast parameters" (§14).
    expect(begin.options).toEqual({
      coarse: 2,
      slack: 160,
      featureRate: 20,
      scoreDownsample: 1,
      onsetWeight: 2,
    });
    // The stub's fix_ready lands as engine readiness.
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
    );
  });

  test('42.14 a worker error surfaces on the chip and the screen stays usable', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { error: 'synthetic engine failure' });
    await enterFix(page, REF_ROW);
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'error',
      undefined,
      { timeout: 30_000 },
    );
    await expect(page.locator('.fix-chip')).toContainText(
      'synthetic engine failure',
    );
    // Still inspectable: paging works after the failure.
    await page.click('#skip-end');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 2,
    );
  });

  test('42.15 an event-count disagreement from the engine is refused as an error', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { nEvents: 3 });
    await enterFix(page, REF_ROW);
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'error',
      undefined,
      { timeout: 30_000 },
    );
    await expect(page.locator('.fix-chip')).toContainText('event count');
  });

  // --- v2 lanes (plan §14 Layout Q2): the strip is a LANE STACK ---

  test('42.24 the strip is a lane stack: waveform over spectrogram over onset curve; the toggles resize it and the prewarm fit follows', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    const geo = () =>
      page.evaluate(() => {
        const q = (s: string) => document.querySelector(s) as HTMLElement;
        return {
          score: q('.fix-score').clientHeight,
          strip: q('.fix-strip').clientHeight,
          lanes: q('.fix-lanes').clientHeight,
          wave: q('.fix-strip-ws').clientHeight,
          spec: q('.fix-lane-spec').clientHeight,
          onset: q('.fix-lane-onset').clientHeight,
          specHidden: q('.fix-lane-spec').hidden,
          onsetHidden: q('.fix-lane-onset').hidden,
          children: q('.fix-lanes').querySelectorAll('.fix-strip-ws, .fix-lane-spec, .fix-lane-onset')
            .length,
        };
      });
    let g = await geo();
    // Three lanes, on by default, each with real height, filling the lane box
    // exactly; the playhead's gutter beneath them is untouched.
    expect(g.children).toBe(3);
    expect(g.specHidden).toBe(false);
    expect(g.onsetHidden).toBe(false);
    expect(g.wave).toBeGreaterThan(16);
    expect(g.spec).toBeGreaterThan(16);
    expect(g.onset).toBeGreaterThan(8);
    expect(g.wave + g.spec + g.onset).toBeGreaterThanOrEqual(g.lanes - 3);
    expect(g.wave + g.spec + g.onset).toBeLessThanOrEqual(g.lanes);
    expect(g.strip - g.lanes).toBeGreaterThanOrEqual(8);
    // The 85/15 ruling's pin (42.6) still holds with the lanes on.
    expect(g.score).toBeGreaterThan(g.strip * 3);
    const stripWithLanes = g.strip;
    await expect(page.locator('#fix-lane-spec')).toBeChecked();
    await expect(page.locator('#fix-lane-onset')).toBeChecked();
    await expect(page.locator('#fix-snap-onsets')).toBeChecked();
    // Both lanes off: the strip returns to the waveform-only height and the
    // score pane grows into it (a re-fit, so the loading overlay comes and goes).
    await page.click('#fix-lane-spec');
    await page.click('#fix-lane-onset');
    await page.waitForFunction(() => {
      const q = (s: string) => document.querySelector(s) as HTMLElement;
      return q('.fix-lane-spec').hidden && q('.fix-lane-onset').hidden && q('.fix-loading').hidden;
    });
    await page.waitForFunction(() => (window as any)._listenTest.fix.ticksOnPage > 0);
    g = await geo();
    expect(g.strip).toBeLessThan(stripWithLanes);
    expect(g.wave).toBe(g.lanes);
    // The prewarm probe honours the toggles: exit and re-entry still ride the
    // resident fit, and the choice is sticky across sessions.
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page, REF_ROW);
    const st = await fixState(page);
    expect(st.lastEntry.usedPrewarm).toBe(true);
    expect(st.laneSpec).toBe(false);
    expect(st.laneOnset).toBe(false);
    await expect(page.locator('#fix-lane-spec')).not.toBeChecked();
    expect((await geo()).wave).toBe((await geo()).lanes);
  });

  test('42.43 the waveform switch collapses its lane without moving anything: the strip and score keep their heights, the other lanes take the room, the ticks keep their x, and the choice is sticky', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    const geo = () =>
      page.evaluate(() => {
        const q = (s: string) => document.querySelector(s) as HTMLElement;
        const f = (window as any)._listenTest.fix;
        return {
          score: q('.fix-score').clientHeight,
          strip: q('.fix-strip').clientHeight,
          lanes: q('.fix-lanes').clientHeight,
          wave: q('.fix-strip-ws').clientHeight,
          spec: q('.fix-lane-spec').clientHeight,
          onset: q('.fix-lane-onset').clientHeight,
          selTickX: f.selTickX,
          laneWave: f.laneWave,
        };
      });
    await expect(page.locator('#fix-lane-wave')).toBeChecked();
    const on = await geo();
    expect(on.laneWave).toBe(true);
    expect(on.wave).toBeGreaterThan(16);
    await page.click('#fix-lane-wave');
    await page.waitForFunction(
      () => (document.querySelector('.fix-strip-ws') as HTMLElement).clientHeight === 0,
    );
    const off = await geo();
    expect(off.laneWave).toBe(false);
    expect(off.strip).toBe(on.strip);
    expect(off.score).toBe(on.score);
    expect(off.spec).toBeGreaterThan(on.spec);
    expect(off.onset).toBeGreaterThan(on.onset);
    expect(off.spec + off.onset).toBeGreaterThanOrEqual(off.lanes - 3);
    // The WaveSurfer is still the strip's mapping: the ticks did not move.
    expect(Math.abs(off.selTickX - on.selTickX)).toBeLessThan(0.5);
    // Sticky across sessions, and the resident fit still serves re-entry.
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page, REF_ROW);
    const st = await fixState(page);
    expect(st.lastEntry.usedPrewarm).toBe(true);
    expect(st.laneWave).toBe(false);
    await expect(page.locator('#fix-lane-wave')).not.toBeChecked();
    expect((await geo()).wave).toBe(0);
    // Back on: the lanes return to their shares.
    await page.click('#fix-lane-wave');
    await page.waitForFunction(
      () => (document.querySelector('.fix-strip-ws') as HTMLElement).clientHeight > 16,
    );
    const back = await geo();
    expect(Math.abs(back.wave - on.wave)).toBeLessThanOrEqual(1);
    expect(back.strip).toBe(on.strip);
  });

  test('42.25 the lanes paint from the engine: spectrogram pixels, the onset curve, and its detected peaks as marks', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    // The lanes are requested once the engine is ready, at the lane resolution;
    // arming does not wait for them.
    const req = await page.evaluate(() =>
      (window as any).__fixStub.posted.find((p: any) => p.type === 'fix_lanes'),
    );
    expect(req).toMatchObject({ hop: 512, nMels: 64 });
    let st = await fixState(page);
    expect(st.lanes).toBeNull();
    // Reply with one peak inside the current page's window and one far away.
    const mid = (Math.max(0, st.stripWindow.t0) + st.stripWindow.t1) / 2;
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks), [mid, mid + 40]);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    st = await fixState(page);
    expect(st.lanes).toMatchObject({ hop: 512, nMels: 64, peakCount: 2 });
    expect(st.lanes.nFrames).toBeGreaterThan(1000);
    const painted = await page.evaluate(() => {
      const scan = (sel: string) => {
        const c = document.querySelector(sel) as HTMLCanvasElement;
        const { width: w, height: h } = c;
        const d = c.getContext('2d')!.getImageData(0, 0, w, h).data;
        let n = 0;
        const topCols = new Array(w).fill(0);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            if (d[(y * w + x) * 4 + 3] > 10) {
              n++;
              if (y < 6) topCols[x]++;
            }
          }
        }
        return { n, w, h, topCols };
      };
      return { spec: scan('.fix-lane-spec'), onset: scan('.fix-lane-onset') };
    });
    // The spectrogram: most of the lane carries colour (the stub's gradient).
    expect(painted.spec.w).toBeGreaterThan(100);
    expect(painted.spec.h).toBeGreaterThan(16);
    expect(painted.spec.n).toBeGreaterThan(painted.spec.w * painted.spec.h * 0.5);
    // The onset lane: the curve paints, and the detected onset is a mark
    // hanging from the lane's top at its time's x — while a column a little
    // to the right, where the curve is near-silent, has nothing at the top.
    expect(painted.onset.n).toBeGreaterThan(0);
    const x = Math.round(mid * st.stripPps - st.stripScroll.left);
    const sum = (a: number, b: number) => a + b;
    expect(painted.onset.topCols.slice(Math.max(0, x - 3), x + 4).reduce(sum, 0)).toBeGreaterThan(0);
    expect(painted.onset.topCols.slice(x + 20, x + 30).reduce(sum, 0)).toBe(0);
  });

  // --- Feedback round 1 (2026-09-02): configuration, resizing, warm-up ---

  test('42.26 the spectrogram is configurable: window size, type, overlap, bands — re-requested from the engine, sticky, hidden with the lane', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { lanes: { peaks: [10, 20] } });
    await enterFix(page, REF_ROW);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    let st = await fixState(page);
    expect(st.specCfg).toMatchObject({ nFft: 2048, window: 'hann', overlap: 0.75, nMels: 64 });
    expect(st.lanes).toMatchObject({ melHop: 512, nFft: 2048, window: 'hann', nMels: 64 });
    const cfg = page.locator('.fix-spec-cfg');
    await expect(cfg).toBeVisible();
    const lastLanesReq = () =>
      page.evaluate(() => {
        const p = (window as any).__fixStub.posted.filter((m: any) => m.type === 'fix_lanes');
        return p[p.length - 1];
      });
    // The first request asked for everything; a configuration change asks for
    // the mel alone and keeps the onset curve and its peaks.
    expect(await lastLanesReq()).toMatchObject({ what: 'all', hop: 512, nMels: 64, nFft: 2048, melHop: 512 });
    await page.selectOption('#fix-spec-nfft', '1024');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.melHop === 256);
    expect(await lastLanesReq()).toMatchObject({ what: 'mel', nFft: 1024, melHop: 256, window: 'hann', nMels: 64 });
    st = await fixState(page);
    expect(st.lanes).toMatchObject({ melHop: 256, nFft: 1024, peakCount: 2 });
    await page.selectOption('#fix-spec-window', 'blackman');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.window === 'blackman');
    await page.selectOption('#fix-spec-overlap', '0.5');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.melHop === 512);
    await page.selectOption('#fix-spec-mels', '32');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.nMels === 32);
    expect(await lastLanesReq()).toMatchObject({ what: 'mel', nFft: 1024, melHop: 512, window: 'blackman', nMels: 32 });
    // It paints at the new resolution.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    const painted = await page.evaluate(() => {
      const c = document.querySelector('.fix-lane-spec') as HTMLCanvasElement;
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 10) n++;
      return { n, total: c.width * c.height };
    });
    expect(painted.n).toBeGreaterThan(painted.total * 0.5);
    // The block hides with its lane and comes back with it.
    await page.click('#fix-lane-spec');
    await expect(cfg).toBeHidden();
    await page.click('#fix-lane-spec');
    await expect(cfg).toBeVisible();
    // Sticky: a new session asks for everything at the chosen configuration.
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page, REF_ROW);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    expect(await lastLanesReq()).toMatchObject({ what: 'all', nFft: 1024, melHop: 512, window: 'blackman', nMels: 32 });
    await expect(page.locator('#fix-spec-nfft')).toHaveValue('1024');
    await expect(page.locator('#fix-spec-mels')).toHaveValue('32');
  });

  test('42.27 the lane stack is resizable: the gap drags it against the score, lane handles drag the lanes against each other, both sticky and both honoured by the prewarm fit', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    const geo = () =>
      page.evaluate(() => {
        const q = (s: string) => document.querySelector(s) as HTMLElement;
        return {
          score: q('.fix-score').clientHeight,
          strip: q('.fix-strip').clientHeight,
          lanes: q('.fix-lanes').clientHeight,
          wave: q('.fix-strip-ws').clientHeight,
          spec: q('.fix-lane-spec').clientHeight,
          onset: q('.fix-lane-onset').clientHeight,
          handles: Array.from(document.querySelectorAll('.fix-lane-handle')).filter(
            (h) => !(h as HTMLElement).hidden,
          ).length,
        };
      });
    const settled = async () => {
      await page.waitForFunction(() => (document.querySelector('.fix-loading') as HTMLElement).hidden);
      await page.waitForFunction(() => (window as any)._listenTest.fix.ticksOnPage > 0);
    };
    const g0 = await geo();
    expect(g0.handles).toBe(2);
    let st = await fixState(page);
    expect(st.stripHeightPx).toBeNull();
    expect(st.laneWeights).toBeNull();
    // Drag the gap UP by 60 px: the strip grows by 60, the score shrinks.
    const gap = (await page.locator('.fix-gap').boundingBox())!;
    const gx = gap.x + gap.width / 2;
    const gy = gap.y + gap.height / 2;
    await page.mouse.move(gx, gy);
    await page.mouse.down();
    await page.mouse.move(gx, gy - 30, { steps: 3 });
    await page.mouse.move(gx, gy - 60, { steps: 3 });
    await page.mouse.up();
    await settled();
    const g1 = await geo();
    expect(Math.abs(g1.strip - (g0.strip + 60))).toBeLessThanOrEqual(3);
    expect(g1.score).toBeLessThan(g0.score - 50);
    st = await fixState(page);
    expect(Math.abs(st.stripHeightPx - g1.strip)).toBeLessThanOrEqual(3);
    // Drag the first lane handle (waveform | spectrogram) DOWN by 15 px: the
    // waveform gains what the spectrogram loses; the stack's total is unmoved.
    const h = (await page.locator('.fix-lane-handle').first().boundingBox())!;
    const hx = h.x + h.width / 2;
    const hy = h.y + h.height / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx, hy + 15, { steps: 3 });
    await page.mouse.up();
    await page.waitForFunction(() => (window as any)._listenTest.fix.ticksOnPage > 0);
    const g2 = await geo();
    expect(Math.abs(g2.wave - (g1.wave + 15))).toBeLessThanOrEqual(2);
    expect(Math.abs(g2.spec - (g1.spec - 15))).toBeLessThanOrEqual(2);
    expect(g2.onset).toBe(g1.onset);
    expect(g2.lanes).toBe(g1.lanes);
    st = await fixState(page);
    expect(st.laneWeights).not.toBeNull();
    // Sticky, and the prewarm probe knows the new size: re-entry rides the fit.
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page, REF_ROW);
    st = await fixState(page);
    expect(st.lastEntry.usedPrewarm).toBe(true);
    const g3 = await geo();
    expect(Math.abs(g3.strip - g1.strip)).toBeLessThanOrEqual(2);
    expect(Math.abs(g3.wave - g2.wave)).toBeLessThanOrEqual(2);
    // Double-click on the gap resets the strip to its default height.
    await page.dblclick('.fix-gap');
    await settled();
    const g4 = await geo();
    expect(Math.abs(g4.strip - g0.strip)).toBeLessThanOrEqual(3);
    expect((await fixState(page)).stripHeightPx).toBeNull();
  });

  test('42.28 the Python runtime is warmed at load-idle and at entry, so arming does not wait for it; the arming trail is recorded', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.prewarmReady,
      undefined,
      { timeout: 20_000 },
    );
    // The prewarm already booted the worker's runtime — before any entry.
    const types = () =>
      page.evaluate(() => (window as any).__fixStub.posted.map((p: any) => p.type));
    expect(await types()).toEqual(['fix_boot']);
    await enterFix(page, REF_ROW);
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    const t = await types();
    expect(t.indexOf('fix_begin')).toBeGreaterThan(t.indexOf('fix_boot'));
    const st = await fixState(page);
    expect(st.timing).toMatchObject({ worker: { bootMs: 0, beginMs: 1 } });
    expect(st.timing.decodeMs).toBeGreaterThanOrEqual(0);
    expect(st.timing.readyMs).toBeGreaterThan(0);
  });

  // --- Feedback round 2 (2026-09-02): score zoom-and-scroll, spectrogram scale + labels ---

  test('42.29 the score zooms: fit, fill width, fill height, percentages — scrolling when it overflows, connectors following the scroll, the selection scrolled into view, sticky', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    const geo = () =>
      page.evaluate(() => {
        const pane = document.querySelector('.fix-score') as HTMLElement;
        const scroller = document.querySelector('.fix-score-scroll') as HTMLElement;
        const svg = document.querySelector('.fix-score-svg svg') as SVGSVGElement;
        const r = svg.getBoundingClientRect();
        return {
          paneW: pane.clientWidth,
          paneH: pane.clientHeight,
          clientW: scroller.clientWidth,
          clientH: scroller.clientHeight,
          scrollW: scroller.scrollWidth,
          scrollH: scroller.scrollHeight,
          svgW: r.width,
          svgH: r.height,
          svgLeft: r.left - scroller.getBoundingClientRect().left,
        };
      });
    let st = await fixState(page);
    expect(st.scoreZoom).toEqual({ mode: 'fit', pct: 100 });
    const g0 = await geo();
    // Fit: the whole page inside the pane, nothing to scroll. The CONTENT box
    // (the viewBox's letterboxed paint) is the 100 % the percentages refer to.
    const content0 = st.scoreContent;
    expect(content0.w).toBeLessThanOrEqual(g0.paneW + 1);
    expect(content0.h).toBeLessThanOrEqual(g0.paneH + 1);
    expect(g0.scrollW).toBeLessThanOrEqual(g0.clientW);
    expect(g0.scrollH).toBeLessThanOrEqual(g0.clientH);
    // 75 %: narrower than the pane, so it is CENTRED (and nothing scrolls).
    await page.selectOption('#fix-score-zoom', '75');
    await page.waitForFunction(() => (window as any)._listenTest.fix.scoreZoom.pct === 75);
    let g = await geo();
    expect(Math.abs(g.svgW - 0.75 * content0.w)).toBeLessThanOrEqual(3);
    expect(Math.abs(g.svgLeft - (g.clientW - g.svgW) / 2)).toBeLessThanOrEqual(2);
    expect(g.scrollW).toBeLessThanOrEqual(g.clientW);
    // The pane the prewarm measures did not move: the scroller took the change.
    expect(g.paneW).toBe(g0.paneW);
    expect(g.paneH).toBe(g0.paneH);
    // No "fill height" (dropped in round 3: fit does its job).
    expect(await page.locator('#fix-score-zoom option[value="height"]').count()).toBe(0);
    // Fill width: the page spans the width exactly (for this page that is also
    // the fit, so nothing overflows).
    await page.selectOption('#fix-score-zoom', 'width');
    await page.waitForFunction(() => (window as any)._listenTest.fix.scoreZoom.mode === 'width');
    g = await geo();
    expect(Math.abs(g.svgW - g.clientW)).toBeLessThanOrEqual(2);
    expect(g.scrollW).toBeLessThanOrEqual(g.clientW);
    // 300 %: three times the fit content in both directions, both overflowing
    // (a one-system page is short — at 200 % it only just reaches the pane's
    // height).
    await page.selectOption('#fix-score-zoom', '300');
    await page.waitForFunction(() => (window as any)._listenTest.fix.scoreZoom.pct === 300);
    g = await geo();
    expect(Math.abs(g.svgW - 3 * content0.w)).toBeLessThanOrEqual(4);
    expect(Math.abs(g.svgH - 3 * content0.h)).toBeLessThanOrEqual(4);
    expect(g.scrollW).toBeGreaterThan(g.clientW);
    expect(g.scrollH).toBeGreaterThan(g.clientH);
    // The selection was scrolled into view, and the connectors follow the scroll.
    st = await fixState(page);
    const before = st.selXScore;
    const visible = await page.evaluate(() => {
      const sc = (document.querySelector('.fix-score-scroll') as HTMLElement).getBoundingClientRect();
      const n = document.querySelector('.fix-score-svg .fix-note-sel')!.getBoundingClientRect();
      return n.left >= sc.left - 1 && n.right <= sc.right + 1 && n.top >= sc.top - 1 && n.bottom <= sc.bottom + 1;
    });
    expect(visible).toBe(true);
    await page.evaluate(() => {
      const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
      sc.scrollLeft += 300;
      sc.dispatchEvent(new Event('scroll'));
    });
    await page.waitForFunction(
      (b) => Math.abs((window as any)._listenTest.fix.selXScore - (b - 300)) < 2,
      before,
    );
    // Selecting the page's last onset scrolls it into view.
    for (let k = 0; k < st.pageGroupCount - st.selGroup - 1; k++) await page.click('.fix-onset-next');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.scoreGliding); // a short glide
    const lastVisible = await page.evaluate(() => {
      const sc = (document.querySelector('.fix-score-scroll') as HTMLElement).getBoundingClientRect();
      const n = document.querySelector('.fix-score-svg .fix-note-sel')!.getBoundingClientRect();
      return n.left >= sc.left - 1 && n.right <= sc.right + 1 && n.top >= sc.top - 1 && n.bottom <= sc.bottom + 1;
    });
    expect(lastVisible).toBe(true);
    // + and − step the percentage; sticky across sessions; fit restores.
    await page.keyboard.press('Equal');
    expect((await fixState(page)).scoreZoom).toEqual({ mode: 'pct', pct: 325 });
    await page.keyboard.press('Minus');
    await page.keyboard.press('Minus');
    expect((await fixState(page)).scoreZoom).toEqual({ mode: 'pct', pct: 275 });
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page, REF_ROW);
    expect((await fixState(page)).scoreZoom).toEqual({ mode: 'pct', pct: 275 });
    await expect(page.locator('#fix-score-zoom')).toHaveValue('275');
    await page.selectOption('#fix-score-zoom', 'fit');
    await page.waitForFunction(() => (window as any)._listenTest.fix.scoreZoom.mode === 'fit');
    g = await geo();
    const contentBack = (await fixState(page)).scoreContent;
    expect(Math.abs(contentBack.w - content0.w)).toBeLessThanOrEqual(2);
    expect(g.scrollW).toBeLessThanOrEqual(g.clientW);
  });

  test('42.30 the spectrogram has a frequency scale (mel, log, linear) and optional Hz labels', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { lanes: { peaks: [10, 20] } });
    await enterFix(page, REF_ROW);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    let st = await fixState(page);
    expect(st.specCfg).toMatchObject({ scale: 'mel', labels: false });
    expect(st.lanes).toMatchObject({ scale: 'mel' });
    expect(st.lanes.bandHz).toHaveLength(64);
    const lanesReqs = () =>
      page.evaluate(() => (window as any).__fixStub.posted.filter((m: any) => m.type === 'fix_lanes'));
    const n0 = (await lanesReqs()).length;
    // A scale change re-requests the mel at that scale.
    await page.selectOption('#fix-spec-scale', 'log');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.scale === 'log');
    let reqs = await lanesReqs();
    expect(reqs).toHaveLength(n0 + 1);
    expect(reqs[reqs.length - 1]).toMatchObject({ what: 'mel', scale: 'log' });
    await page.selectOption('#fix-spec-scale', 'linear');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.scale === 'linear');
    // Labels are display-only: no request, but labels get drawn on the lane.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    expect((await fixState(page)).lanes.labelsDrawn).toBe(0);
    await page.click('#fix-spec-labels');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes.labelsDrawn > 0);
    expect((await lanesReqs()).length).toBe(n0 + 2);
    st = await fixState(page);
    expect(st.specCfg).toMatchObject({ scale: 'linear', labels: true });
    // Sticky across sessions.
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page, REF_ROW);
    await expect(page.locator('#fix-spec-scale')).toHaveValue('linear');
    await expect(page.locator('#fix-spec-labels')).toBeChecked();
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    reqs = await lanesReqs();
    expect(reqs[reqs.length - 1]).toMatchObject({ what: 'all', scale: 'linear' });
  });

  // --- Resize polish (2026-09-03, with increment 4) ---

  test('42.31 a strip drag re-fits the score without a relayout or the blanking overlay and the waveform follows the drag live; a pane resize still relayouts, under a corner spinner with the page kept visible', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    await page.waitForTimeout(300); // any entry-time observer callback has fired by now
    let st = await fixState(page);
    const base = { relayouts: st.relayouts as number, refits: st.refits as number };
    const pageCount = st.pageCount;
    const wsTransform = () =>
      page.evaluate(
        () => (document.querySelector('.fix-strip-ws > div') as HTMLElement | null)?.style.transform ?? null,
      );
    expect(await wsTransform()).toBe('');
    // Drag the gap UP by 40 px and HOLD: the waveform's host is scaled to the
    // lane's live height (the lanes are canvases and already follow), and the
    // blanking overlay never shows.
    const gap = (await page.locator('.fix-gap').boundingBox())!;
    const gx = gap.x + gap.width / 2;
    const gy = gap.y + gap.height / 2;
    await page.mouse.move(gx, gy);
    await page.mouse.down();
    await page.mouse.move(gx, gy - 20, { steps: 3 });
    await page.mouse.move(gx, gy - 40, { steps: 3 });
    const held = await wsTransform();
    expect(held).toMatch(/^scaleY\(1\.\d+\)$/);
    await expect(page.locator('.fix-loading')).toBeHidden();
    await page.mouse.up();
    await page.waitForFunction(
      (b) => (window as any)._listenTest.fix.refits === b + 1,
      base.refits,
    );
    await page.waitForFunction(() => (window as any)._listenTest.fix.ticksOnPage > 0);
    st = await fixState(page);
    // No Verovio relayout, the same page model, the connectors re-measured,
    // and the rebuilt WaveSurfer carries no transform.
    expect(st.relayouts).toBe(base.relayouts);
    expect(st.pageCount).toBe(pageCount);
    expect(st.connectorCount).toBeGreaterThan(0);
    expect(await wsTransform()).toBe('');
    await expect(page.locator('.fix-loading')).toBeHidden();
    // A real pane resize (the viewport) still relayouts — under the corner
    // spinner, with the page dimmed rather than blanked, and cleaned up after.
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.width - 160, height: vp.height + 80 });
    await page.waitForFunction(
      (b) => (window as any)._listenTest.fix.relayouts === b + 1,
      base.relayouts,
      { timeout: 20_000 },
    );
    await page.waitForFunction(() => (document.querySelector('.fix-loading') as HTMLElement).hidden);
    st = await fixState(page);
    expect(st.lastLoading).toEqual({ text: 'Re-fitting the score…', corner: true });
    expect(await page.evaluate(() => document.querySelector('#fix-mode')!.classList.contains('fix-relayout'))).toBe(false);
    expect(await page.evaluate(() => document.querySelector('.fix-loading')!.classList.contains('fix-loading-corner'))).toBe(false);
    await page.setViewportSize(vp);
  });

  test('42.32 in a short window the Correction region scrolls as one: no fieldset body scrolls on its own, no row overflows sideways, and the magnet is an icon-sized button', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await page.setViewportSize({ width: 1280, height: 640 });
    await enterFix(page, REF_ROW);
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.chipState === 'ready',
      undefined,
      { timeout: 30_000 },
    );
    const fit = await page.evaluate(() => {
      const bodies = Array.from(document.querySelectorAll('#region-fix .fix-fs .fieldset-body')) as HTMLElement[];
      const navBody = document.querySelector('#region-fix .nav-section-body') as HTMLElement;
      const btn = document.getElementById('fix-snap-sel')!.getBoundingClientRect();
      // A scrollbar needs an overflow mode that allows one; with `visible`
      // Firefox still reports a scrollHeight a few px over clientHeight for an
      // overhanging glyph, which is not a scrollbar and hides nothing.
      const canScroll = (b: HTMLElement, axis: 'overflowY' | 'overflowX') =>
        getComputedStyle(b)[axis] !== 'visible';
      return {
        fieldsets: bodies.length,
        vScrolling: bodies.filter((b) => canScroll(b, 'overflowY') && b.scrollHeight > b.clientHeight + 1).length,
        hScrolling: bodies.filter((b) => canScroll(b, 'overflowX') && b.scrollWidth > b.clientWidth + 1).length,
        overhang: Math.max(...bodies.map((b) => b.scrollHeight - b.clientHeight)),
        bodyOverflow: bodies.map((b) => getComputedStyle(b).overflowY),
        regionOverflowY: getComputedStyle(navBody).overflowY,
        regionNeedsScroll: navBody.scrollHeight > navBody.clientHeight + 1,
        magnetW: Math.round(btn.width),
        // "detected / perceived" on ONE line: both labels share a top edge;
        // so do "synth / clicks".
        radioTops: new Set(
          Array.from(document.querySelectorAll('#fix-snap-target label')).map((l) =>
            Math.round(l.getBoundingClientRect().top),
          ),
        ).size,
        earTops: new Set(
          Array.from(document.querySelectorAll('#fix-ear label')).map((l) =>
            Math.round(l.getBoundingClientRect().top),
          ),
        ).size,
        // The exit is a round button in the score pane's top-right corner, on screen.
        exit: (() => {
          const e = document.getElementById('fix-exit')!;
          const r = e.getBoundingClientRect();
          const root = document.getElementById('fix-mode')!.getBoundingClientRect();
          return {
            round: getComputedStyle(e).borderRadius,
            w: Math.round(r.width),
            h: Math.round(r.height),
            nearTop: r.top - root.top < 20,
            nearRight: root.right - r.right < 20,
            onScreen: r.bottom <= innerHeight && r.top >= 0,
          };
        })(),
      };
    });
    expect(fit.radioTops).toBe(1);
    expect(fit.earTops).toBe(1);
    expect(fit.exit.round).toBe('50%');
    expect(fit.exit.w).toBe(fit.exit.h);
    expect(fit.exit.nearTop).toBe(true);
    expect(fit.exit.nearRight).toBe(true);
    expect(fit.exit.onScreen).toBe(true);
    expect(fit.fieldsets).toBe(5);
    expect(fit.vScrolling).toBe(0);
    expect(fit.hScrolling).toBe(0);
    expect(fit.overhang, `overhang ${fit.overhang} px`).toBeLessThanOrEqual(8); // a glyph, never a hidden row
    expect(fit.bodyOverflow.every((o) => o === 'visible')).toBe(true);
    expect(fit.regionOverflowY).toBe('auto');
    // 640 px is too short for the whole column, so the region itself scrolls.
    expect(fit.regionNeedsScroll).toBe(true);
    expect(fit.magnetW).toBeLessThan(60);
  });

  test('42.33 the chooser\'s lock: opening step 1 unlocks step 2 for the load; a file that already carries score↔ref corrections starts unlocked and shows their counts; a new load locks again', async ({
    page,
  }) => {
    // (1) A fresh load: locked. Open step 1 (score↔ref), exit — unlocked, no skip needed.
    await gotoFixMode(page);
    await installWorkerStub(page);
    await page.click('#fix-chooser-open');
    await expect(
      page.locator('.fix-chooser-row[data-file="audio-a.mp3"] .fix-chooser-go'),
    ).toBeDisabled();
    await page.click('#fix-chooser-open-ref');
    await page.waitForFunction(() => (window as any)._listenTest.fix.active);
    expect((await fixState(page)).mode).toBe('score-ref');
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    expect((await fixState(page)).chooser).toEqual({ open: false, reviewed: true });
    await page.click('#fix-chooser-open');
    await expect(page.locator('#fix-chooser-skip')).toHaveCount(0);
    await expect(page.locator('#fix-chooser-lock-note')).toHaveCount(0);
    await expect(
      page.locator('.fix-chooser-row[data-file="audio-a.mp3"] .fix-chooser-go'),
    ).toBeEnabled();
    await expect(page.locator('.fix-chooser-step[data-step="1"] .fix-chooser-count')).toHaveText(
      'reviewed, no anchors',
    );
    // A row's Open enters audio mode on that recording.
    await page.click('.fix-chooser-row[data-file="audio-a.mp3"] .fix-chooser-go');
    await page.waitForFunction(() => (window as any)._listenTest.fix.active);
    const st = await fixState(page);
    expect(st.mode).toBe('audio');
    expect(st.targetFile).toBe('audio-a.mp3');
    expect(st.chooser.open).toBe(false);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);

    // (2) A fresh load locks again: the review is per load, not per browser.
    await gotoFixMode(page);
    expect((await fixState(page)).chooser).toEqual({ open: false, reviewed: false });

    // (3) A file that carries a score↔ref record: step 1 has been had. (Last:
    // the route patch below outlives this navigation on the same page.)
    await gotoFixMode(page, (json) => {
      const sc = json.body.score;
      json.header.corrections = {
        version: 1,
        base: null,
        anchors: [{ i: 5, q: sc.score_onset[5], t: sc.ref_onset[5], kind: 'approve', ts: 1 }],
        gaps: [],
      };
    });
    await page.waitForFunction(() => (window as any)._listenTest.fix.corrections.anchors.length === 1);
    expect((await fixState(page)).chooser).toEqual({ open: false, reviewed: true });
    await page.click('#fix-chooser-open');
    await expect(page.locator('.fix-chooser-step[data-step="1"] .fix-chooser-count')).toHaveText(
      '1 anchor, 0 gaps',
    );
    await expect(page.locator('#fix-chooser-skip')).toHaveCount(0);
    await expect(
      page.locator('.fix-chooser-row[data-file="audio-c.mp3"] .fix-chooser-go'),
    ).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.locator('.fix-chooser')).toHaveCount(0);
  });

  test('42.34 an open annotation drawer closes on entry and reopens on exit as it was: the same annotation, mode, and unsaved edits', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await page.locator('.lh-v6-ribbon-new').click();
    await expect(page.locator('.lh-v6-drawer.open')).toHaveCount(1);
    await page.locator('.lh-v6-drawer [data-v6-key="title"]').fill('Half-typed title');
    const before = await page.evaluate(() => {
      const v = (window as any).__annotationV6;
      return { id: v.state.getActiveId(), mode: v.uiState.getMode() };
    });

    await enterFix(page, REF_ROW);
    await expect(page.locator('.lh-v6-drawer.open')).toHaveCount(0);
    expect(await page.evaluate(() => document.body.classList.contains('lh-v6-drawer-open'))).toBe(false);

    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await expect(page.locator('.lh-v6-drawer.open')).toHaveCount(1);
    await expect(page.locator('.lh-v6-drawer [data-v6-key="title"]')).toHaveValue('Half-typed title');
    const after = await page.evaluate(() => {
      const v = (window as any).__annotationV6;
      const a = v.state.getById(v.state.getActiveId());
      return { id: a.id, mode: v.uiState.getMode(), label: a.label, dirty: a.hasUnsavedChanges };
    });
    expect(after).toEqual({ ...before, label: 'Half-typed title', dirty: true });

    // A closed drawer stays closed across a session.
    await page.evaluate(() => (window as any).__annotationV6.uiState.setDrawerOpen(false));
    await expect(page.locator('.lh-v6-drawer.open')).toHaveCount(0);
    await enterFix(page, REF_ROW);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await expect(page.locator('.lh-v6-drawer.open')).toHaveCount(0);
  });

  test('42.35 a worker stub installed after the load-idle prewarm booted the real worker still takes over: the session talks to the stub', async ({
    page,
  }) => {
    // The prewarm creates the worker ~2.2 s after navigation; a load slower
    // than that used to leave a stubbed spec on the REAL engine. Force it:
    // let the prewarm boot the real worker first, then install the stub.
    await page.addInitScript(() => {
      const W = window.Worker;
      (window as any).__realWorkers = 0;
      (window as any).Worker = function (url: string, opts: any) {
        (window as any).__realWorkers++;
        return new W(url, opts);
      };
    });
    await gotoFixMode(page);
    await page.waitForFunction(() => (window as any).__realWorkers > 0, undefined, { timeout: 15_000 });
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await page.waitForFunction(() =>
      ((window as any).__fixStub?.posted ?? []).some((p: any) => p.type === 'fix_begin'),
    );
    expect(await page.evaluate(() => (window as any).__realWorkers)).toBe(1);
  });

  test('42.39 the worker script is fetched once, before any recording, and the worker starts from it in memory', async ({
    page,
  }) => {
    // Firefox on an HTTP/1.1 server gives a host 6 connections, and the
    // recordings' <audio> elements keep theirs: a worker script requested
    // after them waited forever ("Step 2/4: align runtime…"). Chromium cannot
    // reproduce the starvation, so this pins the order that prevents it.
    const order: string[] = [];
    page.on('request', (r) => {
      const p = new URL(r.url()).pathname;
      if (p.endsWith('/js/align-worker.js')) order.push('worker');
      else if (/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(p)) order.push('audio');
    });
    await page.addInitScript(() => {
      const W = window.Worker;
      (window as any).__workerUrls = [];
      (window as any).Worker = function (url: string, opts: any) {
        (window as any).__workerUrls.push(String(url));
        return new W(url, opts);
      };
    });
    await gotoFixMode(page);
    await page.waitForFunction(() => (window as any).__workerUrls.length > 0, undefined, {
      timeout: 15_000,
    });
    expect(order).toContain('audio');
    expect(order[0]).toBe('worker');
    expect(order.filter((x) => x === 'worker')).toHaveLength(1);
    expect(await page.evaluate(() => (window as any).__workerUrls)).toEqual([
      expect.stringMatching(/^blob:/),
    ]);
  });

  // --- The continuous score (0.161.0; student usability feedback, item 8) ---

  /** Switch the open session to the continuous view and wait for its drawn
   *  screen (the one system mounted, its geometry read, its ticks painted). */
  async function toContinuous(page: Page) {
    await page.selectOption('#fix-view-mode', 'scroll');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return (f.cont?.measures ?? 0) > 0 && f.ticksOnPage > 0;
    });
  }

  /** Type a bar into the bar field and wait for the view's glide to end. */
  async function gotoBar(page: Page, bar: number) {
    await page.fill('#fix-page-input', String(bar));
    await page.press('#fix-page-input', 'Enter');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.cont.gliding);
  }

  test('42.44 the continuous score: View lays the piece out as one system, one page to the page model, over a strip at a fixed scale with the anchor\'s note above its tick; measures away from the pane are not displayed; the page field is a bar field; switching back restores the pages; the view is remembered', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    let st = await fixState(page);
    expect(st.viewMode).toBe('page');
    expect(st.cont).toBeNull();
    const pages = st.pageCount;
    expect(pages).toBeGreaterThan(1);
    await expect(page.locator('#fix-view-mode')).toHaveValue('page');
    await expect(page.locator('.fix-cont-row')).toBeHidden();

    await toContinuous(page);
    st = await fixState(page);
    expect(st.viewMode).toBe('scroll');
    expect(st.relayouts).toBe(1);
    expect(st.pageCount).toBe(1);
    expect(st.page).toBe(1);
    expect(st.pageGroupCount).toBe(st.groupCount); // every onset is on the one page
    await expect(page.locator('.fix-cont-row')).toBeVisible();
    const dom = await page.evaluate(() => {
      const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
      const measures = [...document.querySelectorAll('.fix-score-svg g.measure')] as HTMLElement[];
      return {
        cont: document.querySelector('.fix-score')!.classList.contains('fix-score-cont'),
        systems: document.querySelectorAll('.fix-score-svg g.system').length,
        measures: measures.length,
        hidden: measures.filter((m) => m.style.display === 'none').length,
        scrollW: sc.scrollWidth,
        clientW: sc.clientWidth,
        overflowX: getComputedStyle(sc).overflowX,
        stripW: (document.querySelector('.fix-strip-ws') as HTMLElement).clientWidth,
      };
    });
    expect(dom.cont).toBe(true);
    expect(dom.systems).toBe(1);
    expect(dom.measures).toBe(st.cont.measures);
    expect(st.cont.bars).toBe(dom.measures);
    // The one system is many panes wide, and most of it is not displayed.
    expect(st.cont.width).toBeGreaterThan(dom.clientW * 5);
    expect(dom.scrollW).toBeGreaterThan(st.cont.width);
    expect(dom.overflowX).toBe('hidden'); // sideways, only the view moves it
    expect(st.cont.culled).toBe(dom.hidden);
    expect(st.cont.culled).toBeGreaterThan(dom.measures / 2);
    // A fixed scale: the window is the strip's width at pps, wherever it is.
    expect((st.cont.window.t1 - st.cont.window.t0) * st.cont.pps).toBeCloseTo(dom.stripW, 0);
    // The ticks drawn are the window's, not the piece's.
    expect(st.ticksOnPage).toBeGreaterThan(0);
    expect(st.ticksOnPage).toBeLessThan(st.groupCount / 4);
    // The anchor's place in the score stands above the anchor's tick.
    const anchor = () =>
      page.evaluate(() => {
        const c = (window as any)._listenTest.fix.cont;
        const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
        const strip = document.querySelector('.fix-strip') as HTMLElement;
        const tickX = strip.getBoundingClientRect().left + (c.t - c.window.t0) * c.pps;
        const noteX = sc.getBoundingClientRect().left + c.padX + c.anchorScoreX - sc.scrollLeft;
        return noteX - tickX;
      });
    expect(Math.abs(await anchor())).toBeLessThan(1.5);
    // The page field is a bar field, by the score's own measure numbers.
    await expect(page.locator('.fix-page-prefix')).toHaveText('Bar ');
    const lastBar = (await page.locator('.fix-page-total').textContent())!.replace(/\D/g, '');
    await gotoBar(page, 30);
    await expect(page.locator('#fix-page-input')).toHaveValue('30');
    st = await fixState(page);
    expect(st.selT).toBeGreaterThanOrEqual(st.cont.window.t0);
    expect(st.selT).toBeLessThan(st.cont.window.t0 + (st.cont.window.t1 - st.cont.window.t0) / 3);
    expect(Math.abs(await anchor())).toBeLessThan(1.5); // and still, mid-piece
    await page.keyboard.press('End');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.cont.gliding);
    await expect(page.locator('#fix-page-input')).toHaveValue(lastBar);

    // Back to pages: the page model, the page field, and every measure return.
    await page.selectOption('#fix-view-mode', 'page');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return f.cont === null && f.pageCount > 1 && f.ticksOnPage > 0;
    });
    st = await fixState(page);
    expect(st.pageCount).toBe(pages);
    expect(st.relayouts).toBe(2);
    await expect(page.locator('.fix-page-prefix')).toHaveText('Page ');
    await expect(page.locator('.fix-cont-row')).toBeHidden();
    expect(
      await page.evaluate(() => ({
        cont: document.querySelector('.fix-score')!.classList.contains('fix-score-cont'),
        systems: document.querySelectorAll('.fix-score-svg g.system').length,
        pad: (document.querySelector('.fix-score-svg') as HTMLElement).style.padding,
      })),
    ).toEqual({ cont: false, systems: 1, pad: '' });

    // Remembered: a reload opens the correction screen on the continuous score.
    await toContinuous(page);
    await page.reload();
    await page.waitForFunction(() => ((window as any)._listenTest?.loadGeneration ?? 0) > 0);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await page.waitForFunction(() => ((window as any)._listenTest.fix.cont?.measures ?? 0) > 0);
    st = await fixState(page);
    expect(st.viewMode).toBe('scroll');
    expect(st.pageCount).toBe(1);
    expect(st.relayouts).toBe(0); // laid out as one system from the start
    await expect(page.locator('#fix-view-mode')).toHaveValue('scroll');
  });

  test('42.45 the continuous score\'s sticky column: once the system\'s own left edge is gone, the brace and each staff\'s clef, key signature, and meter in force stand pinned at the pane\'s left; they follow the score\'s changes, a key\'s cancelling naturals are left out, a change clef is drawn full size, no connector starts under the column, and the page view has none', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await toContinuous(page);
    let col = (await fixState(page)).cont.column;
    expect(col.rows).toBe(2);
    expect(col.signs.clef).toBeGreaterThan(2); // the piece changes clef
    expect(col.signs.key).toBeGreaterThan(2); // and key
    // At the start the system's own labels are in the pane: no column.
    expect(col.shown).toBe(false);
    await expect(page.locator('.fix-score-labels')).toBeHidden();

    const read = () =>
      page.evaluate(() => {
        const host = document.querySelector('.fix-score-labels') as HTMLElement;
        const uses = (sel: string) =>
          [...host.querySelectorAll(sel)].map((g) =>
            [...g.querySelectorAll('use')].map((u) => ({
              href: u.getAttribute('href') || u.getAttribute('xlink:href') || '',
              scale: (/scale\(([^)]*)\)/.exec(u.getAttribute('transform') || '') || [])[1] ?? null,
            })),
          );
        const pane = (document.querySelector('.fix-score') as HTMLElement).getBoundingClientRect();
        const root = (document.querySelector('#fix-mode') as HTMLElement).getBoundingClientRect();
        return {
          col: (window as any)._listenTest.fix.cont.column,
          hidden: host.hidden,
          width: host.getBoundingClientRect().width,
          ids: host.querySelectorAll('[id]').length,
          braces: host.querySelectorAll('g.grpSym').length,
          clefs: uses('.fix-labels-state g.clef'),
          keys: uses('.fix-labels-state g.keySig'),
          meters: host.querySelectorAll('.fix-labels-state g.meterSig').length,
          // Where each connector leaves the score, against the column's edge.
          connLeftOfColumn: [...document.querySelectorAll('.fix-connectors polyline')].filter((p) => {
            const x = Number((p.getAttribute('points') || '').split(/[ ,]/)[0]);
            return root.left + x < pane.left + host.getBoundingClientRect().width - 2;
          }).length,
          connectors: document.querySelectorAll('.fix-connectors polyline').length,
        };
      });

    // Walk the piece, a bar field jump at a time, and collect what the column shows.
    const bars = (await fixState(page)).cont.bars;
    const seen: Awaited<ReturnType<typeof read>>[] = [];
    for (let bar = 3; bar < bars - 2; bar += 4) {
      await gotoBar(page, bar);
      await page.waitForFunction(() => (window as any)._listenTest.fix.ticksOnPage > 0);
      seen.push(await read());
    }
    for (const s of seen) {
      expect(s.col.shown).toBe(true);
      expect(s.hidden).toBe(false);
      expect(Math.abs(s.width - s.col.px)).toBeLessThanOrEqual(1); // its own 1 px rule
      expect(s.ids).toBe(0); // clones carry no ids: the originals stay findable
      expect(s.braces).toBe(1);
      expect(s.clefs).toHaveLength(2); // a clef per staff, always
      expect(s.meters).toBe(2);
      expect(s.connectors).toBeGreaterThan(0);
      expect(s.connLeftOfColumn).toBe(0);
      // Every clef full size, whatever size the score drew the change at.
      expect(new Set(s.clefs.map((c) => c[0].scale)).size).toBe(1);
      expect(s.clefs[0][0].scale).toBe(seen[0].clefs[0][0].scale);
      // No cancelling natural, and a key signature only where there is one.
      for (const k of s.keys) {
        expect(k.length).toBeGreaterThan(0);
        expect(k.some((u) => /^#E261/.test(u.href))).toBe(false);
      }
      expect(s.col.drawn).toBe(s.clefs.length + s.keys.length + s.meters);
    }
    // The signs followed the piece: more than one state, key signatures that
    // come and go, and a lower staff whose clef changes.
    expect(new Set(seen.map((s) => s.col.key)).size).toBeGreaterThan(2);
    expect(new Set(seen.map((s) => s.keys.length))).toEqual(new Set([0, 2]));
    expect(new Set(seen.map((s) => s.clefs[1][0].href.slice(0, 5))).size).toBeGreaterThan(1);

    // The page view has no column.
    await page.selectOption('#fix-view-mode', 'page');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont === null);
    await expect(page.locator('.fix-score-labels')).toBeHidden();
    expect(await page.locator('.fix-score-labels *').count()).toBe(0);
  });

  test('42.46 the continuous score\'s scales: Stretch lays the system out wider or tighter and keeps the place; Strip sets the seconds across the strip, or matches the score\'s pace; the zoom scales the score from a fit to the pane\'s height that is capped; a pane resize lays nothing out again; all three are remembered', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await toContinuous(page);
    await gotoBar(page, 30);
    let st = await fixState(page);
    const base = st.cont;
    expect(base.spacing).toBe(0.75);
    expect(base.secPerView).toBeNull();
    await expect(page.locator('#fix-cont-spacing')).toHaveValue('0.75');
    await expect(page.locator('#fix-cont-zoom')).toHaveValue('match');
    // Fit to height, capped at the page view's own largest (1 px per unit):
    // two staves do not fill the pane.
    const paneH = await page.evaluate(
      () => (document.querySelector('.fix-score-scroll') as HTMLElement).clientHeight,
    );
    const svgH = () =>
      page.evaluate(
        () => (document.querySelector('.fix-score-svg svg') as SVGElement).getBoundingClientRect().height,
      );
    expect(base.scale).toBe(1);
    expect(await svgH()).toBeLessThan(paneH * 0.8);

    // Stretch: a tighter layout is narrower, a relayout, the place kept.
    const relayouts = st.relayouts;
    await page.selectOption('#fix-cont-spacing', '0.25');
    await page.waitForFunction(
      (w) => {
        const c = (window as any)._listenTest.fix.cont;
        return c && c.measures > 0 && c.width < w - 1;
      },
      base.width,
    );
    st = await fixState(page);
    expect(st.relayouts).toBe(relayouts + 1);
    expect(st.cont.spacing).toBe(0.25);
    expect(st.cont.width).toBeLessThan(base.width * 0.6);
    expect(st.cont.t).toBeCloseTo(base.t, 3);
    // "Match score": the strip's scale follows the score's pace.
    expect(st.cont.pps).toBeLessThan(base.pps * 0.6);

    // Strip: seconds across, at once and without a relayout.
    await page.selectOption('#fix-cont-zoom', '5');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.secPerView === 5);
    st = await fixState(page);
    expect(st.cont.window.t1 - st.cont.window.t0).toBeCloseTo(5, 1);
    expect(st.cont.t).toBeCloseTo(base.t, 3);
    expect(st.relayouts).toBe(relayouts + 1);

    // Zoom: a percentage of the (capped) fit; the strip's seconds stay as set.
    await page.selectOption('#fix-score-zoom', '150');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.scale > 1.4);
    st = await fixState(page);
    expect(st.cont.scale).toBeCloseTo(1.5, 5);
    expect(st.cont.window.t1 - st.cont.window.t0).toBeCloseTo(5, 1);
    expect(st.relayouts).toBe(relayouts + 1);

    // A narrower pane: one system at any width, so no relayout; the strip
    // still shows its 5 s.
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.width - 200, height: vp.height });
    await page.waitForFunction((r) => (window as any)._listenTest.fix.refits > r, st.refits);
    st = await fixState(page);
    expect(st.relayouts).toBe(relayouts + 1);
    expect(st.cont.window.t1 - st.cont.window.t0).toBeCloseTo(5, 1);
    expect(st.cont.t).toBeCloseTo(base.t, 3);

    // Remembered.
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('listenHere_fixPrefs')!));
    expect(prefs).toMatchObject({ viewMode: 'scroll', contSpacing: 0.25, contSecPerView: 5 });
  });

  test('42.47 the continuous score\'s zoom and wheel: the zoom list starts at 100 % (no fit, no fill, nothing below) and − stops there, while the page view keeps its own list and its fit; a wheel up-and-down over the score never travels in time: unzoomed nothing moves, zoomed the score scrolls by the wheel\'s pixels wherever the keyboard focus is, over the sticky column too; sideways it still moves the view', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    const zoomList = () =>
      page.evaluate(() =>
        [...(document.getElementById('fix-score-zoom') as HTMLSelectElement).options]
          .filter((o) => !o.hidden && !o.disabled)
          .map((o) => o.value),
      );
    const whole = ['fit', 'width', '75', '100', '125', '150', '200', '300', '400', '500', '600', '800'];
    expect(await zoomList()).toEqual(whole);
    await toContinuous(page);
    expect(await zoomList()).toEqual(['100', '125', '150', '200', '300', '400', '500', '600', '800']);
    await expect(page.locator('#fix-score-zoom')).toHaveValue('100');
    let st = await fixState(page);
    expect(st.scoreZoom).toEqual({ mode: 'fit', pct: 100 }); // the fit IS the 100 %
    expect(st.cont.scale).toBe(1);
    // + and − step it; − stops at 100 %.
    await page.keyboard.press('Equal');
    await expect(page.locator('#fix-score-zoom')).toHaveValue('125');
    expect((await fixState(page)).cont.scale).toBeCloseTo(1.25, 5);
    await page.keyboard.press('Minus');
    await page.keyboard.press('Minus');
    await expect(page.locator('#fix-score-zoom')).toHaveValue('100');
    st = await fixState(page);
    expect(st.scoreZoom).toEqual({ mode: 'fit', pct: 100 });
    expect(st.cont.scale).toBe(1);

    // The wheel, up-and-down over the score. Unzoomed there is nothing to
    // scroll, and the view does not travel for it either.
    await gotoBar(page, 30);
    const score = (await page.locator('.fix-score').boundingBox())!;
    const over = { x: score.x + score.width * 0.6, y: score.y + score.height / 2 };
    await page.mouse.move(over.x, over.y);
    st = await fixState(page);
    const at = st.cont.t;
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(150);
    st = await fixState(page);
    expect(st.cont.t).toBe(at);
    expect(st.cont.scrollTop).toBe(0);
    // Zoomed past the pane: the score scrolls by the wheel's own pixels.
    await page.selectOption('#fix-score-zoom', '300');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.scale > 2.9);
    const max = await page.evaluate(() => {
      const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
      return sc.scrollHeight - sc.clientHeight;
    });
    expect(max).toBeGreaterThan(250);
    const top = () =>
      page.evaluate(() => (document.querySelector('.fix-score-scroll') as HTMLElement).scrollTop);
    const scrolledTo = (y: number) =>
      page.waitForFunction(
        (y) => Math.abs((document.querySelector('.fix-score-scroll') as HTMLElement).scrollTop - y) < 1.5,
        y,
      );
    await page.mouse.wheel(0, -2000);
    await scrolledTo(0);
    await page.mouse.wheel(0, 120);
    await scrolledTo(120);
    // Wherever the keyboard focus is.
    await page.focus('#fix-page-input');
    await page.mouse.wheel(0, 60);
    await scrolledTo(180);
    await expect(page.locator('#fix-page-input')).toHaveValue('30');
    await page.focus('#fix-score-zoom');
    await page.mouse.wheel(0, -40);
    await scrolledTo(140);
    await expect(page.locator('#fix-score-zoom')).toHaveValue('300');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    // Over the sticky column, which does not scroll itself.
    await expect(page.locator('.fix-score-labels')).toBeVisible();
    await page.mouse.move(score.x + 12, over.y);
    await page.mouse.wheel(0, -80);
    await scrolledTo(60);
    await page.mouse.wheel(0, 5000); // and no further than the score's own end
    await scrolledTo(max);
    st = await fixState(page);
    expect(st.cont.t).toBe(at); // none of it moved the view
    expect(st.cont.scrollTop).toBeCloseTo(await top(), 0);
    // Sideways it is still the view's travel.
    await page.mouse.move(over.x, over.y);
    await page.mouse.wheel(180, 0);
    await page.waitForFunction((t) => (window as any)._listenTest.fix.cont.t > t, at);
    st = await fixState(page);
    expect(st.cont.t - at).toBeCloseTo(180 / st.cont.pps, 2);
    expect(Math.abs((await top()) - max)).toBeLessThan(1.5);

    // Back at 100 % the stored zoom is the fit, so the page view opens fitted,
    // with its whole list.
    await page.selectOption('#fix-score-zoom', '100');
    await page.waitForFunction(() => (window as any)._listenTest.fix.scoreZoom.mode === 'fit');
    await page.selectOption('#fix-view-mode', 'page');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return f.cont === null && f.pageCount > 1 && f.ticksOnPage > 0;
    });
    expect(await zoomList()).toEqual(whole);
    await expect(page.locator('#fix-score-zoom')).toHaveValue('fit');
  });

  test('42.48 the continuous score\'s Follow choice: shown only in the continuous view, Scroll by default, Page when chosen; remembered, and taken back up by a fresh load', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await expect(page.locator('#fix-cont-follow')).toBeHidden();
    await toContinuous(page);
    await expect(page.locator('#fix-cont-follow')).toBeVisible();
    await expect(page.locator('#fix-cont-follow')).toHaveValue('scroll');
    expect((await fixState(page)).cont.follow).toBe('scroll');
    await page.selectOption('#fix-cont-follow', 'page');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.follow === 'page');
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('listenHere_fixPrefs')!));
    expect(prefs).toMatchObject({ viewMode: 'scroll', contFollow: 'page' });
    // A fresh load opens on the continuous view, following by page.
    await page.reload();
    await installWorkerStub(page);
    await enterFix(page, REF_ROW);
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont?.measures > 0);
    await expect(page.locator('#fix-cont-follow')).toHaveValue('page');
    expect((await fixState(page)).cont.follow).toBe('page');
    // Back on pages, the choice is out of sight.
    await page.selectOption('#fix-view-mode', 'page');
    await expect(page.locator('#fix-cont-follow')).toBeHidden();
  });
});
