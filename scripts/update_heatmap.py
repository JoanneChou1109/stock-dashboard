"""族群輪動熱力圖的資料（data/heatmap.json）。

做法（類似 IBD 的 RS Rating）：
1. 抓整個 universe 的日線（Yahoo Finance）。原始股價只存在 GitHub Actions 的快取（cache/prices.json.gz），
   不進 repo、不公開；每天只補抓最近一個月。
2. 每個交易日，每檔股票算加權報酬：近 3 個月 40%，6、9、12 個月各 20%；
   再換算成在整個股票 universe 裡的百分位，得到 RS 分數（1–99）。
3. 族群：成分股 RS 分數的中位數（至少 3 檔才排名），再排名次，1 = 最強。ETF 每列一檔，依 RS 分數排名次。

公開檔只放 RS 分數與名次，不放股價或漲跌幅。
執行：python3 scripts/update_heatmap.py
"""
import bisect, csv, gzip, io, json, time, datetime, pathlib, statistics, urllib.request, urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHEET_ID = '1s1N_mQGqkIhArLLO_GXtBzMkdoiGwGYSti-a6XL581Y'  # 公開小表
OUT = ROOT / 'data' / 'heatmap.json'
CACHE = ROOT / 'cache' / 'prices.json.gz'
KEEP = {'d': 60, 'w': 52}          # 熱力圖最多顯示幾期
LOOKBACK = [(63, .4), (126, .2), (189, .2), (252, .2)]  # 交易日數、權重
MIN_HISTORY = 63                   # 上市不滿 3 個月不給 RS
MIN_MEMBERS = 3                    # 族群至少幾檔有 RS 才排名
UA = {'User-Agent': 'Mozilla/5.0'}


def sheet(name, rng):
    url = (f'https://docs.google.com/spreadsheets/d/{SHEET_ID}/gviz/tq?tqx=out:csv'
           f'&sheet={urllib.parse.quote(name)}&range={rng}')
    text = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read().decode('utf-8')
    return list(csv.reader(io.StringIO(text)))


def clean(sym):
    sym = (sym or '').strip().upper()
    return sym.split(':')[-1] if sym else ''


def fetch(sym, rng):
    """回傳 {日期: 收盤價}；抓不到回傳 None"""
    ysym = sym.replace('.', '-')  # BRK.B → BRK-B
    url = f'https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(ysym)}?range={rng}&interval=1d'
    for attempt in range(3):
        try:
            d = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30))['chart']['result'][0]
            off = d['meta'].get('gmtoffset', 0)
            day = lambda t: datetime.datetime.fromtimestamp(t + off, datetime.timezone.utc).date().isoformat()
            out = {day(t): c for t, c in zip(d.get('timestamp') or [], d['indicators']['quote'][0]['close']) if c is not None}
            m = d['meta']  # 最後一天有時是空的：用 meta 的價格補
            if m.get('regularMarketPrice') and m.get('regularMarketTime') and out and day(m['regularMarketTime']) >= max(out):
                out[day(m['regularMarketTime'])] = m['regularMarketPrice']
            return out
        except Exception as e:  # noqa: BLE001
            if attempt == 2:
                print('skip', sym, rng, e)
            time.sleep(1.5 * (attempt + 1))
    return None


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
        row = [grp, '' if cat == 'ETF' else cat, t]
        if t in seen:  # 同一代號兩列：留有中文分類的那列
            if cat != 'ETF':
                rows[seen[t]] = row
            continue
        seen[t] = len(rows)
        rows.append(row)
    return rows


etf, etf_all = etf_rows('ETF'), etf_rows('ETF_一日排序')
stock_syms = sorted({s[2] for s in stocks})
syms = sorted(set(stock_syms) | {e[2] for e in etf + etf_all} | {'SPY'})

# ---------- 價格：快取＋補抓 ----------
px = {}
if CACHE.exists():
    px = json.loads(gzip.decompress(CACHE.read_bytes()))
    print('cache', len(px), 'tickers')
today = datetime.date.today()
for i, s in enumerate(syms):
    have = px.get(s) or {}
    fresh = have and (today - datetime.date.fromisoformat(max(have))).days < 20
    got = fetch(s, '1mo' if fresh else '3y')
    if got:
        have.update(got)
        # 只留 3 年多一點
        cut = (today - datetime.timedelta(days=3 * 366 + 30)).isoformat()
        px[s] = {d: v for d, v in have.items() if d >= cut}
    time.sleep(0.15)
    if i % 100 == 0:
        print(i, '/', len(syms))
CACHE.parent.mkdir(exist_ok=True)
CACHE.write_bytes(gzip.compress(json.dumps(px, separators=(',', ':')).encode()))

days = sorted(px.get('SPY', {}))  # 交易日以 SPY 為準
if len(days) < 300:
    raise SystemExit('SPY 資料不足，不更新')


def period_ends(kind):
    if kind == 'd':
        return days
    ends = {}
    for d in days:
        ends[datetime.date.fromisoformat(d).isocalendar()[:2]] = d
    return [ends[k] for k in sorted(ends)]


dates = {k: period_ends(k)[-n:] for k, n in KEEP.items()}
need = sorted(set(dates['d']) | set(dates['w']))
idx = {d: i for i, d in enumerate(days)}

# 每檔的收盤價序列（對齊 SPY 交易日，沒交易的日子沿用前一天）
series = {}
for s in syms:
    p, last, row = px.get(s) or {}, None, []
    for d in days:
        last = p.get(d, last)
        row.append(last)
    series[s] = row
first = {s: next((i for i, v in enumerate(series[s]) if v is not None), None) for s in syms}


def weighted(s, i):
    """第 i 個交易日的加權報酬；歷史不足回傳 None"""
    f, row = first[s], series[s]
    if f is None or row[i] is None or i - f < MIN_HISTORY:
        return None
    tot = wsum = 0
    for n, w in LOOKBACK:
        if i - n < f:
            continue
        tot += w * (row[i] / row[i - n] - 1)
        wsum += w
    return tot / wsum if wsum else None


rs = {s: {} for s in syms}  # rs[代號][日期] = 1–99
for d in need:
    i = idx[d]
    base = sorted(v for v in (weighted(s, i) for s in stock_syms) if v is not None)
    if len(base) < 20:
        continue
    for s in syms:
        v = weighted(s, i)
        if v is None:
            continue
        lo = bisect.bisect_left(base, v)
        eq = bisect.bisect_right(base, v) - lo
        rs[s][d] = max(1, min(99, round((lo + eq / 2) / len(base) * 98 + 1)))


def rank(values):
    """values: {名稱: 分數}，分數高 = 名次前；回傳 {名稱: 名次}"""
    order = sorted((v, k) for k, v in values.items() if v is not None)[::-1]
    return {k: n + 1 for n, (v, k) in enumerate(order)}


def groups(rows, key, extra=None):
    """rows: [(族群, 代號)] → {族群: {'rank': {k: []}, 'rs': {k: []}, 'n': 檔數, ...}}"""
    members = {}
    for g, t in rows:
        members.setdefault(g, []).append(t)
    out = {g: {'n': len(ts), 'rank': {}, 'rs': {}} for g, ts in members.items()}
    if extra:
        for g in out:
            out[g].update(extra(g))
    for k, ds in dates.items():
        for g in out:
            out[g]['rank'][k], out[g]['rs'][k] = [], []
        for d in ds:
            med = {}
            for g, ts in members.items():
                v = [rs[t][d] for t in ts if d in rs[t]]
                med[g] = statistics.median(v) if len(v) >= key else None
            rk = rank(med)
            for g in out:
                out[g]['rank'][k].append(rk.get(g))
                out[g]['rs'][k].append(None if med[g] is None else round(med[g], 1))
    return out


big_of = {s[1]: s[0] for s in stocks}
data = {
    '_updated': days[-1],
    'dates': dates,
    'stocks': stocks,
    'etf': etf,
    'etfAll': etf_all,
    'big': groups([(s[0], s[2]) for s in stocks], MIN_MEMBERS),
    'small': groups([(s[1], s[2]) for s in stocks], MIN_MEMBERS, lambda g: {'big': big_of.get(g, '')}),
    'etfRank': groups([(e[2], e[2]) for e in etf], 1),
    'etfAllRank': groups([(e[2], e[2]) for e in etf_all], 1),
    'rs': {s: {k: [rs[s].get(d) for d in ds] for k, ds in dates.items()} for s in syms if rs[s]},
    'missing': [s for s in syms if not px.get(s)],
}
OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print('saved', OUT.name, days[-1], len(data['rs']), 'tickers with RS; missing:', data['missing'])
