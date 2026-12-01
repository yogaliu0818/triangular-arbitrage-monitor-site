const money = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const $ = (id) => document.getElementById(id);

const ASSETS = ['TWD', 'USD', 'JPY', 'EUR', 'GBP', 'HKD', 'BTC', 'ETH', 'USDT', 'USDC'];
const COUNTRIES = { TWD: '台灣', USD: '美國', JPY: '日本', EUR: '歐洲', GBP: '英國', HKD: '香港' };
const CONFIG = { principal: 10000, feeBps: 10, slippageBps: 5, fxSpreadBps: 8, minProfitPct: 0 };

function edge(edges, from, to, rate, source, kind) {
  if (Number.isFinite(rate) && rate > 0) edges.push({ from, to, rate, source, kind });
}

function addPair(edges, symbol, bid, ask) {
  const match = /^(BTC|ETH|USDT|USDC)(USDT|USDC|USD)$/.exec(symbol);
  if (!match) return;
  const [, base, quote] = match;
  edge(edges, base, quote, bid, `Binance ${symbol}`, 'crypto');
  edge(edges, quote, base, 1 / ask, `Binance ${symbol}`, 'crypto');
}

function findTopTen(edges) {
  const byFrom = new Map();
  for (const item of edges) { if (!byFrom.has(item.from)) byFrom.set(item.from, []); byFrom.get(item.from).push(item); }
  const results = [];
  for (const start of ASSETS) for (const first of byFrom.get(start) || []) for (const second of byFrom.get(first.to) || []) for (const third of byFrom.get(second.to) || []) {
    if (first.to === start || second.to === start || second.to === first.from || third.to !== start) continue;
    const gross = first.rate * second.rate * third.rate;
    const net = gross * Math.pow(1 - CONFIG.feeBps / 10000, 3) * (1 - CONFIG.slippageBps / 10000);
    const profitPct = (net - 1) * 100;
    const assets = [start, first.to, second.to, start];
    const key = assets.slice(0, 3).sort().join('-');
    if (!results.some((item) => item.key === key)) results.push({ key, assets, countries: assets.slice(0, 3).map((asset) => COUNTRIES[asset] || '加密資產'), profitPct, finalAmount: CONFIG.principal * net, costPct: (1 - net / gross) * 100 });
  }
  return results.sort((a, b) => b.profitPct - a.profitPct).slice(0, 10);
}

async function loadMarket() {
  const [bookTickers, fxResponse] = await Promise.all([
    fetch('https://api.binance.com/api/v3/ticker/bookTicker').then((r) => { if (!r.ok) throw new Error(`Binance ${r.status}`); return r.json(); }),
    fetch('https://api.frankfurter.dev/v2/rates?base=USD&quotes=EUR,GBP,JPY,HKD,TWD').then((r) => { if (!r.ok) throw new Error(`Frankfurter ${r.status}`); return r.json(); })
  ]);
  const edges = [];
  for (const ticker of bookTickers) addPair(edges, ticker.symbol, Number(ticker.bidPrice), Number(ticker.askPrice));
  const fxRates = { USD: 1 };
  for (const item of fxResponse) fxRates[item.quote] = Number(item.rate);
  for (const [quote, rate] of Object.entries(fxRates)) if (quote !== 'USD') {
    const spread = 1 + CONFIG.fxSpreadBps / 10000;
    edge(edges, 'USD', quote, rate / spread, `FX reference USD/${quote}`, 'fiat');
    edge(edges, quote, 'USD', 1 / (rate * spread), `FX reference USD/${quote}`, 'fiat');
  }
  for (const stable of ['USDT', 'USDC']) { const rate = 1 - CONFIG.fxSpreadBps / 10000; edge(edges, 'USD', stable, rate, 'USD stablecoin estimate', 'stablecoin'); edge(edges, stable, 'USD', rate, 'USD stablecoin estimate', 'stablecoin'); }
  return { updatedAt: new Date().toISOString(), opportunities: findTopTen(edges), errors: [] };
}

function render(data) {
  const rows = $('rows');
  $('resultCount').textContent = `${data.opportunities.length} 組`;
  $('principal').textContent = `${money.format(data.config.principal)} TWD`;
  $('updatedAt').textContent = data.updatedAt ? new Date(data.updatedAt).toLocaleTimeString('zh-TW') : '尚無資料';
  const profitable = data.opportunities.filter((item) => item.profitPct > 0).length;
  $('statusText').textContent = data.errors.length ? '資料更新失敗' : (profitable ? `${profitable} 組具理論正收益` : '目前無淨收益');
  $('statusDot').style.background = data.errors.length ? '#ef7182' : '#57d6b2';
  $('error').textContent = data.errors.join('；');
  $('error').classList.toggle('hidden', !data.errors.length);
  if (!data.opportunities.length) { rows.innerHTML = '<tr><td colspan="6" class="empty">目前沒有可形成三段閉環的資料。</td></tr>'; return; }
  rows.innerHTML = data.opportunities.map((item, index) => `<tr>
    <td>${String(index + 1).padStart(2, '0')}</td>
    <td class="route">${item.assets.join(' → ')}</td>
    <td class="countries">${item.countries.join(' · ')}</td>
    <td class="${item.profitPct > 0 ? 'profit' : 'loss'}">${item.profitPct > 0 ? '+' : ''}${percent.format(item.profitPct)}%</td>
    <td class="cost">${percent.format(item.costPct)}%</td>
    <td>${money.format(item.finalAmount)} TWD</td>
  </tr>`).join('');
  if (!data.opportunities.some((item) => item.profitPct > 0)) $('error').textContent = '目前前十大候選組合扣除成本後都不是正收益，以下仍列出計算結果供比較。';
  $('error').classList.toggle('hidden', data.opportunities.some((item) => item.profitPct > 0));
}

async function refresh() {
  $('statusText').textContent = '更新中…';
  try { render({ ...(await loadMarket()), config: CONFIG }); }
  catch (error) { $('statusText').textContent = '無法連線'; $('error').textContent = error.message; $('error').classList.remove('hidden'); }
}

$('refresh').addEventListener('click', refresh);
refresh();
setInterval(refresh, 5 * 60 * 1000);
