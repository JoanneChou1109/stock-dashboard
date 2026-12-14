// 台股分頁：右邊觀察清單（可新增、刪除代號），點代號看那檔的日線／週線
// 價格來自 FinMind 免費 API（TaiwanStockPrice），直接從瀏覽器抓，存在這台裝置的瀏覽器暫存；
// 分割（例如 0050 在 2025-06-18 一拆四）用 TaiwanStockSplitPrice 把分割前的價格還原，K 線才不會斷層
(() => {
const $ = id => document.getElementById(id);
const API = 'https://api.finmindtrade.com/api/v4/data';
const SHOW = 252, MIN = 63, WMIN = 26;        // 日線顯示最近一年，最小縮到 3 個月；週線最小半年
const FRESH = 30 * 60 * 1000;                  // 價格暫存 30 分鐘內不重抓
const YEARS = 3;                               // 抓 3 年，前面當均線暖機
const f2 = v => v == null ? '—' : (Math.abs(v) >= 1000 ? v.toFixed(0) : v.toFixed(2));
const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const dark = h => '#' + [1, 3, 5].map(i => Math.round(parseInt(h.slice(i, i + 2), 16) * .9).toString(16).padStart(2, '0')).join('');
const wkOf = d => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7); return t.toISOString().slice(0, 10); };
const today = () => new Date().toISOString().slice(0, 10);
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

async function api(dataset, params = {}) {
  const q = new URLSearchParams({ dataset, ...params });
  const j = await fetch(API + '?' + q).then(r => r.json());
  if (j.status === 402) throw new Error('FinMind 這個小時的免費額度用完了，稍後再試');
  if (j.status !== 200) throw new Error(j.msg || 'FinMind 讀取失敗');
  return j.data || [];
}

// ---------- 股票名稱（TaiwanStockInfo，一天抓一次） ----------
let NAMES = {};
async function loadNames() {
  const c = load('tw:names', null);
  if (c && c.day === today() && c.map) { NAMES = c.map; return; }
  const rows = await api('TaiwanStockInfo');
  const map = {};
  rows.forEach(r => { if (!map[r.stock_id] || r.date > map[r.stock_id].d) map[r.stock_id] = { n: r.stock_name, d: r.date }; });
  NAMES = Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v.n]));
  store('tw:names', { day: today(), map: NAMES });
}
function fillDatalist() {
  $('twNames').innerHTML = Object.entries(NAMES).map(([k, n]) => `<option value="${k} ${n}">`).join('');
}

// ---------- 價格（TaiwanStockPrice + 分割還原），每檔暫存在瀏覽器 ----------
const MEM = {};
async function getBars(id, force) {
  if (!force && MEM[id] && Date.now() - MEM[id].at < FRESH) return MEM[id].bars;
  const c = load('tw:px:' + id, null);
  if (!force && c && Date.now() - c.at < FRESH) { MEM[id] = c; return c.bars; }
  const start = new Date(); start.setFullYear(start.getFullYear() - YEARS);
  const sd = start.toISOString().slice(0, 10);
  const [px, sp] = await Promise.all([
    api('TaiwanStockPrice', { data_id: id, start_date: sd }),
    api('TaiwanStockSplitPrice', { data_id: id, start_date: '2000-01-01' }).catch(() => []),
  ]);
  let bars = px.filter(r => r.close > 0).map(r => ({ time: r.date, open: r.open, high: r.max, low: r.min, close: r.close, vol: r.Trading_Volume }));
  // 分割還原：分割日之前的價格除以比例、成交量乘以比例
  sp.filter(s => s.before_price > 0 && s.after_price > 0).forEach(s => {
    const k = s.before_price / s.after_price;
    if (Math.abs(k - 1) < 0.01) return;
    bars.forEach(b => { if (b.time < s.date) { b.open /= k; b.high /= k; b.low /= k; b.close /= k; b.vol = Math.round(b.vol * k); } });
  });
  bars = bars.map(b => ({ ...b, open: +b.open.toFixed(2), high: +b.high.toFixed(2), low: +b.low.toFixed(2), close: +b.close.toFixed(2) }));
  const rec = { at: Date.now(), bars };
  MEM[id] = rec;
  store('tw:px:' + id, rec);
  return bars;
}

// ---------- 觀察清單 ----------
let LIST = load('tw:list', ['0050', '2330', '2317', '2454']);
let SEL = load('tw:sel', LIST[0] || '0050');
const saveList = () => store('tw:list', LIST);

function rowHTML(id) {
  const b = MEM[id] && MEM[id].bars, n = b ? b.length : 0;
  const last = n ? b[n - 1].close : null, prev = n > 1 ? b[n - 2].close : null;
  const ch = last != null && prev ? (last - prev) / prev * 100 : null;
  return `<li class="tw-row${id === SEL ? ' on' : ''}" data-id="${id}">
    <button class="tw-pick" data-id="${id}" aria-pressed="${id === SEL}"><span class="tw-id num">${id}</span><span class="tw-nm">${NAMES[id] || ''}</span></button>
    <span class="num tw-px">${f2(last)}</span>
    <span class="num tw-ch ${ch == null ? '' : ch >= 0 ? 'up' : 'down'}">${ch == null ? '…' : pct(ch)}</span>
    <button class="tw-del" data-del="${id}" aria-label="從清單移除 ${id}">✕</button>
  </li>`;
}
function renderList() {
  $('wl').innerHTML = LIST.map(rowHTML).join('') || '<li class="tw-empty">清單是空的，從上面輸入代號新增。</li>';
  $('wlCount').textContent = LIST.length + ' 檔';
}
async function refreshList() {
  for (const id of LIST) {
    try { await getBars(id); } catch (e) { $('addMsg').textContent = e.message; break; }
    renderList();
  }
}
function parseInput(v) {
  v = v.trim(); if (!v) return null;
  const m = v.match(/^([0-9A-Za-z]{4,6})\b/);
  if (m && NAMES[m[1].toUpperCase()]) return m[1].toUpperCase();
  if (m && !Object.keys(NAMES).length) return m[1].toUpperCase();
  const hit = Object.entries(NAMES).find(([, n]) => n === v) || Object.entries(NAMES).find(([, n]) => n.includes(v));
  return hit ? hit[0] : (m ? m[1].toUpperCase() : null);
}
$('addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const id = parseInput($('addInput').value);
  if (!id) { $('addMsg').textContent = '找不到這檔，請輸入代號，例如 2330'; return; }
  if (LIST.includes(id)) { $('addMsg').textContent = id + ' 已經在清單裡'; select(id); $('addInput').value = ''; return; }
  $('addMsg').textContent = '讀取 ' + id + '…';
  try {
    const b = await getBars(id);
    if (!b.length) { $('addMsg').textContent = 'FinMind 沒有 ' + id + ' 的價格資料'; return; }
    LIST.push(id); saveList(); $('addInput').value = ''; $('addMsg').textContent = '';
    renderList(); select(id);
  } catch (err) { $('addMsg').textContent = err.message; }
});
$('wl').addEventListener('click', e => {
  const del = e.target.closest('[data-del]');
  if (del) {
    const id = del.dataset.del; LIST = LIST.filter(x => x !== id); saveList();
    if (SEL === id && LIST.length) select(LIST[0]); else renderList();
    return;
  }
  const p = e.target.closest('[data-id]'); if (p) select(p.dataset.id);
});

// ---------- 圖表 ----------
const DEF = () => ({ style: 'bar', tf: 'D', log: false, up: '#1565c0', dn: '#c2185b',
  emas: [{ p: 10, c: '#222222', on: true }, { p: 20, c: '#e08a00', on: true }, { p: 50, c: '#7b3fbf', on: true },
         { p: 100, c: '#2e7d32', on: true }, { p: 200, c: '#c62828', on: true }] });
let S = load('tw:chart', null); if (!S || !Array.isArray(S.emas) || S.emas.length !== 5) S = DEF();
// K 線顏色、均線（週期、顏色、開關）和 K 線圖分頁共用同一份設定，兩邊改了都會同步
const KKEY = 'stock-dashboard:kline';
function syncFromKline() {
  const K = load(KKEY, null);
  if (!K) return;
  if (Array.isArray(K.emas) && K.emas.length) S.emas = K.emas.map(e => ({ p: e.p, c: e.c, on: e.on }));
  if (K.up) S.up = K.up; if (K.dn) S.dn = K.dn;
  if (typeof K.vol === 'boolean') S.vol = K.vol;
}
syncFromKline();
const saveS = () => {
  store('tw:chart', S);
  const K = load(KKEY, null);
  if (K) { K.emas = S.emas.map((e, i) => ({ ...(K.emas && K.emas[i] || {}), p: e.p, c: e.c, on: e.on })); store(KKEY, K); }
};
// 在別的分頁改了 K 線圖設定，回到這頁時重畫
window.addEventListener('storage', e => { if (e.key === KKEY && N) { syncFromKline(); draw(); } });
window.addEventListener('focus', () => { if (N) { const before = JSON.stringify([S.emas, S.up, S.dn, S.vol]); syncFromKline(); if (JSON.stringify([S.emas, S.up, S.dn, S.vol]) !== before) draw(); } });
const isW = () => S.tf === 'W';

let BARS = [], N = 0, CLOSES = [], OFF = 0, idx = new Map();
function prep(days) {
  let all = days;
  if (isW()) {
    all = [];
    days.forEach(d => { const w = wkOf(d.time), L = all[all.length - 1];
      if (L && L.time === w) { L.high = Math.max(L.high, d.high); L.low = Math.min(L.low, d.low); L.close = d.close; L.vol += d.vol; }
      else all.push({ ...d, time: w }); });
  }
  CLOSES = all.map(b => b.close);
  OFF = isW() ? 0 : Math.max(0, all.length - SHOW);
  BARS = all.slice(OFF); N = BARS.length;
  idx = new Map(BARS.map((b, i) => [b.time, i]));
}
function ema(p) {
  const out = new Array(CLOSES.length).fill(null); if (p < 1 || p > CLOSES.length) return out;
  const k = 2 / (p + 1); let s = 0; for (let i = 0; i < p; i++) s += CLOSES[i]; let e = s / p; out[p - 1] = e;
  for (let i = p; i < CLOSES.length; i++) { e = CLOSES[i] * k + e * (1 - k); out[i] = e; }
  return out;
}

if (!window.LightweightCharts) { $('load').textContent = '圖表程式庫載入失敗，請重新整理。'; return; }
const LC = LightweightCharts, wrap = $('kwrap');
const cv = n => getComputedStyle(wrap).getPropertyValue(n).trim();
const chart = LC.createChart($('chart'), {
  autoSize: true,
  layout: { background: { type: 'solid', color: cv('--surface') }, textColor: cv('--ink-2'), fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace', fontSize: 12 },
  grid: { vertLines: { color: cv('--grid') }, horzLines: { color: cv('--grid') } },
  rightPriceScale: { borderColor: cv('--axis'), scaleMargins: { top: .1, bottom: .22 } },
  timeScale: { borderColor: cv('--axis'), rightOffset: 4, barSpacing: 6, minBarSpacing: 1 },
  crosshair: { mode: LC.CrosshairMode.Normal },
  localization: { dateFormat: 'yyyy-MM-dd' },
});
const volS = chart.addHistogramSeries({ priceScaleId: 'v', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
chart.priceScale('v').applyOptions({ scaleMargins: { top: .82, bottom: 0 } });
let main = null, emaS = [], emaV = [];

function ohlcView() {  // 美國線，線寬 1.5px（和 K 線圖分頁一樣）
  let D = null, O = null;
  const r = { draw(t, pc) { if (!D) return; t.useMediaCoordinateSpace(({ context: c }) => {
    const sp = D.barSpacing, half = Math.max(1.5, Math.min(sp * 0.42, 7)); c.lineWidth = O.lw; c.lineCap = 'butt';
    for (let i = D.visibleRange.from; i < D.visibleRange.to; i++) {
      const b = D.bars[i], d = b.originalData; if (d.close === undefined) continue;
      const x = b.x, yo = pc(d.open), yh = pc(d.high), yl = pc(d.low), yc = pc(d.close);
      if (yo == null || yh == null || yl == null || yc == null) continue;
      c.strokeStyle = d.close >= d.open ? O.upColor : O.downColor; c.beginPath();
      c.moveTo(x, yh); c.lineTo(x, yl); c.moveTo(x - half, yo); c.lineTo(x, yo); c.moveTo(x, yc); c.lineTo(x + half, yc); c.stroke();
    } }); } };
  return { renderer: () => r, update(d, o) { D = d; O = o; }, priceValueBuilder: d => [d.high, d.low, d.close],
    isWhitespace: d => d.close === undefined,
    defaultOptions: () => ({ ...LC.customSeriesDefaultOptions, upColor: '#26a69a', downColor: '#ef5350', lw: 1.5 }), destroy() {} };
}
function draw() {
  if (main) chart.removeSeries(main);
  main = S.style === 'candle' ? chart.addCandlestickSeries({ priceLineVisible: true })
    : S.style === 'line' ? chart.addLineSeries({ lineWidth: 1.5, priceLineVisible: true, crosshairMarkerRadius: 3 })
    : chart.addCustomSeries(ohlcView(), { priceLineVisible: true, lastValueVisible: true });
  main.setData(S.style === 'line' ? BARS.map(b => ({ time: b.time, value: b.close })) : BARS.map(({ vol, ...b }) => b));
  const up = S.up, dn = S.dn;
  if (S.style === 'line') main.applyOptions({ color: up });
  else main.applyOptions(S.style === 'candle'
    ? { upColor: up, downColor: dn, borderUpColor: up, borderDownColor: dn, wickUpColor: up, wickDownColor: dn }
    : { upColor: up, downColor: dn });
  volS.setData(S.vol === false ? [] : BARS.map(b => ({ time: b.time, value: b.vol, color: dark(b.close >= b.open ? up : dn) })));
  emaS.forEach(s => chart.removeSeries(s)); emaS = []; emaV = [];
  S.emas.forEach(e => {
    const v = ema(e.p).slice(OFF); emaV.push(v);
    const s = chart.addLineSeries({ color: e.c, lineWidth: 1, visible: e.on, priceLineVisible: false, lastValueVisible: e.on, crosshairMarkerVisible: false });
    s.setData(BARS.map((b, i) => v[i] == null ? { time: b.time } : { time: b.time, value: +v[i].toFixed(2) }));
    emaS.push(s);
  });
  chart.priceScale('right').applyOptions({ mode: S.log ? LC.PriceScaleMode.Logarithmic : LC.PriceScaleMode.Normal });
  $('logQ').setAttribute('aria-pressed', String(!!S.log));
  $('legend').innerHTML = '<span class="num" id="lgBar"></span>' + S.emas.map((e, k) =>
    `<button class="kl-lg num${e.on ? '' : ' off'}" data-k="${k}" style="--c:${e.c}" aria-pressed="${e.on}">EMA${e.p} <span class="v"></span></button>`).join('');
  legend(N - 1);
}
function legend(i) {
  if (!N) return;
  const b = BARS[i], ch = i > 0 ? (b.close - BARS[i - 1].close) / BARS[i - 1].close * 100 : 0;
  $('lgBar').innerHTML = `${b.time}${isW() ? ' 當週' : ''}　開 <b>${f2(b.open)}</b> 高 <b>${f2(b.high)}</b> 低 <b>${f2(b.low)}</b> 收 <b>${f2(b.close)}</b> <b>${pct(ch)}</b>`;
  $('legend').querySelectorAll('.kl-lg').forEach(el => { el.querySelector('.v').textContent = f2(emaV[+el.dataset.k][i]); });
}
$('legend').addEventListener('click', e => {
  const el = e.target.closest('.kl-lg'); if (!el) return;
  S.emas[+el.dataset.k].on = !S.emas[+el.dataset.k].on; saveS(); draw();
});
chart.subscribeCrosshairMove(p => { const t = typeof p.time === 'string' ? p.time : null; legend(t && idx.has(t) ? idx.get(t) : N - 1); });
const ts = chart.timeScale();
const setRange = () => ts.setVisibleLogicalRange({ from: N - (isW() ? 78 : 126) - .5, to: N - 1 + 4 });
ts.subscribeVisibleLogicalRangeChange(r => {
  if (!r || !N) return; let { from, to } = r, fix = false;
  const M = Math.min(isW() ? WMIN : MIN, N); if (to - from < M) { const c = (from + to) / 2; from = c - M / 2; to = c + M / 2; fix = true; }
  if (to - from > N + 8) { from = -2; to = N + 6; fix = true; }
  if (from < -6) { const s = -6 - from; from += s; to += s; fix = true; }
  if (to > N + 20) { const s = to - (N + 20); from -= s; to -= s; fix = true; }
  if (fix) requestAnimationFrame(() => ts.setVisibleLogicalRange({ from, to }));
});

function header(id, days) {
  $('code').textContent = id; $('name').textContent = NAMES[id] || '';
  document.title = `${id} ${NAMES[id] || ''} · 台股`;
  const n = days.length; if (n < 2) { $('last').textContent = '—'; $('chg').textContent = ''; return; }
  const L = days[n - 1], P = days[n - 2], d = L.close - P.close;
  $('last').textContent = f2(L.close);
  $('chg').textContent = `${d >= 0 ? '+' : ''}${f2(d)} (${pct(d / P.close * 100)})`;
  $('chg').className = 'kl-chg num ' + (d >= 0 ? 'up' : 'down');
  $('status').textContent = '最新資料 ' + L.time;
}

let DAYS = [];
async function select(id) {
  SEL = id; store('tw:sel', id); renderList();
  $('code').textContent = id; $('name').textContent = NAMES[id] || '';
  try {
    DAYS = await getBars(id);
    if (SEL !== id) return;
    header(id, DAYS); prep(DAYS); draw(); setRange(); renderList();
    if ($('load')) $('load').remove();
  } catch (e) { $('status').textContent = e.message; }
}

const segUI = () => {
  document.querySelectorAll('#styleSel button').forEach(b => { const on = b.dataset.s === S.style; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  document.querySelectorAll('#tfSel button').forEach(b => { const on = b.dataset.tf === S.tf; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
};
segUI();
document.querySelectorAll('#styleSel button').forEach(b => b.onclick = () => { S.style = b.dataset.s; saveS(); segUI(); draw(); });
document.querySelectorAll('#tfSel button').forEach(b => b.onclick = () => { if (S.tf === b.dataset.tf) return; S.tf = b.dataset.tf; saveS(); segUI(); prep(DAYS); draw(); setRange(); });
$('logQ').onclick = () => { S.log = !S.log; saveS(); draw(); };

// ---------- 啟動 ----------
(async () => {
  renderList();
  try { await loadNames(); fillDatalist(); renderList(); } catch (e) { $('addMsg').textContent = '股票名稱讀取失敗：' + e.message; }
  if (!LIST.includes(SEL)) SEL = LIST[0];
  if (SEL) await select(SEL); else $('load').textContent = '清單是空的，從右邊新增股票。';
  refreshList();
})();
})();
