/**
 * Granular (WSOLA) time-stretch player for the fix-mode audition, in TWO
 * FREQUENCY BANDS.
 *
 * Holds its own copy of the stereo source at the aligner's rate (22050) and
 * renders context-rate output in Hann-windowed grains overlap-added at 50%.
 * WITHIN a grain the source is read at its natural rate (pitch intact;
 * linear interpolation does the 22050 → context-rate resample); BETWEEN
 * grains the source head advances by hop × rate, so rate < 1 stretches time
 * without touching pitch. Each new grain's source start is refined by a
 * cross-correlation search against the seamless continuation of the previous
 * grain — WSOLA, after Verhelst & Roelands, "An overlap-add technique based
 * on waveform similarity (WSOLA) for high quality time-scale modification of
 * speech", ICASSP 1993, pp. II-554–557 — normalised by the candidate's energy.
 * At rate = 1 there is no search and the grains tile exactly (Hann at 50%
 * overlap sums to 1), so 100% speed is faithful up to the interpolation.
 *
 * TWO BANDS (0.157.0). One grain size cannot serve both ends of the music: a
 * bass period (10–25 ms) needs long grains and a wide search to stay in
 * phase, or the bass partly cancels once per hop — the "low rumble" a
 * student tester heard when slowing down (+8.6 dB at 60–120 Hz on Fledermaus
 * at 50 %, the band of the old 94 Hz hop rate) — while long grains play
 * attacks early (a grain that starts before an attack plays it at natural
 * speed, ahead of the stretched timeline). So the source is split at
 * SPLIT_HZ into a zero-phase low band and its remainder, and each band runs
 * its own grain schedule: long grains and a wide search below, short grains
 * above. Measured at 50 %: tones down to 41 Hz clean, every band of the
 * music within 1.2 dB of the original, attacks 4.3 ms early in source time
 * (8.4 ms with the single band of 0.155.0). The costs: 80 Hz attacks come
 * out 19 ms early (8 ms before), and a hard-gated tone leaves fragments
 * near its edges (−10.6 dB) where the bands' grains no longer cancel. The idea — a long frame for what
 * sustains, a short one for what strikes — is the published one of Driedger,
 * Müller & Ewert, "Improving Time-Scale Modification of Music Signals Using
 * Harmonic-Percussive Separation", IEEE Signal Processing Letters 21(1),
 * 2014; a frequency split is our cheap analogue of their separation. The
 * measurements, the options weighed, and the ruling: working-docs
 * docs/design-2026-11-30-two-band-stretch.md.
 *
 * Only the low band is stored (lo); the high band is read as x − lo, so the
 * two always sum to the source. A patch re-splits its span with a margin.
 *
 * BOTH channels share each band's grain schedule: inter-ear timing — the
 * flams the audition exists to expose — is never skewed between the ears.
 *
 * WARP (score-less correction): channel 1 may instead be the REFERENCE
 * recording played through the alignment, so the ear hears it where the
 * alignment says it belongs. Each of its grains starts where the reference
 * corresponds to channel 0's grain start in the same band — the target time
 * mapped back through the grids (piecewise-linear; a flat stretch maps to
 * its first sample — fix-mode.js's _targetToRef, repeated here because a
 * worklet cannot share its module) — refined by the same correlation search
 * against its own seamless continuation. The grain schedules stay channel
 * 0's, so the speed control composes. Where the ratio of reference to target
 * time over the 2 s around a grain leaves [1/4, 4] the alignment pairs audio
 * that barely corresponds (a gap, applause, a repeat one recording lacks):
 * those grains get zero gain, and the Hann overlap turns that into a fade
 * (~11 ms in the high band, ~43 ms in the low). A new grid takes effect at
 * each band's next grain.
 *
 * CLICKS (any mode): with `ear {held: true}` channel 1 plays the held copy
 * even while a warp is set — the client has patched a click track into it —
 * and the warp resumes, unchanged, on `ear {held: false}`.
 *
 * Messages in:  load {ch0, ch1, srcRate}, patch {ch, offset, data},
 *               play, pause, seek {pos seconds}, rate {value},
 *               probe {t0, t1, tag},
 *               warp {ref, rg, tg, gain} | warp {ref: null} (off),
 *               warpGrid {rg, tg, sentAt?}, ear {held},
 *               loop {start, end seconds} | loop {start: null} (off).
 * Messages out: pos {pos seconds, refPos?, warpGain?} (~12/s while playing),
 *               warpAck {deliverMs, waitMs} (a new grid's first grain), ended,
 *               probe {tag, t0, t1, len, ch0: {peak, rms}, ch1: {peak, rms}}.
 * processorOptions may carry {ch0, ch1, srcRate, warp, held, playing, rate, loop}
 * to start loaded — what an OfflineAudioContext test needs, since port
 * messages posted before rendering are not guaranteed to arrive first.
 *
 * `probe` exists because this copy — not the AudioBuffer the client patches
 * beside it — is what the ear actually hears: a diagnostic that cannot be
 * answered from the main thread any other way.
 */

/** The band split: a zero-phase 4th-order Butterworth low-pass (two biquads,
 *  run forward then backward). 200 Hz left a 1–2 dB dip at 120–250 Hz where
 *  the bands' grains meet; 300 Hz measured within 0.8 dB everywhere. */
const SPLIT_HZ = 300;
const SPLIT_Q = [0.5412, 1.3066];
/** A patch re-splits its span plus SPLIT_MARGIN either side, computed over
 *  twice that so the window's own edge transient never reaches what is kept. */
const SPLIT_MARGIN = 2205; // 0.1 s at 22050
/**
 * Each band's grains: GRAIN and HOP in OUTPUT samples (at 48 k: 43 / 21 ms
 * below, 11 / 5 ms above), SEARCH and CORR_LEN in SOURCE samples (±11.6 ms
 * over 23 ms below, ±2.2 ms over 6 ms above). Measured in the design note's
 * sweep: 85 ms grains below kept the bass a little cleaner (+0.8 against
 * +1.2 dB at 60–120 Hz) but played 80 Hz attacks 43 ms early at 50 % (19 ms
 * here); shorter ones let the rumble back (21 ms: +2.6 dB).
 */
const BANDS = [
  { low: true, GRAIN: 2048, HOP: 1024, SEARCH: 256, CORR_LEN: 512 },
  { low: false, GRAIN: 512, HOP: 256, SEARCH: 48, CORR_LEN: 128 },
];
const POS_EVERY = 4096; // output samples between pos posts
const WARP_MAX_RATIO = 4; // beyond 4× either way the warped ear fades out
// The ratio is measured over 2 s of target time around the grain: the grid is
// a DTW path whose 20 ms steps swing from 0.02 to 43, and a pizzicato's rests
// let it wander — measured per hop, the fade silenced 21–56 % of Pizzicato's
// recordings; over 2 s, 0.6–6 % but where material is missing or repeated.
const WARP_RATIO_SPAN_SEC = 2;

/** The low band of x[a, b) (zero-phase), as a new Float32Array of b − a. */
function lowBand(x, a, b, srcRate) {
  const n = b - a;
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) y[i] = x[a + i];
  const coef = SPLIT_Q.map((Q) => {
    const w0 = (2 * Math.PI * SPLIT_HZ) / srcRate;
    const al = Math.sin(w0) / (2 * Q);
    const c = Math.cos(w0);
    const a0 = 1 + al;
    return {
      b0: (1 - c) / 2 / a0,
      b1: (1 - c) / a0,
      b2: (1 - c) / 2 / a0,
      a1: (-2 * c) / a0,
      a2: (1 - al) / a0,
    };
  });
  const pass = (forward) => {
    for (const k of coef) {
      let x1 = 0;
      let x2 = 0;
      let y1 = 0;
      let y2 = 0;
      for (let j = 0; j < n; j++) {
        const i = forward ? j : n - 1 - j;
        const v = y[i];
        const o = k.b0 * v + k.b1 * x1 + k.b2 * x2 - k.a1 * y1 - k.a2 * y2;
        x2 = x1;
        x1 = v;
        y2 = y1;
        y1 = o;
        y[i] = o;
      }
    }
  };
  pass(true);
  pass(false);
  return y;
}

class FixStretchProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ch = null; // [Float32Array, Float32Array] at srcRate
    this.lo = null; // their low bands (the high band is ch − lo)
    this.srcRate = 22050;
    this.r = this.srcRate / sampleRate; // source samples per output sample
    this.rate = 1;
    this.playing = false;
    this.nominal = 0; // nominal source position (samples, float)
    this.n = 0; // absolute output-sample counter
    this.warp = null; // {ref, refLo, rg, tg, gain}: channel 1 is the warped reference
    this.held1 = false; // channel 1 from the held copy even under a warp (clicks)
    this.loop = null; // {a, b} source samples: the loop region, wrapped in process()
    // Per band: its window and grain pair (older gA, younger gB: {S: source
    // start, O: output start}), and channel 1's warp grains (wA, wB: {S, O, g}).
    this.bands = BANDS.map((b) => {
      const win = new Float32Array(b.GRAIN);
      for (let i = 0; i < b.GRAIN; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / b.GRAIN);
      return { ...b, win, gA: null, gB: null, wA: null, wB: null };
    });
    this.sincePost = 0;
    this.port.onmessage = (e) => this._onMsg(e.data);
    const o = options && options.processorOptions;
    if (o && o.ch0) {
      this._onMsg({ type: "load", ch0: o.ch0, ch1: o.ch1, srcRate: o.srcRate });
      if (o.warp) this._onMsg({ type: "warp", ...o.warp });
      this.held1 = !!o.held;
      this.playing = !!o.playing;
      if (o.rate) this.rate = o.rate;
      if (o.loop) this._onMsg({ type: "loop", ...o.loop });
      this._seek(o.pos ? o.pos * this.srcRate : 0);
    }
  }

  _onMsg(m) {
    if (m.type === "load") {
      this.ch = [m.ch0, m.ch1];
      this.srcRate = m.srcRate;
      this.r = this.srcRate / sampleRate;
      this.lo = this.ch.map((x) => lowBand(x, 0, x.length, this.srcRate));
      this._seek(0);
    } else if (m.type === "warp") {
      this.warp = m.ref
        ? {
            ref: m.ref,
            refLo: lowBand(m.ref, 0, m.ref.length, this.srcRate),
            rg: m.rg,
            tg: m.tg,
            gain: m.gain ?? 1,
          }
        : null;
      this._seek(this.nominal);
    } else if (m.type === "warpGrid") {
      if (this.warp) {
        this.warp.rg = m.rg;
        this.warp.tg = m.tg;
        // Timing surface: the delivery delay, and (at the first grain on the
        // new grid, while playing) how many output frames it waited.
        this.gridAck = {
          deliverMs: m.sentAt != null ? (currentTime - m.sentAt) * 1000 : null,
          atN: this.n,
        };
      }
    } else if (m.type === "ear") {
      this.held1 = !!m.held;
    } else if (m.type === "patch") {
      if (this.ch) {
        this.ch[m.ch].set(m.data, m.offset);
        this._resplit(m.ch, m.offset, m.offset + m.data.length);
      }
    } else if (m.type === "play") {
      this.playing = true;
    } else if (m.type === "pause") {
      this.playing = false;
    } else if (m.type === "seek") {
      this._seek(m.pos * this.srcRate);
    } else if (m.type === "rate") {
      this.rate = m.value;
    } else if (m.type === "loop") {
      // A loop region in seconds, or null: the nominal position wraps from its
      // end to its start in process(), so the grains crossfade the wrap.
      const a = m.start * this.srcRate;
      const b = m.end * this.srcRate;
      this.loop = m.start != null && b - a >= 1 ? { a, b } : null;
    } else if (m.type === "probe") {
      this.port.postMessage({
        type: "probe",
        tag: m.tag,
        t0: m.t0,
        t1: m.t1,
        len: this.ch ? this.ch[0].length : 0,
        srcRate: this.srcRate,
        ch0: this._stats(0, m.t0, m.t1),
        ch1: this._stats(1, m.t0, m.t1),
      });
    }
  }

  /** Re-split channel `c` around a patched span [a, b): the low band is
   *  recomputed over the span ± 2 margins and kept over the span ± 1. */
  _resplit(c, a, b) {
    const x = this.ch[c];
    const len = x.length;
    const w0 = Math.max(0, a - 2 * SPLIT_MARGIN);
    const w1 = Math.min(len, b + 2 * SPLIT_MARGIN);
    const k0 = Math.max(0, a - SPLIT_MARGIN);
    const k1 = Math.min(len, b + SPLIT_MARGIN);
    const seg = lowBand(x, w0, w1, this.srcRate);
    this.lo[c].set(seg.subarray(k0 - w0, k1 - w0), k0);
  }

  /** Peak and RMS of one held channel over [t0, t1) seconds — see `probe`. */
  _stats(ch, t0, t1) {
    const data = this.ch ? this.ch[ch] : null;
    if (!data) return null;
    const lo = Math.max(0, Math.floor(t0 * this.srcRate));
    const hi = Math.min(data.length, Math.ceil(t1 * this.srcRate));
    if (hi <= lo) return { peak: 0, rms: 0, n: 0 };
    let peak = 0;
    let acc = 0;
    for (let i = lo; i < hi; i++) {
      const v = data[i];
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      acc += v * v;
    }
    return { peak, rms: Math.sqrt(acc / (hi - lo)), n: hi - lo };
  }

  _seek(srcSamples) {
    const len = this.ch ? this.ch[0].length : 0;
    this.nominal = Math.min(Math.max(0, srcSamples), len);
    // Restart each band's grain pair at the seek point; the phantom older
    // grain reads real pre-seek content, so there is no fade-in gap.
    for (const b of this.bands) {
      b.gB = { S: this.nominal, O: this.n };
      b.gA = { S: this.nominal - b.HOP * this.r * this.rate, O: this.n - b.HOP };
      if (this.warp) {
        b.wB = this._warpGrain(b, b.gB.S, b.gB.O, null);
        b.wA = this._warpGrain(b, b.gA.S, b.gA.O, null);
      }
    }
    if (this.warp) this._ackGrid(); // a seek rebuilds the grains on the newest grid at once
  }

  /** The timing surface's acknowledgement: the first grain on a new grid. */
  _ackGrid() {
    const ack = this.gridAck;
    if (!ack) return;
    this.gridAck = null;
    this.port.postMessage({
      type: "warpAck",
      deliverMs: ack.deliverMs,
      waitMs: ((this.n - ack.atN) / sampleRate) * 1000,
    });
  }

  /** New younger grain in band `b`, one hop on: nominal target + WSOLA. */
  _spawn(b) {
    const prev = b.gB;
    const O = prev.O + b.HOP;
    const seamless = prev.S + b.HOP * this.r; // pitch-true continuation
    let S = this.nominal;
    if (this.rate !== 1 && this.ch) S = this._bestStart(b, this.ch[0], this.lo[0], S, seamless);
    b.gA = prev;
    b.gB = { S, O };
    if (this.warp) {
      const w = this._warpGrain(b, S, O, b.wB);
      b.wA = b.wB;
      b.wB = w;
      this._ackGrid();
    }
  }

  /** WSOLA in band `b` of the signal (x, its low band lo): the start within
   *  ±SEARCH of `nominal` whose next CORR_LEN samples best match the seamless
   *  continuation, by correlation normalised by the candidate's energy (the
   *  raw dot product drifts toward louder candidates and missed the bass's
   *  phase). */
  _bestStart(b, x, lo, nominal, seamless) {
    const C = b.CORR_LEN;
    const ref = Math.round(seamless);
    const last = x.length - C - 1;
    if (ref < 0 || ref > last) return nominal;
    const from = Math.max(0, Math.round(nominal) - b.SEARCH);
    const to = Math.min(last, Math.round(nominal) + b.SEARCH);
    let best = -Infinity;
    let bestS = Math.round(nominal);
    for (let c = from; c <= to; c++) {
      let acc = 0;
      let ee = 1e-12;
      if (b.low) {
        for (let j = 0; j < C; j++) {
          const v = lo[c + j];
          acc += v * lo[ref + j];
          ee += v * v;
        }
      } else {
        for (let j = 0; j < C; j++) {
          const v = x[c + j] - lo[c + j];
          acc += v * (x[ref + j] - lo[ref + j]);
          ee += v * v;
        }
      }
      acc /= Math.sqrt(ee);
      if (acc > best) {
        best = acc;
        bestS = c;
      }
    }
    return bestS;
  }

  /** Channel 1's grain in band `b` for channel 0's grain at target sample S0:
   *  its reference start (refined against `prev`'s continuation, when there
   *  is one) and its gain (0 where the local ratio leaves the WARP_MAX_RATIO
   *  band). The grain's CENTRE — where its window weighs most — is what is
   *  mapped: mapping its start put the content late wherever the ratio is not 1. */
  _warpGrain(b, S0, O, prev) {
    const w = this.warp;
    const half = (b.GRAIN / 2) * this.r;
    const centre = this._toRef(S0 + half);
    const nominal = centre - half;
    const span = b.HOP * this.r; // one hop, in source samples
    const win = WARP_RATIO_SPAN_SEC * this.srcRate;
    const ratio = (this._toRef(S0 + half + win / 2) - this._toRef(S0 + half - win / 2)) / win;
    const g =
      Number.isFinite(ratio) && ratio <= WARP_MAX_RATIO && ratio >= 1 / WARP_MAX_RATIO ? 1 : 0;
    const S = prev ? this._bestStart(b, w.ref, w.refLo, nominal, prev.S + span) : nominal;
    return { S, O, g };
  }

  /** Target source samples → reference source samples through the grids. */
  _toRef(s) {
    const { rg, tg } = this.warp;
    const n = tg.length;
    if (!rg || n < 2 || rg.length !== n) return s;
    const t = s / this.srcRate;
    let lo = 0;
    let hi = n; // first index with tg[k] >= t
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tg[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    let k = lo;
    if (k <= 0) k = 1;
    if (k >= n) k = n - 1;
    const d = tg[k] - tg[k - 1];
    if (!(d > 1e-9)) return rg[k - 1] * this.srcRate;
    return (rg[k - 1] + ((t - tg[k - 1]) / d) * (rg[k] - rg[k - 1])) * this.srcRate;
  }

  /** Grain g of band b at the current output sample, read from the band of
   *  (x, lo): lo itself below the split, x − lo above it. */
  _grainSample(b, g, x, lo) {
    const i = this.n - g.O;
    if (i < 0 || i >= b.GRAIN) return 0;
    const sp = g.S + i * this.r; // natural-rate read: pitch preserved
    const si = Math.floor(sp);
    if (si < 0 || si + 1 >= x.length) return 0;
    const fr = sp - si;
    const v0 = b.low ? lo[si] : x[si] - lo[si];
    const v1 = b.low ? lo[si + 1] : x[si + 1] - lo[si + 1];
    return (v0 * (1 - fr) + v1 * fr) * b.win[i];
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!this.ch || !this.playing || !out[0]) return true;
    const [c0, c1] = this.ch;
    const [l0, l1] = this.lo;
    const w = this.warp;
    const warped = w && !this.held1;
    const len = c0.length;
    const L = out[0].length;
    const bands = this.bands;
    for (let k = 0; k < L; k++) {
      let y0 = 0;
      let y1 = 0;
      for (let q = 0; q < bands.length; q++) {
        const b = bands[q];
        if (this.n >= b.gB.O + b.HOP) this._spawn(b);
        y0 += this._grainSample(b, b.gA, c0, l0) + this._grainSample(b, b.gB, c0, l0);
        y1 += warped
          ? b.wA.g * this._grainSample(b, b.wA, w.ref, w.refLo) +
            b.wB.g * this._grainSample(b, b.wB, w.ref, w.refLo)
          : this._grainSample(b, b.gA, c1, l1) + this._grainSample(b, b.gB, c1, l1);
      }
      out[0][k] = y0;
      out[1][k] = warped ? w.gain * y1 : y1;
      this.n++;
      const before = this.nominal;
      this.nominal += this.r * this.rate;
      // The loop's wrap: only a crossing of its end from below (a position
      // after the loop plays on). The grains still sounding read on past the
      // end and fade out under the new ones from the start: the crossfade.
      const lp = this.loop;
      if (lp && before < lp.b && this.nominal >= lp.b) this.nominal -= lp.b - lp.a;
      if (this.nominal >= len) {
        this.nominal = len;
        this.playing = false;
        this.port.postMessage({ type: "ended" });
        break;
      }
    }
    this.sincePost += L;
    if (this.sincePost >= POS_EVERY) {
      this.sincePost = 0;
      const m = { type: "pos", pos: this.nominal / this.srcRate };
      if (w) {
        // Where the warped ear reads now, and whether it sounds: the high
        // band's grain, the one that carries the attacks.
        const hiB = bands[bands.length - 1];
        m.refPos = hiB.wB.S / this.srcRate;
        m.warpGain = hiB.wB.g;
      }
      this.port.postMessage(m);
    }
    return true;
  }
}

registerProcessor("fix-stretch", FixStretchProcessor);
