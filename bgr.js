/* Instruments for the bandgap page.

   1. Temperature instrument ([data-bgr-temp])
      V_EB (CTAT), the PTAT term G·V_T·ln 8 and their sum V_ref from -40 to 125 °C, with a
      knob for R1 = R2 that clicks through the drawn lengths of the final ngspice sweep
      (poly resistors, typical corner). The TC shown at each stop is the ngspice value.
      The curves are read from the ngspice exports in data/bgr_temp/ (one file per length:
      temperature, V(vref), V(x) = V_EB1; PTAT = V(vref) - V(x)). A length without a file
      falls back to a cubic model of V_ref(T) fitted to the sweep table:
        V_ref(T, R2) = f(T) + (R2 - 51.02 kΩ)/R3 · (k/q)(T + 273.15) ln 8
      where f is the final design's curve and the second term is the extra PTAT from a
      change in R2 (R3 sets the bias current, so V_EB does not change).
      The fit matches the sweep's TC to within 4% at every stop.

   2. Chopper instrument ([data-bgr-chop])
      The chopped output is V_ref,nom - A_OS·V_OS·m(t), with m(t) = -1 in the first half
      period (phase B) and +1 in the second (phase A), and the filter starts from the
      phase-A operating point, V_ref,nom - A_OS·V_OS. The RC filter (τ = 159 µs) is solved
      exactly for each half period, so ripple and settling follow the report's analysis. */

(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const minus = (s) => String(s).replace(/-/g, "−");

  /* ---------------- small SVG kit ---------------- */
  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  // text with an optional subscript: label(parent, x, y, ["V", "EB", " (CTAT)"], cls, anchor)
  function label(parent, x, y, parts, cls, anchor = "end") {
    const t = el("text", { x, y, class: cls, "text-anchor": anchor }, parent);
    const [a, sub, b] = Array.isArray(parts) ? parts : [parts];
    t.appendChild(document.createTextNode(a));
    if (sub) {
      const s = el("tspan", { "baseline-shift": "sub", "font-size": "0.75em" }, t);
      s.textContent = sub;
      if (b) { const r = el("tspan", { "baseline-shift": "baseline" }, t); r.textContent = b; }
    }
    return t;
  }
  function niceStep(range, count) {
    const raw = range / count, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }
  function ticks(lo, hi, count) {
    const s = niceStep(hi - lo, count), out = [];
    for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + s * 1e-9; v += s) out.push(Math.abs(v) < s * 1e-9 ? 0 : v);
    return { list: out, step: s };
  }
  const decimals = (step) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));

  // A plot panel: grid, axes, tick labels, and a clipped layer for traces.
  function panel(svg, o) {
    const X = (v) => o.L + ((v - o.x0) / (o.x1 - o.x0)) * (o.W - o.L - o.R);
    const Y = (v) => o.bot - ((v - o.y0) / (o.y1 - o.y0)) * (o.bot - o.top);
    const g = el("g", {}, svg);
    for (const v of o.xt) {
      el("line", { x1: X(v), x2: X(v), y1: o.top, y2: o.bot, class: "gridline" }, g);
      if (o.xfmt) label(g, X(v), o.bot + 18, o.xfmt(v), "tick", "middle");
    }
    for (const v of o.yt) {
      el("line", { x1: o.L, x2: o.W - o.R, y1: Y(v), y2: Y(v), class: "gridline" }, g);
      label(g, o.L - 8, Y(v) + 4, o.yfmt(v), "tick");
    }
    el("rect", { x: o.L, y: o.top, width: o.W - o.L - o.R, height: o.bot - o.top, class: "axis" }, g);
    if (o.ytitle) {
      const cy = (o.top + o.bot) / 2;
      const t = label(g, 14, cy, o.ytitle, "axis-title", "middle");
      t.setAttribute("transform", `rotate(-90 14 ${cy})`);
    }
    if (o.xtitle) label(g, (o.L + o.W - o.R) / 2, o.bot + 36, o.xtitle, "axis-title", "middle");
    const id = "clip" + Math.random().toString(36).slice(2, 9);
    const cp = el("clipPath", { id }, el("defs", {}, svg));
    el("rect", { x: o.L, y: o.top - 3, width: o.W - o.L - o.R, height: o.bot - o.top + 6 }, cp);
    const layer = el("g", { "clip-path": `url(#${id})` }, svg);
    return { X, Y, layer };
  }
  const pathOf = (pts, X, Y) => pts.map((p, i) => (i ? "L" : "M") + X(p[0]).toFixed(1) + " " + Y(p[1]).toFixed(1)).join("");
  const plotWidth = (node) => (node.clientWidth && node.clientWidth < 560 ? 480 : 760);

  /* ---------------- knob: a rotary switch over a list of values ---------------- */
  function makeKnob(node, values, start, onSet, describe) {
    const n = values.length, span = 270 / (n - 1);
    const valueEl = node.parentElement.querySelector(".ctl-value");
    let lines = "";
    const tickN = n <= 21 ? n : 21;
    for (let i = 0; i < tickN; i++) {
      const a = ((-135 + (270 * i) / (tickN - 1)) * Math.PI) / 180;
      const major = n <= 21 ? i === 0 || i === n - 1 : i % 5 === 0;
      const r1 = major ? 41 : 44;
      lines += `<line class="${major ? "major" : ""}" x1="${50 + r1 * Math.sin(a)}" y1="${50 - r1 * Math.cos(a)}" x2="${50 + 49 * Math.sin(a)}" y2="${50 - 49 * Math.cos(a)}"/>`;
    }
    node.innerHTML = `<svg class="scale" viewBox="0 0 100 100" aria-hidden="true">${lines}</svg><div class="skirt"></div><div class="cap"></div>`;
    node.setAttribute("role", "slider");
    node.tabIndex = 0;
    node.setAttribute("aria-valuemin", 0);
    node.setAttribute("aria-valuemax", n - 1);
    let idx = -1;

    function set(i) {
      i = Math.min(n - 1, Math.max(0, Math.round(i)));
      const changed = i !== idx;
      idx = i;
      node.style.setProperty("--a", -135 + span * idx + "deg");
      node.setAttribute("aria-valuenow", idx);
      const d = describe(values[idx]);
      if (valueEl) valueEl.textContent = d.text;
      node.setAttribute("aria-valuetext", d.speech);
      if (changed) { node.classList.remove("click"); void node.offsetWidth; node.classList.add("click"); onSet(values[idx]); }
    }
    let cx = 0, cy = 0, lastA = 0, turned = 0, i0 = 0;
    const angleOf = (e) => (Math.atan2(e.clientX - cx, cy - e.clientY) * 180) / Math.PI;
    node.addEventListener("pointerdown", (e) => {
      const r = node.getBoundingClientRect();
      cx = r.left + r.width / 2; cy = r.top + r.height / 2;
      lastA = angleOf(e); turned = 0; i0 = idx;
      node.setPointerCapture(e.pointerId); e.preventDefault(); node.focus();
    });
    node.addEventListener("pointermove", (e) => {
      if (!node.hasPointerCapture(e.pointerId)) return;
      if (Math.hypot(e.clientX - cx, e.clientY - cy) < 8) return;
      const a = angleOf(e);
      let d = a - lastA;
      if (d > 180) d -= 360; else if (d < -180) d += 360;
      lastA = a;
      turned = Math.min((n - 1 - i0) * span, Math.max(-i0 * span, turned + d));
      set(i0 + turned / span);
    });
    node.addEventListener("keydown", (e) => {
      const big = Math.max(1, Math.round(n / 10));
      const moves = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: big, PageDown: -big };
      if (e.key in moves) { e.preventDefault(); set(idx + moves[e.key]); }
      else if (e.key === "Home") { e.preventDefault(); set(0); }
      else if (e.key === "End") { e.preventDefault(); set(n - 1); }
    });
    set(start);
    return { set, index: () => idx, indexOf: (v) => values.indexOf(v) };
  }

  /* =====================================================================
     1. Temperature instrument
     ===================================================================== */
  const tempEl = document.querySelector("[data-bgr-temp]");
  if (tempEl) {
    const KQ = 8.617333e-5, LN8 = Math.log(8), R3 = 5.389, RFIN = 51.02;
    const C1 = 1.75811966e-5, C2 = -4.67188197e-7, C3 = -4.11114819e-10;   // fitted cubic, x = T - 27 °C
    const vref = (T, R) => {
      const x = T - 27;
      return 1.196 + C1 * x + C2 * x * x + C3 * x * x * x + ((R - RFIN) / R3) * KQ * (T + 273.15) * LN8;
    };
    const ptat = (T, R) => (R / R3) * KQ * (T + 273.15) * LN8;
    const veb = (T, R) => vref(T, R) - ptat(T, R);

    // ngspice sweep (report table): drawn length of R1 = R2 (µm), resistance at 27 °C (kΩ), TC (ppm/°C)
    const SWEEP = [
      [98.0, 49.729, 38.88], [98.5, 49.982, 33.53], [99.0, 50.235, 28.67], [99.5, 50.488, 24.33],
      [100.0, 50.742, 20.52], [100.4, 50.944, 17.7], [100.45, 50.97, 17.34], [100.5, 50.995, 17.03],
      [100.55, 51.02, 16.87], [100.6, 51.046, 17.23], [100.65, 51.071, 17.63], [100.7, 51.096, 18.03],
      [100.75, 51.122, 18.43], [101.0, 51.248, 20.48], [101.5, 51.502, 24.88], [102.0, 51.755, 29.62],
      [103.0, 52.261, 39.82], [104.1, 52.819, 52.28],
    ];
    const TEMPS = [];
    for (let t = -40; t <= 125; t++) TEMPS.push(t);

    // ngspice exports, one file per stop (data/bgr_temp/bgr_temp_L<length>.txt):
    // wrdata with wr_singlescale gives columns temperature, V(vref), V(x) = V_EB1.
    const DATA = {};
    const dataDir = tempEl.dataset.dir;
    function parseSweep(text) {
      const T = [], vr = [], ve = [];
      for (const line of text.split(/\r?\n/)) {
        const c = line.trim().split(/\s+/).map(Number);
        if (c.length < 3 || !c.every(Number.isFinite)) continue;        // header and blank lines
        T.push(c[0]); vr.push(c[1]); ve.push(c.length >= 4 ? c[3] : c[2]); // 4 columns if wr_singlescale was off
      }
      return T.length > 10 ? { T, vr, ve } : null;
    }
    function interp(xs, ys, x) {
      if (x <= xs[0]) return ys[0];
      const n = xs.length;
      if (x >= xs[n - 1]) return ys[n - 1];
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
      return ys[lo] + ((x - xs[lo]) / (xs[hi] - xs[lo])) * (ys[hi] - ys[lo]);
    }
    // V_ref, V_EB and the PTAT term at each temperature in TEMPS, from the export if loaded, else the model
    function curves(row) {
      const d = DATA[row[0]], R = row[1];
      if (d) {
        const vr = TEMPS.map((t) => interp(d.T, d.vr, t)), ve = TEMPS.map((t) => interp(d.T, d.ve, t));
        return { vr, ve, pt: vr.map((v, i) => v - ve[i]), sim: true };
      }
      return { vr: TEMPS.map((t) => vref(t, R)), ve: TEMPS.map((t) => veb(t, R)), pt: TEMPS.map((t) => ptat(t, R)), sim: false };
    }
    const at = (arr, t) => arr[Math.min(TEMPS.length - 1, Math.max(0, t + 40))];
    const slope = (arr, t) => { const i = Math.min(TEMPS.length - 2, Math.max(1, t + 40)); return (arr[i + 1] - arr[i - 1]) / 2; };

    // fixed range for the zoomed panel, across every stop
    let dlo = 0, dhi = 0;
    function setRange() {
      dlo = 0; dhi = 0;
      for (const r of SWEEP) {
        const c = curves(r), v27 = at(c.vr, 27);
        for (const v of c.vr) { const dd = (v - v27) * 1e3; dlo = Math.min(dlo, dd); dhi = Math.max(dhi, dd); }
      }
      dlo = Math.floor(dlo / 2) * 2; dhi = Math.ceil(dhi / 2) * 2;
    }
    setRange();

    const st = { row: SWEEP[8], T: 27 };
    const plotEl = tempEl.querySelector(".crt-plot");
    const roMain = tempEl.querySelector(".ro-main");
    const roCursor = tempEl.querySelector(".ro-cursor");

    function draw() {
      const R = st.row[1], W = plotWidth(plotEl), L = 58, RR = 16;
      const c = curves(st.row);
      const svg = el("svg", { viewBox: `0 0 ${W} 470`, role: "img" });
      const xt = [-40, -20, 0, 20, 40, 60, 80, 100, 120];
      const xfmt = (v) => minus(v);
      const series = (arr, scale = 1, off = 0) => TEMPS.map((t, i) => [t, (arr[i] - off) * scale]);

      // top: the two terms and their sum, in volts
      const top = panel(svg, {
        W, L, R: RR, top: 12, bot: 196, x0: -40, x1: 125, y0: 0, y1: 1.4,
        xt, yt: [0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4], yfmt: (v) => v.toFixed(1), ytitle: "Voltage (V)",
      });
      el("path", { d: pathOf(series(c.pt), top.X, top.Y), class: "tr-dim" }, top.layer);
      el("path", { d: pathOf(series(c.ve), top.X, top.Y), class: "tr-amber" }, top.layer);
      el("path", { d: pathOf(series(c.vr), top.X, top.Y), class: "tr-main" }, top.layer);
      label(svg, top.X(-36), top.Y(c.vr[0]) - 10, ["V", "ref", "  the sum, nearly flat"], "note", "start");
      label(svg, top.X(-36), top.Y(c.ve[0]) - 10, ["V", "EB", "  CTAT, falls ~1.7 mV/°C"], "note amber", "start");
      label(svg, top.X(-36), top.Y(c.pt[0]) + 20, ["G·V", "T", " ln 8  PTAT, rises with T"], "note dim", "start");

      // bottom: V_ref relative to its own 27 °C value, in mV
      const yb = ticks(dlo, dhi, 5);
      const bot = panel(svg, {
        W, L, R: RR, top: 238, bot: 422, x0: -40, x1: 125, y0: dlo, y1: dhi,
        xt, yt: yb.list, xfmt, yfmt: (v) => minus(v.toFixed(decimals(yb.step))), ytitle: "ΔVref (mV)",
        xtitle: "Temperature (°C)",
      });
      const v27 = at(c.vr, 27);
      const rel = series(c.vr, 1e3, v27);
      let iMax = 0, iMin = 0;
      rel.forEach((p, i) => { if (p[1] > rel[iMax][1]) iMax = i; if (p[1] < rel[iMin][1]) iMin = i; });
      const vmax = rel[iMax][1], vmin = rel[iMin][1];
      el("line", { x1: L, x2: W - RR, y1: bot.Y(vmax), y2: bot.Y(vmax), class: "ref" }, bot.layer);
      el("line", { x1: L, x2: W - RR, y1: bot.Y(vmin), y2: bot.Y(vmin), class: "ref" }, bot.layer);
      el("path", { d: pathOf(rel, bot.X, bot.Y), class: "tr-main" }, bot.layer);
      if (iMax > 0 && iMax < rel.length - 1) el("circle", { cx: bot.X(rel[iMax][0]), cy: bot.Y(vmax), r: 4, class: "marker" }, bot.layer);
      const span = (vmax - vmin).toFixed(2);
      label(svg, W - RR - 8, bot.Y(vmin) - 8, `spread ${span} mV over −40 to 125 °C`, "note", "end");
      // TC from the curve when it is ngspice data; the sweep table otherwise
      const tc = c.sim ? ((vmax - vmin) * 1e-3 / (v27 * 165)) * 1e6 : st.row[2];

      // where the two slopes cancel: the peak of V_ref (dV_EB/dT = -d(PTAT)/dT)
      if (iMax > 0 && iMax < rel.length - 1) {
        const tp = rel[iMax][0], xp = top.X(tp), right = tp < 95;
        el("line", { x1: xp, x2: xp, y1: 12, y2: 196, class: "zero-tc" }, svg);
        el("line", { x1: xp, x2: xp, y1: 238, y2: 422, class: "zero-tc" }, svg);
        label(svg, xp + (right ? 6 : -6), top.Y(0.12), `slopes cancel at ${minus(tp)} °C`, "note zero", right ? "start" : "end");
      } else {
        label(svg, W - RR - 8, top.Y(0.12), "slopes never cancel in this range", "note zero", "end");
      }

      // cursor at the chosen temperature
      const T = st.T, xc = top.X(T);
      el("line", { x1: xc, x2: xc, y1: 12, y2: 196, class: "cursor" }, svg);
      el("line", { x1: xc, x2: xc, y1: 238, y2: 422, class: "cursor" }, svg);
      el("circle", { cx: xc, cy: top.Y(at(c.vr, T)), r: 4, class: "dot" }, svg);
      el("circle", { cx: xc, cy: top.Y(at(c.ve, T)), r: 4, class: "dot amber" }, svg);
      el("circle", { cx: xc, cy: top.Y(at(c.pt, T)), r: 4, class: "dot" }, svg);
      el("circle", { cx: xc, cy: bot.Y((at(c.vr, T) - v27) * 1e3), r: 4, class: "dot" }, svg);

      svg.setAttribute("aria-label",
        `V_ref against temperature for R1 = R2 = ${R.toFixed(2)} kilohms: ${span} millivolts of spread from minus 40 to 125 degrees, ` +
        `temperature coefficient ${tc.toFixed(2)} ppm per degree` + (c.sim ? ", from the ngspice export." : ", from the ngspice sweep table."));
      plotEl.replaceChildren(svg);

      const src = c.sim ? `<span class="src">Source: ngspice export</span>` : `<span class="src">Source: <i>model fitted to the ngspice sweep</i></span>`;
      roMain.innerHTML =
        `<span>R<sub>1</sub> = R<sub>2</sub> <b>${R.toFixed(3)} kΩ</b> (L = ${st.row[0].toFixed(2)} µm)</span>` +
        `<span>V<sub>ref</sub>(27 °C) <b>${v27.toFixed(4)} V</b></span>` +
        `<span>TC <b${st.row[0] === 100.55 ? "" : ' class="amber"'}>${tc.toFixed(2)} ppm/°C</b></span>` + src;
      const mv = (x) => minus((x * 1e3).toFixed(3));
      roCursor.innerHTML =
        `<span>T <b>${minus(T)} °C</b></span>` +
        `<span class="k-amber">V<sub>EB</sub> <b>${(at(c.ve, T) * 1e3).toFixed(1)} mV</b></span>` +
        `<span>PTAT <b>${(at(c.pt, T) * 1e3).toFixed(1)} mV</b></span>` +
        `<span>V<sub>ref</sub> <b>${at(c.vr, T).toFixed(4)} V</b></span>` +
        `<span>Slopes: V<sub>EB</sub> <b class="amber">${mv(slope(c.ve, T))}</b>` +
        ` + PTAT <b>+${mv(slope(c.pt, T))}</b> = <b>${mv(slope(c.vr, T))} mV/°C</b></span>`;
    }

    let pending = 0;
    const redraw = () => { cancelAnimationFrame(pending); pending = requestAnimationFrame(draw); };
    const presetBtns = Array.from(tempEl.querySelectorAll("[data-preset-l]"));
    const syncPresets = () => presetBtns.forEach((b) => b.setAttribute("aria-pressed", String(parseFloat(b.dataset.presetL) === st.row[0])));

    const rKnob = makeKnob(tempEl.querySelector(".knob[data-param=r]"), SWEEP, 8,
      (row) => { st.row = row; syncPresets(); redraw(); },
      (row) => ({ text: row[1].toFixed(2) + " kΩ", speech: `${row[1].toFixed(2)} kilohms, TC ${row[2]} ppm per degree` }));
    makeKnob(tempEl.querySelector(".knob[data-param=t]"), TEMPS, TEMPS.indexOf(27),
      (t) => { st.T = t; redraw(); },
      (t) => ({ text: minus(t) + " °C", speech: `${t} degrees Celsius` }));
    presetBtns.forEach((b) => b.addEventListener("click", () => {
      rKnob.set(SWEEP.findIndex((r) => r[0] === parseFloat(b.dataset.presetL)));
    }));
    syncPresets();
    draw();
    let rt = 0;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(draw, 150); });

    // Swap in the ngspice exports as they load; any length without a file keeps the model.
    if (dataDir) {
      Promise.all(SWEEP.map((r) =>
        fetch(`${dataDir}bgr_temp_L${r[0]}.txt`, { cache: "no-cache" })
          .then((res) => (res.ok ? res.text() : null))
          .then((txt) => { const d = txt && parseSweep(txt); if (d) DATA[r[0]] = d; })
          .catch(() => {})
      )).then(() => { if (Object.keys(DATA).length) { setRange(); draw(); } });
    }
  }

  /* =====================================================================
     2. Chopper instrument
     ===================================================================== */
  const chopEl = document.querySelector("[data-bgr-chop]");
  if (chopEl) {
    const AOS = 11.5, TAU = 159e-6, TEND = 1.5e-3;
    const VOS = [];
    for (let v = -250; v <= 300; v += 2) VOS.push(v / 10);          // mV, 0.2 mV steps
    const FCH = [10e3, 20e3, 50e3, 100e3, 200e3];
    const st = { vos: 7.6, f: 100e3, chop: true };
    const plotEl = chopEl.querySelector(".crt-plot");
    const roEl = chopEl.querySelector(".ro-main");
    const fmtF = (f) => (f >= 1e3 ? f / 1e3 + " kHz" : f + " Hz");

    // Exact RC response to the chopped square wave; values in volts relative to V_ref,nom.
    function simulate() {
      const A = AOS * st.vos * 1e-3, T = 1 / st.f, half = T / 2;
      if (!st.chop) return { A, T, ref: [[0, -A], [TEND, -A]], vf: [[0, -A], [TEND, -A]], ends: [], pp: 0, settle: 0 };
      const ref = [], vf = [], ends = [];
      let v = -A;                                               // phase-A operating point at t = 0
      const nHalf = Math.ceil(TEND / half - 1e-9), K = 6;
      for (let j = 0; j < nHalf; j++) {
        const t0 = j * half, dur = Math.min(half, TEND - t0);
        const u = j % 2 === 0 ? A : -A;                         // phase B first: V_ref = nom + A
        ref.push([t0, u], [t0 + dur, u]);
        for (let k = j ? 1 : 0; k <= K; k++) {
          const t = t0 + (dur * k) / K;
          vf.push([t, u + (v - u) * Math.exp(-(t - t0) / TAU)]);
        }
        v = u + (v - u) * Math.exp(-dur / TAU);
        ends.push([t0 + dur, v]);
      }
      const pp = 2 * Math.abs(A) * Math.tanh(T / (4 * TAU));
      const tol = pp / 2 + 1e-3;
      let settle = 0;
      for (const p of [[0, -A], ...ends]) if (Math.abs(p[1]) > tol) settle = p[0];
      return { A, T, ref, vf, ends, pp, settle };
    }

    function draw() {
      const s = simulate(), W = plotWidth(plotEl), L = 62, RR = 16;
      const svg = el("svg", { viewBox: `0 0 ${W} 480`, role: "img" });

      // top: the whole transient
      const m = Math.max(Math.abs(s.A) * 1e3 * 1.15, 2), ys = niceStep(m, 2);
      const ymax = Math.ceil(m / ys) * ys;
      const yt = ticks(-ymax, ymax, 4);
      const top = panel(svg, {
        W, L, R: RR, top: 12, bot: 196, x0: 0, x1: TEND * 1e3, y0: -ymax, y1: ymax,
        xt: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5], xfmt: (v) => v + "", yt: yt.list,
        yfmt: (v) => minus(v.toFixed(decimals(yt.step))), ytitle: "Vref − nom. (mV)", xtitle: "Time (ms)",
      });
      const ms = (p) => [p[0] * 1e3, p[1] * 1e3];
      el("line", { x1: L, x2: W - RR, y1: top.Y(0), y2: top.Y(0), class: "ref" }, top.layer);
      el("path", { d: pathOf(s.ref.map(ms), top.X, top.Y), class: "tr-chop" }, top.layer);
      el("path", { d: pathOf(s.vf.map(ms), top.X, top.Y), class: "tr-main" }, top.layer);
      if (st.chop && s.settle > 0) {
        const xs = top.X(s.settle * 1e3);
        el("line", { x1: xs, x2: xs, y1: 12, y2: 196, class: "cursor" }, svg);
        label(svg, Math.min(xs + 6, W - RR - 120), 30, `settled ${(s.settle * 1e3).toFixed(2)} ms`, "note", "start");
      }

      // bottom: the last four chopping periods (filter output only)
      const t1 = TEND, t0 = st.chop ? TEND - 4 * s.T : TEND - 40e-6;
      const centre = st.chop ? 0 : -s.A * 1e3;
      const hz = st.chop ? Math.max((s.pp / 2) * 1e3 * 1.6, 0.05) : 2;
      const zt = ticks(centre - hz, centre + hz, 4);
      const tUnit = (s.T * 4 > 200e-6 || !st.chop) ? 1e3 : 1e6;      // ms or µs
      const zx = ticks(0, (t1 - t0) * tUnit, 4);
      const bot = panel(svg, {
        W, L, R: RR, top: 250, bot: 434, x0: 0, x1: (t1 - t0) * tUnit, y0: centre - hz, y1: centre + hz,
        xt: zx.list, xfmt: (v) => (v + (t0 * tUnit)).toFixed(tUnit === 1e3 ? 2 : 0), yt: zt.list,
        yfmt: (v) => minus(v.toFixed(decimals(zt.step))), ytitle: "Vf − nom. (mV)",
        xtitle: tUnit === 1e3 ? "Time (ms), steady state" : "Time (µs), steady state",
      });
      if (st.chop) {
        const half = s.T / 2;
        for (let j = Math.floor(t0 / half); j * half < t1; j++) {
          if (j % 2 === 1) {                                          // phase A: the unchopped connection
            const a = Math.max(t0, j * half), b = Math.min(t1, (j + 1) * half);
            el("rect", { x: bot.X((a - t0) * tUnit), y: 250, width: bot.X((b - t0) * tUnit) - bot.X((a - t0) * tUnit), height: 184, class: "phase-a" }, bot.layer);
          }
        }
      }
      el("line", { x1: L, x2: W - RR, y1: bot.Y(0), y2: bot.Y(0), class: "ref" }, bot.layer);
      const zpts = st.chop
        ? s.vf.filter((p) => p[0] >= t0 - 1e-12).map((p) => [(p[0] - t0) * tUnit, p[1] * 1e3])
        : [[0, centre], [(t1 - t0) * tUnit, centre]];
      el("path", { d: pathOf(zpts, bot.X, bot.Y), class: "tr-main" }, bot.layer);
      if (st.chop) label(svg, W - RR - 8, 268, `${(s.pp * 1e3).toFixed(2)} mV p-p; before the filter ±${Math.abs(s.A * 1e3).toFixed(1)} mV, off scale`, "note", "end");
      else label(svg, W - RR - 8, 268, "no chopping: a fixed error, no ripple", "note", "end");

      svg.setAttribute("aria-label", st.chop
        ? `Chopped bandgap output and RC filter output for a ${st.vos} millivolt offset at ${fmtF(st.f)}: ripple ${(s.pp * 1e3).toFixed(2)} millivolts peak to peak, settling in ${(s.settle * 1e3).toFixed(2)} milliseconds.`
        : `Unchopped bandgap output for a ${st.vos} millivolt offset: a fixed error of ${(-s.A * 1e3).toFixed(1)} millivolts.`);
      plotEl.replaceChildren(svg);

      const err = -s.A * 1e3;
      roEl.innerHTML = st.chop
        ? `<span>Before filter <b class="k-amber">${(2 * Math.abs(s.A) * 1e3).toFixed(1)} mV p-p</b></span>` +
          `<span>After filter <b>${(s.pp * 1e3).toFixed(2)} mV p-p</b></span>` +
          `<span>Settles in <b>${(s.settle * 1e3).toFixed(2)} ms</b></span>` +
          `<span>Average error <b>0.0 mV</b></span>`
        : `<span>Output error <b${Math.abs(err) > 5 ? ' class="warn"' : ""}>${minus(err.toFixed(1))} mV</b></span>` +
          `<span>= −A<sub>OS</sub>·V<sub>OS</sub>, A<sub>OS</sub> <b>11.5</b></span>`;
    }

    let pending = 0;
    const redraw = () => { cancelAnimationFrame(pending); pending = requestAnimationFrame(draw); };
    const modeBtns = Array.from(chopEl.querySelectorAll("[data-mode]"));
    const syncModes = () => modeBtns.forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.mode === "on") === st.chop)));
    modeBtns.forEach((b) => b.addEventListener("click", () => { st.chop = b.dataset.mode === "on"; syncModes(); redraw(); }));

    makeKnob(chopEl.querySelector(".knob[data-param=vos]"), VOS, VOS.indexOf(7.6),
      (v) => { st.vos = v; redraw(); },
      (v) => ({ text: minus(v.toFixed(1)) + " mV", speech: `${v} millivolts of offset` }));
    makeKnob(chopEl.querySelector(".knob[data-param=fch]"), FCH, FCH.indexOf(100e3),
      (f) => { st.f = f; redraw(); },
      (f) => ({ text: fmtF(f), speech: `chopping at ${f / 1e3} kilohertz` }));
    syncModes();
    draw();
    let rt = 0;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(draw, 150); });
  }
})();
