"""族群熱力圖的資料：抓整個 universe 的日線（Yahoo Finance），算出每檔股票每日、每週、每月的漲跌幅，
存成 data/heatmap.json。分類讀公開小表的「分類」「ETF」「ETF_一日排序」分頁，族群的中位數在網頁上算。
執行：python3 scripts/update_heatmap.py"""
import csv, io, json, time, datetime, pathlib, urllib.request, urllib.parse

SHEET_ID = '1s1N_mQGqkIhArLLO_GXtBzMkdoiGwGYSti-a6XL581Y'  # 公開小表
OUT = pathlib.Path(__file__).resolve().parent.parent / 'data' / 'heatmap.json'
KEEP = {'d': 60, 'w': 52, 'm': 24}  # 每種週期保留幾期
UA = {'User-Agent': 'Mozilla/5.0'}


def sheet(name, rng):
    url = (f'https://docs.google.com/spreadsheets/d/{SHEET_ID}/gviz/tq?tqx=out:csv'
           f'&sheet={urllib.parse.quote(name)}&range={rng}')
    text = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read().decode('utf-8')
    return list(csv.reader(io.StringIO(text)))


def clean(sym):
    sym = (sym or '').strip().upper()
    return sym.split(':')[-1] if sym else ''


def closes(sym):
    """回傳 {日期: 收盤價}；抓不到回傳 {}"""
    ysym = sym.replace('.', '-')  # BRK.B → BRK-B
    url = f'https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(ysym)}?range=2y&interval=1d'
    for attempt in range(3):
        try:
            d = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30))['chart']['result'][0]
            off = d['meta'].get('gmtoffset', 0)
            q = d['indicators']['quote'][0]['close']
            out = {}
            for t, c in zip(d.get('timestamp') or [], q):
                if c is None:
                    continue
                out[datetime.datetime.fromtimestamp(t + off, datetime.timezone.utc).date().isoformat()] = c
            m = d['meta']  # 收盤後最後一天有時是空的：用 meta 的收盤價補
            if m.get('regularMarketPrice') and m.get('regularMarketTime'):
                day = datetime.datetime.fromtimestamp(m['regularMarketTime'] + off, datetime.timezone.utc).date().isoformat()
                if out and day >= max(out):
                    out[day] = m['regularMarketPrice']
            return out
        except Exception as e:  # noqa: BLE001
            if attempt == 2:
                print('skip', sym, e)
            time.sleep(1.5 * (attempt + 1))
    return {}


# ---------- 分類 ----------
stocks = []  # [大類, 小類, 代號]
for r in sheet('分類', 'A1:C')[1:]:
    if len(r) >= 3 and clean(r[2]) and r[0].strip():
        stocks.append([r[0].strip(), (r[1] or r[0]).strip(), clean(r[2])])


def etf_rows(name):
    rows, seen = [], {}
    for r in sheet(name, 'A1:C')[1:]:
        if len(r) < 3 or not clean(r[2]):
            continue
        t, cat, grp = clean(r[2]), r[0].strip(), r[1].strip()
        if t in seen:  # 同一代號出現兩次：留有中文分類（不是「ETF」）的那列
            if cat != 'ETF':
                rows[seen[t]] = [grp, '' if cat == 'ETF' else cat, t]
            continue
        seen[t] = len(rows)
        rows.append([grp, '' if cat == 'ETF' else cat, t])
    return rows


etf, etf_all = etf_rows('ETF'), etf_rows('ETF_一日排序')

# ---------- 價格 ----------
syms = sorted({s[2] for s in stocks} | {e[2] for e in etf + etf_all} | {'SPY'})
px = {}
for i, s in enumerate(syms):
    px[s] = closes(s)
    time.sleep(0.15)
    if i % 50 == 0:
        print(i, '/', len(syms))

days = sorted(px['SPY'])  # 交易日以 SPY 為準
if not days:
    raise SystemExit('SPY 抓不到，不更新')


def period_ends(kind):
    """每一期最後一個交易日（最新一期可能還沒結束）"""
    key = {'d': lambda d: d,
           'w': lambda d: datetime.date.fromisoformat(d).isocalendar()[:2],
           'm': lambda d: d[:7]}[kind]
    ends = {}
    for d in days:
        ends[key(d)] = d
    return [ends[k] for k in sorted(ends)]


dates, rets = {}, {s: {} for s in syms}
for kind, n in KEEP.items():
    ends = period_ends(kind)[-(n + 1):]  # 多一期當起點
    dates[kind] = ends[1:]
    for s in syms:
        p = px[s]
        row = []
        for a, b in zip(ends, ends[1:]):
            # 起點那天沒資料（例如停牌）就往前找最近一天
            pa = p.get(a)
            if pa is None:
                prev = [d for d in p if d < a]
                pa = p[max(prev)] if prev else None
            pb = p.get(b)
            row.append(None if not pa or pb is None else round((pb / pa - 1) * 100, 2))
        rets[s][kind] = row

missing = [s for s in syms if not px[s]]
data = {
    '_updated': days[-1],
    'dates': dates,
    'stocks': stocks,
    'etf': etf,
    'etfAll': etf_all,
    'ret': {s: rets[s] for s in syms if px[s]},
    'missing': missing,
}
OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print('saved', OUT.name, days[-1], len(data['ret']), 'tickers; missing:', missing)
