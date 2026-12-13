// K 線圖分頁：QQQ、SPY、IWM 日線／週線，美國線／K 線／收盤線，EMA、成交量、水平線
// 價格來自試算表「OHLC」分頁；讀不到才用 data/kline.json（Yahoo）備援
(async () => {
const $ = id => document.getElementById(id);
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const dark = h => '#' + [1, 3, 5].map(i => Math.round(parseInt(h.slice(i, i + 2), 16) * .9).toString(16).padStart(2, '0')).join('');
const f2 = v => v == null ? '—' : v.toFixed(2);
const SHOW = 252, MIN = 63;  // 日線：顯示最近一年，最小縮到 3 個月
const WMIN = 26;              // 週線：最小縮到半年（全部資料都畫出來）
const isW = () => S.tf === 'W';
const minBars = () => isW() ? WMIN : MIN, defRange = () => isW() ? 78 : 126;  // 打開時看的根數：日線半年、週線一年半
// 日期所在那週的星期一（週線 K bar 的日期）
const wkOf = d => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7); return t.toISOString().slice(0, 10); };

const SHEET_ID = '1f-WGM-KJcv1vp2tpbFk8gRkO1dSTacs4PjeGUHsPxqE';
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const gviz = sheet => `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheet)}&range=A1:Z&headers=1`;

// 價格：先用上次存在瀏覽器的資料秒開，再背景抓試算表「OHLC」分頁；讀不到就用 kline.json 備援
const RAW_KEY = 'stock-dashboard:kline-data', MARK_KEY = 'stock-dashboard:kline-marks';
let RAW; try { RAW = JSON.parse(localStorage.getItem(RAW_KEY)); } catch (e) {}
async function fetchOHLC() {  // OHLC 分頁：日期、QQQ／SPY／IWM 各開盤、最高、最低、收盤、成交量
  const t = await fetch(gviz('OHLC')).then(r => r.text());
  if (/^\s*</.test(t)) throw new Error('not csv');
  const out = { QQQ: { name: 'QQQ', bars: [] }, SPY: { name: 'SPY', bars: [] }, IWM: { name: 'IWM', bars: [] } };
  parseCSV(t).slice(1).forEach(r => {
    const d = (r[0] || '').trim(); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const n = i => { const x = parseFloat(r[i]); return isNaN(x) ? null : x; };
    const bar = (o, h, l, c, v) => [d, n(o), n(h), n(l), n(c), n(v)];
    const q = bar(1, 2, 3, 4, 5), s = bar(6, 7, 8, 9, 10), w = bar(11, 12, 13, 14, 15);
    if ([...q.slice(1), ...s.slice(1), ...w.slice(1)].some(x => x == null)) return;
    out.QQQ.bars.push(q); out.SPY.bars.push(s); out.IWM.bars.push(w);
  });
  if (!out.QQQ.bars.length) throw new Error('no bars');
  out._updated = out.QQQ.bars[out.QQQ.bars.length - 1][0];
  return out;
}
const rawFetch = fetchOHLC().catch(() => fetch('data/kline.json?v=' + Date.now()).then(r => r.json()).catch(() => null));
if (!RAW) {
  RAW = await rawFetch;
  if (!RAW) { $('load').textContent = '讀不到價格資料，請重新整理。'; $('status').textContent = ''; return; }
  try { localStorage.setItem(RAW_KEY, JSON.stringify(RAW)); } catch (e) {}
}
$('status').textContent = `最新資料 ${RAW._updated}`;

// 心得：讀試算表「心得」分頁（A 開盤日期，其他欄標題是代號），讀不到就不顯示
// 心得（NOTES.QQQ = Map(日期 → 心得)）與備註紀錄（EVENTS，三檔共用）：先用暫存，背景再讀試算表
let NOTES = {}, EVENTS = new Map();
function setMarks(m) {
  NOTES = Object.fromEntries(Object.entries(m.notes || {}).map(([k, v]) => [k, new Map(v)]));
  EVENTS = new Map(m.events || []);
}
try { setMarks(JSON.parse(localStorage.getItem(MARK_KEY)) || {}); } catch (e) {}
async function fetchMarks() {
  const [nt, ev] = await Promise.all([fetch(gviz('心得')).then(r => r.text()), fetch(gviz('備註紀錄')).then(r => r.text())]);
  if (/^\s*</.test(nt) || /^\s*</.test(ev)) throw new Error('not csv');
  const notes = {}, events = new Map();
  const rows = parseCSV(nt), head = (rows[0] || []).map(h => h.trim().toUpperCase());
  rows.slice(1).forEach(r => {
    const d = (r[0] || '').trim(); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    head.forEach((h, j) => { const t = (r[j] || '').trim(); if (j && h && t) (notes[h] ||= []).push([d, t]); });
  });
  parseCSV(ev).slice(1).forEach(r => {
    const d = (r[0] || '').trim(), t = (r[1] || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !t) return;
    events.set(d, events.has(d) ? events.get(d) + '、' + t : t);
  });
  return { notes, events: [...events] };
}
const marksFetch = fetchMarks().catch(() => null);
// 這一檔所有要標的日期（心得或備註）
const markDates = () => [...new Set([...(NOTES[SYM]?.keys() || []), ...EVENTS.keys()])].sort();
const SYMS = ['QQQ', 'SPY', 'IWM'];

let SYM, BARS = [], N = 0, CLOSES = [], OFF = 0, idx = new Map();
function loadData(s) {
  SYM = s;
  const days = RAW[s].bars.map(b => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], vol: b[5] }));
  let all = days;
  if (isW()) {  // 週線：同一週（週一到週五）的日 K 合成一根，日期用那週的星期一
    all = [];
    days.forEach(d => {
      const w = wkOf(d.time), L = all[all.length - 1];
      if (L && L.time === w) { L.high = Math.max(L.high, d.high); L.low = Math.min(L.low, d.low); L.close = d.close; L.vol += d.vol; }
      else all.push({ ...d, time: w });
    });
  }
  CLOSES = all.map(b => b.close);              // 全部資料拿來算 EMA（日線前一年當暖機）
  OFF = isW() ? 0 : Math.max(0, all.length - SHOW);
  BARS = all.slice(OFF); N = BARS.length;
  idx = new Map(BARS.map((b, i) => [b.time, i]));
  // 週線：每個交易日也對到它那週的 K bar，月曆、備註、心得才找得到位置
  if (isW()) days.forEach(d => { const i = idx.get(wkOf(d.time)); if (i != null && !idx.has(d.time)) idx.set(d.time, i); });
}

const DEF = () => ({
  emas: [{ p: 10, c: '#222222', on: true }, { p: 20, c: '#e08a00', on: true },
         { p: 50, c: '#7b3fbf', on: true }, { p: 100, c: '#2e7d32', on: true }, { p: 200, c: '#c62828', on: true }],
  up: '#1565c0', dn: '#c2185b', style: 'bar', vol: true, log: false, linesBy: {},
});
const KEY = 'stock-dashboard:kline';
let S; try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
// 舊設定只有 4 條均線：在 50 和 200 之間補上 100 天，其他設定保留
if (S && Array.isArray(S.emas) && S.emas.length === 4) S.emas.splice(3, 0, DEF().emas[3]);
if (!S || !Array.isArray(S.emas) || S.emas.length !== 5) S = DEF();
// 圖改回淺色底：還在用舊深色底預設色的，換成在白底上看得清楚的顏色
{ const D = DEF(), OLD = { '#ffffff': 0, '#191919': 0, '#4fa8d8': 1, '#e0609a': 2 };
  S.emas.forEach((e, i) => { if (OLD[e.c] === i) e.c = D.emas[i].c; });
  if (S.up === '#4db8ff') S.up = D.up; if (S.dn === '#ff4f8b') S.dn = D.dn; }
S.linesBy = S.linesBy || {};
if (S.tf !== 'W') S.tf = 'D';
const LN = () => (S.linesBy[SYM] ||= []);
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

function ema(p) {  // SMA 起始，之後標準 EMA
  const out = new Array(CLOSES.length).fill(null); if (p < 1 || p > CLOSES.length) return out;
  const k = 2 / (p + 1); let s = 0; for (let i = 0; i < p; i++) s += CLOSES[i]; let e = s / p; out[p - 1] = e;
  for (let i = p; i < CLOSES.length; i++) { e = CLOSES[i] * k + e * (1 - k); out[i] = e; }
  return out;
}

function header() {
  const L = BARS[N - 1], P = BARS[N - 2], d = L.close - P.close, pct = d / P.close * 100;
  $('last').textContent = f2(L.close);
  $('chg').textContent = `${d >= 0 ? '+' : ''}${d.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
  $('chg').className = 'kl-chg num ' + (d >= 0 ? 'up' : 'down');
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.t === SYM)));
}

let start = 'QQQ';  // 每次打開都先顯示 QQQ
loadData(start); header();

if (!window.LightweightCharts) { $('load').textContent = '圖表程式庫載入失敗，請重新整理。'; return; }
$('load').remove();
const LC = LightweightCharts, wrap = $('kwrap');
const cv = n => getComputedStyle(wrap).getPropertyValue(n).trim();  // 圖表區自己的深色配色
const theme = () => ({
  layout: { background: { type: 'solid', color: cv('--surface') }, textColor: cv('--ink-2'),
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace', fontSize: 12 },
  grid: { vertLines: { color: cv('--grid') }, horzLines: { color: cv('--grid') } },
  rightPriceScale: { borderColor: cv('--axis') }, timeScale: { borderColor: cv('--axis') },
});
const chart = LC.createChart($('chart'), {
  autoSize: true, ...theme(),
  rightPriceScale: { borderColor: cv('--axis'), scaleMargins: { top: .1, bottom: .22 } },
  timeScale: { borderColor: cv('--axis'), rightOffset: 4, barSpacing: 6, minBarSpacing: 1 },
  crosshair: { mode: LC.CrosshairMode.Normal },
  localization: { dateFormat: 'yyyy-MM-dd' },
});

let main = null, pls = [], emaS = [], emaV = [];
// 縱軸縮放：游標在右邊價格刻度上滾動滑鼠滾輪；FIX 是縮放後的價格範圍，null 表示自動
let FIX = null;
const FIXP = orig => FIX ? { priceRange: { minValue: FIX[0], maxValue: FIX[1] } } : orig();
const volS = chart.addHistogramSeries({ priceScaleId: 'v', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
chart.priceScale('v').applyOptions({ scaleMargins: { top: .82, bottom: 0 } });

function colors() {
  const up = S.up, dn = S.dn;
  if (S.style === 'line') main.applyOptions({ color: up });
  else main.applyOptions(S.style === 'candle'
    ? { upColor: up, downColor: dn, borderUpColor: up, borderDownColor: dn, wickUpColor: up, wickDownColor: dn }
    : { upColor: up, downColor: dn });
  volS.setData(S.vol ? BARS.map(b => ({ time: b.time, value: b.vol, color: dark(b.close >= b.open ? up : dn) })) : []);  // 成交量比 K 線暗 10%
}
function drawEmas() {
  emaS.forEach(s => chart.removeSeries(s)); emaS = []; emaV = [];
  S.emas.forEach(e => {
    const v = ema(e.p).slice(OFF); emaV.push(v);
    const s = chart.addLineSeries({ autoscaleInfoProvider: FIXP, color: e.c, lineWidth: 1, visible: e.on, priceLineVisible: false, lastValueVisible: e.on, crosshairMarkerVisible: false });
    s.setData(BARS.map((b, i) => v[i] == null ? { time: b.time } : { time: b.time, value: +v[i].toFixed(2) }));
    emaS.push(s);
  });
  buildLegend();
}
// 自訂美國線：線寬 1.5px
function ohlcView() {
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
function makeMain() {
  if (main) chart.removeSeries(main); pls = [];
  main = S.style === 'candle' ? chart.addCandlestickSeries({ autoscaleInfoProvider: FIXP, priceLineVisible: true })
    : S.style === 'line' ? chart.addLineSeries({ autoscaleInfoProvider: FIXP, lineWidth: 1.5, priceLineVisible: true, crosshairMarkerRadius: 3 })
    : chart.addCustomSeries(ohlcView(), { autoscaleInfoProvider: FIXP, priceLineVisible: true, lastValueVisible: true });
  // 心得日期若比最新資料還新（例如今天還沒收盤），先放空白位置，點才有地方顯示
  const last = BARS[N - 1].time;
  const fd = markDates().filter(d => d > last && !(isW() && wkOf(d) === last));  // 週線：本週的心得落在最後一根上，不另外留位置
  const future = [...new Set(fd.map(d => isW() ? wkOf(d) : d))].filter(d => d > last).map(time => ({ time }));
  main.setData((S.style === 'line' ? BARS.map(b => ({ time: b.time, value: b.close })) : BARS.map(({ vol, ...b }) => b)).concat(future));
  colors();
}
makeMain(); drawEmas();

// 圖例（左上）：日期與開高低收；均線可以直接點來開關（關掉的變灰）
function buildLegend() {
  $('legend').innerHTML = '<span class="num" id="lgBar"></span>' + S.emas.map((e, k) =>
    `<button class="kl-lg num${e.on ? '' : ' off'}" data-k="${k}" style="--c:${e.c}" aria-pressed="${e.on}" title="${e.on ? '隱藏' : '顯示'} EMA${e.p}">EMA${e.p} <span class="v"></span></button>`).join('');
}
function legend(i) {
  const b = BARS[i], ch = i > 0 ? (b.close - BARS[i - 1].close) / BARS[i - 1].close * 100 : 0;
  $('lgBar').innerHTML = `${b.time}${isW() ? ' 當週' : ''}　開 <b>${f2(b.open)}</b> 高 <b>${f2(b.high)}</b> 低 <b>${f2(b.low)}</b> 收 <b>${f2(b.close)}</b> <b>${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%</b>`;
  if (EVENTS.has(b.time)) { const e = document.createElement('span'); e.className = 'kl-lg-ev'; e.textContent = '▼ ' + EVENTS.get(b.time); $('lgBar').append(e); }
  $('legend').querySelectorAll('.kl-lg').forEach(el => { el.querySelector('.v').textContent = f2(emaV[+el.dataset.k][i]); });
}
$('legend').addEventListener('click', e => {
  const el = e.target.closest('.kl-lg'); if (!el) return;
  const k = +el.dataset.k; S.emas[k].on = !S.emas[k].on;
  drawEmas(); emaUI(); legend(hover ?? N - 1); save();
});
let hover = null;
chart.subscribeCrosshairMove(p => {
  const t = typeof p.time === 'string' ? p.time : null;
  hover = t && idx.has(t) ? idx.get(t) : null; legend(hover ?? N - 1);
});
legend(N - 1);

// 可視範圍：3 個月～1 年
const ts = chart.timeScale();
const setRange = n => ts.setVisibleLogicalRange({ from: N - n - .5, to: N - 1 + 4 });
ts.subscribeVisibleLogicalRangeChange(r => {
  if (!r) return; let { from, to } = r, fix = false;
  const M = Math.min(minBars(), N); if (to - from < M) { const c = (from + to) / 2; from = c - M / 2; to = c + M / 2; fix = true; }
  if (to - from > N + 8) { from = -2; to = N + 6; fix = true; }
  if (from < -6) { const s = -6 - from; from += s; to += s; fix = true; }
  if (to > N + 20) { const s = to - (N + 20); from -= s; to -= s; fix = true; }
  if (fix) requestAnimationFrame(() => ts.setVisibleLogicalRange({ from, to }));
});
setRange(defRange());

// EMA 設定
function emaUI() {
  $('emas').innerHTML = S.emas.map((e, k) => `<label class="kl-ema"><input type="checkbox" data-k="${k}" data-f="on" ${e.on ? 'checked' : ''} aria-label="顯示 EMA ${e.p}"><input type="color" data-k="${k}" data-f="c" value="${e.c}" aria-label="EMA 顏色"><input type="number" min="2" max="300" data-k="${k}" data-f="p" value="${e.p}" aria-label="EMA 週期"></label>`).join('');
}
emaUI();
$('emas').addEventListener('change', ev => {
  const t = ev.target, k = +t.dataset.k, f = t.dataset.f; if (!f) return;
  if (f === 'on') S.emas[k].on = t.checked;
  if (f === 'c') S.emas[k].c = t.value;
  if (f === 'p') { const v = Math.round(+t.value); if (!(v >= 2 && v <= 300)) { t.value = S.emas[k].p; return; } S.emas[k].p = v; }
  drawEmas(); legend(hover ?? N - 1); save();
});

// 水平價位線（每檔各自記住）
let drawing = false;
function linesUI() {
  pls.forEach(x => main.removePriceLine(x));
  pls = LN().map(v => main.createPriceLine({ price: v, color: '#000000', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: '' }));
  $('lines').innerHTML = LN().length
    ? LN().map((v, i) => `<span class="num">${f2(v)}<button data-i="${i}" aria-label="刪除 ${f2(v)} 線">✕</button></span>`).join('')
    : '<em>還沒有水平線。按「畫水平線」後點圖表上的價位；要刪除，點圖上那條線右邊的價格。</em>';
}
linesUI();
function setDraw(on) { drawing = on; wrap.classList.toggle('draw', on); $('drawBtn').setAttribute('aria-pressed', String(on)); }
$('drawBtn').onclick = () => { const on = !drawing; setDraw(on); if (on) dlg.close(); };  // 要畫線時先關掉視窗，才點得到圖
document.addEventListener('keydown', e => { if (e.key === 'Escape') setDraw(false); });
chart.subscribeClick(p => {
  if (!drawing || !p.point) return; const v = main.coordinateToPrice(p.point.y); if (v == null) return;
  LN().push(Math.round(v * 100) / 100); linesUI(); save(); setDraw(false);
});
// 在圖上點水平線右邊的價格標籤就刪掉那條線
function onAxis(e) {  // 游標是否在右邊價格刻度上；是的話回傳圖內的 y
  const r = $('chart').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  return x >= r.width - chart.priceScale('right').width() && y >= 0 && y <= r.height - ts.height() ? y : null;
}
$('chart').addEventListener('wheel', e => {
  const y = onAxis(e); if (y == null || !main) return;
  e.preventDefault(); e.stopPropagation();
  const T = v => S.log ? Math.log(v) : v, U = v => S.log ? Math.exp(v) : v;
  const H = $('chart').offsetHeight - ts.height();
  const hi = T(main.coordinateToPrice(0)), lo = T(main.coordinateToPrice(H)), c = T(main.coordinateToPrice(y));
  if (![hi, lo, c].every(Number.isFinite)) return;
  const f = Math.exp(Math.max(-1, Math.min(1, e.deltaY / 500)));  // 往下滾＝縮小（範圍變大），往上滾＝放大
  const nLo = c - (c - lo) * f, nHi = c + (hi - c) * f, span = nHi - nLo;
  FIX = [U(nLo + .22 * span), U(nHi - .1 * span)];  // 扣掉上下留白（scaleMargins）
  chart.priceScale('right').applyOptions({ autoScale: true });
}, { capture: true, passive: false });
$('chart').addEventListener('dblclick', e => { if (onAxis(e) == null) return; FIX = null; chart.priceScale('right').applyOptions({ autoScale: true }); });
function lineAt(e) {
  const y = onAxis(e); if (y == null) return -1;
  let best = -1, bd = 11;
  LN().forEach((v, i) => { const py = main.priceToCoordinate(v); if (py != null && Math.abs(py - y) < bd) { bd = Math.abs(py - y); best = i; } });
  return best;
}
$('chart').addEventListener('mousemove', e => {
  const i = lineAt(e); $('chart').style.cursor = i >= 0 ? 'pointer' : '';
  $('chart').title = i >= 0 ? `點一下刪除 ${f2(LN()[i])} 這條線` : '';
});
$('chart').addEventListener('click', e => { const i = lineAt(e); if (i < 0) return; LN().splice(i, 1); linesUI(); save(); $('chart').style.cursor = ''; $('chart').title = ''; });
$('lines').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; LN().splice(+b.dataset.i, 1); linesUI(); save(); });

// 月曆：K 線圖下方，有心得（橘點）或備註（灰點）的日子可以點；
// 預設選在最近有心得的那天，點了別的日子才換；選中的那天在 K 線上有垂直虛線
const today = new Date();
let CAL = { y: today.getFullYear(), m: today.getMonth() };
let SEL = null;  // 目前選中的日期
let HOV = null;  // 游標正停在月曆上的那天（離開月曆就清空）
const ymd = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const TODAY = ymd(today.getFullYear(), today.getMonth(), today.getDate());
// 這一天所有代號的心得（不管目前看哪一檔），QQQ、SPY、IWM 排前面
const notesOn = ds => Object.keys(NOTES).sort((a, b) => ((SYMS.indexOf(a) + 1) || 99) - ((SYMS.indexOf(b) + 1) || 99))
  .filter(k => NOTES[k].has(ds)).map(k => [k, NOTES[k].get(ds)]);
const hasMark = ds => notesOn(ds).length > 0 || EVENTS.has(ds);
function latestNote() {
  const ds = Object.values(NOTES).flatMap(m => [...m.keys()]).sort();
  return ds.length ? ds[ds.length - 1] : ([...EVENTS.keys()].sort().pop() || null);
}
function calUI() {
  const { y, m } = CAL, first = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate();
  $('calTitle').textContent = `${y} 年 ${m + 1} 月`;
  let h = '日一二三四五六'.split('').map((w, i) => `<span class="kl-cal-wd${i % 6 ? '' : ' we'}">${w}</span>`).join('');
  for (let i = 0; i < first; i++) h += '<span></span>';
  for (let d = 1; d <= days; d++) {
    const ds = ymd(y, m, d), wd = (first + d - 1) % 7, note = notesOn(ds).length > 0, ev = EVENTS.has(ds);
    const cls = ['kl-cal-day', (note || ev) && 'has', ds === SEL && 'on', ds === TODAY && 'today', (wd === 0 || wd === 6) && 'we'].filter(Boolean).join(' ');
    h += note || ev
      ? `<button class="${cls}" data-d="${ds}" aria-pressed="${ds === SEL}" aria-label="${ds}${note ? ' 心得' : ''}${ev ? ' 備註' : ''}">${d}<span class="dots">${note ? '<i class="n"></i>' : ''}${ev ? '<i class="e"></i>' : ''}</span></button>`
      : `<span class="${cls}" data-d="${ds}">${d}</span>`;
  }
  $('calGrid').innerHTML = h;
  notePanel(); placeVline();
}
function notePanel() {
  const pop = $('calPop'), ds = SEL;
  if (!ds) { pop.innerHTML = '<p class="hint">點月曆上有點的日子，這裡會顯示那天的心得（橘點）或備註（灰點）。</p>'; return; }
  pop.innerHTML = ''; const b = document.createElement('b'); b.textContent = ds; pop.append(b);
  if (EVENTS.has(ds)) { const p = document.createElement('p'), tag = document.createElement('span'), tx = document.createElement('span'); p.className = 'nt'; tag.className = 'sym'; tag.textContent = '備註'; tx.textContent = EVENTS.get(ds); p.append(tag, tx); pop.append(p); }
  notesOn(ds).forEach(([k, t]) => {  // 每一檔的心得都列出來，前面標代號
    const p = document.createElement('p'), tag = document.createElement('span'), tx = document.createElement('span');
    p.className = 'nt'; tag.className = 'sym'; tag.textContent = k; tx.textContent = t; p.append(tag, tx); pop.append(p);
  });
}
function barBefore(ds) {  // 離 ds 最近、且不晚於 ds 的那根 K bar 的日期（週末、假日就對到前一個交易日）
  let lo = 0, hi = N - 1, ans = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (BARS[mid].time <= ds) { ans = BARS[mid].time; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}
function placeVline() {  // 只有游標停在月曆某天時才顯示那天的垂直虛線；離開月曆就藏起來，免得擋住 K 線影線
  const ds = HOV, vl = $('vline');
  if (!ds || ds > TODAY) { vl.hidden = true; return; }
  const bar = barBefore(ds), x = bar ? ts.timeToCoordinate(bar) : null;
  if (x == null) { vl.hidden = true; return; }
  vl.style.left = x + 'px'; vl.style.height = ($('chart').offsetHeight - ts.height()) + 'px'; vl.hidden = false;
}
function showDay(ds) {  // 點了某天：圖上看不到那天就把圖移過去
  const i = idx.get(ds);
  if (i != null && ts.timeToCoordinate(BARS[i].time) == null) {
    const r = ts.getVisibleLogicalRange(), w = r ? r.to - r.from : defRange();
    ts.setVisibleLogicalRange({ from: i - w / 2, to: i + w / 2 });
  }
  if (i != null) legend(i);
  requestAnimationFrame(placeVline);
}
$('calGrid').addEventListener('click', e => {
  const b = e.target.closest('.has'); if (!b) return;
  SEL = b.dataset.d; calUI(); showDay(SEL);
});
// 游標移到月曆的日子上，K 線圖對應的 K bar 就出現垂直虛線；移開就消失
$('calGrid').addEventListener('mouseover', e => {
  const el = e.target.closest('[data-d]'), ds = el ? el.dataset.d : null;
  if (ds === HOV) return; HOV = ds; requestAnimationFrame(placeVline);
});
$('calGrid').addEventListener('mouseleave', () => { if (HOV == null) return; HOV = null; requestAnimationFrame(placeVline); });
$('calPrev').onclick = () => { CAL = CAL.m ? { y: CAL.y, m: CAL.m - 1 } : { y: CAL.y - 1, m: 11 }; calUI(); };
$('calNext').onclick = () => { CAL = CAL.m < 11 ? { y: CAL.y, m: CAL.m + 1 } : { y: CAL.y + 1, m: 0 }; calUI(); };
ts.subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(placeVline));
new ResizeObserver(() => requestAnimationFrame(placeVline)).observe($('chart'));

// 試算表「備註紀錄」：橫軸日期下方一排灰點；游標移過去顯示備註（手機點一下）
function evUI() {
  const st = $('evStrip'); st.innerHTML = '';
  [...EVENTS].filter(([d]) => idx.has(d)).forEach(([d, t]) => {
    const b = document.createElement('button'); b.className = 'kl-ev'; b.dataset.d = d;
    b.setAttribute('aria-label', `${d} 備註：${t}`); st.append(b);
  });
  placeEv();
}
function placeEv() {
  $('evStrip').querySelectorAll('.kl-ev').forEach(b => {
    const i = idx.get(b.dataset.d), x = i == null ? null : ts.timeToCoordinate(BARS[i].time); b.hidden = x == null; if (x != null) b.style.left = x + 'px';
  });
}
let evOn = null;
function showEv(b) {
  if (evOn === b) return; hideEv(); evOn = b; b.classList.add('on');
  const d = b.dataset.d, tip = $('evTip'), x = parseFloat(b.style.left);
  tip.textContent = `${d}　${EVENTS.get(d)}`; tip.hidden = false;
  const w = $('kwrap').clientWidth;
  tip.style.left = Math.max(4, Math.min(w - tip.offsetWidth - 4, x - tip.offsetWidth / 2)) + 'px';
  legend(idx.get(d));
}
function hideEv() { if (!evOn) return; evOn.classList.remove('on'); evOn = null; $('evTip').hidden = true; if (hover == null) legend(N - 1); }
function nearEv(clientX) {
  const r = $('evStrip').getBoundingClientRect(); let best = null, bd = 9;
  $('evStrip').querySelectorAll('.kl-ev:not([hidden])').forEach(b => { const dd = Math.abs(parseFloat(b.style.left) - (clientX - r.left)); if (dd < bd) { bd = dd; best = b; } });
  return best;
}
$('evStrip').addEventListener('mousemove', e => { const b = nearEv(e.clientX); b ? showEv(b) : hideEv(); });
$('evStrip').addEventListener('mouseleave', hideEv);
$('evStrip').addEventListener('click', e => { const b = nearEv(e.clientX); b ? showEv(b) : hideEv(); });
$('evStrip').addEventListener('focusin', e => { if (e.target.classList.contains('kl-ev')) showEv(e.target); });
$('evStrip').addEventListener('focusout', hideEv);
ts.subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(placeEv));
new ResizeObserver(() => requestAnimationFrame(placeEv)).observe($('chart'));

function notesUI() {  // 心得和備註都顯示在月曆上
  evUI();
  if (!SEL || !hasMark(SEL)) {  // 第一次（或選的那天已被刪掉）：選最近有心得的那天，月曆翻到那個月
    SEL = latestNote();
    if (SEL) CAL = { y: +SEL.slice(0, 4), m: +SEL.slice(5, 7) - 1 };
  }
  calUI();
}
notesUI();

// 樣式、顏色、對數、成交量
const segUI = () => document.querySelectorAll('#styleSel button').forEach(b => b.classList.toggle('on', b.dataset.s === S.style));
segUI();
document.querySelectorAll('#styleSel button').forEach(b => b.onclick = () => {
  if (S.style === b.dataset.s) return; S.style = b.dataset.s; segUI(); makeMain(); linesUI(); save();
});
$('upC').value = S.up; $('dnC').value = S.dn;
$('upC').oninput = e => { S.up = e.target.value; colors(); save(); };
$('dnC').oninput = e => { S.dn = e.target.value; colors(); save(); };
const logUI = () => {
  chart.priceScale('right').applyOptions({ mode: S.log ? LC.PriceScaleMode.Logarithmic : LC.PriceScaleMode.Normal });
  $('logQ').setAttribute('aria-pressed', String(!!S.log));
};
logUI();
$('logQ').onclick = () => { FIX = null; S.log = !S.log; logUI(); save(); };

// 均線與工具：按按鈕跳出視窗；按 ✕、Esc 或點視窗外面關閉
const dlg = $('ctl');
$('ctlBtn').onclick = () => dlg.showModal();
$('ctlClose').onclick = () => dlg.close();
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
const volUI = () => $('vol').setAttribute('aria-pressed', String(S.vol));
volUI();
$('vol').onclick = () => { S.vol = !S.vol; volUI(); colors(); save(); };

// 切換標的
function go(s) {
  FIX = null;
  if (!RAW[s] || s === SYM) return;
  // 換代號時保留目前看的時間區間（各檔最後一天相同，所以從最右邊往回算的位置一樣）
  const r = N ? ts.getVisibleLogicalRange() : null, n0 = N;
  loadData(s); S.tab = s; save(); header(); makeMain(); drawEmas(); linesUI(); hover = null; legend(N - 1);
  if (r) ts.setVisibleLogicalRange({ from: r.from - n0 + N, to: r.to - n0 + N }); else setRange(defRange());
  notesUI();
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => go(b.dataset.t));
$('tabs').addEventListener('keydown', e => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const k = SYMS.indexOf(SYM), n = SYMS[(k + (e.key === 'ArrowRight' ? 1 : SYMS.length - 1)) % SYMS.length];
  go(n); document.querySelector(`#tabs button[data-t=${n}]`).focus();
});
// 日線／週線切換（記在瀏覽器裡，下次打開沿用）
const tfUI = () => document.querySelectorAll('#tfSel button').forEach(b => { const on = b.dataset.tf === S.tf; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
tfUI();
document.querySelectorAll('#tfSel button').forEach(b => b.onclick = () => {
  if (S.tf === b.dataset.tf) return; S.tf = b.dataset.tf; save(); tfUI();
  FIX = null; const s0 = SYM; SYM = null; loadData(s0); header(); makeMain(); drawEmas(); linesUI(); hover = null; legend(N - 1);
  setRange(defRange()); notesUI();
});
$('reset').onclick = () => {
  const lines = S.linesBy, tf = S.tf; S = DEF(); S.linesBy = lines; S.tab = SYM; S.tf = tf;
  segUI(); makeMain(); emaUI(); drawEmas(); linesUI(); $('upC').value = S.up; $('dnC').value = S.dn;
  volUI(); logUI(); legend(N - 1); setRange(defRange()); save();
};

// 背景更新：價格或心得／備註有變才重畫
(async () => {
  const fresh = await rawFetch;
  if (fresh && JSON.stringify(fresh) !== JSON.stringify(RAW)) {
    RAW = fresh; try { localStorage.setItem(RAW_KEY, JSON.stringify(RAW)); } catch (e) {}
    $('status').textContent = `最新資料 ${RAW._updated}`;
    const s0 = SYM; SYM = null; go(s0);
  }
  const m = await marksFetch;
  if (m) {
    const old = localStorage.getItem(MARK_KEY), now = JSON.stringify(m);
    try { localStorage.setItem(MARK_KEY, now); } catch (e) {}
    if (old !== now) { setMarks(m); makeMain(); linesUI(); notesUI(); }
  }
})();
})();
