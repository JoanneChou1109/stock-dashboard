/* ===== 設定：換試算表時只要改這裡 ===== */
const SHEET_ID = '1s1N_mQGqkIhArLLO_GXtBzMkdoiGwGYSti-a6XL581Y';  // 公開小表（用 IMPORTRANGE 從私人主表帶入）
const SOURCES = {
  stats:  { sheet: 'Statistics', range: 'A1:Z',     extra: '',          local: 'data/statistics.csv' },
  finviz: { sheet: 'Finviz',     range: 'A1:E',     extra: '',          local: 'data/finviz.csv' },
  etf:    { sheet: 'ETF',        range: 'A1:L',     extra: '&headers=1', local: 'data/etf.csv' },
  notes:  { sheet: '心得',       range: 'A1:G',     extra: '&headers=1', local: 'data/notes.csv' },
  mr:     { sheet: 'Market Regime', range: 'A1:L', extra: '&headers=1', local: 'data/market_regime.csv' },
  cats:   { sheet: '備註紀錄',   range: 'A1:B',     extra: '&headers=1', local: 'data/catalysts.csv' },
  sectors:{ sheet: '漲跌幅 (%)', range: 'A1:AA100', extra: '&headers=1', local: 'data/sectors.csv' },
  etfAll: { sheet: 'ETF_一日排序', range: 'A1:L', extra: '&headers=1', local: 'data/etf_full.csv' },
};
/* ====================================== */

const liveUrl = s =>
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(s.sheet)}&range=${s.range}${s.extra}`;

function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const num = s => {
  if (s == null) return null;
  const t = String(s).replace(/[$,%\s]/g, '');
  if (t === '' || isNaN(+t)) return null;
  return +t;
};

async function fetchText(url, ms = 8000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const t = await r.text();
    if (/^\s*</.test(t)) throw new Error('not csv'); // 未公開時 Google 會回傳登入頁
    return t;
  } finally { clearTimeout(timer); }
}

// 讀試算表（失敗先重試一次，等久一點）；讀不到回傳 null
async function loadLive(key) {
  for (const ms of [8000, 15000]) {
    try { return parseCSV(await fetchText(liveUrl(SOURCES[key]), ms)); } catch (e) {}
  }
  return null;
}
async function loadLocal(key) {
  try { return parseCSV(await fetchText(SOURCES[key].local)); } catch (e) { return []; }
}
// 上次讀到的試算表資料存在瀏覽器裡，下次打開先秒開，再背景更新
const CACHE_KEY = 'stock-dashboard:cache';
const readCache = () => { try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch (e) { return {}; } };
const writeCache = c => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) {} };

/* ---------- 狀態 ---------- */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Statistics 分頁要讀的欄位（依標題名稱）；程式裡用這裡的位置編號，例如 STATS 列的 [7] 一定是 DXY
const STAT_COLS = ['', 'QQQ', 'SPY', 'IWM', 'RSP', 'MMFI', 'MMTH', 'DXY', 'GOLD', 'WTI',
  '10Y通膨預期', '實質利率', '2s10s', '高收益債利差', 'XLY/XLP', 'MMFD', 'MMTW', 'VIX'];
let STATS = [], FINVIZ = [], RANGE = 126, CUM_FROM = (() => { try { return localStorage.getItem('stock-dashboard:cum-from') || null; } catch { return null; } })();  // CUM_FROM：累積漲跌自選起始日（null＝跟著頂部區間）  // 頂部區間：交易日數（1M=21、3M=63、6M=126、1Y=252）
const charts = {};

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const md = d => d.slice(5).replace('-', '/');
const fmt = (v, dp = 2) => v == null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const sign = (v, dp = 2, suf = '') => (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v), dp) + suf;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const slice = arr => RANGE > 0 ? arr.slice(-RANGE) : arr;
const col = (rows, i) => rows.map(r => num(r[i]));

/* ---------- 重點數字 ---------- */
// 順序即顯示順序；i 是 STAT_COLS 裡的位置
const KPIS = [
  // 第一排
  { name: 'QQQ', i: 1, dp: 2, mode: 'pct' },
  { name: 'SPY', i: 2, dp: 2, mode: 'pct' },
  { name: 'IWM', i: 3, dp: 2, mode: 'pct' },
  { name: '高收益債利差', i: 13, dp: 2, mode: 'abs', unit: '%', invert: true },  // 利差擴大對股市不利：上升紅、下降綠
  // 第二排：市場廣度（漲幅用百分比：(今日-昨日)/昨日）
  { name: 'MMFD', i: 15, dp: 2, mode: 'pct', unit: '%' },
  { name: 'MMTW', i: 16, dp: 2, mode: 'pct', unit: '%' },
  { name: 'MMFI', i: 5, dp: 2, mode: 'pct', unit: '%' },
  { name: 'MMTH', i: 6, dp: 2, mode: 'pct', unit: '%' },
];
const SPARK_DAYS = 21;  // 卡片小折線圖：最近一個月（約 21 個交易日）
function lastTwo(k) {
  const out = [];
  for (let r = STATS.length - 1; r >= 0 && out.length < 2; r--) {
    const v = num(STATS[r][k.i]);
    if (v != null) out.push({ v, date: STATS[r][0] });
  }
  return out;
}

// 最近一個月的小折線圖（SVG）；空格跳過
function sparkline(k) {
  const vals = STATS.slice(-SPARK_DAYS).map(r => num(r[k.i])).filter(v => v != null);
  if (vals.length < 2) return '<span class="spark"></span>';
  const W = 100, H = 32, P = 2;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, j) => [
    (j / (vals.length - 1)) * W,
    P + (1 - (v - lo) / span) * (H - 2 * P),
  ]);
  const d = pts.map((p, j) => (j ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const [x, y] = pts[pts.length - 1];
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="${esc(k.name)} 近一個月走勢">
    <path d="${d}" vector-effect="non-scaling-stroke"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.2" vector-effect="non-scaling-stroke"/></svg>`;
}

// 上排：名稱｜數值；下排：近一個月折線圖｜漲跌（漲綠、跌紅，invert 的項目相反）
function renderKpis() {
  const latest = STATS.length ? STATS[STATS.length - 1][0] : '';
  document.getElementById('kpis').innerHTML = KPIS.map(k => {
    const [a, b] = lastTwo(k);
    if (!a) return `<div class="kpi"><div class="row"><span class="k">${esc(k.name)}</span><span class="v">—</span></div>
      <div class="hint">試算表還沒有資料</div></div>`;
    let d = '', cls = 'flat';
    if (b) {
      const ch = k.mode === 'pct' ? (a.v / b.v - 1) * 100 : a.v - b.v;
      const dir = Math.sign(Math.round(ch * 1000));
      const good = k.invert ? -dir : dir;
      cls = good > 0 ? 'up' : good < 0 ? 'down' : 'flat';
      d = `${dir > 0 ? '▲' : dir < 0 ? '▼' : '■'} ${sign(ch, 2, k.mode === 'pct' ? '%' : '')}`;
    }
    const stale = a.date !== latest ? `<span class="stale"> · ${md(a.date)}</span>` : '';
    return `<div class="kpi">
      <div class="row"><span class="k">${esc(k.name)}${stale}</span><span class="v">${fmt(a.v, k.dp)}${k.unit || ''}</span></div>
      <div class="row">${sparkline(k)}<span class="d ${cls}">${d}</span></div></div>`;
  }).join('');
}

/* ---------- 圖表共用 ---------- */
function baseOptions({ suffix = '', dp = 2, legend = false, zero = false } = {}) {
  const ink2 = css('--ink-2'), grid = css('--grid');
  return {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: legend, position: 'bottom', labels: { color: ink2, usePointStyle: true, pointStyle: 'line', boxWidth: 18, padding: 14 } },
      tooltip: {
        backgroundColor: css('--surface'), titleColor: css('--ink'), bodyColor: css('--ink'),
        borderColor: css('--axis'), borderWidth: 1, padding: 10, boxPadding: 4, usePointStyle: true,
        callbacks: { label: c => ` ${c.dataset.label}：${c.raw == null ? '—' : fmt(c.raw, dp) + suffix}` },
      },
    },
    scales: {
      x: { grid: { display: false }, border: { color: css('--axis') }, ticks: { color: ink2, maxTicksLimit: 6, maxRotation: 0 } },
      y: {
        grid: { color: c => zero && c.tick.value === 0 ? css('--axis') : grid },
        border: { display: false },
        ticks: { color: ink2, maxTicksLimit: 6, callback: v => fmt(v, Math.min(dp, 2)) + suffix },
      },
    },
  };
}

// 每張圖取消勾選的線，依圖和名稱記住；存在這個瀏覽器裡，重開網站也記得
const STORE_KEY = 'stock-dashboard:hidden';
const HIDDEN = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, new Set(v)]));
  } catch { return {}; }
})();
function saveHidden() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(Object.entries(HIDDEN).map(([k, v]) => [k, [...v]])))); } catch {}
}

function draw(id, config) {
  if (charts[id]) charts[id].destroy();
  const canvas = document.getElementById(id), lg = config.options?.plugins?.legend;
  const plot = canvas.parentElement;
  let box = plot.nextElementSibling?.dataset.auto ? plot.nextElementSibling : null;  // 只動程式自己產生的圖例
  if (lg?.display) {
    lg.display = false;  // 改用下方可勾選的 HTML 圖例
    const hid = HIDDEN[id] ||= new Set();
    config.data.datasets.forEach(d => { if (hid.has(d.label)) d.hidden = true; });
    if (!box) { box = document.createElement('div'); box.className = 'chk-legend'; box.dataset.auto = '1'; plot.after(box); }
    box.innerHTML = '';
    config.data.datasets.forEach((d, i) => {
      const color = Array.isArray(d.borderColor) || !d.borderColor ? d.backgroundColor : d.borderColor;
      const dashed = d.borderDash?.length;
      const lab = document.createElement('label'); lab.className = 'lg-item lg-toggle';
      lab.innerHTML = `<input type="checkbox" ${hid.has(d.label) ? '' : 'checked'}><i class="sw" style="border-top:2px ${dashed ? 'dashed' : 'solid'} ${Array.isArray(color) ? color[0] : color}"></i>${esc(d.label)}`;
      lab.querySelector('input').addEventListener('change', ev => {
        ev.target.checked ? hid.delete(d.label) : hid.add(d.label);
        saveHidden();
        charts[id].setDatasetVisibility(i, ev.target.checked); charts[id].update();
      });
      box.append(lab);
    });
  } else if (box) box.remove();
  captionTooltip(canvas, config);
  charts[id] = new Chart(canvas, config);
}

/* 說明不蓋在圖上：游標指到的數值改顯示在卡片標題右邊（沿用各圖原本的 tooltip 文字） */
function captionTooltip(canvas, config) {
  const tip = config.options?.plugins?.tooltip;
  if (!tip || tip.external) return;
  tip.enabled = false;
  const fig = canvas.closest('figure');
  const cap = fig?.querySelector(':scope > figcaption');
  if (!cap) return;  // QQQ 價格與偏離度圖：標題右邊已有自己的讀數
  const info = cap.querySelector('.cap-info') || cap.appendChild(Object.assign(document.createElement('span'), { className: 'cap-info' }));
  info.innerHTML = ''; info.style.minHeight = '';
  const lab = tip.callbacks?.label || (c => ` ${c.dataset.label}：${c.raw == null ? '—' : fmt(c.raw)}`);
  const item = (line, color) => {
    line = line.trim(); const k = line.indexOf('：');
    if (k < 0 || line.endsWith('—')) return '';
    return `<span class="ci"><i style="background:${color}"></i>${esc(line.slice(0, k))} <b>${esc(line.slice(k + 1))}</b></span>`;
  };
  // 沒指到時顯示最新一天，說明列一直有內容，高度不會忽大忽小；也記住最高的高度，避免卡片抖動
  let maxH = 0;
  const show = html => {
    info.innerHTML = html;
    const h = info.offsetHeight; if (h > maxH) { maxH = h; info.style.minHeight = h + 'px'; }
  };
  const latest = chart => {
    const n = chart.data.labels.length - 1;
    if (n < 0) return '';
    const items = chart.data.datasets.map((d, i) => chart.isDatasetVisible(i) ?
      item([].concat(lab({ dataset: d, raw: d.data[n], datasetIndex: i, dataIndex: n, chart })).join(' '), d.borderColor) : '').join('');
    return `<span class="cd">${esc(chart.data.labels[n])}</span>${items}`;
  };
  tip.external = ({ chart, tooltip }) => {
    if (!tooltip.opacity || !tooltip.body?.length) { show(latest(chart)); return; }
    const items = tooltip.body.map((b, i) => item(b.lines.join(' '), tooltip.labelColors[i]?.borderColor)).join('');
    show(`<span class="cd">${esc(tooltip.title?.[0] || '')}</span>${items}`);
  };
  config.plugins = [...(config.plugins || []), { id: 'capLatest', afterRender: ch => { if (!ch.tooltip?.getActiveElements().length) show(latest(ch)); } }];
}

function line(id, rows, series, opts = {}) {
  const colors = ['--s1', '--s2', '--s3', '--s4'].map(css);
  const datasets = series.map((s, n) => ({
    label: s.label, data: s.data, borderColor: s.color ? css(s.color) : colors[n], backgroundColor: s.color ? css(s.color) : colors[n],
    borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2,
    pointHoverBorderColor: css('--surface'), tension: 0.25, spanGaps: true,
    borderDash: s.dash ? [5, 4] : undefined,
  }));
  draw(id, { type: 'line', data: { labels: rows.map(r => md(r[0])), datasets },
    options: baseOptions({ ...opts, legend: series.length > 1 }) });
}

/* 雙軸折線圖：left 用左軸，right 用右軸 */
function dual(id, rows, left, right) {
  const o = baseOptions({ legend: true });
  const axis = (s, pos) => ({
    position: pos, beginAtZero: false, border: { display: false },
    grid: pos === 'left' ? o.scales.y.grid : { display: false },
    title: { display: true, text: s.title, color: css('--ink-2') },
    ticks: { color: css('--ink-2'), maxTicksLimit: 6, callback: s.tick },
  });
  o.scales.y = axis(left, 'left');
  o.scales.y1 = axis(right, 'right');
  o.plugins.tooltip.callbacks.label = c =>
    ` ${c.dataset.label}：${c.raw == null ? '—' : (c.dataset.yAxisID === 'y1' ? right : left).tip(c.raw)}`;
  const ds = (s, axisId, color) => ({
    label: s.label, data: col(rows, s.i), yAxisID: axisId, borderColor: color, backgroundColor: color,
    borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2,
    pointHoverBorderColor: css('--surface'), tension: 0.25, spanGaps: true,
  });
  draw(id, { type: 'line',
    data: { labels: rows.map(r => md(r[0])), datasets: [ds(left, 'y', css('--s1')), ds(right, 'y1', css('--s2'))] },
    options: o });
}

/* ---------- 各圖 ---------- */
function renderTimeCharts() {
  const rows = slice(STATS);
  if (!rows.length) return;

  const cumRows = CUM_FROM ? STATS.filter(r => r[0] >= CUM_FROM) : rows;
  const cum = i => {
    const vals = col(cumRows, i);
    const base = vals.find(v => v != null);
    return vals.map(v => v == null || !base ? null : (v / base - 1) * 100);
  };
  // 累積漲跌：可自選起始日；沒選就從頂部區間的第一天算
  const cf = document.getElementById('cum-from');
  cf.min = STATS[0][0]; cf.max = STATS[STATS.length - 1][0]; cf.value = cumRows[0]?.[0] || '';
  line('c-cum', cumRows, [
    { label: 'QQQ', data: cum(1) }, { label: 'SPY', data: cum(2) },
    { label: 'IWM', data: cum(3) }, { label: 'RSP', data: cum(4), dash: true },
  ], { suffix: '%', zero: true });

  // 左軸 %、右軸 QQQ 股價（$）
  const lineWithQqq = (id, series) => {
    const o = baseOptions({ suffix: '%', legend: true });
    o.scales.y1 = {
      position: 'right', beginAtZero: false, grace: '5%', grid: { display: false }, border: { display: false },
      title: { display: true, text: 'QQQ（$）', color: css('--ink-2') },
      ticks: { color: css('--ink-2'), maxTicksLimit: 6, callback: v => '$' + fmt(v, 0) },
    };
    o.plugins.tooltip.callbacks.label = c =>
      ` ${c.dataset.label}：${c.raw == null ? '—' : c.dataset.yAxisID === 'y1' ? '$' + fmt(c.raw) : fmt(c.raw) + '%'}`;
    const ds = (label, data, color, axis = 'y', extra = {}) => ({
      label, data, yAxisID: axis, borderColor: color, backgroundColor: color,
      borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2,
      pointHoverBorderColor: css('--surface'), tension: 0.25, spanGaps: true, ...extra,
    });
    draw(id, { type: 'line', data: { labels: rows.map(r => md(r[0])), datasets: [
      ...series.map(s => ds(s.label, s.data, css(s.color))),
      ds('QQQ', col(rows, 1), css('--ink'), 'y1', { order: -1 }),
    ] }, options: o });
  };

  // 順序 MMFD、MMTW、MMFI、MMTH；顏色固定跟著指標走。QQQ 用右軸（股價）
  lineWithQqq('c-breadth', [
    { label: 'MMFD', data: col(rows, 15), color: '--s3' },
    { label: 'MMTW', data: col(rows, 16), color: '--s4' },
    { label: 'MMFI', data: col(rows, 5), color: '--s1' },
    { label: 'MMTH', data: col(rows, 6), color: '--s2' },
  ]);
  dual('c-dxygold', rows,
    { label: 'DXY', i: 7, title: 'DXY', tick: v => fmt(v, 0), tip: v => fmt(v) },
    { label: '黃金', i: 8, title: '黃金（$）', tick: v => '$' + fmt(v, 0), tip: v => '$' + fmt(v, 1) });
  dual('c-hy2s10s', rows,
    { label: '高收益債利差', i: 13, title: '高收益債利差（%）', tick: v => fmt(v, 1) + '%', tip: v => fmt(v) + '%' },
    { label: '2s10s', i: 12, title: '2s10s（%）', tick: v => fmt(v, 2) + '%', tip: v => fmt(v) + '%' });
  dual('c-wti', rows,
    { label: 'WTI', i: 9, title: 'WTI（$）', tick: v => '$' + fmt(v, 0), tip: v => '$' + fmt(v) },
    { label: 'VIX', i: 17, title: 'VIX', tick: v => fmt(v, 0), tip: v => fmt(v) });
  lineWithQqq('c-infl', [
    { label: '10Y 通膨預期', data: col(rows, 10), color: '--s1' },
    { label: '實質利率', data: col(rows, 11), color: '--s2' },
  ]);
  dual('c-xlyxlp', rows,
    { label: 'XLY/XLP', i: 14, title: 'XLY/XLP', tick: v => fmt(v, 2), tip: v => fmt(v, 3) },
    { label: 'SPY', i: 2, title: 'SPY（$）', tick: v => '$' + fmt(v, 0), tip: v => '$' + fmt(v) });

  const fv = slice(FINVIZ);
  const fo = baseOptions({ dp: 0, legend: true });
  fo.scales.y.title = { display: true, text: '檔數', color: css('--ink-2') };
  fo.scales.y1 = {
    position: 'right', beginAtZero: false, grace: '8%', grid: { display: false }, border: { display: false },
    title: { display: true, text: '股價（$）', color: css('--ink-2') },
    ticks: { color: css('--ink-2'), maxTicksLimit: 6, callback: v => '$' + fmt(v, 0) },
  };
  fo.plugins.tooltip.callbacks.label = c =>
    ` ${c.dataset.label}：${c.raw == null ? '—' : c.dataset.yAxisID === 'y1' ? '$' + fmt(c.raw) : fmt(c.raw, 0) + ' 檔'}`;
  const priceLine = (label, i, color) => ({
    type: 'line', label, data: fv.map(r => num(r[i])), yAxisID: 'y1', order: 0,
    borderColor: color, backgroundColor: color, borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 4,
    pointHoverBorderWidth: 2, pointHoverBorderColor: css('--surface'), tension: 0.25, spanGaps: true,
  });
  draw('c-finviz', {
    type: 'bar',
    data: { labels: fv.map(r => md(r[0])), datasets: [
      { type: 'line', label: '篩選檔數', data: fv.map(r => num(r[1])), yAxisID: 'y', order: 1,
        borderColor: css('--ink-2'), backgroundColor: css('--ink-2'), borderWidth: 1.5, borderDash: [6, 4],
        pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2, pointHoverBorderColor: css('--surface'),
        tension: 0.25, spanGaps: true },
      priceLine('QQQ', 3, css('--s1')),
      priceLine('SPY', 2, css('--s2')),
    ] },
    options: fo,
  });
}

/* ---------- QQQ 價格與 10 EMA（Market Regime + 備註紀錄） ---------- */
let MR = [], CATS = [], PA_CAT = true;

const pct = v => v == null ? '—' : `<b style="color:var(${v >= 0 ? '--up' : '--down'})">${sign(v, 2, '%')}</b>`;
function paReadout(r) {
  const el = document.getElementById('pa-readout'), el2 = document.getElementById('dist-readout');
  if (!r) { el.textContent = el2.textContent = ''; return; }
  el.innerHTML = `${r.date}：收盤 <b>$${fmt(r.close)}</b> ｜ 10 EMA <span class="e">$${fmt(r.ema)}</span>` +
    (r.dist == null ? '' : ` ｜ 距 10 EMA ${pct(r.dist)}`);
  el2.innerHTML = `距 10 EMA ${pct(r.dist)} ｜ 距 20 EMA ${pct(r.d20)}` +
    (r.qHi == null ? '' : ` ｜ 四分位 ${sign(r.qHi, 2, '%')} / ${sign(r.qLo, 2, '%')}`);
}

// 偏離度圖上的事件：只畫淡淡的虛線
const catLinesPlugin = {
  id: 'catLines',
  beforeDatasetsDraw(chart, _a, opts) {
    if (!opts.show) return;
    const { ctx, chartArea: area, scales: { x } } = chart;
    ctx.save(); ctx.strokeStyle = css('--cat'); ctx.globalAlpha = 0.55; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    opts.items.forEach(it => { const px = x.getPixelForValue(it.index);
      ctx.beginPath(); ctx.moveTo(px, area.top); ctx.lineTo(px, area.bottom); ctx.stroke(); });
    ctx.restore();
  },
};

function renderDist(rows, items) {
  const o = baseOptions({ suffix: '%', zero: true });
  o.scales.x.ticks.maxTicksLimit = document.getElementById('c-pa').parentElement.clientWidth < 520 ? 4 : 8;
  o.plugins.tooltip.callbacks = {
    title: c => rows[c[0].dataIndex].date,
    label: c => ` ${c.dataset.label}：${sign(c.raw, 2, '%')}`,
  };
  o.onHover = (_e, els) => paReadout(els.length ? rows[els[0].index] : rows[rows.length - 1]);
  const ink = css('--ink'), q = css('--ink-2');
  const base = { borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2,
    pointHoverBorderColor: css('--surface'), tension: 0.3, spanGaps: true };
  const datasets = [
    { ...base, label: '距 10 EMA', data: rows.map(r => r.dist), borderColor: ink, backgroundColor: ink,
      hidden: !document.getElementById('pa-d10').checked,
      fill: { target: { value: 0 }, above: css('--fill-up'), below: css('--fill-down') } },
  ];
  if (document.getElementById('pa-d20').checked) datasets.push({ ...base, label: '距 20 EMA', data: rows.map(r => r.d20), borderColor: css('--s1'), backgroundColor: css('--s1'), fill: false });
  if (document.getElementById('pa-q').checked) {
    const qd = (label, key) => ({ ...base, label, data: rows.map(r => r[key]), borderColor: q, backgroundColor: q,
      borderWidth: 1.5, borderDash: [6, 4], tension: 0, pointHoverRadius: 0, fill: false });
    datasets.push(qd('上四分位', 'qHi'), qd('下四分位', 'qLo'));
  }
  draw('c-dist', { type: 'line', data: { labels: rows.map(r => md(r.date)), datasets }, options: o });
  document.getElementById('c-dist').onmouseleave = () => paReadout(rows[rows.length - 1]);
}

// 事件：畫成橫軸上的圓點（同一天多個事件合成一點），游標移到點上才顯示內容
const catalystPlugin = {
  id: 'catalysts',
  afterEvent(chart, args, opts) {
    if (!opts.show || !opts.items.length) return;
    const e = args.event, { chartArea: area, scales: { x } } = chart;
    let hit = null;
    if (e.type !== 'mouseout' && Math.abs(e.y - area.bottom) <= 12) {
      let best = 9;
      for (const g of catGroups(opts.items)) {
        const d = Math.abs(x.getPixelForValue(g.index) - e.x);
        if (d < best) { best = d; hit = g.index; }
      }
    }
    if (hit !== chart.$catHover) { chart.$catHover = hit; args.changed = true; }
  },
  afterDatasetsDraw(chart, _args, opts) {
    if (!opts.show || !opts.items.length) return;
    const { ctx, chartArea: area, scales: { x } } = chart;
    const color = css('--cat'), bg = css('--cat-bg'), ink = css('--ink');
    const groups = catGroups(opts.items);
    ctx.save();
    groups.forEach(g => {
      const px = x.getPixelForValue(g.index), on = chart.$catHover === g.index;
      ctx.fillStyle = color; ctx.strokeStyle = css('--surface'); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, area.bottom, on ? 6 : 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
    const g = groups.find(g => g.index === chart.$catHover);
    if (g) {
      const px = x.getPixelForValue(g.index);
      // 虛線往上指到那一天
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.globalAlpha = 0.7;
      ctx.beginPath(); ctx.moveTo(px, area.top); ctx.lineTo(px, area.bottom - 7); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      // 內容框：放在點的正上方
      ctx.font = '600 12px ' + Chart.defaults.font.family;
      const lines = [g.date, ...g.labels], LH = 17, PX = 9, PY = 6;
      const w = Math.min(280, Math.max(...lines.map(t => ctx.measureText(t).width)) + PX * 2);
      const h = lines.length * LH + PY * 2;
      const left = Math.max(area.left, Math.min(px - w / 2, area.right - w)), top = area.bottom - 12 - h;
      ctx.fillStyle = bg; ctx.strokeStyle = color; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(left, top, w, h, 6); ctx.fill(); ctx.stroke();
      ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      lines.forEach((t, k) => {
        ctx.fillStyle = k ? ink : css('--ink-2');
        ctx.font = (k ? '600 ' : '400 ') + '12px ' + Chart.defaults.font.family;
        ctx.fillText(t, left + PX, top + PY + LH * k + LH / 2, w - PX * 2);
      });
    }
    ctx.restore();
  },
};
function catGroups(items) {
  const m = new Map();
  items.forEach(it => {
    const g = m.get(it.index) || { index: it.index, date: it.date, labels: [] };
    g.labels.push(it.label); m.set(it.index, g);
  });
  return [...m.values()];
}

function renderPA() {
  if (!MR.length) return;
  PA_CAT = document.getElementById('pa-cat').checked;
  const rows = MR.slice(-RANGE);
  const first = rows[0].date, last = rows[rows.length - 1].date;
  const byDate = new Map(rows.map((r, i) => [r.date, i]));
  // 事件日若不是交易日，對到之後最近的交易日
  const items = CATS.filter(c => c.date >= first && c.date <= last).map(c => {
    let i = byDate.get(c.date);
    if (i == null) i = rows.findIndex(r => r.date >= c.date);
    return i < 0 ? null : { index: i, close: rows[i].close, label: c.label, date: c.date };
  }).filter(Boolean).sort((a, b) => a.index - b.index);
  const evAt = new Map();
  items.forEach(it => evAt.set(it.index, [...(evAt.get(it.index) || []), it.label]));

  const narrow = document.getElementById('c-pa').parentElement.clientWidth < 520;
  const o = baseOptions({ dp: 2 });
  o.layout = { padding: { top: 4, bottom: 0 } };
  o.scales.y.beginAtZero = false;
  o.scales.y.grace = '4%';
  o.scales.y.ticks.callback = v => '$' + fmt(v, 0);
  o.scales.x.ticks.maxTicksLimit = document.getElementById('c-pa').parentElement.clientWidth < 520 ? 4 : 8;
  o.plugins.catalysts = { show: PA_CAT, items };
  o.plugins.tooltip.callbacks = {
    title: c => rows[c[0].dataIndex].date,
    label: c => ` ${c.dataset.label}：$${fmt(c.raw)}`,
    afterBody: c => {
      const r = rows[c[0].dataIndex], ev = evAt.get(c[0].dataIndex);
      const out = r.dist == null ? [] : [`距 10 EMA：${sign(r.dist, 2, '%')}`];
      if (PA_CAT && ev) out.push(...ev.map(e => `事件：${e}`));
      return out;
    },
  };
  o.onHover = (_e, els) => {
    paReadout(els.length ? rows[els[0].index] : rows[rows.length - 1]);
    const ev = els.length && PA_CAT ? evAt.get(els[0].index) : null;
    if (ev) document.getElementById('pa-readout').insertAdjacentHTML('beforeend', ` ｜ 事件：<span class="ev">${ev.map(esc).join('、')}</span>`);
  };
  const ink = css('--ink'), ema = css('--ema');
  const showClose = document.getElementById('pa-close').checked, showEma = document.getElementById('pa-ema').checked;
  draw('c-pa', {
    type: 'line',
    data: {
      labels: rows.map(r => md(r.date)),
      datasets: [
        { label: '收盤', data: rows.map(r => r.close), borderColor: ink, backgroundColor: ink, borderWidth: 1.5,
          pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2, pointHoverBorderColor: css('--surface'),
          tension: 0.3, order: 0, hidden: !showClose,
          fill: showClose && showEma ? { target: 1, above: css('--fill-up'), below: css('--fill-down') } : false },
        { label: '10 EMA', data: rows.map(r => r.ema), borderColor: ema, backgroundColor: ema, borderWidth: 1.5,
          pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2, pointHoverBorderColor: css('--surface'),
          tension: 0.3, order: 1, fill: false, hidden: !showEma },
      ],
    },
    options: o,
    plugins: [catalystPlugin],
  });
  document.getElementById('c-pa').onmouseleave = () => paReadout(rows[rows.length - 1]);
  renderDist(rows, items);
  paReadout(rows[rows.length - 1]);
}

/* ---------- 類股漲跌幅（漲跌幅 (%) 分頁） ---------- */
// 漲跌幅排行：股票（大類、小類）＋ ETF（主類＝ETF 分頁的 11 檔、完整＝ETF_一日排序 分頁）
let SEC = { big: [], small: [], etf: [], etfAll: [] }, SEC_LEVEL = 'big', SEC_P = 'd';
const SEC_LABEL = { d: '一日', w: '一週', m: '一個月', q: '三個月', h: '六個月' };
const LEVEL_LABEL = { big: '大類', small: '小類', industry: '官方產業', etf: 'ETF 主類', etfAll: 'ETF 完整' };
const isEtf = lv => lv === 'etf' || lv === 'etfAll';
// ETF 柱子顏色依利率屬性（固定對應，不隨排序改變）
const GROUP_COLOR = { '降息受惠': '--s3', '升息受惠': '--neg', '防禦': '--s1', '中性／循環': '--neutral' };  // 綠、紅、藍、灰
const GROUP = { 'Rate Cuts Beneficiary': '降息受惠', 'Rate Hikes Beneficiary': '升息受惠', 'Defensive': '防禦', 'Neutral / Cyclical': '中性／循環' };

// ETF 分頁格式：A 大類、B 小類、C 代號、H 一天、I 一週、J 一個月、K 三個月、L 六個月
// 同一代號出現兩次時，留有中文分類名稱（不是「ETF」）的那一列
function parseEtfRows(rows) {
  const map = new Map();
  rows.slice(1).forEach(r => {
    const t = (r[2] || '').trim().replace(/^[A-Z]+:/, ''); if (!t) return;  // 去掉交易所前綴，例如 BATS:NOBL → NOBL
    const cat = (r[0] || '').trim();
    if (map.has(t) && cat === 'ETF') return;
    map.set(t, { name: t, cat: cat === 'ETF' ? '' : cat, group: GROUP[(r[1] || '').trim()] || (r[1] || '').trim(),
      d: num(r[7]), w: num(r[8]), m: num(r[9]), q: num(r[10]), h: num(r[11]) });
  });
  return [...map.values()];
}

function parseSectors(rows) {
  const body = rows.slice(1);
  // 大類：A 名稱、B 一週、C 一個月、D 一日
  SEC.big = body.filter(r => (r[0] || '').trim())
    .map(r => ({ name: r[0].trim(), w: num(r[1]), m: num(r[2]), d: num(r[3]) }));
  // 小類：T/U 一日、W/X 一週、Z/AA 一個月，三張各自排序的表，用名稱對起來
  const map = new Map();
  const put = (ni, vi, key) => body.forEach(r => {
    const n = (r[ni] || '').trim(); if (!n) return;
    if (!map.has(n)) map.set(n, { name: n, d: null, w: null, m: null });
    map.get(n)[key] = num(r[vi]);
  });
  put(19, 20, 'd'); put(22, 23, 'w'); put(25, 26, 'm');
  SEC.small = [...map.values()];
}

/* ---------- 族群輪動熱力圖（data/heatmap.json，GitHub 每天自動更新） ---------- */
// 每格＝族群強弱名次（1 = 最強），依成分股 RS 分數的中位數排名；ETF 每列一檔，依 RS 分數排名
// RS 分數（1–99）：近 3 個月報酬 40%、6／9／12 個月各 20%，在全市場股票裡的百分位
let HM, HM_U = 'w', HM_SORT = 'rank';
let HM_COL = null;        // 點日期欄排序：選中的日期（null = 最新一期）
let HM_KEEP_SCROLL = null; // 依日期排序後，維持原本的左右捲動位置
const HM_OPEN = new Set();  // 展開成分股的族群
const HM_COUNTS = { d: [20, 40, 60], w: [13, 26, 52], m: [6, 12, 24] };
const HM_N = { d: 40, w: 26, m: 12 };
const HM_UNIT = { d: '日', w: '週', m: '個月' };
const HM_DELTA = { d: 5, w: 4, m: 3 };  // 最右欄：幾期前到現在的名次變化

async function loadHeatmap() {
  try { HM = await (await fetch('data/heatmap.json', { cache: 'no-store' })).json(); } catch (e) { HM = null; }
  if (HM && !HM.big) HM = null;  // 舊格式
  renderSectors();
}

// 目前層級的列：[{ name, sub, group, n, rank:[], rs:[], members:[代號] }]
function hmRows(from) {
  const src = { big: HM.big, small: HM.small, industry: HM.industry || {}, etf: HM.etfRank, etfAll: HM.etfAllRank }[SEC_LEVEL];
  const members = {};
  HM.stocks.forEach(([big, small, t]) => (members[SEC_LEVEL === 'big' ? big : small] ||= []).push(t));
  const etfInfo = {};
  (SEC_LEVEL === 'etf' ? HM.etf : HM.etfAll).forEach(([g, cat, t]) => etfInfo[t] = { g, cat });
  return Object.entries(src).map(([name, v]) => ({
    name, n: v.n,
    sub: isEtf(SEC_LEVEL) ? (etfInfo[name]?.cat || '') : (v.big || ''),
    group: isEtf(SEC_LEVEL) ? (GROUP[etfInfo[name]?.g] || etfInfo[name]?.g || '') : (v.big || ''),
    rank: v.rank[HM_U].slice(from), rs: v.rs[HM_U].slice(from),
    members: isEtf(SEC_LEVEL) ? [] : SEC_LEVEL === 'industry' ? (v.m || []) : (members[name] || []),
  }));
}

// t：0 = 最強、1 = 最弱；中間淡
function hmShade(t) {
  if (t == null) return '';
  const d = Math.abs(t - 0.5) * 2, pct = Math.round(Math.pow(d, 0.9) * 78);
  return `background:color-mix(in srgb, var(${t < 0.5 ? '--hm-up' : '--hm-down'}) ${pct}%, var(--surface));` + (pct > 52 ? 'color:#fff;' : '');
}

function hmControls() {
  const cnt = document.getElementById('hm-count');
  cnt.innerHTML = HM_COUNTS[HM_U].map(n => `<button data-n="${n}" class="${n === HM_N[HM_U] ? 'on' : ''}">${n} ${HM_UNIT[HM_U]}</button>`).join('');
  const colLabel = HM_COL && (HM_U === 'm' ? HM_COL.slice(2, 7).replace('-', '/') : md(HM_COL));
  const sorts = [...(HM_COL ? [['col', `依 ${colLabel} 名次`]] : []), ['rank', '依目前名次'], ['delta', `依 ${HM_DELTA[HM_U]} ${HM_UNIT[HM_U]}進步`], ['name', '依名稱']];
  if (SEC_LEVEL === 'small') sorts.push(['group', '依大類分組']);
  if (SEC_LEVEL === 'industry') sorts.push(['group', '依產業大類分組']);
  if (isEtf(SEC_LEVEL)) sorts.push(['group', '依利率屬性']);
  if (HM_COL && HM_SORT === 'rank') HM_SORT = 'col';
  if (!sorts.some(([k]) => k === HM_SORT)) HM_SORT = 'rank';
  document.getElementById('hm-sort').innerHTML = sorts.map(([k, l]) => `<button data-s="${k}" class="${k === HM_SORT ? 'on' : ''}">${l}</button>`).join('');
  document.querySelectorAll('#hm-unit button').forEach(b => b.classList.toggle('on', b.dataset.u === HM_U));
  cnt.querySelectorAll('button').forEach(b => b.onclick = () => { HM_N[HM_U] = +b.dataset.n; renderSectors(); });
  document.querySelectorAll('#hm-sort button').forEach(b => b.onclick = () => {
    HM_SORT = b.dataset.s;
    if (HM_SORT !== 'col' && HM_SORT !== 'group') HM_COL = null;  // 改回其他排序就取消日期
    renderSectors();
  });
}

function renderSectors() {
  // 還沒有官方產業資料就先不顯示那個按鈕
  const hasInd = !!(HM && HM.industry && Object.keys(HM.industry).length);
  const indBtn = document.querySelector('#sec-levels [data-level=industry]');
  if (indBtn) indBtn.hidden = !hasInd;
  if (SEC_LEVEL === 'industry' && !hasInd) SEC_LEVEL = 'big';
  document.querySelectorAll('#sec-levels [data-level]').forEach(b => b.classList.toggle('on', b.dataset.level === SEC_LEVEL));
  hmControls();
  const box = document.getElementById('hm'), note = document.getElementById('hm-note');
  if (!HM) { box.innerHTML = `<p class="muted">${HM === undefined ? '讀取中…' : '熱力圖資料還沒準備好。'}</p>`; note.textContent = ''; return; }
  if (!HM.dates[HM_U]) HM_U = 'w';  // 舊資料沒有月
  const all = HM.dates[HM_U], from = Math.max(0, all.length - HM_N[HM_U]);
  const dates = all.slice(from), L = dates.length, K = HM_DELTA[HM_U];
  const rows = hmRows(from).filter(r => r.rank.some(v => v != null));
  // 每一期有名次的族群數（決定顏色深淺）
  const counts = dates.map((_, j) => rows.filter(r => r.rank[j] != null).length);
  const delta = (arr) => arr[L - 1] == null || arr[L - 1 - K] == null ? null : arr[L - 1 - K] - arr[L - 1];
  // 排序依據的那一欄：點過日期就用那天，否則用最新一期
  let ci = HM_COL ? dates.indexOf(HM_COL) : L - 1;
  if (ci < 0) { HM_COL = null; ci = L - 1; if (HM_SORT === 'col') HM_SORT = 'rank'; }
  rows.forEach(r => { r.now = r.rank[ci]; r.delta = delta(r.rank); });

  const byRank = (a, b) => (a.now ?? 1e9) - (b.now ?? 1e9);
  if (HM_SORT === 'rank' || HM_SORT === 'col') rows.sort(byRank);
  else if (HM_SORT === 'delta') rows.sort((a, b) => (b.delta ?? -1e9) - (a.delta ?? -1e9) || byRank(a, b));
  else if (HM_SORT === 'name') rows.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  else {  // 分組：組依組內最佳名次排
    const gm = new Map(); rows.sort(byRank).forEach(r => (gm.get(r.group) || gm.set(r.group, []).get(r.group)).push(r));
    rows.length = 0; [...gm.entries()].forEach(([g, rs]) => { rs[0].head = g || '其他'; rows.push(...rs); });
  }

  const label = d => HM_U === 'm' ? d.slice(2, 7).replace('-', '/') : md(d);
  const every = Math.ceil(L / (box.clientWidth < 600 ? 6 : 13));
  const U = HM_UNIT[HM_U], U1 = { d: '日', w: '週', m: '月' }[HM_U];
  const canOpen = !isEtf(SEC_LEVEL);
  // 三角形一欄、數字一欄，每列寬度一樣，三角形才會對齊
  const arrow = v => v == null ? '' : `<span class="dl ${v > 0 ? 'hm-up' : v < 0 ? 'hm-down' : 'muted'}"><i>${v > 0 ? '▲' : v < 0 ? '▼' : ''}</i><b>${v ? Math.abs(v) : '—'}</b></span>`;
  const rankCell = (r, j) => {
    const v = r.rank[j], t = v == null || counts[j] < 2 ? null : (v - 1) / (counts[j] - 1);
    const tip = v == null ? `${r.name} · ${dates[j]}：無法排名（有 RS 分數的成分股不足 3 檔）`
      : `${r.name} · ${dates[j]}：第 ${v} 名／${counts[j]}，RS 中位數 ${r.rs[j]}`;
    return `<td class="c${v == null ? ' na' : ''}${HM_COL && j === ci ? ' sel' : ''}" style="${hmShade(t)}" title="${esc(tip)}">${v ?? ''}</td>`;
  };
  const rsCell = (t, v, d, j) => `<td class="c${v == null ? ' na' : ''}${HM_COL && j === ci ? ' sel' : ''}" style="${v == null ? '' : hmShade((99 - v) / 98)}" title="${esc(`${t} · ${d}：RS ${v ?? '—'}`)}">${v ?? ''}</td>`;

  let html = `<table class="hm"><thead><tr><th class="nm">${isEtf(SEC_LEVEL) ? 'ETF' : LEVEL_LABEL[SEC_LEVEL]}</th>` +
    dates.map((d, j) => {
      const sel = HM_COL && j === ci;
      return `<th class="dt${sel ? ' sel' : ''}" data-d="${d}" title="${d}：點一下，依這${U1}的名次排序${sel ? '（再點一次取消）' : ''}">${sel || (L - 1 - j) % every === 0 ? label(d) : ''}</th>`;
    }).join('') +
    `<th class="cum">${K} ${U}</th></tr></thead><tbody>`;
  rows.forEach(r => {
    if (r.head) html += `<tr class="gh"><td colspan="${L + 2}"><span>${esc(r.head)}</span></td></tr>`;
    const open = HM_OPEN.has(SEC_LEVEL + ':' + r.name);
    const nm = canOpen
      ? `<button class="hm-name" data-k="${esc(r.name)}" aria-expanded="${open}"><span class="tw">${open ? '▾' : '▸'}</span>${esc(r.name)}<span class="cnt">${r.n}</span></button>`
      : `<span class="hm-name">${esc(r.name)}${r.sub ? `<span class="cnt">${esc(r.sub)}</span>` : ''}</span>`;
    const tkAttr = canOpen ? '' : ` data-tk="${esc(r.name)}" data-sub="${esc([r.sub, r.group].filter(Boolean).join(' · '))}"`;
    html += `<tr><td class="nm"${tkAttr}>${nm}</td>${dates.map((_, j) => rankCell(r, j)).join('')}<td class="cum">${arrow(r.delta)}</td></tr>`;
    if (open) {
      r.members.map(t => ({ t, v: (HM.rs[t]?.[HM_U] || []).slice(from) })).filter(x => x.v.some(v => v != null))
        .sort((a, b) => (b.v[ci] ?? -1) - (a.v[ci] ?? -1))
        .forEach(({ t, v }) => {
          const dv = v[L - 1] == null || v[L - 1 - K] == null ? null : v[L - 1] - v[L - 1 - K];
          html += `<tr class="mem"><td class="nm" data-tk="${esc(t)}" data-sub="${esc(r.name)}"><span class="hm-name">${esc(t)}</span></td>${v.map((x, j) => rsCell(t, x, dates[j], j)).join('')}<td class="cum">${arrow(dv)}</td></tr>`;
        });
    }
  });
  hideTickerPop();
  box.innerHTML = html + '</tbody></table>';
  box.querySelectorAll('button.hm-name').forEach(b => b.onclick = () => {
    const k = SEC_LEVEL + ':' + b.dataset.k;
    const wasOpen = HM_OPEN.has(k);
    HM_OPEN.clear();
    if (!wasOpen) HM_OPEN.add(k);
    renderSectors();
  });
  box.querySelectorAll('th.dt').forEach(th => th.onclick = () => {
    HM_KEEP_SCROLL = box.scrollLeft;
    if (HM_COL === th.dataset.d) { HM_COL = null; HM_SORT = 'rank'; }
    else { HM_COL = th.dataset.d; HM_SORT = 'col'; }
    renderSectors();
  });
  if (HM_KEEP_SCROLL != null) { box.scrollLeft = HM_KEEP_SCROLL; HM_KEEP_SCROLL = null; }
  else box.scrollLeft = box.scrollWidth;  // 預設看最新的一期
  document.getElementById('hm-sub').textContent = `資料到 ${HM._updated}`;
  note.textContent = (canOpen
    ? `每格＝該${U1}最後一個交易日的族群強弱名次（1 = 最強），依成分股 RS 分數的中位數排名；灰色斜線＝有 RS 分數的成分股不足 3 檔，無法排名。點族群名稱可展開成分股，成分股的格子是 RS 分數（1–99）。`
    : `每格＝該${U1}最後一個交易日，這檔 ETF 在清單裡的 RS 名次（1 = 最強）。`) +
    `RS 分數：近 3 個月報酬佔 40%、6／9／12 個月各佔 20%，在全市場 ${HM.base ? HM.base.toLocaleString() + ' 檔' : ''}股票（市值 10 億美元以上、股價 10 元以上、均量 20 萬股以上，加上自訂清單）裡的百分位。` +
    (SEC_LEVEL === 'industry' ? '官方產業依 Nasdaq 的產業分類，成分股不足 3 檔的產業不列。' : '') +
    (HM.pending ? `（全市場股價還在分批下載，尚缺 ${HM.pending} 檔，這幾天名次可能小幅變動。）` : '') +
    `最右欄＝${K} ${U}前到現在的名次變化（▲ 進步）。`;
}

/* ---------- 熱力圖代號預覽：游標停在 ticker 名稱上，顯示過去六個月美國線 ---------- */
const FINMIND_API = 'https://api.finmindtrade.com/api/v4/data';
const TK_STORE_KEY = 'stock-dashboard:tk-ohlc';
const TK_TTL = 30 * 60 * 1000, TK_MAX_CACHE = 80;
const TK_MEM = (() => { try { return JSON.parse(localStorage.getItem(TK_STORE_KEY)) || {}; } catch { return {}; } })();
const TK_INFLIGHT = new Map();
let tkPop = null, tkTimer = null, tkHideTimer = null, tkActive = null, tkCell = null;

function saveTkCache() {
  try {
    const entries = Object.entries(TK_MEM).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, TK_MAX_CACHE);
    const trimmed = Object.fromEntries(entries);
    Object.keys(TK_MEM).forEach(k => { if (!(k in trimmed)) delete TK_MEM[k]; });
    localStorage.setItem(TK_STORE_KEY, JSON.stringify(trimmed));
  } catch {}
}

function tkFresh(rec) {
  if (!rec?.bars?.length) return false;
  if (Date.now() - (rec.at || 0) < TK_TTL) return true;
  return !!(HM?._updated && rec.bars[rec.bars.length - 1][0] >= HM._updated);
}

async function getTickerBars(sym) {
  if (tkFresh(TK_MEM[sym])) { TK_MEM[sym].at = Date.now(); return TK_MEM[sym].bars; }
  if (TK_INFLIGHT.has(sym)) return TK_INFLIGHT.get(sym);
  const p = (async () => {
    const ref = HM?._updated || new Date().toISOString().slice(0, 10);
    const [ry, rm] = ref.split('-').map(Number);
    const sd = new Date(Date.UTC(ry, rm - 1 - 7, 1)).toISOString().slice(0, 10);
    const apiSym = sym.replace(/\./g, '-');  // BRK.B → BRK-B
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    let j;
    try {
      const url = `${FINMIND_API}?${new URLSearchParams({ dataset: 'USStockPrice', data_id: apiSym, start_date: sd })}`;
      j = await (await fetch(url, { signal: ctl.signal })).json();
    } finally { clearTimeout(t); }
    if (j.status === 402) throw new Error('FinMind 這小時免費額度已滿，稍後再試');
    if (j.status !== 200) throw new Error(j.msg || '讀取價格失敗');
    const all = (j.data || [])
      .filter(r => r.Open > 0 && r.High > 0 && r.Low > 0 && r.Close > 0 && DATE_RE.test(r.date))
      .map(r => [r.date, +r.Open.toFixed(2), +r.High.toFixed(2), +r.Low.toFixed(2), +r.Close.toFixed(2)])
      .sort((a, b) => a[0] < b[0] ? -1 : 1);
    if (!all.length) return [];
    const [ey, em, ed] = all[all.length - 1][0].split('-').map(Number);
    const cut = new Date(Date.UTC(ey, em - 1 - 6, ed)).toISOString().slice(0, 10);
    const bars = all.filter(b => b[0] >= cut);
    TK_MEM[sym] = { at: Date.now(), bars };
    saveTkCache();
    return bars;
  })().finally(() => TK_INFLIGHT.delete(sym));
  TK_INFLIGHT.set(sym, p);
  return p;
}

function klineBarColors() {
  let up = '#1565c0', dn = '#c2185b';
  try {
    const K = JSON.parse(localStorage.getItem('stock-dashboard:kline'));
    if (K?.up) up = K.up;
    if (K?.dn) dn = K.dn;
  } catch {}
  const isDark = document.documentElement.dataset.theme === 'dark' ||
    (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  if (isDark) {
    if (up === '#1565c0') up = '#4db8ff';
    if (dn === '#c2185b') dn = '#ff5c8a';
  }
  return [up, dn];
}

function niceStep(range, target = 4) {
  if (!(range > 0)) return 1;
  const rough = range / target, pow = Math.pow(10, Math.floor(Math.log10(rough))), f = rough / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
}

function drawOhlcBars(canvas, bars, qqqBars = []) {
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(260, Math.round(rect.width)), H = Math.max(160, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const font = '11px ' + (Chart.defaults.font.family || 'system-ui, sans-serif');
  ctx.font = font;
  const ink2 = css('--ink-2'), grid = css('--grid'), axis = css('--axis');
  let lo = Infinity, hi = -Infinity;
  bars.forEach(b => { if (b[3] < lo) lo = b[3]; if (b[2] > hi) hi = b[2]; });
  const span = (hi - lo) || (hi * 0.04) || 1;
  const step = niceStep(span, 4);
  const dp = step >= 1 && Number.isInteger(step) ? 0 : Math.round(step * 10) === step * 10 ? 1 : 2;
  const pad = span * 0.06, yMin = lo - pad, yMax = hi + pad;

  const ticks = [];
  let maxW = 0;
  for (let v = Math.ceil(yMin / step) * step; v <= yMax + step * 1e-6; v += step) {
    const val = +v.toFixed(4), txt = '$' + fmt(val, dp);
    ticks.push([val, txt]);
    maxW = Math.max(maxW, ctx.measureText(txt).width);
  }
  const axisW = Math.max(40, Math.ceil(maxW) + 10);
  const plotL = 2, plotR = W - axisW, plotW = plotR - plotL;
  const plotT = 6, plotB = H - 20, plotH = plotB - plotT;
  const yOf = v => plotT + (1 - (v - yMin) / (yMax - yMin)) * plotH;

  // 水平格線與右側價格刻度
  ctx.lineWidth = 1;
  ticks.forEach(([val, txt]) => {
    const y = Math.round(yOf(val)) + 0.5;
    if (y < plotT + 4 || y > plotB - 4) return;
    ctx.strokeStyle = grid;
    ctx.beginPath(); ctx.moveTo(plotL, y); ctx.lineTo(plotR, y); ctx.stroke();
    ctx.fillStyle = ink2; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(txt, plotR + 6, y);
  });

  // 底部時間軸與月份刻度
  ctx.strokeStyle = axis;
  ctx.beginPath(); ctx.moveTo(plotL, Math.round(plotB) + 0.5); ctx.lineTo(plotR, Math.round(plotB) + 0.5); ctx.stroke();
  const sp = plotW / bars.length;
  const xOf = i => plotL + (i + 0.5) * sp;
  ctx.fillStyle = ink2; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  let lastX = -999;
  bars.forEach((b, i) => {
    if (i > 0 && b[0].slice(0, 7) !== bars[i - 1][0].slice(0, 7)) {
      const x = xOf(i);
      if (x >= plotL + 18 && x <= plotR - 18 && x - lastX >= 42) {
        ctx.fillText(md(b[0]), x, plotB + 5);
        lastX = x;
      }
    }
  });
  if (lastX < 0 && bars.length) {
    ctx.textAlign = 'left'; ctx.fillText(md(bars[0][0]), plotL, plotB + 5);
    if (bars.length > 1) { ctx.textAlign = 'right'; ctx.fillText(md(bars[bars.length - 1][0]), plotR, plotB + 5); }
  }

  // 美國線（OHLC Bar）：直線最高～最低、左橫開盤、右橫收盤；顏色與 K 線圖分頁同步
  const [upColor, dnColor] = klineBarColors();
  const half = Math.max(1.1, Math.min(sp * 0.42, 5.5));
  ctx.lineWidth = sp < 3.6 ? 1.3 : 1.5;
  ctx.lineCap = 'butt';
  for (const dir of [true, false]) {
    ctx.strokeStyle = dir ? upColor : dnColor;
    ctx.beginPath();
    for (let i = 0; i < bars.length; i++) {
      const [, o, h, l, c] = bars[i];
      if ((c >= o) !== dir) continue;
      const x = xOf(i), yo = yOf(o), yh = yOf(h), yl = yOf(l), yc = yOf(c);
      ctx.moveTo(x, yh); ctx.lineTo(x, yl);
      ctx.moveTo(x - half, yo); ctx.lineTo(x, yo);
      ctx.moveTo(x, yc); ctx.lineTo(x + half, yc);
    }
    ctx.stroke();
  }

  // 重疊 QQQ 收盤折線（獨立 Y 軸縮放；黑色 15% 透明度）
  if (qqqBars && qqqBars.length) {
    const qMap = new Map(qqqBars.map(b => [b[0], b[4]]));
    const pts = [];
    let qLo = Infinity, qHi = -Infinity;
    for (let i = 0; i < bars.length; i++) {
      const v = qMap.get(bars[i][0]);
      if (v != null) { pts.push([i, v]); if (v < qLo) qLo = v; if (v > qHi) qHi = v; }
    }
    if (pts.length > 1) {
      const qSpan = (qHi - qLo) || (qHi * 0.04) || 1;
      const qPad = qSpan * 0.06, qMin = qLo - qPad, qMax = qHi + qPad;
      const qyOf = v => plotT + (1 - (v - qMin) / (qMax - qMin)) * plotH;
      const isDark = document.documentElement.dataset.theme === 'dark' ||
        (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)';
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      pts.forEach(([i, v], k) => {
        const x = xOf(i), y = qyOf(v);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    }
  }
}

function ensureTickerPop() {
  if (tkPop) return tkPop;
  tkPop = document.createElement('div');
  tkPop.className = 'tk-pop';
  tkPop.hidden = true;
  tkPop.innerHTML = `<div class="tk-head"><div class="tk-title"><b class="tk-sym"></b><span class="tk-sub"></span></div><div class="tk-quote"></div></div>` +
    `<div class="tk-body"><canvas class="tk-cv"></canvas><div class="tk-msg" hidden></div></div>`;
  tkPop.addEventListener('pointerenter', cancelHideTickerPop);
  tkPop.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') hideTickerPop(); });
  document.body.appendChild(tkPop);
  return tkPop;
}

function placeTickerPop(cell) {
  if (!tkPop || tkPop.hidden || !cell?.isConnected) return;
  const r = cell.getBoundingClientRect();
  if (r.bottom < 50 || r.top > window.innerHeight) { hideTickerPop(); return; }
  const W = tkPop.offsetWidth || Math.min(572, window.innerWidth - 16);
  const H = tkPop.offsetHeight || 320;
  let left = r.right, top;
  if (left + W <= window.innerWidth - 8) {
    top = Math.max(58, Math.min(r.top + r.height / 2 - H / 2, window.innerHeight - H - 10));
  } else {
    left = Math.max(8, Math.min(r.left, window.innerWidth - W - 8));
    top = r.bottom + 8 + H <= window.innerHeight - 8 ? r.bottom + 8 : Math.max(58, r.top - H - 8);
  }
  tkPop.style.left = Math.round(left) + 'px';
  tkPop.style.top = Math.round(top) + 'px';
}

function cancelHideTickerPop() {
  clearTimeout(tkHideTimer); tkHideTimer = null;
}

function scheduleHideTickerPop() {
  clearTimeout(tkTimer); tkTimer = null;
  cancelHideTickerPop();
  tkHideTimer = setTimeout(hideTickerPop, 120);
}

function hideTickerPop() {
  clearTimeout(tkTimer); tkTimer = null;
  cancelHideTickerPop();
  tkActive = null; tkCell = null;
  if (tkPop) tkPop.hidden = true;
}

async function showTickerPop(cell) {
  const sym = cell.dataset.tk;
  if (!sym) return;
  tkActive = sym; tkCell = cell;
  const pop = ensureTickerPop();
  const rsArr = HM?.rs?.[sym]?.d || HM?.rs?.[sym]?.w;
  const latestRs = rsArr ? [...rsArr].reverse().find(v => v != null) : null;
  const subParts = [cell.dataset.sub, latestRs != null ? `RS ${latestRs}` : ''].filter(Boolean);
  pop.querySelector('.tk-sym').textContent = sym;
  pop.querySelector('.tk-sub').textContent = subParts.join(' · ');
  const quote = pop.querySelector('.tk-quote'), cv = pop.querySelector('.tk-cv'), msg = pop.querySelector('.tk-msg');

  const renderBars = (bars, qqqBars) => {
    if (!bars.length) {
      cv.style.visibility = 'hidden'; msg.hidden = false;
      msg.textContent = '找不到近 6 個月價格資料'; quote.innerHTML = '';
      return;
    }
    msg.hidden = true; cv.style.visibility = 'visible';
    const last = bars[bars.length - 1], prev = bars[bars.length - 2], first = bars[0];
    const d1 = prev ? (last[4] / prev[4] - 1) * 100 : null;
    const d6 = bars.length > 1 ? (last[4] / first[4] - 1) * 100 : null;
    const qqqTag = sym !== 'QQQ' && qqqBars?.length ? `<span class="tk-qqq"><i></i>QQQ</span>` : '';
    quote.innerHTML = `<b class="tk-px">$${fmt(last[4])}</b>` +
      (d1 == null ? '' : `<span class="${d1 >= 0 ? 'up' : 'down'}">${sign(d1, 2, '%')}</span>`) +
      (d6 == null ? '' : `<span class="tk-6m">6M <b class="${d6 >= 0 ? 'up' : 'down'}">${sign(d6, 2, '%')}</b></span>`) +
      qqqTag;
    drawOhlcBars(cv, bars, sym === 'QQQ' ? [] : qqqBars);
  };

  pop.hidden = false;
  const needQqq = sym !== 'QQQ';
  if (tkFresh(TK_MEM[sym]) && (!needQqq || tkFresh(TK_MEM.QQQ))) {
    renderBars(TK_MEM[sym].bars, needQqq ? TK_MEM.QQQ.bars : []);
    placeTickerPop(cell);
    return;
  }
  quote.innerHTML = '<span class="tk-dim">近 6 個月日線</span>';
  cv.style.visibility = 'hidden';
  msg.hidden = false; msg.textContent = '讀取中…';
  placeTickerPop(cell);
  try {
    const [bars, qqqBars] = await Promise.all([
      getTickerBars(sym),
      needQqq ? getTickerBars('QQQ').catch(() => []) : Promise.resolve([]),
    ]);
    if (tkActive !== sym) return;
    renderBars(bars, qqqBars);
    placeTickerPop(cell);
  } catch (err) {
    if (tkActive !== sym) return;
    cv.style.visibility = 'hidden'; msg.hidden = false;
    msg.textContent = err?.name === 'AbortError' ? '讀取逾時，請再試一次' : (err?.message || '讀取價格失敗');
    quote.innerHTML = '';
  }
}

function initTickerPop() {
  const box = document.getElementById('hm');
  box.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const cell = e.target.closest('td.nm[data-tk]');
    if (!cell) { scheduleHideTickerPop(); return; }
    cancelHideTickerPop();
    if (tkCell === cell && tkPop && !tkPop.hidden) return;
    clearTimeout(tkTimer);
    const delay = tkPop && !tkPop.hidden ? 35 : 70;
    tkTimer = setTimeout(() => showTickerPop(cell), delay);
  });
  box.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') scheduleHideTickerPop(); });
  document.addEventListener('click', e => {
    if (e.target.closest('.tk-pop')) return;
    const cell = e.target.closest('#hm td.nm[data-tk]');
    if (cell) { if (tkCell === cell && tkPop && !tkPop.hidden) hideTickerPop(); else showTickerPop(cell); }
    else if (tkPop && !tkPop.hidden) hideTickerPop();
  });
  box.addEventListener('scroll', hideTickerPop, { passive: true });
  window.addEventListener('scroll', () => { if (tkPop && !tkPop.hidden) hideTickerPop(); }, { passive: true });
}

// 筆記：讀「心得」分頁的「筆記」欄，顯示最新一天有寫筆記的那篇
function renderNotes(rows) {
  const el = document.getElementById('note-gold');
  const head = (rows[0] || []).map(h => (h || '').trim());
  const ni = head.indexOf('筆記');
  let best = null;
  rows.slice(1).forEach(r => {
    const d = (r[0] || '').trim();
    const t = ni < 0 ? '' : (r[ni] || '').trim();
    if (!DATE_RE.test(d) || !t) return;
    if (!best || d > best.date) best = { date: d, text: t };
  });
  if (!best) { el.innerHTML = '<h3>心得筆記</h3><p class="muted">目前沒有筆記。</p>'; return; }
  const lines = best.text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const [title, ...items] = lines;
  if (!items.length) {  // 只有一段文字：不當標題，直接當內文
    el.innerHTML = `<h3>心得筆記</h3><p>${esc(title)}</p><p class="date">${esc(md(best.date))}</p>`;
    return;
  }
  el.innerHTML = `<h3>${esc(title)}</h3><ul>${items.map(l => {
    const m = l.match(/^【(.+?)】(.*)$/);
    return `<li>${m ? `<b>${esc(m[1])}</b>　${esc(m[2])}` : esc(l)}</li>`;
  }).join('')}</ul><p class="date">${esc(md(best.date))}</p>`;
}

function renderAll() { renderKpis(); renderPA(); renderTimeCharts(); renderSectors(); }

/* ---------- 啟動 ---------- */
(async function init() {
  // 上次選的區間（存在這個瀏覽器裡）
  const savedRange = +(() => { try { return localStorage.getItem('stock-dashboard:range'); } catch { return 0; } })();
  if ([21, 63, 126, 252].includes(savedRange)) RANGE = savedRange;
  document.querySelectorAll('.range button').forEach(x => x.classList.toggle('on', +x.dataset.range === RANGE));
  // 價格圖和偏離度圖的勾選框：與其他圖例共用同一份記錄（放在 'pa' 底下）
  const paHid = HIDDEN.pa ||= new Set();
  ['pa-close', 'pa-ema', 'pa-cat', 'pa-d10', 'pa-d20', 'pa-q'].forEach(id => {
    const box = document.getElementById(id);
    box.checked = !paHid.has(id);
    box.addEventListener('change', () => { box.checked ? paHid.delete(id) : paHid.add(id); saveHidden(); renderPA(); });
  });
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const KEYS = ['stats', 'finviz', 'etf', 'notes', 'mr', 'cats', 'sectors', 'etfAll'];
  // 把八個分頁的資料畫出來；mode：quick＝先用暫存秒開、live＝最新、partial＝有分頁讀不到
  function apply(D, mode) {
    const [s, f, e, n, m, c, sec, ea] = KEYS.map(k => ({ rows: D[k] || [] }));
    parseSectors(sec.rows);
    SEC.etf = parseEtfRows(e.rows);
    SEC.etfAll = parseEtfRows(ea.rows);

    MR = m.rows.filter(r => DATE_RE.test(r[0]) && num(r[1]) != null && num(r[3]) != null)
      .map(r => {
        const qh = num(r[6]), ql = num(r[7]);
        return { date: r[0], close: num(r[1]), ema: num(r[3]), dist: num(r[5]), d20: num(r[8]),
          qHi: qh == null ? null : qh * 100, qLo: ql == null ? null : ql * 100 };
      })
      .sort((a, b) => a.date < b.date ? -1 : 1);
    CATS = c.rows.filter(r => DATE_RE.test(r[0]) && (r[1] || '').trim())
      .map(r => ({ date: r[0], label: r[1].trim() }));

    // 依標題找欄位，試算表插入或搬動欄位也不會讀錯
    const sh = (s.rows[0] || []).map(h => (h || '').trim().toUpperCase());
    const at = STAT_COLS.map(name => sh.indexOf(name.toUpperCase()));
    STATS = s.rows.filter(r => DATE_RE.test(r[0])).map(r => [r[0], ...at.slice(1).map(j => j < 0 ? '' : r[j])]);
    FINVIZ = f.rows.filter(r => DATE_RE.test(r[0]) && num(r[1]) != null);

    const status = document.getElementById('status');
    const latest = STATS.length ? STATS[STATS.length - 1][0] : null;
    status.innerHTML = !latest ? (mode === 'quick' ? '讀取資料中…' : '<span class="warn">讀不到資料</span>')
      : `最新資料 ${latest}` + (mode === 'quick' ? ' · <span class="dim">更新中…</span>'
        : mode === 'partial' ? ' · <span class="warn">無法連到 Google 試算表，部分是備份資料</span>' : '');

    renderAll(); renderNotes(n.rows);
  }

  // 點標題「指數累積漲跌」就跳出日期選擇
  document.getElementById('cum-title').addEventListener('click', () => {
    const cf = document.getElementById('cum-from');
    try { cf.showPicker(); } catch { cf.focus(); cf.click(); }
  });
  document.getElementById('cum-from').addEventListener('change', e => {
    CUM_FROM = e.target.value || null;
    try { CUM_FROM ? localStorage.setItem('stock-dashboard:cum-from', CUM_FROM) : localStorage.removeItem('stock-dashboard:cum-from'); } catch {}
    renderTimeCharts();
  });
  document.querySelectorAll('.range button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.range button').forEach(x => x.classList.toggle('on', x === b));
    RANGE = +b.dataset.range;
    try { localStorage.setItem('stock-dashboard:range', RANGE); } catch {}
    renderPA(); renderTimeCharts();
  }));
  // 分類（股票／ETF 共用一個選擇）與期間；按鈕的亮起狀態由 renderSectors 統一處理
  document.querySelectorAll('#sec-levels [data-level]').forEach(b => b.addEventListener('click', () => { SEC_LEVEL = b.dataset.level; renderSectors(); }));
  document.querySelectorAll('#hm-unit [data-u]').forEach(b => b.addEventListener('click', () => { HM_U = b.dataset.u; HM_COL = null; renderSectors(); }));
  initTickerPop();
  loadHeatmap();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', renderAll);

  // 1) 先秒開：用上次暫存的資料；第一次來沒有暫存，就用網站附的備份檔
  const cache = readCache();
  const quick = {};
  await Promise.all(KEYS.map(async k => { quick[k] = cache[k] || await loadLocal(k); }));
  apply(quick, 'quick');
  // 2) 背景讀最新的試算表，讀到後再畫一次（資料沒變就只更新狀態文字）
  const live = await Promise.all(KEYS.map(loadLive));
  const fresh = {}; let missing = false;
  KEYS.forEach((k, i) => { if (live[i]) fresh[k] = live[i]; else { fresh[k] = quick[k]; missing = true; } });
  writeCache(Object.fromEntries(KEYS.filter((k, i) => live[i]).map(k => [k, fresh[k]]).concat(
    KEYS.filter((k, i) => !live[i] && cache[k]).map(k => [k, cache[k]]))));
  const changed = KEYS.some(k => JSON.stringify(fresh[k]) !== JSON.stringify(quick[k]));
  if (changed) apply(fresh, missing ? 'partial' : 'live');
  else {
    const latest = STATS.length ? STATS[STATS.length - 1][0] : null;
    document.getElementById('status').innerHTML = latest ? `最新資料 ${latest}` +
      (missing ? ' · <span class="warn">無法連到 Google 試算表，部分是備份資料</span>' : '') : '<span class="warn">讀不到資料</span>';
  }

  // 開著網頁也會自己更新：每 5 分鐘重讀一次試算表，有變化才重畫；切回分頁時也馬上讀一次
  let lastLive = fresh, refreshing = false;
  async function refreshLive() {
    if (refreshing || document.hidden) return;
    refreshing = true;
    try {
      const live2 = await Promise.all(KEYS.map(loadLive));
      if (live2.some(v => !v)) return; // 有分頁讀不到就跳過，等下次
      const fresh2 = Object.fromEntries(KEYS.map((k, i) => [k, live2[i]]));
      if (!KEYS.some(k => JSON.stringify(fresh2[k]) !== JSON.stringify(lastLive[k]))) return;
      lastLive = fresh2;
      writeCache(fresh2);
      apply(fresh2, 'live');
    } finally { refreshing = false; }
  }
  setInterval(refreshLive, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLive(); });
})();
