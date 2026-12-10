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
  function esc(v) {
    return String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  }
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
  /** How many x-axis labels fit: about one per 70px, between 3 and 8. */
  function xTicks(cssW) {
    return Math.max(3, Math.min(8, Math.floor((cssW - PAD.l - PAD.r) / 70)));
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
      for (const t of timeTicks(tMax, xTicks(cssW))) P.vline(Math.round(X(t)), y0, y1, grid);
      // bands first, as solid pre-blended columns
      for (const ln of opts.lines) {
        if (!ln.band) continue;
        const c = pack(blend(ln.color, ln.bandAlpha ?? 0.28, T.backgroundprimary));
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
    for (const t of timeTicks(tMax, xTicks(cssW))) labelHtml += `<span class="xl" style="left:${X(t) / d - 30}px;top:${cssH - PAD.b + 3}px">${dur(t)}</span>`;
    labels.innerHTML = labelHtml;

    if (opts.legend !== false && opts.lines.length > 1) {
      const lg = document.createElement("div");
      lg.className = "legend";
      lg.innerHTML = opts.lines.map((l) => `<span><i style="background:${l.color}"></i>${l.label}</span>`).join("");
      box.appendChild(lg);
    }

    attachHover({ canvas, P, base, ts, tMax, X, y0, y1, readout, cssW,
      body: opts.body || ((i) => opts.lines
        .filter((l) => l.values[i] !== null && l.values[i] !== undefined)
        .map((l) => `<div><i style="background:${l.color}"></i>${l.label}: ${yf(l.values[i])}${l.band && l.band.lo[i] !== null ? ` <span class="dim">[${yf(l.band.lo[i])} – ${yf(l.band.hi[i])}]</span>` : ""}</div>`)
        .join("")),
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

  /** How many members are on each task: one 1px line per task (averaged over each sample interval). */
  /** Members per task, stacked: a 1px line at the top of each task's band over a light tint of its colour. */
  function taskLines(parent, g) {
    const tk = g.tasks;
    const used = tk.names.map((n, k) => [n, k]).filter(([, k]) => tk.totalMs[k] > 0);
    const n = g.t.length;
    const below = new Array(n).fill(0);
    const layers = used.map(([name, k]) => {
      const lo = below.slice();
      const hi = lo.map((v, i) => v + (tk.members[k][i] || 0));
      for (let i = 0; i < n; i++) below[i] = hi[i];
      return { label: name, color: g.taskColors[k], values: hi, band: { lo, hi }, bandAlpha: 0.1, raw: tk.members[k] };
    });
    const yf = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
    chart(parent, {
      title: "Members per task",
      t: g.t,
      yFmt: yf,
      yMin: 0,
      yMax: 12,
      lines: layers,
      body: (i) => layers.slice().reverse()
        .filter((l) => l.raw[i])
        .map((l) => `<div><i style="background:${l.color}"></i>${l.label}: ${yf(l.raw[i])}</div>`)
        .join("") || `<div class="dim">no members</div>`,
    });
  }

  /** Members on tasks that pay respect or money but paid them nothing, over time and in total. */
  function tooHard(parent, g) {
    const th = g.tooHard;
    chart(parent, {
      title: "Members on tasks too hard for them",
      t: g.t,
      yFmt: (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1)),
      yMin: 0,
      yMax: 1,
      lines: [{ label: "members", color: T.warning, values: th.members }],
    });
    const all = g.tasks.totalMs.reduce((a, b) => a + b, 0) || 1;
    const rows = (rec) => {
      const e = Object.entries(rec).sort((a, b) => b[1] - a[1]);
      const max = Math.max(1, ...e.map(([, v]) => v));
      return e.map(([n, ms]) =>
        `<div class="trow"><span class="tname">${esc(n)}</span><span class="tbar"><b style="width:${(ms / max) * 100}%;border-color:${T.warning}"></b></span>` +
        `<span class="tval">${dur(ms)}</span></div>`).join("");
    };
    const box = document.createElement("div");
    box.className = "chart";
    box.innerHTML = th.totalMs
      ? `<div class="chart-title">Too-hard member-time: ${dur(th.totalMs)} (${((th.totalMs / all) * 100).toFixed(1)}% of all member-time)</div>` +
        `<div class="note">${th.stretches.toLocaleString()} times a member was on a task their stats were too low to earn respect or money from. First at ${dur(th.firstAtMs)}.</div>` +
        `<div class="tasks"><div class="dim">by task</div>${rows(th.byTask)}<div class="dim" style="margin-top:8px">by member</div>${rows(th.byMember)}</div>`
      : `<div class="chart-title">Too-hard member-time: none</div><div class="note">Every member earned respect or money from every paying task they were on.</div>`;
    parent.appendChild(box);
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
        `<div class="trow"><span class="tname">${n}</span><span class="tbar"><b style="width:${(ms / max) * 100}%;border-color:${g.taskColors[k]}"></b></span>` +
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
    const grid = pack(rgb(T.well));
    P.clear(rgb(T.backgroundprimary));
    for (const t of timeTicks(tMax, xTicks(cssW))) P.vline(Math.round(X(t)), y0, y1, grid);
    const tick = 3 * d; // half-height of a switch tick
    names.forEach((n, r) => {
      const yc = Math.round(y0 + (r + 0.5) * rowH * d);
      const task = g.members[n].task;
      const other = g.members[n].other || [];
      let prev = null;
      for (let i = 1; i < ts.length; i++) {
        const k = task[i];
        if (k === null || k === undefined) { prev = null; continue; }
        const xa = Math.round(X(ts[i - 1])) + 1, xb = Math.max(xa, Math.round(X(ts[i])));
        P.hline(xa, xb, yc, cols[k]);
        // A tick where the main task changes, in the new task's colour.
        if (prev !== null && prev !== k) P.vline(xa, yc - tick, yc + tick, cols[k]);
        // Brief tasks inside the interval: a shorter tick per task, stacked above and below the line.
        const mask = other[i] || 0;
        if (mask) {
          let j = 0;
          for (let b = 0; b < 31; b++) {
            if (!(mask & (1 << b)) || !cols[b]) continue;
            const x = Math.min(xb, xa + j);
            P.vline(x, yc - tick + 1, yc - 1, cols[b]);
            P.vline(x, yc + 1, yc + tick - 1, cols[b]);
            j += 2;
          }
        }
        prev = k;
      }
    });
    P.hline(x0, x1, y1, pack(rgb(T.secondarydark)));
    P.vline(x0, y0, y1, pack(rgb(T.secondarydark)));
    P.flush();
    const base = new Uint32Array(P.buf);
    let html = names.map((n, r) => `<span class="yl" style="top:${PAD.t + r * rowH - 1}px;width:${PAD.l - 6}px">${n}</span>`).join("");
    for (const t of timeTicks(tMax, xTicks(cssW))) html += `<span class="xl" style="left:${X(t) / d - 30}px;top:${cssH - PAD.b + 3}px">${dur(t)}</span>`;
    F.labels.innerHTML = html;
    taskLegend(F.box, g.tasks.names, g.taskColors, g.tasks.totalMs.map((x) => x > 0));
    attachHover({ canvas: F.canvas, P, base, ts, tMax, X, y0, y1, readout: F.readout, cssW,
      body: (i) => names
        .map((n) => [n, g.members[n].task[i]])
        .filter(([, k]) => k !== null && k !== undefined)
        .map(([n, k]) => {
          const mask = (g.members[n].other || [])[i] || 0;
          const extra = g.tasks.names.filter((_, b) => mask & (1 << b));
          return `<div><i style="background:${g.taskColors[k]}"></i>${n}: ${g.tasks.names[k]}${extra.length ? ` <span class="dim">+ ${extra.join(", ")}</span>` : ""}</div>`;
        })
        .join("") || `<div class="dim">no members</div>`,
    });
  }

  // ---- hold-time PDF / CDF -----------------------------------------------------------------
  // Holds arrive as 1µs counts. Both charts use a linear time axis up to the largest p99.9 of the
  // runs shown, rounded to a nice bin width (about 100 bins); longer holds are counted as overflow.
  // PDF: share of holds in each bin. CDF: share of holds at or below each time.
  // The two charts share a hover guideline; only the hovered one shows a readout.
  /** Smallest 1-2-5 step at or above raw. */
  function ceilStep(raw) {
    const p = 10 ** Math.floor(Math.log10(raw));
    for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p;
    return 10 * p;
  }
  function fmtUs(us) {
    if (us < 1000) return parseFloat(us.toFixed(us < 10 ? 1 : 0)) + "µs";
    return parseFloat((us / 1000).toFixed(us < 10000 ? 2 : 1)) + "ms";
  }
  function holdCharts(parent, groups, noteEl) {
    // groups: [{label,color,counts,overUs}]
    const totals = groups.map((g) => g.counts.reduce((a, b) => a + b, 0) + g.overUs.length || 1);
    // p99.9 of each run, in µs
    const q = groups.map((g, gi) => {
      const want = 0.999 * totals[gi];
      let c = 0;
      for (let i = 0; i < g.counts.length; i++) { c += g.counts[i]; if (c >= want) return i + 1; }
      return Math.max(g.counts.length, ...g.overUs);
    });
    const top = Math.max(1, ...q);
    const w = ceilStep(top / 150);
    const nBins = Math.max(1, Math.ceil(top / w));
    const upper = nBins * w;
    const bins = groups.map((g) => {
      const b = new Array(nBins).fill(0);
      let over = g.overUs.length;
      g.counts.forEach((n, us) => { if (!n) return; const i = Math.floor(us / w); if (i < nBins) b[i] += n; else over += n; });
      return { b, over };
    });
    const share = bins.map((x, gi) => x.b.map((n) => n / totals[gi]));
    const cum = bins.map((x, gi) => { let c = 0; return x.b.map((n) => (c += n) / totals[gi]); });
    // Each chart's width: two per row unless the narrow-screen layout stacks them.
    const plotW = window.matchMedia("(max-width: 700px)").matches ? parent.clientWidth : (parent.clientWidth - 18) / 2;
    const xt = [];
    const xs = niceStep(upper, Math.max(3, Math.min(6, xTicks(plotW))));
    for (let v = 0; v <= upper + 1e-9; v += xs) xt.push(v);
    const overTxt = groups
      .map((g, gi) => bins[gi].over ? `${groups.length > 1 ? g.label + ": " : ""}${bins[gi].over.toLocaleString()} holds (${((bins[gi].over / totals[gi]) * 100).toFixed(2)}%) longer than ${fmtUs(upper)} not shown, longest ${fmtUs(Math.max(g.counts.length, ...g.overUs))}` : "")
      .filter(Boolean);
    if (noteEl) noteEl.innerHTML += ` Bins are ${fmtUs(w)} wide, up to ${fmtUs(upper)} (the p99.9 hold).` + (overTxt.length ? " " + overTxt.join("; ") + "." : "");
    const peers = [];
    const kinds = [
      {
        title: "Script hold time PDF",
        maxY: Math.max(1e-9, ...share.flat()) * 1.05,
        pts: (gi) => share[gi].map((v, i) => [(i + 0.5) * w, v]),
        at: (gi, i) => [(i + 0.5) * w, share[gi][i]],
        head: (i) => `${fmtUs(i * w)} – ${fmtUs((i + 1) * w)}`,
        row: (gi, i) => `${(share[gi][i] * 100).toFixed(2)}% <span class="dim">(${bins[gi].b[i].toLocaleString()} holds)</span>`,
      },
      {
        title: "Script hold time CDF",
        maxY: 1,
        pts: (gi) => [[0, 0], ...cum[gi].map((v, i) => [(i + 1) * w, v])],
        at: (gi, i) => [(i + 1) * w, cum[gi][i]],
        head: (i) => `≤ ${fmtUs((i + 1) * w)}`,
        row: (gi, i) => `${(cum[gi][i] * 100).toFixed(2)}% <span class="dim">(${Math.round(cum[gi][i] * totals[gi]).toLocaleString()} holds)</span>`,
      },
    ];
    for (const k of kinds) {
      const box = document.createElement("div");
      box.className = "chart";
      box.innerHTML = `<div class="chart-title">${k.title}</div><div class="plot"><canvas></canvas><div class="labels"></div><div class="readout"></div></div>`;
      parent.appendChild(box);
      const plot = box.querySelector(".plot");
      const canvas = box.querySelector("canvas");
      const readout = box.querySelector(".readout");
      const cssW = Math.max(240, Math.floor(plot.clientWidth));
      const cssH = 220;
      plot.style.height = cssH + "px";
      const P = new Pix(canvas, cssW, cssH);
      const d = P.dpr;
      const Y = makeY(0, k.maxY, false);
      const x0 = PAD.l * d, x1 = (cssW - PAD.r) * d - 1, y0 = (PAD.t + 8) * d, y1 = (cssH - PAD.b) * d - 1;
      const X = (us) => x0 + (us / upper) * (x1 - x0);
      const Yp = (v) => y1 - Y.f(v) * (y1 - y0);
      function draw(hiBin) {
        P.clear(rgb(T.backgroundprimary));
        for (const v of Y.ticks) P.hline(x0, x1, Yp(v), pack(rgb(T.well)));
        for (const v of xt) P.vline(Math.round(X(v)), y0, y1, pack(rgb(T.well)));
        if (hiBin >= 0) P.vline(Math.round(X(k.at(0, hiBin)[0])), y0, y1, pack(rgb(T.secondary)));
        groups.forEach((g, gi) => {
          const c = pack(rgb(g.color));
          let prev = null;
          for (const [us, v] of k.pts(gi)) {
            const pt = [Math.round(X(us)), Math.round(Yp(v))];
            if (prev) P.line(prev[0], prev[1], pt[0], pt[1], c);
            prev = pt;
          }
          if (hiBin >= 0) {
            const [us, v] = k.at(gi, hiBin);
            const x = Math.round(X(us)), y = Math.round(Yp(v));
            P.rect(x - 2 * d, y - 2 * d, x + 2 * d, y + 2 * d, c);
          }
        });
        P.hline(x0, x1, y1, pack(rgb(T.secondarydark)));
        P.vline(x0, y0, y1, pack(rgb(T.secondarydark)));
        P.flush();
      }
      draw(-1);
      let html = "";
      for (const v of Y.ticks) html += `<span class="yl" style="top:${Yp(v) / d - 7}px;width:${PAD.l - 6}px">${fmt.pct(v)}</span>`;
      for (const v of xt) html += `<span class="xl" style="left:${X(v) / d - 30}px;top:${cssH - PAD.b + 3}px">${fmtUs(v)}</span>`;
      box.querySelector(".labels").innerHTML = html;
      if (groups.length > 1) {
        const lg = document.createElement("div");
        lg.className = "legend";
        lg.innerHTML = groups.map((g) => `<span><i style="background:${g.color}"></i>${g.label}</span>`).join("");
        box.appendChild(lg);
      }
      const me = { draw, readout };
      peers.push(me);
      const hide = () => { for (const p of peers) { p.draw(-1); p.readout.style.display = "none"; } };
      canvas.addEventListener("mousemove", (ev) => {
        const r = canvas.getBoundingClientRect();
        const mx = (ev.clientX - r.left) * d;
        if (mx < x0 || mx > x1) return hide();
        const i = Math.min(nBins - 1, Math.max(0, Math.floor(((mx - x0) / (x1 - x0)) * nBins)));
        for (const p of peers) { p.draw(i); if (p !== me) p.readout.style.display = "none"; }
        readout.innerHTML =
          `<div class="dim">${k.head(i)}</div>` +
          groups.map((g, gi) => `<div><i style="background:${g.color}"></i>${groups.length > 1 ? g.label + ": " : ""}${k.row(gi, i)}</div>`).join("");
        readout.style.display = "block";
        const left = X(k.at(0, i)[0]) / d + 10;
        readout.style.left = (left + 260 > cssW ? Math.max(0, left - 280) : left) + "px";
      });
      canvas.addEventListener("mouseleave", hide);
    }
  }

  // ---- page ---------------------------------------------------------------------------------
  const SERIES_CHARTS = [
    { key: "respect", title: "Respect", log: true },
    { key: "wantedPenalty", title: "Wanted level penalty", yFmt: fmt.penalty, yMin: 0 },
    { key: "wanted", title: "Wanted level", log: true },
    { key: "territory", title: "Territory", yFmt: fmt.pct, yMin: 0, yMax: 1 },
    { key: "power", title: "Power", log: true },
    { key: "incomeRate", title: "Gang income", log: true, yFmt: fmt.rate },
    { key: "money", title: "Money", log: true, yFmt: fmt.money },
    { key: "rep", title: "Faction reputation", log: true },
    { key: "members", title: "Members", yFmt: fmt.int, yMin: 0, yMax: 12 },
    { key: "clashWinChanceMin", title: "Lowest clash win chance", yFmt: fmt.pct, yMin: 0, yMax: 1 },
  ];

  function section(title, note, gridClass) {
    const s = document.createElement("section");
    s.innerHTML = `<h2>${title}</h2>` + (note ? `<p class="note">${note}</p>` : "") + `<div class="grid ${gridClass || ""}"></div>`;
    document.getElementById("charts").appendChild(s);
    return s.querySelector(".grid");
  }

  function render() {
    document.getElementById("charts").innerHTML = "";
    TIME_CHARTS = [];
    const groups = DATA.groups;
    const many = groups.some((g) => g.bands);
    const t0 = groups[0].t;
    const step = t0.length > 1 ? t0[1] - t0[0] : 0;
    const stepTxt = step ? dur(step) : "one run";
    const g1 = section(
      "Over game time",
      (many ? "Lines are the median across seeds; shaded bands are p10–p90. " : "") +
        "Hover a chart for values.<br>" +
        `Sampled every ${stepTxt} of game time (set with --trace-interval). ` +
        "Anything shorter than that can look smaller than it was or be missed, " +
        "so an ascension's reset to level 1 usually doesn't show all the way down.",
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
          `The timeline shows each member's main task in each ${stepTxt} sample interval, with short ticks for other tasks done in that interval.` + seedNote,
      );
      taskLines(grid, g);
      taskTotals(grid, g);
      taskTimeline(grid, g);
      if (g.tooHard) tooHard(grid, g);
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
        ["level", "Skill levels", `Each member's skill level. Drops are ascensions, which reset experience. Sampled every ${stepTxt}, so a drop shows where the level was at the next sample, not the reset to 1.`],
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

    const gh = section("Script thread holds", "How long the script held the thread each time it was woken, including ns calls, timed to the microsecond. PDF is the share of holds in each bin; CDF is the share at or below each time.", "two");
    holdCharts(gh, groups.map((g) => ({ label: g.label, color: g.color, counts: g.histogram.counts, overUs: g.histogram.overUs })), gh.parentElement.querySelector(".note"));
  }

  render();
  let rt = null;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(render, 150);
  });
})();
