const percent = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const $ = (id) => document.getElementById(id);
const CONFIG = { feeBps: 10, slippageBps: 5, referenceSpreadBps: 8, minProfitPct: 0 };
const currencyNames = new Map();

function edge(edges, from, to, rate, source, market) {
  if (Number.isFinite(rate) && rate > 0) edges.push({ from, to, rate, source, market });
}

function addBinancePair(edges, symbol, bid, ask) {
  edge(edges, symbol.baseAsset, symbol.quoteAsset, bid, `Binance ${symbol.symbol} Bid`, 'binance-spot');
  edge(edges, symbol.quoteAsset, symbol.baseAsset, 1 / ask, `Binance ${symbol.symbol} Ask`, 'binance-spot');
}

function findTopTen(edges) {
  const nodes = [...new Set(edges.flatMap((item) => [item.from, item.to]))];
  const byFrom = new Map();
  for (const item of edges) { if (!byFrom.has(item.from)) byFrom.set(item.from, []); byFrom.get(item.from).push(item); }
  const results = [];
  for (const start of nodes) for (const first of byFrom.get(start) || []) for (const second of byFrom.get(first.to) || []) for (const third of byFrom.get(second.to) || []) {
    if (first.to === start || second.to === start || second.to === first.from || third.to !== start) continue;
    if (![first, second, third].every((item) => item.market === first.market)) continue;
    const gross = first.rate * second.rate * third.rate;
    const net = gross * Math.pow(1 - CONFIG.feeBps / 10000, 3) * (1 - CONFIG.slippageBps / 10000);
    const profitPct = (net - 1) * 100;
    if (profitPct <= CONFIG.minProfitPct) continue;
    const assets = [start, first.to, second.to, start];
    const key = `${first.market}:${assets.slice(0, 3).join('-')}`;
    if (results.some((item) => item.key === key)) continue;
    results.push({ key, assets, countries: assets.slice(0, 3).map((asset) => currencyNames.get(asset) || '加密資產'), profitPct, costPct: (1 - net / gross) * 100 });
  }
  return results.sort((a, b) => b.profitPct - a.profitPct).slice(0, 10);
}

async function json(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json();
}

async function loadMarket() {
  const [exchangeInfo, bookTickers, currencies, rates] = await Promise.all([
    json('https://api.binance.com/api/v3/exchangeInfo'),
    json('https://api.binance.com/api/v3/ticker/bookTicker'),
    json('https://api.frankfurter.dev/v2/currencies'),
    json('https://api.frankfurter.dev/v2/rates?base=USD')
  ]);
  const tickers = new Map(bookTickers.map((item) => [item.symbol, item]));
  const edges = [];
  for (const symbol of exchangeInfo.symbols) {
    if (symbol.status !== 'TRADING' || symbol.isSpotTradingAllowed === false) continue;
    const ticker = tickers.get(symbol.symbol);
    if (ticker) addBinancePair(edges, symbol, Number(ticker.bidPrice), Number(ticker.askPrice));
  }
  const fiatCodes = new Set(currencies.filter((item) => item.type === 'currency').map((item) => item.iso_code));
  fiatCodes.add('USD');
  for (const item of currencies) if (fiatCodes.has(item.iso_code)) currencyNames.set(item.iso_code, item.name);
  const usdRates = { USD: 1 };
  for (const item of rates) if (fiatCodes.has(item.quote)) usdRates[item.quote] = Number(item.rate);
  const codes = Object.keys(usdRates);
  const spread = 1 + CONFIG.referenceSpreadBps / 10000;
  for (const from of codes) for (const to of codes) if (from !== to) edge(edges, from, to, usdRates[to] / usdRates[from] / spread, `Frankfurter reference ${from}/${to}`, 'fiat-reference');
  // All fiat cross-rates come from one USD reference table, so fiat-only loops cancel before costs.
  // Keep the full currency coverage but scan executable-looking Binance edges in the browser.
  return { updatedAt: new Date().toISOString(), opportunities: findTopTen(edges.filter((item) => item.market !== 'fiat-reference')), errors: [], warnings: [`已納入 ${codes.length} 種法定貨幣參考匯率；法幣結果為理論套利。`] };
}

function render(data) {
  const rows = $('rows');
  $('resultCount').textContent = `${data.opportunities.length} 組`;
  $('updatedAt').textContent = data.updatedAt ? new Date(data.updatedAt).toLocaleTimeString('zh-TW') : '尚無資料';
  $('statusText').textContent = data.errors.length ? '資料更新失敗' : (data.opportunities.length ? `${data.opportunities.length} 組可賺錢` : '目前沒有可賺取的三角套利');
  $('statusDot').style.background = data.errors.length ? '#ef7182' : '#57d6b2';
  $('error').textContent = data.errors.join('；');
  $('error').classList.toggle('hidden', !data.errors.length);
  if (!data.opportunities.length) { rows.innerHTML = '<div class="empty empty-state"><span class="empty-mark">∅</span><strong>目前沒有可賺取的三角套利組合</strong><small>已完成即時掃描，找到正回報後會顯示在這裡。</small></div>'; return; }
  rows.innerHTML = data.opportunities.map((item, index) => `<article class="opportunity-card"><div class="card-top"><span class="rank">${String(index + 1).padStart(2, '0')}</span><span class="live-chip">LIVE</span></div><div class="route">${item.assets.join(' <span>→</span> ')}</div><div class="countries">${item.countries.join(' · ')}</div><div class="card-bottom"><div><small>預估可賺</small><strong class="profit">+${percent.format(item.profitPct)}%</strong></div><div class="cost-block"><small>估算成本</small><b>${percent.format(item.costPct)}%</b></div></div></article>`).join('');
}

async function refresh() {
  $('statusText').textContent = '更新中…';
  try { render(await loadMarket()); }
  catch (error) { $('statusText').textContent = '無法連線'; $('error').textContent = error.message; $('error').classList.remove('hidden'); }
}

$('refresh').addEventListener('click', refresh);
refresh();
setInterval(refresh, 5 * 60 * 1000);
