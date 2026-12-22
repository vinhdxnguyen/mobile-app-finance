/* Four-week outlook. Pure functions on finished weekly bars, no DOM, no network.
   Five indicators are combined by ridge regression, one regression for each of the next four weeks,
   so the path may turn inside the four weeks. backtest() repeats the same steps at every past week with
   only the bars known then. Research tool, not advice. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.Forecast = factory(root.Core);
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';

  const DAY = 86400000;
  const H = 4;                // weeks ahead
  const FIRST = 39;           // first bar with every indicator (40-week average)
  const START = 104;          // first bar that is forecast in the past test: two years to learn from
  const MIN_BARS = 156;       // two years to learn from and one to be tested on
  const MIN_DAILY = 60;       // enough for the plain range when weekly history is short
  const EXPECTED_R2 = 0.02;   // set before any test: the indicators together explain about 2% of weekly moves
  const DRIFT_N = 100;        // the average weekly move is pulled towards zero as if 100 flat weeks had been seen
  const YEAR = 52;            // weekly moves that set the width of the range
  const Z80 = 1.2816;         // edges of the 80% range, in standard deviations
  const NEAR = 0.05;          // half width of the narrow range, as a share of the last close: 10% wide in total
  // How often the price was within NEAR of its start after 1, 2, 3 and 4 weeks, on 469 US stocks from 2014 to 2018,
  // by the standard deviation of their weekly moves (up to). Counted for NEAR = 5%: count again if NEAR changes.
  const NEAR_HELD = [
    [0.020, [0.97, 0.92, 0.84, 0.77]],
    [0.025, [0.96, 0.87, 0.80, 0.73]],
    [0.030, [0.93, 0.83, 0.74, 0.67]],
    [0.036, [0.89, 0.77, 0.67, 0.60]],
    [0.044, [0.85, 0.70, 0.61, 0.53]],
    [0.055, [0.80, 0.64, 0.54, 0.47]],
    [0.070, [0.71, 0.55, 0.46, 0.40]],
    [0.100, [0.64, 0.47, 0.38, 0.36]]
  ];
  const INDICATORS = ['Trend', 'MACD', 'RSI', 'Bollinger Bands', 'Support and resistance'];
  const P = INDICATORS.length, RIDGE = P / EXPECTED_R2;

  // ---------- indicators as numbers around zero, each from bars up to and including bar i ----------
  // Closeness to the nearest support minus closeness to the nearest resistance, distances in ATR.
  function levelBalance(bars, i, atr, fast, slow) {
    const close = bars[i].c, a = atr[i];
    const zz = Core.zigzag(bars.slice(0, i + 1), atr, 4), L = Core.legs(zz);
    const lv = [fast, slow];
    zz.pivots.filter(p => p.type === 'L').slice(-3).forEach(p => lv.push(p.p));
    zz.pivots.filter(p => p.type === 'H').slice(-4).forEach(p => lv.push(p.p));
    if (L.up) { const d = L.up.hi - L.up.lo; lv.push(L.up.hi, L.up.hi - 0.382 * d, L.up.hi - 0.5 * d, L.up.hi - 0.618 * d); }
    if (L.down) { const d = L.down.hi - L.down.lo; lv.push(L.down.lo, L.down.lo + 0.382 * d, L.down.lo + 0.5 * d, L.down.lo + 0.618 * d); }
    let sup = Infinity, res = Infinity;
    lv.forEach(p => { if (p <= close) sup = Math.min(sup, (close - p) / a); else res = Math.min(res, (p - close) / a); });
    return Math.exp(-sup) - Math.exp(-res);
  }

  // x[i] = the five indicator values at bar i, v[i] = ATR 14 as a share of price (the unit every move is measured in).
  function features(bars) {
    const c = bars.map(b => b.c);
    const e10 = Core.ema(c, 10), s40 = Core.sma(c, 40), r = Core.rsi(c, 14), bb = Core.bollinger(c, 20, 2), m = Core.macd(c), A = Core.atr(bars, 14);
    const x = [], v = [];
    for (let i = 0; i < bars.length; i++) {
      if (i < FIRST || !(A[i] > 0) || !(c[i] > 0)) { x.push(null); v.push(null); continue; }
      const vi = A[i] / c[i];
      v.push(vi);
      x.push([
        Math.log(e10[i] / s40[i]) / vi,
        m.hist[i] / A[i],
        (r[i] - 50) / 20,
        2 * bb.pctB[i] - 1,
        levelBalance(bars, i, A, e10[i], s40[i])
      ]);
    }
    return { x, v, lc: c.map(Math.log) };
  }

  // ---------- ridge regression from running sums ----------
  function sums() { return { n: 0, x: new Array(P).fill(0), xx: Array.from({ length: P }, () => new Array(P).fill(0)), y: 0, xy: new Array(P).fill(0) }; }
  function addRow(s, x, y) {
    s.n++; s.y += y;
    for (let a = 0; a < P; a++) { s.x[a] += x[a]; s.xy[a] += x[a] * y; for (let b = 0; b < P; b++) s.xx[a][b] += x[a] * x[b]; }
  }
  // Solves M b = q by elimination. M is symmetric and positive definite here.
  function solve(M, q) {
    const n = q.length, A = M.map((r, i) => r.concat(q[i]));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) { const f = A[j][i] / A[i][i]; for (let k = i; k <= n; k++) A[j][k] -= f * A[i][k]; }
    }
    const b = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let t = A[i][n]; for (let k = i + 1; k < n; k++) t -= A[i][k] * b[k]; b[i] = t / A[i][i]; }
    return b;
  }
  // The push of each indicator on one weekly step, in units of v: beta_j * (x_j - mean_j) / sd_j.
  function pushes(s, x, ridge) {
    const n = s.n, my = s.y / n, m = s.x.map(t => t / n);
    const sd = m.map((mj, j) => Math.sqrt(Math.max(s.xx[j][j] / n - mj * mj, 0)) || 1);
    const M = [], q = [];
    for (let a = 0; a < P; a++) {
      M.push([]);
      for (let b = 0; b < P; b++) M[a].push(n * (s.xx[a][b] / n - m[a] * m[b]) / (sd[a] * sd[b]) + (a === b ? ridge : 0));
      q.push((s.xy[a] - n * m[a] * my) / sd[a]);
    }
    const beta = solve(M, q);
    return beta.map((b, j) => b * (x[j] - m[j]) / sd[j]);
  }

  // ---------- chances from a normal spread of weekly moves ----------
  function normCdf(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const q = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z > 0 ? 1 - q : q;
  }
  // First two weeks, then the next two: 0 up-up, 1 up-down, 2 down-up, 3 down-down.
  function shapeOf(first, second) { return (first > 0 ? 0 : 2) + (second > 0 ? 0 : 1); }
  // mu: expected log move after each week, sd: standard deviation of one weekly log move.
  function chances(mu, sd) {
    const up = mu.map((m, k) => normCdf(m / (sd * Math.sqrt(k + 1))));
    const a = normCdf(mu[1] / (sd * Math.SQRT2)), b = normCdf((mu[3] - mu[1]) / (sd * Math.SQRT2));
    return { up, shape: [a * b, a * (1 - b), (1 - a) * b, (1 - a) * (1 - b)] };
  }

  // Walks through the bars once. visit(t, w) is called at every bar from START on, before that bar's future is used.
  // w: mu = expected log move after 1 to 4 weeks, sd = spread of the last 52 weekly moves, push = share of each indicator in each weekly step.
  function walk(bars, opt, visit) {
    const F = opt.features || features(bars), n = bars.length, lc = F.lc;
    const S = Array.from({ length: H }, sums);
    let sx = 0, sxx = 0;
    for (let t = 1; t < n; t++) {
      const r = lc[t] - lc[t - 1];
      sx += r; sxx += r * r;
      if (t > YEAR) { const old = lc[t - YEAR] - lc[t - YEAR - 1]; sx -= old; sxx -= old * old; }
      // targets that became known with the close of bar t, in units of v at the bar they start from
      for (let k = 1; k <= H; k++) { const s = t - k; if (s >= FIRST && F.x[s]) addRow(S[k - 1], F.x[s], (lc[s + k] - lc[s + k - 1]) / F.v[s]); }
      if (t < (opt.from == null ? START : opt.from) || !F.x[t] || !S[H - 1].n) continue;
      const v = F.v[t], drift = v * S[0].y / (S[0].n + DRIFT_N), push = S.map(s => pushes(s, F.x[t], opt.ridge || RIDGE).map(p => p * v));
      const mu = [];
      push.forEach((p, k) => mu.push((k ? mu[k - 1] : 0) + p.reduce((a, b) => a + b, drift)));
      const sd = Math.sqrt(Math.max(sxx / YEAR - (sx / YEAR) * (sx / YEAR), 0));
      if (sd > 0) visit(t, { lc, v, drift, push, mu, sd });
    }
  }

  // ---------- past test ----------
  // Mean and Newey-West t value (lag 3, because four-week windows overlap).
  function hacT(d) {
    const n = d.length, m = d.reduce((a, b) => a + b, 0) / n;
    let v = 0;
    for (let l = 0; l < H; l++) { let g = 0; for (let i = l; i < n; i++) g += (d[i] - m) * (d[i - l] - m); v += (l ? 2 * (1 - l / H) : 1) * g / n; }
    return { mean: m, t: v > 0 ? m / Math.sqrt(v / n) : 0 };
  }
  // Forecasts every past week with only the bars known then, and puts what happened next beside it.
  function backtest(bars, opt) {
    const rows = [];
    walk(bars, opt || {}, (t, w) => {
      if (t + H >= bars.length) return;
      const r = [1, 2, 3, 4].map(h => w.lc[t + h] - w.lc[t]), c = chances(w.mu, w.sd);
      rows.push({
        i: t, t: bars[t].t, v: w.v, mu: w.mu, drift: w.drift, r, up: c.up, shape: c.shape, half: [1, 2, 3, 4].map(h => Z80 * w.sd * Math.sqrt(h)),
        was: shapeOf(r[1], r[3] - r[1]), said: shapeOf(w.mu[1], w.mu[3] - w.mu[1])
      });
    });
    return rows;
  }
  // The few numbers the screen shows.
  function summary(rows) {
    const n = rows.length;
    if (!n) return null;
    const share = f => rows.filter(f).length / n, weeks = [0, 1, 2, 3];
    // squared error over the four weeks, in units of v * sqrt(weeks), against "no change" and against the average drift alone
    const miss = (x, m) => weeks.reduce((s, k) => s + (x.r[k] - m(k)) * (x.r[k] - m(k)) / (x.v * x.v * (k + 1)), 0);
    const none = rows.map(x => miss(x, () => 0)), flat = rows.map(x => miss(x, k => x.drift * (k + 1))), ours = rows.map(x => miss(x, k => x.mu[k]));
    const total = a => a.reduce((p, q) => p + q, 0), T0 = hacT(none.map((e, i) => e - ours[i])).t, T1 = hacT(flat.map((e, i) => e - ours[i])).t;
    return {
      n, windows: Math.floor(n / H), from: rows[0].t + 6 * DAY, to: rows[n - 1].t + 6 * DAY,
      hit: weeks.map(k => share(x => (x.mu[k] > 0) === (x.r[k] > 0))),
      rise: weeks.map(k => share(x => x.r[k] > 0)),
      inside: weeks.map(k => share(x => Math.abs(x.r[k]) <= x.half[k])),
      near: weeks.map(k => share(x => Math.abs(Math.exp(x.r[k]) - 1) <= NEAR)),
      skill: 1 - total(ours) / total(none), skillDrift: 1 - total(ours) / total(flat), tValue: Math.min(T0, T1),
      beats: Math.min(T0, T1) > 1.65, // one-sided 5% level
      shapeHit: share(x => x.said === x.was)
    };
  }

  // ---------- outlook from the newest finished bars ----------
  // The narrow range has the same width every week. What changes from week to week is how often it holds.
  const nearRange = close => ({ lo: close * (1 - NEAR), hi: close * (1 + NEAR) });
  function outlook(weekly, daily) {
    const n = weekly.length, out = { ok: false, tf: 'weekly', have: n, need: MIN_BARS };
    if (n >= MIN_BARS) {
      const F = features(weekly);
      let res = null;
      walk(weekly, { features: F, from: n - 1 }, (t, w) => {
        const close = weekly[t].c, c = chances(w.mu, w.sd);
        res = {
          ok: true, tf: 'weekly', asOf: weekly[t].t + 6 * DAY, close, near: nearRange(close),
          weeks: w.mu.map((m, k) => { const half = Z80 * w.sd * Math.sqrt(k + 1); return { end: weekly[t].t + (7 * k + 13) * DAY, mid: close * Math.exp(m), lo: close * Math.exp(-half), hi: close * Math.exp(half), up: c.up[k] }; }),
          said: shapeOf(w.mu[1], w.mu[3] - w.mu[1]), shape: c.shape, drift: w.drift, push: w.push, values: F.x[t], sd: w.sd, atrPct: w.v
        };
      });
      if (res) { res.test = summary(backtest(weekly, { features: F })); return res; }
      out.flat = true;
    }
    if (daily && daily.length >= MIN_DAILY) out.range = plainRange(daily);
    return out;
  }
  // No direction, only the usual size of moves: standard deviation of daily moves, scaled by the square root of time.
  // The history is too short to count how often the narrow range held, so that comes from stocks that move about as much
  // (held is null when the asset moves more than any group of them).
  function plainRange(daily) {
    const d = daily.slice(-250), n = d.length, r = [];
    for (let i = 1; i < n; i++) r.push(Math.log(d[i].c / d[i - 1].c));
    const m = r.reduce((a, b) => a + b, 0) / r.length, sd = Math.sqrt(r.reduce((a, b) => a + (b - m) * (b - m), 0) / r.length);
    const perWeek = 7 * DAY * (n - 1) / (d[n - 1].t - d[0].t), last = d[n - 1];
    const like = NEAR_HELD.find(q => sd * Math.sqrt(perWeek) <= q[0]);
    return {
      asOf: last.t, close: last.c, bars: n, near: nearRange(last.c), held: like ? like[1] : null,
      weeks: [1, 2, 3, 4].map(h => { const w = Z80 * sd * Math.sqrt(perWeek * h); return { end: last.t + 7 * h * DAY, lo: last.c * Math.exp(-w), hi: last.c * Math.exp(w) }; })
    };
  }
  return { INDICATORS, NEAR, MIN_BARS, MIN_DAILY, START, FIRST, RIDGE, features, walk, chances, shapeOf, backtest, summary, outlook, plainRange, hacT };
});
