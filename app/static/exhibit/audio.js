// exhibit/audio.js
//
// The transport: one shared clock, one recording audible at a time, and every
// strip's cursor derived from that clock rather than from its own playback.
//
// WHY ONE PLAYER AND NOT EIGHT. The exhibit's question is "how do these eight
// differ", not "what do eight sound like at once", and eight simultaneous streams
// would be both unlistenable and, on the iPad, eight decode pipelines. Spike C
// drove six renderers from ONE `WindowedAudioPlayer` with the clock advancing
// (plan §4.0a), which is the pattern this is: the player is the clock, and
// `align-core` turns its time into a position on every other recording.
//
// WHY `WindowedAudioPlayer` RATHER THAN AN <audio> ELEMENT. The prepped files are
// VBR MP3, and an <audio> element seeks VBR by estimating time from byte offset —
// landing up to a Xing-TOC bucket, ~15 s, away from where it was asked to go. An
// exhibit whose whole content is "listen to THIS moment in each recording" cannot
// afford a 15 s seek error, so playback goes through the same accurate-seek path
// Listen Here uses. That module and its frame index are both already uncoupled, so
// they are IMPORTED, not copied.
//
// SWITCHING PRESERVES THE MUSICAL MOMENT, not the wall-clock second. Tapping a
// different strip continues at the same place *in the piece* — the current time is
// projected through the alignment into the new recording's own timeline. Seconds
// would be the wrong invariant: the curated recordings differ by up to a minute over
// the overture, which is the very thing on display.
//
// LEDGER: the player builder is copied from engine/normalization.js — see
// ENGINE-WANTS.md row 1. Everything else here is the exhibit's own.

import { analyzeAudio } from "../js/audio-seek-index.js";
import { WindowedAudioPlayer } from "../js/windowed-audio-player.js";

// How many built players to keep alive by default. Each holds its compressed blob
// (~9 MB) and an LRU of decoded chunks, so keeping all eight would be ~72 MB of
// blob before any decoding — and week 4's one-hour soak (plan §7.4) is the open
// question about this tier, so the conservative number is the right one to start
// from. Two keeps an A/B comparison instant, which is the interaction visitors
// will actually repeat; anything older is re-fetched from the HTTP cache. The
// kiosk can raise it (?playerCache=8) once the soak blesses the memory cost.
const PLAYER_CACHE = 2;

// How long a select that is meant to sound waits for a suspended AudioContext to
// run before reporting the autoplay refusal (see _awaitRunning). Paid only when
// the context is not running, i.e. exactly in the refused case.
const RUNNING_WAIT_MS = 1000;
// Where the browser SAYS this page may sound (navigator.getAutoplayPolicy, so far
// Firefox's), a context still suspended is only a slow output — a Bluetooth
// speaker waking up — and giving up after a second would take it for a refusal.
const ALLOWED_WAIT_MS = 10000;

// What a start costs before the first sample sounds (one chunk to decode, and
// the player's scheduling margin): a crossfade aims the incoming recording this
// far ahead, so the two are at the same musical moment while both are heard.
// A first guess, then the last start's own figure.
const START_LAG_S = 0.06;
const START_LAG_MAX_S = 0.4;
const START_POLL_MS = 8;

export class Transport {
  /**
   * @param {object} opts
   * @param {Record<string, string>} opts.audio      file -> absolute URL
   * @param {Record<string, number>} opts.durations  file -> alignment duration
   * @param {(time: number, from: string, to: string) => number|undefined} opts.project
   *        map a time in `from`'s timeline to `to`'s. This is the alignment, handed
   *        in rather than imported so the transport has no opinion about how the
   *        projection is done — main.js owns the align-core wiring.
   * @param {number} [opts.playerCache]  built players kept alive (LRU)
   * @param {number} [opts.boostDb]  loudness boost in dB; 0 = none (see buildBoost)
   * @param {boolean} [opts.debug]
   */
  constructor({ audio, durations, project, playerCache = PLAYER_CACHE, boostDb = 0, debug = false }) {
    this._audio = audio;
    this._durations = durations;
    this._project = project;
    this._cacheSize = Math.max(1, playerCache);
    this._debug = debug;
    this._boostDb = Number.isFinite(boostDb) && boostDb > 0 ? boostDb : 0;

    this._ctx = null;
    this._out = null; // where every player's chain ends: the boost's input, or the destination
    this._players = new Map(); // file -> player, in LRU order (oldest first)
    this._pending = new Map(); // file -> in-flight build promise
    this._bytes = new Map(); // file -> {buf, type} warmed by preloadAll, consumed by _build
    this._listeners = new Set();
    this._raf = 0;
    // The room's speakers are not this window's while it MIRRORS (attract.js,
    // ruling R7): muted, it plays the same file at the same moment as the audible
    // window, so a tap can unmute into a running performance. A transport fact,
    // not a player's: a player built later inherits it.
    this._muted = false;
    // A crossfade's other half: the recording still sounding while it fades out.
    this._outgoing = null; // {player, timer}
    this._startLag = START_LAG_S;

    this.activeFile = null;
    /** Time in the ACTIVE file's timeline. Authoritative while nothing plays. */
    this._time = 0;
    this._loading = null; // file currently being fetched, or null
  }

  // ---- what the rest of the exhibit reads -----------------------------------

  get playing() {
    const p = this.activeFile && this._players.get(this.activeFile);
    return !!p && !p.paused;
  }

  /** Current time in the active recording's own timeline. */
  get time() {
    // Authoritative while nothing plays (see _time): a paused player's own
    // report can be the uncalibrated VBR seek heuristic, a second-plus off at
    // depth, and a select()'s async settle emitting that estimate reads as a
    // fresh user seek downstream (it spuriously armed the focus machinery's
    // jump countdown). The requested moment is the truth while paused; once
    // playing, the player is the clock.
    const p = this.activeFile && this._players.get(this.activeFile);
    return p && !p.paused ? p.currentTime : this._time;
  }

  get loadingFile() {
    return this._loading;
  }

  get muted() {
    return this._muted;
  }

  /** On the speakers: playing AND not muted. A muted mirror is not audible. */
  get audible() {
    return this.playing && !this._muted;
  }

  /**
   * Mute or unmute every player — at once, or over a short ramp on the active
   * one. The ramp is the hand-off crossfade of ruling R7: the screen a visitor
   * tapped fades in while the arbiter has the loop's window fade out, both on
   * the same file at the same moment, so the room hears one performance move
   * from one screen to the other rather than a cut. Ramps run on the app gain
   * node (the windowed player's normalisation stage, unused by the exhibit), on
   * the audio thread, so they are click-free and cost the main thread nothing.
   *
   * @param {boolean} muted
   * @param {{fadeMs?: number}} [opts]
   */
  setMuted(muted, { fadeMs = 0 } = {}) {
    muted = Boolean(muted);
    if (this._muted === muted) return;
    this._muted = muted;
    this._endOutgoing();
    const active = this.activeFile ? this._players.get(this.activeFile) : null;
    for (const p of this._players.values()) {
      setLevel(p, this._ctx, muted ? 0 : 1, p === active ? fadeMs : 0);
    }
    this._emit();
  }

  /** Subscribe to state changes; returns an unsubscribe. */
  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  // ---- the interaction ------------------------------------------------------

  /**
   * Make `file` the audible recording and continue from `time`.
   *
   * @param {string} file
   * @param {number} [time] seconds in `file`'s OWN timeline. Omitted means "carry
   *   the current musical moment across", which is what a tap on another strip
   *   means; supplied means the visitor tapped a place, so it is taken literally.
   * @param {boolean} [play=true]
   * @param {{fadeMs?: number}} [opts]  crossfade from what is playing, over this
   *   long (?switchFadeMs at a tap, ?attractFadeMs at the attract loop's own
   *   switches). Only to a recording already here: while one is still being
   *   fetched the old one must not play on as if the switch had not been heard.
   */
  async select(file, time, play = true, { fadeMs = 0 } = {}) {
    if (!this._audio[file]) {
      console.warn(`exhibit transport: no audio for "${file}"`);
      return;
    }
    const at =
      Number.isFinite(time)
        ? time
        : this._carryOver(file);

    const previous = this.activeFile;
    this._endOutgoing();
    const fading =
      fadeMs > 0 && play && !this._muted && (this._players.has(file) || this._bytes.has(file)) && previous && previous !== file && this.playing &&
      !!this._players.get(previous).getGainNode?.();
    if (fading) this._outgoing = { player: this._players.get(previous), timer: 0 };
    else if (previous && previous !== file) this._pause(previous);
    this.activeFile = file;
    this._time = Math.max(0, Math.min(this._durations[file] ?? at, at));
    this._emit();

    let player;
    try {
      player = await this._playerFor(file);
    } catch (e) {
      console.warn(`exhibit transport: ${file} failed to load`, e);
      if (this.activeFile === file) this._endOutgoing();
      this._emit();
      return;
    }
    // A second tap can land while the first is still fetching nine megabytes, and
    // the visitor's LAST tap is the one that counts. Without this the losing fetch
    // would finish afterwards and start playing the recording nobody asked for.
    if (this.activeFile !== file) return;

    if (fading && this._outgoing) {
      await this._crossfade(player, file, previous, Number.isFinite(time) ? time : null, fadeMs / 1000);
      return;
    }
    setLevel(player, this._ctx, this._muted ? 0 : 1); // a crossfade cut short may have left it low
    player.currentTime = this._time;
    if (play) {
      await player.play();
      await this._awaitRunning(file);
      this._startTicking();
    }
    this._emit();
  }

  /**
   * Bring `player` in under the outgoing recording and trade their levels. The
   * outgoing one has played on while the incoming was made ready, so the moment
   * is taken from it afresh, plus what a start costs (START_LAG_S).
   */
  async _crossfade(player, file, previous, time, fadeS) {
    const out = this._outgoing;
    const from = out.player;
    const carried = () => this._project(from.currentTime + this._startLag, previous, file);
    const target = time ?? carried();
    const at = Number.isFinite(target) ? target : this._time;
    setLevel(player, this._ctx, 0);
    this._time = Math.max(0, Math.min(this._durations[file] ?? at, at));
    player.currentTime = this._time;
    const asked = this._ctx.currentTime;
    await player.play();
    this._startTicking();
    this._emit();
    // Until its first sample the player reports where it will start.
    const begin = this._time;
    while (this._outgoing === out && player.currentTime <= begin && this._ctx.currentTime - asked < 1.5) {
      await new Promise((r) => setTimeout(r, START_POLL_MS));
    }
    if (this._outgoing !== out) return; // a tap, a pause, or a mute took over meanwhile
    const lag = this._ctx.currentTime - asked - (player.currentTime - begin);
    this._startLag = Math.max(0, Math.min(START_LAG_MAX_S, lag));
    fadeLevel(player, this._ctx, 1, fadeS);
    fadeLevel(from, this._ctx, 0, fadeS);
    out.timer = setTimeout(() => this._outgoing === out && this._endOutgoing(), fadeS * 1000 + 50);
  }

  /** The faded-out recording stops, its level restored for the next time it is chosen. */
  _endOutgoing() {
    const out = this._outgoing;
    if (!out) return;
    this._outgoing = null;
    clearTimeout(out.timer);
    out.player.pause();
    setLevel(out.player, this._ctx, this._muted ? 0 : 1);
  }

  /** Mid-crossfade, somebody pauses or seeks: the incoming recording is what they mean, at full level. */
  _cutFade() {
    if (!this._outgoing) return;
    this._endOutgoing();
    const p = this._players.get(this.activeFile);
    if (p) setLevel(p, this._ctx, this._muted ? 0 : 1);
  }

  /**
   * Build a recording's player ahead of its switch, so a crossfade never waits
   * for a decoder with the old recording running past its moment.
   */
  async prepare(file) {
    if (!this._audio[file] || this._players.has(file)) return;
    await this._playerFor(file).catch(() => {}); // the switch itself reports a failure
  }

  /**
   * Playing AND heard: while a context waits for permission or for its output,
   * `playing` is already true though nothing sounds (see _awaitRunning).
   */
  get sounding() {
    return this.playing && (!this._ctx || this._ctx.state === "running");
  }

  /**
   * The autoplay policy, made visible. Web Audio never refuses: `play()` resolves
   * while a context the browser has blocked — no user activation yet, the kiosk
   * flag missing, iOS — stays "suspended", and the clock simply does not advance.
   * The attract loop would then wait for a pass that never ends, band up,
   * silent. So a select that is meant to sound waits, briefly, for the context to
   * run, and rejects with a NotAllowedError when it does not; the loop's `lock()`
   * shows "tap to get started", the ruled fallback (plan §4.4), and the first tap
   * is the activation the next select resumes on. A WAIT, not a check: Firefox
   * starts a context "suspended" and resumes it within milliseconds (measured
   * 2026-09-10, working-docs tools/exhibit-autoplay-probe.mjs — headless browsers
   * start every context, so the refusal itself is only observable headed). The
   * kiosk with its flag pays nothing: its context is running already.
   */
  async _awaitRunning(file, timeoutMs = RUNNING_WAIT_MS) {
    const ctx = this._ctx;
    if (!ctx || ctx.state === "running" || ctx.state === "closed") return;
    if (navigator.getAutoplayPolicy?.("audiocontext") === "allowed") {
      timeoutMs = Math.max(timeoutMs, ALLOWED_WAIT_MS);
    }
    const running = await new Promise((resolve) => {
      let timer = 0;
      const done = (ok) => {
        clearTimeout(timer);
        ctx.removeEventListener("statechange", onChange);
        resolve(ok);
      };
      const onChange = () => {
        if (ctx.state === "running") done(true);
      };
      timer = setTimeout(() => done(ctx.state === "running"), timeoutMs);
      ctx.addEventListener("statechange", onChange);
    });
    if (running) return;
    // Not sounding, and not going to until a gesture: undo the play so the state
    // the rest of the exhibit reads is honest.
    const p = this._players.get(file);
    if (p && this.activeFile === file) {
      this._time = p.currentTime;
      p.pause();
    }
    this._emit();
    throw Object.assign(new Error(`audible playback of ${file} needs a user activation`), {
      name: "NotAllowedError",
    });
  }

  /**
   * Name the recording the exhibit is "on" without building a player or making a
   * sound. Used once at boot so the resting state is coherent: the middle band has
   * a conductor to show and the reference strip is marked as the one a tap would
   * play, rather than nine megabytes being fetched before anybody has touched the
   * table. Ignored once something is genuinely active.
   */
  preselect(file) {
    if (this.activeFile || !this._audio[file]) return;
    this.activeFile = file;
    this._time = 0;
    this._emit();
  }

  /** Toggle the active recording, or start the reference if nothing is active. */
  async toggle(fallbackFile) {
    const file = this.activeFile || fallbackFile;
    if (!file) return;
    const player = this._players.get(file);
    if (player && !player.paused) {
      this.pause();
      return;
    }
    await this.select(file, this.activeFile === file ? this.time : undefined);
  }

  pause() {
    this._cutFade();
    if (this.activeFile) this._pause(this.activeFile);
    this._stopTicking();
    this._emit();
  }

  /** Seek within the active recording, in its own timeline. */
  seek(time) {
    if (!this.activeFile) return;
    this._cutFade();
    this._time = Math.max(0, Math.min(this._durations[this.activeFile], time));
    const p = this._players.get(this.activeFile);
    if (p) p.currentTime = this._time;
    this._emit();
  }

  /**
   * Warm every recording's bytes so no visitor ever meets a cold cache
   * (?preload=on — user ruling 2026-08-26, from the iPad device test: the
   * exhibit must not be half-ready for its first visitor).
   *
   * Bytes only, one file at a time: players are still built on first use, so
   * decoded memory stays governed by the player cache, and the sequential
   * fetches never gang up on the network. A visitor's tap always wins — the
   * loop yields to any in-flight user build before starting its next fetch,
   * and a file the visitor got to first is simply skipped. Deliberately never
   * touches `_loading`: warming is invisible, "Loading…" belongs to taps.
   *
   * @param {string[]} files
   * @returns {Promise<{warmed: number, skipped: number, failed: number}>}
   */
  async preloadAll(files) {
    const out = { warmed: 0, skipped: 0, failed: 0 };
    for (const file of files) {
      while (this._pending.size) {
        await Promise.allSettled([...this._pending.values()]);
      }
      if (!this._audio[file] || this._players.has(file) || this._bytes.has(file)) {
        out.skipped++;
        continue;
      }
      try {
        const res = await fetch(this._audio[file]);
        if (!res.ok) throw new Error(`${res.status} for ${this._audio[file]}`);
        const buf = await res.arrayBuffer();
        const type = res.headers.get("content-type") || "audio/mpeg";
        // Re-check: a tap may have built this player while the bytes streamed.
        if (this._players.has(file) || this._pending.has(file)) {
          out.skipped++;
          continue;
        }
        this._bytes.set(file, { buf, type });
        out.warmed++;
      } catch (e) {
        // A failed warm costs nothing but the head start — the tap path will
        // retry the fetch itself and report its own failure.
        console.warn(`exhibit transport: preload of ${file} failed`, e);
        out.failed++;
      }
    }
    if (this._debug) console.log("exhibit transport: preload", out);
    return out;
  }

  destroy() {
    this._stopTicking();
    for (const [, p] of this._players) p.destroy();
    this._players.clear();
    this._bytes.clear();
    this._listeners.clear();
  }

  // ---- internals -----------------------------------------------------------

  /**
   * Where `file` should continue from, given where the active recording is now.
   * Falls back to the raw time when there is no grid for either side — a missing
   * grid should cost alignment accuracy, not playback.
   */
  _carryOver(file) {
    if (!this.activeFile || this.activeFile === file) return this.time;
    const projected = this._project(this.time, this.activeFile, file);
    return Number.isFinite(projected) ? projected : this.time;
  }

  _pause(file) {
    const p = this._players.get(file);
    if (!p) return;
    this._time = p.currentTime;
    p.pause();
  }

  /** The shared AudioContext, created on first use — which is a user gesture. */
  _context() {
    if (!this._ctx) {
      // iOS will not start a context outside a gesture, and every path into here
      // begins with a tap on a strip. Week 4's attract loop breaks that assumption
      // and will need the context primed by the last real visitor interaction —
      // worth knowing now rather than discovering on the museum floor.
      this._ctx = new AudioContext();
      this._out = this._boostDb > 0 ? buildBoost(this._ctx, this._boostDb) : this._ctx.destination;
    }
    if (this._ctx.state === "suspended") this._ctx.resume();
    return this._ctx;
  }

  async _playerFor(file) {
    const existing = this._players.get(file);
    if (existing) {
      // Refresh LRU position: a Map keeps insertion order, so re-inserting moves
      // this file to the young end and the eviction below stays honest.
      this._players.delete(file);
      this._players.set(file, existing);
      return existing;
    }
    if (this._pending.has(file)) return this._pending.get(file);

    const build = this._build(file).finally(() => this._pending.delete(file));
    this._pending.set(file, build);
    return build;
  }

  async _build(file) {
    this._loading = file;
    this._emit();
    try {
      // Bytes warmed by preloadAll skip the fetch entirely — consumed on use,
      // so the warm store never holds what a living player already owns.
      let warm = this._bytes.get(file);
      if (warm) this._bytes.delete(file);
      if (!warm) {
        const res = await fetch(this._audio[file]);
        if (!res.ok) throw new Error(`${res.status} for ${this._audio[file]}`);
        // The type matters only for the <audio> fallback below — `decodeAudioData`
        // sniffs the bytes — but an untyped blob URL is one an element may refuse,
        // and a fallback that cannot play is not a fallback.
        warm = {
          buf: await res.arrayBuffer(),
          type: res.headers.get("content-type") || "audio/mpeg",
        };
      }
      const { buf, type } = warm;
      const player = buildWindowedPlayer(new Blob([buf], { type }), buf, {
        audioContext: this._context(),
        destination: this._out,
        duration: this._durations[file],
        label: file,
      });
      this._players.set(file, player);
      // A mirroring window builds players muted: the mute is the transport's, and
      // a switch to a new recording must not leak a second of sound.
      if (this._muted) setLevel(player, this._ctx, 0, 0);
      while (this._players.size > this._cacheSize) {
        const [oldest, victim] = this._players.entries().next().value;
        if (oldest === file || oldest === this.activeFile) break;
        this._players.delete(oldest);
        victim.destroy();
        if (this._debug) console.log(`exhibit transport: evicted ${oldest}`);
      }
      return player;
    } finally {
      if (this._loading === file) this._loading = null;
      this._emit();
    }
  }

  _startTicking() {
    if (this._raf) return;
    const tick = () => {
      this._raf = 0;
      const p = this.activeFile && this._players.get(this.activeFile);
      if (!p || p.paused) {
        this._emit();
        return;
      }
      this._time = p.currentTime;
      this._emit();
      this._startTicking();
    };
    this._raf = requestAnimationFrame(tick);
  }

  _stopTicking() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  _emit() {
    const state = {
      file: this.activeFile,
      time: this.time,
      playing: this.playing,
      muted: this._muted,
      loading: this._loading,
    };
    for (const fn of this._listeners) {
      try {
        fn(state);
      } catch (e) {
        // One bad subscriber must not stop the cursors moving.
        console.warn("exhibit transport: subscriber threw", e);
      }
    }
  }
}

/**
 * One side of a crossfade. Two performances do not add up like two copies of one
 * sound, so the levels follow the equal-power curve (0.71 each at the middle,
 * in two straight pieces) and the music does not dip between them.
 */
function fadeLevel(player, ctx, level, fadeS) {
  const gain = player.getGainNode?.()?.gain;
  if (!gain) return setLevel(player, ctx, level);
  const now = ctx.currentTime;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(1 - level, now);
  gain.linearRampToValueAtTime(Math.SQRT1_2, now + fadeS / 2);
  gain.linearRampToValueAtTime(level, now + fadeS);
}

/**
 * Set a player's output level — 0 (muted) or 1 — now or over a linear ramp.
 *
 * The windowed player's app gain node is the ramp's home: its own `muted` and
 * `volume` set the gain by value (a step, and a click), while an AudioParam
 * automation on the app gain runs on the audio thread and can be cancelled and
 * re-anchored mid-ramp. The element fallback has no node, so it takes the flag.
 */
function setLevel(player, ctx, level, fadeMs = 0) {
  const gain = player.getGainNode?.()?.gain;
  if (gain && ctx) {
    const now = ctx.currentTime;
    gain.cancelScheduledValues(now);
    if (fadeMs > 0) {
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(level, now + fadeMs / 1000);
    } else {
      gain.setValueAtTime(level, now);
    }
  } else if ("muted" in player) {
    player.muted = level === 0;
  }
}

/**
 * The loudness boost (`?boost=<dB>`, museum 2026-12-14: Windows and Edge at
 * maximum and the room still too quiet): a gain of `boostDb`, a compressor set
 * as a limiter, and a soft clipper, so quiet passages come up and nothing clips.
 * Built once per context; every player's chain ends on its input.
 *
 * WHY THE SOFT CLIPPER: the compressor alone is no brickwall. On a sine it held
 * the peak under −0.7 dBFS, but on the real recordings its transients got through
 * at +1 dBFS (+12) to +4.5 dBFS (+30), which the destination hard-clips. The
 * clipper is linear to −3 dBFS and bends the rest under 0 dBFS (a tanh knee, 4×
 * oversampled); it is fed at half scale, so overshoots up to +6 dBFS land on
 * the curve rather than off its end.
 *
 * MEASURED 2026-12-14 (Chromium, OfflineAudioContext, the first two minutes of
 * vpo-2022 and vpo-1951-1954; 400 ms RMS blocks, median / 10th percentile):
 *       untouched  typical −33 dBFS, quiet −41, peaks −3 to −4: the files are quiet
 *       +18        typical −13, quiet −21; peak −0.1; 1 % of samples in the knee
 *       +24        typical −10, quiet −15; peak −0.05; 2–3 % in the knee
 *       +30        typical −9,  quiet −11; peak −0.03; 4–6 % in the knee
 * So the loudness runs out past +18: +12 dB more buys ~4 dB, by squeezing the
 * quiet passages up to the loud ones (and a 1950s recording's hiss with them).
 *
 * @param {AudioContext} ctx
 * @param {number} boostDb
 * @returns {AudioNode} the chain's input
 */
function buildBoost(ctx, boostDb) {
  const gain = ctx.createGain();
  gain.gain.value = Math.pow(10, boostDb / 20);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 6;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  const half = ctx.createGain();
  half.gain.value = 0.5;
  const clipper = ctx.createWaveShaper();
  clipper.curve = softClipCurve();
  clipper.oversample = "4x";
  gain.connect(limiter).connect(half).connect(clipper).connect(ctx.destination);
  return gain;
}

/**
 * The soft clipper's curve, over an input of −2…2 (the signal arrives at half
 * scale): unity to 0.7 (−3 dBFS), then a tanh knee that never reaches 0.995.
 */
function softClipCurve() {
  const n = 8193;
  const knee = 0.7;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 4 - 2;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    curve[i] = Math.sign(x) * Math.min(y, 0.995);
  }
  return curve;
}

/**
 * Build a `WindowedAudioPlayer` for one already-fetched recording.
 *
 * COPIED from `engine/normalization.js`'s `maybeBuildWindowedPlayer` — see
 * ENGINE-WANTS.md row 1. The copy exists only because that function reaches into
 * listen.js's `fileBlobs`, `waveformPeaks`, and its module-private AudioContext to
 * find its inputs; the fifteen lines that matter take a blob, an index, a context,
 * and a duration, and want nothing else. What the engine should expose is exactly
 * this free function.
 *
 * @param {Blob} blob
 * @param {ArrayBuffer} bytes  the same audio, for the frame-index scan
 * @param {{audioContext: AudioContext, destination?: AudioNode, duration: number, label: string}} opts
 */
export function buildWindowedPlayer(blob, bytes, { audioContext, destination, duration, label }) {
  const index = analyzeAudio(bytes);
  if (!index) {
    // Not the expected path: the prep script writes VBR MP3, which is exactly the
    // case the windowed player exists for. Reaching here means the audio was
    // re-encoded to a format that seeks acceptably by itself (CBR MP3, WAV), so
    // an element is the correct player — but say so, because the exhibit's seek
    // accuracy silently changes tier at this point.
    console.warn(
      `exhibit: ${label} needs no accurate-seek index; using an <audio> element, ` +
        "so seeks are only as good as the container allows" +
        (destination && destination !== audioContext.destination ? ", and ?boost does not reach it" : ""),
    );
    return new ElementPlayer(blob, duration);
  }
  const player = new WindowedAudioPlayer(blob, index, { audioContext, destination, duration });
  // Calibrate in the background, exactly as listen.js does: until it lands (tens
  // of ms) seeks use the duration-difference heuristic, and awaiting it here would
  // add that latency to the visitor's first tap for no visible benefit.
  player.init();
  return player;
}

/**
 * The fallback for audio that does not need windowed seeking, in the four members
 * the transport actually uses. Deliberately tiny: it is a safety net for a
 * re-encode, not a second supported playback path, and anything more would be a
 * second implementation to keep in step with the first.
 */
class ElementPlayer {
  constructor(blob, duration) {
    this._el = new Audio(URL.createObjectURL(blob));
    this._el.preload = "auto";
    this._duration = duration;
  }
  get paused() {
    return this._el.paused;
  }
  get currentTime() {
    return this._el.currentTime;
  }
  set currentTime(t) {
    this._el.currentTime = t;
  }
  get muted() {
    return this._el.muted;
  }
  set muted(m) {
    this._el.muted = m;
  }
  play() {
    return this._el.play();
  }
  pause() {
    this._el.pause();
  }
  destroy() {
    this._el.pause();
    URL.revokeObjectURL(this._el.src);
    this._el.removeAttribute("src");
  }
}
