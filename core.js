/* Core maths for the price monitor. Pure functions, no DOM, no network.
   Every level is calculated from completed past bars only. Research tool, not advice. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- basic indicators ----------
  function sma(a, n) {
    const out = new Array(a.length).fill(null);
    let s = 0;
    for (let i = 0; i < a.length; i++) {
      s += a[i];
      if (i >= n) s -= a[i - n];
      if (i >= n - 1) out[i] = s / n;
    }
    return out;
  }

  // EMA seeded with the SMA of the first n values.
  function ema(a, n) {
    const out = new Array(a.length).fill(null);
    if (a.length < n) return out;
    let s = 0;
    for (let i = 0; i < n; i++) s += a[i];
    let e = s / n;
    out[n - 1] = e;
    const k = 2 / (n + 1);
    for (let i = n; i < a.length; i++) {
      e = a[i] * k + e * (1 - k);
      out[i] = e;
    }
    return out;
  }

  // RSI with Wilder smoothing.
  function rsi(c, n) {
    n = n || 14;
    const out = new Array(c.length).fill(null);
    if (c.length <= n) return out;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) {
      const d = c[i] - c[i - 1];
      if (d > 0) g += d; else l -= d;
    }
    g /= n; l /= n;
    const val = () => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
    out[n] = val();
    for (let i = n + 1; i < c.length; i++) {
      const d = c[i] - c[i - 1];
      g = (g * (n - 1) + Math.max(d, 0)) / n;
      l = (l * (n - 1) + Math.max(-d, 0)) / n;
      out[i] = val();
    }
    return out;
  }

  // Bollinger Bands: n-period SMA +/- k population standard deviations.
  function bollinger(c, n, k) {
    n = n || 20; k = k || 2;
    const len = c.length;
    const mid = new Array(len).fill(null), up = mid.slice(), lo = mid.slice(), pctB = mid.slice(), bw = mid.slice();
    for (let i = n - 1; i < len; i++) {
      let s = 0;
      for (let j = i - n + 1; j <= i; j++) s += c[j];
      const m = s / n;
      let v = 0;
      for (let j = i - n + 1; j <= i; j++) v += (c[j] - m) * (c[j] - m);
      const sd = Math.sqrt(v / n);
      mid[i] = m; up[i] = m + k * sd; lo[i] = m - k * sd;
      pctB[i] = sd === 0 ? 0.5 : (c[i] - lo[i]) / (up[i] - lo[i]);
      bw[i] = m === 0 ? 0 : (up[i] - lo[i]) / m;
    }
    return { mid, up, lo, pctB, bw };
  }

  // ATR with Wilder smoothing. First value at index n = mean of TR[1..n].
  function atr(bars, n) {
    n = n || 14;
    const len = bars.length;
    const out = new Array(len).fill(null);
    if (len <= n) return out;
    const tr = new Array(len).fill(0);
    for (let i = 1; i < len; i++) {
      const b = bars[i], pc = bars[i - 1].c;
      tr[i] = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    }
    let s = 0;
    for (let i = 1; i <= n; i++) s += tr[i];
    let a = s / n;
    out[n] = a;
    for (let i = n + 1; i < len; i++) {
      a = (a * (n - 1) + tr[i]) / n;
      out[i] = a;
    }
    return out;
  }

  function macd(c, f, s, g) {
    f = f || 12; s = s || 26; g = g || 9;
    const ef = ema(c, f), es = ema(c, s);
    const line = c.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
    const start = line.findIndex(v => v != null);
    const signal = new Array(c.length).fill(null), hist = signal.slice();
    if (start >= 0) {
      const sig = ema(line.slice(start), g);
      for (let i = 0; i < sig.length; i++) {
        if (sig[i] != null) { signal[start + i] = sig[i]; hist[start + i] = line[start + i] - sig[i]; }
      }
    }
    return { line, signal, hist };
  }

  // ---------- bars ----------
  const DAY = 86400000;
  // Monday 00:00 UTC of the week a timestamp falls in.
  function weekStart(t) {
    const d = new Date(t);
    const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * DAY;
  }
  function weeklyFromDaily(daily) {
    const out = [];
    let cur = null;
    for (const b of daily) {
      const w = weekStart(b.t);
      if (!cur || cur.t !== w) {
        cur = { t: w, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 };
        out.push(cur);
      } else {
        if (b.h > cur.h) cur.h = b.h;
        if (b.l < cur.l) cur.l = b.l;
        cur.c = b.c;
        cur.v += b.v || 0;
      }
    }
    return out;
  }

  // First day (00:00 UTC) of the month a timestamp falls in.
  function monthStart(t) {
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  function monthlyFromDaily(daily) {
    const out = [];
    let cur = null;
    for (const b of daily) {
      const m = monthStart(b.t);
      if (!cur || cur.t !== m) {
        cur = { t: m, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 };
        out.push(cur);
      } else {
        if (b.h > cur.h) cur.h = b.h;
        if (b.l < cur.l) cur.l = b.l;
        cur.c = b.c;
        cur.v += b.v || 0;
      }
    }
    return out;
  }

  // ---------- swing structure ----------
  // Causal ATR zigzag. A pivot is confirmed when the close reverses from the running
  // extreme by mult x ATR (the ATR as of that bar), so confirmed pivots never change.
  // opt.log: measure the reversal as a share of price (log move against ATR as a share of price), which suits
  //   histories where the price level changes several-fold.
  // opt.breaks: a close through the previous confirmed pivot also confirms the reversal.
  function zigzag(bars, atrArr, mult, opt) {
    opt = opt || {};
    const piv = [];
    const start = atrArr.findIndex(v => v != null);
    if (start < 0) return { pivots: piv, dir: 0, run: null };
    let dir = 0;
    let hi = { i: start, p: bars[start].h }, lo = { i: start, p: bars[start].l };
    const lowestFrom = (a, b) => { let m = { i: a, p: bars[a].l }; for (let j = a + 1; j <= b; j++) if (bars[j].l < m.p) m = { i: j, p: bars[j].l }; return m; };
    const highestFrom = (a, b) => { let m = { i: a, p: bars[a].h }; for (let j = a + 1; j <= b; j++) if (bars[j].h > m.p) m = { i: j, p: bars[j].h }; return m; };
    for (let i = start + 1; i < bars.length; i++) {
      const b = bars[i], th = mult * atrArr[i];
      const lastPiv = piv.length ? piv[piv.length - 1] : null;
      const fellBy = from => (opt.log ? Math.log(from / b.c) >= th / b.c : b.c <= from - th);
      const roseBy = from => (opt.log ? Math.log(b.c / from) >= th / b.c : b.c >= from + th);
      if (dir === 0) {
        if (b.h > hi.p) hi = { i, p: b.h };
        if (b.l < lo.p) lo = { i, p: b.l };
        if (hi.i < i && fellBy(hi.p)) {
          if (lo.i < hi.i) piv.push({ i: lo.i, p: lo.p, type: 'L', at: i, seed: true });
          piv.push({ i: hi.i, p: hi.p, type: 'H', at: i });
          dir = -1; lo = lowestFrom(hi.i + 1, i);
        } else if (lo.i < i && roseBy(lo.p)) {
          if (hi.i < lo.i) piv.push({ i: hi.i, p: hi.p, type: 'H', at: i, seed: true });
          piv.push({ i: lo.i, p: lo.p, type: 'L', at: i });
          dir = 1; hi = highestFrom(lo.i + 1, i);
        }
      } else if (dir === 1) {
        if (b.h > hi.p) hi = { i, p: b.h };
        if (hi.i < i && (fellBy(hi.p) || (opt.breaks && lastPiv && lastPiv.type === 'L' && b.c < lastPiv.p))) {
          piv.push({ i: hi.i, p: hi.p, type: 'H', at: i });
          dir = -1; lo = lowestFrom(hi.i + 1, i);
        }
      } else {
        if (b.l < lo.p) lo = { i, p: b.l };
        if (lo.i < i && (roseBy(lo.p) || (opt.breaks && lastPiv && lastPiv.type === 'H' && b.c > lastPiv.p))) {
          piv.push({ i: lo.i, p: lo.p, type: 'L', at: i });
          dir = 1; hi = highestFrom(lo.i + 1, i);
        }
      }
    }
    const run = dir === 1 ? { i: hi.i, p: hi.p, type: 'H' } : dir === -1 ? { i: lo.i, p: lo.p, type: 'L' } : null;
    return { pivots: piv, dir, run };
  }

  // Most recent up-leg and (if price is falling from a confirmed high) the current down-leg.
  function legs(zz) {
    const P = zz.pivots, n = P.length;
    let up = null, down = null;
    if (zz.dir === 1 && n >= 1) {
      up = { lo: P[n - 1].p, hi: zz.run.p, loI: P[n - 1].i, hiI: zz.run.i, provisional: true };
      if (n >= 2 && P[n - 2].type === 'H') down = { hi: P[n - 2].p, lo: P[n - 1].p, hiI: P[n - 2].i, loI: P[n - 1].i, provisional: false, past: true };
    } else if (zz.dir === -1 && n >= 1) {
      down = { hi: P[n - 1].p, lo: zz.run.p, hiI: P[n - 1].i, loI: zz.run.i, provisional: true };
      if (n >= 2 && P[n - 2].type === 'L') up = { lo: P[n - 2].p, hi: P[n - 1].p, loI: P[n - 2].i, hiI: P[n - 1].i, provisional: false };
    }
    return { up, down };
  }

  function fibLevels(leg, isUp) {
    if (!leg) return [];
    const d = leg.hi - leg.lo;
    if (isUp) {
      return [
        { r: 0.382, p: leg.hi - 0.382 * d, label: 'Fib 38.2%' },
        { r: 0.5, p: leg.hi - 0.5 * d, label: 'Fib 50%' },
        { r: 0.618, p: leg.hi - 0.618 * d, label: 'Fib 61.8%' },
        { r: 0.786, p: leg.hi - 0.786 * d, label: 'Fib 78.6%' },
        { r: 1.272, p: leg.lo + 1.272 * d, label: 'Fib ext 127.2%', ext: true },
        { r: 1.618, p: leg.lo + 1.618 * d, label: 'Fib ext 161.8%', ext: true }
      ];
    }
    return [
      { r: 0.382, p: leg.lo + 0.382 * d, label: 'Fib 38.2% bounce' },
      { r: 0.5, p: leg.lo + 0.5 * d, label: 'Fib 50% bounce' },
      { r: 0.618, p: leg.lo + 0.618 * d, label: 'Fib 61.8% bounce' }
    ];
  }

  // ---------- readings ----------
  function locationOf(trend, r, close, up, lo) {
    if (r == null || up == null) return 'neutral';
    if (r > 70 && close > up) return 'extreme-high';
    if (r < 30 && close < lo) return 'extreme-low';
    if (r > 70 || close > up) return 'stretched';
    if (r < 30 || close < lo) return 'oversold';
    if (trend === 'up' && r >= 40 && r <= 50) return 'pullback';
    if (trend === 'down' && r >= 55 && r <= 65) return 'rally';
    return 'neutral';
  }

  const WIDE = { short: { stock: 0.08, gold: 0.08, crypto: 0.15 }, medium: { stock: 0.15, gold: 0.15, crypto: 0.30 } };

  function mergeLevels(list, gap) {
    // list sorted ascending by price; merge neighbours closer than gap, keep the first price and join labels
    const out = [];
    for (const x of list) {
      const last = out[out.length - 1];
      if (last && x.p - last.p < gap) { if (last.label.indexOf(x.label) < 0) last.label += ' + ' + x.label; }
      else out.push({ p: x.p, label: x.label, measured: !!x.measured });
    }
    return out;
  }

  // Short and medium horizons share one method on different bars and parameters.
  function swingPlan(cfg, bars, kind, extra) {
    const n = bars.length;
    if (n < cfg.minBars) return { ok: false, have: n, need: cfg.minBars, tf: cfg.tf };
    const c = bars.map(b => b.c);
    const fast = cfg.fast(c), slow = cfg.slow(c);
    const A = atr(bars, 14), R = rsi(c, 14), B = bollinger(c, 20, 2), M = macd(c);
    const i = n - 1, close = c[i], a = A[i];
    if (!(a > 0) || !(close > 0)) return { ok: false, flat: true, have: n, need: cfg.minBars, tf: cfg.tf };
    const slope = (slow[i] - slow[i - cfg.slopeBars]) / slow[i - cfg.slopeBars];
    const above2 = c[i] > slow[i] && c[i - 1] > slow[i - 1];
    const below2 = c[i] < slow[i] && c[i - 1] < slow[i - 1];
    let trend = 'mixed';
    if (above2 && fast[i] > slow[i] && slope > 0) trend = 'up';
    else if (below2 && fast[i] < slow[i] && slope < 0) trend = 'down';
    const location = locationOf(trend, R[i], close, B.up[i], B.lo[i]);
    const zz = zigzag(bars, A, cfg.zz);
    const L = legs(zz);
    const pivLows = zz.pivots.filter(p => p.type === 'L').slice(-3);
    const pivHighs = zz.pivots.filter(p => p.type === 'H').slice(-4);

    const res = {
      ok: true, tf: cfg.tf, asOf: bars[i].t, close, atr: a, trend, location,
      readings: { rsi: R[i], pctB: B.pctB[i], fast: fast[i], slow: slow[i], slope, macdHist: M.hist[i], macdHistPrev: M.hist[i - 1], bbUp: B.up[i], bbLo: B.lo[i] },
      fastName: cfg.fastName, slowName: cfg.slowName,
      upLeg: L.up, downLeg: L.down,
      fib: trend === 'down' && L.down ? fibLevels(L.down, false) : fibLevels(L.up, true),
      fibLeg: trend === 'down' && L.down ? Object.assign({ dirUp: false }, L.down) : (L.up ? Object.assign({ dirUp: true }, L.up) : null),
      minRR: cfg.minRR
    };

    let zone = null, stop = null, targets = [], counter = false, parts = [];

    if (trend !== 'down') {
      // support candidates
      const cands = [];
      const add = (p, label, w) => { if (p != null && isFinite(p) && p > 0) cands.push({ p, label, w }); };
      add(fast[i], cfg.fastName, 1.5);
      add(slow[i], cfg.slowName, 1.5);
      if (L.up) {
        const d = L.up.hi - L.up.lo;
        add(L.up.hi - 0.382 * d, 'Fib 38.2%', 1);
        add(L.up.hi - 0.5 * d, 'Fib 50%', 1.25);
        add(L.up.hi - 0.618 * d, 'Fib 61.8%', 1.25);
      }
      pivLows.forEach(p => add(p.p, 'Swing low', 1.25));
      const below = cands.filter(x => x.p <= close).sort((x, y) => y.p - x.p);
      const broken = cands.filter(x => x.p > close && x.p <= close + a).sort((x, y) => x.p - y.p);
      if (broken.length) res.broken = broken.map(x => ({ p: x.p, label: x.label }));
      const near = below.filter(x => x.p >= close - 4 * a);
      if (!near.length) {
        res.noZone = true;
        res.nearest = below.length ? { p: below[0].p, label: below[0].label } : null;
      } else {
        const clusters = [];
        let cur = [near[0]];
        for (let k = 1; k < near.length; k++) {
          const x = near[k];
          if (cur[cur.length - 1].p - x.p <= 0.75 * a && cur[0].p - x.p <= 1.5 * a) cur.push(x);
          else { clusters.push(cur); cur = [x]; }
        }
        clusters.push(cur);
        let best = null, bestScore = -Infinity;
        for (const cl of clusters) {
          const w = cl.reduce((s, x) => s + x.w, 0);
          const dist = Math.max(0, close - cl[0].p) / a;
          const score = w - 0.25 * dist;
          if (score > bestScore + 1e-9) { bestScore = score; best = cl; }
        }
        // every support in the cluster is at or below the close; a thin cluster is widened downward only
        const hi = best[0].p;
        let lo = best[best.length - 1].p;
        if (hi - lo < 0.5 * a) lo = hi - 0.5 * a;
        zone = { lo, hi, inside: close - hi <= 0.25 * a };
        parts = best.map(x => ({ label: x.label, p: x.p }));
      }
    } else {
      // downtrend: no primary zone. Optional counter-trend zone at the leg low.
      counter = true;
      let base, leg = L.down;
      if (leg) base = leg.lo;
      else { base = Infinity; for (let j = Math.max(0, n - cfg.swingBars); j < n; j++) if (bars[j].l < base) base = bars[j].l; }
      if (close < base) { res.noZone = true; res.lowBroken = { p: base }; }
      else {
        zone = { lo: base, hi: Math.min(close, base + 0.75 * a), inside: close <= base + 0.75 * a };
        parts = [{ label: leg && !leg.provisional ? 'Last swing low' : 'Recent low', p: base }];
      }
      res.trigger = { p: slow[i], label: 'Two closes above the ' + cfg.slowName };
    }

    if (zone) {
      // invalidation level (on a closing basis)
      if (counter) {
        stop = { p: zone.lo - a, note: '1 ATR under the low' };
      } else {
        const under = pivLows.filter(p => p.p < zone.lo && p.p >= zone.lo - 1.5 * a).sort((x, y) => y.p - x.p)[0];
        stop = under ? { p: under.p - 0.5 * a, note: '0.5 ATR under the swing low' } : { p: zone.lo - a, note: '1 ATR under the zone' };
      }
      if (!(stop.p > 0) || !(zone.lo > 0)) { zone = null; stop = null; res.noZone = true; }
    }
    if (zone) {
      const mid = (zone.lo + zone.hi) / 2;
      const dca = [{ p: zone.hi, w: 30 }, { p: mid, w: 30 }, { p: zone.lo, w: 40 }];
      const avg = dca.reduce((s, x) => s + x.p * x.w, 0) / 100;
      const risk = avg - stop.p;
      // targets: nearest real resistance first
      let cand = [];
      if (counter) {
        const leg = L.down;
        if (leg) {
          const d = leg.hi - leg.lo;
          cand.push({ p: leg.lo + 0.382 * d, label: 'Fib 38.2% bounce' }, { p: leg.lo + 0.5 * d, label: 'Fib 50% bounce' });
        }
      } else {
        if (L.up) {
          const d = L.up.hi - L.up.lo;
          cand.push({ p: L.up.hi, label: L.up.provisional ? 'Recent high' : 'Last swing high' });
          cand.push({ p: L.up.lo + 1.272 * d, label: 'Fib ext 127.2%' }, { p: L.up.lo + 1.618 * d, label: 'Fib ext 161.8%' });
        }
        pivHighs.forEach(p => cand.push({ p: p.p, label: 'Swing high' }));
        if (extra && extra.hi52) cand.push({ p: extra.hi52, label: (extra.weeks || 52) + '-week high' });
      }
      cand = cand.filter(x => x.p >= Math.max(zone.hi, close) + 0.5 * a && x.p <= avg + cfg.cap * a).sort((x, y) => x.p - y.p);
      cand = mergeLevels(cand, 0.5 * a);
      if (cand.length) {
        targets.push(cand[0]);
        const t2 = cand.find(x => x.p >= cand[0].p + a);
        if (t2) targets.push(t2);
      } else if (risk > 0) {
        targets.push({ p: avg + 2 * risk, label: '2x risk', measured: true }, { p: avg + 3 * risk, label: '3x risk', measured: true });
      }
      const real = targets.length && !targets[0].measured;
      const rr = targets.length && risk > 0 ? (targets[0].p - avg) / risk : null;
      // reward to risk if only the first (highest) buy fills: the case when price turns at the top of the zone
      const rrTop = targets.length && zone.hi > stop.p ? (targets[0].p - zone.hi) / (zone.hi - stop.p) : null;
      const riskPct = risk / avg;
      res.zone = zone; res.parts = parts; res.counter = counter; res.stop = stop;
      res.dca = dca; res.avg = avg; res.targets = targets; res.rr = rr; res.riskPct = riskPct;
      res.wideStop = riskPct > WIDE[cfg.key][kind];
      res.rrTop = rrTop; res.noResistance = !real; res.riskAtr = risk / a; res.watchOnly = !counter && trend === 'mixed';
      res.setup = !counter && trend === 'up' && real && rrTop != null && rrTop >= cfg.minRR;
      res.gapPct = (close - zone.hi) / close;
    }
    return res;
  }

  function percentileRank(arr, x) {
    if (!arr.length) return null;
    let k = 0;
    for (const v of arr) if (v <= x) k++;
    return k / arr.length;
  }

  // Long horizon: weekly bars, no hard stop, a deep ladder and a time-based DCA multiplier.
  function longPlan(bars, kind) {
    const n = bars.length;
    const cfg = CFG.long;
    if (n < cfg.minBars) return { ok: false, have: n, need: cfg.minBars, tf: cfg.tf };
    const c = bars.map(b => b.c);
    const s40 = sma(c, 40), s100 = n >= 130 ? sma(c, 100) : null, s200 = n >= 260 ? sma(c, 200) : null;
    const A = atr(bars, 14), R = rsi(c, 14), B = bollinger(c, 20, 2);
    const i = n - 1, close = c[i], a = A[i];
    if (!(a > 0) || !(close > 0)) return { ok: false, flat: true, have: n, need: cfg.minBars, tf: cfg.tf };
    const slope = (s40[i] - s40[i - 13]) / s40[i - 13];
    const above2 = c[i] > s40[i] && c[i - 1] > s40[i - 1];
    const below2 = c[i] < s40[i] && c[i - 1] < s40[i - 1];
    let trend = 'mixed';
    if (above2 && slope > 0) trend = 'up'; else if (below2 && slope < 0) trend = 'down';
    let nHigh = -Infinity, nLow = Infinity;
    for (const b of bars) { if (b.h > nHigh) nHigh = b.h; if (b.l < nLow) nLow = b.l; }
    const zz = zigzag(bars, A, cfg.zz, cfg.zzOpt);
    const L = legs(zz);
    const allLows = zz.pivots.filter(p => p.type === 'L');
    const pivLows = allLows.slice(-2);
    const monthOf = k => new Date(bars[k].t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

    // ladder
    const sup = [];
    const add = (p, label) => { if (p != null && isFinite(p) && p > 0 && p <= close - 0.5 * a) sup.push({ p, label }); };
    add(s40[i], '40-week average');
    if (s100) add(s100[i], '100-week average');
    if (s200) add(s200[i], '200-week average');
    if (L.up) {
      const d = L.up.hi - L.up.lo;
      add(L.up.hi - 0.382 * d, 'Fib 38.2%'); add(L.up.hi - 0.5 * d, 'Fib 50%'); add(L.up.hi - 0.618 * d, 'Fib 61.8%');
    }
    pivLows.forEach(p => add(p.p, 'Major swing low'));
    if (L.down) add(L.down.lo, !L.down.provisional ? 'Last swing low' : i - L.down.loI > 26 ? 'Low of ' + monthOf(L.down.loI) : 'Recent low');
    add(nLow, 'Lowest price in this history');
    sup.sort((x, y) => y.p - x.p);
    // Walk down: take the next support at least 1 ATR lower; if the next one is more than
    // 3 ATR away, use a measured 2 ATR step instead so the ladder has no huge holes.
    const rungs = [];
    const floor = 0.4 * close;
    let prev = null, guard = 0;
    while (rungs.length < 4 && guard++ < 12) {
      const ref = prev == null ? close : prev;
      const next = sup.find(x => (prev == null ? true : x.p <= prev - a));
      let r;
      if (next && (prev == null || ref - next.p <= 3 * a)) {
        r = { p: next.p, label: next.label };
        // fold in other supports within 1 ATR below this rung
        sup.filter(x => x !== next && x.p <= next.p && x.p > next.p - a).forEach(x => { if (r.label.indexOf(x.label) < 0) r.label += ' + ' + x.label; });
      } else {
        r = { p: ref - 2 * a, label: '2 ATR step', measured: true };
      }
      if (r.p < floor || r.p <= 0) break;
      rungs.push(r); prev = r.p;
    }
    const WSET = { 1: [100], 2: [50, 50], 3: [25, 35, 40], 4: [15, 25, 30, 30] };
    const W = WSET[rungs.length] || [];
    rungs.forEach((r, k) => { r.w = W[k]; });
    const avg = rungs.length ? rungs.reduce((s, r) => s + r.p * r.w, 0) / 100 : null;

    // reference levels above
    let cand = [];
    const yrs = n / 52;
    const hiLabel = (yrs >= 1.5 ? Math.round(yrs) : 1) + '-year high';
    cand.push({ p: nHigh, label: hiLabel });
    if (trend !== 'up' && L.down) {
      const dd = L.down.hi - L.down.lo;
      cand.push({ p: L.down.lo + 0.382 * dd, label: 'Fib 38.2% bounce' }, { p: L.down.lo + 0.5 * dd, label: 'Fib 50% bounce' }, { p: L.down.lo + 0.618 * dd, label: 'Fib 61.8% bounce' });
      cand.push({ p: s40[i], label: '40-week average' });
    } else if (L.up) {
      const d = L.up.hi - L.up.lo;
      cand.push({ p: L.up.lo + 1.272 * d, label: 'Fib ext 127.2%' }, { p: L.up.lo + 1.618 * d, label: 'Fib ext 161.8%' });
    }
    cand = mergeLevels(cand.filter(x => x.p >= close + a).sort((x, y) => x.p - y.p), a);
    const targets = [];
    if (cand.length) {
      targets.push(cand[0]);
      const t2 = cand.find(x => x.p >= cand[0].p + a);
      if (t2) targets.push(t2);
    }
    if (!targets.length) targets.push({ p: close + 4 * a, label: '4 ATR above', measured: true }, { p: close + 8 * a, label: '8 ATR above', measured: true });

    // DCA multiplier from the asset's own history of close / 40-week average
    const ratios = [];
    for (let j = 39; j < n; j++) ratios.push(c[j] / s40[j]);
    const ratio = close / s40[i];
    const pct = percentileRank(ratios, ratio);
    let mult = 1, why = 'Price sits in its usual range against the 40-week average.';
    if (pct >= 0.9) { mult = 0.5; why = 'Price is further above its 40-week average than in 90% of past weeks.'; }
    else if (pct <= 0.25 || close < s40[i]) { mult = 1.5; why = pct <= 0.25 ? 'Price is in the lowest quarter of its own history against the 40-week average.' : 'Price is below its 40-week average.'; }
    const checkFailed = close < s40[i] && slope < 0;
    let capped = false;
    if (trend === 'down' && mult > 1) { mult = 1; capped = true; why = 'Price is low against its 40-week average, but the long trend is down, so this method does not raise the buy size until the trend repairs.'; }

    // deeper check: the nearest of the major swing lows and the slower averages that still sits under the price
    let deep = null;
    const deeper = allLows.map(p => ({ p: p.p, label: 'Major swing low of ' + monthOf(p.i) }));
    if (s100) deeper.push({ p: s100[i], label: '100-week average' });
    if (s200) deeper.push({ p: s200[i], label: '200-week average' });
    deeper.forEach(x => { if (x.p > 0 && x.p < close && x.p < s40[i] && (!deep || x.p > deep.p)) deep = x; });

    return {
      ok: true, tf: 'weekly', asOf: bars[i].t, close, atr: a, trend,
      location: locationOf(trend, R[i], close, B.up[i], B.lo[i]),
      readings: { rsi: R[i], pctB: B.pctB[i], slow: s40[i], slope, s100: s100 ? s100[i] : null, s200: s200 ? s200[i] : null, bbUp: B.up[i], bbLo: B.lo[i] },
      slowName: '40-week average',
      years: yrs, nHigh, nLow, hiLabel, drawdown: (close - nHigh) / nHigh, rangePos: nHigh > nLow ? (close - nLow) / (nHigh - nLow) : null,
      upLeg: L.up, downLeg: L.down,
      fib: trend !== 'up' && L.down ? fibLevels(L.down, false) : fibLevels(L.up, true),
      fibLeg: trend !== 'up' && L.down ? Object.assign({ dirUp: false }, L.down) : (L.up ? Object.assign({ dirUp: true }, L.up) : null),
      dca: rungs, avg, targets,
      check: { p: s40[i], label: 'Weekly close under the 40-week average while it is falling', failed: checkFailed },
      deepCheck: deep,
      mult, multWhy: why, multCapped: capped, ratioPct: pct, limited: n < 156
    };
  }

  const CFG = {
    short: {
      key: 'short', tf: 'daily', minBars: 100, slopeBars: 20, zz: 4, cap: 10, minRR: 1.5, swingBars: 90,
      fast: c => ema(c, 20), slow: c => ema(c, 50), fastName: '20-day EMA', slowName: '50-day EMA'
    },
    medium: {
      key: 'medium', tf: 'weekly', minBars: 60, slopeBars: 10, zz: 4, cap: 8, minRR: 2, swingBars: 52,
      fast: c => ema(c, 10), slow: c => sma(c, 40), fastName: '10-week EMA', slowName: '40-week average'
    },
    long: { key: 'long', tf: 'weekly', minBars: 104, zz: 6, zzOpt: { log: true, breaks: true } }
  };

  // ---------- confluence zones ----------
  // Price areas where levels of different kinds meet. The same rules hold below and above the price and for every holding
  // period, and every setting is here.
  const CONFLUENCE = {
    width: 0.5,                 // highest minus lowest level of a zone, at most, in ATR
    minKinds: 2,                // how many of the three kinds must meet: averages, Fibonacci levels, swing points
    repeat: 0.5,                // a further level of the same kind adds this share of what the one before it added
    reach: 6,                   // how far from the close a zone may start, in ATR
    perSide: 2,                 // the most zones shown on each side of the price
    swings: 4,                  // latest confirmed swing highs, and as many swing lows
    fib: [0.382, 0.5, 0.618],   // shares of the last rise and of the last fall
    ext: [1.272, 1.618],        // the same two moves carried on past their end
    averages: {
      short: [['20-day EMA', ema, 20], ['50-day EMA', ema, 50], ['200-day average', sma, 200]],
      medium: [['10-week EMA', ema, 10], ['40-week average', sma, 40], ['100-week average', sma, 100]],
      long: [['40-week average', sma, 40], ['100-week average', sma, 100], ['200-week average', sma, 200]]
    },
    plan: { weeks: 'short', short: 'short', medium: 'medium', long: 'long' } // which bars and swings each view reads
  };

  // The parts that do not depend on the bar looked at, so past bars can be read quickly.
  function confluenceSeries(bars, horizon) {
    const key = CONFLUENCE.plan[horizon], c = bars.map(b => b.c);
    return { key, cfg: CFG[key], atr: atr(bars, 14), averages: CONFLUENCE.averages[key].map(a => ({ label: a[0], v: a[1](c, a[2]) })) };
  }
  // Every level known at the close of bar i.
  function confluenceLevels(bars, i, S) {
    const zz = zigzag(bars.slice(0, i + 1), S.atr, S.cfg.zz, S.cfg.zzOpt), L = legs(zz), out = [];
    const add = (kind, p, label, t) => { if (p != null && isFinite(p) && p > 0) out.push({ kind, p, label, t }); };
    S.averages.forEach(a => add('average', a.v[i], a.label));
    const all = CONFLUENCE.fib.concat(CONFLUENCE.ext), name = r => 'Fib ' + (100 * r).toFixed(1).replace('.0', '') + '% of the last ';
    if (L.up) { const d = L.up.hi - L.up.lo; all.forEach(r => add('fib', r < 1 ? L.up.hi - r * d : L.up.lo + r * d, name(r) + 'rise')); }
    if (L.down) { const d = L.down.hi - L.down.lo; all.forEach(r => add('fib', r < 1 ? L.down.lo + r * d : L.down.hi - r * d, name(r) + 'fall')); }
    ['H', 'L'].forEach(type => zz.pivots.filter(p => p.type === type).slice(-CONFLUENCE.swings).forEach(p => add('swing', p.p, type === 'H' ? 'Swing high' : 'Swing low', bars[p.i].t)));
    if (zz.run) add('swing', zz.run.p, zz.run.type === 'H' ? 'Recent high' : 'Recent low', bars[zz.run.i].t);
    return out;
  }
  // Strength: each kind gives 1 for its first level, then repeat, repeat^2, ... for the others.
  function confluenceScore(parts) {
    const n = {};
    let s = 0;
    parts.forEach(x => { n[x.kind] = (n[x.kind] || 0) + 1; s += Math.pow(CONFLUENCE.repeat, n[x.kind] - 1); });
    return { score: s, kinds: Object.keys(n).length };
  }
  // Zones at the close of bar i (the newest one when left out), from bars up to and including it.
  // Takes the strongest group of levels that fits the width, puts it aside and looks again, so zones never overlap.
  function confluence(bars, horizon, i, S) {
    if (i == null) i = bars.length - 1;
    S = S || confluenceSeries(bars, horizon);
    const need = S.cfg.minBars, res = { ok: false, tf: S.cfg.tf, have: i + 1, need, zones: [], shown: [] };
    if (i + 1 < need || !(S.atr[i] > 0) || !(bars[i].c > 0)) return res;
    const a = S.atr[i], close = bars[i].c, max = CONFLUENCE.width * a, away = (lo, hi) => Math.max(0, lo - close, close - hi);
    const find = lv => { // lv sorted by price
      let best = null;
      for (let j = 0; j < lv.length; j++) for (let k = j + 1; k < lv.length && lv[k].p - lv[j].p <= max; k++) {
        const q = confluenceScore(lv.slice(j, k + 1));
        if (q.kinds < CONFLUENCE.minKinds) continue;
        const w = lv[k].p - lv[j].p, d = away(lv[j].p, lv[k].p);
        const by = best && (q.score - best.score || best.w - w || best.d - d);
        if (!best || by > 1e-9) best = { j, k, w, d, score: q.score, kinds: q.kinds };
      }
      if (!best) return;
      const parts = lv.slice(best.j, best.k + 1), lo = parts[0].p, hi = parts[parts.length - 1].p, side = hi < close ? 'below' : lo > close ? 'above' : 'here';
      res.zones.push({ lo, hi, side, near: side === 'below' ? hi : side === 'above' ? lo : close, dist: best.d / a, score: best.score, kinds: best.kinds, parts: parts.reverse() });
      find(lv.slice(0, best.j)); find(lv.slice(best.k + 1));
    };
    find(confluenceLevels(bars, i, S).sort((x, y) => x.p - y.p));
    res.zones.sort((x, y) => y.hi - x.hi);
    const pick = side => res.zones.filter(z => z.side === side && z.dist <= CONFLUENCE.reach).sort((x, y) => y.score - x.score || x.dist - y.dist).slice(0, side === 'here' ? 1 : CONFLUENCE.perSide);
    const keep = pick('above').concat(pick('here'), pick('below'));
    res.shown = res.zones.filter(z => keep.includes(z));
    res.ok = true; res.asOf = bars[i].t; res.close = close; res.atr = a;
    return res;
  }

  function last(a) { return a[a.length - 1]; }

  // Full analysis from completed daily and weekly bars. Monthly bars are optional and only feed the monthly chart and readings.
  function analyze(daily, weekly, kind, monthly) {
    monthly = monthly || [];
    const out = { kind, bars: { daily: daily.length, weekly: weekly.length, monthly: monthly.length } };
    const dc = daily.map(b => b.c), wc = weekly.map(b => b.c);
    // 52-week range from weekly bars (calendar-correct for 5-day and 7-day markets)
    const w52 = weekly.slice(-52);
    let hi52 = null, lo52 = null;
    if (w52.length >= 26) {
      hi52 = Math.max.apply(null, w52.map(b => b.h));
      lo52 = Math.min.apply(null, w52.map(b => b.l));
      // include finished daily bars of the last year, so the current week counts too
      const from = daily.length ? daily[daily.length - 1].t - 365 * 86400000 : 0;
      for (const b of daily) if (b.t >= from) { if (b.h > hi52) hi52 = b.h; if (b.l < lo52) lo52 = b.l; }
    }
    const dB = bollinger(dc, 20, 2), dM = macd(dc), dA = atr(daily, 14);
    const wB = bollinger(wc, 20, 2), wA = atr(weekly, 14);
    const bwWin = dB.bw.slice(-120).filter(v => v != null);
    const bwNow = last(dB.bw);
    const squeeze = bwWin.length >= 60 && bwNow != null ? percentileRank(bwWin, bwNow) <= 0.2 : false;
    const dSeries = { ema20: ema(dc, 20), ema50: ema(dc, 50), ema200: ema(dc, 200), sma200: sma(dc, 200), rsi: rsi(dc, 14), bb: dB, macd: dM, atr: dA };
    const wSeries = { ema10: ema(wc, 10), sma40: sma(wc, 40), sma100: sma(wc, 100), sma200: sma(wc, 200), rsi: rsi(wc, 14), bb: wB, atr: wA };
    const dClose = last(dc);
    const mc = monthly.map(b => b.c);
    const mSeries = { sma10: sma(mc, 10), sma20: sma(mc, 20), rsi: rsi(mc, 14), bb: bollinger(mc, 20, 2) };
    out.series = { daily: dSeries, weekly: wSeries, monthly: mSeries };
    out.ind = {
      close: dClose,
      asOf: daily.length ? last(daily).t : null,
      ema20: last(dSeries.ema20), ema50: last(dSeries.ema50), ema200: last(dSeries.ema200), sma200: last(dSeries.sma200),
      rsiD: last(dSeries.rsi), rsiW: last(wSeries.rsi), rsiM: monthly.length ? last(mSeries.rsi) : null,
      sma10m: monthly.length ? last(mSeries.sma10) : null, sma20m: monthly.length ? last(mSeries.sma20) : null,
      weeks52: w52.length, bbUp: last(dB.up), bbMid: last(dB.mid), bbLo: last(dB.lo), pctB: last(dB.pctB), squeeze,
      macd: last(dM.line), macdSignal: last(dM.signal), macdHist: last(dM.hist),
      atrD: last(dA), atrPct: last(dA) != null ? last(dA) / dClose : null,
      ema10w: last(wSeries.ema10), sma40w: last(wSeries.sma40), sma100w: weekly.length >= 130 ? last(wSeries.sma100) : null, sma200w: weekly.length >= 260 ? last(wSeries.sma200) : null,
      hi52, lo52, pos52: hi52 != null && hi52 > lo52 ? (dClose - lo52) / (hi52 - lo52) : null,
      bigTrend: last(dSeries.sma200) != null ? (dClose > last(dSeries.sma200) ? 'above' : 'below') : null
    };
    out.short = swingPlan(CFG.short, daily, kind, { hi52, weeks: w52.length });
    out.medium = swingPlan(CFG.medium, weekly, kind, { hi52, weeks: w52.length });
    out.long = longPlan(weekly, kind);
    return out;
  }

  // Round a price to a sensible number of significant figures for display as a level.
  function roundSig(x, sig) {
    if (x == null || !isFinite(x) || x === 0) return x;
    sig = sig || 3;
    const mag = Math.floor(Math.log10(Math.abs(x)));
    const f = Math.pow(10, sig - 1 - mag);
    return Math.round(x * f) / f;
  }

  return { sma, ema, rsi, bollinger, atr, macd, weekStart, weeklyFromDaily, monthStart, monthlyFromDaily, zigzag, legs, fibLevels, swingPlan, longPlan, analyze, roundSig, percentileRank, CFG, CONFLUENCE, confluenceSeries, confluenceLevels, confluence };
});
