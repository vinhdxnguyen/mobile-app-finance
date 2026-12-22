/* Price monitor: data sources and screen. Maths lives in core.js. */
(function () {
  'use strict';
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const DAY = 86400000;

  // ---------- small storage helpers (this phone only) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage may be off */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  };

  const DEFAULT_LIST = [
    { id: 'crypto:BTC', kind: 'crypto', sym: 'BTC', name: 'Bitcoin' },
    { id: 'crypto:ETH', kind: 'crypto', sym: 'ETH', name: 'Ethereum' },
    { id: 'crypto:LINK', kind: 'crypto', sym: 'LINK', name: 'Chainlink' },
    { id: 'gold:XAU', kind: 'gold', sym: 'XAU', name: 'Gold' },
    { id: 'stock:AAPL', kind: 'stock', sym: 'AAPL', name: 'Apple' },
    { id: 'stock:NVDA', kind: 'stock', sym: 'NVDA', name: 'Nvidia' }
  ];
  // Added once to watchlists saved before they were defaults; removing one keeps it off.
  const ADD_ONCE = ['stock:NVDA'];
  const NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', BNB: 'BNB', XRP: 'XRP', ADA: 'Cardano', DOGE: 'Dogecoin', LINK: 'Chainlink', AVAX: 'Avalanche', TON: 'Toncoin', DOT: 'Polkadot', LTC: 'Litecoin', TRX: 'Tron', UNI: 'Uniswap', NEAR: 'Near', SUI: 'Sui', AAVE: 'Aave' };
  // Names people type instead of a symbol.
  const CRYPTO_ALIAS = { BITCOIN: 'BTC', ETHEREUM: 'ETH', ETHER: 'ETH', CHAINLINK: 'LINK', SOLANA: 'SOL', RIPPLE: 'XRP', CARDANO: 'ADA', DOGECOIN: 'DOGE', AVALANCHE: 'AVAX', TONCOIN: 'TON', BINANCECOIN: 'BNB', POLKADOT: 'DOT', LITECOIN: 'LTC', TRON: 'TRX', UNISWAP: 'UNI' };
  const STOCK_NAMES = { NVDA: 'Nvidia', AAPL: 'Apple', MSFT: 'Microsoft', TSLA: 'Tesla', AMZN: 'Amazon', GOOGL: 'Alphabet', GOOG: 'Alphabet', META: 'Meta', NFLX: 'Netflix', AMD: 'AMD', INTC: 'Intel', AVGO: 'Broadcom', PLTR: 'Palantir', COIN: 'Coinbase', MSTR: 'Strategy', TSM: 'TSMC', SPY: 'S&P 500 ETF', QQQ: 'Nasdaq 100 ETF', VOO: 'S&P 500 ETF', GLD: 'Gold ETF' };
  const STOCK_ALIAS = { NVIDIA: 'NVDA', APPLE: 'AAPL', MICROSOFT: 'MSFT', TESLA: 'TSLA', AMAZON: 'AMZN', GOOGLE: 'GOOGL', ALPHABET: 'GOOGL', FACEBOOK: 'META', NETFLIX: 'NFLX', INTEL: 'INTC', BROADCOM: 'AVGO', PALANTIR: 'PLTR', COINBASE: 'COIN', MICROSTRATEGY: 'MSTR', TSMC: 'TSM' };
  // Turns what was typed into { kind, sym, name }. A well-known name or symbol wins over the type that was picked.
  function resolveSymbol(kind, raw) {
    const key = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
    if (!key) return null;
    if (key === 'GOLD' || key === 'XAU' || key === 'XAUUSD') return { kind: 'gold', sym: 'XAU', name: 'Gold' };
    if (CRYPTO_ALIAS[key]) return { kind: 'crypto', sym: CRYPTO_ALIAS[key], name: NAMES[CRYPTO_ALIAS[key]] || CRYPTO_ALIAS[key] };
    if (STOCK_ALIAS[key]) return { kind: 'stock', sym: STOCK_ALIAS[key], name: STOCK_NAMES[STOCK_ALIAS[key]] || STOCK_ALIAS[key] };
    if (kind === 'crypto' && STOCK_NAMES[key] && !NAMES[key]) return { kind: 'stock', sym: key, name: STOCK_NAMES[key] };
    if (kind !== 'crypto' && NAMES[key] && !STOCK_NAMES[key]) return { kind: 'crypto', sym: key, name: NAMES[key] };
    if (kind === 'crypto') { const sym = key.replace(/USDT$/, '') || key; return { kind, sym, name: NAMES[sym] || sym }; }
    return { kind: 'stock', sym: key, name: STOCK_NAMES[key] || key };
  }

  function goodList(v) {
    if (!Array.isArray(v)) return null;
    const out = v.filter(a => a && typeof a.id === 'string' && typeof a.sym === 'string' && /^(crypto|gold|stock)$/.test(a.kind));
    return out.length ? out : null;
  }
  const hadList = !!goodList(store.get('pm.list', null));
  const state = {
    list: goodList(store.get('pm.list', null)) || DEFAULT_LIST.slice(),
    sel: store.get('pm.sel', null),
    tf: 'daily', horizon: 'short',
    live: {}, hist: {}, an: {}, histErr: {},
    snapshot: null,
    lastOk: 0
  };
  (function addOnce() {
    let done = store.get('pm.addedOnce', []);
    if (!Array.isArray(done)) done = [];
    const todo = ADD_ONCE.filter(id => !done.includes(id));
    if (!todo.length) return;
    todo.forEach(id => { if (!state.list.some(a => a.id === id)) { const d = DEFAULT_LIST.find(a => a.id === id); if (d) state.list.push(Object.assign({}, d)); } });
    store.set('pm.list', state.list);
    store.set('pm.addedOnce', done.concat(todo));
  })();
  // Open a newly added default once, so it is not hidden at the end of the strip.
  (function showNewOnce() {
    let seen = store.get('pm.seenNew', []);
    if (!Array.isArray(seen)) seen = [];
    const id = ADD_ONCE.find(x => !seen.includes(x) && state.list.some(a => a.id === x));
    if (id && hadList) { state.sel = id; state.scrollTo = id; store.set('pm.sel', id); }
    store.set('pm.seenNew', seen.concat(ADD_ONCE.filter(x => !seen.includes(x))));
  })();
  if (!state.list.some(a => a.id === state.sel)) state.sel = state.list[0] ? state.list[0].id : null;

  // ---------- network ----------
  async function getJSON(url, ms) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms || 12000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      let j = null;
      try { j = await r.json(); } catch (e) { /* not JSON */ }
      if (!r.ok || (j && j.status === 'error')) {
        const err = new Error((j && (j.message || j.msg)) || ('HTTP ' + r.status));
        err.status = r.ok ? ((j && j.code) || 0) : r.status;
        err.code = j && j.code;
        throw err;
      }
      return j;
    } finally { clearTimeout(timer); }
  }

  // Binance public market data (no key).
  const BN = 'https://data-api.binance.vision/api/v3';
  async function bnKlines(pair, interval, limit, from, to) {
    const j = await getJSON(BN + '/klines?symbol=' + encodeURIComponent(pair) + '&interval=' + interval + '&limit=' + limit + (to ? '&startTime=' + from + '&endTime=' + to : ''));
    const now = Date.now();
    return j.filter(k => k[6] < now).map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
  }
  async function bnTickers(pairs) {
    const j = await getJSON(BN + '/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(pairs)));
    const out = {};
    (Array.isArray(j) ? j : [j]).forEach(x => { out[x.symbol] = { price: +x.lastPrice, chg: +x.priceChangePercent }; });
    return out;
  }

  // Binance stock contracts (USDT perpetuals that follow a US stock, no key). They trade around the clock.
  const BF = 'https://fapi.binance.com/fapi/v1';
  const METALS = { XAU: 1, XAG: 1, XPT: 1, XPD: 1 };
  async function bfKlines(pair, interval, limit) {
    const j = await getJSON(BF + '/klines?symbol=' + encodeURIComponent(pair) + '&interval=' + interval + '&limit=' + limit, 20000);
    const now = Date.now();
    return j.filter(k => k[6] < now).map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
  }
  async function bfTicker(pair) {
    const x = await getJSON(BF + '/ticker/24hr?symbol=' + encodeURIComponent(pair));
    return { price: +x.lastPrice, chg: +x.priceChangePercent };
  }
  // The list of stock contracts, looked up at most once a day: { NVDA: 'NVDAUSDT', ... }.
  // A contract counts as a stock when Binance marks it as TradFi or equity, or when its base is a well-known stock ticker.
  let bfListP = null;
  // Binance lists stock contracts with contractType TRADIFI_PERPETUAL and underlyingType EQUITY (or HK_EQUITY and the like).
  // Commodities and currencies share that contract type, so they are left out.
  function bfIsStock(x) {
    const ct = String((x && x.contractType) || '').toUpperCase();
    if (!x || !/PERPETUAL/.test(ct) || x.quoteAsset !== 'USDT' || x.status !== 'TRADING' || METALS[x.baseAsset]) return false;
    const tag = (String(x.underlyingType || '') + ' ' + (Array.isArray(x.underlyingSubType) ? x.underlyingSubType.join(' ') : '')).toUpperCase();
    if (/COMMODIT|\bFX\b|FOREX|INDEX/.test(tag)) return false;
    return /TRADIFI/.test(ct) || /EQUIT|STOCK|SHARE/.test(tag);
  }
  // What this phone last saw from Binance, shown under Settings so a failure can be read off the screen.
  const bfDiag = { list: 'Not tried yet.', ticker: '' };
  const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  function errText(e) {
    if (!e) return 'unknown error';
    if (e.name === 'AbortError') return 'no answer within 20 seconds';
    if (e.status) return 'HTTP ' + e.status + (e.message && e.message !== 'HTTP ' + e.status ? ', ' + e.message : '');
    return (e.message || String(e)) + ' (blocked, offline or refused by the browser)';
  }
  function renderDiag() {
    const el = document.getElementById('bfDiag');
    if (el) el.textContent = 'Binance stock list: ' + bfDiag.list + (bfDiag.ticker ? ' Last stock price request: ' + bfDiag.ticker : '');
  }
  function listNote(list, at, saved) {
    const n = Object.keys(list).length;
    return (saved ? 'saved at ' : 'loaded at ') + hhmm(at) + ', ' + n + ' stock contract' + (n === 1 ? '' : 's') + (list.NVDA ? ', NVDA is ' + list.NVDA + '.' : ', NVDA is not among them.');
  }
  function bfStocks() {
    const c = store.get(BF_KEY, null);
    if (c && c.list && Date.now() - c.at < DAY) { bfDiag.list = listNote(c.list, c.at, true); renderDiag(); return Promise.resolve(c.list); }
    if (!bfListP) bfListP = getJSON(BF + '/exchangeInfo', 20000).then(j => {
      const list = {};
      (j.symbols || []).forEach(x => { if (bfIsStock(x)) list[x.baseAsset] = x.symbol; });
      if (!Object.keys(list).length) {
        const types = {};
        (j.symbols || []).forEach(x => { types[x.contractType] = 1; });
        bfDiag.list = 'loaded at ' + hhmm(Date.now()) + ' but no stock contracts found. Contract types seen: ' + Object.keys(types).join(', ') + '.';
        renderDiag();
        throw new Error('no stock contracts');
      }
      store.set(BF_KEY, { at: Date.now(), list });
      bfDiag.list = listNote(list, Date.now(), false); renderDiag();
      return list;
    }).catch(e => {
      if (e.message !== 'no stock contracts') { bfDiag.list = 'failed at ' + hhmm(Date.now()) + ': ' + errText(e) + '.'; renderDiag(); }
      if (c && c.list) return c.list;
      bfFailed = true;
      throw e;
    }).finally(() => { bfListP = null; });
    return bfListP;
  }
  const BF_KEY = 'pm.bfstocks2'; // new name, so a list saved by the first preview is not reused
  let bfList = (store.get(BF_KEY, null) || {}).list || null, bfTried = 0, bfFailed = false;
  const bfDead = {};
  // Without a list (it could not be loaded), a well-known stock still tries SYMBOL+USDT directly until that fails.
  const bfPair = a => {
    if (a.kind !== 'stock') return null;
    if (bfList) return bfList[a.sym] || null;
    return bfFailed && STOCK_NAMES[a.sym] && !bfDead[a.sym] ? a.sym + 'USDT' : null;
  };
  async function bfRefresh() { try { bfList = await bfStocks(); } catch (e) { /* keep what we have */ } return bfList; }

  // Binance spot crypto list for the Add suggestions, looked up at most once a day.
  let cryptoListP = null;
  function cryptoList() {
    const c = store.get('pm.bnlist', null);
    if (c && Array.isArray(c.list) && Date.now() - c.at < DAY) return Promise.resolve(c.list);
    if (!cryptoListP) cryptoListP = getJSON(BN + '/ticker/price', 20000).then(j => {
      const list = (Array.isArray(j) ? j : []).map(x => x.symbol).filter(x => /^[A-Z0-9]{2,12}USDT$/.test(x)).map(x => x.slice(0, -4))
        .filter(b => !/(UP|DOWN|BULL|BEAR)$/.test(b) || NAMES[b]);
      store.set('pm.bnlist', { at: Date.now(), list });
      return list;
    }).catch(e => { if (c && Array.isArray(c.list)) return c.list; throw e; }).finally(() => { cryptoListP = null; });
    return cryptoListP;
  }

  // gold-api.com spot gold (no key).
  async function goldSpot() {
    const j = await getJSON('https://api.gold-api.com/price/XAU');
    return { price: +j.price, at: Date.parse(j.updatedAt) || Date.now() };
  }

  // Twelve Data (free key; the public "demo" key covers AAPL only). 8 credits a minute on the free plan.
  const TD = 'https://api.twelvedata.com';
  const tdKey = () => store.get('pm.tdkey', '') || 'demo';
  const tdSpent = [];
  const TD_DAY_MAX = 760; // the free plan allows 800 a day; keep a margin
  function tdDay() {
    const today = new Date().toISOString().slice(0, 10);
    const d = store.get('pm.tdday', null);
    return d && d.day === today ? d : { day: today, n: 0 };
  }
  const tdDayLeft = () => TD_DAY_MAX - tdDay().n;
  async function tdWait(n) {
    if (tdKey() !== 'demo') {
      const d = tdDay();
      if (d.n + n > TD_DAY_MAX) { const e = new Error('daily limit'); e.status = 429; e.daily = true; throw e; }
      d.n += n; store.set('pm.tdday', d);
    }
    for (;;) {
      const now = Date.now();
      while (tdSpent.length && now - tdSpent[0] > 61000) tdSpent.shift();
      if (tdSpent.length + n <= 7) break;
      await new Promise(r => setTimeout(r, 2000));
    }
    for (let i = 0; i < n; i++) tdSpent.push(Date.now());
  }
  async function tdHistory(sym) {
    const demo = tdKey() === 'demo';
    if (demo && sym !== 'AAPL') { const e = new Error('demo key'); e.status = 401; throw e; } // do not spend a request that cannot work
    const ask = async n => { await tdWait(1); return getJSON(TD + '/time_series?symbol=' + encodeURIComponent(sym) + '&interval=1day&outputsize=' + n + '&order=asc&apikey=' + encodeURIComponent(tdKey()), 20000); };
    let j;
    try { j = await ask(2600); } // a little over 10 years of trading days, for one request
    catch (e) { if (!demo || !e.status || e.status === 429) throw e; j = await ask(2000); } // in case the shared key allows less
    const from = backTo();
    return (j.values || []).map(v => ({ t: Date.parse(v.datetime.slice(0, 10) + 'T00:00:00Z'), o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +v.volume || 0 })).filter(b => b.t >= from);
  }
  async function tdQuotes(syms) {
    await tdWait(syms.length);
    const j = await getJSON(TD + '/quote?symbol=' + encodeURIComponent(syms.join(',')) + '&apikey=' + encodeURIComponent(tdKey()));
    const out = {};
    const one = q => ({ price: +q.close, chg: +q.percent_change, open: !!q.is_market_open, at: (q.last_quote_at || q.timestamp || 0) * 1000, name: q.name });
    if (j && j.symbol) out[j.symbol] = one(j);
    else Object.keys(j || {}).forEach(k => { if (j[k] && j[k].symbol && j[k].status !== 'error') out[k] = one(j[k]); });
    return out;
  }

  // New York date and minutes, to tell whether today's stock bar is finished.
  function nyNow() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
    const g = t => parts.find(p => p.type === t).value;
    return { date: g('year') + '-' + g('month') + '-' + g('day'), mins: (+g('hour') % 24) * 60 + +g('minute') };
  }
  function completedStockDaily(bars) {
    if (!bars.length) return bars;
    const ny = nyNow();
    const lastDate = new Date(bars[bars.length - 1].t).toISOString().slice(0, 10);
    const done = ny.date > lastDate || (ny.date === lastDate && ny.mins >= 16 * 60 + 15);
    return done ? bars : bars.slice(0, -1);
  }
  // The date of the newest New York session whose bar should be finished by now (weekends skipped, holidays not known).
  function expectedStockDate() {
    const ny = nyNow();
    let d = new Date(ny.date + 'T00:00:00Z');
    if (ny.mins < 16 * 60 + 15) d = new Date(d.getTime() - DAY);
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d = new Date(d.getTime() - DAY);
    return d.toISOString().slice(0, 10);
  }
  function inStockHours() {
    const ny = nyNow(), wd = new Date(ny.date + 'T00:00:00Z').getUTCDay();
    return wd >= 1 && wd <= 5 && ny.mins >= 9 * 60 + 25 && ny.mins <= 16 * 60 + 5;
  }
  function histFresh(asset, h) {
    if (!h || h.saved || !h.daily.length) return false;
    const age = Date.now() - h.at, last = h.daily[h.daily.length - 1].t;
    if (asset.kind === 'stock' && !h.bf) return new Date(last).toISOString().slice(0, 10) >= expectedStockDate() || age < 60 * 60e3;
    return Date.now() < last + 2 * DAY && age < 6 * 3600e3;
  }
  // A month's bar counts once New York is in a later month.
  function completedMonthly(monthly) {
    if (!monthly.length) return monthly;
    const lastM = new Date(monthly[monthly.length - 1].t).toISOString().slice(0, 7);
    return lastM < nyNow().date.slice(0, 7) ? monthly : monthly.slice(0, -1);
  }
  // Monthly bars built from daily ones, for when the monthly request fails: whole months only.
  function monthsFromDaily(d) {
    const m = Core.monthlyFromDaily(d);
    if (m.length && new Date(d[0].t).getUTCDate() !== 1) m.shift();
    if (m.length && new Date(d[d.length - 1].t + DAY).getUTCMonth() === new Date(d[d.length - 1].t).getUTCMonth()) m.pop();
    return m;
  }
  // The gold token sometimes prints a brief spike that spot gold never made. Cut wicks that reach far past the bar's body.
  const TRIM = { daily: 0.05, weekly: 0.08, monthly: 0.12 };
  function trimWicks(bars, x) {
    return bars.map(b => {
      const top = Math.max(b.o, b.c) * (1 + x), bot = Math.min(b.o, b.c) * (1 - x);
      return b.h > top || b.l < bot ? Object.assign({}, b, { h: Math.min(b.h, top), l: Math.max(b.l, bot) }) : b;
    });
  }
  function completedWeekly(weekly) {
    if (!weekly.length) return weekly;
    return Date.now() >= weekly[weekly.length - 1].t + 5 * DAY ? weekly : weekly.slice(0, -1);
  }

  // ---------- saved prices (used when live sources cannot be reached) ----------
  let snapP = null;
  function loadSnapshot() {
    if (!snapP) snapP = (async () => {
      try {
        const r = await fetch('snapshot.json');
        if (r.ok) state.snapshot = await r.json();
      } catch (e) { state.snapshot = null; }
      return state.snapshot;
    })();
    return snapP;
  }
  const unpack = rows => rows.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));

  // ---------- history + analysis ----------
  // The app asks for this many years, counted from the first of the month. A source that starts later gives what it has.
  const YEARS = 10;
  function backTo() { const d = new Date(); return Date.UTC(d.getUTCFullYear() - YEARS, d.getUTCMonth(), 1); }
  // Stock bars kept on this phone, packed small: day number, then prices to 7 figures.
  const packBars = d => d.map(b => [Math.round(b.t / DAY), +b.o.toPrecision(7), +b.h.toPrecision(7), +b.l.toPrecision(7), +b.c.toPrecision(7), b.v]);
  const unpackBars = rows => unpack(rows).map(b => Object.assign(b, { t: b.t * DAY }));
  // Levels, indicators and the 4-week prediction from one asset's bars.
  function analyse(h, kind) {
    const an = Core.analyze(h.daily, h.weekly, kind, h.monthly || []);
    try { an.weeks = Forecast.outlook(h.weekly, h.daily); } catch (e) { an.weeks = { ok: false, have: h.weekly.length, need: 156, tf: 'weekly' }; }
    return an;
  }
  // Binance sends at most 1000 bars at a time. The newest ones go on screen first; this then fetches the older daily bars,
  // back to 10 years ago or to the week the market was listed, and draws again.
  function loadOlder(asset, h) {
    if (h.whole || h.older || !h.pair) return;
    const from = Math.max(backTo(), h.weekly.length ? h.weekly[0].t : 0);
    h.older = (async () => {
      let old = [], first = h.daily[0].t;
      try {
        while (first - from >= 7 * DAY) {
          const start = Math.max(from, first - 1000 * DAY), page = await bnKlines(h.pair, '1d', 1000, start, first - 1);
          old = page.filter(b => b.t < first).concat(old);
          if (!page.length || start === from) break;
          first = old[0].t;
        }
        h.whole = true;
      } catch (e) { /* keep what came in; the next look at this asset tries again */ }
      h.older = null;
      if (state.hist[asset.id] !== h) return;
      if (old.length) {
        if (h.k !== 1) old = old.map(b => scaleBar(b, h.k));
        if (asset.kind === 'gold') old = trimWicks(old, TRIM.daily);
        h.daily = old.concat(h.daily);
        if (h.madeMonths) h.monthly = monthsFromDaily(h.daily);
        try { state.an[asset.id] = analyse(h, asset.kind); } catch (e) { /* keep the last one */ }
      }
      if (state.sel === asset.id) renderDetail();
    })();
  }
  const scaleBar = (b, k) => ({ t: b.t, o: b.o * k, h: b.h * k, l: b.l * k, c: b.c * k, v: b.v });
  // After a refresh of the newest bars, put back the older ones that are already here.
  function keepOlder(h, have) {
    if (!have || have.pair !== h.pair || !h.pair || !h.daily.length) return;
    const old = have.daily.filter(b => b.t < h.daily[0].t);
    if (!old.length || h.daily[0].t - old[old.length - 1].t > 7 * DAY) return;
    h.daily = old.map(b => scaleBar(b, h.k / have.k)).concat(h.daily);
    h.whole = have.whole;
    if (h.madeMonths) h.monthly = monthsFromDaily(h.daily);
  }
  function goldScale(daily, spot, px) {
    // one shift factor per finished daily bar, so levels do not move with every live quote
    const barT = daily.length ? daily[daily.length - 1].t : 0;
    const saved = store.get('pm.goldk', null);
    if (saved && saved.t === barT && saved.k > 0.95 && saved.k < 1.05) return saved.k;
    if (!(spot > 0) || !(px > 0)) return null;
    const k = spot / px;
    if (Math.abs(k - 1) >= 0.05) return null;
    store.set('pm.goldk', { t: barT, k });
    return k;
  }
  async function loadHistory(asset, force) {
    const id = asset.id, have = state.hist[id];
    if (have && !force && histFresh(asset, have)) { loadOlder(asset, have); return have; }
    let h = null;
    try {
      if (asset.kind === 'crypto') {
        const pair = asset.sym + 'USDT';
        const [d, w, m] = await Promise.all([bnKlines(pair, '1d', 1000), bnKlines(pair, '1w', 1000), bnKlines(pair, '1M', 1000).catch(() => null)]);
        h = { daily: d, weekly: w, monthly: m || monthsFromDaily(d), madeMonths: !m, src: 'Binance ' + pair, pair, k: 1 };
        keepOlder(h, have);
      } else if (asset.kind === 'gold') {
        const [d, w, m] = await Promise.all([bnKlines('PAXGUSDT', '1d', 1000), bnKlines('PAXGUSDT', '1w', 1000), bnKlines('PAXGUSDT', '1M', 1000).catch(() => null)]);
        let spot = null, px = null;
        try {
          const [g, tk] = await Promise.all([goldSpot(), bnTickers(['PAXGUSDT'])]);
          spot = g.price; px = tk.PAXGUSDT && tk.PAXGUSDT.price;
        } catch (e) { /* keep token prices */ }
        const k = goldScale(d, spot, px);
        state.goldTokenOnly = k == null;
        const kk = k || 1;
        const sc = b => scaleBar(b, kk);
        h = { daily: d.map(sc), weekly: w.map(sc), monthly: (m || monthsFromDaily(d)).map(sc), madeMonths: !m, pair: 'PAXGUSDT', k: kk, src: k ? 'PAXG gold token on Binance, shifted ' + ((k - 1) * 100).toFixed(2) + '% to match spot gold' : 'PAXG gold token on Binance (not shifted to spot)' };
        keepOlder(h, have);
      } else if ((await bfRefresh(), bfPair(asset))) {
        const pair = bfPair(asset);
        const [d, w, m] = await Promise.all([bfKlines(pair, '1d', 1500), bfKlines(pair, '1w', 1000), bfKlines(pair, '1M', 1000).catch(() => null)]);
        h = { daily: d, weekly: w, monthly: m || monthsFromDaily(d), src: 'Binance ' + pair + ' contract, the ' + asset.sym + ' token price', bf: true };
      } else {
        const ck = 'pm.hist.' + id, key = tdKey() === 'demo' ? 'demo' : 'own';
        const cached = store.get(ck, null);
        let d = null;
        if (cached && !force && cached.key === key && cached.years === YEARS && Array.isArray(cached.bars) && cached.bars.length) {
          const c = { daily: unpackBars(cached.bars), at: cached.at };
          if (histFresh(asset, c)) d = c.daily;
        }
        let at = Date.now();
        if (d) at = cached.at;
        else {
          d = completedStockDaily(await tdHistory(asset.sym));
          store.set(ck, { at, key, years: YEARS, bars: packBars(d) }); // finished bars only
        }
        const wk = completedWeekly(Core.weeklyFromDaily(d));
        if (d.length && new Date(d[0].t).getUTCDay() !== 1) wk.shift(); // the first week may be cut short
        h = { daily: d, weekly: wk, monthly: completedMonthly(Core.monthlyFromDaily(d)), src: 'Twelve Data ' + asset.sym, at };
      }
      state.histErr[id] = null;
    } catch (e) {
      if (have && !have.saved) { have.at = Date.now() - 50 * 60e3; return have; } // keep what we have, try again later
      const snap = await loadSnapshot();
      const sn = snap && snap.assets && snap.assets[id];
      if (sn) {
        h = { daily: unpack(sn.d), weekly: unpack(sn.w), monthly: unpack(sn.m || []), src: sn.src, saved: true };
        if (!state.live[id]) state.live[id] = { price: sn.price, chg: sn.chg, saved: true };
      } else {
        state.histErr[id] = explain(e, asset);
        return null;
      }
    }
    if (!h.at) h.at = Date.now();
    if (!h.monthly) h.monthly = [];
    if (asset.kind === 'gold') { h.daily = trimWicks(h.daily, TRIM.daily); h.weekly = trimWicks(h.weekly, TRIM.weekly); h.monthly = trimWicks(h.monthly, TRIM.monthly); }
    let an = null;
    try { an = h.daily.length >= 30 ? analyse(h, asset.kind) : null; } catch (e) { an = null; }
    if (!an) {
      state.histErr[id] = h.daily.length < 30 ? 'Not enough price history for ' + asset.sym + ' yet: ' + h.daily.length + ' finished daily bars.' : 'The price history for ' + asset.sym + ' could not be analysed.';
      return null;
    }
    state.hist[id] = h; state.an[id] = an;
    loadOlder(asset, h);
    return h;
  }

  function explain(e, asset) {
    const m = String((e && e.message) || e);
    if (asset.kind === 'stock') {
      if (e.daily) return 'The free Twelve Data allowance for today is used up. Stock prices come back tomorrow.';
      if (/demo/i.test(m) || e.status === 401) return tdKey() === 'demo' ? (bfList ? 'Binance has no stock contract for ' + asset.sym + '.' : 'Binance stock prices could not be reached from here.') + ' With your own free Twelve Data key under Settings, the app can follow ' + asset.sym + ' there instead.' : 'Twelve Data did not accept the key saved under Settings.';
      if (e.status === 429) return 'The free Twelve Data limit is used up for now. It resets every minute (8 requests) and every day (800).';
      if (e.status === 404 || e.status === 400) return 'Twelve Data does not know the ticker ' + asset.sym + '.';
    }
    if (asset.kind === 'crypto' && (e.status === 400 || e.code === -1121)) return 'Binance has no ' + asset.sym + '/USDT market.';
    return 'The price source could not be reached. Check the connection and try again.';
  }

  // ---------- live prices ----------
  let fastTimer = null, tickN = 0, stockAt = {}, offlineSince = 0;
  async function pollFast() {
    tickN++;
    const cryptos = state.list.filter(a => a.kind === 'crypto');
    const gold = state.list.find(a => a.kind === 'gold');
    const pairs = cryptos.map(a => a.sym + 'USDT');
    if (gold) pairs.push('PAXGUSDT');
    let ok = false;
    if (pairs.length) {
      try {
        const tk = await bnTickers(pairs);
        cryptos.forEach(a => { const x = tk[a.sym + 'USDT']; if (x) setLive(a.id, { price: x.price, chg: x.chg, src: 'Binance' }); });
        if (gold && tk.PAXGUSDT) state.paxg = tk.PAXGUSDT;
        ok = true;
      } catch (e) { /* handled below */ }
    }
    if (!bfList && state.list.some(a => a.kind === 'stock') && Date.now() - bfTried > 60e3) { bfTried = Date.now(); await bfRefresh(); } // try again about once a minute
    const bfs = state.list.filter(a => bfPair(a));
    if (bfs.length) {
      const got = await Promise.all(bfs.map(a => bfTicker(bfPair(a)).then(x => [a, x]).catch(e => {
        bfDiag.ticker = bfPair(a) + ' failed at ' + hhmm(Date.now()) + ': ' + errText(e) + '.';
        if (!bfList) bfDead[a.sym] = true; // the guessed contract does not answer: go back to Twelve Data
        return null;
      })));
      got.forEach(g => { if (g && isFinite(g[1].price)) { setLive(g[0].id, { price: g[1].price, chg: g[1].chg, src: 'Binance ' + bfPair(g[0]) + ' contract', bf: true }); ok = true; bfDiag.ticker = bfPair(g[0]) + ' answered ' + g[1].price + ' at ' + hhmm(Date.now()) + '.'; } });
      renderDiag();
    }
    if (gold && state.goldTokenOnly && state.paxg) {
      setLive(gold.id, { price: state.paxg.price, chg: state.paxg.chg, src: 'Binance PAXG token' });
    } else if (gold && (tickN % 2 === 1 || !state.live[gold.id] || state.live[gold.id].saved)) {
      try {
        const g = await goldSpot();
        setLive(gold.id, { price: g.price, chg: state.paxg ? state.paxg.chg : null, src: 'gold-api.com', at: g.at });
        ok = true;
      } catch (e) {
        if (state.paxg && pairs.length && ok) setLive(gold.id, { price: state.paxg.price, chg: state.paxg.chg, src: 'Binance PAXG token' });
      }
    }
    pollStocks().catch(() => {});
    if (ok) { state.lastOk = Date.now(); offlineSince = 0; }
    else if (pairs.length || gold) { if (!offlineSince) offlineSince = Date.now(); if (!state.lastOk) await useSavedLive(); }
    renderStrip(); renderHead(); renderBanner();
  }
  async function useSavedLive() {
    const snap = await loadSnapshot();
    if (!snap) return;
    state.list.forEach(a => {
      const s = snap.assets[a.id];
      if (s && !(state.live[a.id] && !state.live[a.id].saved)) { state.live[a.id] = { price: s.price, chg: s.chg, saved: true }; }
    });
    renderBanner();
  }
  let stockBusy = false;
  async function pollStocks() {
    const stocks = state.list.filter(a => a.kind === 'stock' && !bfPair(a));
    if (!stocks.length || stockBusy) return;
    const now = Date.now(), hours = inStockHours();
    const due = stocks.filter(a => {
      const lv = state.live[a.id], last = stockAt[a.id] || 0;
      // 60 s for the selected stock in market hours keeps a day under the free 800 requests
      const every = !lv || lv.saved ? 60e3 : !hours ? 30 * 60e3 : (a.id === state.sel && lv.open !== false ? 60e3 : 5 * 60e3);
      return now - last >= every;
    });
    const allowed = tdKey() === 'demo' ? due.filter(a => a.sym === 'AAPL') : due;
    due.forEach(a => { stockAt[a.id] = now; });
    if (!allowed.length) return;
    stockBusy = true;
    try {
      for (let k = 0; k < allowed.length; k += 4) {
        const part = allowed.slice(k, k + 4);
        const q = await tdQuotes(part.map(a => a.sym));
        part.forEach(a => { const x = q[a.sym]; if (x && isFinite(x.price)) setLive(a.id, { price: x.price, chg: x.chg, open: x.open, src: 'Twelve Data', at: x.at }); });
        state.lastOk = Date.now();
        renderStrip(); renderHead();
      }
    } catch (e) {
      state.tdNote = e.daily ? 'The free Twelve Data allowance for today is used up.' : null;
      if (!state.lastOk) await useSavedLive();
    } finally { stockBusy = false; }
    renderStrip(); renderHead(); renderBanner();
  }
  function setLive(id, v) {
    const prev = state.live[id];
    v.dir = prev && !prev.saved && v.price !== prev.price ? (v.price > prev.price ? 1 : -1) : 0;
    v.got = Date.now();
    state.live[id] = v;
  }
  async function loop() {
    if (!document.hidden) { try { await pollFast(); } catch (e) { /* keep looping */ } }
    fastTimer = setTimeout(loop, offlineSince ? 60000 : 5000);
  }
  function startPolling() { if (fastTimer) clearTimeout(fastTimer); loop(); }

  // ---------- formatting ----------
  function fmt(x) {
    if (x == null || !isFinite(x)) return '–';
    if (Math.abs(x) >= 1) return x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return x.toLocaleString('en-US', { maximumSignificantDigits: 5 });
  }
  function lvl(x) {
    if (x == null || !isFinite(x)) return '–';
    const r = Core.roundSig(x, 3), a = Math.abs(r);
    if (a < 1) return r.toLocaleString('en-US', { maximumSignificantDigits: 3 });
    return r.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: a >= 100 ? 0 : a >= 10 ? 1 : 2 });
  }
  const pct = (x, dp) => (x == null || !isFinite(x) ? '–' : (x > 0 ? '+' : '') + (x * 100).toFixed(dp == null ? 1 : dp) + '%');
  const dateStr = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const cur = a => (a.kind === 'crypto' ? 'USDT' : 'USD');
  const unit = a => (a.kind === 'gold' ? 'USD per troy ounce' : a.kind === 'crypto' || bfPair(a) ? 'USDT' : 'USD');

  // ---------- render: banner + strip ----------
  function renderBanner() {
    const el = $('#banner');
    if (anySaved() && state.snapshot) {
      const d = esc(dateStr(Date.parse(state.snapshot.savedAt)));
      el.hidden = false;
      el.innerHTML = state.lastOk ? '<strong>Some prices here are saved copies.</strong> A price source did not answer, so its figures are from ' + d + '.'
        : '<strong>Saved prices, not live.</strong> This page cannot reach the price sources, so it shows prices saved on ' + d + '.';
    } else el.hidden = true;
  }
  function anySaved() {
    return state.list.some(a => (state.hist[a.id] && state.hist[a.id].saved) || (state.live[a.id] && state.live[a.id].saved));
  }
  function renderStrip() {
    const el = $('#strip');
    el.innerHTML = state.list.map(a => {
      const lv = state.live[a.id];
      const chg = lv && lv.chg != null ? lv.chg / 100 : null;
      return '<button type="button" class="chip' + (a.id === state.sel ? ' on' : '') + (isStale(a) ? ' stale' : '') + '" data-id="' + esc(a.id) + '" aria-pressed="' + (a.id === state.sel) + '">' +
        '<span class="chip-sym">' + esc(a.sym) + '<i>' + esc(a.kind) + '</i></span>' +
        '<span class="chip-px num">' + (lv ? fmt(lv.price) : '…') + '</span>' +
        '<span class="chip-chg num ' + (chg == null ? '' : chg >= 0 ? 'up' : 'dn') + '">' + (chg == null ? '&nbsp;' : pct(chg, 2)) + '</span></button>';
    }).join('') + '<button type="button" class="chip add" id="openAdd"><span class="chip-sym">Add</span><span class="chip-px">+</span><span class="chip-chg">&nbsp;</span></button>';
    if (state.scrollTo) {
      const c = el.querySelector('[data-id="' + state.scrollTo + '"]');
      state.scrollTo = null;
      if (c) el.scrollLeft = Math.max(0, c.offsetLeft - el.offsetLeft - 8);
    }
  }

  // ---------- render: head ----------
  function selAsset() { return state.list.find(a => a.id === state.sel) || null; }
  const ago = ms => { const sec = Math.max(0, Math.round(ms / 1000)); return sec < 2 ? 'just now' : sec < 120 ? sec + ' s ago' : sec < 7200 ? Math.round(sec / 60) + ' min ago' : Math.round(sec / 3600) + ' h ago'; };
  function staleLimit(a, lv) { return a.kind === 'crypto' || lv.bf ? 20e3 : a.kind === 'gold' ? 45e3 : inStockHours() && lv.open !== false ? 200e3 : 40 * 60e3; }
  function isStale(a) { const lv = state.live[a.id]; return !!lv && !lv.saved && Date.now() - lv.got > staleLimit(a, lv); }
  function statusHTML(a) {
    const lv = state.live[a.id];
    if (!lv) return '<span class="dot wait"></span>' + (state.histErr[a.id] ? 'No price' : 'Waiting for a price');
    if (lv.saved) return '<span class="dot off"></span>Saved price, not live';
    const age = Date.now() - lv.got;
    if (age > staleLimit(a, lv)) return '<span class="dot off"></span>Not live: last price ' + ago(age) + ', ' + esc(lv.src) + ' is not answering';
    if (a.kind === 'stock' && lv.open === false) return '<span class="dot off"></span>Market closed, last trade price · ' + esc(lv.src);
    if (a.kind === 'gold' && lv.at && Date.now() - lv.at > 15 * 60e3) return '<span class="dot off"></span>Latest quote from ' + esc(lv.src) + ' is ' + ago(Date.now() - lv.at).replace(' ago', '') + ' old. The gold market may be closed.';
    return '<span class="dot live"></span>Live · ' + esc(lv.src) + ' · ' + ago(age);
  }
  function tickStatus() {
    const a = selAsset(), el = $('#statusLine');
    if (a && el) el.innerHTML = statusHTML(a);
    if (state.removeArm && Date.now() - state.removeArm > 4000) { state.removeArm = 0; const b = $('#removeSel'); if (b) b.textContent = 'Remove'; }
  }
  function renderHead() {
    const a = selAsset(), el = $('#head');
    if (!a) { el.innerHTML = '<p class="muted">Add something to watch under Settings and sources.</p>'; return; }
    const lv = state.live[a.id];
    const chg = lv && lv.chg != null ? lv.chg / 100 : null;
    const chgLabel = lv && lv.saved ? 'vs prior close' : a.kind === 'stock' && !(lv && lv.bf) ? 'today' : a.kind === 'gold' ? '24 h, PAXG token' : '24 h';
    const flash = lv && lv.dir ? (lv.dir > 0 ? ' flash-up' : ' flash-dn') : '';
    if (lv) lv.dir = 0;
    el.innerHTML =
      '<div class="head-top"><div><h2>' + esc(a.name || a.sym) + '</h2><p class="muted small">' + esc(a.sym) + ' · ' + esc(unit(a)) + '</p></div>' +
      '<button type="button" class="link" id="removeSel">' + (state.removeArm ? 'Tap again to remove' : 'Remove') + '</button></div>' +
      '<div class="px-row"><span class="px num' + flash + '">' + (lv ? fmt(lv.price) : '…') + '</span>' +
      (chg != null ? '<span class="pill num ' + (chg >= 0 ? 'up' : 'dn') + '">' + pct(chg, 2) + ' <small>' + chgLabel + '</small></span>' : '') + '</div>' +
      '<p class="status small" id="statusLine">' + statusHTML(a) + '</p>' +
      (bfPair(a) ? '<p class="small muted">Binance ' + esc(a.sym) + ' token price: the ' + esc(bfPair(a)) + ' contract, in USDT. It trades around the clock and can differ from the US market price, most of all while that market is closed.</p>' : '') +
      (a.kind === 'stock' && !bfPair(a) && state.tdNote ? '<p class="small muted">' + esc(state.tdNote) + '</p>' : '');
    renderLiveNote();
  }

  // ---------- render: plan ----------
  const TREND = { up: ['Uptrend', 'up'], down: ['Downtrend', 'dn'], mixed: ['Mixed trend', 'mid'] };
  const LOC = {
    'extreme-high': 'RSI over 70 and above the upper band', stretched: 'Stretched upward', 'extreme-low': 'RSI under 30 and under the lower band',
    oversold: 'Stretched downward', pullback: 'Pullback inside an uptrend', rally: 'Rally inside a downtrend', neutral: 'Neutral'
  };
  const row = (k, v, cls) => '<div class="row' + (cls ? ' ' + cls : '') + '"><dt>' + k + '</dt><dd>' + v + '</dd></div>';
  const HNAME = { weeks: 'Price range, next 4 weeks', short: 'Short term, 1 to 3 months', medium: 'Medium term, 3 to 12 months', long: 'Long term, 12 months or more' };

  const asOfText = p => (p.tf === 'weekly' ? 'weekly bars up to the week of ' : 'daily bars up to ') + esc(dateStr(p.asOf));
  function renderPlan() {
    const a = selAsset(), el = $('#plan');
    if (!a) { el.innerHTML = ''; return; }
    const an = state.an[a.id], hist = state.hist[a.id];
    if (!an || !hist) {
      el.innerHTML = state.histErr[a.id] ? '<p class="note warn">' + esc(state.histErr[a.id]) + '</p>' : '<p class="muted">Loading price history…</p>';
      return;
    }
    const p = an[state.horizon];
    let h = '<h3>' + HNAME[state.horizon] + '</h3>';
    const zones = zonesHTML(an, hist);
    if (state.horizon === 'weeks') { el.innerHTML = h + weeksHTML(a, p, hist, zones) + '<section id="ml"></section>'; renderLiveNote(); renderML(a, hist); return; }
    if (!p.ok) {
      el.innerHTML = h + '<p class="note">' + (p.flat ? 'The price has not moved in this history, so no levels can be worked out.' : 'Not enough price history for this holding period: ' + p.have + ' ' + p.tf + ' bars, and the method needs ' + p.need + '.') + '</p>';
      return;
    }
    const tr = TREND[p.trend];
    h += '<div class="tags"><span class="tag ' + tr[1] + '">' + tr[0] + '</span><span class="tag">' + LOC[p.location] + '</span>' +
      (state.horizon === 'short' && an.ind.bigTrend ? '<span class="tag">' + (an.ind.bigTrend === 'above' ? 'Above' : 'Below') + ' the 200-day average</span>' : '') +
      (hist.saved ? '<span class="tag mid">Saved copy, not live</span>' : '') + '</div>';
    h += '<p class="caveat">Research only, not financial advice. These levels are calculated from past prices. They are reference zones, not predictions, and they are not certain. Prices can gap straight through them.</p>';
    h += '<p class="small muted">Worked out from ' + asOfText(p) + '. Levels stay fixed until the next bar closes.</p>';
    h += state.horizon === 'long' ? longHTML(a, p) : swingHTML(a, p);
    h += '<p class="note" id="liveNote"></p>' + zones;
    el.innerHTML = h;
    renderLiveNote();
  }

  function swingHTML(a, p) {
    let h = '', verdict;
    const tfWord = p.tf === 'daily' ? 'daily' : 'weekly';
    const rrText = v => (v == null ? 'unclear' : v.toFixed(1) + ' to 1');
    if (p.trend === 'down') {
      verdict = 'The trend is down on ' + tfWord + ' bars, so this method shows no buy setup.' +
        (p.zone ? ' The levels below describe a possible bounce against the trend. They are not a setup.' : p.lowBroken ? ' Price has closed under the recent low of ' + lvl(p.lowBroken.p) + ', so there is no bounce zone either.' : '');
    } else if (!p.zone) {
      verdict = 'No support sits within 4 ATR under the price, so there is no pullback zone right now.' + (p.nearest ? ' Nearest support below: ' + lvl(p.nearest.p) + ' (' + esc(p.nearest.label) + ', ' + pct(p.nearest.p / p.close - 1) + ').' : '');
    } else if (p.watchOnly) {
      verdict = 'The trend is mixed, so this method treats the zone below as watch only, not a setup.';
    } else if (p.noResistance) {
      verdict = 'The trend is up, but there is no chart resistance within reach above, so the reward cannot be judged. No setup by this method.';
    } else if (!p.setup) {
      verdict = 'The trend is up, but the reward to the first exit is ' + rrText(p.rrTop) + ' if only the first buy fills, under the ' + p.minRR + ' to 1 this method asks for. No setup at these levels.';
    } else {
      verdict = 'The trend is up and the reward to the first exit meets this method\'s minimum. ' + (p.zone.inside ? 'The last close is at the pullback zone.' : 'The last close is ' + pct(p.gapPct).replace('+', '') + ' above the pullback zone.');
    }
    h += '<p class="verdict">' + verdict + '</p>';
    if (p.broken && p.trend !== 'down') h += '<p class="small muted">Price has closed under ' + p.broken.map(x => 'the ' + esc(x.label) + ' (' + lvl(x.p) + ')').join(' and ') + ', so ' + (p.broken.length > 1 ? 'those are' : 'that is') + ' not counted as support.</p>';
    if (p.trigger) h += '<dl class="rows">' + row('Trend repair', '<b class="num">' + lvl(p.trigger.p) + '</b><small>' + esc(p.trigger.label) + '</small>') + '</dl>';
    if (!p.zone) return h;
    h += '<dl class="rows">';
    h += row(p.counter ? 'Bounce zone' : 'Entry zone', '<b class="num">' + lvl(p.zone.lo) + ' to ' + lvl(p.zone.hi) + '</b><small>' + (p.counter ? 'Against the prevailing trend. ' : '') + 'Supports here: ' + p.parts.map(x => esc(x.label) + ' ' + lvl(x.p)).join(', ') + '.</small>', 'entry');
    h += row('DCA levels', p.dca.map(d => '<span class="rung"><b class="num">' + lvl(d.p) + '</b> ' + d.w + '%</span>').join('') + '<small>Shares of a budget set in advance. Average fill ' + lvl(p.avg) + ' if all three fill.</small>');
    h += row('Invalidation', '<b class="num">' + lvl(p.stop.p) + '</b><small>A ' + tfWord + ' close below this (' + esc(p.stop.note) + '). ' + pct(-p.riskPct) + ' from the average fill' + (p.wideStop ? ', which is wide for this holding period.' : p.riskAtr < 2 ? ', about ' + p.riskAtr.toFixed(1) + ' ATR. Ordinary swings can reach it.' : '.') + '</small>', 'stop');
    p.targets.forEach((t, k) => {
      h += row('Exit ' + (k + 1), '<b class="num">' + lvl(t.p) + '</b><small>' + esc(t.label) + (t.measured ? ' (a measured distance, not a chart level)' : '') + ', ' + pct(t.p / p.avg - 1) + ' from the average fill</small>', 'exit');
    });
    if (p.rr != null && !p.noResistance) h += row('Reward to risk', '<b class="num">' + rrText(p.rrTop) + '</b><small>To exit 1 if only the first buy fills, and ' + rrText(p.rr) + ' if all three fill. ' + (p.counter ? 'Shown for reference. A bounce against the trend is not a setup.' : 'The method asks for at least ' + p.minRR + ' to 1 on the first buy.') + '</small>');
    h += '</dl>';
    return h;
  }

  function longHTML(a, p) {
    let h = '';
    const yrs = p.years.toFixed(1);
    let verdict = p.trend === 'up' ? 'The long trend is up: price is above a rising 40-week average.' : p.trend === 'down' ? 'The long trend is down: price is below a falling 40-week average.' : 'The long trend is mixed.';
    verdict += ' Price is ' + pct(p.drawdown).replace('-', '') + ' below its ' + esc(p.hiLabel) + '.';
    h += '<p class="verdict">' + verdict + '</p>';
    h += '<dl class="rows">';
    h += row('Regular buy size', '<b class="num">' + p.mult + ' times normal</b><small>What this method works out for a regular buy. ' + esc(p.multWhy) + '</small>', 'entry');
    h += '<div class="row"><dt>DCA ladder</dt><dd>' + (p.dca.length ? p.dca.map(d => '<span class="rung wide"><b class="num">' + lvl(d.p) + '</b> ' + d.w + '% <i>' + esc(d.label) + (d.measured ? ' (a measured step, not a chart level)' : '') + '</i></span>').join('') + '<small>Extra buys on dips, as shares of a budget set in advance. Average ' + lvl(p.avg) + ' if every rung fills. A ladder does not limit losses.</small>' : '<small>No level found below the price.</small>') + '</dd></div>';
    p.targets.forEach((t, k) => {
      h += row('Level above ' + (k + 1), '<b class="num">' + lvl(t.p) + '</b><small>' + esc(t.label) + (t.measured ? ' (a measured distance)' : '') + ', ' + pct(t.p / p.close - 1) + ' from the last close. A place some holders trim.</small>', 'exit');
    });
    h += row('Thesis check', '<b class="num">' + lvl(p.check.p) + '</b><small>' + esc(p.check.label) + '. ' + (p.check.failed ? '<b>This check is failing now.</b> ' : '') + 'No hard stop for this holding period.' + (p.deepCheck ? ' Deeper check: ' + lvl(p.deepCheck.p) + ' (' + esc(p.deepCheck.label) + ').' : '') + '</small>', 'stop');
    h += '</dl>';
    h += '<p class="small muted">History used: ' + yrs + ' years of weekly bars' + (p.limited ? ' (limited)' : '') + '. "High" and "lowest" mean within that history, and the buy size is judged against it too.' + (p.readings.s200 == null ? ' The 200-week average needs 5 years of history and is left out.' : '') + '</p>';
    return h;
  }

  // ---------- render: next 4 weeks (maths in forecast.js) ----------
  const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const px4 = x => { const r = Core.roundSig(x, 4), a = Math.abs(r); return a < 1 ? r.toLocaleString('en-US', { maximumSignificantDigits: 4 }) : r.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: a >= 1000 ? 0 : a >= 100 ? 1 : 2 }); };
  const whole = x => Math.round(x * 100) + '%';
  const NEAR = '±' + whole(Forecast.NEAR);
  const HELD_MEANS = '"Held" means that the price at the end of that week was inside. In between, it may have left the range.';
  const nearCaveat = a => 'The ' + NEAR + ' range is a fixed ' + whole(2 * Forecast.NEAR) + ' wide, whatever ' + esc(a.sym) + ' does, so prices leave it often, above all in weeks 3 and 4. The 80% range under it follows how much ' + esc(a.sym) + ' usually moves. Neither is certain.';
  const SHAPES = ['Rise, then rise', 'Rise, then fall', 'Fall, then rise', 'Fall, then fall'];
  function weeksHTML(a, p, hist, zones) {
    const saved = hist.saved ? '<div class="tags"><span class="tag mid">Saved copy, not live</span></div>' : '';
    const range = w => px4(w.lo) + ' to ' + px4(w.hi), dates = (w, k) => 'Week ' + (k + 1) + '<br>' + esc(day(w.end));
    const wide = (w, close) => '80% range: ' + range(w) + ' (' + pct(w.lo / close - 1) + ' to ' + pct(w.hi / close - 1) + ').';
    const heldNote = (f, of) => { const low = Math.round(f * 100) < 50; return '<small' + (low ? ' class="miss"' : '') + '>Held ' + whole(f) + ' of ' + of + (low ? ', so it missed more often than it held' : '') + '.</small>'; };
    if (!p.ok) {
      let h = saved + '<p class="note">' + (p.flat ? 'The price has not moved in this history, so nothing can be predicted.' : esc(a.sym) + ' has ' + p.have + ' finished weekly bars, too few to test on its own past (that takes ' + p.need + ', about 3 years).') + '</p>';
      if (p.range) {
        const q = p.range;
        h += '<p class="verdict">' + NEAR + ' range for the next 4 weeks: ' + range(q.near) + '. ' + (q.held ? 'On US stocks that move about as much as ' + esc(a.sym) + ', the price was inside such a range ' + whole(q.held[0]) + ' of the time after 1 week and ' + whole(q.held[3]) + ' after 4 weeks.' : esc(a.sym) + ' moves more than the stocks this was counted on, so how often it holds is not known.') + '</p>';
        h += '<p class="caveat">Research only, not financial advice. ' + nearCaveat(a) + '</p>';
        h += '<p class="small muted">From the close of ' + esc(dateStr(q.asOf)) + ', ' + fmt(q.close) + ', and ' + q.bars + ' daily bars.</p>';
        h += '<dl class="rows">' + q.weeks.map((w, k) => row(dates(w, k), '<b class="num">' + range(q.near) + '</b>' + (q.held ? heldNote(q.held[k], 'weeks on similar stocks') : '') + '<small>' + wide(w, q.close) + zonesInside(w, hist) + '</small>')).join('') + '</dl>';
        h += '<p class="small muted">' + HELD_MEANS + ' Both ranges were counted on 469 US stocks from 2014 to 2018, not on ' + esc(a.sym) + ' itself. The 80% range held 80 to 84% there.</p>';
      }
      return h + zones;
    }
    const T = p.test, end = p.weeks[3], four = v => '<b class="num">' + v.map(whole).join(' / ') + '</b>';
    let h = saved;
    h += '<p class="verdict">' + NEAR + ' range for the next 4 weeks: ' + range(p.near) + '. In ' + T.n + ' past weeks, the price was inside such a range ' + whole(T.near[0]) + ' of the time after 1 week and ' + whole(T.near[3]) + ' after 4 weeks.</p>';
    h += '<p class="caveat">Research only, not financial advice. ' + nearCaveat(a) + '</p>';
    h += weeksChart(p, hist);
    h += '<p class="small muted">From the weekly close of ' + esc(dateStr(p.asOf)) + ', ' + fmt(p.close) + '. Solid lines: ' + NEAR + ' range. Dashed lines: 80% range. Both change once a week, when the next weekly bar closes.</p>';
    h += '<dl class="rows">' + p.weeks.map((w, k) => row(dates(w, k),
      '<b class="num">' + range(p.near) + '</b>' + heldNote(T.near[k], 'past weeks') + '<small>' + wide(w, p.close) + ' Held ' + whole(T.inside[k]) + '.' + zonesInside(w, hist) + '</small>')).join('') + '</dl>';
    h += '<p class="small muted">' + HELD_MEANS + ' Both ranges were tested on the same ' + T.n + ' past weeks from ' + esc(dateStr(T.from)) + ', each with only the prices known then. Four-week windows overlap, so they are worth about ' + T.windows + ' separate tests.</p>';
    h += '<p class="note" id="liveNote"></p>' + zones;
    // direction, kept for research
    const two = f => pct(f(0) + f(1)) + ' / ' + pct(f(2) + f(3));
    h += '<details><summary>Direction, for research</summary><p class="small">' + (T.beats ? 'In past weeks this path did better than simple guesses. That can still be luck.' : 'In past weeks this path was no better than simple guesses, so do not lean on it.') + '</p>';
    h += '<dl class="rows tight">' + p.weeks.map((w, k) => row('Week ' + (k + 1), '<b class="num">' + px4(w.mid) + '</b> <span class="num small muted">' + pct(w.mid / p.close - 1) + '</span><small>Chance of a rise ' + whole(w.up) + '</small>')).join('') + '</dl>';
    h += '<h3>Can it turn inside 4 weeks?</h3><dl class="rows tight">' + SHAPES.map((s, k) => row(s, '<b class="num">' + whole(p.shape[k]) + '</b>')).join('') + '</dl>';
    h += '<p class="small muted">Weeks 1 and 2 together, then weeks 3 and 4. A blind guess gives each shape 25%. The shape this method pointed to came true in ' + whole(T.shapeHit) + ' of past weeks.</p>';
    h += '<h3>Past test, weeks 1 / 2 / 3 / 4</h3><dl class="rows tight">' +
      row('Direction right', four(T.hit) + '<small>a coin flip gets 50%</small>') +
      row('Always "up"', four(T.rise) + '<small>how often saying "up" every time was right</small>') +
      row('Error', '<b class="num">' + (Math.abs(T.skill) < 0.0005 ? 'the same' : pct(Math.abs(T.skill)).replace('+', '') + (T.skill > 0 ? ' smaller' : ' larger')) + '</b><small>squared error against guessing "no change"</small>') + '</dl>';
    h += '<h3>What pushes the path</h3><p class="small muted">Share of each indicator in weeks 1 and 2 / weeks 3 and 4.</p><dl class="rows tight">' +
      Forecast.INDICATORS.map((n, j) => row(n, '<b class="num">' + two(k => p.push[k][j]) + '</b>')).join('') +
      row('Average drift', '<b class="num">' + two(() => p.drift) + '</b>') + '</dl></details>';
    return h;
  }
  // ---------- render: machine learning, for reference (maths in ml.js) ----------
  // ml.js is fetched the first time the 4-week view is opened, so it costs nothing at start-up.
  let mlFile = null;
  const mlSeen = new WeakMap(); // one result per set of weekly bars
  function renderML(a, hist) {
    if (!window.ML) {
      if (!mlFile) mlFile = new Promise((done, fail) => { const s = document.createElement('script'); s.src = 'ml.js'; s.onload = done; s.onerror = () => { s.remove(); mlFile = null; fail(new Error('ml.js')); }; document.head.appendChild(s); });
      $('#ml').innerHTML = '<h3>Machine learning, for reference</h3><p class="muted">Loading…</p>';
      const again = html => { const el = $('#ml'); if (el && selAsset() === a) { if (html) el.innerHTML = html; else renderML(a, state.hist[a.id] || hist); } };
      mlFile.then(() => again(), () => again('<h3>Machine learning, for reference</h3><p class="note">This part could not be loaded. Everything above works without it. Open the 4-week view again to retry.</p>'));
      return;
    }
    if (!mlSeen.has(hist.weekly)) mlSeen.set(hist.weekly, ML.outlook(hist.weekly));
    $('#ml').innerHTML = mlHTML(a, mlSeen.get(hist.weekly));
  }
  function mlHTML(a, p) {
    const T = p.test, sym = esc(a.sym), four = v => '<b class="num">' + v.map(whole).join(' / ') + '</b>';
    let h = '<h3>Machine learning, for reference</h3>';
    if (!p.ok) return h + '<p class="note">Nothing to show for ' + sym + ' yet. The network reads the last ' + p.need + ' weekly closes in a row, and ' + sym + ' has ' + p.have + ' finished week' + (p.have === 1 ? '' : 's') + ' here.</p>';
    h += '<p class="caveat">A second opinion from a small neural network. Across BTC, ETH, LINK and gold since 2022 it did no better than the 80% range, so go by the ranges and zones above.</p>';
    h += '<dl class="rows">' + p.weeks.map((w, k) => row('Week ' + (k + 1) + '<br>' + esc(day(w.end)), '<b class="num">' + px4(w.lo) + ' to ' + px4(w.hi) + '</b><small>Chance of a rise ' + whole(w.up) + '.</small>' +
      (T.few ? '' : '<small>Held ' + whole(T.held[k]) + ' of ' + T.n + ' past weeks. The 80% range held ' + whole(T.plain[k]) + ' of the same weeks.</small>'))).join('') + '</dl>';
    if (T.few) h += '<p class="small muted">' + sym + ' has only ' + T.n + ' past weeks since 2022 to test this on, too few to say how often it held (that takes ' + ML.MIN_RECORD + ').</p>';
    else {
      const g = Math.abs(T.gain) < 0.0005 ? 'the same' : pct(Math.abs(T.gain)).replace('+', '') + (T.gain > 0 ? ' better' : ' worse');
      h += '<h3>Its past test on ' + sym + ', weeks 1 / 2 / 3 / 4</h3><dl class="rows tight">' +
        row('Range', '<b class="num">' + g + '</b><small>than the 80% range, counting how wide it is and how far prices went outside</small>') +
        row('Direction right', four(T.right) + '<small>' + four(T.rise) + ' for saying "up" every time</small>') + '</dl>';
      h += '<p class="small muted">Tested on ' + T.n + ' past weeks from ' + esc(dateStr(T.from)) + ', none of them used to train it. Four-week windows overlap, so they are worth about ' + T.windows + ' separate tests, and small differences can be luck.</p>';
    }
    return h + '<p class="small muted">It aims at an 80% range too. It learned from currency and oil prices up to December 2021 and reads only the last ' + ML.NEED + ' weekly closes.</p>';
  }
  // The last 12 weekly closes, the narrow and the 80% range of the next four weeks and the confluence zones that lie in the 80% range.
  function weeksChart(p, hist) {
    const past = hist.weekly.slice(-12).map(b => b.c), W = 336, H = 178, L = 4, R = 58, top = 12, bot = 26, n = past.length + 4;
    const all = past.concat(p.near.lo, p.near.hi, p.weeks.map(w => w.lo), p.weeks.map(w => w.hi)), min = Math.min.apply(null, all), max = Math.max.apply(null, all);
    const X = i => +(L + i * (W - L - R) / (n - 1)).toFixed(1), Y = v => +(top + (max - v) / (max - min || 1) * (H - top - bot)).toFixed(1);
    const i0 = past.length - 1, line = q => q.map((d, i) => (i ? 'L' : 'M') + d[0] + ' ' + d[1]).join(''), end = p.weeks[3];
    const from = [X(i0), Y(p.close)], pts = f => p.weeks.map((w, k) => [X(i0 + k + 1), Y(f(w))]);
    const band = line([from].concat(pts(w => w.hi), pts(w => w.lo).reverse())) + 'Z';
    const zones = zonesNow(hist).shown.filter(z => z.hi >= end.lo && z.lo <= end.hi).map(z => {
      const y1 = Y(Math.min(z.hi, max)), y2 = Y(Math.max(z.lo, min)), h = Math.max(3, y2 - y1);
      return '<rect class="zone" x="' + X(i0) + '" y="' + ((y1 + y2 - h) / 2).toFixed(1) + '" width="' + (X(i0 + 4) - X(i0)).toFixed(1) + '" height="' + h.toFixed(1) + '"/>';
    }).join('');
    const label = (v, cls, y) => '<text class="' + cls + '" x="' + (W - R + 6) + '" y="' + (y + 4).toFixed(1) + '">' + px4(v) + '</text>';
    // the four prices at the right edge, at least 13 apart so that they never overlap
    const marks = [[p.near.hi, 'main'], [p.near.lo, 'main'], [end.hi, 'soft'], [end.lo, 'soft']].map(m => ({ v: m[0], cls: m[1], y: Y(m[0]) })).sort((q, r) => q.y - r.y);
    marks.forEach((m, i) => { if (i) m.y = Math.max(m.y, marks[i - 1].y + 13); });
    for (let i = 3; i >= 0; i--) marks[i].y = Math.min(marks[i].y, H - bot - 13 * (3 - i));
    const x4 = X(i0 + 4), nearBox = 'M' + X(i0) + ' ' + Y(p.near.hi) + 'H' + x4 + 'V' + Y(p.near.lo) + 'H' + X(i0) + 'Z', nearEdge = [p.near.hi, p.near.lo].map(v => 'M' + X(i0) + ' ' + Y(v) + 'H' + x4).join('');
    return '<svg class="fan" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Last 12 weekly closes, then the ' + NEAR + ' range, ' + px4(p.near.lo) + ' to ' + px4(p.near.hi) + ', and the 80% range, ' + px4(end.lo) + ' to ' + px4(end.hi) + ' by ' + esc(day(end.end)) + (zones ? ', with the confluence zones in it' : '') + '">' +
      '<line class="now" x1="' + X(i0) + '" x2="' + X(i0) + '" y1="' + top + '" y2="' + (H - bot) + '"/><path class="band" d="' + band + '"/><path class="band near" d="' + nearBox + '"/>' + zones +
      '<path class="past" d="' + line(past.map((v, i) => [X(i), Y(v)])) + '"/><path class="edge" d="' + nearEdge + '"/><path class="edge wide" d="' + line([from].concat(pts(w => w.hi))) + line([from].concat(pts(w => w.lo))) + '"/>' +
      marks.map(m => label(m.v, m.cls, m.y)).join('') +
      '<text class="soft" x="' + L + '" y="' + (H - 8) + '">' + esc(day(p.asOf - 77 * DAY)) + '</text><text class="soft" text-anchor="middle" x="' + X(i0) + '" y="' + (H - 8) + '">' + esc(day(p.asOf)) + '</text>' +
      '<text class="soft" text-anchor="end" x="' + (W - R + 6) + '" y="' + (H - 8) + '">' + esc(day(end.end)) + '</text></svg>';
  }

  // ---------- render: confluence zones (rules and maths in core.js) ----------
  const zoneBars = hist => hist[Core.CFG[Core.CONFLUENCE.plan[state.horizon]].tf];
  let zoneMemo = {};
  // Zones as they were known at the close of bar i. Bars looked at before are kept.
  function zonesAt(bars, i) {
    if (zoneMemo.bars !== bars || zoneMemo.hz !== state.horizon) zoneMemo = { bars, hz: state.horizon, S: Core.confluenceSeries(bars, state.horizon), at: {} };
    return zoneMemo.at[i] || (zoneMemo.at[i] = Core.confluence(bars, state.horizon, i, zoneMemo.S));
  }
  const zonesNow = hist => { const b = zoneBars(hist); return zonesAt(b, b.length - 1); };
  const KINDS = 3;
  const zoneRange = z => (px4(z.lo) === px4(z.hi) ? px4(z.lo) : px4(z.lo) + ' to ' + px4(z.hi));
  const zoneDots = z => '<span class="dots" role="img" aria-label="' + z.kinds + ' of ' + KINDS + ' kinds">' + '●'.repeat(z.kinds) + '<i>' + '●'.repeat(KINDS - z.kinds) + '</i></span>';
  const zonePart = x => esc(x.label) + (x.t ? ' of ' + esc(dateStr(x.t)) : '');
  // Share of arrivals where price turned back by 1 ATR before it went 1 ATR through: at zones, and at random levels the same distance away.
  const ZONE_TEST = {
    short: 'On 469 US stocks, price turned at 45% of these zones and at 45% of random levels the same distance away. On BTC, ETH, LINK and gold it was 26% and 25%.',
    medium: 'On weekly bars of 469 US stocks, coins and gold, price turned at 46% of these zones and at 47% of random levels the same distance away.',
    long: 'On weekly bars of 469 US stocks, price turned at 47% of these zones and at 48% of random levels the same distance away.'
  };
  function zoneWeek(z, an) {
    const w = an.weeks && (an.weeks.ok ? an.weeks : an.weeks.range);
    if (!w) return '';
    const k = w.weeks.findIndex(q => z.lo >= q.lo && z.hi <= q.hi), end = w.weeks[3];
    return k === 0 ? ' Inside all four weekly 80% ranges.' : k > 0 ? ' Inside the 80% range from week ' + (k + 1) + '.' : z.hi >= end.lo && z.lo <= end.hi ? ' On the edge of the 4-week 80% range.' : ' Outside the 4-week 80% range.';
  }
  function zonesInside(w, hist) {
    const n = zonesNow(hist).shown.filter(z => z.lo >= w.lo && z.hi <= w.hi).length;
    return n ? ' ' + n + ' confluence zone' + (n > 1 ? 's' : '') + ' inside.' : '';
  }
  function zonesHTML(an, hist) {
    const q = zonesNow(hist), tf = q.tf === 'daily' ? 'daily' : 'weekly';
    let h = '<h3>Confluence zones</h3>';
    if (!q.ok) return h + '<p class="small muted">These need ' + q.need + ' finished ' + tf + ' bars, and there are ' + q.have + '.</p>';
    h += '<p class="small muted">Where at least two of three kinds of level meet: moving averages, Fibonacci levels and swing highs or lows. Worked out from ' + asOfText(q) + '.</p><dl class="rows">';
    const far = 'None within ' + Core.CONFLUENCE.reach + ' ATR (' + pct(Core.CONFLUENCE.reach * q.atr / q.close, 0).replace('+', '') + ') of the last close.';
    [['above', 'Above'], ['here', 'At the price'], ['below', 'Below']].forEach(s => {
      const list = q.shown.filter(z => z.side === s[0]);
      if (!list.length && s[0] !== 'here') h += row(s[1], '<small>' + far + '</small>');
      list.forEach(z => {
        h += row(s[1] + '<br>' + zoneDots(z), '<b class="num">' + zoneRange(z) + '</b><small>' + z.kinds + ' of ' + KINDS + ' kinds, strength ' + +z.score.toFixed(2) + (z.side === 'here' ? '' : ', starts ' + pct(z.near / q.close - 1) + ' from the last close') + '.' + zoneWeek(z, an) + '</small>' +
          z.parts.map(x => '<span class="lv"><b class="num">' + px4(x.p) + '</b> ' + zonePart(x) + '</span>').join(''), 'zone');
      });
    });
    return h + '</dl><p class="note">Reference areas, not signals. ' + ZONE_TEST[Core.CONFLUENCE.plan[state.horizon]] + '</p>';
  }

  function renderLiveNote() {
    const el = $('#liveNote'), a = selAsset();
    if (!el || !a) return;
    const an = state.an[a.id], lv = state.live[a.id];
    const p = an && an[state.horizon];
    if (p && p.ok && lv && state.horizon === 'weeks') {
      const w = (!lv.saved && p.weeks.find(q => q.end + DAY > Date.now())) || p.weeks[lv.saved ? 0 : 3], k = p.weeks.indexOf(w) + 1;
      const side = q => (lv.price > q.hi ? 'above' : lv.price < q.lo ? 'below' : 'inside');
      el.hidden = false;
      el.textContent = (lv.saved ? 'The saved price ' : 'The live price ') + fmt(lv.price) + ' is ' + side(p.near) + ' the ' + NEAR + ' range and ' + side(w) + ' the week ' + k + ' 80% range.';
      return;
    }
    if (!p || !p.ok || !lv || state.horizon === 'long' || !p.zone) { el.hidden = true; return; }
    const x = lv.price, name = p.counter ? 'the bounce zone' : 'the entry zone';
    let t;
    if (x < p.stop.p) t = 'is below the invalidation level';
    else if (x < p.zone.lo) t = 'is below ' + name + ', ' + pct(x / p.zone.lo - 1) + ' from its lower edge';
    else if (x <= p.zone.hi) t = 'is inside ' + name;
    else t = 'is ' + pct(x / p.zone.hi - 1).replace('+', '') + ' above ' + name;
    el.hidden = false;
    el.textContent = (lv.saved ? 'The saved price ' : 'The live price ') + fmt(x) + ' ' + t + '.';
  }

  // ---------- render: indicators ----------
  function renderIndicators() {
    const a = selAsset(), el = $('#ind');
    const an = a && state.an[a.id], hist = a && state.hist[a.id];
    if (!an || !hist) { el.innerHTML = ''; return; }
    const I = an.ind, c = I.close;
    const rel = v => (v == null ? '' : '<small>' + (c >= v ? 'price above' : 'price below') + ', ' + pct(c / v - 1) + '</small>');
    const rsiWord = r => (r == null ? '' : r >= 70 ? 'overbought' : r <= 30 ? 'oversold' : r >= 50 ? 'upper half' : 'lower half');
    let h = '<h3>Indicators</h3><p class="small muted">Daily bars up to ' + esc(dateStr(I.asOf)) + ', last close ' + fmt(c) + '.</p><dl class="rows tight">';
    h += row('EMA 20', '<b class="num">' + lvl(I.ema20) + '</b>' + rel(I.ema20));
    h += row('EMA 50', '<b class="num">' + lvl(I.ema50) + '</b>' + rel(I.ema50));
    h += row('EMA 200', '<b class="num">' + lvl(I.ema200) + '</b>' + rel(I.ema200));
    h += row('SMA 200', '<b class="num">' + lvl(I.sma200) + '</b>' + rel(I.sma200));
    h += row('RSI 14', '<b class="num">' + (I.rsiD == null ? '–' : I.rsiD.toFixed(1)) + '</b><small>daily, ' + rsiWord(I.rsiD) + '. Weekly ' + (I.rsiW == null ? '–' : I.rsiW.toFixed(1)) + (I.rsiM != null ? ', monthly ' + I.rsiM.toFixed(1) : '') + '</small>');
    h += row('Bollinger 20, 2', '<b class="num">' + lvl(I.bbLo) + ' / ' + lvl(I.bbMid) + ' / ' + lvl(I.bbUp) + '</b><small>lower, middle, upper. Price at ' + (I.pctB == null ? '–' : Math.round(I.pctB * 100) + '%') + ' of the band' + (I.squeeze ? '. Bands are unusually tight (squeeze)' : '') + '</small>');
    h += row('MACD 12, 26, 9', '<b class="num">' + lvl(I.macd) + '</b><small>signal ' + lvl(I.macdSignal) + ', histogram ' + (I.macdHist == null ? '–' : (I.macdHist >= 0 ? 'positive' : 'negative')) + '</small>');
    h += row('ATR 14', '<b class="num">' + lvl(I.atrD) + '</b><small>typical daily range, ' + pct(I.atrPct).replace('+', '') + ' of price</small>');
    h += row((I.weeks52 || 52) + '-week range', '<b class="num">' + lvl(I.lo52) + ' to ' + lvl(I.hi52) + '</b><small>price at ' + (I.pos52 == null ? '–' : Math.round(I.pos52 * 100) + '%') + ' of the range</small>');
    h += row('Weekly averages', '<b class="num">' + lvl(I.ema10w) + ' / ' + lvl(I.sma40w) + (I.sma100w != null ? ' / ' + lvl(I.sma100w) : '') + (I.sma200w != null ? ' / ' + lvl(I.sma200w) : '') + '</b><small>10-week EMA, 40-week' + (I.sma100w != null ? ', 100-week' : '') + (I.sma200w != null ? ', 200-week' : '') + ' average</small>');
    if (I.sma10m != null) h += row('Monthly averages', '<b class="num">' + lvl(I.sma10m) + (I.sma20m != null ? ' / ' + lvl(I.sma20m) : '') + '</b><small>10-month' + (I.sma20m != null ? ' and 20-month' : '') + ' average</small>');
    h += '</dl>';
    const p = an[state.horizon];
    if (p.ok && p.fibLeg) {
      const L = p.fibLeg;
      h += '<h3>Fibonacci levels</h3><p class="small muted">' + (L.dirUp ? 'Pullback levels of the rise from ' + lvl(L.lo) + ' to ' + lvl(L.hi) : 'Bounce levels of the fall from ' + lvl(L.hi) + ' to ' + lvl(L.lo)) + ' on ' + p.tf + ' bars' + (L.provisional ? '. This swing is still running, so the levels can move' : '') + '.</p><dl class="rows tight">';
      p.fib.forEach(f => { h += row(esc(f.label), '<b class="num">' + lvl(f.p) + '</b><small>' + pct(f.p / p.close - 1) + ' from the last close</small>'); });
      h += '</dl><p class="small muted">Fibonacci levels are widely watched reference points. The evidence that they predict prices is weak.</p>';
    }
    h += '<p class="small muted">Price history: ' + esc(hist.src) + (hist.saved ? ' (saved copy)' : '') + ', ' + hist.daily.length + ' daily, ' + hist.weekly.length + ' weekly and ' + (hist.monthly || []).length + ' monthly bars. Levels come from daily and weekly bars only.</p>';
    el.innerHTML = h;
  }

  // ---------- chart ----------
  // max: the most bars the chart opens with. A phone opens with fewer, so that every bar is a candle wide enough to tap.
  const TF = { daily: { max: 120 }, weekly: { max: 120 }, monthly: { max: 60 } };
  // Room kept to the right of the newest bar, in pixels, for the confluence zones known at its close.
  const STRIP = 46;
  // How many bars after a tapped past bar its zones are drawn over.
  const ZONE_BARS = 20;
  const CHART_H = 300, PAD_L = 6, PAD_R = 54, PRICE_Y = 14, PRICE_H = 196, RSI_Y = 232, RSI_H = 46, MIN_BARS = 20;
  // What the chart is showing. right: the place just after the last visible bar, counted in bars from the oldest one, so
  // right = bars.length is the newest bar at the edge. pick: the time of the tapped bar. zoom: bars across, once pinched.
  // ahead: the room to the right of the newest bar, counted in bars. now: the zones at the newest bar, seen: at the tapped one.
  const view = { id: null, tf: null, bars: null, S: null, W: 0, n: 0, right: 0, pick: null, zoom: {}, skin: null, ahead: 0, now: null, seen: null, zone: null, hits: [] };
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const plotW = () => Math.max(40, view.W - PAD_L - PAD_R);
  const slotW = () => plotW() / view.n;
  // Zoomed out, neighbouring bars share one candle, so candles never get thinner than this many pixels.
  const CANDLE_W = 3, MERGE = [1, 2, 3, 4, 5, 7, 10, 14, 20, 30, 40, 60, 90];
  const merged = () => { const need = CANDLE_W / slotW(); return MERGE.find(k => k >= need) || Math.ceil(need); };
  const unitName = k => k + ' ' + { daily: 'day', weekly: 'week', monthly: 'month' }[view.tf] + (k > 1 ? 's' : '');
  const homeRight = () => view.bars.length + view.ahead;
  function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function clampView() {
    const share = view.now && view.now.shown.length ? STRIP / plotW() : 0, most = view.bars.length / (1 - share);
    view.n = clamp(view.zoom[view.tf] || Math.min(TF[view.tf].max, Math.round(plotW() / 4)), Math.min(MIN_BARS, most), most);
    view.ahead = view.n * share;
    view.right = clamp(view.right, view.n, homeRight());
  }
  // Index of the last bar at or before a time, or -1.
  function barAt(bars, t) {
    let a = 0, b = bars.length;
    while (a < b) { const m = (a + b) >> 1; if (bars[m].t <= t) a = m + 1; else b = m; }
    return a - 1;
  }
  const pickIndex = () => { const i = view.pick == null || !view.bars ? -1 : barAt(view.bars, view.pick); return i >= 0 && view.bars[i].t === view.pick ? i : -1; };
  // A new asset or bar length starts at the newest bar. A price refresh can add a bar and drop the oldest one, so it holds
  // on to the dates in view instead of the bar numbers.
  function syncView(id, tf, bars) {
    if (view.id !== id || view.tf !== tf || !view.bars) { stopGlide(); view.pick = null; view.right = Infinity; }
    else if (view.right >= homeRight() - 0.01) view.right = Infinity;
    else if (view.bars !== bars) {
      const k = clamp(Math.floor(view.right) - 1, 0, view.bars.length - 1);
      view.right += barAt(bars, view.bars[k].t) - k;
    }
    view.id = id; view.tf = tf; view.bars = bars;
    if (pickIndex() < 0) view.pick = null;
    clampView();
  }
  const barDate = (t, tf) => new Date(t).toLocaleDateString('en-GB', tf === 'monthly' ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });

  // Full draw: new prices, another asset, bar length, holding period, screen width or theme.
  function drawChart() {
    const cv = $('#chart'), a = selAsset(), note = $('#chartNote');
    view.W = cv.parentElement.clientWidth;
    const dpr = window.devicePixelRatio || 1, w = Math.round(view.W * dpr), h = Math.round(CHART_H * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; cv.style.height = CHART_H + 'px'; }
    view.skin = { cardBg: cssVar('--card'), ink: cssVar('--ink'), muted: cssVar('--muted'), line: cssVar('--line'), up: cssVar('--up'), dn: cssVar('--down'), accent: cssVar('--accent'), warn: cssVar('--warn'), zone: cssVar('--zone') };
    const hist = a && state.hist[a.id], an = a && state.an[a.id];
    const tf = TF[state.tf] ? state.tf : 'daily', bars = (hist && hist[tf]) || [];
    const say = !hist || !an ? (a && state.histErr[a.id] ? 'No chart: price history is unavailable.' : 'Loading chart…')
      : bars.length < 2 ? 'No ' + tf + ' bars for this one yet.' : !an.series[tf] ? 'Reload the page to see the ' + tf + ' chart.' : '';
    if (say) {
      stopGlide(); view.id = null; view.bars = null; view.S = null; view.pick = null;
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, view.W, CHART_H);
      g.font = '11px "IBM Plex Mono", ui-monospace, monospace'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = view.skin.muted; g.fillText(say, 12, 24);
      if (note) note.textContent = '';
      cv.setAttribute('aria-label', say);
      renderBar();
      return;
    }
    const daily = tf === 'daily', S = an.series[tf], sk = view.skin;
    const fits = t => (t === 'daily') === daily; // weekly levels also show on the monthly chart
    view.zoneBars = fits(Core.CFG[Core.CONFLUENCE.plan[state.horizon]].tf) ? zoneBars(hist) : null;
    view.now = view.zoneBars ? zonesNow(hist) : null;
    syncView(a.id, tf, bars);
    const plan = an[state.horizon];
    view.asset = a; view.S = S;
    view.plan = plan && plan.ok && fits(plan.tf) ? plan : null;
    view.overlays = (daily ? [['ema20', sk.accent, 'EMA 20'], ['ema50', sk.warn, 'EMA 50'], ['sma200', sk.muted, 'SMA 200']]
      : tf === 'weekly' ? [['ema10', sk.accent, 'EMA 10'], ['sma40', sk.warn, 'SMA 40'], ['sma200', sk.muted, 'SMA 200']]
      : [['sma10', sk.accent, 'SMA 10'], ['sma20', sk.warn, 'SMA 20']]).filter(o => S[o[0]] && S[o[0]].some(v => v != null));
    if (note) note.textContent = bars.length.toLocaleString('en-US') + ' finished ' + tf + ' bars, back to ' + dateStr(bars[0].t) + reach(a, hist, bars, daily) + ' Drag the chart to go back and pinch to zoom. Tap a bar for its prices, or hold and slide across the bars.';
    renderBar(); paint(); settle();
  }

  // Why the bars start where they do, for the line under the chart.
  function reach(a, hist, bars, daily) {
    if (hist.saved) return ' (saved copy).';
    if (daily && hist.older) return '. Loading older ones…';
    if (daily && hist.pair && !hist.whole) return '. Older ones did not load, so the app will try again.';
    if ((hist.pair || hist.bf) && bars[0].t > backTo() + 7 * DAY) return ', when ' + (a.kind === 'gold' ? 'the PAXG gold token' : hist.bf ? 'this contract' : 'it') + ' was listed on Binance.';
    return '.';
  }
  let paintAt = 0;
  function repaint() { if (!paintAt) paintAt = requestAnimationFrame(() => { paintAt = 0; paint(); }); }
  // Draws the bars in view. It runs on every frame of a drag, so it only touches the canvas and the Newest button.
  function paint() {
    const bars = view.bars, S = view.S, plan = view.plan;
    if (!bars) return;
    const { cardBg, ink, muted, line, up, dn, accent, warn, zone } = view.skin;
    const cv = $('#chart'), g = cv.getContext('2d'), dpr = window.devicePixelRatio || 1, W = view.W, R = W - PAD_R;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, CHART_H);
    g.font = '11px "IBM Plex Mono", ui-monospace, monospace'; g.lineWidth = 1;
    const slot = slotW(), left = view.right - view.n, last = bars.length - 1;
    const k = merged(), tail = i => last - Math.floor((last - i) / k) * k, first = i => Math.max(0, tail(i) - k + 1); // last and first bar of the candle that holds bar i, counted back from the newest
    const i0 = first(clamp(Math.floor(left + 0.001), 0, last)), i1 = clamp(Math.ceil(view.right - 0.001) - 1, i0, last); // bars in view
    const j0 = Math.max(0, i0 - 1), j1 = Math.min(last, i1 + 1); // one more on each side, so lines run on to the edges
    const X = i => PAD_L + (i - left + 0.5) * slot;
    // price scale: fits what is in view
    let hiI = i0, loI = i0;
    for (let i = i0; i <= i1; i++) { if (bars[i].h > bars[hiI].h) hiI = i; if (bars[i].l < bars[loI].l) loI = i; }
    const barHi = bars[hiI].h, barLo = bars[loI].l;
    let hi = barHi, lo = barLo;
    for (let i = i0; i <= i1; i++) { const u = S.bb.up[i], l = S.bb.lo[i]; if (u != null) { if (u > hi) hi = u; if (l < lo) lo = l; } }
    // a wide band must not squash the bars or push the scale under zero
    lo = Math.max(lo, barLo - (barHi - barLo) * 0.2, barLo * 0.7); hi = Math.min(hi, barHi + (barHi - barLo) * 0.2);
    const levels = i1 === last ? plan : null; // the plan is about now, so its levels leave with the newest bar
    const marks = [];
    if (levels && levels.zone) {
      marks.push(levels.zone.lo, levels.stop.p);
      levels.targets.forEach(t => marks.push(t.p));
    } else if (levels && levels.dca) { levels.dca.slice(0, 2).forEach(d => marks.push(d.p)); levels.targets.slice(0, 1).forEach(t => marks.push(t.p)); }
    marks.forEach(m => { if (m > hi && m < hi * 1.35) hi = m; if (m < lo && m > lo * 0.65) lo = m; });
    // zones may stretch the scale a little, so the bars stay easy to read
    if (view.now && i1 === last) { const room = (hi - lo) * 0.15, top = hi + room, low = lo - room; view.now.shown.forEach(z => { if (z.hi <= top) hi = Math.max(hi, z.hi); if (z.lo >= low) lo = Math.min(lo, z.lo); }); }
    const padY = (hi - lo) * 0.05 || hi * 0.01 || 1; lo -= padY; hi += padY;
    if (lo <= 0) lo = barLo * 0.6;
    const Y = v => PRICE_Y + (hi - v) / (hi - lo) * PRICE_H;
    const RY = v => RSI_Y + (100 - v) / 100 * RSI_H;
    // grid + axes
    const [ticks, tickTf] = timeTicks(i0, i1, slot), pi = pickIndex(), fi = pi < 0 ? last : pi;
    const tagY = pi >= 0 && X(pi) >= PAD_L && X(pi) <= R ? Y(bars[pi].c) : -99; // the tapped price covers this part of the axis
    g.strokeStyle = line; g.fillStyle = muted; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.beginPath();
    for (let k = 0; k <= 4; k++) {
      const v = lo + (hi - lo) * k / 4, y = Math.round(Y(v)) + 0.5;
      g.moveTo(PAD_L, y); g.lineTo(R, y); if (Math.abs(y - tagY) > 14) g.fillText(lvl(v), R + 5, y);
    }
    ticks.forEach(i => { const x = Math.round(X(i)) + 0.5; if (x > PAD_L && x < R) { g.moveTo(x, PRICE_Y); g.lineTo(x, PRICE_Y + PRICE_H); g.moveTo(x, RSI_Y); g.lineTo(x, RSI_Y + RSI_H); } });
    g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'top';
    const free = (x, w) => x - w >= 0 && x + w <= R + 8 && (pi < 0 || Math.abs(x - X(pi)) > w + 42); // clear of the edges and of the tapped date
    ticks.forEach(i => { const x = X(i), s = barDate(bars[i].t, tickTf), w = g.measureText(s).width / 2; if (free(x, w)) g.fillText(s, x, RSI_Y + RSI_H + 6); });
    // everything priced is clipped to the plot
    g.save(); g.beginPath(); g.rect(PAD_L, PRICE_Y - 2, R - PAD_L, PRICE_H + 4); g.clip();
    const trace = (arr, y) => { let on = false; g.beginPath(); for (let i = j0; i <= j1; i++) { const v = arr[i]; if (v == null) continue; if (on) g.lineTo(X(i), y(v)); else { g.moveTo(X(i), y(v)); on = true; } } return on; };
    // bollinger band
    if (trace(S.bb.up, Y)) {
      for (let i = j1; i >= j0; i--) { const l = S.bb.lo[i]; if (l != null) g.lineTo(X(i), Y(l)); }
      g.closePath(); g.globalAlpha = 0.10; g.fillStyle = accent; g.fill(); g.globalAlpha = 1;
    }
    // plan marks
    const usedY = [];
    const hl = (v, col, txt) => {
      if (v < lo || v > hi) return;
      const y = Math.round(Y(v)) + 0.5;
      g.setLineDash([5, 4]); g.strokeStyle = col; g.beginPath(); g.moveTo(PAD_L, y); g.lineTo(R, y); g.stroke(); g.setLineDash([]);
      if (usedY.some(u => Math.abs(u - y) < 13)) return; // keep labels from sitting on each other
      usedY.push(y);
      g.fillStyle = col; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText(txt, PAD_L + 4, y - 2);
    };
    if (levels && levels.zone) {
      const y1 = Y(levels.zone.hi), y2 = Y(levels.zone.lo);
      g.globalAlpha = 0.22; g.fillStyle = levels.counter ? warn : up; g.fillRect(PAD_L, y1, R - PAD_L, Math.max(2, y2 - y1)); g.globalAlpha = 1;
      hl(levels.stop.p, dn, 'Invalidation');
      levels.targets.forEach((t, k) => hl(t.p, accent, 'Exit ' + (k + 1)));
    } else if (levels && levels.dca) {
      levels.dca.forEach((d, k) => hl(d.p, up, 'DCA ' + (k + 1)));
      levels.targets.forEach((t, k) => hl(t.p, accent, 'Level above ' + (k + 1)));
    }
    // confluence zones start at the bar at whose close they were known: the tapped bar, or else the newest one
    view.hits = [];
    const zones = view.seen || view.now, from = view.seen ? pi : last, x0 = X(from) + slot / 2;
    if (zones && x0 < R) {
      const x1 = view.seen ? Math.min(R, x0 + Math.max(STRIP, ZONE_BARS * slot)) : R, end = view.seen ? 0 : 1;
      zones.shown.forEach(z => {
        const off = z.lo > hi ? -1 : z.hi < lo ? 1 : 0, yt = Y(Math.min(z.hi, hi)), yb = Y(Math.max(z.lo, lo)), h = Math.max(5, yb - yt), y = off ? (off < 0 ? PRICE_Y : PRICE_Y + PRICE_H) : clamp((yt + yb) / 2, PRICE_Y + h / 2, PRICE_Y + PRICE_H - h / 2), on = z === view.zone;
        g.fillStyle = g.strokeStyle = zone;
        if (off) { // beyond the scale: an arrow at the edge
          if (!end || x1 - x0 < STRIP / 2) return;
          const x = (x0 + x1) / 2; g.beginPath(); g.moveTo(x - 6, y - off * 8); g.lineTo(x + 6, y - off * 8); g.lineTo(x, y - off); g.closePath(); g.fill();
        } else {
          g.globalAlpha = on ? 0.5 : 0.24; g.fillRect(x0, y - h / 2, x1 - x0, h); g.globalAlpha = 1;
          g.beginPath(); g.moveTo(x0 + 0.5, y - h / 2); g.lineTo(x0 + 0.5, y + h / 2); g.stroke();
          if (on) g.strokeRect(x0 + 0.5, y - h / 2 - 0.5, x1 - x0 - 1, h + 1);
        }
        if (end) view.hits.push({ z, off, x: x0, y1: y - h / 2, y2: y + h / 2 });
      });
    }
    // candles: the first open, the last close, the highest high and the lowest low of their bars
    const mid = i => (X(first(i)) + X(tail(i))) / 2, bw = Math.max(1, Math.min(14, slot * k * 0.62));
    for (let i = first(j0), e; i <= j1; i = e + 1) {
      e = tail(i);
      let h = bars[i].h, l = bars[i].l;
      for (let q = i + 1; q <= e; q++) { if (bars[q].h > h) h = bars[q].h; if (bars[q].l < l) l = bars[q].l; }
      const o = bars[i].o, c = bars[e].c, rise = c >= o, x = mid(i), y1 = Y(Math.max(o, c)), y2 = Y(Math.min(o, c)), bh = Math.max(1, y2 - y1);
      g.strokeStyle = g.fillStyle = rise ? up : dn;
      if (rise && bw >= 3 && bh >= 3) { // rising candles are hollow
        g.beginPath(); g.moveTo(x, Y(h)); g.lineTo(x, y1); g.moveTo(x, y2); g.lineTo(x, Y(l)); g.stroke();
        g.strokeRect(x - bw / 2 + 0.5, y1 + 0.5, bw - 1, bh - 1);
      } else { g.beginPath(); g.moveTo(x, Y(h)); g.lineTo(x, Y(l)); g.stroke(); g.fillRect(x - bw / 2, y1, bw, bh); }
    }
    // overlays
    g.lineWidth = 1.5;
    view.overlays.forEach(o => { g.strokeStyle = o[1]; if (trace(S[o[0]], Y)) g.stroke(); });
    g.lineWidth = 1;
    g.restore();
    // one dot for each kind of level that meets in a zone
    g.fillStyle = zone; view.hits.forEach(q => { if (q.off || R - q.x < STRIP / 2) return; for (let k = 0; k < q.z.kinds; k++) { g.beginPath(); g.arc((q.x + R) / 2 + (k - (q.z.kinds - 1) / 2) * 8, (q.y1 + q.y2) / 2, 2.4, 0, 7); g.fill(); } });
    // highest and lowest price in view
    g.fillStyle = ink; g.strokeStyle = ink; g.textBaseline = 'middle';
    [[hiI, barHi, -1], [loI, barLo, 1]].forEach(m => {
      const x = clamp(mid(m[0]), PAD_L, R), y = clamp(Y(m[1]) + m[2] * 5, PRICE_Y - 6, PRICE_Y + PRICE_H + 6), side = x > (PAD_L + R) / 2 ? -1 : 1, s = short(m[1]);
      const w = g.measureText(s).width, tx = x + side * 14;
      g.globalAlpha = 0.8; g.fillStyle = cardBg; g.fillRect(side > 0 ? tx - 2 : tx - w - 2, y - 7, w + 4, 14); g.globalAlpha = 1;
      g.fillStyle = ink; g.beginPath(); g.moveTo(x + side * 2, y); g.lineTo(x + side * 11, y); g.stroke();
      g.textAlign = side > 0 ? 'left' : 'right'; g.fillText(s, tx, y);
    });
    if (k > 1) { g.fillStyle = muted; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText('Candle: ' + unitName(k), PAD_L + 100, RSI_Y - 3); }
    // RSI panel
    g.strokeStyle = line; g.strokeRect(PAD_L + 0.5, RSI_Y + 0.5, R - PAD_L - 1, RSI_H);
    [30, 70].forEach(v => { const y = Math.round(RY(v)) + 0.5; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(PAD_L, y); g.lineTo(R, y); g.stroke(); g.setLineDash([]); g.fillStyle = muted; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(String(v), R + 5, y); });
    g.save(); g.beginPath(); g.rect(PAD_L, RSI_Y, R - PAD_L, RSI_H); g.clip();
    g.strokeStyle = ink; g.lineWidth = 1.3; if (trace(S.rsi, RY)) g.stroke(); g.lineWidth = 1;
    g.restore();
    g.fillStyle = muted; g.textAlign = 'left'; g.textBaseline = 'bottom';
    g.fillText('RSI 14' + (S.rsi[fi] != null ? '  ' + S.rsi[fi].toFixed(1) : S.rsi.some(v => v != null) ? '' : ' needs more bars'), PAD_L + 4, RSI_Y - 3);
    if (pi >= 0) crosshair(g, pi, X(pi), Y, RY, R);
    const away = $('#toNewest'), hide = view.right >= homeRight() - 0.5;
    if (away && away.hidden !== hide) away.hidden = hide;
  }
  function crosshair(g, i, x, Y, RY, R) {
    const { cardBg, ink } = view.skin, b = view.bars[i], y = Y(b.c), r = view.S.rsi[i];
    if (x < PAD_L || x > R) return;
    g.strokeStyle = ink; g.fillStyle = ink; g.setLineDash([3, 3]); g.globalAlpha = 0.7; g.beginPath();
    g.moveTo(Math.round(x) + 0.5, PRICE_Y - 2); g.lineTo(Math.round(x) + 0.5, RSI_Y + RSI_H); g.moveTo(PAD_L, Math.round(y) + 0.5); g.lineTo(R, Math.round(y) + 0.5);
    g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    [y, r == null ? null : RY(r)].forEach(v => { if (v == null) return; g.beginPath(); g.arc(x, v, 3, 0, 7); g.fill(); });
    const tag = (s, tx, ty, w) => { g.fillStyle = ink; g.fillRect(tx, ty - 8, w, 16); g.fillStyle = cardBg; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(s, tx + w / 2, ty + 0.5); };
    tag(short(b.c), R, y, PAD_R);
    const d = barDate(b.t, view.tf), w = g.measureText(d).width + 12;
    tag(d, clamp(x - w / 2, 0, R - w + PAD_R), RSI_Y + RSI_H + 11, w);
  }
  // Bars that start a new week, month, quarter or year, whichever leaves room for the dates.
  const barDays = tf => (tf === 'daily' ? 1 : tf === 'weekly' ? 7 : 30.44);
  const ymd = f => t => f(new Date(t));
  const TICKS = [
    [1, t => Math.floor(t / DAY)], [7, t => Math.floor((t / DAY + 3) / 7)], [14, t => Math.floor((t / DAY + 3) / 14)],
    [30.44, ymd(d => d.getUTCFullYear() * 12 + d.getUTCMonth())], [91.3, ymd(d => d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3))],
    [182.6, ymd(d => d.getUTCFullYear() * 2 + Math.floor(d.getUTCMonth() / 6))], [365.25, ymd(d => d.getUTCFullYear())], [730.5, ymd(d => Math.floor(d.getUTCFullYear() / 2))], [1826, ymd(d => Math.floor(d.getUTCFullYear() / 5))]
  ];
  function timeTicks(i0, i1, slot) {
    const bars = view.bars, perDay = slot / barDays(view.tf), [days, key] = TICKS.find(x => x[0] * perDay >= 68) || TICKS[TICKS.length - 1], out = [];
    for (let i = Math.max(1, i0); i <= i1; i++) if (key(bars[i].t) !== key(bars[i - 1].t)) out.push(i);
    return [out, days < 30 ? view.tf : 'monthly'];
  }
  // A price for tight places: no cents from 1,000 up.
  const short = x => (Math.abs(x) >= 1000 ? x.toLocaleString('en-US', { maximumFractionDigits: 0 }) : fmt(x));
  const bigNum = x => (x >= 1e9 ? (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : x >= 1e3 ? (x / 1e3).toFixed(2) + 'K' : x.toLocaleString('en-US', { maximumFractionDigits: 2 }));

  // The prices of the tapped bar above the chart, or of the newest finished bar when none is tapped.
  function renderBar() {
    const el = $('#bar'), leg = $('#legend');
    if (!el || !leg) return;
    const put = (e, h) => { if (e.dataset.h !== h) { e.dataset.h = h; e.innerHTML = h; } }; // only touch the page when something changed
    if (!view.bars) { [el, leg, $('#barDate'), $('#barMore'), $('#zoneLine')].forEach(e => put(e, '')); $('#barBtns').hidden = $('#toNewest').hidden = true; return; }
    const pi = pickIndex(), i = pi < 0 ? view.bars.length - 1 : pi, b = view.bars[i], p = view.bars[i - 1], tf = view.tf, a = view.asset, S = view.S;
    const when = tf === 'monthly' ? new Date(b.t).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      : tf === 'weekly' ? 'Week of ' + dateStr(b.t) : new Date(b.t).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }) + ' ' + dateStr(b.t);
    const d = p ? b.c - p.c : null, cls = d == null ? '' : d >= 0 ? 'up' : 'dn';
    const cell = (k, v, c) => '<div><dt>' + k + '</dt><dd class="num' + (c ? ' ' + c : '') + '">' + fmt(v) + '</dd></div>';
    put($('#barDate'), '<b>' + esc(when) + '</b>' + (pi < 0 ? ' <small>newest bar</small>' : ''));
    put(el, cell('Open', b.o) + cell('High', b.h) + cell('Low', b.l) + cell('Close', b.c, b.c >= b.o ? 'up' : 'dn'));
    put($('#barMore'), '<span>' + (d == null ? 'Oldest bar' : '<b class="num ' + cls + '">' + (d > 0 ? '+' : '') + (Math.abs(d) < 1 && b.c >= 1 ? d.toFixed(2) : short(d)) + ' (' + pct(b.c / p.c - 1, 2) + ')</b> vs prior close') + '</span>' +
      (b.v > 0 ? '<span>Vol <b class="num">' + bigNum(b.v) + '</b>' + (a.kind === 'crypto' ? ' ' + esc(a.sym) : a.kind === 'gold' ? ' PAXG' : '') + '</span>' : ''));
    put(leg, view.overlays.map(o => '<span><i style="background:' + esc(o[1]) + '"></i>' + o[2] + ' <b class="num">' + (S[o[0]][i] == null ? '–' : short(S[o[0]][i])) + '</b></span>').join('') +
      (S.bb.up.some(v => v != null) ? '<span><i class="band"></i>Bands <b class="num">' + (S.bb.up[i] == null ? '–' : short(S.bb.lo[i]) + ' to ' + short(S.bb.up[i])) + '</b></span>' : ''));
    // zones of the tapped bar, worked out from the bars that had closed by then
    const zi = !view.zoneBars || pi < 0 ? -1 : tf === 'monthly' ? barAt(view.zoneBars, Core.monthStart(b.t + 32 * DAY) - 7 * DAY) : pi;
    view.seen = view.zoneBars && pi >= 0 && pi < view.bars.length - 1 ? zonesAt(view.zoneBars, zi) : null;
    if (view.seen || !view.now || !view.now.shown.includes(view.zone)) view.zone = null;
    const q = view.seen || view.now;
    put($('#zoneLine'), !q ? '' : '<i></i>' + (view.zone ? '<b class="num">' + zoneRange(view.zone) + '</b> ' + zoneDots(view.zone) + ' ' + view.zone.parts.map(x => zonePart(x) + ' <span class="num">' + px4(x.p) + '</span>').join(', ') + '.'
      : (view.seen ? 'Zones known on this date' : 'Confluence zones now') + ': ' + (!q.ok ? 'too few bars for them.' : q.shown.length ? q.shown.map(z => '<span class="z"><b class="num">' + zoneRange(z) + '</b> ' + zoneDots(z) + '</span>').join(' ') + (view.seen ? '' : ' Tap one on the right of the chart for its levels.') : 'none near the price.')));
    $('#barBtns').hidden = pi < 0;
    $('#barPrev').disabled = i <= 0; $('#barNext').disabled = i >= view.bars.length - 1;
  }
  // Picks a bar and, when it is out of view, brings it back in.
  function pickBar(i, follow) {
    if (!view.bars) return;
    view.pick = i == null ? null : view.bars[clamp(i, 0, view.bars.length - 1)].t;
    const k = pickIndex();
    if (follow && k >= 0) { stopGlide(); view.right = clamp(view.right, k + 1, k + view.n); clampView(); }
    renderBar(); repaint();
  }
  // A tap on a zone beside the newest bar shows its levels, and a second tap puts them away.
  function tapZone(x, y) {
    const near = view.seen ? [] : view.hits.filter(q => x >= q.x - 2).map(q => ({ z: q.z, d: Math.max(0, q.y1 - y, y - q.y2) })).filter(q => q.d <= 22).sort((a, b) => a.d - b.d);
    if (!near.length) return false;
    view.zone = near[0].z === view.zone ? null : near[0].z;
    renderBar(); repaint();
    return true;
  }
  function goNewest() { stopGlide(); view.pick = null; view.right = Infinity; if (view.bars) { clampView(); renderBar(); repaint(); settle(); } }
  // Once the chart stops moving, say what it shows for screen readers.
  function settle() {
    if (!view.bars) return;
    const a = view.asset, last = view.bars.length - 1, i0 = clamp(Math.floor(view.right - view.n + 0.001), 0, last), i1 = clamp(Math.ceil(view.right - 0.001) - 1, i0, last);
    const shown = view.overlays.map(o => o[2]).concat(view.S.bb.up.some(v => v != null) ? ['Bollinger Bands'] : [], view.S.rsi.some(v => v != null) ? ['RSI'] : []);
    $('#chart').setAttribute('aria-label', (a.name || a.sym) + ' ' + view.tf + ' candles' + (merged() > 1 ? ', each covering ' + unitName(merged()) + ',' : '') + ' from ' + barDate(view.bars[i0].t, view.tf) + ' to ' + barDate(view.bars[i1].t, view.tf) + (shown.length ? ' with ' + shown.join(', ') : '') + '. Arrow keys move from bar to bar.');
  }

  // ---------- chart: drag, pinch, tap ----------
  let glideAt = 0;
  function stopGlide() { const on = !!glideAt; if (on) { cancelAnimationFrame(glideAt); glideAt = 0; } return on; }
  function panBy(px) { const was = view.right; view.right -= px / slotW(); clampView(); return view.right !== was; }
  // Lets a flick run on and slow down.
  function glide(v) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return settle();
    let t = performance.now();
    const step = now => {
      const dt = Math.max(0, now - t), left = Math.exp(-dt / 325); // the share of speed left after dt ms
      t = now; glideAt = 0;
      if (!view.bars) return;
      const moved = dt === 0 || panBy(v * 325 * (1 - left));
      v *= left;
      paint();
      if (moved && Math.abs(v) > 0.03) glideAt = requestAnimationFrame(step); else settle();
    };
    glideAt = requestAnimationFrame(step);
  }
  function zoomTo(n, atX) { // keeps the bar under atX in its place
    const k = view.right - view.n + (atX - PAD_L) / slotW();
    view.zoom[view.tf] = n; clampView();
    view.right = k + view.n - (atX - PAD_L) / slotW(); clampView();
  }
  function bindChart() {
    const cv = $('#chart');
    const HOLD = 350, SLOP = 5;
    let m = null; // the move in progress: wait (not decided yet), pan, pinch, scrub, or page (left to the browser to scroll)
    const px = p => p.clientX - cv.getBoundingClientRect().left;
    const barUnder = x => clamp(Math.floor(view.right - view.n + (clamp(x, PAD_L, view.W - PAD_R - 0.01) - PAD_L) / slotW()), 0, view.bars.length - 1);
    const scrub = x => { const i = barUnder(x); if (view.bars[i].t !== view.pick) pickBar(i); };
    const start = p => {
      const stopped = stopGlide();
      m = { mode: 'wait', x0: p.clientX, y0: p.clientY, x: p.clientX, stopped, track: [] };
      m.hold = setTimeout(() => { if (m && m.mode === 'wait' && view.bars) { m.mode = 'scrub'; scrub(px(p)); } }, HOLD);
    };
    const move = p => {
      if (m.mode === 'wait') {
        const dx = Math.abs(p.clientX - m.x0), dy = Math.abs(p.clientY - m.y0);
        if (Math.max(dx, dy) < SLOP) return;
        clearTimeout(m.hold);
        m.mode = dx > dy ? 'pan' : 'page';
      }
      if (m.mode === 'pan') {
        panBy(p.clientX - m.x); m.x = p.clientX;
        const now = performance.now();
        m.track.push([now, p.clientX]); while (m.track.length > 2 && now - m.track[0][0] > 90) m.track.shift();
        repaint();
      } else if (m.mode === 'scrub') scrub(px(p));
    };
    const end = () => {
      clearTimeout(m.hold);
      if (m.mode === 'wait' && !m.stopped) {
        const box = cv.getBoundingClientRect(), x = m.x0 - box.left;
        if (!tapZone(x, m.y0 - box.top)) { const i = barUnder(x); pickBar(view.bars[i].t === view.pick ? null : i); }
      }
      if (m.stopped && m.mode === 'wait') settle(); // a touch that only stopped the glide
      if (m.mode === 'pan') {
        const a = m.track[0], b = m.track[m.track.length - 1], v = a && b[0] > a[0] && performance.now() - b[0] < 60 ? (b[1] - a[1]) / (b[0] - a[0]) : 0;
        if (Math.abs(v) > 0.1) glide(clamp(v, -4, 4)); else settle();
      }
      m = null;
    };
    const drop = () => { if (m) clearTimeout(m.hold); m = null; settle(); };
    // Fingers. The browser keeps up and down swipes for scrolling the page; a sideways one is taken here.
    const pinch = ts => ({ d: Math.max(10, Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY)), x: (px(ts[0]) + px(ts[1])) / 2 });
    cv.addEventListener('touchstart', e => {
      if (!view.bars) return;
      const ts = e.targetTouches;
      if (ts.length === 1) { if (m) drop(); start(ts[0]); }
      else if (ts.length === 2 && !(m && m.mode === 'page')) { stopGlide(); if (m) clearTimeout(m.hold); m = Object.assign({ mode: 'pinch' }, pinch(ts)); }
    }, { passive: true });
    cv.addEventListener('touchmove', e => {
      if (!m || !view.bars) return;
      const ts = e.targetTouches;
      if (m.mode === 'pinch') {
        if (ts.length < 2) return;
        const q = pinch(ts);
        zoomTo(view.n * m.d / q.d, m.x); panBy(q.x - m.x); m.d = q.d; m.x = q.x; repaint();
      } else move(ts[0]);
      if (m.mode !== 'page' && m.mode !== 'wait' && e.cancelable) e.preventDefault();
    }, { passive: false });
    cv.addEventListener('touchend', e => {
      if (!m || !view.bars) return;
      const ts = e.targetTouches;
      if (m.mode === 'pinch') { if (ts.length === 1) m = { mode: 'pan', x: ts[0].clientX, track: [] }; else if (!ts.length) drop(); return; }
      if (!ts.length) end();
    });
    cv.addEventListener('touchcancel', drop);
    cv.addEventListener('gesturestart', e => e.preventDefault()); // Safari would zoom the page
    cv.addEventListener('contextmenu', e => { if (m) e.preventDefault(); });
    // Mouse and keyboard, for a computer.
    cv.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' || e.button || !view.bars) return; cv.setPointerCapture(e.pointerId); start(e); });
    cv.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && m && view.bars) { if (m.mode === 'wait' && Math.abs(e.clientY - m.y0) >= SLOP) { clearTimeout(m.hold); m.mode = 'pan'; } move(e); } });
    cv.addEventListener('pointerup', e => { if (e.pointerType === 'mouse' && m && view.bars) end(); });
    cv.addEventListener('pointercancel', e => { if (e.pointerType === 'mouse') drop(); });
    cv.addEventListener('wheel', e => {
      if (!view.bars) return;
      if (e.ctrlKey) { e.preventDefault(); stopGlide(); zoomTo(view.n * Math.exp(clamp(e.deltaY, -50, 50) / 100), px(e)); }
      else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); stopGlide(); panBy(-e.deltaX); }
      else return;
      repaint();
    }, { passive: false });
    cv.addEventListener('keydown', e => {
      if (!view.bars || e.altKey || e.ctrlKey || e.metaKey) return;
      const i = pickIndex(), mid = PAD_L + plotW() / 2;
      const step = d => pickBar(i < 0 ? barUnder(view.W) : i + d, true);
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'Escape') pickBar(null);
      else if (e.key === 'End') goNewest();
      else if (e.key === '+' || e.key === '=') { zoomTo(view.n / 1.25, mid); repaint(); }
      else if (e.key === '-') { zoomTo(view.n * 1.25, mid); repaint(); }
      else return;
      e.preventDefault(); settle();
    });
    const on = (id, f) => { const b = $(id); if (b) b.addEventListener('click', f); };
    on('#barPrev', () => pickBar(pickIndex() - 1, true));
    on('#barNext', () => pickBar(pickIndex() + 1, true));
    on('#barClose', () => pickBar(null));
    on('#toNewest', goNewest);
  }

  // ---------- render: all ----------
  function renderDetail() { renderHead(); renderPlan(); renderIndicators(); drawChart(); renderBanner(); }
  async function select(id) {
    state.sel = id; store.set('pm.sel', id); state.removeArm = 0;
    renderStrip(); renderDetail();
    const a = selAsset();
    if (!a) return;
    try { await loadHistory(a); } catch (e) { state.histErr[id] = state.histErr[id] || 'The price history could not be loaded.'; }
    if (state.sel === id) renderDetail();
  }

  // ---------- add / remove / settings ----------
  let adding = false;
  function savedNames() {
    const A = (state.snapshot && state.snapshot.assets) || {};
    const names = Object.keys(A).map(id => { const sym = id.split(':')[1]; return id === 'gold:XAU' ? 'gold' : sym; });
    return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names.join('');
  }
  async function addAsset(kind, raw) {
    const msg = $('#addMsg');
    if (adding) return;
    const r = resolveSymbol(kind, raw);
    if (!r) { msg.textContent = 'Type a symbol or a name first, such as ETH, chainlink or NVDA.'; return; }
    const sym = r.sym, id = r.kind + ':' + sym;
    const label = r.name && r.name !== sym ? r.name + ' (' + sym + ')' : sym;
    if (state.list.some(a => a.id === id)) { msg.textContent = label + ' is already on your list.'; return; }
    const asset = { id, kind: r.kind, sym, name: r.name || sym };
    const cut = () => !state.lastOk && anySaved();
    const cutMsg = () => 'This page cannot reach the price sources, and it has no saved prices for ' + label + '. Saved here: ' + savedNames() + '.' +
      (r.kind === 'stock' && sym !== 'AAPL' && !(bfList && bfList[sym]) && tdKey() === 'demo' ? ' Binance has no stock contract for it, so with live prices it also needs your own free Twelve Data key.' : '');
    adding = true;
    let h = null;
    try {
      if (cut()) { const snap = await loadSnapshot(); if (!(snap && snap.assets && snap.assets[id])) { msg.textContent = cutMsg(); return; } }
      msg.textContent = 'Checking ' + label + '…';
      h = await loadHistory(asset, true);
    } catch (e) { h = null; } finally { adding = false; }
    if (!h) { msg.textContent = cut() ? cutMsg() : (state.histErr[id] || 'That symbol could not be loaded.'); return; }
    if (state.list.some(a => a.id === id)) return;
    state.list.push(asset); store.set('pm.list', state.list);
    msg.textContent = label + (h.saved ? ' added with saved prices, not live.' : ' added.');
    $('#addSym').value = '';
    renderSuggestions();
    pollFast();
    select(id);
  }
  // Suggestions while typing: Binance crypto (spot USDT markets) and Binance stock contracts.
  async function suggestLists() {
    const [c, st] = await Promise.all([cryptoList().catch(() => Object.keys(NAMES)), bfRefresh()]);
    return { crypto: c, stock: Object.keys(st || {}) };
  }
  function suggest(q, lists) {
    const Q = String(q || '').trim().toUpperCase().replace(/[^A-Z0-9 .\-]/g, '');
    if (!Q) return [];
    const out = [], seen = {};
    const add = (kind, sym, name, score) => { const id = kind + ':' + sym; if (seen[id] == null || seen[id].score > score) seen[id] = { id, kind, sym, name, score }; };
    const consider = (kind, sym, name) => {
      const N = String(name || '').toUpperCase();
      if (sym === Q) add(kind, sym, name, 0);
      else if (sym.startsWith(Q)) add(kind, sym, name, 1 + sym.length / 100);
      else if (Q.length >= 2 && N.startsWith(Q)) add(kind, sym, name, 2);
      else if (Q.length >= 3 && N.includes(Q)) add(kind, sym, name, 3);
    };
    if ('GOLD'.startsWith(Q) || Q === 'XAU') add('gold', 'XAU', 'Gold', Q === 'XAU' || Q === 'GOLD' ? 0 : 2);
    lists.crypto.forEach(b => consider('crypto', b, NAMES[b] || ''));
    lists.stock.forEach(b => consider('stock', b, STOCK_NAMES[b] || ''));
    Object.keys(CRYPTO_ALIAS).forEach(k => { if (Q.length >= 2 && k.startsWith(Q) && lists.crypto.includes(CRYPTO_ALIAS[k])) add('crypto', CRYPTO_ALIAS[k], NAMES[CRYPTO_ALIAS[k]], 2); });
    Object.keys(STOCK_ALIAS).forEach(k => { if (Q.length >= 2 && k.startsWith(Q) && lists.stock.includes(STOCK_ALIAS[k])) add('stock', STOCK_ALIAS[k], STOCK_NAMES[STOCK_ALIAS[k]], 2); });
    Object.keys(seen).forEach(k => out.push(seen[k]));
    return out.sort((a, b) => a.score - b.score || a.sym.localeCompare(b.sym)).slice(0, 8);
  }
  let sugLists = null, sugSeq = 0;
  async function renderSuggestions() {
    const el = $('#addSug'), q = $('#addSym').value, seq = ++sugSeq;
    if (!q.trim()) { el.innerHTML = ''; el.hidden = true; return; }
    if (!sugLists) sugLists = await suggestLists();
    if (seq !== sugSeq) return;
    const list = suggest(q, sugLists);
    el.hidden = false;
    el.innerHTML = list.length ? list.map(x => {
      const on = state.list.some(a => a.id === x.id);
      const what = x.kind === 'stock' ? 'stock, Binance token' : x.kind === 'gold' ? 'gold' : 'crypto';
      return '<li><button type="button" class="sug" data-kind="' + esc(x.kind) + '" data-sym="' + esc(x.sym) + '"' + (on ? ' disabled' : '') + '>' +
        '<b>' + esc(x.sym) + '</b> <span>' + esc(x.name && x.name !== x.sym ? x.name : '') + '</span><i>' + (on ? 'on your list' : what) + '</i></button></li>';
    }).join('') : '<li class="small muted">No Binance market matches ' + esc(q.trim()) + '.' + (tdKey() !== 'demo' ? ' Press Add to try it as a US stock on Twelve Data.' : '') + '</li>';
  }
  function submitAdd() {
    const q = $('#addSym').value;
    const top = sugLists ? suggest(q, sugLists) : [];
    const Q = q.trim().toUpperCase();
    const pick = top.find(x => x.sym === Q) || (top.length === 1 ? top[0] : null) || (top[0] && top[0].score <= 2 ? top[0] : null);
    if (pick) addAsset(pick.kind, pick.sym); else addAsset('crypto', q);
  }
  function removeSel() {
    const a = selAsset();
    if (!a) return;
    state.list = state.list.filter(x => x.id !== a.id);
    store.set('pm.list', state.list); store.del('pm.hist.' + a.id);
    select(state.list[0] ? state.list[0].id : null);
  }

  function bind() {
    $('#strip').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'openAdd') { const d = $('#settings'); d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); $('#addSym').focus(); return; }
      select(b.dataset.id);
    });
    $('#head').addEventListener('click', e => {
      if (e.target.id !== 'removeSel') return;
      if (state.removeArm && Date.now() - state.removeArm < 4000) { state.removeArm = 0; removeSel(); }
      else { state.removeArm = Date.now(); e.target.textContent = 'Tap again to remove'; }
    });
    $('#tfSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.tf = TF[b.dataset.tf] ? b.dataset.tf : 'daily'; view.zoom = {}; segSync(); drawChart(); }); // choosing a view opens it at its own width
    $('#hzSeg').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      state.horizon = b.dataset.hz; state.tf = state.horizon === 'short' || state.horizon === 'weeks' ? 'daily' : state.tf === 'monthly' ? 'monthly' : 'weekly';
      view.zoom = {}; segSync(); renderPlan(); renderIndicators(); drawChart();
    });
    $('#addForm').addEventListener('submit', e => { e.preventDefault(); submitAdd(); });
    $('#addSym').addEventListener('input', () => { renderSuggestions().catch(() => {}); });
    $('#addSym').addEventListener('focus', () => { if (!sugLists) suggestLists().then(l => { sugLists = l; renderSuggestions(); }).catch(() => {}); });
    $('#addSug').addEventListener('click', e => { const b = e.target.closest('button.sug'); if (b && !b.disabled) addAsset(b.dataset.kind, b.dataset.sym); });
    $('#keyForm').addEventListener('submit', e => {
      e.preventDefault();
      const v = $('#tdKey').value.trim();
      if (!v) { if (store.get('pm.tdkey', '')) keyUI(); return; } // Replace with nothing typed keeps the saved key
      setKey(v, 'Key saved on this phone only.');
    });
    $('#keyReplace').addEventListener('click', () => { $('#keySaved').hidden = true; $('#keyForm').hidden = false; $('#keyCancel').hidden = false; $('#tdKey').focus(); });
    $('#keyCancel').addEventListener('click', keyUI);
    $('#keyRemove').addEventListener('click', () => setKey('', 'Key removed.'));
    keyUI();
    bindChart();
    window.addEventListener('resize', drawChart);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pollFast(); });
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', drawChart); else if (mq.addListener) mq.addListener(drawChart);
    new MutationObserver(drawChart).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    setInterval(() => { if (!document.hidden) tickStatus(); }, 1000);
    // refresh levels when a new bar should have closed
    setInterval(() => { const a = selAsset(); if (a && !document.hidden && (state.lastOk || !anySaved())) loadHistory(a).then(() => { if (selAsset() === a) renderDetail(); }).catch(() => {}); }, 10 * 60e3);
  }
  // The saved key is never shown again: only its last 4 characters, with Replace and Remove.
  function keyUI() {
    const k = store.get('pm.tdkey', '');
    $('#tdKey').value = '';
    $('#keySaved').hidden = !k; $('#keyForm').hidden = !!k; $('#keyCancel').hidden = true;
    $('#keyMask').textContent = k ? 'Saved key ending in ' + String(k).slice(-4) : '';
  }
  function setKey(v, note) {
    if (v) store.set('pm.tdkey', v); else store.del('pm.tdkey');
    keyUI();
    $('#keyMsg').textContent = note;
    stockAt = {};
    state.tdNote = null;
    state.list.filter(a => a.kind === 'stock' && !bfPair(a)).forEach(a => { delete state.hist[a.id]; delete state.an[a.id]; delete state.live[a.id]; state.histErr[a.id] = null; });
    pollFast(); const a = selAsset(); if (a && a.kind === 'stock') select(a.id);
  }
  function segSync() {
    document.querySelectorAll('#tfSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tf === state.tf)));
    document.querySelectorAll('#hzSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.hz === state.horizon)));
  }

  function init() {
    bind(); segSync(); renderStrip(); renderDetail();
    startPolling();
    if (state.sel) select(state.sel);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawChart);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
