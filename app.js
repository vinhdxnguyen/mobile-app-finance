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
  async function bnKlines(pair, interval, limit) {
    const j = await getJSON(BN + '/klines?symbol=' + encodeURIComponent(pair) + '&interval=' + interval + '&limit=' + limit);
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
    if (tdKey() === 'demo' && sym !== 'AAPL') { const e = new Error('demo key'); e.status = 401; throw e; } // do not spend a request that cannot work
    await tdWait(1);
    const j = await getJSON(TD + '/time_series?symbol=' + encodeURIComponent(sym) + '&interval=1day&outputsize=2000&order=asc&apikey=' + encodeURIComponent(tdKey()), 20000);
    return (j.values || []).map(v => ({ t: Date.parse(v.datetime.slice(0, 10) + 'T00:00:00Z'), o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +v.volume || 0 }));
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
  const unpack = rows => rows.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }));

  // ---------- history + analysis ----------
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
    if (have && !force && histFresh(asset, have)) return have;
    let h = null;
    try {
      if (asset.kind === 'crypto') {
        const pair = asset.sym + 'USDT';
        const [d, w, m] = await Promise.all([bnKlines(pair, '1d', 1000), bnKlines(pair, '1w', 1000), bnKlines(pair, '1M', 1000).catch(() => null)]);
        h = { daily: d, weekly: w, monthly: m || monthsFromDaily(d), src: 'Binance ' + pair };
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
        const sc = b => ({ t: b.t, o: b.o * kk, h: b.h * kk, l: b.l * kk, c: b.c * kk, v: b.v });
        h = { daily: d.map(sc), weekly: w.map(sc), monthly: (m || monthsFromDaily(d)).map(sc), src: k ? 'PAXG gold token on Binance, shifted ' + ((k - 1) * 100).toFixed(2) + '% to match spot gold' : 'PAXG gold token on Binance (not shifted to spot)' };
      } else if ((await bfRefresh(), bfPair(asset))) {
        const pair = bfPair(asset);
        const [d, w, m] = await Promise.all([bfKlines(pair, '1d', 1500), bfKlines(pair, '1w', 1000), bfKlines(pair, '1M', 1000).catch(() => null)]);
        h = { daily: d, weekly: w, monthly: m || monthsFromDaily(d), src: 'Binance ' + pair + ' contract, the ' + asset.sym + ' token price', bf: true };
      } else {
        const ck = 'pm.hist.' + id, key = tdKey() === 'demo' ? 'demo' : 'own';
        const cached = store.get(ck, null);
        let d = null;
        if (cached && !force && cached.key === key && Array.isArray(cached.bars) && cached.bars.length) {
          const c = { daily: unpack(cached.bars), at: cached.at };
          if (histFresh(asset, c)) d = c.daily;
        }
        let at = Date.now();
        if (d) at = cached.at;
        else {
          d = completedStockDaily(await tdHistory(asset.sym));
          store.set(ck, { at, key, bars: d.map(b => [b.t, b.o, b.h, b.l, b.c]) }); // finished bars only
        }
        h = { daily: d, weekly: completedWeekly(Core.weeklyFromDaily(d)), monthly: completedMonthly(Core.monthlyFromDaily(d)), src: 'Twelve Data ' + asset.sym, at };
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
    try { an = h.daily.length >= 30 ? Core.analyze(h.daily, h.weekly, asset.kind, h.monthly || []) : null; } catch (e) { an = null; }
    if (!an) {
      state.histErr[id] = h.daily.length < 30 ? 'Not enough price history for ' + asset.sym + ' yet: ' + h.daily.length + ' finished daily bars.' : 'The price history for ' + asset.sym + ' could not be analysed.';
      return null;
    }
    try { an.weeks = Forecast.outlook(h.weekly, h.daily); } catch (e) { an.weeks = { ok: false, have: h.weekly.length, need: 156, tf: 'weekly' }; }
    state.hist[id] = h; state.an[id] = an;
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
  const HNAME = { weeks: 'Next 4 weeks', short: 'Short term, 1 to 3 months', medium: 'Medium term, 3 to 12 months', long: 'Long term, 12 months or more' };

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
    if (state.horizon === 'weeks') { el.innerHTML = h + weeksHTML(a, p, hist); renderLiveNote(); return; }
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
    h += '<p class="note" id="liveNote"></p>';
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
  const SHAPES = ['Rise, then rise', 'Rise, then fall', 'Fall, then rise', 'Fall, then fall'];
  function weeksHTML(a, p, hist) {
    const saved = hist.saved ? '<div class="tags"><span class="tag mid">Saved copy, not live</span></div>' : '';
    const range = w => px4(w.lo) + ' to ' + px4(w.hi);
    if (!p.ok) {
      let h = saved + '<p class="note">' + (p.flat ? 'The price has not moved in this history, so nothing can be predicted.' : 'No prediction for ' + esc(a.sym) + ' yet: it has ' + p.have + ' finished weekly bars and the method needs ' + p.need + ' (about 3 years), two years to learn from and one to be tested on.') + '</p>';
      if (p.range) {
        h += '<p class="caveat">Research only, not financial advice. This is only the usual size of its moves, with no direction. It is not certain.</p>';
        h += '<p class="small muted">From the close of ' + esc(dateStr(p.range.asOf)) + ', ' + fmt(p.range.close) + ', and ' + p.range.bars + ' daily bars.</p>';
        h += '<dl class="rows">' + p.range.weeks.map((w, k) => row('Week ' + (k + 1) + '<br>' + esc(day(w.end)), '<b class="num">' + range(w) + '</b><small>about 8 times in 10, if moves stay their usual size</small>')).join('') + '</dl>';
      }
      return h;
    }
    const T = p.test, wk = f => [0, 1, 2, 3].map(f), four = v => '<b class="num">' + v.map(whole).join(' / ') + '</b>';
    let h = saved;
    h += '<p class="verdict">' + (T.beats ? 'In ' + T.n + ' past weeks this prediction did better than simple guesses. That can still be luck.'
      : 'In ' + T.n + ' past weeks this prediction was no better than simple guesses. Read the range, not the path or the chances.') + '</p>';
    h += '<p class="caveat">Research only, not financial advice. This prediction is calculated from past prices and it is not certain. Prices can leave the range.</p>';
    h += weeksChart(p, hist);
    h += '<p class="small muted">From the weekly close of ' + esc(dateStr(p.asOf)) + ', ' + fmt(p.close) + '. It changes once a week, when the next weekly bar closes.</p>';
    h += '<dl class="rows">' + p.weeks.map((w, k) => row('Week ' + (k + 1) + '<br>' + esc(day(w.end)),
      '<b class="num">' + px4(w.mid) + '</b> <span class="num small muted">' + pct(w.mid / p.close - 1) + '</span><small>80% range ' + range(w) + '<br>Chance of a rise ' + whole(w.up) + '</small>')).join('') + '</dl>';
    h += '<h3>Can it turn inside 4 weeks?</h3><dl class="rows tight">' + SHAPES.map((s, k) => row(s, '<b class="num">' + whole(p.shape[k]) + '</b>')).join('') + '</dl>';
    h += '<p class="small muted">Weeks 1 and 2 together, then weeks 3 and 4. A blind guess gives each shape 25%. The shape this method pointed to came true in ' + whole(T.shapeHit) + ' of past weeks.</p>';
    h += '<h3>Past test, weeks 1 / 2 / 3 / 4</h3><dl class="rows tight">' +
      row('Direction right', four(T.hit) + '<small>a coin flip gets 50%</small>') +
      row('Always "up"', four(T.rise) + '<small>how often saying "up" every time was right</small>') +
      row('Range held', four(T.inside) + '<small>the aim is 80%</small>') +
      row('Error', '<b class="num">' + (Math.abs(T.skill) < 0.0005 ? 'the same' : pct(Math.abs(T.skill)).replace('+', '') + (T.skill > 0 ? ' smaller' : ' larger')) + '</b><small>squared error against guessing "no change"</small>') + '</dl>';
    h += '<p class="small muted">' + T.n + ' past weeks from ' + esc(dateStr(T.from)) + ', each predicted with only the prices known then. Four-week windows overlap, so this is worth about ' + T.windows + ' separate tests. That is enough to notice a strong pattern, not a small one.</p>';
    const two = f => pct(f(0) + f(1)) + ' / ' + pct(f(2) + f(3));
    h += '<details><summary>What pushes the path</summary><p class="small muted">Share of each indicator in weeks 1 and 2 / weeks 3 and 4.</p><dl class="rows tight">' +
      Forecast.INDICATORS.map((n, j) => row(n, '<b class="num">' + two(k => p.push[k][j]) + '</b>')).join('') +
      row('Average drift', '<b class="num">' + two(() => p.drift) + '</b>') + '</dl></details>';
    return h + '<p class="note" id="liveNote"></p>';
  }
  // The last 12 weekly closes, the predicted path and its 80% range.
  function weeksChart(p, hist) {
    const past = hist.weekly.slice(-12).map(b => b.c), W = 336, H = 178, L = 4, R = 58, top = 12, bot = 26, n = past.length + 4;
    const all = past.concat(p.weeks.map(w => w.lo), p.weeks.map(w => w.hi)), min = Math.min.apply(null, all), max = Math.max.apply(null, all);
    const X = i => +(L + i * (W - L - R) / (n - 1)).toFixed(1), Y = v => +(top + (max - v) / (max - min || 1) * (H - top - bot)).toFixed(1);
    const i0 = past.length - 1, line = q => q.map((d, i) => (i ? 'L' : 'M') + d[0] + ' ' + d[1]).join(''), end = p.weeks[3];
    const from = [X(i0), Y(p.close)], pts = f => p.weeks.map((w, k) => [X(i0 + k + 1), Y(f(w))]);
    const band = line([from].concat(pts(w => w.hi), pts(w => w.lo).reverse())) + 'Z';
    const label = (v, cls, y) => '<text class="' + cls + '" x="' + (W - R + 6) + '" y="' + (y + 4) + '">' + px4(v) + '</text>';
    const midY = Math.min(Math.max(Y(end.mid), Y(end.hi) + 14), Y(end.lo) - 14);
    return '<svg class="fan" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Last 12 weekly closes, then the predicted path to ' + px4(end.mid) + ' by ' + esc(day(end.end)) + ' with an 80% range of ' + px4(end.lo) + ' to ' + px4(end.hi) + '">' +
      '<line class="now" x1="' + X(i0) + '" x2="' + X(i0) + '" y1="' + top + '" y2="' + (H - bot) + '"/><path class="band" d="' + band + '"/>' +
      '<path class="past" d="' + line(past.map((v, i) => [X(i), Y(v)])) + '"/><path class="path" d="' + line([from].concat(pts(w => w.mid))) + '"/>' +
      pts(w => w.mid).map(q => '<circle class="dotp" cx="' + q[0] + '" cy="' + q[1] + '" r="4"/>').join('') +
      label(end.hi, 'soft', Y(end.hi)) + label(end.mid, 'main', midY) + label(end.lo, 'soft', Y(end.lo)) +
      '<text class="soft" x="' + L + '" y="' + (H - 8) + '">' + esc(day(p.asOf - 77 * DAY)) + '</text><text class="soft" text-anchor="middle" x="' + X(i0) + '" y="' + (H - 8) + '">' + esc(day(p.asOf)) + '</text>' +
      '<text class="soft" text-anchor="end" x="' + (W - R + 6) + '" y="' + (H - 8) + '">' + esc(day(end.end)) + '</text></svg>';
  }

  function renderLiveNote() {
    const el = $('#liveNote'), a = selAsset();
    if (!el || !a) return;
    const an = state.an[a.id], lv = state.live[a.id];
    const p = an && an[state.horizon];
    if (p && p.ok && lv && state.horizon === 'weeks') {
      const w = (!lv.saved && p.weeks.find(q => q.end + DAY > Date.now())) || p.weeks[lv.saved ? 0 : 3], k = p.weeks.indexOf(w) + 1;
      el.hidden = false;
      el.textContent = (lv.saved ? 'The saved price ' : 'The live price ') + fmt(lv.price) + ' is ' + (lv.price > w.hi ? 'above' : lv.price < w.lo ? 'below' : 'inside') + ' the week ' + k + ' range.';
      return;
    }
    if (!p || !p.ok || !lv || state.horizon === 'long' || !p.zone) { el.hidden = true; return; }
    const x = lv.price;
    let t;
    if (x < p.stop.p) t = 'is below the invalidation level';
    else if (x < p.zone.lo) t = 'is below the zone, ' + pct(x / p.zone.lo - 1) + ' from its lower edge';
    else if (x <= p.zone.hi) t = 'is inside the zone';
    else t = 'is ' + pct(x / p.zone.hi - 1).replace('+', '') + ' above the zone';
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
  const TF = { daily: { max: 120 }, weekly: { max: 261 }, monthly: { max: 60 } }; // bars shown: about 6 months, 5 years, 5 years
  function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function drawChart() {
    const cv = $('#chart'), a = selAsset();
    const wrap = cv.parentElement;
    const W = wrap.clientWidth, H = 300, dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + 'px';
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const hist = a && state.hist[a.id], an = a && state.an[a.id];
    const cardBg = cssVar('--card'), ink = cssVar('--ink'), muted = cssVar('--muted'), line = cssVar('--line'), up = cssVar('--up'), dn = cssVar('--down'), accent = cssVar('--accent'), warn = cssVar('--warn');
    g.font = '11px "IBM Plex Mono", ui-monospace, monospace';
    const note = $('#chartNote');
    if (note) note.textContent = '';
    if (!hist || !an) { g.fillStyle = muted; g.fillText(a && state.histErr[a.id] ? 'No chart: price history is unavailable.' : 'Loading chart…', 12, 24); return; }
    const tf = TF[state.tf] ? state.tf : 'daily', daily = tf === 'daily';
    const all = hist[tf] || [];
    const N = Math.min(all.length, TF[tf].max), off = all.length - N;
    if (N < 2) { g.fillStyle = muted; g.fillText('No ' + tf + ' bars for this one yet.', 12, 24); cv.setAttribute('aria-label', 'No ' + tf + ' chart yet.'); return; }
    const bars = all.slice(off);
    const S = an.series[tf];
    if (!S) { g.fillStyle = muted; g.fillText('Reload the page to see the ' + tf + ' chart.', 12, 24); return; }
    let overlays = daily ? [['ema20', accent, 'EMA 20'], ['ema50', warn, 'EMA 50'], ['sma200', muted, 'SMA 200']]
      : tf === 'weekly' ? [['ema10', accent, 'EMA 10'], ['sma40', warn, 'SMA 40'], ['sma200', muted, 'SMA 200']]
      : [['sma10', accent, 'SMA 10'], ['sma20', warn, 'SMA 20']];
    overlays = overlays.filter(o => S[o[0]] && S[o[0]].slice(off).some(v => v != null));
    const padR = 54, padL = 6, top = 20, priceH = 190, rsiTop = 232, rsiH = 46;
    const plan = an[state.horizon];
    const planOnTf = plan && plan.ok && ((plan.tf === 'daily') === daily); // weekly levels also show on the monthly chart
    let lo = Infinity, hi = -Infinity;
    bars.forEach(b => { if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h; });
    const barLo = lo, barHi = hi;
    for (let i = 0; i < N; i++) { const u = S.bb.up[off + i], l = S.bb.lo[off + i]; if (u != null) { if (u > hi) hi = u; if (l < lo) lo = l; } }
    // a wide band must not squash the bars or push the scale under zero
    lo = Math.max(lo, barLo - (barHi - barLo) * 0.2, barLo * 0.7); hi = Math.min(hi, barHi + (barHi - barLo) * 0.2);
    const marks = [];
    if (planOnTf && plan.zone) {
      marks.push(plan.zone.lo, plan.stop.p);
      plan.targets.forEach(t => marks.push(t.p));
    } else if (planOnTf && plan.dca) { plan.dca.slice(0, 2).forEach(d => marks.push(d.p)); plan.targets.slice(0, 1).forEach(t => marks.push(t.p)); }
    marks.forEach(m => { if (m > hi && m < hi * 1.35) hi = m; if (m < lo && m > lo * 0.65) lo = m; });
    const padY = (hi - lo) * 0.05 || 1; lo -= padY; hi += padY;
    if (lo <= 0) lo = barLo * 0.6;
    const X = i => padL + (i + 0.5) * (W - padL - padR) / N;
    const Y = v => top + (hi - v) / (hi - lo) * priceH;
    // grid + axis
    g.strokeStyle = line; g.fillStyle = muted; g.lineWidth = 1; g.textAlign = 'left'; g.textBaseline = 'middle';
    for (let k = 0; k <= 4; k++) {
      const v = lo + (hi - lo) * k / 4, y = Math.round(Y(v)) + 0.5;
      g.beginPath(); g.moveTo(padL, y); g.lineTo(W - padR, y); g.stroke();
      g.fillText(lvl(v), W - padR + 5, y);
    }
    // bollinger band
    const clampY = v => Math.max(top, Math.min(top + priceH, Y(v)));
    g.beginPath();
    let started = false;
    for (let i = 0; i < N; i++) { const u = S.bb.up[off + i]; if (u == null) continue; if (!started) { g.moveTo(X(i), clampY(u)); started = true; } else g.lineTo(X(i), clampY(u)); }
    for (let i = N - 1; i >= 0; i--) { const l = S.bb.lo[off + i]; if (l == null) continue; g.lineTo(X(i), clampY(l)); }
    if (started) { g.closePath(); g.globalAlpha = 0.10; g.fillStyle = accent; g.fill(); g.globalAlpha = 1; }
    // plan marks
    const usedY = [];
    const hl = (v, col, txt) => {
      if (v < lo || v > hi) return;
      const y = Math.round(Y(v)) + 0.5;
      g.setLineDash([5, 4]); g.strokeStyle = col; g.beginPath(); g.moveTo(padL, y); g.lineTo(W - padR, y); g.stroke(); g.setLineDash([]);
      if (usedY.some(u => Math.abs(u - y) < 13)) return; // keep labels from sitting on each other
      usedY.push(y);
      g.fillStyle = col; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText(txt, padL + 4, y - 2);
    };
    g.save(); g.beginPath(); g.rect(padL, top - 2, W - padL - padR, priceH + 4); g.clip();
    if (planOnTf && plan.zone) {
      g.globalAlpha = 0.22; g.fillStyle = plan.counter ? warn : up;
      g.fillRect(padL, clampY(plan.zone.hi), W - padL - padR, Math.max(2, clampY(plan.zone.lo) - clampY(plan.zone.hi)));
      g.globalAlpha = 1;
      hl(plan.stop.p, dn, 'Invalidation');
      plan.targets.forEach((t, k) => hl(t.p, accent, 'Exit ' + (k + 1)));
    } else if (planOnTf && plan.dca) {
      plan.dca.forEach((d, k) => hl(d.p, up, 'DCA ' + (k + 1)));
      plan.targets.forEach((t, k) => hl(t.p, accent, 'Level above ' + (k + 1)));
    }
    // candles, or a closing line over each bar's range when the bars are too many to tell apart
    const slot = (W - padL - padR) / N, dense = slot < 2.5;
    const bw = Math.max(1, Math.min(7, slot * 0.62));
    if (dense) {
      g.strokeStyle = muted; g.globalAlpha = 0.4; g.beginPath();
      bars.forEach((b, i) => { const x = Math.round(X(i)) + 0.5; g.moveTo(x, Y(b.h)); g.lineTo(x, Y(b.l)); });
      g.stroke(); g.globalAlpha = 1;
      g.strokeStyle = ink; g.lineWidth = 1.4; g.beginPath();
      bars.forEach((b, i) => { if (i) g.lineTo(X(i), Y(b.c)); else g.moveTo(X(i), Y(b.c)); });
      g.stroke(); g.lineWidth = 1;
    } else bars.forEach((b, i) => {
      const col = b.c >= b.o ? up : dn, x = X(i);
      g.strokeStyle = col; g.fillStyle = col;
      g.beginPath(); g.moveTo(Math.round(x) + 0.5, Y(b.h)); g.lineTo(Math.round(x) + 0.5, Y(b.l)); g.stroke();
      const y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c)), bh = Math.max(1, y2 - y1);
      if (b.c >= b.o && bw >= 3 && bh >= 3) { g.fillStyle = cardBg; g.fillRect(x - bw / 2, y1, bw, bh); g.strokeRect(Math.round(x - bw / 2) + 0.5, Math.round(y1) + 0.5, Math.round(bw) - 1, Math.round(bh) - 1); } // rising bars are hollow
      else g.fillRect(x - bw / 2, y1, bw, bh);
    });
    // overlays
    overlays.forEach(o => {
      const arr = S[o[0]]; g.strokeStyle = o[1]; g.lineWidth = 1.5; g.beginPath(); let st = false;
      for (let i = 0; i < N; i++) { const v = arr[off + i]; if (v == null) continue; const y = Y(v); if (!st) { g.moveTo(X(i), y); st = true; } else g.lineTo(X(i), y); }
      g.stroke(); g.lineWidth = 1;
    });
    g.restore();
    // legend
    let lx = padL + 2; g.textBaseline = 'middle'; g.textAlign = 'left';
    (dense ? [['close', ink, 'Close']] : []).concat(overlays, started ? [['bb', accent, 'Bands']] : []).forEach(o => { g.fillStyle = o[1]; g.globalAlpha = o[0] === 'bb' ? 0.35 : 1; g.fillRect(lx, 5, 10, 4); g.globalAlpha = 1; g.fillStyle = muted; g.fillText(o[2], lx + 14, 8); lx += 22 + g.measureText(o[2]).width; });
    // RSI panel
    g.strokeStyle = line; g.strokeRect(padL + 0.5, rsiTop + 0.5, W - padL - padR - 1, rsiH);
    const RY = v => rsiTop + (100 - v) / 100 * rsiH;
    [30, 70].forEach(v => { g.setLineDash([2, 3]); g.beginPath(); g.moveTo(padL, Math.round(RY(v)) + 0.5); g.lineTo(W - padR, Math.round(RY(v)) + 0.5); g.stroke(); g.setLineDash([]); g.fillStyle = muted; g.fillText(String(v), W - padR + 5, RY(v)); });
    g.strokeStyle = ink; g.lineWidth = 1.3; g.beginPath(); let st2 = false;
    for (let i = 0; i < N; i++) { const v = S.rsi[off + i]; if (v == null) continue; if (!st2) { g.moveTo(X(i), RY(v)); st2 = true; } else g.lineTo(X(i), RY(v)); }
    g.stroke(); g.lineWidth = 1;
    g.fillStyle = muted; g.textBaseline = 'bottom'; g.fillText(st2 ? 'RSI 14' : 'RSI 14 needs more bars', padL + 4, rsiTop - 2);
    // dates
    g.textBaseline = 'top'; g.fillStyle = muted;
    const d0 = new Date(bars[0].t), d1 = new Date(bars[N - 1].t);
    const f = d => d.toLocaleDateString('en-GB', tf === 'monthly' ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
    g.textAlign = 'left'; g.fillText(f(d0), padL, rsiTop + rsiH + 5);
    g.textAlign = 'right'; g.fillText(f(d1), W - padR, rsiTop + rsiH + 5);
    const yrs = (bars[N - 1].t - bars[0].t + (daily ? 1 : tf === 'weekly' ? 7 : 30.44) * DAY) / (365.25 * DAY);
    if (note) note.textContent = N + ' finished ' + tf + ' bars, about ' + (yrs >= 1 ? (Math.round(yrs * 10) / 10) + (Math.round(yrs * 10) === 10 ? ' year' : ' years') : Math.max(1, Math.round(yrs * 12)) + ' months') + '.' + (dense ? ' Too many for candles on this screen, so it shows the closing price as a line over each bar\'s range.' : '');
    const shown = [overlays.length ? 'moving averages' : '', started ? 'Bollinger Bands' : '', st2 ? 'RSI' : ''].filter(Boolean);
    cv.setAttribute('aria-label', (a.name || a.sym) + ' ' + tf + (dense ? ' closing prices from ' : ' candles from ') + f(d0) + ' to ' + f(d1) + (shown.length ? ' with ' + shown.join(', ') : '') + '.');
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
    $('#tfSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.tf = TF[b.dataset.tf] ? b.dataset.tf : 'daily'; segSync(); drawChart(); });
    $('#hzSeg').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      state.horizon = b.dataset.hz; state.tf = state.horizon === 'short' || state.horizon === 'weeks' ? 'daily' : state.tf === 'monthly' ? 'monthly' : 'weekly';
      segSync(); renderPlan(); renderIndicators(); drawChart();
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
