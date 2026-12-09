// Chart renderer for the bitburner-sim HTML report. No libraries: every line is drawn pixel by
// pixel into an ImageData buffer at device resolution (Bresenham), so lines are exactly 1px wide
// with no anti-aliasing. Text is plain HTML laid over the canvas.
(function () {
  "use strict";
  const DATA = JSON.parse(document.getElementById("report-data").textContent);
  const T = DATA.theme;

  // ---- formatting -------------------------------------------------------------------------
  const SUFFIX = ["", "k", "m", "b", "t", "q", "Q", "s", "S", "o", "n"];
  function short(n) {
    if (n === null || n === undefined || !isFinite(n)) return "–";
    const a = Math.abs(n);
    if (a < 1000) return a >= 100 || Number.isInteger(n) ? String(Math.round(n * 10) / 10) : n.toFixed(a < 1 ? 3 : 2);
    let tier = Math.floor(Math.log10(a) / 3);
    if (tier >= SUFFIX.length) return n.toExponential(2);
    return parseFloat((n / 1000 ** tier).toFixed(2)) + SUFFIX[tier];
  }
  const fmt = {
    num: short,
    money: (n) => (n < 0 ? "-$" : "$") + short(Math.abs(n)),
    rate: (n) => (n < 0 ? "-$" : "$") + short(Math.abs(n)) + "/s",
    pct: (n) => parseFloat((n * 100).toFixed(1)) + "%",
    penalty: (n) => (n === 0 ? "0%" : "-" + parseFloat((n * 100).toFixed(2)) + "%"),
    mult: (n) => "×" + short(n),
    int: (n) => String(Math.round(n)),
    ms: (n) => (n < 1 ? n.toFixed(3) : n < 10 ? n.toFixed(2) : n.toFixed(0)) + "ms",
  };
  function dur(ms) {
    const s = ms / 1000;
    if (s < 60) return s.toFixed(0) + "s";
    const m = Math.floor(s / 60);
    if (m < 60) return m + "m";
    const h = Math.floor(m / 60);
    if (h < 48) return h + "h" + (m % 60 ? String(m % 60).padStart(2, "0") : "");
    return Math.floor(h / 24) + "d" + (h % 24 ? String(h % 24).padStart(2, "0") + "h" : "");
  }

  // ---- colour helpers ---------------------------------------------------------------------
  function rgb(hex) {
    let h = hex.replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  // Pre-blend a colour over the background so bands are solid, still-crisp pixels.
  function blend(hex, alpha, bgHex) {
    const a = rgb(hex), b = rgb(bgHex);
    return a.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)));
  }
  function pack([r, g, b]) {
    return (255 << 24) | (b << 16) | (g << 8) | r; // little-endian RGBA in a Uint32Array
  }

  // ---- pixel canvas -------------------------------------------------------------------------
  class Pix {
    constructor(canvas, cssW, cssH) {
      const dpr = Math.max(1, Math.round(window.devicePixelRatio || 1));
      this.dpr = dpr;
      this.w = cssW * dpr;
      this.h = cssH * dpr;
      canvas.width = this.w;
      canvas.height = this.h;
      canvas.style.width = cssW + "px";
      canvas.style.height = cssH + "px";
      this.ctx = canvas.getContext("2d");
      this.img = this.ctx.createImageData(this.w, this.h);
      this.buf = new Uint32Array(this.img.data.buffer);
    }
    clear(c) {
      this.buf.fill(pack(c));
    }
    px(x, y, c) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
      this.buf[y * this.w + x] = c;
    }
    // Bresenham: integer endpoints, exactly one pixel per step, no smoothing.
    line(x0, y0, x1, y1, c) {
      x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (;;) {
        this.px(x0, y0, c);
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
    }
    hline(x0, x1, y, c) { for (let x = Math.round(Math.min(x0, x1)); x <= Math.round(Math.max(x0, x1)); x++) this.px(x, Math.round(y), c); }
    vline(x, y0, y1, c) { for (let y = Math.round(Math.min(y0, y1)); y <= Math.round(Math.max(y0, y1)); y++) this.px(Math.round(x), y, c); }
    dashedH(x0, x1, y, c, on, off) {
      for (let x = Math.round(x0), i = 0; x <= Math.round(x1); x++, i++) if (i % (on + off) < on) this.px(x, Math.round(y), c);
    }
    rect(x0, y0, x1, y1, c) {
      for (let y = Math.round(Math.min(y0, y1)); y <= Math.round(Math.max(y0, y1)); y++) this.hline(x0, x1, y, c);
    }
    flush() { this.ctx.putImageData(this.img, 0, 0); }
  }

  // ---- scales ---------------------------------------------------------------------------------
  function niceStep(span, target) {
    const raw = span / target;
    const p = 10 ** Math.floor(Math.log10(raw));
    const m = raw / p;
    return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  }
  function timeTicks(max, target) {
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800].map((s) => s * 1000);
    const step = steps.find((s) => max / s <= target) || steps[steps.length - 1];
    const out = [];
    for (let v = 0; v <= max + 1e-9; v += step) out.push(v);
    return out;
  }
  function makeY(min, max, log) {
    if (log) {
      const lo = Math.floor(Math.log10(Math.max(min, 1e-12)));
      let hi = Math.ceil(Math.log10(Math.max(max, 1e-12)));
      if (hi <= lo) hi = lo + 1;
      const every = Math.max(1, Math.ceil((hi - lo) / 6));
      const ticks = [];
      for (let e = lo; e <= hi; e += every) ticks.push(10 ** e);
      return { min: 10 ** lo, max: 10 ** hi, log, ticks, f: (v) => (Math.log10(v) - lo) / (hi - lo) };
    }
    if (max === min) { max = min + 1; }
    const step = niceStep(max - min, 5);
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toPrecision(12));
    return { min: lo, max: hi, log, ticks, f: (v) => (v - lo) / (hi - lo) };
  }

  // ---- generic line chart ---------------------------------------------------------------
  const PAD = { l: 64, r: 12, t: 8, b: 22 };
  /** Every chart with a game-time x axis, so hover guidelines can be shared. */
  let TIME_CHARTS = [];

  function chart(parent, opts) {
    // opts: { title, height, t:[], lines:[{label,color,values,band?:{lo,hi}}], log, yFmt, yMin, yMax }
    const box = document.createElement("div");
    box.className = "chart";
    box.innerHTML = `<div class="chart-title">${opts.title}</div><div class="plot"><canvas></canvas><div class="labels"></div><div class="readout"></div></div>`;
    parent.appendChild(box);
    const plot = box.querySelector(".plot");
    const canvas = box.querySelector("canvas");
    const labels = box.querySelector(".labels");
    const readout = box.querySelector(".readout");
    const cssW = Math.max(240, Math.floor(plot.clientWidth));
    const cssH = opts.height || 180;
    plot.style.height = cssH + "px";
    const P = new Pix(canvas, cssW, cssH);
    const d = P.dpr;

    const ts = opts.t;
    const tMax = ts.length ? ts[ts.length - 1] : 1;
    let lo = Infinity, hi = -Infinity;
    for (const ln of opts.lines) {
      const arrs = [ln.values].concat(ln.band ? [ln.band.lo, ln.band.hi] : []);
      for (const a of arrs) for (const v of a) {
        if (v === null || !isFinite(v) || (opts.log && v <= 0)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!isFinite(lo)) { lo = opts.log ? 1 : 0; hi = opts.log ? 10 : 1; }
    if (opts.yMin !== undefined) lo = Math.min(lo, opts.yMin);
    if (opts.yMax !== undefined) hi = Math.max(hi, opts.yMax);
    const Y = makeY(lo, hi, opts.log);

    const x0 = PAD.l * d, x1 = (cssW - PAD.r) * d - 1, y0 = PAD.t * d, y1 = (cssH - PAD.b) * d - 1;
    const X = (t) => x0 + (tMax > 0 ? t / tMax : 0) * (x1 - x0);
    const Yp = (v) => y1 - Y.f(v) * (y1 - y0);

    const bg = rgb(T.backgroundprimary), grid = pack(rgb(T.well)), axis = pack(rgb(T.secondarydark));
    let labelHtml = "";
    function drawBase() {
      P.clear(bg);
      for (const v of Y.ticks) {
        const y = Math.round(Yp(v));
        P.hline(x0, x1, y, grid);
      }
      for (const t of timeTicks(tMax, 8)) P.vline(Math.round(X(t)), y0, y1, grid);
      // bands first, as solid pre-blended columns
      for (const ln of opts.lines) {
        if (!ln.band) continue;
        const c = pack(blend(ln.color, 0.28, T.backgroundprimary));
        for (let i = 0; i < ts.length; i++) {
          const a = ln.band.lo[i], b = ln.band.hi[i];
          if (a === null || b === null || (opts.log && (a <= 0 || b <= 0))) continue;
          const xa = Math.round(X(ts[i])), xb = i + 1 < ts.length ? Math.round(X(ts[i + 1])) - 1 : xa;
          for (let x = xa; x <= Math.max(xa, xb); x++) P.vline(x, Yp(a), Yp(b), c);
        }
      }
      for (const ln of opts.lines) {
        const c = pack(rgb(ln.color));
        let prev = null;
        for (let i = 0; i < ts.length; i++) {
          const v = ln.values[i];
          if (v === null || !isFinite(v) || (opts.log && v <= 0)) { prev = null; continue; }
          const pt = [X(ts[i]), Yp(v)];
          if (prev) P.line(prev[0], prev[1], pt[0], pt[1], c);
          else P.px(Math.round(pt[0]), Math.round(pt[1]), c);
          prev = pt;
        }
      }
      P.hline(x0, x1, y1, axis);
      P.vline(x0, y0, y1, axis);
    }
    drawBase();
    P.flush();
    const base = new Uint32Array(P.buf);

    const yf = opts.yFmt || fmt.num;
    for (const v of Y.ticks) labelHtml += `<span class="yl" style="top:${Yp(v) / d - 7}px;width:${PAD.l - 6}px">${yf(v)}</span>`;
    for (const t of timeTicks(tMax, 8)) labelHtml += `<span class="xl" style="left:${X(t) / d - 30}px;top:${cssH - PAD.b + 3}px">${dur(t)}</span>`;
    labels.innerHTML = labelHtml;

    if (opts.legend !== false && opts.lines.length > 1) {
      const lg = document.createElement("div");
      lg.className = "legend";
      lg.innerHTML = opts.lines.map((l) => `<span><i style="background:${l.color}"></i>${l.label}</span>`).join("");
      box.appendChild(lg);
    }

    attachHover({ canvas, P, base, ts, tMax, X, y0, y1, readout, cssW,
      body: (i) => opts.lines
        .filter((l) => l.values[i] !== null && l.values[i] !== undefined)
        .map((l) => `<div><i style="background:${l.color}"></i>${l.label}: ${yf(l.values[i])}${l.band && l.band.lo[i] !== null ? ` <span class="dim">[${yf(l.band.lo[i])} – ${yf(l.band.hi[i])}]</span>` : ""}</div>`)
        .join(""),
    });
  }

  /** Shared hover: a crisp guideline at the same game time on every time chart; readout only on the hovered one. */
  function attachHover({ canvas, P, base, ts, tMax, X, y0, y1, readout, cssW, body }) {
    const d = P.dpr;
    const cross = pack(rgb(T.secondary));
    function nearest(tt) {
      let i = 0, best = Infinity;
      for (let k = 0; k < ts.length; k++) { const dd = Math.abs(ts[k] - tt); if (dd < best) { best = dd; i = k; } }
      return i;
    }
    const self = {
      guide(tt, hovered) {
        P.buf.set(base);
        if (tt === null || !ts.length || tt > tMax) {
          P.flush();
          readout.style.display = "none";
          return;
        }
        const i = nearest(tt);
        P.vline(Math.round(X(ts[i])), y0, y1, cross);
        P.flush();
        if (!hovered) {
          readout.style.display = "none";
          return;
        }
        readout.innerHTML = `<div class="dim">${dur(ts[i])}</div>` + body(i);
        readout.style.display = "block";
        const left = X(ts[i]) / d + 10;
        readout.style.left = (left + 200 > cssW ? left - 220 : left) + "px";
      },
    };
    TIME_CHARTS.push(self);
    canvas.addEventListener("mousemove", (ev) => {
      const r = canvas.getBoundingClientRect();
      const mx = (ev.clientX - r.left) * d;
      const x0 = X(0), x1 = X(tMax);
      if (mx < x0 || mx > x1 || !ts.length) return;
      const tt = ((mx - x0) / (x1 - x0)) * tMax;
      for (const c of TIME_CHARTS) c.guide(tt, c === self);
    });
    canvas.addEventListener("mouseleave", () => {
      for (const c of TIME_CHARTS) c.guide(null, false);
    });
  }

  // ---- what members are doing ---------------------------------------------------------------
  function frame(parent, title, cssH, wide) {
    const box = document.createElement("div");
    box.className = wide ? "chart wide" : "chart";
    box.innerHTML = `<div class="chart-title">${title}</div><div class="plot"><canvas></canvas><div class="labels"></div><div class="readout"></div></div>`;
    parent.appendChild(box);
    const plot = box.querySelector(".plot");
    const cssW = Math.max(240, Math.floor(plot.clientWidth));
    plot.style.height = cssH + "px";
    const canvas = box.querySelector("canvas");
    const P = new Pix(canvas, cssW, cssH);
    return { box, canvas, P, cssW, cssH, labels: box.querySelector(".labels"), readout: box.querySelector(".readout") };
  }

  function taskLegend(box, names, colors, used) {
    const lg = document.createElement("div");
    lg.className = "legend";
    lg.innerHTML = names.map((n, k) => (used && !used[k] ? "" : `<span><i style="background:${colors[k]}"></i>${n}</span>`)).join("");
    box.appendChild(lg);
  }

  /** Stacked area of how many members are on each task, drawn as solid 1px columns. */
  function taskStack(parent, g) {
    const tk = g.tasks;
    const ts = g.t;
    const F = frame(parent, "Members per task", 200);
    const { P, cssW, cssH } = F;
    const d = P.dpr;
    const tMax = ts.length ? ts[ts.length - 1] : 1;
    let maxM = 1;
    for (let i = 0; i < ts.length; i++) {
      let sum = 0;
      for (const arr of tk.members) sum += arr[i] || 0;
      maxM = Math.max(maxM, sum);
    }
    const Y = makeY(0, Math.max(12, Math.ceil(maxM)), false);
    const x0 = PAD.l * d, x1 = (cssW - PAD.r) * d - 1, y0 = PAD.t * d, y1 = (cssH - PAD.b) * d - 1;
    const X = (t) => x0 + (tMax > 0 ? t / tMax : 0) * (x1 - x0);
    const Yp = (v) => y1 - Y.f(v) * (y1 - y0);
    const cols = tk.names.map((n, k) => pack(rgb(g.taskColors[k])));
    P.clear(rgb(T.backgroundprimary));
    for (const v of Y.ticks) P.hline(x0, x1, Yp(v), pack(rgb(T.well)));
    for (let i = 1; i < ts.length; i++) {
      const xa = Math.round(X(ts[i - 1])) + 1, xb = Math.round(X(ts[i]));
      let acc = 0;
      for (let k = 0; k < tk.names.length; k++) {
        const v = tk.members[k][i] || 0;
        if (v <= 0) continue;
        const ya = Math.round(Yp(acc)), yb = Math.round(Yp(acc + v));
        acc += v;
        if (ya - yb < 1) continue;
        for (let x = xa; x <= xb; x++) P.vline(x, yb + 1, ya, cols[k]);
      }
    }
    P.hline(x0, x1, y1, pack(rgb(T.secondarydark)));
    P.vline(x0, y0, y1, pack(rgb(T.secondarydark)));
    P.flush();
    const base = new Uint32Array(P.buf);
    let html = "";
    for (const v of Y.ticks) html += `<span class="yl" style="top:${Yp(v) / d - 7}px;width:${PAD.l - 6}px">${fmt.int(v)}</span>`;
    for (const t of timeTicks(tMax, 8)) html += `<span class="xl" style="left:${X(t) / d - 30}px;top:${cssH - PAD.b + 3}px">${dur(t)}</span>`;
    F.labels.innerHTML = html;
    const used = tk.totalMs.map((x) => x > 0);
    taskLegend(F.box, tk.names, g.taskColors, used);
    attachHover({ canvas: F.canvas, P, base, ts, tMax, X, y0, y1, readout: F.readout, cssW,
      body: (i) => tk.names
        .map((n, k) => [n, k, tk.members[k][i] || 0])
        .filter(([, , v]) => v > 0.005)
        .sort((a, b) => b[2] - a[2])
        .map(([n, k, v]) => `<div><i style="background:${g.taskColors[k]}"></i>${n}: ${v.toFixed(1)}</div>`)
        .join("") || `<div class="dim">no members</div>`,
    });
  }

  /** Total member-time per task as plain HTML bars. */
  function taskTotals(parent, g) {
    const tk = g.tasks;
    const total = tk.totalMs.reduce((a, b) => a + b, 0) || 1;
    const max = Math.max(...tk.totalMs, 1);
    const rows = tk.names
      .map((n, k) => [n, k, tk.totalMs[k]])
      .filter(([, , ms]) => ms > 0)
      .sort((a, b) => b[2] - a[2])
      .map(([n, k, ms]) =>
        `<div class="trow"><span class="tname">${n}</span><span class="tbar"><b style="width:${(ms / max) * 100}%;background:${g.taskColors[k]}"></b></span>` +
        `<span class="tval">${(ms / 3600000).toFixed(1)}h · ${((ms / total) * 100).toFixed(1)}%</span></div>`)
      .join("");
    const box = document.createElement("div");
    box.className = "chart";
    box.innerHTML = `<div class="chart-title">Total member-time per task</div><div class="tasks">${rows}</div>`;
    parent.appendChild(box);
  }

  /** One row per member, coloured by the task they spent most of each sample interval on. */
  function taskTimeline(parent, g) {
    const names = Object.keys(g.members);
    const ts = g.t;
    const rowH = 12;
    const cssH = PAD.t + names.length * rowH + PAD.b + 2;
    const F = frame(parent, "Member task timeline", cssH, true);
    const { P, cssW } = F;
    const d = P.dpr;
    const tMax = ts.length ? ts[ts.length - 1] : 1;
    const x0 = PAD.l * d, x1 = (cssW - PAD.r) * d - 1, y0 = PAD.t * d, y1 = (cssH - PAD.b) * d - 1;
    const X = (t) => x0 + (tMax > 0 ? t / tMax : 0) * (x1 - x0);
    const cols = g.tasks.names.map((n, k) => pack(rgb(g.taskColors[k])));
    P.clear(rgb(T.backgroundprimary));
    names.forEach((n, r) => {
      const ya = y0 + r * rowH * d + d, yb = y0 + (r + 1) * rowH * d - d;
      const task = g.members[n].task;
      for (let i = 1; i < ts.length; i++) {
        const k = task[i];
        if (k === null || k === undefined) continue;
        const xa = Math.round(X(ts[i - 1])) + 1, xb = Math.round(X(ts[i]));
        P.rect(xa, ya, Math.max(xa, xb), yb, cols[k]);
      }
    });
    P.hline(x0, x1, y1, pack(rgb(T.secondarydark)));
    P.vline(x0, y0, y1, pack(rgb(T.secondarydark)));
    P.flush();
    const base = new Uint32Array(P.buf);
    let html = names.map((n, r) => `<span class="yl" style="top:${PAD.t + r * rowH - 1}px;width:${PAD.l - 6}px">${n}</span>`).join("");
    for (const t of timeTicks(tMax, 8)) html += `<span class="xl" style="left:${X(t) / d - 30}px;top:${cssH - PAD.b + 3}px">${dur(t)}</span>`;
    F.labels.innerHTML = html;
    taskLegend(F.box, g.tasks.names, g.taskColors, g.tasks.totalMs.map((x) => x > 0));
    attachHover({ canvas: F.canvas, P, base, ts, tMax, X, y0, y1, readout: F.readout, cssW,
      body: (i) => names
        .map((n) => [n, g.members[n].task[i]])
        .filter(([, k]) => k !== null && k !== undefined)
        .map(([n, k]) => `<div><i style="background:${g.taskColors[k]}"></i>${n}: ${g.tasks.names[k]}</div>`)
        .join("") || `<div class="dim">no members</div>`,
    });
  }

  // ---- histogram --------------------------------------------------------------------------
  function histogram(parent, title, groups) {
    // groups: [{label,color,edgesMs,counts}]
    const box = document.createElement("div");
    box.className = "chart";
    box.innerHTML = `<div class="chart-title">${title}</div><div class="plot"><canvas></canvas><div class="labels"></div></div>`;
    parent.appendChild(box);
    const plot = box.querySelector(".plot");
    const cssW = Math.max(240, Math.floor(plot.clientWidth));
    const cssH = 180;
    plot.style.height = cssH + "px";
    const P = new Pix(box.querySelector("canvas"), cssW, cssH);
    const d = P.dpr;
    const nBins = Math.max(...groups.map((g) => g.counts.length));
    const edges = groups.reduce((a, g) => (g.edgesMs.length > a.length ? g.edgesMs : a), []);
    const maxC = Math.max(1, ...groups.flatMap((g) => g.counts));
    const Y = makeY(0, maxC, false);
    const x0 = PAD.l * d, x1 = (cssW - PAD.r) * d - 1, y0 = PAD.t * d, y1 = (cssH - PAD.b) * d - 1;
    const binW = (x1 - x0) / nBins;
    const Yp = (v) => y1 - Y.f(v) * (y1 - y0);
    P.clear(rgb(T.backgroundprimary));
    for (const v of Y.ticks) P.hline(x0, x1, Yp(v), pack(rgb(T.well)));
    groups.forEach((g, gi) => {
      const c = pack(rgb(g.color));
      const sub = binW / groups.length;
      g.counts.forEach((n, i) => {
        if (!n) return;
        const xa = Math.round(x0 + i * binW + gi * sub + 1);
        const xb = Math.round(x0 + i * binW + (gi + 1) * sub - 1);
        P.rect(xa, Yp(n), Math.max(xa, xb), y1, c);
      });
    });
    P.hline(x0, x1, y1, pack(rgb(T.secondarydark)));
    P.vline(x0, y0, y1, pack(rgb(T.secondarydark)));
    P.flush();
    let html = "";
    for (const v of Y.ticks) html += `<span class="yl" style="top:${Yp(v) / d - 7}px;width:${PAD.l - 6}px">${short(v)}</span>`;
    for (let i = 0; i < edges.length; i += 4) {
      html += `<span class="xl" style="left:${(x0 + i * binW) / d - 30}px;top:${cssH - PAD.b + 3}px">${fmt.ms(edges[i])}</span>`;
    }
    box.querySelector(".labels").innerHTML = html;
    if (groups.length > 1) {
      const lg = document.createElement("div");
      lg.className = "legend";
      lg.innerHTML = groups.map((g) => `<span><i style="background:${g.color}"></i>${g.label}</span>`).join("");
      box.appendChild(lg);
    }
  }

  // ---- page ---------------------------------------------------------------------------------
  const SERIES_CHARTS = [
    { key: "respect", title: "Respect", log: true },
    { key: "wantedPenalty", title: "Wanted level penalty", yFmt: fmt.penalty, yMin: 0 },
    { key: "territory", title: "Territory", yFmt: fmt.pct, yMin: 0, yMax: 1 },
    { key: "power", title: "Power", log: true },
    { key: "incomeRate", title: "Gang income", log: true, yFmt: fmt.rate },
    { key: "money", title: "Money", log: true, yFmt: fmt.money },
    { key: "rep", title: "Faction reputation", log: true },
    { key: "members", title: "Members", yFmt: fmt.int, yMin: 0, yMax: 12 },
    { key: "clashWinChanceMin", title: "Lowest clash win chance", yFmt: fmt.pct, yMin: 0, yMax: 1 },
  ];

  function section(title, note) {
    const s = document.createElement("section");
    s.innerHTML = `<h2>${title}</h2>` + (note ? `<p class="note">${note}</p>` : "") + `<div class="grid"></div>`;
    document.getElementById("charts").appendChild(s);
    return s.querySelector(".grid");
  }

  function render() {
    document.getElementById("charts").innerHTML = "";
    TIME_CHARTS = [];
    const groups = DATA.groups;
    const many = groups.some((g) => g.bands);
    const g1 = section(
      "Over game time",
      many ? "Lines are the median across seeds; shaded bands are p10–p90. Hover a chart for values." : "Hover a chart for values.",
    );
    for (const c of SERIES_CHARTS) {
      chart(g1, {
        title: c.title,
        t: groups[0].t,
        log: c.log,
        yFmt: c.yFmt,
        yMin: c.yMin,
        yMax: c.yMax,
        lines: groups.map((g) => ({
          label: g.label,
          color: g.color,
          values: g.bands ? g.bands[c.key].p50 : g.series[c.key],
          band: g.bands ? { lo: g.bands[c.key].p10, hi: g.bands[c.key].p90 } : null,
        })),
      });
    }

    for (const g of groups) {
      if (!g.tasks || !g.tasks.names.length) continue;
      const label = groups.length > 1 ? ` · ${g.label}` : "";
      const seedNote = many ? ` Shown for seed ${g.memberSeed}.` : "";
      const grid = section(
        "What members are doing" + label,
        "Counted at every gang update, using the task each member had when the game credited gains. " +
          "The timeline shows each member's main task in each sample interval." + seedNote,
      );
      taskStack(grid, g);
      taskTotals(grid, g);
      taskTimeline(grid, g);
    }

    for (const g of groups) {
      if (!g.members || !Object.keys(g.members).length) continue;
      const names = Object.keys(g.members);
      const stats = g.isHackingGang ? ["hack", "cha", "str", "def", "dex", "agi"] : ["str", "def", "dex", "agi", "hack", "cha"];
      const label = groups.length > 1 ? ` · ${g.label}` : "";
      const seedNote = g.memberSeed !== undefined && many ? ` Shown for seed ${g.memberSeed}.` : "";
      for (const [kind, title, note] of [
        ["asc", "Ascension multipliers (excluding equipment)", "The multiplier each member has earned from ascending."],
        ["total", "Ascension multipliers (including equipment)", "Ascension multiplier times the member's equipment and augmentation multipliers."],
        ["level", "Skill levels", "Each member's skill level. Drops are ascensions, which reset experience."],
      ]) {
        if (!g.members[names[0]][kind]) continue;
        const grid = section(title + label, note + seedNote);
        for (const st of stats) {
          chart(grid, {
            title: st,
            t: g.t,
            log: true,
            yFmt: kind === "level" ? fmt.num : fmt.mult,
            height: 150,
            legend: st === stats[0],
            lines: names.map((n, i) => ({ label: n, color: DATA.palette[i % DATA.palette.length], values: g.members[n][kind][st] })),
          });
        }
      }
    }

    const gh = section("Script thread holds", "How long the script held the thread each time it was woken, including ns calls. Log-spaced bins.");
    histogram(gh, "Holds per bin", groups.map((g) => ({ label: g.label, color: g.color, edgesMs: g.histogram.edgesMs, counts: g.histogram.counts })));
  }

  render();
  let rt = null;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(render, 150);
  });
})();
