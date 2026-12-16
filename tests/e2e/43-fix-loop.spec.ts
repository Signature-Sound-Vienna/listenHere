// 43. Alignment-correction increment 3 (plan §14 D2) — the interaction loop
// on the fix-mode screen: the L/R audition (left ear = the reference
// recording, right ear = the score synth rendered through the live corrected
// map, one sample-locked stereo buffer), playback-following sounding-onset
// selection with page turns, seek-to-selected-note, tick DRAGS that lay hard
// anchors (auto-realign of the flanking segments on release + auto-replay
// from just before the previous anchor), the Enter APPROVE (zero-drag
// anchor), fix-anchor entries on listen.js's unified undo stack (snapshot semantics, off-screen hops announce themselves), the
// header.corrections durable record, and Revert-all integration.
//
// The worker is STUBBED via _listenTest.fixWorkerFactory (the spec-42 seam):
// fix_ready echoes the app's own event count and fix_realign refills the
// interior LINEARLY between the posted anchor times — deterministic values
// the assertions can predict. The real realign path is spec 41's Python
// ground truth; here the contract under test is the JS loop around it.
import { test, expect } from '../support/fixtures';
import { stubExternalMei } from '../support/helpers';
import { env } from '../support/env';
import type { Page } from '@playwright/test';

const REF_ROW = 'audio-b.mp3';
/** A non-reference recording: its row opens AUDIO-TO-AUDIO correction. */
const TARGET_ROW = 'audio-a.mp3';

/** Navigate with ?fixMode (the spec-42 helper, plus its alignment patch). */
async function gotoFixMode(
  page: Page,
  patch?: (json: any) => void,
  fixture = 'alignment.json',
  extraParams = '',
) {
  await stubExternalMei(page);
  if (patch) {
    // Predicate matcher, deliberately not a glob: the navigation URL carries
    // /static/test/ inside its ?align= query and a glob would intercept the
    // navigation itself (the spec-39 trap).
    await page.route(
      (url) => url.pathname === `/static/test/${fixture}`,
      async (route) => {
        const resp = await route.fetch();
        const json = await resp.json();
        patch(json);
        await route.fulfill({ response: resp, json });
      },
    );
  }
  const params =
    `?align=${env.baseUrl}/static/test/${fixture}` +
    `&useLocal=${env.baseUrl}/static/test&fixMode${extraParams}`;
  await page.goto(`/${params}`);
  await page.waitForFunction(
    () => ((window as any)._listenTest?.loadGeneration ?? 0) > 0,
  );
}

/**
 * Worker stub: fix_ready echoes the live event count; fix_realign refills the
 * segment interior linearly between (tA, tB) with offsets +0.05 and remaps
 * the left anchor's own offset to tA + 0.02 — all recorded on __fixStub.
 */
async function installWorkerStub(
  page: Page,
  opts: {
    realignError?: string;
    realignShort?: boolean;
    /** Hold fix_ready back until __fixStub.releaseReady() — the arming state
     *  is otherwise 5 ms wide and cannot be asserted. */
    deferReady?: boolean;
    /** Answer fix_lanes at once with synthetic lanes carrying these onset
     *  peaks (perceived attacks = peaks + patShift); without it the test
     *  calls __fixStub.sendLanes(peaks, opts) itself. */
    lanes?: { peaks: number[]; patShift?: number; byHop?: Record<number, number[]> };
    /** Score-less sessions: answer fix_ref_onsets with these reference onsets
     *  (perceived attacks = peaks + patShift, default −0.03); `byHop` gives
     *  other onsets for another detector hop (the onset menu). */
    refOnsets?: { peaks: number[]; patShift?: number; byHop?: Record<number, number[]> };
    /** Answer fix_target_realign after this many ms (default 5), so the
     *  in-flight commit can be observed. */
    targetRealignDelayMs?: number;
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
        const onsetHop = opts.hop ?? 512;
        const melHop = opts.melHop ?? 512;
        const nMels = opts.nMels ?? 64;
        const nFft = opts.nFft ?? 2048;
        const what = opts.what ?? 'all';
        const dur = 200;
        const melFrames = Math.floor((dur * sr) / melHop);
        const onsetFrames = Math.floor((dur * sr) / onsetHop);
        const mel = what === 'onset' ? null : new Uint8Array(nMels * melFrames);
        for (let m = 0; mel && m < nMels; m++) {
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
            which: opts.which, // score-less: 'ref' lanes go to the reference pane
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
            onset_smooth: opts.smooth ?? 5,
            onset_frames: onsetFrames,
            onset_t0: onsetT0,
            onset,
            peaks: what === 'mel' ? null : sorted,
            pat: what === 'mel' ? null : sorted.map((t) => t + (opts.patShift ?? 0)),
          },
        });
      };
      w.postMessage = (msg: any) => {
        const rec: any = { type: msg.type };
        if (msg.type === 'fix_begin') rec.hasMidi = msg.meiMidi != null;
        if (msg.type === 'fix_ref_onsets' || msg.type === 'fix_lanes') {
          rec.hop = msg.hop;
          rec.smooth = msg.smooth;
        }
        if (msg.type === 'fix_realign') {
          rec.iA = msg.iA;
          rec.tA = msg.tA;
          rec.iB = msg.iB;
          rec.tB = msg.tB;
          rec.priorLen = msg.priorRef?.length ?? null;
          rec.method = msg.method;
          rec.priorA = msg.priorA;
          rec.priorB = msg.priorB;
        }
        if (msg.type === 'fix_target_begin') {
          // Increment 5: the audio-to-audio target arrives (samples intact
          // here — no transfer happens in a same-thread stub).
          rec.name = msg.name;
          rec.samplesLen = msg.samples?.length ?? null;
          setTimeout(
            () =>
              w.onmessage?.({
                data: {
                  type: 'fix_target_ready',
                  name: msg.name,
                  duration: (msg.samples?.length ?? 0) / 22050,
                },
              }),
            5,
          );
        }
        if (msg.type === 'fix_target_realign') {
          rec.refA = msg.refA;
          rec.tA = msg.tA;
          rec.refB = msg.refB;
          rec.tB = msg.tB;
          rec.n = msg.rasterRef?.length ?? null;
          setTimeout(() => {
            if (o.realignShort) {
              w.onmessage?.({
                data: {
                  type: 'error',
                  message:
                    'PythonError: Traceback (most recent call last):\n' +
                    'ValueError: fix_target_realign: segment too short to align',
                },
              });
              return;
            }
            if (o.realignError) {
              w.onmessage?.({ data: { type: 'error', message: o.realignError } });
              return;
            }
            // A refill the stub can vouch for: linear between the anchors,
            // bowed by a tenth of the span in the middle so it is NOT the
            // linear fallback (the test tells the two apart).
            const span = msg.refB - msg.refA;
            const times = msg.rasterRef.map((r: number) => {
              const u = (r - msg.refA) / span;
              return msg.tA + u * (msg.tB - msg.tA) + 0.1 * span * u * (1 - u);
            });
            w.onmessage?.({
              data: { type: 'fix_target_segment', result: { times, hop: 512 } },
            });
          }, o.targetRealignDelayMs ?? 5);
        }
        if (msg.type === 'fix_lanes') {
          rec.which = msg.which;
          rec.hop = msg.hop;
          rec.nMels = msg.nMels;
          rec.nFft = msg.nFft;
          rec.window = msg.window;
          rec.melHop = msg.melHop;
          rec.what = msg.what;
          if (o.lanes) {
            setTimeout(
              () =>
                w.sendLanes(o.lanes!.byHop?.[msg.hop] ?? o.lanes!.peaks ?? [], {
                  hop: msg.hop,
                  smooth: msg.smooth,
                  nFft: msg.nFft,
                  window: msg.window,
                  melHop: msg.melHop,
                  nMels: msg.nMels,
                  what: msg.what,
                  which: msg.which,
                  patShift: o.lanes!.patShift,
                }),
              5,
            );
          }
        }
        w.posted.push(rec);
        if (msg.type === 'fix_begin') {
          const sendReady = () =>
            w.onmessage?.({
              data: {
                type: 'fix_ready',
                events: { n_events: lt.fix?.nEvents },
                timing: { bootMs: 0, beginMs: 1, boot: null },
              },
            });
          if (o.deferReady) w.releaseReady = sendReady;
          else setTimeout(sendReady, 5);
        } else if (msg.type === 'fix_ref_onsets') {
          const peaks = o.refOnsets?.byHop?.[msg.hop] ?? o.refOnsets?.peaks ?? [];
          const shift = o.refOnsets?.patShift ?? -0.03;
          setTimeout(
            () =>
              w.onmessage?.({
                data: {
                  type: 'fix_ref_onsets',
                  hop: msg.hop ?? 512,
                  smooth: msg.smooth ?? 5,
                  peaks,
                  pat: peaks.map((t) => t + shift),
                },
              }),
            5,
          );
        } else if (msg.type === 'fix_realign') {
          setTimeout(() => {
            if (o.realignShort) {
              // The real worker's refusal for a span with < 2 analysis
              // frames (message shape as Pyodide surfaces it).
              w.onmessage?.({
                data: {
                  type: 'error',
                  message:
                    'PythonError: Traceback (most recent call last):\n' +
                    'ValueError: fix_realign_segment: segment too short to align',
                },
              });
              return;
            }
            if (o.realignError) {
              w.onmessage?.({
                data: { type: 'error', message: o.realignError },
              });
              return;
            }
            const n = msg.priorRef.length;
            const on: number[] = [];
            const off: number[] = [];
            for (let k = 0; k < n; k++) {
              const t = msg.tA + ((k + 1) * (msg.tB - msg.tA)) / (n + 1);
              on.push(t);
              off.push(t + 0.05);
            }
            w.onmessage?.({
              data: {
                type: 'fix_segment',
                iA: msg.iA,
                iB: msg.iB,
                result: {
                  ref_onset: on,
                  ref_offset: off,
                  anchor_a_offset: msg.iA >= 0 ? msg.tA + 0.02 : null,
                  hop: 512,
                },
              },
            });
          }, 5);
        }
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
 * Enter fix mode through the chooser (increment 5's entry): step 1 for the
 * reference (score↔ref), a step-2 row for any other recording — skipping the
 * score↔ref review when the row is still locked. Waits for the drawn screen.
 */
async function enterViaChooser(page: Page, row: string) {
  await page.click('#fix-chooser-open');
  await page.waitForSelector('.fix-chooser');
  if (row === REF_ROW) {
    await page.click('#fix-chooser-open-ref');
  } else {
    const go = page.locator(`.fix-chooser-row[data-file="${row}"] .fix-chooser-go`);
    if (await go.isDisabled()) await page.click('#fix-chooser-skip');
    await go.click();
  }
  await page.waitForFunction(() => (window as any)._listenTest.fix.active);
  await page.waitForFunction(
    () => (window as any)._listenTest.fix.ticksOnPage > 0,
  );
}

/** Enter fix mode on the reference (score↔ref) and wait for the drawn screen. */
async function enterFix(page: Page) {
  await enterViaChooser(page, REF_ROW);
}

/** Enter fix mode on ANY row and wait for the drawn screen (a non-reference
 *  recording's row opens audio-to-audio correction of that recording). */
async function enterFixOn(page: Page, row: string) {
  await enterViaChooser(page, row);
}

/** One recording's grid as the main view holds it: an order-weighted
 *  checksum, its corners, and whether the alignment JSON still aliases the
 *  very same array (audio-to-audio edits must splice in place). */
const gridSnapshot = (page: Page, file = TARGET_ROW) =>
  page.evaluate((file) => {
    const s = (window as any)._listenTest.session;
    const g: number[] = s.alignmentGrids[file];
    const json = s.loadedAlignmentJSON.body.audio[file];
    const w = window as any;
    w.__gridRef = w.__gridRef || g;
    return {
      checksum: g.reduce((acc, v, i) => acc + v * (i + 1), 0),
      first: g[0],
      last: g[g.length - 1],
      len: g.length,
      alias: (Array.isArray(json) ? json : json.times) === g,
      sameArray: w.__gridRef === g,
    };
  }, file);

/** Reference time → a recording's time through its LIVE grid, computed in the
 *  page from the raw arrays (the spec's own arithmetic, not the module's). */
const projectInPage = (page: Page, refT: number, file = TARGET_ROW) =>
  page.evaluate(
    ({ refT, file, REF }) => {
      const s = (window as any)._listenTest.session;
      const rg: number[] = s.alignmentGrids[REF];
      const tg: number[] = s.alignmentGrids[file];
      let k = rg.findIndex((v) => v >= refT);
      if (k <= 0) k = 1;
      return tg[k - 1] + ((refT - rg[k - 1]) / (rg[k] - rg[k - 1])) * (tg[k] - tg[k - 1]);
    },
    { refT, file, REF: REF_ROW } as any,
  );

/** Wait for the correction engine (stubbed) AND the audition (real decode +
 *  synth render — allow real time). */
async function waitLoopReady(page: Page) {
  await page.waitForFunction(
    () => {
      const f = (window as any)._listenTest.fix;
      return f.chipState === 'ready' && f.aud?.ready;
    },
    undefined,
    { timeout: 45_000 },
  );
}

const fixState = (page: Page) =>
  page.evaluate(() => (window as any)._listenTest.fix);

/** Order-weighted checksum of the live ref tables (exact-restore witness). */
const refChecksum = (page: Page) =>
  page.evaluate(() => {
    const sc = (window as any)._listenTest.session.scoreAlignment;
    const sum = (a: number[]) => a.reduce((s, v, i) => s + v * (i + 1), 0);
    return { on: sum(sc.ref_onset), off: sum(sc.ref_offset) };
  });

/** Drag the SELECTED onset's tick by dxPx and wait for the commit to land. */
async function dragSelectedTick(page: Page, dxPx: number) {
  const st = await fixState(page);
  const box = (await page.locator('.fix-ticks').boundingBox())!;
  const x0 = box.x + st.selTickX;
  const y = box.y + box.height / 2;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  await page.mouse.move(x0 + dxPx, y, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(
    () => {
      const f = (window as any)._listenTest.fix;
      return !f.realignBusy && f.chipState !== 'realign';
    },
    undefined,
    { timeout: 20_000 },
  );
}

test.describe('43: alignment-correction fix mode (increment 3 — the loop)', () => {
  test('43.1 the audition arms: stereo buffer with the recording left and real synth right', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    const st = await fixState(page);
    expect(st.aud.duration).toBeGreaterThan(60);
    expect(st.aud.playing).toBe(false);
    await expect(page.locator('#playpause')).toBeEnabled();
    // Both ears hold real signal over the piece's opening (first onset ~3 s).
    const rms = await page.evaluate(() => {
      const ctl = (window as any)._listenTest.fixCtl;
      return { left: ctl.channelRms(0, 0, 12), right: ctl.channelRms(1, 0, 12) };
    });
    expect(rms.left).toBeGreaterThan(0.005);
    expect(rms.right).toBeGreaterThan(0.005);
    // The right ear is the SYNTH, not a copy of the recording.
    const same = await page.evaluate(() => {
      const a = (window as any)._listenTest.fixCtl;
      return Math.abs(a.channelRms(0, 3, 10) - a.channelRms(1, 3, 10)) < 1e-6;
    });
    expect(same).toBe(false);
  });

  test('43.2 play, playhead advance, pause holds the position', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#playpause');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.aud.playing,
    );
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.aud.time > 0.4,
      undefined,
      { timeout: 10_000 },
    );
    await page.click('#playpause');
    const st = await fixState(page);
    expect(st.aud.playing).toBe(false);
    const held = st.aud.time;
    expect(held).toBeGreaterThan(0.4);
    // The clock really stops.
    await page.waitForTimeout(300);
    expect((await fixState(page)).aud.time).toBeCloseTo(held, 3);
  });

  test('43.3 selecting an onset seeks the audition just before it', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('.fix-onset-next');
    await page.click('.fix-onset-next');
    const st = await fixState(page);
    expect(st.selGroup).toBe(2);
    expect(st.aud.time).toBeCloseTo(Math.max(0, st.selT - 0.5), 3);
  });

  test('43.4 playback follows the sounding onset: selection advances, sounding state pulses', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // Park just before group 5 and play; sample at frame rate so the short
    // sounding windows (inter-onset ~0.4 s here) cannot slip between polls.
    for (let k = 0; k < 5; k++) await page.click('.fix-onset-next');
    const t5 = (await fixState(page)).selT;
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), t5 - 0.2);
    await page.click('#playpause');
    const trace = await page.evaluate(
      () =>
        new Promise<any[]>((done) => {
          const out: any[] = [];
          const t0 = performance.now();
          const tick = () => {
            const f = (window as any)._listenTest.fix;
            out.push({
              sel: f.selGroup,
              sounding: f.soundingGroup,
              dom: !!document.querySelector('.fix-note-sounding'),
            });
            if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
            else done(out);
          };
          requestAnimationFrame(tick);
        }),
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // Selection followed playback forward, monotonically.
    for (let k = 1; k < trace.length; k++) {
      expect(trace[k].sel).toBeGreaterThanOrEqual(trace[k - 1].sel);
    }
    expect(trace[trace.length - 1].sel).toBeGreaterThan(5);
    // The sounding state lit up, always on the selected onset, and the score
    // highlight class tracked it.
    const lit = trace.filter((s) => s.sounding !== null);
    expect(lit.length).toBeGreaterThan(0);
    for (const s of lit) expect(s.sounding).toBe(s.sel);
    expect(lit.some((s) => s.dom)).toBe(true);
  });

  test('43.5 playback turns the page with the sounding onset', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // Find page 2's first onset time, then play across the boundary from
    // 1 s before it: the follower first re-selects page 1's tail, then
    // crosses onto page 2.
    await page.click('#skip-end');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 2,
    );
    const t2 = (await fixState(page)).selT;
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), t2 - 1.0);
    await page.click('#playpause');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 1,
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 2,
      undefined,
      { timeout: 10_000 },
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const st = await fixState(page);
    expect(st.selPage).toBe(2);
  });

  test('43.6 dragging a tick lays a hard anchor: realign, applied refill, undo entry, replay', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 5; k++) await page.click('.fix-onset-next');
    const before = await fixState(page);
    const i = before.selEventIx;
    const neighboursBefore = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return { prev: sc.ref_onset[ev - 1], next: sc.ref_onset[ev + 1] };
    }, i);
    await dragSelectedTick(page, 40);
    const st = await fixState(page);
    // One drag anchor at the selected event, at a genuinely moved time.
    expect(st.corrections.anchors).toHaveLength(1);
    const a = st.corrections.anchors[0];
    expect(a.i).toBe(i);
    expect(a.kind).toBe('drag');
    expect(a.t).toBeGreaterThan(before.selT + 0.2);
    // ONE worker refill, ahead of the fix; behind it only a local follow
    // (Werner Goebl's feedback: nothing behind a fix moves).
    expect(st.lastCommit).toMatchObject({ kind: 'drag', i, realigned: 1, local: 1 });
    // The event itself moved to the anchor time, the interior ahead was
    // refilled (the stub fills linearly — values must have changed), and the
    // onset behind it did not move.
    const after = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return {
        self: sc.ref_onset[ev],
        selfOff: sc.ref_offset[ev],
        prev: sc.ref_onset[ev - 1],
        next: sc.ref_onset[ev + 1],
      };
    }, i);
    expect(after.self).toBeCloseTo(a.t, 6);
    expect(after.selfOff).toBeCloseTo(a.t + 0.02, 6); // stub's anchor_a_offset
    expect(after.prev).toBe(neighboursBefore.prev);
    expect(after.next).not.toBeCloseTo(neighboursBefore.next, 6);
    // The durable record and the unified undo stack both carry it.
    expect(st.corrections.headerPresent).toBe(true);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: alignment anchor');
    // The audition re-rendered the changed span, which now starts at the
    // PREVIOUS TICK, and the auto-replay opened half a second before it —
    // or at the run-up ceiling, whichever is later (see 43.27).
    expect(st.lastReplay.t0).toBeCloseTo(neighboursBefore.prev, 6);
    expect(st.aud.renderWindow).not.toBeNull();
    expect(st.aud.renderWindow.t0).toBeLessThanOrEqual(neighboursBefore.prev + 1e-6);
    expect(st.aud.renderWindow.t0).toBeGreaterThan(neighboursBefore.prev - 0.2);
    expect(st.aud.playing).toBe(true);
    const start = Math.max(0, neighboursBefore.prev - 0.5, a.t - 2);
    expect(st.aud.time).toBeGreaterThanOrEqual(start - 0.05);
    expect(st.aud.time).toBeLessThan(start + 1.5);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.7 Enter approves the selected onset: zero-drag anchor, no realign, no data change', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 3; k++) await page.click('.fix-onset-next');
    const before = await fixState(page);
    const sumBefore = await refChecksum(page);
    await page.keyboard.press('Enter');
    const st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.corrections.anchors[0]).toMatchObject({
      i: before.selEventIx,
      kind: 'approve',
    });
    expect(st.corrections.anchors[0].t).toBeCloseTo(before.selT, 6);
    expect(st.corrections.headerPresent).toBe(true);
    expect(st.lastCommit).toMatchObject({ kind: 'approve', realigned: 0 });
    // No worker realign ran and no value moved.
    const posted = await page.evaluate(() =>
      (window as any).__fixStub.posted.map((p: any) => p.type),
    );
    expect(posted).not.toContain('fix_realign');
    expect(await refChecksum(page)).toEqual(sumBefore);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: alignment anchor');
  });

  test('43.8 a drag clamps inside the neighbouring anchor (never crosses it)', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // Approve group 2, then try to drag group 3 far left past it.
    await page.click('.fix-onset-next');
    await page.click('.fix-onset-next');
    await page.keyboard.press('Enter');
    const anchorT = (await fixState(page)).corrections.anchors[0].t;
    await page.click('.fix-onset-next');
    await dragSelectedTick(page, -300);
    const st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(2);
    const dragged = st.corrections.anchors.find((x: any) => x.kind === 'drag');
    expect(dragged.t).toBeGreaterThan(anchorT);
    // The two anchors stay strictly ordered in time.
    expect(st.corrections.anchors[0].t).toBeLessThan(st.corrections.anchors[1].t);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.9 undo and redo of a drag are exact snapshot hops (no worker)', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    const pristine = await refChecksum(page);
    await dragSelectedTick(page, 35);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const edited = await refChecksum(page);
    expect(edited).not.toEqual(pristine);
    const postedBefore = await page.evaluate(
      () => (window as any).__fixStub.posted.length,
    );
    await page.click('#undo-btn');
    expect(await refChecksum(page)).toEqual(pristine);
    expect((await fixState(page)).corrections.anchors).toHaveLength(0);
    await page.click('#redo-btn');
    expect(await refChecksum(page)).toEqual(edited);
    const st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.corrections.headerPresent).toBe(true);
    // Snapshot semantics: the hops posted nothing to the worker.
    expect(
      await page.evaluate(() => (window as any).__fixStub.posted.length),
    ).toBe(postedBefore);
  });

  test('43.10 an undo with fix mode closed announces itself and still lands', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('.fix-onset-next');
    await page.keyboard.press('Enter');
    expect((await fixState(page)).corrections.anchors).toHaveLength(1);
    await page.click('#fix-exit');
    await page.waitForFunction(
      () => !(window as any)._listenTest.fix.active,
    );
    await page.click('#undo-btn');
    const st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(0);
    expect(st.lastAnnounce).toMatch(/Undid alignment correction (near bar \d+|at event \d+)/);
    await expect(page.locator('#fix-toast')).toHaveClass(/fix-toast-show/);
  });

  test('43.11 fix mode has no session marks: M, N, and Delete are inert there, and the mark button places markers again after exit', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    const markers = () => page.locator('.ws-marker').count();
    const before = await markers();
    await page.evaluate(() => (window as any)._listenTest.fixCtl.seek(10));
    const st0 = await fixState(page);
    for (const key of ['m', 'n', 'Shift+N', 'Delete']) await page.keyboard.press(key);
    // A click that reaches the hidden button is swallowed, not turned into a
    // marker on the hidden waveform pane.
    await page.evaluate(() => (document.getElementById('mark') as HTMLElement).click());
    const st = await fixState(page);
    expect(st.active).toBe(true);
    expect(st).not.toHaveProperty('marks');
    expect(st.aud.time).toBeCloseTo(st0.aud.time, 3);
    expect(st.selGroup).toBe(st0.selGroup);
    expect(await markers()).toBe(before);
    // Markers stay listen mode's: back there, the button places one.
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    // (The loadedPage fixture's way to make a recording current.)
    await page
      .locator(`#waveforms .waveform[data-ix="${REF_ROW}"]`)
      .click({ position: { x: 10, y: 10 }, force: true });
    await page.waitForFunction(() => !!(window as any)._listenTest.currentAudioIx);
    await page.evaluate(() => (document.getElementById('mark') as HTMLElement).click());
    await expect.poll(markers).toBeGreaterThan(before);
  });

  test('43.12 a failed realign rolls the fix back wholesale', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { realignError: 'synthetic realign failure' });
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    const pristine = await refChecksum(page);
    await dragSelectedTick(page, 35);
    const st = await fixState(page);
    expect(st.chipState).toBe('error');
    await expect(page.locator('.fix-chip')).toContainText('rolled back');
    expect(st.corrections.anchors).toHaveLength(0);
    expect(st.corrections.headerPresent).toBe(false);
    expect(await refChecksum(page)).toEqual(pristine);
    // Nothing reached the undo stack.
    await expect(page.locator('#undo-btn')).toBeDisabled();
  });

  test('43.13 the fix_realign payload contract: ONE segment, ahead of the fix, to the horizon, prior values along', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 5; k++) await page.click('.fix-onset-next');
    const before = await fixState(page);
    const i = before.selEventIx;
    expect(before.horizonSec).toBe(30);
    const onBefore: number[] = await page.evaluate(() =>
      (window as any)._listenTest.session.scoreAlignment.ref_onset.slice(),
    );
    await dragSelectedTick(page, 40);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const realigns = await page.evaluate(() =>
      (window as any).__fixStub.posted.filter(
        (p: any) => p.type === 'fix_realign',
      ),
    );
    // Nothing behind the fix goes to the worker any more.
    expect(realigns).toHaveLength(1);
    const t = (await fixState(page)).corrections.anchors[0].t;
    // The anchor → the first onset at or past the horizon, whose CURRENT time
    // is the corner (it and everything after it keep their values).
    const r = realigns[0];
    expect(r.iA).toBe(i);
    expect(r.tA).toBeCloseTo(t, 6);
    expect(r.iB).toBeLessThan(before.nEvents);
    expect(onBefore[r.iB]).toBeGreaterThanOrEqual(t + 30);
    expect(onBefore[r.iB - 1]).toBeLessThan(t + 30);
    expect(r.tB).toBe(onBefore[r.iB]);
    expect(r.priorLen).toBe(r.iB - i - 1);
  });

  test('43.14 listen.js\'s global shortcuts stand down while fix mode is open', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    // The main handler acts only when a recording is current; make one so the
    // after-exit half of this test asserts a real behaviour change.
    await page.evaluate(() =>
      (window as any)._listenTest.swapCurrentAudio('audio-a.mp3'),
    );
    await enterFix(page);
    const before = await page.evaluate(
      () => (window as any)._listenTest.currentAudioIx,
    );
    expect(before).toBe('audio-a.mp3');
    // In fix mode ArrowDown turns the page; the hidden pane's current
    // recording must not budge.
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.page === 2,
    );
    expect(
      await page.evaluate(() => (window as any)._listenTest.currentAudioIx),
    ).toBe(before);
    // After exit the main handler is back in charge.
    await page.click('#fix-exit');
    await page.waitForFunction(
      () => !(window as any)._listenTest.fix.active,
    );
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(
      (prev) => (window as any)._listenTest.currentAudioIx !== prev,
      before,
    );
  });

  test('43.17 a span too short for DTW falls back to a linear fill; the commit still lands', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { realignShort: true });
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 5; k++) await page.click('.fix-onset-next');
    const before = await fixState(page);
    const i = before.selEventIx;
    await dragSelectedTick(page, 40);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const st = await fixState(page);
    // The gesture succeeded despite the worker's refusal on the span ahead
    // (the span behind never asks it: it follows locally).
    expect(st.chipState).toBe('ready');
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.lastCommit).toMatchObject({ kind: 'drag', i, realigned: 0, linear: 1, local: 1 });
    const t = st.corrections.anchors[0].t;
    const vals = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return {
        self: sc.ref_onset[ev],
        prev: sc.ref_onset[ev - 1],
        next: sc.ref_onset[ev + 1],
        dur: (window as any)._listenTest.fix.aud.duration,
      };
    }, i);
    // The linear fill keeps the interior inside — and ordered around — the
    // anchor, and the undo entry is a real one.
    expect(vals.self).toBeCloseTo(t, 6);
    expect(vals.prev).toBeGreaterThan(0);
    expect(vals.prev).toBeLessThan(t);
    expect(vals.next).toBeGreaterThan(t);
    expect(vals.next).toBeLessThan(vals.dur);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: alignment anchor');
  });

  test('43.18 a failed realign does not latch editing off — the next drag still tries', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { realignError: 'synthetic realign failure' });
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    const pristine = await refChecksum(page);
    await dragSelectedTick(page, 35);
    expect((await fixState(page)).chipState).toBe('error');
    const postedAfterFirst = await page.evaluate(
      () =>
        (window as any).__fixStub.posted.filter(
          (p: any) => p.type === 'fix_realign',
        ).length,
    );
    expect(postedAfterFirst).toBeGreaterThan(0);
    // The error chip stands, but the engine session is intact: a second drag
    // must reach the worker again instead of degrading to click-select.
    await dragSelectedTick(page, 35);
    const postedAfterSecond = await page.evaluate(
      () =>
        (window as any).__fixStub.posted.filter(
          (p: any) => p.type === 'fix_realign',
        ).length,
    );
    expect(postedAfterSecond).toBeGreaterThan(postedAfterFirst);
    // Both failures rolled back wholesale.
    expect((await fixState(page)).corrections.anchors).toHaveLength(0);
    expect(await refChecksum(page)).toEqual(pristine);
  });

  test('43.19 keyboard nudges accumulate and commit as ONE anchor (Shift coarse, Shift+Alt fine)', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 5; k++) await page.click('.fix-onset-next');
    const before = await fixState(page);
    // Hold Shift across the presses — the nudge floats until full release.
    await page.keyboard.down('Shift');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.down('Alt');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.up('Alt');
    // While Shift is still down nothing can commit: the provisional state
    // floats (no anchor yet), 2×100 ms + 20 ms along.
    let st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(0);
    expect(st.pendingNudge).not.toBeNull();
    expect(st.pendingNudge.curT).toBeCloseTo(before.selT + 0.22, 6);
    // Full release IS the commit: one anchor, one realign, one undo entry.
    await page.keyboard.up('Shift');
    await page.waitForFunction(
      () => {
        const f = (window as any)._listenTest.fix;
        return f.corrections.anchors.length === 1 && !f.realignBusy;
      },
      undefined,
      { timeout: 20_000 },
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    expect(st.corrections.anchors[0].t).toBeCloseTo(before.selT + 0.22, 6);
    expect(st.corrections.anchors[0].kind).toBe('drag');
    expect(st.lastCommit).toMatchObject({ kind: 'drag', realigned: 1 });
    expect(st.pendingNudge).toBeNull();
    // Three presses were ONE history entry: a single undo clears the anchor.
    await page.click('#undo-btn');
    expect((await fixState(page)).corrections.anchors).toHaveLength(0);
  });

  test('43.20 Escape cancels a pending nudge; only a bare Escape exits fix mode', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 3; k++) await page.click('.fix-onset-next');
    const before = await fixState(page);
    // Shift stays held: the nudge floats, and Escape lands on it.
    await page.keyboard.down('Shift');
    await page.keyboard.press('ArrowLeft');
    expect((await fixState(page)).pendingNudge).not.toBeNull();
    await page.keyboard.press('Escape');
    const st = await fixState(page);
    // The nudge is dropped, nothing committed, and fix mode is still open.
    expect(st.active).toBe(true);
    expect(st.pendingNudge).toBeNull();
    expect(st.corrections.anchors).toHaveLength(0);
    expect(st.selT).toBeCloseTo(before.selT, 9);
    // Releasing Shift after the cancel must not resurrect a commit.
    await page.keyboard.up('Shift');
    expect((await fixState(page)).corrections.anchors).toHaveLength(0);
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !(window as any)._listenTest.fix.active,
    );
  });

  test('43.21 with Auto-page off, playback clamps at the page boundary and play snaps back into the page; the choice is remembered across a reload', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    let st = await fixState(page);
    expect(st.pageOnly).toBe(false);
    await expect(page.locator('#fix-auto-page')).toBeChecked(); // on by default
    const win = st.pageWindow;
    expect(win).not.toBeNull();
    expect(win.endT).toBeGreaterThan(win.startT);
    await page.click('#fix-auto-page');
    await expect(page.locator('#fix-auto-page')).not.toBeChecked();
    // Play into the boundary: the audition pauses there instead of turning
    // the page (paused-at-boundary is a stable state — polling is safe).
    await page.evaluate((t) => {
      const ct = (window as any)._listenTest.fixCtl;
      ct.seek(t);
      ct.play();
    }, win.endT - 0.4);
    await page.waitForFunction(
      () => !(window as any)._listenTest.fix.aud.playing,
      undefined,
      { timeout: 15_000 },
    );
    st = await fixState(page);
    expect(st.page).toBe(1);
    expect(st.aud.time).toBeGreaterThan(win.endT - 0.05);
    expect(st.aud.time).toBeLessThan(win.endT + 0.05);
    // Play again from the boundary: the position snaps back into the page.
    await page.click('#playpause');
    st = await fixState(page);
    expect(st.aud.playing).toBe(true);
    expect(st.aud.time).toBeLessThan(win.endT - 0.3);
    expect(st.aud.time).toBeGreaterThan(Math.max(0, win.startT - 0.6) - 0.01);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // Auto-page on: the same approach crosses the boundary and turns the page.
    await page.click('#fix-auto-page');
    await expect(page.locator('#fix-auto-page')).toBeChecked();
    await page.evaluate((t) => {
      const ct = (window as any)._listenTest.fixCtl;
      ct.seek(t);
      ct.play();
    }, win.endT - 0.4);
    await page.waitForFunction(
      (endT) => {
        const f = (window as any)._listenTest.fix;
        return f.aud.playing && f.aud.time > endT + 0.2 && f.page === 2;
      },
      win.endT,
      { timeout: 15_000 },
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // Remembered: switched off again, it stays off through a fresh load.
    await page.click('#fix-auto-page');
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await expect(page.locator('#fix-auto-page')).not.toBeChecked();
    expect((await fixState(page)).pageOnly).toBe(true);
  });

  test('43.85 a tick press during Auto-page playback holds that playback: the page does not turn, the selection stays, playback runs on past the page end and stops back at it; the next play releases the hold', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await expect(page.locator('#fix-auto-page')).toBeChecked();
    await page.selectOption('#fix-run-on', '1');
    let st = await fixState(page);
    expect(st.runOnSec).toBe(1);
    expect(st.playHeld).toBe(false);
    expect(st.runOnBand).toBeNull(); // Auto-page on, unheld: no veil
    const win = st.pageWindow;
    await page.evaluate((t) => {
      const ct = (window as any)._listenTest.fixCtl;
      ct.seek(t);
      ct.play();
    }, win.endT - 0.6);
    // Once the follower has the page's last onsets selected, press and release
    // the selected tick (no move): a click-select.
    await page.waitForFunction((t) => (window as any)._listenTest.fix.aud.time > t, win.endT - 0.45);
    st = await fixState(page);
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    await page.mouse.click(box.x + st.selTickX, box.y + box.height / 2);
    st = await fixState(page);
    const sel = st.selGroup;
    expect(st.playHeld).toBe(true);
    // The veil shows the hold (painted on the next frame).
    await page.waitForFunction(() => (window as any)._listenTest.fix.runOnBand !== null);
    // Track the furthest playback position until it stops by itself.
    const maxT = await page.evaluate(async () => {
      const f = () => (window as any)._listenTest.fix;
      let m = 0;
      const t0 = performance.now();
      while (f().aud.playing && performance.now() - t0 < 15_000) {
        m = Math.max(m, f().aud.time);
        await new Promise((r) => setTimeout(r, 30));
      }
      return m;
    });
    st = await fixState(page);
    expect(st.aud.playing).toBe(false);
    expect(st.page).toBe(1); // never turned
    expect(st.selGroup).toBe(sel); // the follower left the selection alone
    expect(maxT).toBeGreaterThan(win.endT + 0.7); // it ran on…
    expect(maxT).toBeLessThan(win.endT + 1.3);
    expect(Math.abs(st.aud.time - win.endT)).toBeLessThan(0.05); // …and stopped back at the end
    // Space: a play the user starts is not held, and Auto-page turns the page.
    await page.keyboard.press('Space');
    st = await fixState(page);
    expect(st.playHeld).toBe(false);
    await page.waitForFunction(() => (window as any)._listenTest.fix.page === 2, undefined, {
      timeout: 15_000,
    });
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.86 the run-on: the strip makes room for it past the page end, the veil marks it whenever the page will not turn, off clamps at the page end at once, and the choice is remembered across a reload', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    let st = await fixState(page);
    expect(st.runOnSec).toBe(2); // the default
    const win = st.pageWindow;
    expect(st.stripWindow.t1).toBeGreaterThanOrEqual(win.endT + 2);
    // Auto-page off: the page will not turn, so the veil is up without a hold.
    await page.click('#fix-auto-page');
    st = await fixState(page);
    expect(st.playHeld).toBe(false);
    await page.waitForFunction(() => (window as any)._listenTest.fix.runOnBand !== null);
    // Off: no veil, and playback stops at the page end itself.
    await page.selectOption('#fix-run-on', '0');
    st = await fixState(page);
    expect(st.runOnSec).toBe(0);
    await page.waitForFunction(() => (window as any)._listenTest.fix.runOnBand === null);
    const maxT = await page.evaluate(async (t) => {
      const ct = (window as any)._listenTest.fixCtl;
      const f = () => (window as any)._listenTest.fix;
      ct.seek(t);
      ct.play();
      let m = 0;
      const t0 = performance.now();
      while (f().aud.playing && performance.now() - t0 < 15_000) {
        m = Math.max(m, f().aud.time);
        await new Promise((r) => setTimeout(r, 30));
      }
      return m;
    }, win.endT - 0.4);
    expect(maxT).toBeLessThan(win.endT + 0.15);
    st = await fixState(page);
    expect(st.page).toBe(1);
    // Remembered through a fresh load.
    await page.selectOption('#fix-run-on', '5');
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await expect(page.locator('#fix-run-on')).toHaveValue('5');
    expect((await fixState(page)).runOnSec).toBe(5);
  });

  test('43.87 the correction settings survive a reload (a stored value that fails its check keeps the default); Reset settings restores every default, forgets the stored ones, and keeps the page; it waits while fixes wait for Re-align', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    let st = await fixState(page);
    expect(st.prefsTaken).toBe(0);
    // Change one of each kind: a lane, a select, a sticky Infinity, a switch,
    // and two settings that keep their own older keys.
    await page.click('#fix-lane-onset');
    await page.selectOption('#fix-spec-nfft', '4096');
    await page.selectOption('#fix-horizon', 'Infinity');
    await page.click('#fix-snap-onsets');
    await page.click('#fix-auto-page');
    await page.selectOption('#fix-run-on', '5');
    await page.waitForFunction(
      () => {
        const p = (window as any)._listenTest.fix.prefsStored;
        return p?.specCfg?.nFft === 4096 && p.snapOnsets === false && p.horizonSec === null;
      },
    );
    st = await fixState(page);
    expect(st.prefsStored).toMatchObject({ v: 1, laneOnset: false, snapOnsets: false, horizonSec: null });
    expect(st.prefsStored).not.toHaveProperty('speed');
    // A hand-damaged entry: the bad field keeps its default, the rest are taken.
    await page.evaluate(() => {
      const k = 'listenHere_fixPrefs';
      const o = JSON.parse(localStorage.getItem(k)!);
      o.bendSec = 99;
      localStorage.setItem(k, JSON.stringify(o));
    });
    // Reload.
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    st = await fixState(page);
    expect(st.laneOnset).toBe(false);
    expect(st.horizonSec).toBe(Infinity);
    expect(st.bendSec).toBe(0.6); // 99 failed its check
    await expect(page.locator('#fix-spec-nfft')).toHaveValue('4096');
    await expect(page.locator('#fix-snap-onsets')).not.toBeChecked();
    await expect(page.locator('#fix-auto-page')).not.toBeChecked();
    await expect(page.locator('#fix-run-on')).toHaveValue('5');
    // Reset, from page 2: the defaults, nothing stored but the defaults, same page.
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => (window as any)._listenTest.fix.page === 2);
    await page.click('#fix-reset-prefs');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastReset !== null, undefined, {
      timeout: 30_000,
    });
    await page.waitForFunction(() => (window as any)._listenTest.fix.ticksOnPage > 0);
    st = await fixState(page);
    expect(st.page).toBe(2);
    expect(st.laneOnset).toBe(true);
    expect(st.horizonSec).toBe(30);
    expect(st.runOnSec).toBe(2);
    expect(st.pageOnly).toBe(false);
    await expect(page.locator('#fix-spec-nfft')).toHaveValue('2048');
    await expect(page.locator('#fix-snap-onsets')).toBeChecked();
    expect(st.prefsStored).toMatchObject({ laneOnset: true, horizonSec: 30, specCfg: { nFft: 2048 } });
    expect(
      await page.evaluate(() => ['fix-auto-page', 'fix-run-on'].map((k) => localStorage.getItem(k))),
    ).toEqual([null, null]);
    // A fix waiting for Re-align: Reset refuses rather than refill it.
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.click('#fix-auto-realign');
    for (let k = 0; k < 2; k++) await page.click('.fix-onset-next');
    await dragSelectedTick(page, 40);
    await page.waitForFunction(() => (window as any)._listenTest.fix.pending.length === 1);
    const resetAt = (await fixState(page)).lastReset.at;
    await page.click('#fix-reset-prefs');
    st = await fixState(page);
    expect(st.active).toBe(true);
    expect(st.lastReset.at).toBe(resetAt);
    expect(st.pending).toHaveLength(1);
    expect(st.lastAnnounce).toMatch(/Re-align the pending fixes first/);
  });

  test('43.22 a drag beside an existing anchor still remaps the dragged event\'s own offset', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // Find two adjacent groups holding CONSECUTIVE event indices, so the
    // flanking segment between them has no interior (no worker realign).
    let prev = await fixState(page);
    let leftEvent: number | null = null;
    for (let k = 0; k < 12 && leftEvent === null; k++) {
      await page.click('.fix-onset-next');
      const cur = await fixState(page);
      if (cur.selEventIx === prev.selEventIx + 1) leftEvent = prev.selEventIx;
      else prev = cur;
    }
    expect(leftEvent).not.toBeNull();
    const i = leftEvent!;
    // Anchor the RIGHT neighbour (approve: zero-drag, no data change) …
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 1,
    );
    // … then drag the event beside it rightward. Before the fix the skipped
    // interior-empty segment left the dragged event's offset STALE — it
    // could land at or before the new onset, a 20 ms blip in the audition.
    await page.click('.fix-onset-prev');
    const before = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return {
        on: sc.ref_onset[ev],
        off: sc.ref_offset[ev],
        nextOn: sc.ref_onset[ev + 1],
      };
    }, i);
    await dragSelectedTick(page, 25);
    const st = await fixState(page);
    const a = st.corrections.anchors.find((x: any) => x.i === i);
    expect(a).toBeTruthy();
    const after = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return { on: sc.ref_onset[ev], off: sc.ref_offset[ev] };
    }, i);
    // The offset followed the drag instead of staying stale: strictly after
    // its onset, clipped inside the span to the next anchor.
    expect(after.on).toBeCloseTo(a.t, 6);
    expect(after.off).not.toBeCloseTo(before.off, 6);
    expect(after.off).toBeGreaterThan(after.on);
    expect(after.off).toBeLessThanOrEqual(before.nextOn + 1e-9);
    // Undo restores the as-was pair exactly (snapshot semantics).
    await page.click('#undo-btn');
    const undone = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return { on: sc.ref_onset[ev], off: sc.ref_offset[ev] };
    }, i);
    expect(undone.on).toBeCloseTo(before.on, 9);
    expect(undone.off).toBeCloseTo(before.off, 9);
  });

  test('43.25 a sustained note dragged beside an anchor keeps its length: the offset extends past the anchor, never clips onto it', async ({
    page,
  }) => {
    await gotoFixMode(page);
    // realignShort routes BOTH flanking segments through _linearFill, the
    // path a fix on closely spaced onsets takes for real.
    await installWorkerStub(page, { realignShort: true });
    await enterFix(page);
    await waitLoopReady(page);
    // Find the first group pair where the LEFT group's first event sustains
    // past the RIGHT group's onset — 134 of the fixture's 554 group pairs do
    // (24.2%), as 8.3% of the Fledermaus HQ corpus's do.
    let leftIx: number | null = null;
    let prev = await fixState(page);
    for (let k = 0; k < 20 && leftIx === null; k++) {
      await page.click('.fix-onset-next');
      const cur = await fixState(page);
      const overruns = await page.evaluate(
        ([a, b]) => {
          const sc = (window as any)._listenTest.session.scoreAlignment;
          return sc.score_offset[a] > sc.score_onset[b] + 1e-9;
        },
        [prev.selEventIx, cur.selEventIx],
      );
      if (overruns) leftIx = prev.selEventIx;
      else prev = cur;
    }
    expect(leftIx, 'no sustained-overlap pair in the first 20 groups').not.toBeNull();
    // Anchor the RIGHT group (approve: zero data change) …
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 1,
    );
    const anchorT = (await fixState(page)).corrections.anchors[0].t;
    // … then drag the sustained note beside it rightward.
    await page.click('.fix-onset-prev');
    const before = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return { on: sc.ref_onset[ev], off: sc.ref_offset[ev] };
    }, leftIx);
    await dragSelectedTick(page, 25);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const st = await fixState(page);
    const a = st.corrections.anchors.find((x: any) => x.i === leftIx);
    expect(a).toBeTruthy();
    const after = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return { on: sc.ref_onset[ev], off: sc.ref_offset[ev] };
    }, leftIx);
    expect(after.on).toBeCloseTo(a.t, 6);
    expect(after.on).toBeGreaterThan(before.on);
    // The offset follows the drag PAST the next anchor, because that is where
    // the note ends. Clipping it into the span (the round-2 rule) collapsed a
    // sustained note onto the gap it was dropped into — at close spacing a
    // 20 ms blip, heard as the note vanishing.
    expect(after.off).toBeGreaterThan(anchorT + 1e-6);
    expect(after.off).toBeGreaterThan(after.on);
    // The commit's own canary: no event it touched ends at or before it starts.
    expect(st.lastCommit.degenerate).toBe(0);
    // Undo restores the as-was pair exactly (snapshot semantics).
    await page.click('#undo-btn');
    const undone = await page.evaluate((ev) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return { on: sc.ref_onset[ev], off: sc.ref_offset[ev] };
    }, leftIx);
    expect(undone.on).toBeCloseTo(before.on, 9);
    expect(undone.off).toBeCloseTo(before.off, 9);
  });

  test('43.26 a collapsed note still sounds: the renderer floors its length and the envelope reaches full amplitude', async ({
    page,
  }) => {
    let targetOn = -1;
    await gotoFixMode(page, (json) => {
      const sc = json.body?.score ?? json.score ?? json;
      const on: number[] = sc.ref_onset;
      const off: number[] = sc.ref_offset;
      // A note with quiet either side, so the measurement hears it alone —
      // then collapsed to zero length, the shape a fix can leave behind and
      // the shape 2.3% of the Fledermaus HQ events already hold.
      for (let k = 5; k < on.length; k++) {
        const t = on[k];
        if (!Number.isFinite(t)) continue;
        const busy = on.some(
          (o, j) => j !== k && o < t + 0.07 && off[j] > t - 0.02,
        );
        if (busy) continue;
        targetOn = t;
        off[k] = on[k];
        break;
      }
    });
    expect(targetOn, 'no quiet-neighbourhood note in the fixture').toBeGreaterThan(0);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    const rms = await page.evaluate((t) => {
      const c = (window as any)._listenTest.fixCtl;
      return {
        before: c.channelRms(1, t - 0.02, t - 0.005),
        early: c.channelRms(1, t, t + 0.02),
        late: c.channelRms(1, t + 0.045, t + 0.065),
      };
    }, targetOn);
    // Rendered at all, and still sounding past 45 ms — which the old 20 ms
    // floor could not do; it also never reached full amplitude, peaking at
    // 0.47 of the note's own, so the ratio below used to be ~0.
    expect(rms.early).toBeGreaterThan(0.002);
    expect(rms.late).toBeGreaterThan(0.002);
    expect(rms.late / rms.early).toBeGreaterThan(0.15);
    // The neighbourhood really is quiet, so the two windows measure this note.
    expect(rms.before).toBeLessThan(rms.early / 4);
  });

  test('43.80 Clicks: the second channel becomes a click on every tick, in the AudioBuffer and the worklet\'s own copy; both ears hear the recording and the clicks, the slider mixes them; the clicks follow a drag; Synth puts the synth back', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await expect(page.locator('#fix-ear-synth')).toBeChecked();
    const synthRms = await page.evaluate(() => (window as any)._listenTest.fixCtl.channelRms(1, 3, 10));
    await page.click('#fix-ear-clicks');
    await page.waitForFunction(() => (window as any)._listenTest.fix.aud?.clickCount > 0);
    let st = await fixState(page);
    expect(st.aud.earMode).toBe('clicks');
    expect(st.aud.clickCount).toBe(st.groupCount);
    expect(st.aud.clickGain).toBeGreaterThan(0);
    // Both ears: the recording and the clicks, at full level with the slider centred.
    expect(st.aud.gains).toEqual({ L: 1, R: 1, xL: 1, xR: 1 });
    // A click sounds from each tick on, in both copies of the channel.
    const at = async (t: number) =>
      page.evaluate(async (t) => {
        const c = (window as any)._listenTest.fixCtl;
        const w = await c.workletProbe(t, t + 0.006);
        return { buf: c.channelRms(1, t, t + 0.006), worklet: w.ch1.rms };
      }, t);
    const ticks = st.pageTicks.filter((p: any) => Number.isFinite(p.t)).slice(0, 6);
    for (const p of ticks) {
      const r = await at(p.t);
      expect(r.buf).toBeGreaterThan(0.01);
      expect(r.worklet).toBeCloseTo(r.buf, 6);
    }
    // Each stroke (the cowbell) is over within 80 ms: between two ticks that
    // are further apart than that, silence.
    const gaps = st.pageTicks
      .map((p: any, k: number, all: any[]) => (k ? [all[k - 1].t, p.t] : null))
      .filter((g: any) => g && g[1] - g[0] > 0.15);
    expect(gaps.length).toBeGreaterThan(0);
    const [g0, g1] = gaps[0];
    expect(
      await page.evaluate(([a, b]) => (window as any)._listenTest.fixCtl.channelRms(1, a + 0.085, b - 0.005), [g0, g1]),
    ).toBe(0);
    // The slider is the recording ↔ clicks mix now: all the way right, clicks only.
    await page.locator('.fix-balance input[type="range"]').fill('100');
    st = await fixState(page);
    expect(st.aud.clickMix).toBe(1);
    expect(st.aud.gains).toEqual({ L: 0, R: 1, xL: 1, xR: 0 });
    expect(st.aud.balance).toBe(0); // the synth's balance is kept apart
    // A drag moves the selected tick: its click moves with it.
    const before = st.selT;
    await dragSelectedTick(page, 30);
    st = await fixState(page);
    expect(st.selT).toBeGreaterThan(before + 0.01);
    const moved = await at(st.selT);
    expect(moved.buf).toBeGreaterThan(0.01);
    expect(moved.worklet).toBeCloseTo(moved.buf, 6);
    expect(st.aud.clickWrites).toBeGreaterThan(0);
    // Undo, still in Clicks: the click is back where it was.
    await page.click('#undo-btn');
    await page.waitForFunction((t) => Math.abs((window as any)._listenTest.fix.selT - t) < 1e-9, before);
    expect((await at(before)).buf).toBeGreaterThan(0.01);
    // Synth: channel 1 holds exactly the synth again — kept up to date behind
    // the clicks through the drag and its undo — and the cross routes close.
    await page.click('#fix-ear-synth');
    st = await fixState(page);
    expect(st.aud.earMode).toBe('synth');
    expect(st.aud.gains).toEqual({ L: 1, R: 1, xL: 0, xR: 0 });
    await expect(page.locator('.fix-balance input[type="range"]')).toHaveValue('0');
    const back = await page.evaluate(() => (window as any)._listenTest.fixCtl.channelRms(1, 3, 10));
    expect(back).toBeCloseTo(synthRms, 6);
    // The choice survives a session: Clicks again on the next entry.
    await page.click('#fix-ear-clicks');
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page);
    await waitLoopReady(page);
    await expect(page.locator('#fix-ear-clicks')).toBeChecked();
    await page.waitForFunction(() => (window as any)._listenTest.fix.aud?.clickCount > 0);
    await expect(page.locator('.fix-balance input[type="range"]')).toHaveValue('100');
    await page.click('#fix-ear-synth'); // leave the module state as the other tests expect
    await page.locator('.fix-balance input[type="range"]').fill('0');
  });

  test('43.88 Clicks: each click\'s level follows half the music\'s level change in dB around its tick (never below −12 dB of the track level, never past 0.9), and the click track carries exactly that level', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-ear-clicks');
    await page.waitForFunction(() => (window as any)._listenTest.fix.aud?.clickCount > 0);
    const st = await fixState(page);
    const ts: number[] = st.pageTicks
      .map((p: any) => p.t)
      .filter((t: number) => Number.isFinite(t))
      .sort((a: number, b: number) => a - b);
    // Isolated ticks: no other click within 0.1 s, so each stroke's peak is its own.
    const isolated = ts.filter(
      (t, k) => (k === 0 || t - ts[k - 1] > 0.1) && (k === ts.length - 1 || ts[k + 1] - t > 0.1),
    );
    expect(isolated.length).toBeGreaterThan(2);
    const rows = await page.evaluate((times) => {
      const c = (window as any)._listenTest.fixCtl;
      return times.map((t: number) => {
        const g = c.clickGainAt(t);
        const local = c.channelRms(0, Math.max(0, t - 0.15), t + 0.15);
        const peak = Math.max(...c.channelSlice(1, t, t + 0.08).map(Math.abs));
        return { t, base: g.base, ref: g.ref, at: g.at, local, peak };
      });
    }, isolated);
    for (const r of rows) {
      const expected = Math.min(0.9, r.base * Math.max(0.25, Math.sqrt(r.local / r.ref)));
      // The app's local level is frame-based; the probe's is sample-exact.
      expect(Math.abs(r.at / expected - 1), `gain at ${r.t}`).toBeLessThan(0.08);
      expect(Math.abs(r.peak / r.at - 1), `click track at ${r.t}`).toBeLessThan(0.03);
    }
    // Louder music around a tick, louder click: the order of the two agrees.
    const byLocal = [...rows].sort((a, b) => a.local - b.local);
    const lo = byLocal[0];
    const hi = byLocal[byLocal.length - 1];
    if (hi.local > lo.local * 1.2) expect(hi.at).toBeGreaterThan(lo.at);
  });

  test('43.82 with a score the onset menu moves only the lanes and the snap targets: the onset lane is recomputed at the new hop, the spectrogram kept, and the tick set stays the score\'s', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { lanes: { peaks: [3.0, 3.5], byHop: { 128: [3.02, 3.52, 4.0] } } });
    await enterFix(page);
    await waitLoopReady(page);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    const before = await fixState(page);
    await page.selectOption('#fix-onset-hop', '128');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 3);
    const st = await fixState(page);
    expect(st.lanes.hop).toBe(128);
    expect(st.lanes.peaks).toEqual([3.02, 3.52, 4.0]); // the snap targets
    expect(st.lanes.melFrames).toBe(before.lanes.melFrames); // the spectrogram kept
    expect(st.groupCount).toBe(before.groupCount);
    const req = (await page.evaluate(() => (window as any).__fixStub.posted)).filter(
      (p: any) => p.type === 'fix_lanes' && p.what === 'onset',
    );
    expect(req).toEqual([expect.objectContaining({ hop: 128, smooth: 5, which: 'ref' })]);
    expect((await page.evaluate(() => (window as any).__fixStub.posted)).some((p: any) => p.type === 'fix_ref_onsets')).toBe(false);
  });

  test('43.24 the speed slider slows playback pitch-preserved; the % button resets to 100', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    let st = await fixState(page);
    expect(st.aud.stretch).toBe(true);
    expect(st.aud.rate).toBe(1);
    await expect(page.locator('.fix-speed-reset')).toHaveText('100%');
    await page.locator('.fix-speed input').fill('50');
    st = await fixState(page);
    expect(st.aud.rate).toBe(0.5);
    await expect(page.locator('.fix-speed-reset')).toHaveText('50%');
    // Play ~1.2 s and compare the worklet's OWN head advance to wall time:
    // at rate 0.5 the head must move at roughly half real time (the reports
    // come from the worklet's process loop, so this proves real stretching).
    const meas = await page.evaluate(async () => {
      const lt = (window as any)._listenTest;
      lt.fixCtl.seek(0.5);
      lt.fixCtl.play();
      const t0 = performance.now();
      while (performance.now() - t0 < 4000) {
        const a = lt.fix.aud;
        if (a.workletPos !== null && a.workletPos >= 0.5) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      const p1 = lt.fix.aud.workletPos;
      const w1 = performance.now();
      await new Promise((r) => setTimeout(r, 1200));
      const p2 = lt.fix.aud.workletPos;
      const w2 = performance.now();
      lt.fixCtl.pause();
      return { p1, p2, ratio: (p2 - p1) / ((w2 - w1) / 1000) };
    });
    expect(meas.p2).toBeGreaterThan(meas.p1);
    expect(meas.ratio).toBeGreaterThan(0.25);
    expect(meas.ratio).toBeLessThan(0.75);
    // The % button is the way home: exactly 100% again, slider included.
    await page.click('.fix-speed-reset');
    st = await fixState(page);
    expect(st.aud.rate).toBe(1);
    await expect(page.locator('.fix-speed-reset')).toHaveText('100%');
    expect(await page.locator('.fix-speed input').inputValue()).toBe('100');
  });

  test('43.16 the balance slider trims each ear\'s gain in real time', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    let st = await fixState(page);
    expect(st.aud.gainL).toBe(1);
    expect(st.aud.gainR).toBe(1);
    // Toward the synth ear: the recording attenuates, the synth stays at 1 —
    // live on the gain nodes, playing or not.
    await page.click('#playpause');
    await page.locator('.fix-balance input').fill('60');
    st = await fixState(page);
    expect(st.aud.balance).toBeCloseTo(0.6, 6);
    expect(st.aud.gainL).toBeCloseTo(0.4, 6);
    expect(st.aud.gainR).toBe(1);
    await page.locator('.fix-balance input').fill('-50');
    st = await fixState(page);
    expect(st.aud.gainL).toBe(1);
    expect(st.aud.gainR).toBeCloseTo(0.5, 6);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.15 Revert-all restores the as-loaded ref tables and clears the record', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    const pristine = await refChecksum(page);
    await dragSelectedTick(page, 35);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    expect(await refChecksum(page)).not.toEqual(pristine);
    await expect(page.locator('#revert-all-btn')).toBeEnabled();
    page.once('dialog', (d) => d.accept());
    await page.click('#revert-all-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );
    expect(await refChecksum(page)).toEqual(pristine);
    const st = await fixState(page);
    expect(st.corrections.headerPresent).toBe(false);
    await expect(page.locator('#undo-btn')).toBeDisabled();
  });

  test('43.27 the replay opens half a second before the PREVIOUS TICK, and never more than the run-up ceiling before the fix', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // No auto-replay, so the playback follower cannot move the selection
    // between the two fixes; the replay span is still recorded.
    await page.click('#fix-auto-replay');
    // An onset whose previous tick lies far behind (the fixture has a 5.6 s
    // jump): the span starts at that tick, and MAX_RUNUP_SEC = 2 decides.
    // First, while the jump is still there — the stub's linear refill evens
    // out everything ahead of a fix.
    const prevTickT = () =>
      page.evaluate(() => {
        const t = (window as any)._listenTest;
        return t.session.scoreAlignment.ref_onset[t.fix.selEventIx - 1];
      });
    let st = await fixState(page);
    for (let k = 0; k < 12; k++) {
      await page.click('.fix-onset-next');
      st = await fixState(page);
      if (st.selT - (await prevTickT()) > 2.5) break;
    }
    const prevT = await prevTickT();
    expect(st.selT - prevT).toBeGreaterThan(2.5);
    await dragSelectedTick(page, 12);
    st = await fixState(page);
    expect(st.lastReplay).not.toBeNull();
    expect(st.lastReplay.t0).toBeCloseTo(prevT, 6);
    expect(st.lastReplay.startT).toBeCloseTo(st.lastReplay.fixedT - 2, 6);
    // The first onset has no tick behind it: the changed span starts at the
    // fix itself, and the replay half a second before it.
    while ((await fixState(page)).selGroup > 0) await page.click('.fix-onset-prev');
    await dragSelectedTick(page, 12);
    st = await fixState(page);
    expect(st.lastReplay.t0).toBeCloseTo(st.lastReplay.fixedT, 6);
    expect(st.lastReplay.startT).toBeCloseTo(st.lastReplay.fixedT - 0.5, 6);
  });

  test('43.28 Auto-replay off suppresses the replay but still commits; R replays on demand', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);

    await expect(page.locator('#fix-auto-replay')).toBeChecked(); // on by default
    await page.click('#fix-auto-replay');
    await expect(page.locator('#fix-auto-replay')).not.toBeChecked();
    expect((await fixState(page)).replaySuppressed).toBe(true);

    const before = await refChecksum(page);
    await dragSelectedTick(page, 12);
    const st = await fixState(page);
    // The COMMIT still happened — only the replay is suppressed.
    expect(await refChecksum(page)).not.toEqual(before);
    expect(st.corrections.anchors.length).toBe(1);
    expect(st.aud.playing).toBe(false);
    // ...and the span was recorded, so R can still reach it.
    expect(st.lastReplay).not.toBeNull();

    await page.keyboard.press('r');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.aud?.playing === true,
      undefined,
      { timeout: 10_000 },
    );
    const playing = await fixState(page);
    expect(playing.aud.time).toBeGreaterThanOrEqual(st.lastReplay.startT - 0.05);
    expect(playing.aud.time).toBeLessThan(st.lastReplay.startT + 1.5);
  });

  test('43.29 before the engine arms, the strip reads not-yet-live and a refused drag says why', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { deferReady: true });
    await enterFix(page);

    // Dimmed ticks + a waiting cursor: the answer is where the hand is, not
    // only in the chip at the far corner of the screen.
    await expect(page.locator('.fix-ticks')).toHaveClass(/fix-ticks-pending/);
    await expect(page.locator('.fix-strip')).toHaveClass(/fix-strip-pending/);
    expect(
      await page
        .locator('.fix-ticks')
        .evaluate((el) => getComputedStyle(el).cursor),
    ).toBe('progress');

    // A drag that cannot land answers at the pointer instead of failing mute.
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const st = await fixState(page);
    const x0 = box.x + st.selTickX;
    const y = box.y + box.height / 2;
    await page.mouse.move(x0, y);
    await page.mouse.down();
    await page.mouse.move(x0 + 20, y, { steps: 5 });
    await page.mouse.up();
    expect((await fixState(page)).lastAnnounce).toMatch(/still preparing/i);
    // The keyboard route refuses the same way.
    await page.keyboard.press('Shift+ArrowRight');
    expect((await fixState(page)).lastAnnounce).toMatch(/still preparing/i);
    // Nothing moved.
    expect((await fixState(page)).corrections.anchors.length).toBe(0);

    // The stub only exists once the bootstrap's decode has handed the worker
    // its samples, which is well after the ticks are drawn.
    await page.waitForFunction(
      () => typeof (window as any).__fixStub?.releaseReady === 'function',
      undefined,
      { timeout: 45_000 },
    );
    await page.evaluate(() => (window as any).__fixStub.releaseReady());
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.engineReady === true,
    );
    await expect(page.locator('.fix-ticks')).not.toHaveClass(
      /fix-ticks-pending/,
    );
    await expect(page.locator('.fix-strip')).not.toHaveClass(
      /fix-strip-pending/,
    );
  });

  test('43.30 the playhead is a bracket: arrowheads above and below, nothing across the waveform', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // Park it exactly on the selected onset's tick — the hardest case for
    // telling playhead from tick, and the one the bracket exists for.
    const st = await fixState(page);
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), st.selT);
    await page.waitForFunction(
      (t) => Math.abs((window as any)._listenTest.fix.aud.time - t) < 1e-6,
      st.selT,
    );
    // One rAF for the paint the seek scheduled.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );

    /** Painted rows of a strip canvas: extent and centre of ink per row. */
    const rows = (sel: string) =>
      page.evaluate((s) => {
        const c = document.querySelector(s) as HTMLCanvasElement;
        const { width: w, height: h } = c;
        const d = c.getContext('2d')!.getImageData(0, 0, w, h).data;
        const out: { y: number; n: number; minX: number; maxX: number }[] = [];
        for (let y = 0; y < h; y++) {
          let n = 0;
          let minX = -1;
          let maxX = -1;
          for (let x = 0; x < w; x++) {
            if (d[(y * w + x) * 4 + 3] > 10) {
              n++;
              if (minX < 0) minX = x;
              maxX = x;
            }
          }
          if (n) out.push({ y, n, minX, maxX });
        }
        return { h, w, out };
      }, sel);

    const geom = await page.evaluate(() => ({
      stripH: (document.querySelector('.fix-strip') as HTMLElement).clientHeight,
      lanesH: (document.querySelector('.fix-lanes') as HTMLElement).clientHeight,
      // The rulers' band (0.133.0): the lanes start below the top one.
      rulerH: (document.querySelector('.fix-lanes') as HTMLElement).offsetTop,
    }));
    const R = geom.rulerH;
    const lanesBottom = R + geom.lanesH;
    // The gutter the lower arrowhead lives in comes out of the STRIP's own
    // height (the score pane's must not move — it feeds the prewarm fit),
    // between the lanes and the bottom ruler.
    const gutter = geom.stripH - R - lanesBottom;
    expect(gutter).toBeGreaterThanOrEqual(8);

    const ph = await rows('.fix-playhead');
    expect(ph.out.length).toBeGreaterThan(0);
    const top = ph.out.filter((r) => r.y < ph.h / 2);
    const bot = ph.out.filter((r) => r.y >= ph.h / 2);
    // Two marks, one per side, and NOTHING between them: no line crossing the
    // waveform is the whole point — a vertical line is the tick's shape.
    expect(top.length).toBeGreaterThan(4);
    expect(bot.length).toBeGreaterThan(4);
    expect(Math.max(...top.map((r) => r.y))).toBeLessThan(R + 14);
    expect(Math.min(...bot.map((r) => r.y))).toBeGreaterThan(ph.h - R - 14);
    const middle = ph.out.filter((r) => r.y >= R + 14 && r.y <= ph.h - R - 14);
    expect(middle).toEqual([]);
    // Neither arrowhead is drawn over a ruler.
    expect(ph.out.filter((r) => r.y < R || r.y >= ph.h - R)).toEqual([]);
    // The top arrowhead is just below the top ruler (the strip's top edge is
    // where every connector lands), and it tapers downward: base at the
    // ruler, apex pointing at the position.
    expect(Math.min(...top.map((r) => r.y))).toBeGreaterThanOrEqual(R);
    expect(top[0].n).toBeGreaterThan(top[top.length - 1].n);
    // The bottom one is OUTSIDE the waveform, in the gutter, tapering up.
    expect(Math.min(...bot.map((r) => r.y))).toBeGreaterThanOrEqual(lanesBottom);
    expect(bot[bot.length - 1].n).toBeGreaterThan(bot[0].n);
    // Both apexes sit on the position, and the position is the tick's x.
    const centre = (r: { minX: number; maxX: number }) => (r.minX + r.maxX) / 2;
    expect(Math.abs(centre(top[0]) - centre(bot[bot.length - 1]))).toBeLessThan(1.5);
    expect(Math.abs(centre(top[0]) - st.selTickX)).toBeLessThan(2);

    // The ticks keep out of the gutter: it belongs to the playhead alone.
    const tk = await rows('.fix-ticks');
    expect(tk.out.length).toBeGreaterThan(0);
    expect(Math.max(...tk.out.map((r) => r.y))).toBeLessThan(lanesBottom);
  });

  test('43.31 a released drag snaps to the nearest detected onset; Alt while dragging, or Snap off, places it freely', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 5; k++) await page.click('.fix-onset-next');
    const before = await fixState(page);
    const pps = before.stripPps;
    const dropT = before.selT + 40 / pps; // where a 40 px drag lands
    const peakT = dropT + 3 / pps; // 3 px past it: inside the snap radius
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks), [peakT, peakT + 5]);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);

    // Snapped: the anchor lands EXACTLY on the detected onset.
    await dragSelectedTick(page, 40);
    let st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.corrections.anchors[0].t).toBeCloseTo(peakT, 6);
    expect(st.lastDrag).toMatchObject({ snapped: true });
    expect(st.lastDrag.t).toBeCloseTo(peakT, 6);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );

    // Alt held through the release: the raw drop point, not the peak.
    await page.keyboard.down('Alt');
    await dragSelectedTick(page, 40);
    await page.keyboard.up('Alt');
    st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.lastDrag.snapped).toBe(false);
    expect(Math.abs(st.corrections.anchors[0].t - peakT)).toBeGreaterThan(1 / pps);
    expect(Math.abs(st.corrections.anchors[0].t - dropT)).toBeLessThan(1.5 / pps);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );

    // Snap off (the sticky switch): free placement without any modifier.
    await page.click('#fix-snap-onsets');
    await dragSelectedTick(page, 40);
    st = await fixState(page);
    expect(st.snapOnsets).toBe(false);
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.lastDrag.snapped).toBe(false);
    expect(Math.abs(st.corrections.anchors[0].t - dropT)).toBeLessThan(1.5 / pps);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  // --- Feedback round 1 (2026-09-02): multi-select and "move to nearest onset" ---

  /** Marquee-select the ticks whose x lies between two page ticks (inclusive). */
  async function marqueeSelect(page: Page, fromIx: number, toIx: number) {
    const st = await fixState(page);
    const ticks: { ix: number; x: number }[] = st.pageTicks;
    const xs = ticks.map((t) => t.x).sort((a, b) => a - b);
    const xa = ticks.find((t) => t.ix === fromIx)!.x;
    const xb = ticks.find((t) => t.ix === toIx)!.x;
    // Start and end a little outside the two ticks, but clear of any other.
    const gapBefore = xs.filter((x) => x < xa).pop() ?? -100;
    const gapAfter = xs.find((x) => x > xb) ?? xb + 100;
    const x0 = Math.max(xa - 10, (gapBefore + xa) / 2);
    const x1 = Math.min(xb + 10, (xb + gapAfter) / 2);
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const y = box.y + box.height / 2;
    // The PRESS must miss every tick's hit window (TICK_HIT_PX = 8: a tick
    // under 9 px away takes it). Firefox delivers mouse events at whole pixels:
    // a press midway between ticks 18.8 px apart, 9.4 px from each, arrived
    // 8.6 px from one and grabbed it (43.32 on Firefox since 2026-11-13). So
    // the marquee starts in the WIDER of the two outer gaps (it selects the
    // same ticks dragged either way), at the whole pixel there farthest from
    // every tick, and says so plainly when none clears the window.
    const clearance = (cx: number) => Math.min(...xs.map((x) => Math.abs(cx - box.x - x)));
    const leftWide = xa - gapBefore >= gapAfter - xb;
    const mid = Math.round(box.x + (leftWide ? x0 : x1));
    const press = [mid - 1, mid, mid + 1].sort((a, b) => clearance(b) - clearance(a))[0];
    if (clearance(press) < 9.05) {
      throw new Error(`marqueeSelect: no pixel beside ticks ${fromIx}–${toIx} clears the tick hit window`);
    }
    const release = box.x + (leftWide ? x1 : x0);
    await page.mouse.move(press, y);
    await page.mouse.down();
    await page.mouse.move((press + release) / 2, y, { steps: 3 });
    await page.mouse.move(release, y, { steps: 3 });
    await page.mouse.up();
  }

  test('43.32 marquee, Shift+click and A select several ticks; S moves them to the nearest detected onsets as ONE undo step; Escape clears; default is the selected onset', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // No run-on room: on this short fixture page its 2 s would pack the ticks
    // closer than the hit radius, and the marquee's start would land on one.
    await page.selectOption('#fix-run-on', '0');
    for (let k = 0; k < 5; k++) await page.click('.fix-onset-next');
    let st = await fixState(page);
    const sel = st.selGroup;
    expect(st.multiSel).toEqual([]);
    const ticksOf = (ixs: number[]) => st.pageTicks.filter((t: any) => ixs.includes(t.ix));
    // Marquee over three ticks starting at the selected one.
    await marqueeSelect(page, sel, sel + 2);
    st = await fixState(page);
    expect(st.multiSel).toEqual([sel, sel + 1, sel + 2]);
    // Shift+click toggles membership.
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const y = box.y + box.height / 2;
    const xSel3 = ticksOf([sel + 3])[0].x;
    await page.keyboard.down('Shift');
    await page.mouse.click(box.x + xSel3, y);
    await page.keyboard.up('Shift');
    st = await fixState(page);
    expect(st.multiSel).toEqual([sel, sel + 1, sel + 2, sel + 3]);
    await page.keyboard.down('Shift');
    await page.mouse.click(box.x + xSel3, y);
    await page.keyboard.up('Shift');
    st = await fixState(page);
    expect(st.multiSel).toEqual([sel, sel + 1, sel + 2]);
    // A selects every onset on the page; again clears; Escape clears too.
    await page.keyboard.press('a');
    st = await fixState(page);
    expect(st.multiSel).toHaveLength(st.pageGroupCount);
    await page.keyboard.press('a');
    expect((await fixState(page)).multiSel).toEqual([]);
    await marqueeSelect(page, sel, sel + 1);
    expect((await fixState(page)).multiSel).toHaveLength(2);
    await page.keyboard.press('Escape');
    st = await fixState(page);
    expect(st.multiSel).toEqual([]);
    expect(st.active).toBe(true); // Escape cleared the selection, not the session

    // The command: three selected, detected onsets near two of them (80 and
    // 100 ms off), none within the 250 ms radius of the third.
    const tOf = (ix: number) => st.pageTicks.find((t: any) => t.ix === ix)!.t;
    const targets = [tOf(sel) + 0.08, tOf(sel + 1) + 0.1];
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks), targets);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    const checksumBefore = await refChecksum(page);
    await marqueeSelect(page, sel, sel + 2);
    await page.keyboard.press('s');
    await page.waitForFunction(
      () => {
        const f = (window as any)._listenTest.fix;
        return f.lastBatch && !f.realignBusy && f.chipState !== 'realign';
      },
      undefined,
      { timeout: 60_000 },
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    expect(st.lastBatch).toMatchObject({ requested: 3, moved: 2, noTarget: 1, blocked: 0 });
    expect(st.corrections.anchors).toHaveLength(2);
    expect(st.corrections.anchors[0].t).toBeCloseTo(targets[0], 6);
    expect(st.corrections.anchors[1].t).toBeCloseTo(targets[1], 6);
    // ONE history entry for the batch: a single undo restores everything.
    await expect(page.locator('#undo-btn')).toHaveText(/Undo: alignment anchors \(2\)/);
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );
    expect(await refChecksum(page)).toEqual(checksumBefore);
    await page.click('#redo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 2,
    );
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );

    // Default scope: with nothing multi-selected, S moves the SELECTED onset
    // alone, as a plain anchor (a single undo step named like any drag).
    await page.keyboard.press('Escape');
    await page.click('.fix-onset-prev');
    await page.click('.fix-onset-next'); // back on `sel`, multi-selection empty
    st = await fixState(page);
    expect(st.selGroup).toBe(sel);
    expect(st.multiSel).toEqual([]);
    await page.click('#fix-snap-sel');
    await page.waitForFunction(
      () => {
        const f = (window as any)._listenTest.fix;
        return f.corrections.anchors.length === 1 && !f.realignBusy;
      },
      undefined,
      { timeout: 60_000 },
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    expect(st.corrections.anchors[0].t).toBeCloseTo(targets[0], 6);
    expect(st.lastBatch).toMatchObject({ requested: 1, moved: 1 });
    await expect(page.locator('#undo-btn')).toHaveText('Undo: alignment anchor');
  });

  test('43.89 Distribute (D): the ticks between the selection\'s first and last go to a constant tempo in score time; free ends are pinned (approve), the moved ticks anchored as distributed (kind drag + flag, saved so); one undo step, exact; redo keeps the flag; Enter promotes one', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay'); // the replay's follower would move the selection
    await page.selectOption('#fix-run-on', '0'); // room for the marquee on this short page
    let st = await fixState(page);
    const sel = st.selGroup;
    const checksum0 = await refChecksum(page);
    await marqueeSelect(page, sel, sel + 4);
    expect((await fixState(page)).multiSel).toEqual([sel, sel + 1, sel + 2, sel + 3, sel + 4]);
    await page.keyboard.press('d');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastDistribute !== null);
    st = await fixState(page);
    expect(st.lastDistribute).toMatchObject({ lo: sel, hi: sel + 4, moved: 3, splits: 0, pinned: 2, degenerate: 0 });
    const anchors = st.corrections.anchors;
    expect(anchors.map((a: any) => [a.kind, !!a.distributed])).toEqual([
      ['approve', false],
      ['drag', true],
      ['drag', true],
      ['drag', true],
      ['approve', false],
    ]);
    // Constant tempo: every tick on the straight line through the ends in (q, t).
    const [A, B] = [anchors[0], anchors[4]];
    for (const a of anchors) {
      expect(a.t, `anchor ${a.i}`).toBeCloseTo(A.t + ((a.q - A.q) * (B.t - A.t)) / (B.q - A.q), 9);
    }
    // The tables agree, every note in the span keeps a positive length, and the
    // saved record carries the flag on a kind older versions read.
    const tbl = await page.evaluate(([i0, i1]) => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      const out = [];
      for (let e = i0; e <= i1; e++) out.push({ on: sc.ref_onset[e], off: sc.ref_offset[e] });
      return out;
    }, [A.i, B.i]);
    for (const a of anchors) expect(tbl[a.i - A.i].on).toBeCloseTo(a.t, 9);
    for (const r of tbl) expect(r.off).toBeGreaterThan(r.on);
    const saved = await page.evaluate(() => (window as any)._listenTest.alignmentJSON.header.corrections.anchors);
    expect(saved.filter((a: any) => a.distributed).map((a: any) => a.kind)).toEqual(['drag', 'drag', 'drag']);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: distribute onsets (5)');
    // One undo step restores the tables exactly and takes every anchor off.
    await page.click('#undo-btn');
    st = await fixState(page);
    expect(st.corrections.anchors).toEqual([]);
    expect(await refChecksum(page)).toEqual(checksum0);
    // Redo: the same times, the flags back.
    await page.click('#redo-btn');
    st = await fixState(page);
    expect(st.corrections.anchors.map((a: any) => [a.kind, !!a.distributed, a.t])).toEqual(
      anchors.map((a: any) => [a.kind, !!a.distributed, a.t]),
    );
    // Enter on a distributed tick promotes it where it stands; Enter again unanchors.
    await page.keyboard.press('Escape');
    st = await fixState(page);
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const tick = st.pageTicks.find((p: any) => p.ix === sel + 2);
    await page.mouse.click(box.x + tick.x, box.y + box.height / 2);
    expect((await fixState(page)).selGroup).toBe(sel + 2);
    const iMid = anchors[2].i;
    await page.keyboard.press('Enter');
    st = await fixState(page);
    const promoted = st.corrections.anchors.find((a: any) => a.i === iMid);
    expect(promoted).toMatchObject({ kind: 'approve', t: anchors[2].t });
    expect(promoted.distributed).toBeUndefined();
    await page.keyboard.press('Enter');
    st = await fixState(page);
    expect(st.corrections.anchors.find((a: any) => a.i === iMid)).toBeUndefined();
  });

  test('43.90 Distribute: an ordinary anchor inside the span stays and splits it; a gap inside, a two-tick selection, and audio-to-audio correction are refused', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.selectOption('#fix-run-on', '0');
    let st = await fixState(page);
    const sel = st.selGroup;
    // Anchor the middle tick where it stands (Enter), then distribute around it.
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const y = box.y + box.height / 2;
    const mid = st.pageTicks.find((p: any) => p.ix === sel + 2);
    await page.mouse.click(box.x + mid.x, y);
    await page.keyboard.press('Enter');
    st = await fixState(page);
    const fixedA = st.corrections.anchors[0];
    expect(fixedA.kind).toBe('approve');
    await marqueeSelect(page, sel, sel + 4);
    await page.keyboard.press('d');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastDistribute !== null);
    st = await fixState(page);
    expect(st.lastDistribute).toMatchObject({ moved: 2, splits: 1, pinned: 2 });
    const an = st.corrections.anchors;
    const kept = an.find((a: any) => a.i === fixedA.i);
    expect(kept).toEqual(fixedA); // untouched, not flagged
    // Each half at its own constant tempo.
    const line = (a: any, b: any, q: number) => a.t + ((q - a.q) * (b.t - a.t)) / (b.q - a.q);
    expect(an[1].t).toBeCloseTo(line(an[0], an[2], an[1].q), 9);
    expect(an[3].t).toBeCloseTo(line(an[2], an[4], an[3].q), 9);
    // Two ticks, nothing between: refused, nothing changes.
    const before = JSON.stringify(st.corrections.anchors);
    await page.keyboard.press('Escape');
    await marqueeSelect(page, sel + 5, sel + 6);
    await page.keyboard.press('d');
    st = await fixState(page);
    expect(st.lastAnnounce).toMatch(/at least one tick between/);
    expect(JSON.stringify(st.corrections.anchors)).toBe(before);
    // A gap inside: lay one from sel+6 to sel+7 (G), then select across it.
    await page.keyboard.press('Escape');
    const t6 = st.pageTicks.find((p: any) => p.ix === sel + 6);
    await page.mouse.click(box.x + t6.x, y);
    await page.keyboard.press('g');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gapBands > 0 || (window as any)._listenTest.fix.corrections.gaps.length > 0);
    await marqueeSelect(page, sel + 5, sel + 8);
    await page.keyboard.press('d');
    st = await fixState(page);
    expect(st.lastAnnounce).toMatch(/unscored gap lies inside/);
    // Audio-to-audio with a score: the button works there too (43.102).
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFixOn(page, TARGET_ROW);
    await expect(page.locator('#fix-distribute-btn')).toBeEnabled();
  });

  test('43.103 a plain click on one tick drops the multi-selection, even on one of its members, so Enter acts on that tick alone (issue #39); Shift+click still adds', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.selectOption('#fix-run-on', '0');
    let st = await fixState(page);
    const sel = st.selGroup;
    await marqueeSelect(page, sel, sel + 3);
    expect((await fixState(page)).multiSel).toEqual([sel, sel + 1, sel + 2, sel + 3]);
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const y = box.y + box.height / 2;
    st = await fixState(page);
    const member = st.pageTicks.find((p: any) => p.ix === sel + 2);
    await page.mouse.click(box.x + member.x, y);
    st = await fixState(page);
    expect(st.multiSel).toEqual([]);
    expect(st.selGroup).toBe(sel + 2);
    await page.keyboard.press('Enter');
    st = await fixState(page);
    expect(st.corrections.anchors.map((a: any) => a.i)).toEqual([st.selEventIx]);
    // Shift+click builds a multi-selection again.
    const other = st.pageTicks.find((p: any) => p.ix === sel + 4);
    await page.keyboard.down('Shift');
    await page.mouse.click(box.x + other.x, y);
    await page.keyboard.up('Shift');
    expect((await fixState(page)).multiSel).toEqual([sel + 4]);
  });

  test('43.102 Distribute in audio-to-audio correction (a score present): the moved ticks become distributed TARGET anchors at a constant tempo in score time, the grid follows exactly, the record keeps the flag; one undo step restores the grid bit-exactly; redo keeps the flags; Enter promotes one', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.selectOption('#fix-run-on', '0');
    let st = await fixState(page);
    expect(st.mode).toBe('audio');
    const sel = st.selGroup;
    const before = await gridSnapshot(page);
    const refTables0 = await refChecksum(page);
    const refGrid0 = await page.evaluate(() => {
      const T = (window as any)._listenTest;
      return Array.from(T.session.alignmentGrids[T.fix.refFile]);
    });
    await marqueeSelect(page, sel, sel + 4);
    await page.keyboard.press('d');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastDistribute !== null);
    st = await fixState(page);
    expect(st.lastDistribute).toMatchObject({ lo: sel, hi: sel + 4, moved: 3, splits: 0, pinned: 2 });
    // Only the recording's side changes: the score ↔ reference tables, its
    // anchors, and the reference's own grid stay exactly as they were.
    expect(await refChecksum(page)).toEqual(refTables0);
    expect(st.corrections.anchors).toEqual([]);
    expect(
      await page.evaluate(() => {
        const T = (window as any)._listenTest;
        return Array.from(T.session.alignmentGrids[T.fix.refFile]);
      }),
    ).toEqual(refGrid0);
    const an = st.gridAnchors;
    expect(an.map((a: any) => [a.kind, !!a.distributed])).toEqual([
      ['approve', false],
      ['drag', true],
      ['drag', true],
      ['drag', true],
      ['approve', false],
    ]);
    const [A, B] = [an[0], an[4]];
    for (const a of an) {
      expect(a.t, `anchor at ${a.refT}`).toBeCloseTo(A.t + ((a.q - A.q) * (B.t - A.t)) / (B.q - A.q), 9);
      // The grid carries each anchor exactly, so the tick shows it.
      expect(await projectInPage(page, a.refT)).toBeCloseTo(a.t, 6);
    }
    const after = await gridSnapshot(page);
    expect(after.sameArray).toBe(true);
    expect(after.checksum).not.toBe(before.checksum);
    const hdr = await page.evaluate(
      () => (window as any)._listenTest.session.loadedAlignmentJSON.header.corrections,
    );
    expect(hdr.anchors).toEqual([]);
    expect(hdr.audio[TARGET_ROW].anchors.filter((a: any) => a.distributed).map((a: any) => a.kind)).toEqual([
      'drag',
      'drag',
      'drag',
    ]);
    // One undo step: the grid bit-exact, no anchors.
    await page.click('#undo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 0);
    expect((await gridSnapshot(page)).checksum).toBe(before.checksum);
    // Redo: the same values, the flags back.
    await page.click('#redo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 5);
    expect((await gridSnapshot(page)).checksum).toBe(after.checksum);
    st = await fixState(page);
    expect(st.gridAnchors.map((a: any) => [a.kind, !!a.distributed, a.t])).toEqual(
      an.map((a: any) => [a.kind, !!a.distributed, a.t]),
    );
    // Enter on a distributed tick promotes it where it stands.
    await page.keyboard.press('Escape');
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const tick = st.pageTicks.find((p: any) => p.ix === sel + 2);
    await page.mouse.click(box.x + tick.x, box.y + box.height / 2);
    expect((await fixState(page)).selGroup).toBe(sel + 2);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (r) => {
        const a = (window as any)._listenTest.fix.gridAnchors.find((x: any) => Math.abs(x.refT - r) < 1e-6);
        return a && !a.distributed;
      },
      an[2].refT,
    );
    st = await fixState(page);
    const promoted = st.gridAnchors.find((a: any) => Math.abs(a.refT - an[2].refT) < 1e-6);
    expect(promoted.kind).toBe('approve');
    expect(promoted.t).toBeCloseTo(an[2].t, 6);
  });

  test('43.33 the snap target can be the perceived attack instead of the detected onset — for the drag magnet and for S alike', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    for (let k = 0; k < 5; k++) await page.click('.fix-onset-next');
    const before = await fixState(page);
    const pps = before.stripPps;
    expect(before.snapTarget).toBe('flux');
    const dropT = before.selT + 40 / pps;
    const patT = dropT + 3 / pps; // the perceived attack sits 3 px past the drop
    const peakT = patT - 0.06; // …and the detected onset 60 ms before it
    // A second pair NEAR the selected onset, for the command (its radius is
    // 250 ms — the drop point is the best part of a second away).
    const peakNear = before.selT + 0.12;
    const patNear = peakNear + 0.06;
    await page.evaluate(
      ([p, q, shift]) => (window as any).__fixStub.sendLanes([p, q], { patShift: shift }),
      [peakT, peakNear, 0.06],
    );
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.patCount === 2);
    await page.check('#fix-snap-target-perceived');
    expect((await fixState(page)).snapTarget).toBe('perceived');
    // The magnet lands on the perceived attack, not the flux peak.
    await dragSelectedTick(page, 40);
    let st = await fixState(page);
    expect(st.lastDrag.snapped).toBe(true);
    expect(st.corrections.anchors[0].t).toBeCloseTo(patT, 6);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );
    // So does the command, on the near pair: the perceived attack, 180 ms on.
    await page.keyboard.press('s');
    await page.waitForFunction(
      () => {
        const f = (window as any)._listenTest.fix;
        return f.corrections.anchors.length === 1 && !f.realignBusy;
      },
      undefined,
      { timeout: 60_000 },
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    expect(st.corrections.anchors[0].t).toBeCloseTo(patNear, 6);
    // Back to the flux peaks: the same command lands 60 ms earlier.
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );
    await page.check('#fix-snap-target-flux');
    await page.keyboard.press('s');
    await page.waitForFunction(
      () => {
        const f = (window as any)._listenTest.fix;
        return f.corrections.anchors.length === 1 && !f.realignBusy;
      },
      undefined,
      { timeout: 60_000 },
    );
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    expect((await fixState(page)).corrections.anchors[0].t).toBeCloseTo(peakNear, 6);
  });

  // --- Feedback round 2 (2026-09-02): one peak, one mark ---

  /** Shift+click the ticks of the given groups (adds them to the multi-selection). */
  async function shiftClickTicks(page: Page, ixs: number[]) {
    const st = await fixState(page);
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const y = box.y + box.height / 2;
    await page.keyboard.down('Shift');
    for (const ix of ixs) {
      const x = st.pageTicks.find((t: any) => t.ix === ix)!.x;
      await page.mouse.click(box.x + x, y);
    }
    await page.keyboard.up('Shift');
  }

  const waitBatch = (page: Page) =>
    page.waitForFunction(
      () => {
        const f = (window as any)._listenTest.fix;
        return f.lastBatch && !f.realignBusy && f.chipState !== 'realign';
      },
      undefined,
      { timeout: 60_000 },
    );

  test('43.34 one detected onset attracts ONE mark: the batch assigns peaks monotonically with score-time spacing, a claimed peak repels the drag magnet, and the losers are left to the realign', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // Two consecutive onsets on the page close enough (< 450 ms apart) that
    // one peak between them lies within the command's 250 ms radius of BOTH.
    let st = await fixState(page);
    const ticks: { ix: number; t: number }[] = st.pageTicks;
    let a = -1;
    for (let k = 0; k + 1 < ticks.length; k++) {
      const d = ticks[k + 1].t - ticks[k].t;
      if (d > 0.2 && d < 0.45 && ticks[k].ix > st.selGroup) {
        a = k;
        break;
      }
    }
    expect(a, 'the fixture page has no suitable onset pair').toBeGreaterThan(-1);
    const tA = ticks[a].t;
    const tB = ticks[a + 1].t;
    const d = tB - tA;
    const ixA = ticks[a].ix;
    const ixB = ticks[a + 1].ix;
    const evA = st.pageTicks.find((t: any) => t.ix === ixA)!.eventIx;
    const evB = st.pageTicks.find((t: any) => t.ix === ixB)!.eventIx;
    const undoAll = async () => {
      while ((await fixState(page)).corrections.anchors.length) {
        await page.click('#undo-btn');
        await page.waitForTimeout(50);
      }
    };
    // (a) ONE peak between them, nearer to B (0.55 of the way): one mark takes
    // it — the nearer — and the other is left to the realign.
    const shared = tA + 0.55 * d;
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks), [shared]);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 1);
    await shiftClickTicks(page, [ixA, ixB]);
    expect((await fixState(page)).multiSel).toEqual([ixA, ixB]);
    await page.keyboard.press('s');
    await waitBatch(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.corrections.anchors[0].i).toBe(evB);
    expect(st.corrections.anchors[0].t).toBeCloseTo(shared, 6);
    expect(st.lastBatch).toMatchObject({ requested: 2, moved: 1, shared: 1 });
    await expect(page.locator('#undo-btn')).toHaveText('Undo: alignment anchor');
    // The realign moved A (interior of the refilled segment), but not onto B.
    const tAfter = await page.evaluate(
      (ev) => (window as any)._listenTest.session.scoreAlignment.ref_onset[ev],
      evA,
    );
    expect(tAfter).toBeLessThan(shared - 0.01);

    // The drag magnet: a peak claimed by an anchor does not attract another
    // mark. Select A, drag it to within 3 px of B's peak: no snap.
    await page.keyboard.press('Escape');
    await page.evaluate((ix) => {
      const f = (window as any)._listenTest.fix;
      const box = document.querySelector('.fix-ticks') as HTMLCanvasElement;
      // Click A's tick to select it.
      const x = f.pageTicks.find((t: any) => t.ix === ix).x;
      const r = box.getBoundingClientRect();
      box.dispatchEvent(new MouseEvent('mousedown', { clientX: r.x + x, clientY: r.y + r.height / 2, button: 0, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: r.x + x, clientY: r.y + r.height / 2, button: 0, bubbles: true }));
    }, ixA);
    await page.waitForFunction((ix) => (window as any)._listenTest.fix.selGroup === ix, ixA);
    st = await fixState(page);
    const pps = st.stripPps;
    const dx = (shared - st.selT) * pps - 3; // land 3 px before B's peak
    await dragSelectedTick(page, dx);
    st = await fixState(page);
    expect(st.lastDrag.snapped).toBe(false);
    expect(st.corrections.anchors).toHaveLength(2);
    // It was clamped just short of B's anchor rather than snapped onto it.
    const aAnchor = st.corrections.anchors.find((x: any) => x.i === evA)!;
    expect(aAnchor.t).toBeLessThan(shared);
    expect(Math.abs(aAnchor.t - shared)).toBeGreaterThan(0.005);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await undoAll();

    // (b) Two peaks, one near each mark, spaced like the marks: both move.
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks), [tA + 0.08, tB + 0.08]);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    await shiftClickTicks(page, [ixA, ixB]);
    await page.keyboard.press('s');
    await waitBatch(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    const qA = ticks[a].q;
    const qB = ticks[a + 1].q;
    expect(
      st.lastBatch,
      `batch ${JSON.stringify(st.lastBatch)} for d=${d.toFixed(3)} s, dq=${(qB - qA).toFixed(3)}`,
    ).toMatchObject({ requested: 2, moved: 2, shared: 0 });
    expect(st.corrections.anchors.map((x: any) => x.i)).toEqual([evA, evB]);
    expect(st.corrections.anchors[0].t).toBeCloseTo(tA + 0.08, 6);
    expect(st.corrections.anchors[1].t).toBeCloseTo(tB + 0.08, 6);
    await undoAll();

    // (c) A crowded pair — 90 ms apart, for a score interval the local tempo
    // puts at ~d: the two marks may not BOTH land there. Exactly one moves.
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks), [shared - 0.09, shared]);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 2);
    await page.keyboard.press('Escape'); // drop (b)'s multi-selection first
    await shiftClickTicks(page, [ixA, ixB]);
    expect((await fixState(page)).multiSel).toEqual([ixA, ixB]);
    await page.keyboard.press('s');
    await waitBatch(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.lastBatch).toMatchObject({ requested: 2, moved: 1, shared: 1 });
  });

  // --- Increment 4 (2026-09-03): unscored-audio gaps, the exit recompute, the tempo break ---

  /** Step the selection with the nav arrows until event `eventIx` is selected; returns its group index. */
  async function selectEvent(page: Page, eventIx: number) {
    for (let k = 0; k < 60; k++) {
      const st = await fixState(page);
      if (st.selEventIx === eventIx) return st.selGroup as number;
      await page.click(st.selEventIx < eventIx ? '.fix-onset-next' : '.fix-onset-prev');
    }
    throw new Error(`could not select event ${eventIx}`);
  }

  /** The first eight events' live ref tables. */
  const tables = (page: Page) =>
    page.evaluate(() => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return { on: sc.ref_onset.slice(0, 8) as number[], off: sc.ref_offset.slice(0, 8) as number[] };
    });

  const realignsPosted = (page: Page) =>
    page.evaluate(() =>
      (window as any).__fixStub.posted.filter((p: any) => p.type === 'fix_realign'),
    );

  test('43.83 the refill method: auto means onsets on an alignment without the fine-pass stamp and shift with it; the menu overrides it; each refill carries the fixed tick\'s previous time; header.corrections.refill names the methods used', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await expect(page.locator('#fix-refill')).toHaveValue('auto');
    await expect(page.locator('#fix-refill option[value="auto"]')).toHaveText('auto (onsets)');
    const before = await page.evaluate(() =>
      (window as any)._listenTest.session.scoreAlignment.ref_onset.slice(),
    );
    await selectEvent(page, 2);
    await dragSelectedTick(page, 20);
    let posted = await realignsPosted(page);
    expect(posted.length).toBeGreaterThan(0);
    for (const p of posted) expect(p.method).toBe('dlnco');
    // The span ahead starts on the fixed tick and carries where it was.
    const ahead = posted.find((p: any) => p.iA === 2);
    expect(ahead).toBeTruthy();
    expect(ahead.priorA).toBeCloseTo(before[2], 9);
    expect(ahead.priorB).toBeNull();
    // The menu overrides auto; the choice sticks for the page.
    await page.selectOption('#fix-refill', 'shift');
    const n0 = posted.length;
    const moved = await page.evaluate(
      () => (window as any)._listenTest.session.scoreAlignment.ref_onset[2],
    );
    await dragSelectedTick(page, 20);
    posted = await realignsPosted(page);
    const fresh = posted.slice(n0);
    expect(fresh.length).toBeGreaterThan(0);
    for (const p of fresh) expect(p.method).toBe('shift');
    expect(fresh.find((p: any) => p.iA === 2).priorA).toBeCloseTo(moved, 9);
    expect(await page.evaluate(() => localStorage.getItem('listenHere_fixRefill'))).toBe('shift');
    const refill = await page.evaluate(
      () => (window as any)._listenTest.session.loadedAlignmentJSON.header.corrections.refill,
    );
    expect(refill).toEqual({ methods: ['dlnco', 'shift'], shiftTauSec: 1 });
  });

  test('43.84 with the 0.143.0 fine-pass stamp, auto means shift', async ({ page }) => {
    await gotoFixMode(page, (json) => {
      json.header.scoreAligner = { method: 'chroma-dtw+dlnco-fine', coarseRateHz: 5, chromaNfft: 4096 };
    });
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await expect(page.locator('#fix-refill option[value="auto"]')).toHaveText('auto (shift)');
    await selectEvent(page, 2);
    await dragSelectedTick(page, 20);
    const posted = await realignsPosted(page);
    expect(posted.length).toBeGreaterThan(0);
    for (const p of posted) expect(p.method).toBe('shift');
  });

  test('43.35 G lays an unscored-audio gap from the selected onset to the next — a label, data-neutral but for the last note\'s tail — and G on an endpoint removes it; each is one fix-gap undo entry; the band and brackets are drawn', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    // Event 2 (q = 1): the fixture's aligner left 5.6 s on the half-quarter to
    // event 3 — a ready-made stretch of unscored audio.
    const gLeft = await selectEvent(page, 2);
    const before = await tables(page);
    const sumBefore = await refChecksum(page);
    await page.keyboard.press('g');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastGap?.op === 'lay');
    // The redraw is a scheduled frame: wait for the band, not just the record.
    await page.waitForFunction(() => (window as any)._listenTest.fix.gapBands === 1);
    let st = await fixState(page);
    expect(st.corrections.gaps).toHaveLength(1);
    expect(st.corrections.gaps[0].i).toBe(2);
    expect(st.corrections.gaps[0].tEnd).toBeCloseTo(before.on[2], 6);
    expect(st.corrections.gaps[0].tResume).toBeCloseTo(before.on[3], 6);
    expect(st.corrections.anchors.map((a: any) => [a.i, a.kind])).toEqual([
      [2, 'gap'],
      [3, 'gap'],
    ]);
    // Data-neutral: no onset moved. The one offset that changed is event 2's
    // tail, clamped to its notated length at the local tempo so the last note
    // before the gap no longer rings across it in the right ear.
    const after = await tables(page);
    expect(after.on).toEqual(before.on);
    expect(after.off[2]).toBeLessThan(before.off[2]);
    expect(after.off[2]).toBeGreaterThan(before.on[2]);
    expect(after.off[2]).toBeLessThan(before.on[3]);
    for (const k of [0, 1, 3, 4, 5, 6, 7]) expect(after.off[k]).toBe(before.off[k]);
    // Laying is a label: nothing was asked of the worker.
    expect(await realignsPosted(page)).toHaveLength(0);
    // The durable record carries it.
    const rec = await page.evaluate(
      () => (window as any)._listenTest.session.loadedAlignmentJSON.header.corrections,
    );
    expect(rec.gaps).toHaveLength(1);
    expect(rec.anchors).toHaveLength(2);
    // Drawn: one hatched band between the endpoint ticks, painted over the lanes.
    expect(st.gapBands).toBe(1);
    const gRight = st.pageTicks.find((t: any) => t.ix === gLeft + 1);
    expect(gRight).toBeTruthy();
    const painted = await page.evaluate(
      ([xa, xb]) => {
        const c = document.querySelector('.fix-ticks') as HTMLCanvasElement;
        const ctx = c.getContext('2d')!;
        const x = Math.round((xa + xb) / 2);
        const d = ctx.getImageData(x - 4, 4, 9, Math.floor(c.height * 0.5)).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
        return n;
      },
      [st.pageTicks.find((t: any) => t.ix === gLeft).x, gRight.x] as [number, number],
    );
    expect(painted).toBeGreaterThan(0);
    // Undo takes the gap and both anchors off and restores the tail; redo brings all back.
    await expect(page.locator('#undo-btn')).toContainText('unscored-audio gap');
    await page.click('#undo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gapBands === 0);
    st = await fixState(page);
    expect(st.corrections.gaps).toEqual([]);
    expect(st.corrections.anchors).toEqual([]);
    expect((await tables(page)).off[2]).toBe(before.off[2]);
    expect(await refChecksum(page)).toEqual(sumBefore);
    await page.click('#redo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gapBands === 1);
    st = await fixState(page);
    expect(st.corrections.gaps).toHaveLength(1);
    expect((await tables(page)).off[2]).toBe(after.off[2]);
    // G on an endpoint — the right one — removes the gap. The tail stays
    // where the label put it (removing a label restores no 5 s ring).
    await selectEvent(page, 3);
    await page.keyboard.press('g');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastGap?.op === 'remove');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gapBands === 0);
    st = await fixState(page);
    expect(st.corrections.gaps).toEqual([]);
    expect(st.corrections.anchors).toEqual([]);
    expect(
      await page.evaluate(
        () => (window as any)._listenTest.session.loadedAlignmentJSON.header.corrections ?? null,
      ),
    ).toBeNull();
    // Undo the removal: the gap is back with the same boundaries.
    await page.click('#undo-btn');
    st = await fixState(page);
    expect(st.corrections.gaps).toHaveLength(1);
    expect(st.corrections.gaps[0].tEnd).toBeCloseTo(before.on[2], 6);
    expect(st.corrections.anchors.map((a: any) => a.kind)).toEqual(['gap', 'gap']);
  });

  test('43.36 dragging a gap endpoint keeps the gap and moves that boundary: only the span AHEAD realigns, the gap span is never refilled, the last note keeps its length; Approve and S on an endpoint keep it too', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await selectEvent(page, 2);
    await page.keyboard.press('g');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastGap?.op === 'lay');
    const t0 = await tables(page);
    const dur2 = t0.off[2] - t0.on[2];
    // The LEFT endpoint, 20 px earlier. (Each drag auto-replays, and the
    // playback follower moves the selection with the sounding onset — pause,
    // so the next gesture lands on the endpoint and not on whatever sounds.)
    await dragSelectedTick(page, -20);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    let st = await fixState(page);
    expect(st.lastCommit.kind).toBe('gap');
    expect(st.corrections.gaps).toHaveLength(1);
    expect(st.corrections.anchors.map((a: any) => a.kind)).toEqual(['gap', 'gap']);
    const t1 = await tables(page);
    expect(t1.on[2]).toBeLessThan(t0.on[2]);
    expect(st.corrections.gaps[0].tEnd).toBeCloseTo(t1.on[2], 9);
    expect(st.corrections.gaps[0].tResume).toBeCloseTo(t0.on[3], 9);
    // The last note before the gap keeps its length rather than being
    // stretched across the gap by the zero-interior fill.
    expect(t1.off[2] - t1.on[2]).toBeCloseTo(dur2, 6);
    // No realign at all: behind the left endpoint nothing moves (only the
    // previous note's offset follows, locally), and the gap span (2 → 3)
    // ahead of it is never sent anywhere.
    let posted = await realignsPosted(page);
    expect(posted).toHaveLength(0);
    // The RIGHT endpoint, 20 px later.
    await selectEvent(page, 3);
    await dragSelectedTick(page, 20);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await selectEvent(page, 3);
    st = await fixState(page);
    expect(st.lastCommit.kind).toBe('gap');
    const t2 = await tables(page);
    expect(t2.on[3]).toBeGreaterThan(t0.on[3]);
    expect(st.corrections.gaps[0].tResume).toBeCloseTo(t2.on[3], 9);
    expect(st.corrections.gaps[0].tEnd).toBeCloseTo(t1.on[2], 9);
    expect(t2.off[2] - t2.on[2]).toBeCloseTo(dur2, 6);
    posted = await realignsPosted(page);
    expect(posted).toHaveLength(1);
    expect(posted[0].iA).toBe(3); // the span ahead only
    // Approve (Enter) on an endpoint keeps the gap.
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastCommit?.realigned === 0);
    st = await fixState(page);
    expect(st.corrections.gaps).toHaveLength(1);
    expect(st.corrections.anchors.map((a: any) => a.kind)).toEqual(['gap', 'gap']);
    // S with a detected onset just after the right endpoint moves it and keeps the gap.
    const tr = t2.on[3];
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks), [tr + 0.12]);
    await page.waitForFunction(() => (window as any)._listenTest.fix.lanes?.peakCount === 1);
    await page.keyboard.press('s');
    await waitBatch(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    expect(st.lastBatch, JSON.stringify(st.lastBatch)).toMatchObject({ requested: 1, moved: 1 });
    expect(st.corrections.gaps).toHaveLength(1);
    expect(st.corrections.gaps[0].tResume).toBeCloseTo(tr + 0.12, 3);
    expect(st.corrections.anchors.map((a: any) => a.kind)).toEqual(['gap', 'gap']);
  });

  test('43.37 leaving fix mode recomputes the main view\'s synth grid from the corrected tables; an undo landing outside a session recomputes it again', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    const SYNTH = 'Score (synthesised from MEI)';
    const synthGrid = () =>
      page.evaluate((k) => {
        const g = (window as any)._listenTest.alignmentGrids[k];
        return g ? (Array.from(g) as number[]) : null;
      }, SYNTH);
    await page.waitForFunction(
      (k) => Array.isArray((window as any)._listenTest.alignmentGrids[k]),
      SYNTH,
    );
    const g0 = (await synthGrid())!;
    expect(g0.length).toBeGreaterThan(100);
    await enterFix(page);
    await waitLoopReady(page);
    await selectEvent(page, 6);
    await dragSelectedTick(page, 30);
    // The main view is hidden and untouched while the session is open…
    expect(await synthGrid()).toEqual(g0);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    // …and recomputed ONCE at exit: the grid is the interpolation of the live tables.
    const g1 = (await synthGrid())!;
    expect(g1).not.toEqual(g0);
    const expected = await page.evaluate(async () => {
      const m: any = await import('/static/js/listen.js');
      const ms: any = await import('/static/js/engine/mei-synth.js');
      const ref = m.alignmentGrids[m.getReferenceAudioIx()];
      return ms.interpAlignmentGrid(
        ref,
        m.scoreAlignment.ref_onset,
        m.correctedSynthOnsets || m.scoreAlignment.synth_onset,
      ) as number[];
    });
    expect(g1).toEqual(expected);
    // A history hop outside the session: undo from the main view restores the tables AND the grid.
    await page.click('#undo-btn');
    await page.waitForFunction(() =>
      ((window as any)._listenTest.fix.lastAnnounce || '').startsWith('Undid'),
    );
    expect(await synthGrid()).toEqual(g0);
  });

  test('43.38 a gap in header.corrections breaks the tempo curve instead of plunging it: the run before the unscored span ends with a break, no sample crosses it', async ({
    page,
  }) => {
    const model = () =>
      page.evaluate(() => (window as any)._listenTest.tempoModel('audio-a.mp3'));
    const showCurve = async () => {
      await page.locator('#show-tempo-curve').check({ force: true });
      await page.waitForFunction(
        () => !!(window as any)._listenTest.tempoModel?.('audio-a.mp3'),
      );
    };
    // The control first (the route patch below would otherwise stay registered):
    // unlabelled, the fixture's 5.6 s on half a quarter reads as a ~10 QPM plunge.
    await gotoFixMode(page);
    await showCurve();
    const ctl = (await model()).smoothed as any[];
    expect(ctl.some((p) => p.breakAfter)).toBe(false);
    expect(ctl.some((p) => Math.abs(p.scoreTime - 1.5) < 1e-9)).toBe(true);
    expect(Math.min(...ctl.filter((p) => p.scoreTime < 6).map((p) => p.tempo))).toBeLessThan(20);
    expect(ctl.some((p) => Math.abs(p.scoreTime - 5.5) < 1e-9)).toBe(true);
    // Labelled as gaps — between events 2 and 3 (the plunge, inside the curve's
    // FIRST interval, so no earlier point can carry its break) and between
    // events 12 and 13 (q 5.208 → 5.25, an interior one) — the curve drops the
    // interval crossing each span and the run before an interior gap ends with
    // a break.
    await gotoFixMode(page, (json) => {
      const s = json.body.score;
      const gapAnchor = (i: number) => ({ i, q: s.score_onset[i], t: s.ref_onset[i], kind: 'gap', ts: 1 });
      json.header.corrections = {
        version: 1,
        base: null,
        anchors: [gapAnchor(2), gapAnchor(3), gapAnchor(12), gapAnchor(13)],
        gaps: [
          { i: 2, tEnd: s.ref_onset[2], tResume: s.ref_onset[3], ts: 1 },
          { i: 12, tEnd: s.ref_onset[12], tResume: s.ref_onset[13], ts: 1 },
        ],
      };
    });
    await showCurve();
    const pts = (await model()).smoothed as any[];
    expect(pts.some((p) => Math.abs(p.scoreTime - 1.5) < 1e-9)).toBe(false);
    expect(pts.some((p) => Math.abs(p.scoreTime - 5.5) < 1e-9)).toBe(false);
    expect(Math.min(...pts.filter((p) => p.scoreTime < 8).map((p) => p.tempo))).toBeGreaterThan(20);
    // The break sits on the last point before the interior span.
    const brk = pts.filter((p) => p.breakAfter);
    expect(brk).toHaveLength(1);
    expect(brk[0].scoreTime).toBeCloseTo(4.5, 9);
  });

  test('43.39 the synth ear is level-matched to the recording: its typical frame level sits a little under the recording\'s instead of at a normalised peak, and never clips', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    const st = await fixState(page);
    const lv = st.aud.levels;
    expect(lv).toBeTruthy();
    expect(lv.rec).toBeGreaterThan(0.001);
    expect(lv.syn).toBeGreaterThan(0.001);
    // The gain is the level match (0.7 × recording / synth), not the peak clamp,
    // on this fixture — and never above the peak clamp anywhere.
    expect(lv.gain).toBeCloseTo((0.7 * lv.rec) / lv.syn, 6);
    expect(lv.gain).toBeLessThanOrEqual(lv.peakGain + 1e-9);
    // Measured on the buffer the ear hears: over the piece's first minute of
    // music the synth's RMS is below the recording's and within a factor of
    // three of it (the old 0.9-peak law put it several times ABOVE).
    const rms = await page.evaluate(() => {
      const ctl = (window as any)._listenTest.fixCtl;
      return { left: ctl.channelRms(0, 3, 63), right: ctl.channelRms(1, 3, 63) };
    });
    expect(rms.right).toBeLessThan(rms.left);
    expect(rms.right).toBeGreaterThan(rms.left / 3);
    // Nothing in the synth ear clips.
    const peak = await page.evaluate(() => {
      const a = (window as any)._listenTest.fixCtl;
      return a.channelPeak ? a.channelPeak(1, 0, 300) : null;
    });
    if (peak !== null) expect(peak).toBeLessThanOrEqual(0.9 + 1e-6);
  });

  // --- Increment 5 (2026-09-11): audio-to-audio correction on the same score pane ---

  test('43.40 audio-to-audio entry: a non-reference row opens audio mode on that recording — its waveform on the strip, every tick projected through its live grid, the engine and the lanes target it, gaps stand down', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    const st = await fixState(page);
    expect(st.mode).toBe('audio');
    expect(st.entryFile).toBe(TARGET_ROW);
    expect(st.targetFile).toBe(TARGET_ROW);
    expect(st.stripFile).toBe(TARGET_ROW);
    expect(st.refFile).toBe(REF_ROW);
    expect(st.targetReady).toBe(true);
    // The strip and the audition's left ear are the TARGET recording (audio-a
    // is ~277 s; the reference audio-b is ~305 s).
    expect(st.aud.duration).toBeGreaterThan(270);
    expect(st.aud.duration).toBeLessThan(285);
    expect(st.targetInfo.name).toBe(TARGET_ROW);
    expect(await page.locator('.fix-title').textContent()).toBe(`${REF_ROW} ↔ ${TARGET_ROW}`);
    // The engine got the target beside the reference, and the lanes were
    // asked for the target's audio.
    const posted = await page.evaluate(() => (window as any).__fixStub.posted);
    const begin = posted.find((p: any) => p.type === 'fix_target_begin');
    expect(begin.name).toBe(TARGET_ROW);
    expect(begin.samplesLen).toBeGreaterThan(22050 * 200);
    expect(posted.find((p: any) => p.type === 'fix_lanes').which).toBe('target');
    // Every tick on the page is the group's REFERENCE onset projected through
    // audio-a's grid — and that is not the reference onset itself.
    const ticks = await page.evaluate(() => {
      const lt = (window as any)._listenTest;
      return lt.fix.pageTicks.map((pt: any) => ({
        t: pt.t,
        refT: lt.session.scoreAlignment.ref_onset[pt.eventIx],
      }));
    });
    expect(ticks.length).toBeGreaterThan(3);
    let differ = 0;
    for (const tk of ticks) {
      expect(tk.t).toBeCloseTo(await projectInPage(page, tk.refT), 6);
      if (Math.abs(tk.t - tk.refT) > 0.05) differ++;
    }
    expect(differ).toBeGreaterThan(0);
    // Gaps are a reference-timeline label: the button stands down and G says so.
    await expect(page.locator('#fix-gap-btn')).toBeDisabled();
    await page.keyboard.press('g');
    expect((await fixState(page)).lastAnnounce).toMatch(/score ↔ reference/);
    expect((await fixState(page)).corrections.gaps).toEqual([]);
  });

  test('43.41 a drag in audio mode lays a (reference time ↔ recording time) anchor: the grid is refilled IN PLACE between its neighbours, the JSON alias survives, the record lands under header.corrections.audio, undo restores the grid bit-exactly and names the recording, redo re-applies', async ({
    page,
  }) => {
    // Page errors and console errors during the flow are part of the verdict.
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay'); // no auto-replay: the follower must not move the selection under the assertions
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const before = await gridSnapshot(page);
    const pre = await fixState(page);
    expect(pre.gridAnchors).toEqual([]);
    await dragSelectedTick(page, 30);
    const st = await fixState(page);
    // A rolled-back commit leaves an error chip and no lastCommit: name it.
    expect(st.chipState, st.chipText ?? '').not.toBe('error');
    expect(errors).toEqual([]);
    expect(st.lastCommit).toMatchObject({ kind: 'drag', file: TARGET_ROW, linear: 0 });
    // The worker refilled the span AHEAD; the raster behind followed locally.
    expect(st.lastCommit.realigned).toBe(1);
    expect(st.lastCommit.local).toBe(1);
    expect(st.gridAnchors).toHaveLength(1);
    const a = st.gridAnchors[0];
    expect(a.kind).toBe('drag');
    expect(a.refT).toBeCloseTo(pre.selRefT, 9);
    expect(a.i).toBe(pre.selEventIx);
    // The tick moved by the drag (no lanes in this stub, so no magnet) …
    expect(a.t - pre.selT).toBeCloseTo(30 / pre.stripPps, 1);
    // … and now shows the anchor through the grid's own interpolation. Since
    // nothing behind a fix moves, a large drag puts a KINK in the grid at the
    // anchor (the slope behind follows the drag, the one ahead the refill),
    // and a kink between two 20 ms raster samples is interpolated across:
    // off by at most |Δslope| × 5 ms — here ~1, so within one raster step.
    expect(Math.abs(st.selT - a.t)).toBeLessThan(0.02);
    expect(Math.abs((await projectInPage(page, a.refT)) - a.t)).toBeLessThan(0.02);
    // The worker refilled ONE span, starting at the anchor.
    const posted = await page.evaluate(() =>
      (window as any).__fixStub.posted.filter((p: any) => p.type === 'fix_target_realign'),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0].refA).toBeLessThan(posted[0].refB);
    expect(posted[0].tA).toBeLessThan(posted[0].tB);
    expect(posted[0].n).toBeGreaterThan(0);
    expect(posted[0].refA).toBeCloseTo(a.refT, 9);
    expect(posted[0].tA).toBeCloseTo(a.t, 9);
    // The grid changed IN PLACE: the same array, still aliased by the JSON,
    // corners frozen, values moved.
    const after = await gridSnapshot(page);
    expect(after.sameArray).toBe(true);
    expect(after.alias).toBe(true);
    expect(after.len).toBe(before.len);
    expect(after.first).toBe(before.first);
    expect(after.last).toBe(before.last);
    expect(after.checksum).not.toBe(before.checksum);
    // The durable record: audio-to-audio anchors under `audio`, per recording,
    // with the grid's provenance; the score↔ref lists untouched.
    const hdr = await page.evaluate(
      () => (window as any)._listenTest.session.loadedAlignmentJSON.header.corrections,
    );
    expect(hdr.version).toBe(1);
    expect(hdr.anchors).toEqual([]);
    expect(hdr.gaps).toEqual([]);
    expect(hdr.audio[TARGET_ROW].anchors).toHaveLength(1);
    expect(hdr.audio[TARGET_ROW].anchors[0]).toMatchObject({ refT: a.refT, t: a.t, kind: 'drag', i: a.i });
    expect(hdr.audio[TARGET_ROW].base).toMatchObject({ gridLength: before.len });
    // The right ear was re-rendered over the changed span of the RECORDING's time.
    expect(st.aud.renderWindow).not.toBeNull();
    expect(st.aud.renderWindow.t0).toBeLessThan(a.t);
    expect(st.aud.renderWindow.t1).toBeGreaterThan(a.t);
    // Undo: bit-exact restore, the record gone, the label names the recording.
    await expect(page.locator('#undo-btn')).toContainText(`alignment anchor (${TARGET_ROW})`);
    await page.click('#undo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 0);
    const undone = await gridSnapshot(page);
    expect(undone.checksum).toBe(before.checksum);
    expect(undone.sameArray).toBe(true);
    expect((await fixState(page)).corrections.headerPresent).toBe(false);
    // Redo re-applies the very values.
    await page.click('#redo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 1);
    expect((await gridSnapshot(page)).checksum).toBe(after.checksum);
    expect((await fixState(page)).corrections.headerPresent).toBe(true);
  });

  test('43.42 approve pins the current projection with zero data change; the record outlives the session and resumes on re-entry; a score↔ref session shows no target anchors on its ticks', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.keyboard.press('ArrowRight');
    const before = await gridSnapshot(page);
    const pre = await fixState(page);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 1);
    const st = await fixState(page);
    expect(st.gridAnchors[0]).toMatchObject({ kind: 'approve', i: pre.selEventIx });
    expect(st.gridAnchors[0].refT).toBeCloseTo(pre.selRefT, 9);
    expect(st.gridAnchors[0].t).toBeCloseTo(pre.selT, 9);
    expect(st.lastCommit).toMatchObject({ kind: 'approve', file: TARGET_ROW, realigned: 0 });
    expect((await gridSnapshot(page)).checksum).toBe(before.checksum);
    expect(st.corrections.headerPresent).toBe(true);
    // Exit: the record stays in the loaded alignment; the grid is still the
    // JSON's own array; the main view has nothing stale to redraw.
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    const closed = await fixState(page);
    expect(closed.corrections.audio[TARGET_ROW].anchors).toHaveLength(1);
    expect((await gridSnapshot(page)).alias).toBe(true);
    // Re-entry on the same recording resumes the anchor on its tick.
    await enterFixOn(page, TARGET_ROW);
    expect((await fixState(page)).gridAnchors).toHaveLength(1);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    // A score↔ref session: no target, no target anchors on its ticks, gaps live.
    await enterFix(page);
    const sr = await fixState(page);
    expect(sr.mode).toBe('score-ref');
    expect(sr.targetFile).toBeNull();
    expect(sr.gridAnchors).toEqual([]);
    expect(sr.corrections.audio[TARGET_ROW].anchors).toHaveLength(1);
    await expect(page.locator('#fix-gap-btn')).toBeEnabled();
  });

  test('43.43 a grid segment too short for DTW falls back to a LINEAR refill between its anchors, and the commit still lands', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { realignShort: true });
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const pre = await page.evaluate((file) => {
      const t = (window as any)._listenTest;
      return {
        grid: t.session.alignmentGrids[file].slice(),
        refPrev: t.session.scoreAlignment.ref_onset[t.fix.selEventIx - 1],
      };
    }, TARGET_ROW);
    await dragSelectedTick(page, 25);
    const st = await fixState(page);
    // The worker refused the span ahead (linear fallback); the raster behind
    // never asks it (it follows locally).
    expect(st.lastCommit).toMatchObject({ kind: 'drag', file: TARGET_ROW, realigned: 0, linear: 1, local: 1 });
    expect(st.gridAnchors).toHaveLength(1);
    const a = st.gridAnchors[0];
    // BEHIND: up to and including the first sample past the previous tick,
    // nothing moved; between that sample and the anchor, the line to the
    // anchor. AHEAD: the line from the anchor to the horizon corner (the
    // first sample 30 s on), and nothing moved from there.
    const lines = await page.evaluate(
      ({ refT, t, file, REF, before, refPrev }) => {
        const s = (window as any)._listenTest.session;
        const rg: number[] = s.alignmentGrids[REF];
        const tg: number[] = s.alignmentGrids[file];
        const n = rg.length;
        const k0 = rg.findIndex((v) => v > refPrev + 1e-6); // kept
        const kA = rg.findIndex((v) => v > refT + 1e-6); // first sample after the anchor
        let kH = before.findIndex((v: number, k: number) => k >= kA && v >= t + 30);
        if (kH === -1) kH = n - 1;
        let movedBehind = 0;
        for (let k = 0; k <= k0; k++) if (tg[k] !== before[k]) movedBehind++;
        // The two samples flanking the anchor are left out of the lines: one
        // of them carries the anchor EXACTLY (0.114.0) — the chord across the
        // lines' kink would otherwise miss it — checked below instead.
        let worstL = 0;
        for (let k = k0 + 1; k < kA - 1; k++) {
          if (rg[k] >= refT - 1e-6) continue;
          const want = before[k0] + ((rg[k] - rg[k0]) / (refT - rg[k0])) * (t - before[k0]);
          worstL = Math.max(worstL, Math.abs(tg[k] - want));
        }
        let worstR = 0;
        for (let k = kA + 1; k < kH; k++) {
          const want = t + ((rg[k] - refT) / (rg[kH] - refT)) * (before[kH] - t);
          worstR = Math.max(worstR, Math.abs(tg[k] - want));
        }
        const atAnchor =
          tg[kA - 1] + ((refT - rg[kA - 1]) / (rg[kA] - rg[kA - 1])) * (tg[kA] - tg[kA - 1]);
        const monotone = tg[kA - 2] <= tg[kA - 1] && tg[kA - 1] <= tg[kA] && tg[kA] <= tg[kA + 1];
        let movedAfter = 0;
        for (let k = kH; k < n; k++) if (tg[k] !== before[k]) movedAfter++;
        return { worstL, worstR, kA, n, movedBehind, movedAfter, k0, atAnchor, monotone };
      },
      { refT: a.refT, t: a.t, file: TARGET_ROW, REF: REF_ROW, before: pre.grid, refPrev: pre.refPrev },
    );
    expect(lines.k0).toBeGreaterThan(0);
    expect(lines.kA).toBeGreaterThan(lines.k0);
    expect(lines.kA).toBeLessThan(lines.n - 1);
    expect(lines.movedBehind).toBe(0);
    expect(lines.movedAfter).toBe(0);
    expect(lines.worstL).toBeLessThan(1e-6);
    expect(lines.worstR).toBeLessThan(1e-6);
    expect(lines.atAnchor).toBeCloseTo(a.t, 9); // the grid passes through the anchor
    expect(lines.monotone).toBe(true);
  });

  /** The whole live ref tables (the 43.35 helper reads only eight events). */
  const fullTables = (page: Page) =>
    page.evaluate(() => {
      const sc = (window as any)._listenTest.session.scoreAlignment;
      return { on: sc.ref_onset.slice() as number[], off: sc.ref_offset.slice() as number[] };
    });

  /** The first event of the onset group after event i (by onset time). */
  const nextGroupEvent = (on: number[], i: number) => {
    let e = i + 1;
    while (e < on.length && on[e] <= on[i]) e++;
    return e;
  };

  test('43.44 nothing behind a FORWARD fix moves: every earlier onset keeps its exact value, only the previous note\'s offset follows', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 6; k++) await page.click('.fix-onset-next');
    const i = (await fixState(page)).selEventIx;
    const t0 = await fullTables(page);
    await dragSelectedTick(page, 30);
    const st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    const a = st.corrections.anchors[0];
    expect(a.i).toBe(i);
    expect(a.t).toBeGreaterThan(t0.on[i]);
    const t1 = await fullTables(page);
    for (let e = 0; e < i; e++) expect(t1.on[e], `onset ${e}`).toBe(t0.on[e]);
    for (let e = 0; e < i - 1; e++) expect(t1.off[e], `offset ${e}`).toBe(t0.off[e]);
    expect(t1.off[i - 1]).toBeGreaterThan(t1.on[i - 1]);
    // Nothing behind the fix went to the worker.
    const posted = await realignsPosted(page);
    expect(posted).toHaveLength(1);
    expect(posted[0].iA).toBe(i);
  });

  /** The strip times of the ticks on the page, by group index. */
  const tickTimes = async (page: Page) =>
    new Map<number, number>((await fixState(page)).pageTicks.map((p: any) => [p.ix, p.t]));

  /** The push rule (_pushPlan) on old tick times: a backward drag of group
   *  gix to t pushes each tick behind only once its buffer (30 ms, or the
   *  original gap if smaller) to the next is breached. */
  const expectedPush = (old: Map<number, number>, gix: number, t: number) => {
    const moves = new Map<number, number>();
    let next = t;
    let nextOld = old.get(gix)!;
    for (let j = gix - 1; old.has(j); j--) {
      const o = old.get(j)!;
      const limit = next - Math.min(0.03, Math.max(0, nextOld - o));
      if (o <= limit) break;
      moves.set(j, limit);
      next = limit;
      nextOld = o;
    }
    return moves;
  };

  /** Press the selected tick and hold it (Alt: free placement, no snap). */
  const pressSelectedTick = async (page: Page) => {
    const st = await fixState(page);
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const x0 = box.x + st.selTickX;
    const y = box.y + box.height / 2;
    await page.mouse.move(x0, y);
    await page.mouse.down();
    await page.keyboard.down('Alt');
    return { st, y, xAt: (t: number) => x0 + (t - st.selT) * st.stripPps };
  };

  const releaseTick = async (page: Page) => {
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return !f.realignBusy && f.chipState !== 'realign';
    });
  };

  test('43.49 with Bend off, a BACKWARD drag pushes the tick behind along only once it comes within 30 ms of it, each tick behind in turn, previewed live; the events between follow, nothing behind goes to the worker, and undo restores every onset', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.selectOption('#fix-bend', '0'); // the pure push
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 12; k++) await page.click('.fix-onset-next');
    const i = (await fixState(page)).selEventIx;
    const t0 = await fullTables(page);
    const old = await tickTimes(page);
    const h = await pressSelectedTick(page);
    const gix = h.st.selGroup;
    const prevT = old.get(gix - 1)!;
    const slack = 3 / h.st.stripPps; // a few pixels, in seconds
    // Short of the buffer, nothing behind moves.
    if (h.st.selT - prevT > 0.03 + 2 * slack) {
      await page.mouse.move(h.xAt(prevT + 0.03 + slack), h.y, { steps: 3 });
      await page.waitForFunction(() => Array.isArray((window as any)._listenTest.fix.dragPushed));
      expect((await fixState(page)).dragPushed).toEqual([]);
    }
    // Past the tick behind, it is pushed — already in the preview.
    await page.mouse.move(h.xAt(prevT - slack), h.y, { steps: 3 });
    await page.waitForFunction(
      () => ((window as any)._listenTest.fix.dragPushed || []).length > 0,
    );
    await releaseTick(page);

    const st = await fixState(page);
    expect(st.dragPushed).toBeNull();
    expect(st.corrections.anchors).toHaveLength(1);
    const a = st.corrections.anchors[0];
    expect(a.i).toBe(i);
    expect(a.t).toBeLessThan(prevT); // it passed the tick behind
    const want = expectedPush(old, gix, a.t);
    expect(want.size).toBeGreaterThan(0);
    const now = await tickTimes(page);
    for (const [j, o] of old) {
      if (j >= gix) continue;
      expect(now.get(j), `tick ${j}`).toBeCloseTo(want.get(j) ?? o, 9);
    }
    const t1 = await fullTables(page);
    for (let e = 1; e < t1.on.length; e++) {
      expect(t1.on[e], `order at ${e}`).toBeGreaterThanOrEqual(t1.on[e - 1]);
    }
    // Only the span AHEAD went to the worker.
    const posted = await realignsPosted(page);
    expect(posted).toHaveLength(1);
    expect(posted[0].iA).toBe(i);

    await page.click('#undo-btn');
    const t2 = await fullTables(page);
    expect(t2.on).toEqual(t0.on);
    expect(t2.off).toEqual(t0.off);
  });

  test('43.51 with Bend off, an anchored tick is never pushed: a backward drag stops short of it by the buffers of the free ticks between (none against the anchor itself), and the anchor keeps its time', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.selectOption('#fix-bend', '0'); // the pure push
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 9; k++) await page.click('.fix-onset-next');
    await page.keyboard.press('Enter'); // approve: an anchor at its own time
    for (let k = 0; k < 3; k++) await page.click('.fix-onset-next');
    const old = await tickTimes(page);
    const anchorIx = (await fixState(page)).selGroup - 3;
    const anchorT = old.get(anchorIx)!;
    const h = await pressSelectedTick(page);
    const gix = h.st.selGroup;
    // The floor: the anchor plus one buffer per gap between the free ticks and
    // the fix — none between the anchor and the first of them (0.127.0: it is
    // never pushed, so ANCHOR_EPS alone keeps the order).
    let floor = anchorT;
    for (let j = anchorIx + 1; j < gix; j++) {
      floor += Math.min(0.03, old.get(j + 1)! - old.get(j)!);
    }
    await page.mouse.move(h.xAt(anchorT - 1), h.y, { steps: 5 });
    await releaseTick(page);
    const st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(2);
    const anchored = st.corrections.anchors.find((a: any) => a.kind === 'approve');
    expect(anchored.t).toBe(anchorT);
    const dragged = st.corrections.anchors.find((a: any) => a.kind === 'drag');
    expect(dragged.t).toBeCloseTo(floor + 0.01, 6); // ANCHOR_EPS above the floor
    const now = await tickTimes(page);
    expect(now.get(anchorIx)).toBe(anchorT);
    for (let j = anchorIx + 1; j < gix; j++) {
      expect(now.get(j)! - now.get(j - 1)!, `gap ${j}`).toBeGreaterThan(0);
    }
  });

  test('43.74 audio mode: a tick dragged back onto the anchored tick behind stops ANCHOR_EPS past it (or 1 ms past the raster sample the anchor holds) with no push buffer, and is drawn where it was dropped while the realign runs', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page, { targetRealignDelayMs: 400 });
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.selectOption('#fix-bend', '0');
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 12; k++) await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.keyboard.press('Enter'); // approve: an anchor at its own time
    const a = await fixState(page);
    const anchorIx = a.selGroup;
    const anchorT = a.selT;
    await page.keyboard.press('ArrowRight');
    const h = await pressSelectedTick(page);
    const gix = h.st.selGroup;
    expect(gix).toBe(anchorIx + 1);
    const kept = await page.evaluate(
      ({ T, refA, refB }) => {
        const lt = (window as any)._listenTest;
        const rg = lt.session.alignmentGrids[lt.fix.refFile];
        const tg = lt.session.alignmentGrids[T];
        const k0 = rg.findIndex((r: number) => r > refA + 1e-6);
        return k0 >= 0 && rg[k0] < refB - 1e-6 ? tg[k0] : null;
      },
      { T: TARGET_ROW, refA: a.selRefT, refB: h.st.selRefT },
    );
    const floor = Math.max(anchorT + 0.01, kept === null ? -Infinity : kept + 0.001);
    await page.mouse.move(h.xAt(anchorT - 1), h.y, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
    // In flight: held at the drop, not drawn at its old time (the flash back).
    const mid = await fixState(page);
    expect(mid.realignBusy).toBe(true);
    expect(mid.landing).toEqual({ ix: gix, t: expect.any(Number) });
    expect(mid.landing.t).toBeCloseTo(floor, 9);
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return !f.realignBusy && f.chipState !== 'realign';
    });
    const st = await fixState(page);
    expect(st.landing).toBeNull();
    expect(st.lastAnnounce ?? '').not.toMatch(/Cannot anchor/);
    const now = await tickTimes(page);
    expect(now.get(anchorIx)).toBeCloseTo(anchorT, 9);
    expect(now.get(gix)).toBeCloseTo(floor, 6);
  });

  test('43.75 audio mode: a backward drop before the first raster sample past a FREE tick behind is accepted — the span refills from that tick — instead of refused as "not before the previous onset"', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.selectOption('#fix-bend', '0');
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 12; k++) await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // The state an earlier edit can leave (Werner, m. 79): the raster samples
    // between the tick behind and the selected one raised to just short of
    // the selected one, so the first of them sits well past the tick behind.
    const set = await page.evaluate((T) => {
      const lt = (window as any)._listenTest;
      const f = lt.fix;
      const ticks = new Map(f.pageTicks.map((p: any) => [p.ix, p]));
      const g: any = ticks.get(f.selGroup);
      const p: any = ticks.get(f.selGroup - 1);
      const rg = lt.session.alignmentGrids[f.refFile];
      const tg = lt.session.alignmentGrids[T];
      const k0 = rg.findIndex((r: number) => r > p.refT + 1e-6);
      const kHi = rg.findIndex((r: number) => r >= g.refT - 1e-6) - 1;
      const v = g.t - 0.005;
      for (let k = k0; k <= kHi; k++) tg[k] = Math.max(tg[k], v);
      lt.fixCtl.reproject();
      return { k0, kHi, v };
    }, TARGET_ROW);
    expect(set.k0).toBeLessThanOrEqual(set.kHi);
    const old = await tickTimes(page);
    const h = await pressSelectedTick(page);
    const gix = h.st.selGroup;
    const prevT = old.get(gix - 1)!;
    expect(set.v - prevT).toBeGreaterThan(0.05); // room past the push buffer
    const drop = prevT + 0.03 + (set.v - prevT - 0.03) / 2; // no push, before the kept sample
    // Out past the drag threshold first: the drop itself is only a few px away.
    await page.mouse.move(h.xAt(h.st.selT) + 20, h.y, { steps: 3 });
    await page.mouse.move(h.xAt(drop), h.y, { steps: 5 });
    await releaseTick(page);
    const st = await fixState(page);
    expect(st.lastAnnounce ?? '').not.toMatch(/Cannot anchor/);
    // Where the pointer let go (pixel-quantised), unclamped, inside the window
    // the old floor refused: past the push buffer, before the raised sample.
    expect(st.lastDrag.t).toBe(st.lastDrag.rawT);
    expect(st.lastDrag.t).toBeGreaterThan(prevT + 0.03);
    expect(st.lastDrag.t).toBeLessThan(set.v);
    const now = await tickTimes(page);
    expect(now.get(gix)).toBeCloseTo(st.lastDrag.t, 6);
    expect(st.gridAnchors.some((x: any) => Math.abs(x.t - st.lastDrag.t) < 1e-9)).toBe(true);
    // The free tick behind shifts a little with its sample, and stays behind.
    expect(now.get(gix - 1)!).toBeLessThan(now.get(gix)!);
    expect(Math.abs(now.get(gix - 1)! - prevT)).toBeLessThan(set.v - prevT);
  });

  test('43.76 Enter on a multi-selection anchors every free tick where it stands; with all anchored it unanchors them all; each is ONE undo step and no time moves', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    let st = await fixState(page);
    const sel = st.selGroup;
    const sum0 = await refChecksum(page);
    const timeOf = (s: any, ix: number) => s.pageTicks.find((t: any) => t.ix === ix)!.t;
    const t1 = timeOf(st, sel + 1);
    // One tick of the three is anchored already.
    await page.click('.fix-onset-next');
    await page.keyboard.press('Enter');
    expect((await fixState(page)).corrections.anchors).toHaveLength(1);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: alignment anchor');

    // Any free tick in the selection: Enter anchors the free ones, in place.
    await marqueeSelect(page, sel, sel + 2);
    expect((await fixState(page)).multiSel).toEqual([sel, sel + 1, sel + 2]);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastEnterBatch);
    st = await fixState(page);
    expect(st.lastEnterBatch).toEqual({ op: 'approve', requested: 3, done: 2 });
    expect(st.corrections.anchors).toHaveLength(3);
    for (const ix of [sel, sel + 1, sel + 2]) {
      const t = timeOf(st, ix);
      expect(st.corrections.anchors.some((a: any) => Math.abs(a.t - t) < 1e-9)).toBe(true);
    }
    expect(timeOf(st, sel + 1)).toBeCloseTo(t1, 9);
    expect(await refChecksum(page)).toEqual(sum0);
    expect(st.multiSel).toEqual([sel, sel + 1, sel + 2]); // the selection stays for a second Enter
    await expect(page.locator('#undo-btn')).toHaveText('Undo: alignment anchors (2)');
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 1,
    );
    await page.click('#redo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 3,
    );

    // All anchored: Enter unanchors them all, as one step; the times stay.
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.lastEnterBatch?.op === 'unanchor',
    );
    st = await fixState(page);
    expect(st.lastEnterBatch).toEqual({ op: 'unanchor', requested: 3, done: 3 });
    expect(st.corrections.anchors).toHaveLength(0);
    expect(await refChecksum(page)).toEqual(sum0);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: remove alignment anchors (3)');
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 3,
    );
    await page.click('#redo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );
    expect(await refChecksum(page)).toEqual(sum0);
  });

  test('43.77 audio mode: Enter on a multi-selection anchors the free ticks on the target grid in place and unanchors them all again, each as one undo step', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 6; k++) await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const sel = (await fixState(page)).selGroup;
    const times0 = await tickTimes(page);
    await marqueeSelect(page, sel, sel + 2);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any)._listenTest.fix.lastEnterBatch);
    let st = await fixState(page);
    expect(st.lastEnterBatch).toEqual({ op: 'approve', requested: 3, done: 3 });
    expect(st.gridAnchors).toHaveLength(3);
    expect(await tickTimes(page)).toEqual(times0);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: alignment anchors (3)');
    await page.click('#undo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 0);
    await page.click('#redo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 3);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.lastEnterBatch?.op === 'unanchor',
    );
    st = await fixState(page);
    expect(st.gridAnchors).toHaveLength(0);
    expect(await tickTimes(page)).toEqual(times0);
    await page.click('#undo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 3);
  });

  test('43.50 audio mode with Bend off: a BACKWARD drag pushes the projected ticks behind it by the same rule, the grid behind the first tick left in place is untouched, only the span ahead goes to the worker, and undo restores the grid bit-exactly', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.selectOption('#fix-bend', '0'); // the pure push
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 12; k++) await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const before = await gridSnapshot(page);
    const tg0: number[] = await page.evaluate(
      (T) => (window as any)._listenTest.session.alignmentGrids[T].slice(),
      TARGET_ROW,
    );
    const old = await tickTimes(page);
    const h = await pressSelectedTick(page);
    const gix = h.st.selGroup;
    const prevT = old.get(gix - 1)!;
    await page.mouse.move(h.xAt(prevT - 3 / h.st.stripPps), h.y, { steps: 5 });
    await page.waitForFunction(
      () => ((window as any)._listenTest.fix.dragPushed || []).length > 0,
    );
    await releaseTick(page);

    const st = await fixState(page);
    expect(st.chipState, st.chipText ?? '').not.toBe('error');
    expect(st.gridAnchors).toHaveLength(1);
    const a = st.gridAnchors[0];
    expect(a.t).toBeLessThan(prevT);
    const want = expectedPush(old, gix, a.t);
    expect(want.size).toBeGreaterThan(0);
    // Pushed ticks land on their targets through the grid's interpolation
    // (within a raster step); ticks left in place keep their projection.
    const now = await tickTimes(page);
    for (const [j, o] of old) {
      if (j >= gix) continue;
      if (want.has(j)) expect(Math.abs(now.get(j)! - want.get(j)!), `tick ${j}`).toBeLessThan(0.02);
      else expect(now.get(j), `tick ${j}`).toBeCloseTo(o, 9);
    }
    const tg1: number[] = await page.evaluate(
      (T) => (window as any)._listenTest.session.alignmentGrids[T].slice(),
      TARGET_ROW,
    );
    const stopT = Math.max(...[...old].filter(([j]) => j < gix && !want.has(j)).map(([, t]) => t));
    for (let k = 0; k < tg1.length && tg0[k] <= stopT; k++) expect(tg1[k], `sample ${k}`).toBe(tg0[k]);
    for (let k = 1; k < tg1.length; k++) expect(tg1[k], `order at ${k}`).toBeGreaterThanOrEqual(tg1[k - 1]);
    const posted = await page.evaluate(() =>
      (window as any).__fixStub.posted.filter((p: any) => p.type === 'fix_target_realign'),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0].refA).toBeCloseTo(a.refT, 9);

    await page.click('#undo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 0);
    expect((await gridSnapshot(page)).checksum).toBe(before.checksum);
  });

  /** The Bend (_bendTargets + _pushPlan) on old tick times: a backward drag
   *  of group gix to t bends the unanchored ticks behind by a one-sided
   *  Gaussian of width sigma, zero at the floor (the previous anchor, 4σ back,
   *  or the start), clamps them from the floor forward, then pushes from the
   *  drag back, each keeping 30 ms (or its original gap if smaller). */
  const expectedBend = (
    old: Map<number, number>,
    gix: number,
    t: number,
    sigma: number,
    anchored = new Set<number>(),
    start = 0,
  ) => {
    const B = 0.03;
    const t0 = old.get(gix)!;
    let floor = Math.max(t0 - 4 * sigma, start);
    let k = gix - 1;
    for (; old.has(k); k--) {
      const o = old.get(k)!;
      if (!(o > floor)) break;
      if (anchored.has(k)) {
        floor = o;
        break;
      }
    }
    const g = (d: number) => Math.exp(-(d * d) / (2 * sigma * sigma));
    const gF = g(t0 - floor);
    const bent = new Map<number, number>();
    const tk = old.has(k) ? old.get(k)! : -Infinity;
    let prev = Math.max(tk, start);
    let prevOld = prev;
    let prevGap = prev === tk;
    for (let j = k + 1; j < gix; j++) {
      const o = old.get(j)!;
      const w = Math.max(0, (g(t0 - o) - gF) / (1 - gF));
      const lo = prev + (prevGap ? Math.min(B, Math.max(0, o - prevOld)) : 0);
      const to = Math.min(o, Math.max(o + (t - t0) * w, lo));
      bent.set(j, to);
      prev = to;
      prevOld = o;
      prevGap = true;
    }
    const moves = new Map<number, number>();
    let next = t;
    let nextOld = t0;
    for (let j = gix - 1; old.has(j); j--) {
      const o = old.get(j)!;
      const limit = next - Math.min(B, Math.max(0, nextOld - o));
      if ((!bent.has(j) && o <= limit) || anchored.has(j)) break;
      const to = Math.min(bent.has(j) ? bent.get(j)! : o, limit);
      moves.set(j, to);
      next = to;
      nextOld = o;
    }
    return { moves, floor, kernel: (o: number) => Math.max(0, (g(t0 - o) - gF) / (1 - gF)) };
  };

  /** Neighbouring ticks keep their order and at least min(30 ms, their
   *  original gap) between them. */
  const expectBuffered = (old: Map<number, number>, now: Map<number, number>) => {
    const ixs = [...now.keys()].sort((a, b) => a - b);
    for (let n = 1; n < ixs.length; n++) {
      const [a, b] = [ixs[n - 1], ixs[n]];
      if (b !== a + 1) continue;
      const want = Math.min(0.03, old.get(b)! - old.get(a)!);
      expect(now.get(b)! - now.get(a)!, `gap ${a}→${b}`).toBeGreaterThanOrEqual(want - 1e-9);
    }
  };

  test('43.52 Bend (0.6 s by default): a short BACKWARD drag bends the ticks behind by a one-sided Gaussian that reaches zero 4σ back, previewed live, nothing further back moves, only the span ahead goes to the worker, and undo restores every onset', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    expect(await page.inputValue('#fix-bend')).toBe('0.6');
    expect((await fixState(page)).bendSec).toBe(0.6);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 12; k++) await page.click('.fix-onset-next');
    const i = (await fixState(page)).selEventIx;
    const t0 = await fullTables(page);
    const old = await tickTimes(page);
    const h = await pressSelectedTick(page);
    const gix = h.st.selGroup;
    const tSel = old.get(gix)!;
    // Short of the tick behind and well under 1.65σ: no clamp is needed.
    const back = Math.min(0.15, 0.5 * (tSel - old.get(gix - 1)!));
    await page.mouse.move(h.xAt(tSel - back), h.y, { steps: 3 });
    await page.waitForFunction(
      () => ((window as any)._listenTest.fix.dragPushed || []).length > 0,
    );
    const preview = [...(await fixState(page)).dragPushed].sort((a: number, b: number) => a - b);
    await releaseTick(page);

    const st = await fixState(page);
    expect(st.dragPushed).toBeNull();
    expect(st.corrections.anchors).toHaveLength(1);
    const a = st.corrections.anchors[0];
    expect(a.i).toBe(i);
    expect(a.t).toBeLessThan(tSel);
    const { moves, floor, kernel } = expectedBend(old, gix, a.t, 0.6);
    expect(moves.size).toBeGreaterThan(1);
    expect(Math.min(...old.values()), 'the page reaches past the bend').toBeLessThan(floor);
    const now = await tickTimes(page);
    let lastShift = 0;
    for (const j of [...old.keys()].filter((j) => j < gix).sort((x, y) => x - y)) {
      const o = old.get(j)!;
      if (o <= floor) {
        expect(now.get(j), `tick ${j} beyond the bend`).toBe(o);
        continue;
      }
      expect(now.get(j), `tick ${j}`).toBeCloseTo(moves.get(j)!, 9);
      // No clamp bit: the closed form, and the shift grows toward the drag.
      expect(now.get(j)! - o, `tick ${j} closed form`).toBeCloseTo((a.t - tSel) * kernel(o), 9);
      const shift = o - now.get(j)!;
      expect(shift).toBeGreaterThanOrEqual(lastShift);
      lastShift = shift;
    }
    // The preview showed exactly where the release put them.
    const landed = [...moves.keys()].map((j) => now.get(j)!).sort((x, y) => x - y);
    expect(preview).toHaveLength(landed.length);
    preview.forEach((p: number, n: number) => expect(p).toBeCloseTo(landed[n], 2));
    const t1 = await fullTables(page);
    for (let e = 1; e < t1.on.length; e++) {
      expect(t1.on[e], `order at ${e}`).toBeGreaterThanOrEqual(t1.on[e - 1]);
    }
    const posted = await realignsPosted(page);
    expect(posted).toHaveLength(1);
    expect(posted[0].iA).toBe(i);

    await page.click('#undo-btn');
    const t2 = await fullTables(page);
    expect(t2.on).toEqual(t0.on);
    expect(t2.off).toEqual(t0.off);
  });

  test('43.53 a LONG backward drag never flips a tick: past ~1.65σ the bend alone would reverse neighbours, and the clamps keep every tick in order at its buffer', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.selectOption('#fix-bend', '0.2');
    await page.click('#fix-auto-replay');
    // Onset 23: two ticks 38 ms apart sit 0.29 and 0.33 s behind it, inside 4σ.
    for (let k = 0; k < 23; k++) await page.click('.fix-onset-next');
    const t0 = await fullTables(page);
    const old = await tickTimes(page);
    const h = await pressSelectedTick(page);
    const gix = h.st.selGroup;
    const tSel = old.get(gix)!;
    const back = 1.0; // 5σ
    expect(tSel - back, 'room on the page').toBeGreaterThan(Math.min(...old.values()) + 0.3);
    // The premise: the raw bend would reverse at least one pair.
    const sigma = 0.2;
    const { kernel } = expectedBend(old, gix, tSel - back, sigma);
    const raw = [...old.keys()].filter((j) => j < gix).sort((x, y) => x - y);
    const flips = raw.slice(1).filter((j) => {
      const at = (x: number) => old.get(x)! - back * kernel(old.get(x)!);
      return at(j) < at(j - 1);
    });
    expect(flips.length, 'the raw bend flips a pair').toBeGreaterThan(0);

    await page.mouse.move(h.xAt(tSel - back), h.y, { steps: 6 });
    await releaseTick(page);
    const st = await fixState(page);
    const a = st.corrections.anchors[0];
    const want = expectedBend(old, gix, a.t, sigma).moves;
    expect(want.size).toBeGreaterThan(1);
    const now = await tickTimes(page);
    for (const [j, o] of old) {
      if (j >= gix) continue;
      expect(now.get(j), `tick ${j}`).toBeCloseTo(want.get(j) ?? o, 9);
    }
    expectBuffered(old, now);
    const t1 = await fullTables(page);
    for (let e = 1; e < t1.on.length; e++) {
      expect(t1.on[e], `order at ${e}`).toBeGreaterThanOrEqual(t1.on[e - 1]);
    }
    await page.click('#undo-btn');
    expect((await fullTables(page)).on).toEqual(t0.on);
  });

  test('43.54 the bend reaches exactly zero at an anchor behind: the anchor and every tick before it keep their times, the ticks between bend less the nearer they are to it; Bend is sticky across exit and re-entry', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.selectOption('#fix-bend', '1.8');
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 6; k++) await page.click('.fix-onset-next');
    await page.keyboard.press('Enter'); // approve: an anchor at its own time
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    const old = await tickTimes(page);
    const gix = (await fixState(page)).selGroup;
    const anchorIx = gix - 4;
    const anchorT = old.get(anchorIx)!;
    expect(old.get(gix)! - anchorT, 'the anchor sits inside 4σ').toBeLessThan(4 * 1.8);
    const h = await pressSelectedTick(page);
    const back = 0.3; // past the tick behind (94 ms here): bent and pushed
    await page.mouse.move(h.xAt(old.get(gix)! - back), h.y, { steps: 3 });
    await releaseTick(page);
    const st = await fixState(page);
    const dragged = st.corrections.anchors.find((a: any) => a.kind === 'drag');
    const { moves, floor } = expectedBend(old, gix, dragged.t, 1.8, new Set([anchorIx]));
    expect(floor).toBe(anchorT);
    const now = await tickTimes(page);
    for (const [j, o] of old) {
      if (j > anchorIx) continue;
      expect(now.get(j), `tick ${j} at or before the anchor`).toBe(o);
    }
    let lastShift = 0;
    for (let j = anchorIx + 1; j < gix; j++) {
      expect(now.get(j), `tick ${j}`).toBeCloseTo(moves.get(j)!, 9);
      const shift = old.get(j)! - now.get(j)!;
      expect(shift, `tick ${j} moved`).toBeGreaterThan(0);
      expect(shift).toBeGreaterThan(lastShift);
      lastShift = shift;
    }
    expectBuffered(old, now);

    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page);
    await waitLoopReady(page);
    expect(await page.inputValue('#fix-bend')).toBe('1.8');
  });

  test('43.55 audio mode: Bend bends the projected ticks behind a backward drag the same way, the grid before the bend is untouched, only the span ahead goes to the worker, and undo restores the grid bit-exactly', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 12; k++) await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const before = await gridSnapshot(page);
    const tg0: number[] = await page.evaluate(
      (T) => (window as any)._listenTest.session.alignmentGrids[T].slice(),
      TARGET_ROW,
    );
    const old = await tickTimes(page);
    const h = await pressSelectedTick(page);
    const gix = h.st.selGroup;
    const tSel = old.get(gix)!;
    const back = Math.min(0.15, 0.5 * (tSel - old.get(gix - 1)!));
    await page.mouse.move(h.xAt(tSel - back), h.y, { steps: 3 });
    await page.waitForFunction(
      () => ((window as any)._listenTest.fix.dragPushed || []).length > 0,
    );
    await releaseTick(page);

    const st = await fixState(page);
    expect(st.chipState, st.chipText ?? '').not.toBe('error');
    expect(st.gridAnchors).toHaveLength(1);
    const a = st.gridAnchors[0];
    const { moves } = expectedBend(old, gix, a.t, 0.6, new Set(), tg0[0]);
    expect(moves.size).toBeGreaterThan(1);
    // Bent ticks land on their targets through the grid's interpolation
    // (within a raster step); ticks before the bend keep their projection.
    const now = await tickTimes(page);
    for (const [j, o] of old) {
      if (j >= gix) continue;
      if (moves.has(j)) expect(Math.abs(now.get(j)! - moves.get(j)!), `tick ${j}`).toBeLessThan(0.02);
      else expect(now.get(j), `tick ${j}`).toBeCloseTo(o, 9);
    }
    const tg1: number[] = await page.evaluate(
      (T) => (window as any)._listenTest.session.alignmentGrids[T].slice(),
      TARGET_ROW,
    );
    // The grid follows the push map from the first tick left in place.
    const stopT = Math.max(...[...old].filter(([j]) => j < gix && !moves.has(j)).map(([, t]) => t));
    for (let k = 0; k < tg1.length && tg0[k] <= stopT; k++) expect(tg1[k], `sample ${k}`).toBe(tg0[k]);
    for (let k = 1; k < tg1.length; k++) expect(tg1[k], `order at ${k}`).toBeGreaterThanOrEqual(tg1[k - 1]);
    const posted = await page.evaluate(() =>
      (window as any).__fixStub.posted.filter((p: any) => p.type === 'fix_target_realign'),
    );
    expect(posted).toHaveLength(1);
    expect(posted[0].refA).toBeCloseTo(a.refT, 9);

    await page.click('#undo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 0);
    expect((await gridSnapshot(page)).checksum).toBe(before.checksum);
  });

  /** The RGBA the tick canvas holds at the selected tick, mid-height. */
  // The selected tick's pixel on its line (`at: 'line'`, a third of the way
  // down) or at the centre of its base square (`at: 'glyph'`, where an anchor
  // shows): the line wears the selection orange whatever the anchor state, so
  // the anchor is read from the square.
  const selTickPixel = async (page: Page, at: 'line' | 'glyph' = 'glyph') =>
    page.evaluate(async (where) => {
      // The ticks repaint on the next frame after a selection or an anchor.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const f = (window as any)._listenTest.fix;
      const c = document.querySelector('.fix-ticks') as HTMLCanvasElement;
      const x = Math.round(f.selTickX);
      const ctx = c.getContext('2d')!;
      if (where === 'glyph') {
        // The square's left edge, 4–5 px left of the line: an approve anchor's
        // square is open, so its centre shows the line, and the casing (2.5 px
        // out from a fractional x) never reaches pixel x − 4. Nothing else is
        // drawn there.
        const d = ctx.getImageData(x - 5, Math.round(f.lanesBottomY - 5.5), 2, 1).data;
        const best = d[7] > d[3] ? 1 : 0;
        return [d[best * 4], d[best * 4 + 1], d[best * 4 + 2], d[best * 4 + 3]];
      }
      // The line's core is 2.5 px inside a dark casing at a fractional x: the
      // reddest pixel within ±2 px is the core's.
      const d = ctx.getImageData(x - 2, Math.round(c.height / 3), 5, 1).data;
      let best = 0;
      for (let k = 1; k < 5; k++) if (d[k * 4] > d[best * 4]) best = k;
      return [d[best * 4], d[best * 4 + 1], d[best * 4 + 2], d[best * 4 + 3]];
    }, at);

  test('43.56 Enter anchors the selected tick and Enter again unanchors it; Backspace and Delete unanchor too; the times stay, each is one undo step, and a gap endpoint is left to G', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 3; k++) await page.click('.fix-onset-next');
    const sum0 = await refChecksum(page);
    const line = await selTickPixel(page, 'line');
    expect(line[0], 'the selected tick wears the selection orange').toBeGreaterThan(200);
    expect(line[1]).toBeGreaterThan(120);
    expect(line[2]).toBeLessThan(80);
    const bare = await selTickPixel(page);
    expect(bare[3], 'an unanchored tick has no square').toBeLessThan(40);

    await page.keyboard.press('Enter');
    let st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    const violet = await selTickPixel(page);
    expect(violet[2], "an anchored tick's square is violet").toBeGreaterThan(violet[0]);

    await page.keyboard.press('Enter');
    st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(0);
    expect(st.corrections.headerPresent).toBe(false);
    expect(st.lastCommit).toMatchObject({ kind: 'unanchor' });
    expect(await refChecksum(page)).toEqual(sum0);
    await expect(page.locator('#undo-btn')).toHaveText('Undo: remove alignment anchor');
    await page.click('#undo-btn');
    expect((await fixState(page)).corrections.anchors).toHaveLength(1);
    await page.click('#redo-btn');
    expect((await fixState(page)).corrections.anchors).toHaveLength(0);

    // A drag anchors; Backspace takes the anchor and keeps the dragged times.
    await dragSelectedTick(page, 12);
    const sumDragged = await refChecksum(page);
    expect(sumDragged).not.toEqual(sum0);
    expect((await fixState(page)).corrections.anchors).toHaveLength(1);
    await page.keyboard.press('Backspace');
    expect((await fixState(page)).corrections.anchors).toHaveLength(0);
    expect(await refChecksum(page)).toEqual(sumDragged);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Delete');
    expect((await fixState(page)).corrections.anchors).toHaveLength(0);
    expect(await refChecksum(page)).toEqual(sumDragged);

    // A gap's endpoints belong to the gap.
    await page.click('.fix-onset-next');
    await page.keyboard.press('g');
    st = await fixState(page);
    expect(st.corrections.gapCount).toBe(1);
    const gapAnchors = st.corrections.anchors.length;
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    st = await fixState(page);
    expect(st.corrections.gapCount).toBe(1);
    expect(st.corrections.anchors).toHaveLength(gapAnchors);
  });

  test('43.57 a click on an anchored tick\'s base square unanchors it and keeps its time; a click higher up the line only selects, and a drag from the square still moves it', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    await dragSelectedTick(page, 12);
    const sumDragged = await refChecksum(page);
    const st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    const ticks = (await page.locator('.fix-ticks').boundingBox())!;
    const lanes = (await page.locator('.fix-lanes').boundingBox())!;
    const x = ticks.x + st.selTickX;
    const ySquare = lanes.y + lanes.height - 5.5; // the square's centre, at the lanes' foot

    await page.mouse.click(x, ticks.y + 20);
    expect((await fixState(page)).corrections.anchors, 'a click on the line').toHaveLength(1);

    await page.mouse.click(x, ySquare);
    const after = await fixState(page);
    expect(after.corrections.anchors).toHaveLength(0);
    expect(after.lastCommit).toMatchObject({ kind: 'unanchor' });
    expect(await refChecksum(page)).toEqual(sumDragged);

    await page.keyboard.press('Enter');
    await page.mouse.move(x, ySquare);
    await page.mouse.down();
    await page.mouse.move(x + 14, ySquare, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return !f.realignBusy && f.chipState !== 'realign';
    });
    const moved = await fixState(page);
    expect(moved.corrections.anchors).toHaveLength(1);
    expect(moved.corrections.anchors[0].kind).toBe('drag');
    expect(await refChecksum(page)).not.toEqual(sumDragged);
  });

  test('43.58 with Auto-anchor off a drag moves its tick and re-aligns ahead but lays no anchor, so a later backward drag bends it; an anchored tick keeps its anchor when moved; undo and redo are exact; the switch is sticky', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.uncheck('#fix-auto-anchor');
    expect((await fixState(page)).autoAnchor).toBe(false);
    for (let k = 0; k < 6; k++) await page.click('.fix-onset-next');
    const sum0 = await refChecksum(page);
    const gix = (await fixState(page)).selGroup;
    await dragSelectedTick(page, 10);
    let st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(0);
    expect(st.corrections.headerPresent).toBe(false);
    expect(st.lastCommit).toMatchObject({ kind: 'drag' });
    expect(await realignsPosted(page), 'the span ahead still re-aligns').toHaveLength(1);
    const sumFree = await refChecksum(page);
    expect(sumFree).not.toEqual(sum0);
    await page.click('#undo-btn');
    expect(await refChecksum(page)).toEqual(sum0);
    await page.click('#redo-btn');
    expect(await refChecksum(page)).toEqual(sumFree);
    expect((await fixState(page)).corrections.anchors, 'redo lays no anchor').toHaveLength(0);

    // The freed tick is fair game for the next fix's bend.
    const freed = (await tickTimes(page)).get(gix)!;
    await page.click('.fix-onset-next');
    const h = await pressSelectedTick(page);
    await page.mouse.move(h.xAt(h.st.selT - 0.3), h.y, { steps: 3 });
    await releaseTick(page);
    expect((await tickTimes(page)).get(gix)!, 'the freed tick moved').toBeLessThan(freed);

    // An anchored tick moved with Auto-anchor off stays anchored.
    await page.keyboard.press('Enter');
    st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    await dragSelectedTick(page, 10);
    st = await fixState(page);
    expect(st.corrections.anchors).toHaveLength(1);
    expect(st.corrections.anchors[0].kind).toBe('drag');

    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFix(page);
    await waitLoopReady(page);
    expect(await page.isChecked('#fix-auto-anchor')).toBe(false);
  });

  test('43.59 neighbouring pages\' windows overlap: each reaches past the previous page\'s last tick and the next page\'s first; only the earlier pages\' ticks show, as ghosts that a click does not grab', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    const n = Math.min((await fixState(page)).pageCount, 3);
    expect(n, 'the fixture has several pages').toBeGreaterThan(1);
    const pages: { win: { t0: number; t1: number }; times: number[]; ghosts: number; ixs: number[] }[] = [];
    for (let p = 1; p <= n; p++) {
      const st = await fixState(page);
      expect(st.page).toBe(p);
      const finite = st.pageTicks.filter((q: any) => Number.isFinite(q.t));
      pages.push({
        win: st.stripWindow,
        times: finite.map((q: any) => q.t),
        ghosts: st.ghostTicksDrawn,
        ixs: finite.map((q: any) => q.ix),
      });
      if (p < n) {
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction((pp) => (window as any)._listenTest.fix.page === pp, p + 1);
        // The page number changes at once; the ghosts are drawn on the next
        // frame. Read them after it (a flake: 1 in 4 runs read zero ghosts).
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
      }
    }
    for (let p = 0; p < n; p++) {
      const { win, ghosts } = pages[p];
      if (p > 0) {
        expect(win.t0).toBeLessThanOrEqual(Math.max(...pages[p - 1].times) - 0.25 + 1e-6);
        expect(win.t0, 'overlap with the page before').toBeLessThan(pages[p - 1].win.t1);
      }
      if (p < n - 1) {
        expect(win.t1).toBeGreaterThanOrEqual(Math.min(...pages[p + 1].times) + 0.25 - 1e-6);
      }
      if (p === 0) expect(ghosts, 'page 1 ghosts nothing: no page before, none after').toBe(0);
      else expect(ghosts, `page ${p + 1} shows the page before's ticks`).toBeGreaterThan(0);
    }
    // On the last page visited, the ghost of the page before is not grabbable:
    // a press on it selects nothing of that page.
    const st = await fixState(page);
    const prevLast = Math.max(...pages[n - 2].times);
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const xGhost = box.x + prevLast * st.stripPps - st.stripScroll.left;
    const nearest = Math.min(...pages[n - 1].times.map((t) => Math.abs(t - prevLast)));
    if (nearest * st.stripPps > 10) {
      await page.mouse.click(xGhost, box.y + 20);
      const after = await fixState(page);
      expect(pages[n - 2].ixs).not.toContain(after.selGroup);
      expect(after.page).toBe(n);
    }
  });

  test('43.60 the strip grows when a re-alignment moves the page\'s ticks off it, on that side only; undo and redo never shrink or shift it; a page change starts afresh', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.click('.fix-onset-next');
    const pageTimes = (st: any) => st.pageTicks.map((q: any) => q.t).filter((t: number) => Number.isFinite(t));
    const before = await fixState(page);
    const w0 = before.stripWindow;
    expect(Math.min(...pageTimes(before))).toBeGreaterThanOrEqual(w0.t0);
    // The second tick dragged back to the strip's left edge: the bend pushes
    // the first out past it, by the left.
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const x0 = box.x + before.selTickX;
    const y = box.y + box.height / 2;
    await page.mouse.move(x0, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 1, y, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction((g) => (window as any)._listenTest.fix.stripGrows > g, before.stripGrows);
    await page.waitForFunction(() => !(window as any)._listenTest.fix.realignBusy);
    const grown = await fixState(page);
    const w1 = grown.stripWindow;
    expect(Math.min(...pageTimes(grown)), 'a tick had left by the left').toBeLessThan(w0.t0);
    expect(w1.t1, 'the right edge holds').toBe(w0.t1);
    expect(w1.t0).toBeLessThanOrEqual(Math.min(...pageTimes(grown)));
    // Undo brings the ticks back inside: the strip holds still. Redo puts them
    // where they were, inside the grown strip: still nothing moves.
    for (const key of ['#undo-btn', '#redo-btn']) {
      await page.click(key);
      await page.waitForTimeout(150);
      const st = await fixState(page);
      expect(st.stripWindow, key).toEqual(w1);
      expect(st.stripGrows, key).toBe(grown.stripGrows);
    }
    // A page change and back computes the window afresh from the ticks.
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => (window as any)._listenTest.fix.page === 2);
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction(() => (window as any)._listenTest.fix.page === 1);
    const fresh = await fixState(page);
    expect(fresh.stripWindow.t0).toBeLessThanOrEqual(Math.min(...pageTimes(fresh)));
    expect(fresh.stripWindow.t1).toBeGreaterThanOrEqual(Math.max(...pageTimes(fresh)));
    expect(fresh.stripGrows).toBe(grown.stripGrows);
  });

  test('43.45 the refill ahead stops at the horizon (10 s here, or to the next anchor), and with nothing ahead its corner is where the aligned music ends, not the file\'s end', async ({
    page,
  }) => {
    // The reference's aligned music ends at 290 s; the file runs to 304.6 s.
    await gotoFixMode(page, (json) => {
      json.body.audio[REF_ROW].alignedTo = 290;
    });
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    await page.selectOption('#fix-horizon', '10');
    expect((await fixState(page)).horizonSec).toBe(10);
    const t0 = await fullTables(page);
    await dragSelectedTick(page, 20);
    let st = await fixState(page);
    const a = st.corrections.anchors[0];
    let posted = await realignsPosted(page);
    let r = posted[posted.length - 1];
    expect(r.iA).toBe(a.i);
    expect(t0.on[r.iB]).toBeGreaterThanOrEqual(a.t + 10);
    expect(t0.on[r.iB - 1]).toBeLessThan(a.t + 10);
    expect(r.tB).toBe(t0.on[r.iB]);
    // The horizon's onset and everything after it keep their values.
    const t1 = await fullTables(page);
    for (let e = r.iB; e < t0.on.length; e++) expect(t1.on[e], `onset ${e}`).toBe(t0.on[e]);
    // To the next anchor: with none ahead, the corner is alignedTo.
    await page.selectOption('#fix-horizon', 'Infinity');
    expect((await fixState(page)).horizonSec).toBe(Infinity);
    await page.click('.fix-onset-next');
    await dragSelectedTick(page, 20);
    st = await fixState(page);
    posted = await realignsPosted(page);
    r = posted[posted.length - 1];
    expect(r.iB).toBe(st.nEvents);
    expect(r.tB).toBeCloseTo(290, 9);
  });

  test('43.46 with automatic re-alignment off a fix only pins its tick: its group follows, the span ahead waits (banded) for Re-align (Shift+R), undo takes the refill back and then the pin, and exit refills what still waits', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.click('#fix-auto-realign');
    await expect(page.locator('#fix-auto-realign')).not.toBeChecked();
    expect((await fixState(page)).autoRealign).toBe(false);
    await expect(page.locator('#fix-realign-btn')).toBeDisabled();
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    const i = (await fixState(page)).selEventIx;
    const t0 = await fullTables(page);
    const n = nextGroupEvent(t0.on, i);
    // A drag well past the next tick stops just before it.
    await dragSelectedTick(page, 150);
    let st = await fixState(page);
    const a = st.corrections.anchors[0];
    expect(a.i).toBe(i);
    expect(a.t).toBeLessThan(t0.on[n]);
    expect(a.t).toBeGreaterThan(t0.on[n] - 0.05);
    // No worker call; from the next tick on, nothing moved.
    expect(await realignsPosted(page)).toHaveLength(0);
    const t1 = await fullTables(page);
    for (let e = n; e < t0.on.length; e++) expect(t1.on[e], `onset ${e}`).toBe(t0.on[e]);
    expect(t1.on[i]).toBeCloseTo(a.t, 9);
    // The span waits, banded, and the button counts it.
    expect(st.pending).toEqual([{ i, before: t0.on[i] }]);
    await page.waitForFunction(() => (window as any)._listenTest.fix.pendingSpans.length === 1);
    await expect(page.locator('#fix-realign-btn')).toBeEnabled();
    await expect(page.locator('#fix-realign-btn')).toHaveText('Re-align 1 (Shift+R)');
    // Shift+R: ONE refill, from the pinned tick.
    await page.keyboard.press('Shift+R');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return f.pending.length === 0 && !f.realignBusy;
    });
    let posted = await realignsPosted(page);
    expect(posted).toHaveLength(1);
    expect(posted[0].iA).toBe(i);
    expect(posted[0].tA).toBeCloseTo(a.t, 9);
    st = await fixState(page);
    expect(st.lastRealign).toMatchObject({ spans: 1, realigned: 1 });
    await expect(page.locator('#fix-realign-btn')).toBeDisabled();
    await expect(page.locator('#undo-btn')).toHaveText('Undo: re-alignment');
    expect((await fullTables(page)).on[n]).not.toBe(t0.on[n]);
    // Undo takes the refill back (the span waits again), then the pin.
    await page.click('#undo-btn');
    st = await fixState(page);
    expect(st.pending).toEqual([{ i, before: expect.any(Number) }]);
    expect((await fullTables(page)).on).toEqual(t1.on);
    await page.click('#undo-btn');
    st = await fixState(page);
    expect(st.pending).toEqual([]);
    expect(st.corrections.anchors).toHaveLength(0);
    expect((await fullTables(page)).on).toEqual(t0.on);
    // Redo the pin; exit refills the waiting span before it closes.
    await page.click('#redo-btn');
    expect((await fixState(page)).pending).toEqual([{ i, before: expect.any(Number) }]);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    posted = await realignsPosted(page);
    expect(posted).toHaveLength(2);
    expect(posted[1].iA).toBe(i);
  });

  test('43.47 audio mode with automatic re-alignment off: a fix pins its tick without the worker, and Re-align refills the grid ahead of it', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.click('#fix-auto-realign');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const pre = await fixState(page);
    await dragSelectedTick(page, 10);
    let st = await fixState(page);
    expect(st.chipState, st.chipText ?? '').not.toBe('error');
    const targetRealigns = () =>
      page.evaluate(() =>
        (window as any).__fixStub.posted.filter((p: any) => p.type === 'fix_target_realign'),
      );
    expect(await targetRealigns()).toHaveLength(0);
    expect(st.gridAnchors).toHaveLength(1);
    expect(st.pending).toHaveLength(1);
    expect(st.pending[0].refT).toBeCloseTo(pre.selRefT, 9);
    await page.keyboard.press('Shift+R');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return f.pending.length === 0 && !f.realignBusy;
    });
    const posted = await targetRealigns();
    expect(posted).toHaveLength(1);
    expect(posted[0].refA).toBeCloseTo(pre.selRefT, 9);
    expect(posted[0].tA).toBeCloseTo(st.gridAnchors[0].t, 9);
    st = await fixState(page);
    expect(st.lastRealign).toMatchObject({ spans: 1, realigned: 1 });
    await expect(page.locator('#undo-btn')).toContainText('re-alignment');
  });

  test('43.48 Save refills the spans still waiting for Re-align before it writes the file', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.click('#fix-auto-realign');
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    await dragSelectedTick(page, 10);
    expect((await fixState(page)).pending).toHaveLength(1);
    expect(await realignsPosted(page)).toHaveLength(0);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(() => (document.getElementById('download-json-btn') as HTMLElement).click()),
    ]);
    expect(download).toBeTruthy();
    expect(await realignsPosted(page)).toHaveLength(1);
    expect((await fixState(page)).pending).toEqual([]);
  });

  /** Three annotations over the same regions, loaded into V6 as the alignment
   *  JSON carries them: `ann_src` with the given sources, `ann_local` the same
   *  but every non-source target marked local, `ann_none` with no source. */
  const loadSourcedAnnotations = (page: Page, regions: any[], files: string[], timesFor: Record<string, any>[]) =>
    page.evaluate(({ regions, files, timesFor }) => {
      const mk = (id: string, keepSource: boolean, local: boolean) => ({
        id,
        label: id,
        regions: regions.map((r: any) => (keepSource ? { ...r } : { id: r.id, label: '' })),
        targets: files.map((file) => ({
          file,
          regionTimes: Object.fromEntries(
            regions.map((r: any, i: number) => {
              const t = { ...timesFor[i][file] };
              if (local && file !== r.sourceFile) t.local = true;
              return [r.id, t];
            }),
          ),
        })),
        schemaVersion: 3,
      });
      (window as any).__annotationV6.loadAnnotationsFromAlignment({
        annotations: [mk('ann_src', true, false), mk('ann_local', true, true), mk('ann_none', false, false)],
      });
    }, { regions, files, timesFor });

  const annotationTimes = (page: Page) =>
    page.evaluate(() =>
      Object.fromEntries(
        (window as any).__annotationV6.state.getAll().map((a: any) => [
          a.id,
          {
            dirty: a.hasUnsavedChanges,
            times: Object.fromEntries(
              a.targets.map((t: any) => [
                t.file,
                a.regions.map((r: any) => ({ start: t.regionTimes[r.id].start, end: t.regionTimes[r.id].end })),
              ]),
            ),
          },
        ]),
      ),
    );

  test('43.61 an audio-to-audio correction recasts annotation regions sourced on the reference recording onto the corrected grid; local overrides and regions without a source stay as they were', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    // Regions on the reference recording spread over its grid; the target's
    // times mapped through the grid as it stands (the drawing-time mapping).
    const mapAll = (regions: any[]) =>
      page.evaluate(async ({ regions, REF, T }) => {
        const m: any = await import('/static/js/listen.js');
        const map = (t: number) => m.getCorrespondingTime(T, m.getClosestAlignmentIx(t, REF));
        return regions.map((r: any) => ({
          [REF]: { start: r.start, end: r.end },
          [T]: { start: map(r.start), end: map(r.end) },
        }));
      }, { regions, REF: REF_ROW, T: TARGET_ROW } as any);
    const spans: any[] = await page.evaluate((REF) => {
      const rg: number[] = (window as any)._listenTest.session.alignmentGrids[REF];
      return Array.from({ length: 24 }, (_, i) => {
        const k = Math.floor((rg.length * (i + 1)) / 25);
        return { start: rg[k], end: rg[Math.min(k + 3, rg.length - 1)] };
      });
    }, REF_ROW);
    const before = await mapAll(spans);
    const regions = spans.map((_, i) => ({ id: `r${i}`, label: '', sourceFile: REF_ROW }));
    await loadSourcedAnnotations(page, regions, [REF_ROW, TARGET_ROW], before);

    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    for (let k = 0; k < 12; k++) await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await dragSelectedTick(page, 30);
    expect((await fixState(page)).gridAnchors).toHaveLength(1);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);

    const want = await mapAll(spans);
    const got = await annotationTimes(page);
    let moved = 0;
    want.forEach((w: any, i: number) => {
      expect(got.ann_src.times[TARGET_ROW][i].start, `region ${i}`).toBeCloseTo(w[TARGET_ROW].start, 9);
      expect(got.ann_src.times[TARGET_ROW][i].end, `region ${i}`).toBeCloseTo(w[TARGET_ROW].end, 9);
      expect(got.ann_src.times[REF_ROW][i]).toEqual(before[i][REF_ROW]);
      if (Math.abs(w[TARGET_ROW].start - before[i][TARGET_ROW].start) > 1e-3) moved++;
      expect(got.ann_local.times[TARGET_ROW][i]).toEqual(before[i][TARGET_ROW]);
      expect(got.ann_none.times[TARGET_ROW][i]).toEqual(before[i][TARGET_ROW]);
    });
    expect(moved).toBeGreaterThan(0);
    expect(got.ann_src.dirty).toBe(true);
    expect(got.ann_local.dirty).toBe(false);
    expect(got.ann_none.dirty).toBe(false);
  });

  test('43.62 a score↔reference correction projects score-sourced annotation regions again from their cached MEI element ids; a region without a source stays', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    const SYNTH = 'Score (synthesised from MEI)';
    await page.waitForFunction(
      (k) => Array.isArray((window as any)._listenTest.alignmentGrids[k]),
      SYNTH,
    );
    // One region per early score event, sourced on the notes sounding at it.
    const regions: any[] = await page.evaluate(async () => {
      const m: any = await import('/static/js/listen.js');
      const onsets = m.correctedSynthOnsets || m.scoreAlignment.synth_onset;
      const out: any[] = [];
      for (let k = 2; k <= 12; k++) {
        let res = m.tk.getElementsAtTime(Math.round(onsets[k] * 1000) + 1);
        if (typeof res === 'string') res = JSON.parse(res);
        const notes: string[] = (res && res.notes) || [];
        if (notes.length) out.push({ id: `s${k}`, label: '', sourceScore: notes });
      }
      return out;
    });
    expect(regions.length).toBeGreaterThan(5);
    const project = () =>
      page.evaluate(async ({ regions, files }) => {
        const sl: any = await import('/static/js/annotation/score-projection.js');
        const ann = { targets: files.map((file: string) => ({ file })) };
        return regions.map((r: any) => sl.projectedTimesFromScore(ann, r));
      }, { regions, files: [REF_ROW, TARGET_ROW] });
    const before = await project();
    for (const b of before) expect(Object.keys(b).sort()).toEqual([REF_ROW, TARGET_ROW].sort());
    await loadSourcedAnnotations(page, regions, [REF_ROW, TARGET_ROW], before);

    await enterFix(page);
    await waitLoopReady(page);
    await selectEvent(page, 6);
    await dragSelectedTick(page, 30);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);

    const want = await project();
    const got = await annotationTimes(page);
    let moved = 0;
    want.forEach((w: any, i: number) => {
      for (const file of [REF_ROW, TARGET_ROW]) {
        expect(got.ann_src.times[file][i].start, `${file} region ${i}`).toBeCloseTo(w[file].start, 9);
        expect(got.ann_src.times[file][i].end, `${file} region ${i}`).toBeCloseTo(w[file].end, 9);
        expect(got.ann_none.times[file][i]).toEqual(before[i][file]);
      }
      if (Math.abs(w[REF_ROW].start - before[i][REF_ROW].start) > 1e-3) moved++;
    });
    expect(moved).toBeGreaterThan(0);
    expect(got.ann_src.dirty).toBe(true);
    expect(got.ann_none.dirty).toBe(false);
  });

  // --- The continuous score (0.161.0; student usability feedback, item 8) ---

  /** Enter score↔ref correction with the audition ready, on the continuous
   *  score, its screen drawn. */
  async function enterContinuous(page: Page) {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    await page.selectOption('#fix-view-mode', 'scroll');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return (f.cont?.measures ?? 0) > 0 && f.ticksOnPage > 0;
    });
  }

  /** The continuous view has stopped gliding. */
  const viewSettled = (page: Page) =>
    page.waitForFunction(() => !(window as any)._listenTest.fix.cont.gliding);

  /** Start playback at `t` and wait until the view has caught the playhead. */
  async function followFrom(page: Page, t: number) {
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), t);
    await page.keyboard.press('Space');
    await page.waitForFunction(
      (t) => {
        const f = (window as any)._listenTest.fix;
        return f.aud.playing && f.aud.time > t + 0.8 && !f.cont.gliding && Math.abs(f.cont.t - f.aud.time) < 0.1;
      },
      t,
      { timeout: 15_000 },
    );
  }

  test('43.91 the continuous score follows playback: the view glides to a playhead outside it, then the playhead stands at the middle of a window of unchanged width, the selection with it, and nothing turns; a play from the view\'s left half is waited for, not glided back to', async ({
    page,
  }) => {
    await enterContinuous(page);
    let st = await fixState(page);
    const span = st.cont.window.t1 - st.cont.window.t0;
    expect(st.cont.window.t1).toBeLessThan(40); // 40 s is outside the opening view
    await followFrom(page, 40);
    st = await fixState(page);
    expect(st.aud.playing).toBe(true);
    expect(st.playHeld).toBe(false);
    // The anchor is the playhead, at the middle of the window.
    expect(Math.abs(st.cont.t - st.aud.time)).toBeLessThan(0.1);
    expect((st.cont.window.t0 + st.cont.window.t1) / 2).toBeCloseTo(st.cont.t, 2);
    expect(st.cont.window.t1 - st.cont.window.t0).toBeCloseTo(span, 3); // a fixed scale
    expect(st.page).toBe(1);
    expect(st.pageCount).toBe(1);
    // The follower's selection is the sounding onset: at or just before the playhead.
    expect(st.selT).toBeLessThanOrEqual(st.aud.time + 0.02);
    expect(st.selT).toBeGreaterThan(st.cont.window.t0);
    // It keeps moving with the playhead.
    const t0 = st.cont.window.t0;
    await page.waitForFunction((t0) => (window as any)._listenTest.fix.cont.window.t0 > t0 + 0.5, t0);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());

    // A play from the view's left half: the view stands until the playhead
    // reaches its middle, then goes with it.
    st = await fixState(page);
    const held = st.cont.window;
    const from = held.t0 + span * 0.25;
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), from);
    await page.keyboard.press('Space');
    await page.waitForFunction((t) => (window as any)._listenTest.fix.aud.time > t + 0.4, from);
    st = await fixState(page);
    expect(st.aud.time).toBeLessThan(st.cont.t); // still left of the middle
    expect(st.cont.window.t0).toBeCloseTo(held.t0, 6); // and the view has not moved
    expect(st.cont.gliding).toBe(false);
    await page.waitForFunction((t0) => (window as any)._listenTest.fix.cont.window.t0 > t0 + 0.3, held.t0, {
      timeout: 15_000,
    });
    st = await fixState(page);
    expect(Math.abs(st.cont.t - st.aud.time)).toBeLessThan(0.1);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.92 the continuous score holds still when asked: a wheel scroll during playback, like any marker interaction, freezes the view, and playback stops as the playhead leaves by the right edge; the next play follows again; with Auto-page off the view never follows, playback stops at the right edge, and a play from outside the view starts at its left', async ({
    page,
  }) => {
    await enterContinuous(page);
    await followFrom(page, 40);
    const strip = (await page.locator('.fix-strip').boundingBox())!;
    await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2);
    await page.mouse.wheel(-90, 0);
    await page.waitForFunction(() => (window as any)._listenTest.fix.playHeld === true);
    let st = await fixState(page);
    const held = st.cont.window;
    expect(st.aud.playing).toBe(true);
    expect(st.aud.time).toBeLessThan(held.t1); // the playhead is still in the view
    // Playback runs on to the view's right edge and stops there; the view stood.
    await page.waitForFunction(() => !(window as any)._listenTest.fix.aud.playing, undefined, {
      timeout: 20_000,
    });
    st = await fixState(page);
    expect(Math.abs(st.aud.time - held.t1)).toBeLessThan(0.08);
    expect(st.cont.window.t0).toBeCloseTo(held.t0, 6);
    expect(st.page).toBe(1);
    // A play the user starts is not held: the view follows again.
    await page.keyboard.press('Space');
    await page.waitForFunction((t0) => (window as any)._listenTest.fix.cont.window.t0 > t0 + 0.5, held.t0, {
      timeout: 15_000,
    });
    st = await fixState(page);
    expect(st.playHeld).toBe(false);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());

    // A tick click is a marker interaction too.
    await followFrom(page, 80);
    st = await fixState(page);
    const ticks = (await page.locator('.fix-ticks').boundingBox())!;
    await page.mouse.click(ticks.x + st.selTickX, ticks.y + ticks.height / 2);
    st = await fixState(page);
    expect(st.playHeld).toBe(true);
    const held2 = st.cont.window;
    await page.waitForFunction(() => !(window as any)._listenTest.fix.aud.playing, undefined, {
      timeout: 20_000,
    });
    st = await fixState(page);
    expect(Math.abs(st.aud.time - held2.t1)).toBeLessThan(0.08);
    expect(st.cont.window.t0).toBeCloseTo(held2.t0, 6);

    // Auto-page off: the view is the user's to move.
    await page.click('#fix-auto-page');
    await expect(page.locator('#fix-auto-page')).not.toBeChecked();
    st = await fixState(page);
    const w = st.cont.window;
    await page.evaluate((t) => {
      const ct = (window as any)._listenTest.fixCtl;
      ct.seek(t);
      ct.play();
    }, w.t1 - 0.7);
    await page.waitForFunction(() => !(window as any)._listenTest.fix.aud.playing, undefined, {
      timeout: 15_000,
    });
    st = await fixState(page);
    expect(Math.abs(st.aud.time - w.t1)).toBeLessThan(0.08);
    expect(st.cont.window.t0).toBeCloseTo(w.t0, 6);
    // The playhead now stands at the edge: a play starts over at the view's left.
    await page.keyboard.press('Space');
    await page.waitForFunction(() => (window as any)._listenTest.fix.aud.playing);
    st = await fixState(page);
    expect(st.aud.time).toBeGreaterThanOrEqual(w.t0 - 0.01);
    expect(st.aud.time).toBeLessThan(w.t0 + 0.5);
    expect(st.cont.window.t0).toBeCloseTo(w.t0, 6);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.93 moving about the continuous score: the transport\'s page arrows step one view less a bar, forward and back, landing the selection on the new view\'s first onset; Home and End go to the first and last bar; a selection stepped past the edge brings the view along; A selects the ticks in view; a wheel moves the view by its own pixels', async ({
    page,
  }) => {
    await enterContinuous(page);
    let st = await fixState(page);
    const span = st.cont.window.t1 - st.cont.window.t0;
    // Start mid-piece, clear of either end.
    await page.fill('#fix-page-input', '20');
    await page.press('#fix-page-input', 'Enter');
    await viewSettled(page);
    st = await fixState(page);
    const w0 = st.cont.window;

    await page.click('#skip-end');
    await viewSettled(page);
    st = await fixState(page);
    expect(st.cont.lastStep.dir).toBe(1);
    expect(st.cont.window.t0).toBeCloseTo(st.cont.lastStep.to, 1);
    expect(st.cont.window.t1 - st.cont.window.t0).toBeCloseTo(span, 3);
    // On, but by less than a view: the last bar of the old view is in the new.
    expect(st.cont.window.t0).toBeGreaterThan(w0.t0 + span * 0.2);
    expect(st.cont.window.t0).toBeLessThan(w0.t1);
    // The selection landed on the new view's first onset, the playhead its run-up before it.
    expect(st.selT).toBeGreaterThan(st.cont.window.t0);
    expect(st.selT).toBeLessThan(st.cont.window.t0 + span / 3);
    expect(st.aud.time).toBeGreaterThanOrEqual(st.cont.window.t0);
    expect(st.aud.time).toBeLessThan(st.selT);
    const w1 = st.cont.window;

    await page.click('#skip-back');
    await viewSettled(page);
    st = await fixState(page);
    expect(st.cont.lastStep.dir).toBe(-1);
    expect(st.cont.window.t0).toBeLessThan(w1.t0 - span * 0.2);
    expect(st.cont.window.t1).toBeGreaterThan(w1.t0); // the first bar of the old view is in the new
    expect(st.selT).toBeGreaterThan(st.cont.window.t0);

    // Home / End: the first and last bar.
    const lastBar = (await page.locator('.fix-page-total').textContent())!.replace(/\D/g, '');
    await page.keyboard.press('End');
    await viewSettled(page);
    await expect(page.locator('#fix-page-input')).toHaveValue(lastBar);
    st = await fixState(page);
    expect(st.selT).toBeGreaterThan(st.cont.window.t0);
    expect(st.selT).toBeLessThan(st.cont.window.t1);
    await page.keyboard.press('Home');
    await viewSettled(page);
    st = await fixState(page);
    expect(st.selGroup).toBe(0);
    await expect(page.locator('#fix-page-input')).toHaveValue('0'); // the fixture's upbeat bar
    // The first onset stands near the view's left, its run-up inside the view.
    expect(st.cont.window.t0).toBeGreaterThanOrEqual(0);
    expect(st.cont.window.t0).toBeLessThan(st.selT);
    expect(st.selT).toBeLessThan(st.cont.window.t0 + span / 3);

    // Arrow keys walk the onsets; past the edge, the view comes along.
    const before = st.cont.window.t0;
    for (let n = 0; n < 60; n++) await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await viewSettled(page);
    st = await fixState(page);
    expect(st.selGroup).toBe(60);
    expect(st.cont.window.t0).toBeGreaterThan(before);
    expect(st.selT).toBeGreaterThan(st.cont.window.t0);
    expect(st.selT).toBeLessThan(st.cont.window.t1);

    // A: the ticks in view, not the piece's.
    await page.keyboard.press('KeyA');
    st = await fixState(page);
    const inView = st.pageTicks.filter(
      (t: { t: number }) => t.t >= st.cont.window.t0 && t.t <= st.cont.window.t1,
    );
    expect(inView.length).toBeGreaterThan(1);
    expect(st.multiSel).toEqual(inView.map((t: { ix: number }) => t.ix));
    expect(st.multiSel.length).toBeLessThan(st.groupCount / 4);
    await page.keyboard.press('KeyA'); // again: none
    expect((await fixState(page)).multiSel).toEqual([]);

    // A wheel over the score moves the view by the wheel's own pixels.
    const score = (await page.locator('.fix-score').boundingBox())!;
    await page.mouse.move(score.x + score.width / 2, score.y + score.height / 2);
    st = await fixState(page);
    const at = st.cont.t;
    await page.mouse.wheel(240, 0);
    await page.waitForFunction((t) => (window as any)._listenTest.fix.cont.t > t, at);
    st = await fixState(page);
    expect(st.cont.t - at).toBeCloseTo(240 / st.cont.pps, 2);
  });

  test('43.94 a tick drag in the continuous score commits where it was dropped, at the strip\'s fixed scale, and the view does not move for it; undo puts the onset back', async ({
    page,
  }) => {
    await enterContinuous(page);
    await page.fill('#fix-page-input', '20');
    await page.press('#fix-page-input', 'Enter');
    await viewSettled(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.click('#fix-auto-replay'); // no replay: the view's stillness is the drag's own
    let st = await fixState(page);
    const sel = st.selGroup;
    const t0 = st.selT;
    const win = st.cont.window;
    const sum0 = await refChecksum(page);
    await page.keyboard.down('Alt'); // no magnet
    await dragSelectedTick(page, 14);
    await page.keyboard.up('Alt');
    // The dragged tick stood at the view's left edge, where a selection from
    // elsewhere would bring the view along: give a glide the time to show.
    await page.waitForTimeout(450);
    st = await fixState(page);
    expect(st.cont.gliding).toBe(false);
    expect(st.selGroup).toBe(sel);
    expect(st.corrections.anchors).toHaveLength(1);
    // 14 px at pps (Firefox delivers whole pixels: a pixel either way).
    expect(Math.abs((st.selT - t0) * st.cont.pps - 14)).toBeLessThan(1.6);
    expect(st.cont.window.t0).toBeCloseTo(win.t0, 6);
    expect(st.cont.window.t1).toBeCloseTo(win.t1, 6);
    expect(st.page).toBe(1);
    await page.click('#undo-btn');
    await page.waitForFunction(
      () => (window as any)._listenTest.fix.corrections.anchors.length === 0,
    );
    expect(await refChecksum(page)).toEqual(sum0);
    expect((await fixState(page)).selT).toBeCloseTo(t0, 6);
  });

  test('43.95 Keep notes in view: on a continuous score zoomed past its pane, a selection whose notes are out of view glides the score up or down to them, the highest note first; off, the score stays where it was scrolled; a hand scroll during playback suspends it until the next Play; the page view obeys the same switch, gliding to the notes too; remembered', async ({
    page,
  }) => {
    await enterContinuous(page);
    await expect(page.locator('#fix-note-follow')).toBeChecked();
    await page.selectOption('#fix-score-zoom', '300');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.scale > 2.9);
    const geo = () =>
      page.evaluate(() => {
        const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
        return { top: sc.scrollTop, h: sc.clientHeight, max: sc.scrollHeight - sc.clientHeight };
      });
    const still = (page: Page) =>
      page.waitForFunction(() => !(window as any)._listenTest.fix.cont.vGliding);
    const score = (await page.locator('.fix-score').boundingBox())!;
    const over = { x: score.x + score.width * 0.6, y: score.y + score.height / 2 };
    const toBottom = async () => {
      await page.mouse.move(over.x, over.y);
      await page.mouse.wheel(0, 5000);
      await page.waitForFunction(() => {
        const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
        return sc.scrollTop >= sc.scrollHeight - sc.clientHeight - 1.5;
      });
    };
    let g = await geo();
    expect(g.max).toBeGreaterThan(250);
    // Scrolled to the bottom by hand, the next onsets' notes are above the
    // pane: each selection brings the score to its notes.
    await toBottom();
    let moved = 0;
    for (let k = 0; k < 6; k++) {
      const before = (await geo()).top;
      await page.click('.fix-onset-next');
      await still(page);
      const st = await fixState(page);
      g = await geo();
      if (Math.abs(g.top - before) > 1.5) moved++;
      const y = st.cont.selY;
      // The highest note is in view, and the lowest too where the chord fits.
      expect(y.top).toBeGreaterThanOrEqual(g.top - 1.5);
      expect(y.top).toBeLessThanOrEqual(g.top + g.h);
      if (y.bottom - y.top + 48 <= g.h) expect(y.bottom).toBeLessThanOrEqual(g.top + g.h + 1.5);
    }
    expect(moved).toBeGreaterThan(0);

    // Off: the score stays where the hand left it.
    await page.click('#fix-note-follow');
    await expect(page.locator('#fix-note-follow')).not.toBeChecked();
    expect((await fixState(page)).noteFollow).toBe(false);
    await toBottom();
    g = await geo();
    for (let k = 0; k < 4; k++) await page.click('.fix-onset-next');
    await page.waitForTimeout(300);
    expect(Math.abs((await geo()).top - g.top)).toBeLessThan(1.5);
    let prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('listenHere_fixPrefs')!));
    expect(prefs.noteFollow).toBe(false);
    // On again: at once, to the selection.
    await page.click('#fix-note-follow');
    await still(page);
    let st = await fixState(page);
    g = await geo();
    expect(st.cont.selY.top).toBeGreaterThanOrEqual(g.top - 1.5);
    expect(g.top).toBeLessThan(g.max - 1.5);

    // Playing, a hand on the score suspends the chase; the next Play resumes it.
    await followFrom(page, 20);
    await toBottom();
    st = await fixState(page);
    expect(st.noteFollowHeld).toBe(true);
    expect(st.playHeld).toBe(false); // up-and-down is not a hold of the view
    const sel = st.selGroup;
    await page.waitForFunction((s) => (window as any)._listenTest.fix.selGroup > s + 2, sel, {
      timeout: 15_000,
    });
    g = await geo();
    expect(Math.abs(g.top - g.max)).toBeLessThan(1.5);
    expect((await fixState(page)).aud.playing).toBe(true);
    await page.keyboard.press('Space'); // pause
    await page.keyboard.press('Space'); // play
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
      return f.aud.playing && !f.noteFollowHeld && sc.scrollTop < sc.scrollHeight - sc.clientHeight - 20;
    }, undefined, { timeout: 15_000 });
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());

    // The page view obeys the same switch.
    await page.selectOption('#fix-view-mode', 'page');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return f.cont === null && f.pageCount > 1 && f.ticksOnPage > 0;
    });
    await expect(page.locator('#fix-score-zoom')).toHaveValue('300');
    const noteInPane = () =>
      page.evaluate(() => {
        const sc = (document.querySelector('.fix-score-scroll') as HTMLElement).getBoundingClientRect();
        const n = document.querySelector('.fix-score-svg .fix-note-sel')!.getBoundingClientRect();
        return n.left >= sc.left - 1 && n.right <= sc.right + 1 && n.top >= sc.top - 1 && n.bottom <= sc.bottom + 1;
      });
    // Scroll the selected note out of the pane, sideways: to the far end from it.
    const away = () =>
      page.evaluate(() => {
        const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
        const r = sc.getBoundingClientRect();
        const n = document.querySelector('.fix-score-svg .fix-note-sel')!.getBoundingClientRect();
        const x = n.left - r.left + sc.scrollLeft;
        sc.scrollLeft = x < sc.scrollWidth / 2 ? sc.scrollWidth : 0;
        return { left: sc.scrollLeft, top: sc.scrollTop };
      });
    await page.keyboard.press('Home');
    await page.waitForFunction(() => (window as any)._listenTest.fix.page === 1);
    await away();
    expect(await noteInPane()).toBe(false);
    // On: the score goes to the notes — in a glide, not a cut.
    await page.evaluate(() => {
      const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
      (window as any).__lefts = [];
      sc.addEventListener('scroll', () => (window as any).__lefts.push(Math.round(sc.scrollLeft)));
    });
    await page.click('.fix-onset-next');
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return !f.scoreGliding && (window as any).__lefts.length > 0;
    });
    expect(await noteInPane()).toBe(true);
    const lefts: number[] = await page.evaluate(() => (window as any).__lefts);
    expect(new Set(lefts).size).toBeGreaterThan(2);
    await page.click('#fix-note-follow'); // off
    const c = await away();
    expect(await noteInPane()).toBe(false);
    await page.click('.fix-onset-prev');
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => {
      const sc = document.querySelector('.fix-score-scroll') as HTMLElement;
      return { left: sc.scrollLeft, top: sc.scrollTop };
    });
    expect(after).toEqual(c);
    expect(await noteInPane()).toBe(false);
  });

  test('43.96 a section picked in the continuous score while the view is held, or with Auto-page off, goes there and plays on: the jump is not read as the playhead leaving by the right edge; the hold still stops playback at the new view\'s edge', async ({
    page,
  }) => {
    await enterContinuous(page);
    const inView = () =>
      page.waitForFunction(
        () => {
          const f = (window as any)._listenTest.fix;
          const w = f.cont.window;
          return !f.cont.gliding && f.aud.time > w.t0 && f.aud.time < w.t1 && f.selT > w.t0 && f.selT < w.t1;
        },
        undefined,
        { timeout: 10_000 },
      );
    // Held by a wheel over the strip, playing: a later section.
    await followFrom(page, 20);
    const strip = (await page.locator('.fix-strip').boundingBox())!;
    await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2);
    await page.mouse.wheel(-60, 0);
    await page.waitForFunction(() => (window as any)._listenTest.fix.playHeld === true);
    await page.selectOption('#fix-section', '2');
    await inView();
    let st = await fixState(page);
    expect(st.lastSectionJump.name).toBe('A2');
    expect(st.aud.playing).toBe(true);
    expect(st.aud.time).toBeGreaterThan(160); // at the section, not back at the old view's edge
    expect(st.playHeld).toBe(true);
    // Still held: playback stops at the NEW view's right edge.
    const held = st.cont.window;
    await page.waitForFunction(() => !(window as any)._listenTest.fix.aud.playing, undefined, {
      timeout: 20_000,
    });
    st = await fixState(page);
    expect(Math.abs(st.aud.time - held.t1)).toBeLessThan(0.08);
    expect(st.cont.window.t0).toBeCloseTo(held.t0, 6);

    // Auto-page off: paused, back to the first section; playing, on to the second.
    await page.click('#fix-auto-page');
    await page.selectOption('#fix-section', '0');
    await inView();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => (window as any)._listenTest.fix.aud.playing);
    await page.selectOption('#fix-section', '1');
    await inView();
    st = await fixState(page);
    expect(st.lastSectionJump.name).toBe('B');
    expect(st.aud.playing).toBe(true);
    expect(st.aud.time).toBeGreaterThan(90);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  // --- Autopaging (0.163.0): Follow: Page ---

  /** Playing, watch frame by frame until the next page move has landed: how
   *  far the view drifted before it, how many frames the move took, and
   *  whether the playhead ever left what is in view. */
  const nextPageMove = (page: Page) =>
    page.evaluate(
      () =>
        new Promise<any>((resolve, reject) => {
          const T = (window as any)._listenTest;
          const c0 = T.fix.cont;
          const v0 = { ...c0.view };
          const n0 = c0.pages;
          const start = performance.now();
          let drift = 0;
          let glideFrames = 0;
          let playheadOut = 0;
          const step = () => {
            const c = T.fix.cont;
            if (performance.now() - start > 25_000) return reject(new Error('no page move in 25 s'));
            if (!T.fix.aud.playing) return reject(new Error('playback stopped'));
            const pos = T.fixCtl.pos();
            if (c.pages === n0) drift = Math.max(drift, Math.abs(c.view.t0 - v0.t0), Math.abs(c.t - c0.t));
            else if (c.gliding) glideFrames++;
            else return resolve({ v0, drift, glideFrames, playheadOut, lp: c.lastPage, v1: { ...c.view }, pos });
            if (pos < c.view.t0 - 0.05 || pos > c.view.t1 + 0.02) playheadOut++;
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        }),
    );

  test('43.97 Follow: Page — the continuous view stands still while the playhead crosses it, then glides one step on as the playhead passes the end of the last bar wholly in view, never later than the view\'s right edge, that bar becoming the first; a playhead outside the view brings the view to it; with the score zoomed past the strip\'s scale, the view is the score\'s narrower stretch', async ({
    page,
  }) => {
    await enterContinuous(page);
    await page.selectOption('#fix-cont-follow', 'page');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.follow === 'page');
    let st = await fixState(page);
    expect(st.cont.view.t1).toBeLessThan(40); // 40 s is outside the opening view
    // A play from outside the view: one move, to the playhead.
    await page.evaluate(() => (window as any)._listenTest.fixCtl.seek(40));
    await page.keyboard.press('Space');
    await page.waitForFunction(
      () => {
        const f = (window as any)._listenTest.fix;
        return f.aud.playing && f.cont.pages >= 1 && !f.cont.gliding;
      },
      undefined,
      { timeout: 10_000 },
    );
    st = await fixState(page);
    expect(st.aud.time).toBeGreaterThan(st.cont.view.t0);
    expect(st.aud.time).toBeLessThan(st.cont.view.t0 + (st.cont.view.t1 - st.cont.view.t0) / 2);

    // Two page moves in a row: still, then one glide, by the edge at the latest.
    for (let i = 0; i < 2; i++) {
      const m = await nextPageMove(page);
      const span = m.v0.t1 - m.v0.t0;
      expect(m.drift).toBeLessThan(1e-6); // the view stood still until the move
      expect(m.glideFrames).toBeGreaterThanOrEqual(3); // animated, not a cut
      expect(m.playheadOut).toBe(0);
      expect(m.lp.from).toBeCloseTo(m.v0.t0, 3);
      expect(m.lp.at).toBeLessThanOrEqual(m.v0.t1 + 0.03); // never past the edge
      expect(m.lp.at).toBeGreaterThan(m.v0.t0 + span / 2); // but not early either
      // The carried bar: it starts in the old view and is the new view's first.
      expect(m.lp.to).toBeGreaterThan(m.v0.t0);
      expect(m.lp.to).toBeLessThan(m.lp.at);
      expect(m.v1.t0).toBeCloseTo(m.lp.to, 1);
      expect(m.pos).toBeGreaterThan(m.v1.t0);
      expect(m.pos).toBeLessThan(m.v1.t1); // (past the middle when the carried bar is long)
    }
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());

    // A strip of fixed seconds and the score zoomed to 300 % (the user's
    // setting, 2026-12-01): the score shows far less than the strip, the view
    // is the score's stretch, and paging keeps to ITS right edge.
    await page.selectOption('#fix-cont-zoom', '20');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.secPerView === 20);
    await page.selectOption('#fix-score-zoom', '300');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.scale > 2.9);
    st = await fixState(page);
    const stripSpan = st.cont.window.t1 - st.cont.window.t0;
    expect(st.cont.view.t1 - st.cont.view.t0).toBeLessThan(stripSpan * 0.6);
    await page.evaluate((t) => {
      const ct = (window as any)._listenTest.fixCtl;
      ct.seek(t);
      ct.play();
    }, st.cont.view.t0 + 0.5);
    const z = await nextPageMove(page);
    expect(z.v0.t1).toBeLessThan(st.cont.window.t1 - 1); // the strip's edge is further on
    expect(z.lp.at).toBeLessThanOrEqual(z.v0.t1 + 0.03);
    expect(z.playheadOut).toBe(0);
    expect(z.v1.t0).toBeCloseTo(z.lp.to, 1);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.98 Follow: Page keeps the holds: a wheel over the strip during playback freezes the view and playback stops at its right edge with no page move; the next play pages again; with Auto-page off the view never pages and playback stops at its right edge', async ({
    page,
  }) => {
    await enterContinuous(page);
    await page.selectOption('#fix-cont-follow', 'page');
    await page.waitForFunction(() => (window as any)._listenTest.fix.cont.follow === 'page');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.seek(40));
    await page.keyboard.press('Space');
    await page.waitForFunction(
      () => {
        const f = (window as any)._listenTest.fix;
        return f.aud.playing && f.cont.pages >= 1 && !f.cont.gliding;
      },
      undefined,
      { timeout: 10_000 },
    );
    const strip = (await page.locator('.fix-strip').boundingBox())!;
    await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2);
    await page.mouse.wheel(-90, 0);
    await page.waitForFunction(() => (window as any)._listenTest.fix.playHeld === true);
    await page.waitForFunction(() => !(window as any)._listenTest.fix.cont.gliding);
    let st = await fixState(page);
    const held = st.cont.view;
    const pages = st.cont.pages;
    await page.waitForFunction(() => !(window as any)._listenTest.fix.aud.playing, undefined, {
      timeout: 20_000,
    });
    st = await fixState(page);
    expect(Math.abs(st.aud.time - held.t1)).toBeLessThan(0.08);
    expect(st.cont.view.t0).toBeCloseTo(held.t0, 6);
    expect(st.cont.pages).toBe(pages);
    // A play the user starts is not held: it pages again.
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), held.t0 + 0.5);
    await page.keyboard.press('Space');
    await page.waitForFunction((n) => (window as any)._listenTest.fix.cont.pages > n, pages, { timeout: 20_000 });
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());

    // Auto-page off: no move, and a stop at the right edge.
    await page.click('#fix-auto-page');
    await expect(page.locator('#fix-auto-page')).not.toBeChecked();
    await page.waitForFunction(() => !(window as any)._listenTest.fix.cont.gliding);
    st = await fixState(page);
    const w = st.cont.view;
    const n = st.cont.pages;
    await page.evaluate((t) => {
      const ct = (window as any)._listenTest.fixCtl;
      ct.seek(t);
      ct.play();
    }, w.t1 - 0.7);
    await page.waitForFunction(() => !(window as any)._listenTest.fix.aud.playing, undefined, {
      timeout: 15_000,
    });
    st = await fixState(page);
    expect(Math.abs(st.aud.time - w.t1)).toBeLessThan(0.08);
    expect(st.cont.view.t0).toBeCloseTo(w.t0, 6);
    expect(st.cont.pages).toBe(n);
  });

  // --- The loop region (0.165.0) ---

  /** A drag along the strip's top ruler from strip x a to b (Alt: free ends). */
  async function rulerDrag(page: Page, xa: number, xb: number, alt = false) {
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    const y = box.y + 5;
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.move(box.x + xa, y);
    await page.mouse.down();
    await page.mouse.move(box.x + xa + (xb > xa ? 6 : -6), y, { steps: 2 });
    await page.mouse.move(box.x + xb, y, { steps: 4 });
    await page.mouse.up();
    if (alt) await page.keyboard.up('Alt');
  }

  /** Watch playback for `ms`: the playhead's range, its wraps (steps back),
   *  and the pages and continuous anchors seen, in order. */
  const watchPlay = (page: Page, ms: number) =>
    page.evaluate(async (ms) => {
      const f = () => (window as any)._listenTest.fix;
      let min = Infinity;
      let max = -Infinity;
      let wraps = 0;
      let prev: number | null = null;
      const pages: number[] = [];
      const anchors: number[] = [];
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        const st = f();
        const t = st.aud.time;
        if (st.aud.playing) {
          min = Math.min(min, t);
          max = Math.max(max, t);
          if (prev !== null && t < prev - 0.2) wraps++;
          prev = t;
        }
        if (pages[pages.length - 1] !== st.page) pages.push(st.page);
        if (st.cont) anchors.push(st.cont.t);
        await new Promise((r) => setTimeout(r, 20));
      }
      return { min, max, wraps, pages, anchors, playing: f().aud.playing };
    }, ms);

  test('43.99 the loop region: a drag on the strip\'s ruler draws it, its ends snapping to ticks (Alt: free), and puts the playhead at its start; an end is taken and moved, a click there only seeks; played from before it, playback runs in and wraps; from after its end it runs on; Esc removes it; Shift+L loops a multi-selection up to the next onset, or the selected onset\'s bar, and removes a loop it made', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    let st = await fixState(page);
    const ticks = st.pageTicks.filter((p: any) => Number.isFinite(p.t) && p.x !== null);
    expect(ticks.length).toBeGreaterThan(8);
    expect(st.loop).toBeNull();
    expect(st.loopState).toBe('none');
    // Drawn on the ruler, 2 px off two ticks: the ends snap onto them.
    await rulerDrag(page, ticks[2].x + 2, ticks[5].x - 2);
    st = await fixState(page);
    expect(st.loopState).toBe('set');
    expect(st.loop.t0).toBeCloseTo(ticks[2].t, 6); // score ↔ ref: reference seconds are strip seconds
    expect(st.loop.t1).toBeCloseTo(ticks[5].t, 6);
    expect(st.loopSpan.a).toBeCloseTo(ticks[2].t - 0.03, 6); // played a lead before each end
    expect(st.loopSpan.b).toBeCloseTo(ticks[5].t - 0.03, 6);
    expect(st.aud.time).toBeCloseTo(st.loopSpan.a, 3); // drawn: the playhead at its start
    expect(st.multiSel?.length ?? 0).toBe(0); // the ruler is not the marquee
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return f.loopBand && !f.loopBand.growing && f.loopSign && f.loopBracket && f.loopBracket.x1 > f.loopBracket.x0;
    });
    st = await fixState(page);
    expect(st.loopBand.x0).toBeCloseTo(ticks[2].x, 0);
    expect(st.loopSign.x).toBeCloseTo((ticks[2].x + ticks[5].x) / 2, 0);
    await expect(page.locator('.fix-loop-sign')).toBeVisible();
    // Alt: an end lands where it was dropped.
    const mid = (ticks[6].x + ticks[7].x) / 2;
    await rulerDrag(page, st.loopBand.x1, mid, true);
    st = await fixState(page);
    expect(st.loop.t0).toBeCloseTo(ticks[2].t, 6); // the other end stayed
    expect(st.loop.t1).toBeGreaterThan(ticks[6].t + 1e-3);
    expect(st.loop.t1).toBeLessThan(ticks[7].t - 1e-3);
    // Taken again without Alt: onto the tick.
    await rulerDrag(page, st.loopBand.x1, ticks[7].x + 2);
    st = await fixState(page);
    expect(st.loop.t1).toBeCloseTo(ticks[7].t, 6);
    const loop = { ...st.loop };
    const span = st.loopSpan;
    // A click on the ruler seeks and leaves the loop alone.
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    await page.mouse.click(box.x + ticks[1].x + 3, box.y + 5);
    st = await fixState(page);
    expect(st.lastStripSeek.t).toBeGreaterThan(ticks[1].t);
    expect(st.loop).toEqual(loop);
    // Space from before the loop: playback runs into it, then wraps and stays in it.
    const from = Math.max(0, span.a - 0.4);
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), from);
    await page.keyboard.press('Space');
    const len = span.b - span.a;
    let w = await watchPlay(page, (0.4 + len * 2.3 + 0.3) * 1000);
    expect(w.playing).toBe(true);
    expect(w.min).toBeLessThan(span.a - 0.1); // it did not jump to the start
    expect(w.max).toBeLessThan(span.b + 0.02);
    expect(w.wraps).toBeGreaterThanOrEqual(2);
    // A seek past the loop plays on; the loop stays.
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), span.b + 0.3);
    w = await watchPlay(page, 700);
    expect(w.wraps).toBe(0);
    expect(w.max).toBeGreaterThan(span.b + 0.8);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // Space from after the end: it runs on.
    await page.keyboard.press('Space');
    w = await watchPlay(page, 500);
    expect(w.min).toBeGreaterThan(span.b);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    st = await fixState(page);
    expect(st.loop).toEqual(loop);
    // Esc removes it; fix mode stays open.
    await page.keyboard.press('Escape');
    st = await fixState(page);
    expect(st.active).toBe(true);
    expect(st.loop).toBeNull();
    await page.waitForFunction(() => (window as any)._listenTest.fix.loopBand === null);
    await expect(page.locator('.fix-loop-sign')).toBeHidden();
    // Shift+L on a multi-selection (Shift+clicks): its onsets up to the next one.
    await page.keyboard.down('Shift');
    await page.mouse.click(box.x + ticks[3].x, box.y + box.height / 2);
    await page.mouse.click(box.x + ticks[4].x, box.y + box.height / 2);
    await page.keyboard.up('Shift');
    st = await fixState(page);
    expect(st.multiSel.length).toBe(2);
    await page.keyboard.press('Shift+L');
    st = await fixState(page);
    expect(st.loopState).toBe('set');
    expect(st.loop.t0).toBeCloseTo(ticks[3].t, 6);
    expect(st.loop.t1).toBeCloseTo(ticks[5].t, 6);
    expect(st.aud.time).toBeCloseTo(st.loopSpan.a, 3); // made: the playhead at its start
    // Shift+L again on the loop it made: the loop goes.
    await page.keyboard.press('Shift+L');
    st = await fixState(page);
    expect(st.loop).toBeNull();
    await page.keyboard.press('Shift+L');
    st = await fixState(page);
    expect(st.loop).not.toBeNull();
    // Esc: the loop first, then the multi-selection.
    await page.keyboard.press('Escape');
    st = await fixState(page);
    expect(st.loop).toBeNull();
    expect(st.multiSel.length).toBe(2);
    await page.keyboard.press('Escape');
    st = await fixState(page);
    expect(st.multiSel.length).toBe(0);
    expect(st.active).toBe(true);
    // Shift+L with one onset selected: its bar, from a tick to a tick.
    await page.mouse.click(box.x + ticks[4].x, box.y + box.height / 2);
    st = await fixState(page);
    const selT = st.pageTicks.find((p: any) => p.ix === st.selGroup).t;
    await page.keyboard.press('Shift+L');
    st = await fixState(page);
    expect(st.loop.t0).toBeLessThanOrEqual(selT + 1e-6);
    expect(st.loop.t1).toBeGreaterThan(selT);
    const times = st.pageTicks.map((p: any) => p.t);
    expect(times.some((t: number) => Math.abs(t - st.loop.t0) < 1e-6)).toBe(true);
    expect(st.lastAnnounce).toMatch(/^Loop bar \d+\.$/);
    const bar = { ...st.loop };
    // An onset outside it: Shift+L makes a new loop, that onset's bar.
    const out = ticks.find((p: any) => p.t >= bar.t1 + 1e-6)!;
    await page.mouse.click(box.x + out.x, box.y + box.height / 2);
    await page.keyboard.press('Shift+L');
    st = await fixState(page);
    expect(st.loop.t0).toBeGreaterThanOrEqual(bar.t1 - 1e-6);
    expect(st.loop.t0).toBeLessThanOrEqual(out.t + 1e-6);
    expect(st.loop.t1).toBeGreaterThan(out.t);
    // The sign at its foot removes it.
    await page.waitForFunction(() => (window as any)._listenTest.fix.loopSign !== null);
    await page.locator('.fix-loop-sign').click();
    st = await fixState(page);
    expect(st.loop).toBeNull();
  });

  test('43.104 L as in the listening view: the first L starts playback and a loop grows from the playhead (not handed to the audition, drawn without an end), a seek forward keeps its start, the second L sets it and jumps to its start, and it wraps; the third L removes it and playback carries on; a seek to before a growing loop\'s start removes it; the transport\'s loop button is shown and does the same', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    let st = await fixState(page);
    const ticks = st.pageTicks.filter((p: any) => Number.isFinite(p.t) && p.x !== null);
    // Paused, with an onset selected: plain L grows a loop (it does not loop the selection).
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    await page.mouse.click(box.x + ticks[2].x, box.y + box.height / 2);
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), ticks[2].t);
    await page.keyboard.press('l');
    st = await fixState(page);
    expect(st.aud.playing).toBe(true);
    expect(st.loopState).toBe('growing');
    expect(st.loopSpan).toBeNull(); // the audition does not wrap a growing loop
    await expect(page.locator('#loop-btn')).toHaveAttribute('data-state', 'growing');
    await page.waitForFunction(
      (t) => {
        const f = (window as any)._listenTest.fix;
        return f.loop && f.loop.t1 > t + 0.6 && f.loopBand?.growing && f.loopSign?.growing;
      },
      ticks[2].t,
    );
    st = await fixState(page);
    const start = st.loop.t0;
    expect(start).toBeCloseTo(ticks[2].t, 1);
    expect(st.loopSpan).toBeNull();
    // A seek forward: the start stays, the end follows.
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), start + 1.5);
    st = await fixState(page);
    expect(st.loop.t0).toBeCloseTo(start, 6);
    expect(st.loop.t1).toBeGreaterThan(start + 1.4);
    // The second L: set, and back to its start.
    await page.keyboard.press('l');
    st = await fixState(page);
    expect(st.loopState).toBe('set');
    expect(st.loop.t0).toBeCloseTo(start, 6);
    expect(st.loopSpan).not.toBeNull();
    const span = st.loopSpan;
    expect(st.aud.time).toBeLessThan(span.a + 0.2);
    await expect(page.locator('#loop-btn')).toHaveAttribute('data-state', 'set');
    const w = await watchPlay(page, ((span.b - span.a) * 1.3 + 0.3) * 1000);
    expect(w.wraps).toBeGreaterThanOrEqual(1);
    expect(w.max).toBeLessThan(span.b + 0.02);
    // The third L: removed, playback carries on.
    await page.keyboard.press('l');
    st = await fixState(page);
    expect(st.loop).toBeNull();
    expect(st.loopState).toBe('none');
    expect(st.aud.playing).toBe(true);
    // Growing, a seek to before its start removes it.
    await page.keyboard.press('l');
    await page.waitForFunction(() => (window as any)._listenTest.fix.loop !== null);
    st = await fixState(page);
    const s2 = st.loop.t0;
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), Math.max(0, s2 - 0.5));
    st = await fixState(page);
    expect(st.loop).toBeNull();
    expect(st.loopState).toBe('none');
    // The transport's loop button, shown in correction too, is L.
    await expect(page.locator('#loop-btn')).toBeVisible();
    await page.locator('#loop-btn').click();
    st = await fixState(page);
    expect(st.loopState).toBe('growing');
    await page.waitForTimeout(500);
    await page.locator('#loop-btn').click();
    st = await fixState(page);
    expect(st.loopState).toBe('set');
    await page.locator('#loop-btn').click();
    st = await fixState(page);
    expect(st.loopState).toBe('none');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.100 a loop across a page end in the page view: following, the page turns on into it and back at the wrap; with Auto-page off or a held playback the page stays and playback loops past the page end, with no run-on veil; a fix inside the loop replays as the loop, from its start', async ({
    page,
  }) => {
    await gotoFixMode(page);
    await installWorkerStub(page);
    await enterFix(page);
    await waitLoopReady(page);
    let st = await fixState(page);
    expect(st.pageCount).toBeGreaterThan(1);
    const endT = st.pageWindow.endT;
    await page.evaluate((e) => (window as any)._listenTest.fixCtl.setLoop(e - 1.4, e + 1.2), endT);
    st = await fixState(page);
    const span = st.loopSpan;
    const len = span.b - span.a;
    // Following: on to page 2 and back to page 1 at the wrap.
    await page.keyboard.press('Space');
    let w = await watchPlay(page, (len * 1.6) * 1000);
    expect(w.pages.slice(0, 3)).toEqual([1, 2, 1]);
    expect(w.min).toBeGreaterThan(span.a - 0.02);
    expect(w.max).toBeGreaterThan(endT + 0.8);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.keyboard.press('Home'); // back to page 1, its first onset (outside the loop)
    await page.waitForFunction(() => (window as any)._listenTest.fix.page === 1);
    // Auto-page off: the page will not turn, yet nothing stops at its end.
    await page.click('#fix-auto-page');
    await page.waitForFunction(() => (window as any)._listenTest.fix.loopBand !== null);
    st = await fixState(page);
    expect(st.pageOnly).toBe(true);
    expect(st.runOnBand).toBeNull(); // the loop runs across the page end
    // From the loop's start (played from before it, it would run in first).
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), span.a);
    await page.keyboard.press('Space');
    w = await watchPlay(page, (len * 2.2) * 1000);
    expect(w.pages).toEqual([1]);
    expect(w.playing).toBe(true);
    expect(w.max).toBeGreaterThan(span.b - 0.1);
    expect(w.wraps).toBeGreaterThanOrEqual(1);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.click('#fix-auto-page');
    // A tick press holds the playback: the page stays, the loop goes round.
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), span.a);
    await page.keyboard.press('Space');
    await page.waitForFunction((t) => (window as any)._listenTest.fix.aud.time > t, span.a + 0.4);
    st = await fixState(page);
    const box = (await page.locator('.fix-ticks').boundingBox())!;
    await page.mouse.click(box.x + st.selTickX, box.y + box.height / 2);
    st = await fixState(page);
    expect(st.playHeld).toBe(true);
    const sel = st.selGroup;
    w = await watchPlay(page, (len * 1.5) * 1000);
    expect(w.pages).toEqual([1]);
    expect(w.playing).toBe(true);
    expect(w.wraps).toBeGreaterThanOrEqual(1);
    st = await fixState(page);
    expect(st.selGroup).toBe(sel);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // A fix inside the loop, paused: its replay is the loop, from the start.
    const inLoop = st.pageTicks.find((p: any) => p.t > span.a + 0.2 && p.t < endT - 0.1);
    await page.mouse.click(box.x + inLoop.x, box.y + box.height / 2);
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), 0.5);
    await page.keyboard.press('Shift+ArrowRight'); // a nudge: a real fix (an approve replays nothing)
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (window as any)._listenTest.fix.aud.playing, undefined, { timeout: 5_000 });
    st = await fixState(page);
    expect(st.aud.time).toBeGreaterThan(span.a - 0.02);
    expect(st.aud.time).toBeLessThan(span.a + 0.4);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
  });

  test('43.101 a loop in the continuous view: one that fits is brought into view once and the view then stands still through the wraps, in both follow modes; one wider than the view is followed and glided back at the wrap; held (Auto-page off), playback loops past the view\'s right edge', async ({
    page,
  }) => {
    await enterContinuous(page);
    await viewSettled(page);
    let st = await fixState(page);
    const v = st.cont.view;
    const span0 = v.t1 - v.t0;
    // Fits: 30 % of the view, placed just beyond it.
    await page.evaluate(([a, b]) => (window as any)._listenTest.fixCtl.setLoop(a, b), [v.t1 + 1, v.t1 + 1 + 0.3 * span0]);
    st = await fixState(page);
    let span = st.loopSpan;
    await page.keyboard.press('Space');
    await page.waitForFunction(() => (window as any)._listenTest.fix.loopPin !== null);
    await viewSettled(page);
    st = await fixState(page);
    const pinned = st.cont.t;
    expect(st.cont.view.t0).toBeLessThan(span.a);
    expect(st.cont.view.t1).toBeGreaterThan(span.b);
    let w = await watchPlay(page, ((span.b - span.a) * 2.2) * 1000);
    expect(w.wraps).toBeGreaterThanOrEqual(2);
    expect(Math.max(...w.anchors) - Math.min(...w.anchors)).toBeLessThan(1e-6);
    expect(w.anchors[0]).toBeCloseTo(pinned, 6);
    // Follow: Page keeps it still as well.
    await page.selectOption('#fix-cont-follow', 'page');
    w = await watchPlay(page, ((span.b - span.a) * 1.3) * 1000);
    expect(w.wraps).toBeGreaterThanOrEqual(1);
    expect(Math.max(...w.anchors) - Math.min(...w.anchors)).toBeLessThan(1e-6);
    await page.selectOption('#fix-cont-follow', 'scroll');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // Wider than the view: followed, and back in view after the wrap.
    st = await fixState(page);
    const v2 = st.cont.view;
    const wide = 1.6 * (v2.t1 - v2.t0);
    await page.evaluate(([a, b]) => (window as any)._listenTest.fixCtl.setLoop(a, b), [v2.t0 + 0.5, v2.t0 + 0.5 + wide]);
    st = await fixState(page);
    span = st.loopSpan;
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), span.b - 1.2);
    await page.keyboard.press('Space');
    await page.waitForFunction((a) => {
      const f = (window as any)._listenTest.fix;
      return f.aud.time < a + 0.6 && f.aud.time >= a - 0.02;
    }, span.a, { timeout: 10_000 });
    await page.waitForTimeout(600); // the glide back (320 ms) lands
    st = await fixState(page);
    expect(st.aud.time).toBeGreaterThan(st.cont.view.t0);
    expect(st.aud.time).toBeLessThan(st.cont.view.t1);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // Auto-page off: the view stays, and the loop plays on past its right edge.
    await page.click('#fix-auto-page');
    st = await fixState(page);
    const held = st.cont.view;
    expect(span.b).toBeGreaterThan(held.t1 + 0.5);
    await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), held.t1 - 0.4);
    await page.keyboard.press('Space');
    w = await watchPlay(page, 1500);
    expect(w.playing).toBe(true);
    expect(w.max).toBeGreaterThan(held.t1 + 0.8);
    st = await fixState(page);
    expect(st.cont.view.t0).toBeCloseTo(held.t0, 6);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.click('#fix-auto-page');
  });

  test('43.105 a loop at the start of the piece, the score magnified past the strip: the active notes stay in the score pane, clear of the sticky clef column, in both follow modes and after the wrap', async ({
    page,
  }) => {
    await enterContinuous(page);
    await page.selectOption('#fix-score-zoom', '200');
    await page.selectOption('#fix-cont-zoom', '20');
    await viewSettled(page);
    const first = (await fixState(page)).pageTicks.find((p: any) => Number.isFinite(p.t)).t;
    // One short enough to be held in view, and one wider than it.
    for (const len of [1.2, 6]) {
      for (const follow of ['scroll', 'page']) {
        await page.selectOption('#fix-cont-follow', follow);
        await page.evaluate(([a, b]) => (window as any)._listenTest.fixCtl.setLoop(a, b), [Math.max(0, first - 0.3), first + len]);
        const span = (await fixState(page)).loopSpan;
        await page.keyboard.press('Space');
        // Twice round: each time, once the view has landed, at the first onset.
        for (let pass = 0; pass < 2; pass++) {
          await page.waitForFunction(
            (t) => {
              const f = (window as any)._listenTest.fix;
              return f.aud.time > t + 0.4 && f.aud.time < t + 1 && !f.cont.gliding;
            },
            first,
            { timeout: 15_000 },
          );
          const at = await page.evaluate(() => {
            const pane = document.querySelector('.fix-score-scroll')!.getBoundingClientRect();
            const col = document.querySelector<HTMLElement>('.fix-score-labels');
            const left = col && !col.hidden ? col.getBoundingClientRect().right : pane.left;
            const notes = [...document.querySelectorAll('.fix-note-sel')].map((e) => e.getBoundingClientRect());
            return {
              n: notes.length,
              clear: Math.min(...notes.map((r) => (r.width ? r.left - left : -1e4))),
              inside: Math.min(...notes.map((r) => (r.width ? pane.right - r.right : -1e4))),
            };
          });
          const what = `${len} s past the first onset, follow ${follow}, pass ${pass + 1}`;
          expect(at.n, what).toBeGreaterThan(0);
          expect(at.clear, `${what}: right of the column`).toBeGreaterThanOrEqual(0);
          expect(at.inside, `${what}: left of the pane's edge`).toBeGreaterThanOrEqual(0);
          // On to just before the end, for the wrap.
          if (pass === 0) {
            await page.evaluate((t) => (window as any)._listenTest.fixCtl.seek(t), span.b - 0.15);
            await page.waitForFunction((t) => (window as any)._listenTest.fix.aud.time < t, first + 0.4);
          }
        }
        await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
      }
    }
  });
});

// Score-less correction (plan 2026-11-03, B1): the same alignment without its
// score; the ticks are the reference recording's detected onsets, which the
// stub supplies — every 0.5 s from 2.0 s, so 16 to a page of ~8 s.
const REF_ONSETS = Array.from({ length: 120 }, (_, k) => 2 + k * 0.5);

async function gotoScoreless(
  page: Page,
  errors: string[],
  {
    patch,
    extraParams = '',
    stub,
  }: { patch?: (json: any) => void; extraParams?: string; stub?: Parameters<typeof installWorkerStub>[1] } = {},
) {
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await gotoFixMode(page, patch, 'alignment-noscore.json', extraParams);
  await installWorkerStub(page, stub ?? { refOnsets: { peaks: REF_ONSETS } });
}

test.describe('43: score-less correction (B1)', () => {
  test('43.63 a score-less alignment opens on its recordings alone: no step 1, ticks at the reference onsets projected through the target grid, time pages, no score pane, a MIDI-free engine', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await page.click('#fix-chooser-open');
    await page.waitForSelector('.fix-chooser');
    await expect(page.locator('#fix-chooser-open-ref')).toHaveCount(0);
    await expect(page.locator('#fix-chooser-skip')).toHaveCount(0);
    await expect(page.locator('.fix-chooser-step h3')).toHaveText([
      `Recordings against the reference (${REF_ROW})`,
    ]);
    await expect(
      page.locator(`.fix-chooser-row[data-file="${TARGET_ROW}"] .fix-chooser-go`),
    ).toBeEnabled();
    await page.click('.fix-chooser-close');
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    const st = await fixState(page);
    expect(st.scoreless).toBe(true);
    expect(st.mode).toBe('audio');
    expect(st.refOnsetCount).toBe(REF_ONSETS.length);
    expect(st.groupCount).toBe(REF_ONSETS.length);
    expect(st.pageCount).toBe(8);
    expect(st.page).toBe(1);
    await expect(page.locator('.fix-page-label')).toHaveText('0:02.0–0:09.5 ·  / 8');
    await expect(page.locator('#fix-page-input')).toHaveValue('1');
    // Every tick is its reference onset, projected through the target's grid.
    expect(st.pageTicks).toHaveLength(16);
    for (const pt of st.pageTicks) {
      expect(pt.refT).toBeCloseTo(REF_ONSETS[pt.eventIx], 9);
      expect(pt.t).toBeCloseTo(await projectInPage(page, pt.refT), 6);
    }
    // No score: the reference pane (B2) holds the score's slot, its zoom is
    // gone, and the nav box is "Pages".
    await expect(page.locator('.fix-score-scroll')).toBeHidden();
    await expect(page.locator('.fix-ref-wave')).toBeVisible();
    await expect(page.locator('#fix-score-zoom')).toHaveCount(0);
    await expect(page.locator('#fix-section')).toHaveCount(0); // no MEI, no sections
    await expect(page.locator('#fix-fs-score legend')).toContainText('Pages');
    // The engine began without MIDI and was asked for the reference onsets once.
    const posted = await page.evaluate(() => (window as any).__fixStub.posted);
    expect(posted.find((p: any) => p.type === 'fix_begin').hasMidi).toBe(false);
    expect(posted.filter((p: any) => p.type === 'fix_ref_onsets')).toHaveLength(1);
    // The audition holds the recording alone (no synth in the right ear).
    expect(st.aud.duration).toBeGreaterThan(270);
    // Page turns walk reference time.
    await page.click('#skip-end');
    await expect(page.locator('.fix-page-label')).toHaveText('0:10.0–0:17.5 ·  / 8');
    await expect(page.locator('#fix-page-input')).toHaveValue('2');
    // The page field and End / Home walk it too (time-window pages).
    await page.fill('#fix-page-input', '5');
    await page.press('#fix-page-input', 'Enter');
    await expect(page.locator('#fix-page-input')).toHaveValue('5');
    expect((await fixState(page)).page).toBe(5);
    await page.keyboard.press('End');
    await expect(page.locator('#fix-page-input')).toHaveValue('8');
    await page.keyboard.press('Home');
    await expect(page.locator('#fix-page-input')).toHaveValue('1');
    await expect(page.locator('.fix-page-label')).toHaveText('0:02.0–0:09.5 ·  / 8');
    expect(errors).toEqual([]);
  });

  test('43.64 a score-less drag lays an anchor keyed by the reference onset, with no score fields; undo and redo restore the grid exactly', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const before = await gridSnapshot(page);
    const pre = await fixState(page);
    expect(pre.selRefT).toBeCloseTo(REF_ONSETS[2], 9);
    await dragSelectedTick(page, 30);
    const st = await fixState(page);
    expect(st.chipState, st.chipText ?? '').not.toBe('error');
    expect(st.lastCommit).toMatchObject({ kind: 'drag', file: TARGET_ROW });
    expect(st.gridAnchors).toHaveLength(1);
    const a = st.gridAnchors[0];
    expect(a.refT).toBeCloseTo(REF_ONSETS[2], 9);
    expect(a.t - pre.selT).toBeCloseTo(30 / pre.stripPps, 1);
    // A tick index means nothing outside this session's onset detection.
    expect('i' in a).toBe(false);
    expect('q' in a).toBe(false);
    const hdr = await page.evaluate(
      () => (window as any)._listenTest.session.loadedAlignmentJSON.header.corrections,
    );
    expect(hdr.audio[TARGET_ROW].anchors).toHaveLength(1);
    expect(hdr.audio[TARGET_ROW].anchors[0]).toMatchObject({ refT: a.refT, t: a.t, kind: 'drag' });
    expect((await gridSnapshot(page)).checksum).not.toBe(before.checksum);
    await expect(page.locator('#undo-btn')).toContainText(`alignment anchor (${TARGET_ROW})`);
    await page.click('#undo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 0);
    expect((await gridSnapshot(page)).checksum).toBe(before.checksum);
    await page.click('#redo-btn');
    await page.waitForFunction(() => (window as any)._listenTest.fix.gridAnchors.length === 1);
    expect((await fixState(page)).selRefT).toBeCloseTo(REF_ONSETS[2], 9);
    expect(errors).toEqual([]);
  });

  test('43.65 score-less ticks follow the snap toggle, and an anchor laid on a detected onset stays on its tick as a perceived attack — a second drag there moves the same anchor', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await dragSelectedTick(page, 30);
    const laid = (await fixState(page)).gridAnchors[0];
    await page.click('#fix-snap-target-perceived');
    const st = await fixState(page);
    expect(st.snapTarget).toBe('perceived');
    // The ticks moved to the perceived attacks (the stub's peaks − 30 ms) …
    const t0 = st.pageTicks[0];
    expect(t0.refT).toBeCloseTo(REF_ONSETS[0] - 0.03, 9);
    expect(t0.t).toBeCloseTo(await projectInPage(page, t0.refT), 6);
    // … and the anchor, laid at the peak, is still its tick's: not a free stem.
    expect(st.pageTicks[2].anchored).toBe(true);
    expect(st.freeAnchorsDrawn).toBe(0);
    // A second drag on that tick moves the SAME anchor, under its stored key.
    await dragSelectedTick(page, 20);
    const after = await fixState(page);
    expect(after.gridAnchors).toHaveLength(1);
    expect(after.gridAnchors[0].refT).toBeCloseTo(laid.refT, 9);
    expect(after.gridAnchors[0].t).toBeGreaterThan(laid.t);
    expect(errors).toEqual([]);
  });

  test('43.66 re-entry on the same reference takes its onsets from the cache: no second detection, the anchors carried over', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.click('#fix-auto-replay');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await dragSelectedTick(page, 30);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFixOn(page, TARGET_ROW);
    const st = await fixState(page);
    expect(st.groupCount).toBe(REF_ONSETS.length);
    expect(st.gridAnchors).toHaveLength(1);
    expect(st.pageTicks[0].anchored).toBe(true);
    const posted = await page.evaluate(() => (window as any).__fixStub.posted);
    expect(posted.filter((p: any) => p.type === 'fix_ref_onsets')).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('43.67 the reference pane holds the reference lanes over a fixed reference window, a tick and a connector per page onset; lanes are asked for both recordings, and switching every reference lane off closes the pane', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    // Lanes for both recordings: the strip's (the target) and the pane's.
    const posted = await page.evaluate(() => (window as any).__fixStub.posted);
    expect(
      posted.filter((p: any) => p.type === 'fix_lanes').map((p: any) => p.which),
    ).toEqual(['target', 'ref']);
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks, { which: 'target' }), REF_ONSETS);
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks, { which: 'ref' }), REF_ONSETS);
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return f.refLanes && !f.refLanesPending && f.lanes;
    });
    let st = await fixState(page);
    expect(st.refLanes.melFrames).toBeGreaterThan(0);
    expect(st.refLaneOn).toEqual({ wave: true, spec: true, onset: true });
    // Each pane is named on its frame.
    await expect(page.locator('.fix-pane-tab')).toHaveText([
      `Reference · ${REF_ROW}`,
      `Recording · ${TARGET_ROW}`,
    ]);
    // The strip's proportions: waveform and spectrogram alike, onsets smaller.
    expect(Math.abs(st.refLaneHeights.wave - st.refLaneHeights.spec)).toBeLessThanOrEqual(1);
    expect(st.refLaneHeights.onset).toBeLessThan(st.refLaneHeights.wave);
    // Page 1's reference onsets (2.0–9.5 s) padded by STRIP_PAD_SEC either side.
    expect(st.refWindow.t0).toBeCloseTo(0.5, 9);
    expect(st.refWindow.t1).toBeCloseTo(11.0, 9);
    // Every lane painted; one tick and one connector per onset on the page.
    const painted = await page.evaluate(() =>
      ['.fix-ref-wave', '.fix-ref-spec', '.fix-ref-onset'].map((sel) => {
        const c = document.querySelector(sel) as HTMLCanvasElement;
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 10) n++;
        return n;
      }),
    );
    for (const n of painted) expect(n).toBeGreaterThan(100);
    expect(st.refTicksDrawn).toBe(16);
    await expect(page.locator('.fix-connectors polyline')).toHaveCount(16);
    // A connector starts at its reference tick: refT through the pane's window.
    const want = await page.evaluate(({ t0, t1, refT }) => {
      const pane = document.querySelector('.fix-ref')!;
      const x0 = pane.getBoundingClientRect().x - document.getElementById('fix-mode')!.getBoundingClientRect().x;
      return x0 + ((refT - t0) * pane.clientWidth) / (t1 - t0);
    }, { ...st.refWindow, refT: REF_ONSETS[st.selEventIx] });
    expect(st.selXScore).toBeCloseTo(want, 3);
    // All three reference lanes off: the pane closes and the strip takes the height.
    const stripH = st.laneHeights.strip;
    for (const k of ['wave', 'spec', 'onset']) await page.click(`#fix-ref-lane-${k}`);
    await expect(page.locator('#fix-mode')).toHaveClass(/fix-ref-off/);
    await expect(page.locator('.fix-score')).toBeHidden();
    await expect(page.locator('.fix-connectors polyline')).toHaveCount(0);
    st = await fixState(page);
    expect(st.refTicksDrawn).toBe(0);
    expect(st.laneHeights.strip).toBeGreaterThan(stripH * 1.5);
    // One back on: the pane returns with its ticks.
    await page.click('#fix-ref-lane-spec');
    await expect(page.locator('.fix-score')).toBeVisible();
    await page.waitForFunction(() => (window as any)._listenTest.fix.refTicksDrawn === 16);
    expect(errors).toEqual([]);
  });

  test('43.68 on the reference pane a click on a tick selects its onset, a click between ticks seeks the recording to the projected time, and the reference playhead sits at the inverse projection of the audition position', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const st = await fixState(page);
    const box = (await page.locator('.fix-ref-ticks').boundingBox())!;
    // The pane maps through its clientWidth (whole pixels), as the code does.
    const paneW = await page.evaluate(() => document.querySelector('.fix-ref')!.clientWidth);
    const xOf = (refT: number) =>
      ((refT - st.refWindow.t0) * paneW) / (st.refWindow.t1 - st.refWindow.t0);
    // A tick, hit off-centre within the hit radius.
    await page.mouse.click(box.x + xOf(REF_ONSETS[3]) + 3, box.y + 30);
    expect((await fixState(page)).selEventIx).toBe(3);
    // Between two ticks (4.5 and 5.0 s): a seek, not a selection.
    await page.mouse.click(box.x + xOf(4.75), box.y + 30);
    let s = await fixState(page);
    expect(s.selEventIx).toBe(3);
    expect(Math.abs(s.lastRefSeek.refT - 4.75)).toBeLessThan(0.02); // a pixel's worth
    expect(s.lastRefSeek.t).toBeCloseTo(await projectInPage(page, s.lastRefSeek.refT), 6);
    // The playhead follows the seek: the target time mapped back is the
    // clicked reference time (a round trip), and the inverse in-page agrees.
    await page.waitForFunction(() => {
      const f = (window as any)._listenTest.fix;
      return f.refPlayhead && Math.abs(f.refPlayhead.t - f.lastRefSeek.t) < 1e-9;
    });
    s = await fixState(page);
    expect(s.refPlayhead.refT).toBeCloseTo(s.lastRefSeek.refT, 6);
    const inverse = await page.evaluate(
      ({ t, REF, TGT }) => {
        const g = (window as any)._listenTest.session.alignmentGrids;
        const rg: number[] = g[REF];
        const tg: number[] = g[TGT];
        let k = tg.findIndex((v) => v >= t);
        if (k <= 0) k = 1;
        return rg[k - 1] + ((t - tg[k - 1]) / (tg[k] - tg[k - 1])) * (rg[k] - rg[k - 1]);
      },
      { t: s.refPlayhead.t, REF: REF_ROW, TGT: TARGET_ROW },
    );
    expect(s.refPlayhead.refT).toBeCloseTo(inverse, 9);
    expect(s.refPlayhead.x).toBeCloseTo(xOf(inverse), 3);
    // A plain click on the recording's strip, between two ticks, jumps the
    // playhead there too (and still deselects; a drag would draw a marquee).
    const [p4, p5] = [s.pageTicks[4], s.pageTicks[5]];
    const strip = (await page.locator('.fix-ticks').boundingBox())!;
    await page.mouse.click(strip.x + (p4.x + p5.x) / 2, strip.y + strip.height / 2);
    s = await fixState(page);
    expect(Math.abs(s.lastStripSeek.t - (p4.t + p5.t) / 2)).toBeLessThan(0.01);
    expect(s.aud.time).toBeCloseTo(s.lastStripSeek.t, 3);
    expect(s.multiSel).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('43.69 the right ear is the reference warped by the stretch worklet: level-matched to the recording, named as such, and handed the new grid after every fix', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    let st = await fixState(page);
    const w = st.aud.warp;
    expect(w).not.toBeNull();
    expect(w.levels.rec).toBeGreaterThan(0);
    expect(w.levels.ref).toBeGreaterThan(0);
    expect(w.gain).toBeCloseTo(Math.min(w.levels.peakGain, w.levels.rec / w.levels.ref), 9);
    await expect(page.locator('#playpause')).toHaveAttribute('title', /right ear: the reference, warped to this recording/);
    await expect(page.locator('.fix-balance')).toHaveAttribute('title', /right ear: the reference, warped to this recording/);
    // A fix moves the recording's grid; the worklet gets the new one.
    const before = w.gridPosts;
    await page.click('#fix-auto-replay');
    await dragSelectedTick(page, 30);
    st = await fixState(page);
    expect(st.aud.warp.gridPosts).toBeGreaterThan(before);
    expect(errors).toEqual([]);
  });

  /** Pane x of a reference time, through the page's reference window. */
  const refX = async (page: Page, refT: number) => {
    const st = await fixState(page);
    const paneW = await page.evaluate(() => document.querySelector('.fix-ref')!.clientWidth);
    return ((refT - st.refWindow.t0) * paneW) / (st.refWindow.t1 - st.refWindow.t0);
  };
  /** The time of the onset-curve frame nearest t (the stub's frames: hop 512,
   *  first centre at 512 / 22050). */
  const frameTime = (t: number) => {
    const t0 = 1024 / 2 / 22050;
    return Math.round(((t - t0) * 22050) / 512) * (512 / 22050) + t0;
  };

  test('43.70 a tick can be added on the reference where none was detected: Shift+click with the Magnet lands on the onset curve’s nearest peak; it is saved, undoable, removable with Delete, and there on re-entry', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    // The reference's onset curve: the detected onsets, plus a weak spike at
    // 4.78 s that the detector did not take (no tick there).
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks, { which: 'ref' }), [...REF_ONSETS, 4.78]);
    await page.waitForFunction(() => !!(window as any)._listenTest.fix.refLanes);
    await expect(page.locator('#fix-ref-click-seek')).toBeChecked();
    const box = (await page.locator('.fix-ref-ticks').boundingBox())!;
    const y = box.y + 40;
    // Shift+click at 4.75 s, Magnet on: the tick lands on the curve's peak.
    await page.keyboard.down('Shift');
    await page.mouse.click(box.x + (await refX(page, 4.75)), y);
    await page.keyboard.up('Shift');
    let st = await fixState(page);
    const peakT = frameTime(4.78);
    expect(st.groupCount).toBe(REF_ONSETS.length + 1);
    expect(st.addedRefTicks).toHaveLength(1);
    expect(st.addedRefTicks[0]).toBeCloseTo(peakT, 6);
    expect(st.selRefT).toBeCloseTo(peakT, 6);
    expect(st.pageTicks.filter((p: any) => p.added)).toHaveLength(1);
    const saved = await page.evaluate(
      () => (window as any)._listenTest.session.loadedAlignmentJSON.header.corrections.refTicks,
    );
    expect(saved[0]).toBeCloseTo(peakT, 6);
    // Undo takes it out, redo puts it back.
    await page.click('#undo-btn');
    expect((await fixState(page)).groupCount).toBe(REF_ONSETS.length);
    await page.click('#redo-btn');
    st = await fixState(page);
    expect(st.groupCount).toBe(REF_ONSETS.length + 1);
    expect(st.selRefT).toBeCloseTo(peakT, 6);
    // Delete removes an added tick that holds no anchor; a detected one is
    // only ever unanchored.
    await page.keyboard.press('Delete');
    st = await fixState(page);
    expect(st.groupCount).toBe(REF_ONSETS.length);
    expect(st.addedRefTicks).toEqual([]);
    await page.click('#undo-btn'); // the removal undone: the tick is back
    expect((await fixState(page)).groupCount).toBe(REF_ONSETS.length + 1);
    // Saved with the alignment, it is a tick again on re-entry.
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await enterFixOn(page, TARGET_ROW);
    st = await fixState(page);
    expect(st.groupCount).toBe(REF_ONSETS.length + 1);
    expect(st.pageTicks.filter((p: any) => p.added).map((p: any) => p.refT)[0]).toBeCloseTo(peakT, 6);
    expect(errors).toEqual([]);
  });

  test('43.72 a drag on the reference pane draws a marquee that selects the ticks it spans — no seek, no tick added, in either click mode — and a plain click still seeks', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    const box = (await page.locator('.fix-ref-ticks').boundingBox())!;
    const y = box.y + 60;
    // Between onsets 2/3 (3.0/3.5 s) and 6/7 (5.0/5.5 s): ticks 3–6 inside.
    const drag = async (fromT: number, toT: number) => {
      await page.mouse.move(box.x + (await refX(page, fromT)), y);
      await page.mouse.down();
      await page.mouse.move(box.x + (await refX(page, (fromT + toT) / 2)), y, { steps: 3 });
      await page.mouse.move(box.x + (await refX(page, toT)), y, { steps: 3 });
      await page.mouse.up();
    };
    const evOf = async () => {
      const st = await fixState(page);
      return st.multiSel.map((ix: number) => st.pageTicks.find((p: any) => p.ix === ix).eventIx);
    };
    await drag(3.25, 5.25);
    let st = await fixState(page);
    expect(await evOf()).toEqual([3, 4, 5, 6]);
    expect(st.lastRefSeek).toBeNull();
    expect(st.groupCount).toBe(REF_ONSETS.length);
    // In "Click to add" mode a drag still selects, and adds nothing.
    await page.click('#fix-ref-click-add');
    await drag(5.75, 4.25); // right to left
    st = await fixState(page);
    expect(await evOf()).toEqual([5, 6, 7]);
    expect(st.groupCount).toBe(REF_ONSETS.length);
    // Back to seeking: a plain click seeks again (the swallowed click is spent).
    await page.click('#fix-ref-click-seek');
    await page.mouse.click(box.x + (await refX(page, 6.25)), y);
    st = await fixState(page);
    expect(Math.abs(st.lastRefSeek.refT - 6.25)).toBeLessThan(0.02);
    expect(errors).toEqual([]);
  });

  test('43.71 “Click to add” makes a plain click add; without the Magnet a tick lands where clicked; a click crowding a tick selects it; the guide shows where a click would land', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.evaluate((peaks) => (window as any).__fixStub.sendLanes(peaks, { which: 'ref' }), [...REF_ONSETS, 6.78]);
    await page.waitForFunction(() => !!(window as any)._listenTest.fix.refLanes);
    const box = (await page.locator('.fix-ref-ticks').boundingBox())!;
    const y = box.y + 40;
    // Seek mode: no guide, and a plain click seeks.
    await page.mouse.move(box.x + (await refX(page, 6.75)), y);
    expect((await fixState(page)).refGuide).toBeNull();
    // Shift shows the guide: slanting to the curve's peak with the Magnet on.
    await page.keyboard.down('Shift');
    let st = await fixState(page);
    expect(st.refGuide.snapped).toBe(true);
    expect(st.refGuide.refT).toBeCloseTo(frameTime(6.78), 6);
    expect(Math.abs(st.refGuide.xs - st.refGuide.x)).toBeGreaterThan(0.5);
    await page.keyboard.up('Shift');
    expect((await fixState(page)).refGuide).toBeNull();
    // Click to add, Magnet off: a plain click adds where clicked, the guide straight.
    await page.click('#fix-ref-click-add');
    await page.click('#fix-snap-onsets');
    await page.mouse.move(box.x + (await refX(page, 6.75)), y);
    st = await fixState(page);
    expect(st.refClickMode).toBe('add');
    expect(st.refGuide.snapped).toBe(false);
    expect(st.refGuide.xs).toBeCloseTo(st.refGuide.x, 6);
    await page.mouse.click(box.x + (await refX(page, 6.75)), y);
    st = await fixState(page);
    expect(st.groupCount).toBe(REF_ONSETS.length + 1);
    expect(Math.abs(st.addedRefTicks[0] - 6.75)).toBeLessThan(0.02); // a pixel's worth
    // Within 50 ms of that tick but outside the 8 px hit radius: it is selected, not doubled.
    await page.mouse.click(box.x + (await refX(page, st.addedRefTicks[0] + 0.045)), y);
    st = await fixState(page);
    expect(st.groupCount).toBe(REF_ONSETS.length + 1);
    expect(st.selRefT).toBeCloseTo(st.addedRefTicks[0], 9);
    expect(errors).toEqual([]);
  });

  test('43.73 score-less, the onset menu re-detects the free ticks and keeps the anchored and added ones, dropping a re-detected tick within 50 ms of a kept one; the record names the detector, and a reopened session detects with it again; the URL no longer sets it', async ({
    page,
  }) => {
    const errors: string[] = [];
    const posted = () => page.evaluate(() => (window as any).__fixStub.posted);
    const refOnsetsReq = async () => (await posted()).filter((p: any) => p.type === 'fix_ref_onsets');
    // At hop 256 the stub's detector finds every onset 10 ms later, and one
    // more at 4.80 s — 20 ms from the tick added at 4.78 s.
    const at256 = [...REF_ONSETS.map((t) => t + 0.01), 4.8].sort((a, b) => a - b);
    const stub = { refOnsets: { peaks: REF_ONSETS, byHop: { 256: at256 } } };
    const withAdded = (json: any) =>
      (json.header.corrections = { version: 1, base: null, anchors: [], gaps: [], refTicks: [4.78] });
    // The old trial parameters are ignored: the menu's default detects.
    await gotoScoreless(page, errors, { patch: withAdded, extraParams: '&onsetHop=256&onsetSmooth=1', stub });
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    expect(await refOnsetsReq()).toEqual([expect.objectContaining({ hop: 512, smooth: 5 })]);
    await expect(page.locator('#fix-onset-hop')).toHaveValue('512');
    await expect(page.locator('#fix-onset-smooth')).toHaveValue('5');
    let st = await fixState(page);
    expect(st.groupCount).toBe(REF_ONSETS.length + 1);
    // An anchor on the tick at 2.5 s.
    await page.click('#fix-auto-replay');
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    expect((await fixState(page)).selRefT).toBeCloseTo(2.5, 9);
    await dragSelectedTick(page, 30);
    expect((await fixState(page)).gridAnchors).toHaveLength(1);
    // Hop 256: the onset lanes alone are asked for again, and the ticks re-detected.
    await page.selectOption('#fix-onset-hop', '256');
    await page.waitForFunction(() => (window as any)._listenTest.fix.rederived === 1);
    const lanes = (await posted()).filter((p: any) => p.type === 'fix_lanes' && p.what === 'onset');
    expect(lanes.length).toBeGreaterThan(0);
    for (const p of lanes) expect(p).toMatchObject({ hop: 256, smooth: 5 });
    expect((await refOnsetsReq()).at(-1)).toMatchObject({ hop: 256, smooth: 5 });
    st = await fixState(page);
    // 121 detected; 4.80 (beside the added 4.78) and 2.51 (beside the anchor's
    // own 2.50, now a tick of its own) dropped; the added tick and the anchor kept.
    expect(st.refTickParts).toEqual({ detected: 121, added: 1, anchorBorn: 1, dropped: 2 });
    expect(st.groupCount).toBe(121);
    expect(st.addedRefTickCount).toBe(1);
    expect(st.gridAnchors).toHaveLength(1);
    // The anchor still has its tick: the 2.50 s tick, selected and anchored.
    expect(st.selRefT).toBeCloseTo(2.5, 9);
    expect(st.pageTicks.find((p: any) => Math.abs(p.refT - 2.5) < 1e-9)?.anchored).toBe(true);
    expect(st.pageTicks.some((p: any) => Math.abs(p.refT - 2.51) < 1e-9)).toBe(false);
    expect(st.pageTicks.some((p: any) => Math.abs(p.refT - 3.01) < 1e-9)).toBe(true);
    // The record names the detector.
    const saved = await page.evaluate(() =>
      JSON.parse(JSON.stringify((window as any)._listenTest.session.loadedAlignmentJSON.header.corrections)),
    );
    expect(saved.refTickDetector).toEqual({ hop: 256, smooth: 5 });
    // Reopened: the menu comes back on 256 and the same ticks are detected.
    await gotoScoreless(page, errors, { patch: (json) => (json.header.corrections = saved), stub });
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await expect(page.locator('#fix-onset-hop')).toHaveValue('256');
    expect(await refOnsetsReq()).toEqual([expect.objectContaining({ hop: 256, smooth: 5 })]);
    st = await fixState(page);
    expect(st.refTickParts).toEqual({ detected: 121, added: 1, anchorBorn: 1, dropped: 2 });
    expect(st.gridAnchors).toHaveLength(1);
    expect(st.pageTicks.find((p: any) => Math.abs(p.refT - 2.5) < 1e-9)?.anchored).toBe(true);
    expect(errors).toEqual([]);
  });

  test('43.78 time axis: rulers along the strip\'s top and bottom in the recording\'s seconds, the playhead between them; the reference pane has its own ruler in the reference\'s seconds; both follow a page turn', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await page.evaluate(() => (window as any)._listenTest.fixCtl.pause());
    await page.waitForFunction(() => (window as any)._listenTest.fix.refRuler?.labels.length > 0);
    const check = async () => {
      const st = await fixState(page);
      const R = st.rulers;
      expect(R.h).toBeGreaterThan(8);
      expect(R.labels.length).toBeGreaterThan(2);
      // Labels at the strip's own time→x map, a "nice" step apart, readable.
      const pps = st.stripPps;
      for (const l of R.labels) {
        expect(l.text).toMatch(/^\d+:\d\d(\.\d{1,2})?$/);
      }
      for (let k = 1; k < R.labels.length; k++) {
        expect(R.labels[k].t - R.labels[k - 1].t).toBeCloseTo(R.major, 9);
        // Ticks sit on whole pixels: within 1 px of the exact spacing.
        expect(Math.abs(R.labels[k].x - R.labels[k - 1].x - R.major * pps)).toBeLessThanOrEqual(1);
      }
      expect(R.major * pps).toBeGreaterThanOrEqual(70);
      // The reference pane's ruler reads the reference's own window.
      const RR = st.refRuler;
      expect(RR.labels.length).toBeGreaterThan(2);
      for (const l of RR.labels) {
        expect(l.t).toBeGreaterThanOrEqual(st.refWindow.t0 - 1e-9);
        expect(l.t).toBeLessThanOrEqual(st.refWindow.t1 + RR.major);
      }
      return st;
    };
    const st1 = await check();
    // Geometry: the lanes start below the top ruler and stop above the
    // gutter + bottom ruler; the ruler canvas is inked in both bands.
    const geo = await page.evaluate(() => {
      const strip = document.querySelector('.fix-strip') as HTMLElement;
      const lanes = document.querySelector('.fix-lanes') as HTMLElement;
      const c = document.querySelector('.fix-rulers') as HTMLCanvasElement;
      const ctx = c.getContext('2d')!;
      const ink = (y0: number, y1: number) => {
        const d = ctx.getImageData(0, y0, c.width, y1 - y0).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
        return n;
      };
      const h = strip.clientHeight;
      const top = lanes.offsetTop;
      return {
        top,
        bottomGap: h - (lanes.offsetTop + lanes.clientHeight),
        inkTop: ink(0, top),
        inkBottom: ink(h - top, h),
        inkMiddle: ink(top + 2, h - top - 14),
      };
    });
    expect(geo.top).toBe(st1.rulers.h);
    expect(geo.bottomGap).toBeGreaterThan(st1.rulers.h); // gutter + ruler
    expect(geo.inkTop).toBeGreaterThan(100);
    expect(geo.inkBottom).toBeGreaterThan(100);
    expect(geo.inkMiddle).toBe(0);
    // The reference pane's ticks start below its ruler: nothing connects
    // above them, so the band stays the ruler's alone.
    const refInk = await page.evaluate(() => {
      const lanes = document.querySelector('.fix-ref-lanes') as HTMLElement;
      const c = document.querySelector('.fix-ref-ticks') as HTMLCanvasElement;
      const ctx = c.getContext('2d')!;
      const ink = (y0: number, y1: number) => {
        const d = ctx.getImageData(0, y0, c.width, y1 - y0).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
        return n;
      };
      const top = lanes.offsetTop;
      return { top, band: ink(0, top), lanes: ink(top, top + lanes.clientHeight) };
    });
    expect(refInk.top).toBe(st1.refRuler.h);
    expect((await fixState(page)).refTicksDrawn).toBeGreaterThan(0);
    expect(refInk.band).toBe(0);
    expect(refInk.lanes).toBeGreaterThan(0);
    // A page turn moves both axes on.
    await page.click('#skip-end');
    await page.waitForFunction(() => (window as any)._listenTest.fix.page === 2);
    await page.waitForFunction(
      (t) => (window as any)._listenTest.fix.rulers?.labels[0]?.t > t,
      st1.rulers.labels[0].t,
    );
    const st2 = await check();
    expect(st2.refRuler.labels[0].t).toBeGreaterThan(st1.refRuler.labels[0].t);
    expect(errors).toEqual([]);
  });

  test('43.79 score-less, the chooser reports the total markers only once an entry this load has detected the reference\'s onsets: the detected plus the added ticks', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors, {
      patch: (json) =>
        (json.header.corrections = { version: 1, base: null, anchors: [], gaps: [], refTicks: [4.78] }),
    });
    await page.click('#fix-chooser-open');
    await page.waitForSelector('.fix-chooser');
    // Not known yet: the row reads as before.
    const row = page.locator(`.fix-chooser-row[data-file="${TARGET_ROW}"]`);
    await expect(row.locator('.fix-chooser-total')).toBeHidden();
    await expect(row.locator('.fix-chooser-count')).toHaveText('no anchors');
    await page.keyboard.press('Escape');
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    const n = (await fixState(page)).groupCount;
    expect(n).toBe(REF_ONSETS.length + 1);
    await page.click('#fix-exit');
    await page.waitForFunction(() => !(window as any)._listenTest.fix.active);
    await page.click('#fix-chooser-open');
    await expect(row.locator('.fix-chooser-total')).toHaveText(`${n} markers ·`);
    await expect(row.locator('.fix-chooser-count')).toHaveText('no anchors');
    expect(errors).toEqual([]);
  });

  test('43.81 score-less, the ear choice is Reference / Clicks: Clicks puts a click on every tick (the recording\'s projected reference onsets) over the warped reference ear, and Reference brings that ear back', async ({
    page,
  }) => {
    const errors: string[] = [];
    await gotoScoreless(page, errors);
    await enterFixOn(page, TARGET_ROW);
    await waitLoopReady(page);
    await expect(page.locator('label[for="fix-ear-synth"]')).toHaveText('reference');
    await page.click('#fix-ear-clicks');
    await page.waitForFunction(() => (window as any)._listenTest.fix.aud?.clickCount > 0);
    let st = await fixState(page);
    expect(st.aud.clickCount).toBe(REF_ONSETS.length);
    expect(st.aud.gains).toEqual({ L: 1, R: 1, xL: 1, xR: 1 });
    for (const p of st.pageTicks.filter((p: any) => Number.isFinite(p.t)).slice(0, 4)) {
      const r = await page.evaluate(async (t) => {
        const c = (window as any)._listenTest.fixCtl;
        const w = await c.workletProbe(t, t + 0.006);
        return { buf: c.channelRms(1, t, t + 0.006), worklet: w.ch1.rms };
      }, p.t);
      expect(r.buf).toBeGreaterThan(0.01);
      expect(r.worklet).toBeCloseTo(r.buf, 6);
    }
    await page.click('#fix-ear-synth');
    st = await fixState(page);
    expect(st.aud.earMode).toBe('synth');
    expect(st.aud.gains).toEqual({ L: 1, R: 1, xL: 0, xR: 0 });
    expect(errors).toEqual([]);
  });
});
