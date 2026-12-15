// exhibit/dyk-party.js
//
// How an opened "Did you know?" scroll ends (dyk-scroll.js): it flies apart into
// confetti and champagne bubbles, for the New Year (user, 2026-12-15).
//
// A CANVAS, where the rest of the exhibit animates transform and opacity: a few
// hundred tumbling particles would be a few hundred layers. One canvas lies over
// the half at the screen's own resolution, every particle is a sprite painted
// once, and the canvas removes itself when the last one is gone.

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[(Math.random() * a.length) | 0];

// Front and back of each paper: a flake shows both as it tumbles.
const PAPERS = [
  ["#f6e8c4", "#d9c08a"], ["#f1deb0", "#cdb179"], ["#fbf2da", "#e0cb9a"], // the scroll's own parchment
  ["#f3cf6d", "#a87420"], ["#ffe6a0", "#c08f3a"],                          // gold foil
  ["#cf3346", "#7f1524"], ["#3f66c4", "#1f3577"], ["#e9eef8", "#a9b6d2"],  // the ribbons, the room, silver
];
const PARCHMENT = 3;
const sprites = new Map();

function sprite(doc, key, w, h, scale, draw) {
  const id = `${key}@${scale}`;
  let c = sprites.get(id);
  if (!c) {
    c = doc.createElement("canvas");
    c.width = Math.ceil(w * scale);
    c.height = Math.ceil(h * scale);
    const g = c.getContext("2d");
    g.scale(scale, scale);
    draw(g, w, h);
    sprites.set(id, c);
  }
  return c;
}

/** A flake of paper or foil, 40 × 28, lit from above left. */
function flake(doc, scale, paper, back) {
  return sprite(doc, `f${paper}${back}`, 40, 28, scale, (g, w, h) => {
    const [lit, deep] = PAPERS[paper];
    const a = g.createLinearGradient(0, 0, w, h);
    if (back) { a.addColorStop(0, deep); a.addColorStop(1, lit); }
    else { a.addColorStop(0, lit); a.addColorStop(0.42, "#fffdf2"); a.addColorStop(0.52, lit); a.addColorStop(1, deep); }
    g.fillStyle = a;
    g.beginPath();
    g.moveTo(2, 3); g.quadraticCurveTo(w / 2, 0, w - 2, 2); g.quadraticCurveTo(w, h / 2, w - 2, h - 3);
    g.quadraticCurveTo(w / 2, h, 2, h - 2); g.quadraticCurveTo(0, h / 2, 2, 3);
    g.fill();
    g.strokeStyle = "rgba(60,36,8,.28)";
    g.lineWidth = 0.8;
    g.stroke();
  });
}
/** A curled streamer, 26 × 96. */
function streamer(doc, scale, paper) {
  return sprite(doc, `s${paper}`, 26, 96, scale, (g, w, h) => {
    const [lit, deep] = PAPERS[paper];
    g.lineCap = "round";
    for (let i = 0; i < 48; i++) {
      const y = 4 + (i / 48) * (h - 8), t = (i / 48) * Math.PI * 5;
      g.strokeStyle = Math.cos(t) > 0 ? lit : deep;
      g.lineWidth = 3.2 + 1.8 * Math.abs(Math.cos(t));
      g.beginPath();
      g.moveTo(w / 2 + Math.sin(t) * 8, y);
      g.lineTo(w / 2 + Math.sin(t + 0.36) * 8, y + (h - 8) / 48 + 0.6);
      g.stroke();
    }
  });
}
/** A champagne bubble, 64 × 64: thin gold wall, light pooling low, two glints. */
function bubble(doc, scale) {
  return sprite(doc, "b", 64, 64, scale, (g) => {
    const body = g.createRadialGradient(32, 32, 4, 32, 32, 29);
    body.addColorStop(0, "rgba(255,226,140,.10)");
    body.addColorStop(0.7, "rgba(255,206,96,.22)");
    body.addColorStop(0.92, "rgba(255,196,80,.66)");
    body.addColorStop(1, "rgba(255,232,170,1)");
    g.fillStyle = body;
    g.beginPath(); g.arc(32, 32, 29, 0, 7); g.fill();
    const pool = g.createRadialGradient(38, 46, 1, 36, 42, 20);
    pool.addColorStop(0, "rgba(255,244,206,.75)");
    pool.addColorStop(1, "rgba(255,226,150,0)");
    g.fillStyle = pool;
    g.beginPath(); g.arc(32, 32, 27, 0, 7); g.fill();
    g.strokeStyle = "rgba(255,255,255,.95)";
    g.lineWidth = 3.6; g.lineCap = "round";
    g.beginPath(); g.arc(32, 32, 21, Math.PI * 1.08, Math.PI * 1.42); g.stroke();
    g.fillStyle = "rgba(255,255,255,.95)";
    g.beginPath(); g.arc(30.5, 11.8, 2, 0, 7); g.fill();
  });
}
/** A glint of gold dust, 32 × 32. */
function glint(doc, scale) {
  return sprite(doc, "g", 32, 32, scale, (g) => {
    const halo = g.createRadialGradient(16, 16, 0, 16, 16, 15);
    halo.addColorStop(0, "rgba(255,240,190,.9)");
    halo.addColorStop(0.25, "rgba(255,214,120,.35)");
    halo.addColorStop(1, "rgba(255,200,90,0)");
    g.fillStyle = halo;
    g.fillRect(0, 0, 32, 32);
    g.fillStyle = "#fffbe8";
    g.beginPath();
    for (let k = 0; k < 8; k++) {
      const r = k % 2 ? 1.7 : 13, a = (k * Math.PI) / 4;
      g.lineTo(16 + r * Math.cos(a), 16 + r * Math.sin(a));
    }
    g.fill();
  });
}

/**
 * Burst `box` (in the layer's own pixels) into confetti and bubbles.
 * @param {HTMLElement} layer
 * @param {{x: number, y: number, w: number, h: number}} box
 * @param {{scale?: number|null, amount?: number}} [opts]  amount: 1 is the full party
 * @returns {Promise<void>} when the last of it has gone and the canvas with it
 */
export function burst(layer, box, { scale = null, amount = 1 } = {}) {
  const doc = layer.ownerDocument, win = doc.defaultView;
  const dpr = scale ?? Math.min(2, Math.max(1, win.devicePixelRatio || 1));
  const W = layer.offsetWidth, H = layer.offsetHeight;
  const cv = doc.createElement("canvas");
  cv.width = W * dpr;
  cv.height = H * dpr;
  cv.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  layer.appendChild(cv);
  const g = cv.getContext("2d");
  const fine = Math.max(2, dpr); // sprites are painted finer than they are shown
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const size = Math.min(1, Math.sqrt((box.w * box.h) / (384 * 560))); // a rolled scroll bursts smaller
  const bits = [];
  const n = Math.round((60 + 110 * size) * amount);
  for (let i = 0; i < n; i++) {
    const x = box.x + rnd(0.04, 0.96) * box.w, y = box.y + rnd(0.02, 0.98) * box.h;
    // Outward from the middle, with a lift: thrown, then let fall.
    const a = Math.atan2(y - cy, x - cx) + rnd(-0.5, 0.5), v = rnd(120, 560) * (0.55 + 0.45 * size) * (0.5 + 0.5 * amount);
    const paper = i % 5 < 2 ? (Math.random() * PARCHMENT) | 0 : PARCHMENT + ((Math.random() * (PAPERS.length - PARCHMENT)) | 0);
    const curl = i % 14 === 0;
    bits.push({
      kind: curl ? "streamer" : "flake", paper, x, y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.8 - rnd(120, 380) * (0.4 + 0.6 * amount),
      s: curl ? rnd(0.45, 0.8) : rnd(0.26, 0.62),
      turn: rnd(0, 6.3), vt: rnd(-5, 5), flip: rnd(0, 6.3), vf: rnd(5, 13),
      sway: rnd(0, 6.3), drag: rnd(2.2, 3.4), born: rnd(0, 0.05), life: rnd(1.3, 2.3),
    });
  }
  for (let i = 0; i < Math.round((40 + 90 * size) * amount); i++) {
    bits.push({
      kind: "bubble", x: box.x + rnd(0.02, 0.98) * box.w, y: box.y + rnd(0.25, 1) * box.h,
      vx: rnd(-26, 26), vy: -rnd(90, 260), s: i % 2 ? rnd(0.05, 0.13) : rnd(0.14, 0.34) * (Math.random() < 0.18 ? 1.8 : 1),
      sway: rnd(0, 6.3), born: rnd(0, 0.55), life: rnd(1.1, 2.3),
    });
  }
  for (let i = 0; i < Math.round((22 + 34 * size) * amount); i++) {
    const a = rnd(0, 6.3), v = rnd(60, 380);
    bits.push({
      kind: "glint", x: cx + rnd(-0.45, 0.45) * box.w, y: cy + rnd(-0.45, 0.45) * box.h,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, s: rnd(0.3, 0.9), turn: rnd(0, 1.5), drag: 2.4,
      born: rnd(0, 0.5), life: rnd(0.5, 1.2), tw: rnd(9, 16),
    });
  }

  return new Promise((done) => {
    let t0 = 0, last = 0;
    const frame = (now) => {
      if (!cv.isConnected) return done();
      if (!t0) t0 = last = now;
      const t = (now - t0) / 1000, dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, cv.width, cv.height);
      let alive = false;
      for (const b of bits) {
        const age = t - b.born;
        if (age < 0) { alive = true; continue; }
        if (age > b.life) continue;
        alive = true;
        const left = 1 - age / b.life;
        if (b.kind === "bubble") {
          b.x += (b.vx + Math.sin(age * 5 + b.sway) * 22) * dt;
          b.y += b.vy * dt;
          // It swells as it rises, and at the end it pops rather than fades.
          const pop = age > b.life - 0.12 ? (age - (b.life - 0.12)) / 0.12 : 0;
          const r = b.s * (0.75 + 0.45 * (1 - left)) * (1 + 0.5 * pop) * 64;
          g.globalAlpha = Math.min(1, age * 8) * (1 - pop);
          g.setTransform(dpr, 0, 0, dpr, b.x * dpr, b.y * dpr);
          g.drawImage(bubble(doc, fine), -r / 2, -r / 2, r, r);
          continue;
        }
        const k = Math.exp(-b.drag * dt);
        b.vx *= k;
        b.vy = b.vy * k + (b.kind === "glint" ? 60 : 420) * dt;
        b.x += (b.vx + (b.kind === "glint" ? 0 : Math.sin(age * 4 + b.sway) * 34)) * dt;
        b.y += b.vy * dt;
        if (b.kind === "glint") {
          const r = b.s * 32 * (0.5 + 0.5 * Math.sin(age * b.tw)) * Math.min(1, left * 2);
          g.globalAlpha = Math.min(1, left * 2);
          g.setTransform(dpr, 0, 0, dpr, b.x * dpr, b.y * dpr);
          g.drawImage(glint(doc, fine), -r / 2, -r / 2, r, r);
          continue;
        }
        b.turn += b.vt * dt;
        b.flip += b.vf * dt;
        const c = Math.cos(b.turn), s = Math.sin(b.turn), f = Math.cos(b.flip);
        // It shrinks away rather than fading: see-through paper only looks grey.
        const gone = Math.min(1, left * 4);
        g.globalAlpha = Math.min(1, left * 9);
        if (b.kind === "streamer") {
          const z = b.s * dpr * gone;
          g.setTransform(c * z, s * z, -s * z, c * z, b.x * dpr, b.y * dpr);
          g.drawImage(streamer(doc, fine, b.paper), -13, -48 * (0.8 + 0.2 * f), 26, 96 * (0.8 + 0.2 * f));
        } else {
          const z = b.s * dpr * gone, zy = z * (Math.abs(f) < 0.06 ? 0.06 : f);
          g.setTransform(c * z, s * z, -s * zy, c * zy, b.x * dpr, b.y * dpr);
          g.drawImage(flake(doc, fine, b.paper, f < 0), -20, -14, 40, 28);
        }
      }
      if (alive) win.requestAnimationFrame(frame);
      else { cv.remove(); done(); }
    };
    win.requestAnimationFrame(frame);
  });
}
