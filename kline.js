// K 線圖分頁：QQQ、SPY、IWM 日線，美國線／K 線／收盤線，EMA、成交量、水平線
// 資料來自 data/kline.json（由 scripts/update_kline.py 從 Yahoo Finance 抓）
(async () => {
const $ = id => document.getElementById(id);
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const f2 = v => v == null ? '—' : v.toFixed(2);
const SHOW = 252, MIN = 63;  // 顯示最近一年，最小縮到 3 個月

// 價格：先用上次存在瀏覽器的資料秒開，再背景抓最新的 kline.json
const RAW_KEY = 'stock-dashboard:kline-data', MARK_KEY = 'stock-dashboard:kline-marks';
let RAW; try { RAW = JSON.parse(localStorage.getItem(RAW_KEY)); } catch (e) {}
const rawFetch = fetch('data/kline.json?v=' + Date.now()).then(r => r.json()).catch(() => null);
if (!RAW) {
  RAW = await rawFetch;
  if (!RAW) { $('load').textContent = '讀不到價格資料，請重新整理。'; $('status').textContent = ''; return; }
  try { localStorage.setItem(RAW_KEY, JSON.stringify(RAW)); } catch (e) {}
}
$('status').textContent = `最新資料 ${RAW._updated}`;

// 心得：讀試算表「心得」分頁（A 開盤日期，其他欄標題是代號），讀不到就不顯示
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
// 心得（NOTES.QQQ = Map(日期 → 心得)）與備註紀錄（EVENTS，三檔共用）：先用暫存，背景再讀試算表
let NOTES = {}, EVENTS = new Map();
function setMarks(m) {
  NOTES = Object.fromEntries(Object.entries(m.notes || {}).map(([k, v]) => [k, new Map(v)]));
  EVENTS = new Map(m.events || []);
}
try { setMarks(JSON.parse(localStorage.getItem(MARK_KEY)) || {}); } catch (e) {}
const gviz = sheet => `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheet)}&range=A1:Z&headers=1`;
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
  const all = RAW[s].bars.map(b => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], vol: b[5] }));
  CLOSES = all.map(b => b.close);              // 全部兩年拿來算 EMA（前一年當暖機）
  OFF = Math.max(0, all.length - SHOW);
  BARS = all.slice(OFF); N = BARS.length;
  idx = new Map(BARS.map((b, i) => [b.time, i]));
}

const DEF = () => ({
  emas: [{ p: 10, c: '#ffffff', on: true }, { p: 20, c: '#4fa8d8', on: true },
         { p: 50, c: '#e0609a', on: true }, { p: 200, c: '#c62828', on: true }],
  up: '#4db8ff', dn: '#ff4f8b', style: 'bar', vol: true, log: false, linesBy: {},
});
const KEY = 'stock-dashboard:kline';
let S; try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
if (!S || !Array.isArray(S.emas) || S.emas.length !== 4) S = DEF();
if (S.emas[0].c === '#191919') S.emas[0].c = '#ffffff';  // 改成深色底後，黑色均線看不到
S.linesBy = S.linesBy || {};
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
  $('chg').textContent = `${d >= 0 ? '+' : ''}${d.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)  ${L.time}`;
  $('chg').className = 'kl-chg num ' + (d >= 0 ? 'up' : 'down');
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.t === SYM)));
}

let start = (location.hash.slice(1) || '').toUpperCase();
if (!RAW[start]) start = RAW[S.tab] ? S.tab : 'QQQ';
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
const volS = chart.addHistogramSeries({ priceScaleId: 'v', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
chart.priceScale('v').applyOptions({ scaleMargins: { top: .82, bottom: 0 } });

function colors() {
  const up = S.up, dn = S.dn;
  if (S.style === 'line') main.applyOptions({ color: up });
  else main.applyOptions(S.style === 'candle'
    ? { upColor: up, downColor: dn, borderUpColor: up, borderDownColor: dn, wickUpColor: up, wickDownColor: dn }
    : { upColor: up, downColor: dn });
  volS.setData(S.vol ? BARS.map(b => ({ time: b.time, value: b.vol, color: (b.close >= b.open ? up : dn) + 'b3' })) : []);  // b3 = 70% 不透明，在深色底上約暗 30%
}
function drawEmas() {
  emaS.forEach(s => chart.removeSeries(s)); emaS = []; emaV = [];
  S.emas.forEach(e => {
    const v = ema(e.p).slice(OFF); emaV.push(v);
    const s = chart.addLineSeries({ color: e.c, lineWidth: 1, visible: e.on, priceLineVisible: false, lastValueVisible: e.on, crosshairMarkerVisible: false });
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
  main = S.style === 'candle' ? chart.addCandlestickSeries({ priceLineVisible: true })
    : S.style === 'line' ? chart.addLineSeries({ lineWidth: 1.5, priceLineVisible: true, crosshairMarkerRadius: 3 })
    : chart.addCustomSeries(ohlcView(), { priceLineVisible: true, lastValueVisible: true });
  // 心得日期若比最新資料還新（例如今天還沒收盤），先放空白位置，點才有地方顯示
  const last = BARS[N - 1].time;
  const future = markDates().filter(d => d > last).map(time => ({ time }));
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
  $('lgBar').innerHTML = `${b.time}　開 <b>${f2(b.open)}</b> 高 <b>${f2(b.high)}</b> 低 <b>${f2(b.low)}</b> 收 <b>${f2(b.close)}</b> <b>${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%</b>`;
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
  if (to - from < MIN) { const c = (from + to) / 2; from = c - MIN / 2; to = c + MIN / 2; fix = true; }
  if (to - from > N + 8) { from = -2; to = N + 6; fix = true; }
  if (from < -6) { const s = -6 - from; from += s; to += s; fix = true; }
  if (to > N + 20) { const s = to - (N + 20); from -= s; to -= s; fix = true; }
  if (fix) requestAnimationFrame(() => ts.setVisibleLogicalRange({ from, to }));
});
setRange(126);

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
  pls = LN().map(v => main.createPriceLine({ price: v, color: css('--cat'), lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: '' }));
  $('lines').innerHTML = LN().length
    ? LN().map((v, i) => `<span class="num">${f2(v)}<button data-i="${i}" aria-label="刪除 ${f2(v)} 線">✕</button></span>`).join('')
    : '<em>還沒有水平線。按「畫水平線」後點圖表上的價位。</em>';
}
linesUI();
function setDraw(on) { drawing = on; wrap.classList.toggle('draw', on); $('drawBtn').setAttribute('aria-pressed', String(on)); }
$('drawBtn').onclick = () => { const on = !drawing; setDraw(on); if (on) dlg.close(); };  // 要畫線時先關掉視窗，才點得到圖
document.addEventListener('keydown', e => { if (e.key === 'Escape') setDraw(false); });
chart.subscribeClick(p => {
  if (!drawing || !p.point) return; const v = main.coordinateToPrice(p.point.y); if (v == null) return;
  LN().push(Math.round(v * 100) / 100); linesUI(); save(); setDraw(false);
});
$('lines').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; LN().splice(+b.dataset.i, 1); linesUI(); save(); });

// 月曆：K 線圖下方，有心得的日子有橘點；游標移過去顯示心得，K 線那天出現垂直虛線
const today = new Date();
let CAL = { y: today.getFullYear(), m: today.getMonth() };  // 從這個月開始
const ymd = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const TODAY = ymd(today.getFullYear(), today.getMonth(), today.getDate());
function calUI() {
  const { y, m } = CAL, first = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate();
  $('calTitle').textContent = `${y} 年 ${m + 1} 月`;
  let h = '日一二三四五六'.split('').map((w, i) => `<span class="kl-cal-wd${i % 6 ? '' : ' we'}">${w}</span>`).join('');
  for (let i = 0; i < first; i++) h += '<span></span>';
  for (let d = 1; d <= days; d++) {
    const ds = ymd(y, m, d), wd = (first + d - 1) % 7, note = NOTES[SYM]?.has(ds);
    const cls = ['kl-cal-day', note && 'has', ds === TODAY && 'today', (wd === 0 || wd === 6) && 'we'].filter(Boolean).join(' ');
    h += note
      ? `<button class="${cls}" data-d="${ds}" aria-label="${ds} 心得">${d}<i></i></button>`
      : `<span class="${cls}">${d}</span>`;
  }
  $('calGrid').innerHTML = h;
  hideCal();
}
function markDay(ds) {  // K 線上標出那一天（不在畫面上就把圖移過去）
  const i = idx.get(ds); if (i == null) return;
  let x = ts.timeToCoordinate(ds);
  if (x == null) {
    const r = ts.getVisibleLogicalRange(), w = r ? r.to - r.from : 126;
    ts.setVisibleLogicalRange({ from: i - w / 2, to: i + w / 2 }); x = ts.timeToCoordinate(ds);
  }
  if (x == null) return;
  const vl = $('vline'); vl.style.left = x + 'px'; vl.style.height = ($('chart').offsetHeight - ts.height()) + 'px'; vl.hidden = false;
  legend(i);
}
let calOn = null;
function showCal(btn) {
  calOn = btn; const ds = btn.dataset.d, pop = $('calPop');
  pop.innerHTML = ''; const b = document.createElement('b'); b.textContent = ds;
  const p = document.createElement('p'); p.textContent = NOTES[SYM].get(ds);
  pop.append(b, p); pop.hidden = false;
  // 放在那一格的下方；靠右的格子往左對齊，不超出卡片
  const card = pop.parentElement.getBoundingClientRect(), c = btn.getBoundingClientRect();
  pop.style.top = (c.bottom - card.top + 6) + 'px';
  pop.style.left = Math.max(8, Math.min(card.width - pop.offsetWidth - 8, c.left - card.left + c.width / 2 - pop.offsetWidth / 2)) + 'px';
  $('calGrid').querySelectorAll('.on').forEach(x => x.classList.remove('on')); btn.classList.add('on');
  markDay(ds);
}
function hideCal() {
  calOn = null; $('calPop').hidden = true; $('vline').hidden = true;
  $('calGrid').querySelectorAll('.on').forEach(x => x.classList.remove('on'));
  if (hover == null) legend(N - 1);
}
$('calGrid').addEventListener('mouseover', e => { const b = e.target.closest('.has'); if (b && b !== calOn) showCal(b); });
$('calGrid').addEventListener('mouseout', e => { const b = e.target.closest('.has'); if (b && !b.contains(e.relatedTarget)) hideCal(); });
$('calGrid').addEventListener('focusin', e => { const b = e.target.closest('.has'); if (b) showCal(b); });
$('calGrid').addEventListener('focusout', hideCal);
$('calGrid').addEventListener('click', e => { const b = e.target.closest('.has'); if (!b) return; e.stopPropagation(); b === calOn ? hideCal() : showCal(b); });
document.addEventListener('click', e => { if (calOn && !e.target.closest('.kl-cal')) hideCal(); });
$('calPrev').onclick = () => { CAL = CAL.m ? { y: CAL.y, m: CAL.m - 1 } : { y: CAL.y - 1, m: 11 }; calUI(); };
$('calNext').onclick = () => { CAL = CAL.m < 11 ? { y: CAL.y, m: CAL.m + 1 } : { y: CAL.y + 1, m: 0 }; calUI(); };

// 心得：圖下方一條細帶，有心得的日子放一個小點；游標移到帶子上會顯示最近那天的心得（手機點一下）
const tip = $('tip'), strip = $('notes');
let tipDot = null;
function showTip(dot) {
  if (tipDot === dot && !tip.hidden) return;
  strip.querySelectorAll('.on').forEach(x => x.classList.remove('on'));
  dot.classList.add('on'); tipDot = dot;
  const d = dot.dataset.d, note = NOTES[SYM]?.get(d), ev = EVENTS.get(d);
  tip.innerHTML = ''; const h = document.createElement('b'); h.textContent = d; tip.append(h);
  if (ev) { const p = document.createElement('p'); p.className = 'ev'; p.textContent = '備註：' + ev; tip.append(p); }
  if (note) { const p = document.createElement('p'); p.textContent = note; tip.append(p); }
  const x = parseFloat(dot.style.left), plotW = wrap.clientWidth - chart.priceScale('right').width();
  // 垂直虛線標出那一天
  const vl = $('vline'); vl.style.left = x + 'px'; vl.style.height = ($('chart').offsetHeight - ts.height()) + 'px'; vl.hidden = false;
  const i = idx.get(dot.dataset.d); if (i != null) legend(i);
  // 字卡放在那天的左邊或右邊（哪邊空間大放哪邊），不蓋住當天 K 棒和成交量
  const gap = Math.max(28, ts.options().barSpacing * 3), right = x < plotW / 2;
  const room = right ? plotW - x - gap - 8 : x - gap - 8;
  tip.style.maxWidth = Math.min(360, Math.max(140, room)) + 'px';
  tip.hidden = false;
  const w = tip.offsetWidth;
  tip.style.left = (right ? x + gap : x - gap - w) + 'px';
}
const hideTip = () => {
  tip.hidden = true; tipDot = null; $('vline').hidden = true;
  strip.querySelectorAll('.on').forEach(x => x.classList.remove('on'));
  if (hover == null) legend(N - 1);
};
function notesUI() {
  calUI();
  strip.innerHTML = ''; hideTip();
  markDates().forEach(d => {
    const note = NOTES[SYM]?.has(d), ev = EVENTS.has(d);
    const b = document.createElement('button');
    b.className = 'kl-dot'; b.dataset.d = d;
    b.setAttribute('aria-label', `${d} ${[ev && '備註', note && '心得'].filter(Boolean).join('、')}`);
    b.innerHTML = (note ? '<i class="n"></i>' : '') + (ev ? '<i class="e"></i>' : '');
    b.onfocus = () => showTip(b); b.onblur = hideTip;
    strip.append(b);
  });
  placeNotes();
}
function placeNotes() {
  const maxX = wrap.clientWidth - chart.priceScale('right').width();
  const sp = ts.options().barSpacing, size = Math.max(3, Math.min(6, sp * 0.75));  // 點的大小跟著 K 棒間距
  strip.style.setProperty('--dot', size + 'px');
  strip.querySelectorAll('.kl-dot').forEach(b => {
    const x = ts.timeToCoordinate(b.dataset.d), ok = x != null && x >= 0 && x <= maxX;
    b.hidden = !ok; if (ok) b.style.left = x + 'px';
  });
  if (!tip.hidden) hideTip();
}
// 找游標附近最近的一個點（不用剛好點中，小點也好操作）
function nearest(clientX) {
  const x = clientX - strip.getBoundingClientRect().left, reach = Math.max(8, ts.options().barSpacing);
  let best = null, dist = Infinity;
  strip.querySelectorAll('.kl-dot:not([hidden])').forEach(b => {
    const d = Math.abs(parseFloat(b.style.left) - x); if (d < dist) { dist = d; best = b; }
  });
  return dist <= reach ? best : null;
}
strip.addEventListener('mousemove', e => { const b = nearest(e.clientX); b ? showTip(b) : hideTip(); });
strip.addEventListener('mouseleave', hideTip);
strip.addEventListener('click', e => { const b = nearest(e.clientX); b && b !== tipDot ? showTip(b) : hideTip(); });
document.addEventListener('click', e => { if (!strip.contains(e.target)) hideTip(); });
ts.subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(placeNotes));
new ResizeObserver(() => requestAnimationFrame(placeNotes)).observe(wrap);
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
$('logQ').onclick = () => { S.log = !S.log; logUI(); save(); };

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
  if (!RAW[s] || s === SYM) return;
  loadData(s); S.tab = s; save(); header(); makeMain(); drawEmas(); linesUI(); hover = null; legend(N - 1); setRange(126); notesUI();
  history.replaceState(null, '', '#' + s.toLowerCase());
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => go(b.dataset.t));
$('tabs').addEventListener('keydown', e => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const k = SYMS.indexOf(SYM), n = SYMS[(k + (e.key === 'ArrowRight' ? 1 : SYMS.length - 1)) % SYMS.length];
  go(n); document.querySelector(`#tabs button[data-t=${n}]`).focus();
});
$('reset').onclick = () => {
  const lines = S.linesBy; S = DEF(); S.linesBy = lines; S.tab = SYM;
  segUI(); makeMain(); emaUI(); drawEmas(); linesUI(); $('upC').value = S.up; $('dnC').value = S.dn;
  volUI(); logUI(); legend(N - 1); setRange(126); save(); placeNotes();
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
