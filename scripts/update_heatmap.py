"""族群輪動熱力圖的資料（data/heatmap.json）。

1. 股票清單
   - 自訂題材：公開小表「分類」分頁（大類、小類、代號），ETF 來自「ETF」「ETF_一日排序」
   - 全市場：Nasdaq 公開的股票篩選資料（含 NYSE），市值 10 億美元以上、股價 10 元以上；
     再用 Yahoo 日線算 50 日均量，20 萬股以上才算進 RS 比較基準。產業別（官方產業）也來自這份資料
2. 股價（Yahoo Finance）只存在 GitHub Actions 的快取（cache/），不進 repo、不公開。
   抓取很保守：每檔間隔 0.4–0.7 秒、每 100 檔休息 10 秒、被限流就退讓，連續被擋就停，用快取資料算；
   新股票要抓 3 年歷史，一次最多 MAX_FULL 檔，分幾天補齊；已有資料的每天只補最近 5 天
3. RS 分數（1–99）：近 3 個月報酬 40%、6／9／12 個月各 20%，在全市場基準裡的百分位（類似 IBD RS Rating）
4. 族群：成分股 RS 中位數（至少 3 檔）排名次，1 = 最強；ETF 每列一檔，依 RS 排名

公開檔只放 RS 分數與名次，不放股價、成交量或漲跌幅。
執行：python3 scripts/update_heatmap.py
"""
import bisect, csv, gzip, io, json, random, statistics, time, datetime, pathlib, urllib.error, urllib.request, urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHEET_ID = '1s1N_mQGqkIhArLLO_GXtBzMkdoiGwGYSti-a6XL581Y'  # 公開小表
OUT = ROOT / 'data' / 'heatmap.json'
CACHE = ROOT / 'cache' / 'prices.json.gz'
KEEP = {'d': 60, 'w': 52, 'm': 24}   # 熱力圖最多顯示幾期（月：股價存 3 年，扣掉 RS 要回看的 1 年，最多約 24 個月）
LOOKBACK = [(63, .4), (126, .2), (189, .2), (252, .2)]  # 交易日數、權重
MIN_HISTORY = 63                     # 上市不滿 3 個月不給 RS
MIN_MEMBERS = 3                      # 族群至少幾檔有 RS 才排名
MIN_CAP, MIN_PRICE, MIN_VOL = 1e9, 10, 200_000
MAX_FULL = 800                       # 每次最多幾檔新股票抓 3 年歷史
UA = {'User-Agent': 'Mozilla/5.0'}  # Yahoo、Google 用簡單的 UA（完整瀏覽器 UA 沒帶 cookie 反而會被 Yahoo 擋）
NASDAQ_UA = {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
             'Accept': 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9',
             'Origin': 'https://www.nasdaq.com', 'Referer': 'https://www.nasdaq.com/'}
MIN_DOLLAR_VOL = 20e6  # 拿不到市值時（備用清單），改用 50 日平均成交金額 2000 萬美元以上
SECTOR_ZH = {
    'Technology': '科技', 'Health Care': '醫療保健', 'Finance': '金融', 'Consumer Discretionary': '非必需消費',
    'Consumer Staples': '必需消費', 'Industrials': '工業', 'Energy': '能源', 'Utilities': '公用事業',
    'Real Estate': '不動產', 'Basic Materials': '原物料', 'Telecommunications': '電信', 'Miscellaneous': '其他',
}


def get(url, timeout=60, headers=UA):
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout).read()


def sheet(name, rng):
    url = (f'https://docs.google.com/spreadsheets/d/{SHEET_ID}/gviz/tq?tqx=out:csv'
           f'&sheet={urllib.parse.quote(name)}&range={rng}')
    return list(csv.reader(io.StringIO(get(url).decode('utf-8'))))


def clean(sym):
    sym = (sym or '').strip().upper().replace('/', '.')
    return sym.split(':')[-1] if sym else ''


# ---------- 禮貌地抓 Yahoo ----------
class Blocked(Exception):
    pass


strikes = 0      # 連續被限流的次數
requests = 0


def polite_pause():
    global requests
    requests += 1
    time.sleep(0.4 + random.random() * 0.3)
    if requests % 100 == 0:
        time.sleep(10)


def fetch(sym, rng):
    """回傳 ({日期: 收盤價}, {日期: 成交量})；抓不到回傳 None；連續被限流丟出 Blocked"""
    global strikes
    ysym = sym.replace('.', '-')  # BRK.B → BRK-B
    url = f'https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(ysym)}?range={rng}&interval=1d'
    for wait in (30, 60, 120, None):
        polite_pause()
        try:
            d = json.loads(get(url, 30))['chart']['result'][0]
            strikes = 0
            off = d['meta'].get('gmtoffset', 0)
            day = lambda t: datetime.datetime.fromtimestamp(t + off, datetime.timezone.utc).date().isoformat()
            q = d['indicators']['quote'][0]
            closes, vols = {}, {}
            for t, c, v in zip(d.get('timestamp') or [], q.get('close') or [], q.get('volume') or []):
                if c is not None:
                    closes[day(t)] = round(c, 4)
                    vols[day(t)] = v or 0
            m = d['meta']  # 最後一天有時是空的：用 meta 的價格補
            if m.get('regularMarketPrice') and m.get('regularMarketTime') and closes and day(m['regularMarketTime']) >= max(closes):
                closes[day(m['regularMarketTime'])] = m['regularMarketPrice']
            return closes, vols
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (429, 503) and wait:
                print(f'  {sym}: HTTP {e.code}，等 {wait} 秒')
                time.sleep(wait)
                continue
            if e.code in (429, 503):
                strikes += 1
                if strikes >= 3:
                    raise Blocked()
            return None
        except Exception as e:  # noqa: BLE001
            if wait and wait < 60:
                time.sleep(5)
                continue
            print('  skip', sym, e)
            return None
    return None


# ---------- 自訂題材 ----------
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
        if t in seen:
            if cat != 'ETF':
                rows[seen[t]] = row
            continue
        seen[t] = len(rows)
        rows.append(row)
    return rows


etf, etf_all = etf_rows('ETF'), etf_rows('ETF_一日排序')

# ---------- 快取 ----------
cache = {'px': {}, 'vol': {}, 'market': []}
if CACHE.exists():
    old = json.loads(gzip.decompress(CACHE.read_bytes()))
    if 'px' in old:
        cache.update(old)
    else:  # 舊格式：{代號: {日期: 價}}
        cache['px'] = old
px, vol = cache['px'], cache['vol']   # vol[代號] = 近 50 日平均成交量
print('cache:', len(px), 'tickers')

# ---------- 全市場清單（Nasdaq，含 NYSE）----------
BAD = ('warrant', ' right', ' unit', 'preferred', ' notes', 'debenture', 'depositary share representing', 'subordinated')
market = []  # [代號, 產業大類, 產業]；備用清單沒有產業別
has_cap = True
try:
    rows = json.loads(get('https://api.nasdaq.com/api/screener/stocks?tableonly=true&download=true', 90, NASDAQ_UA))['data']['rows']
    for r in rows:
        try:
            cap = float(r.get('marketCap') or 0)
            price = float((r.get('lastsale') or '0').replace('$', '').replace(',', ''))
        except ValueError:
            continue
        sym, name = clean(r.get('symbol')), (r.get('name') or '').lower()
        if not sym or '^' in sym or any(b in name for b in BAD) or cap < MIN_CAP or price < MIN_PRICE:
            continue
        market.append([sym, (r.get('sector') or '').strip() or 'Miscellaneous', (r.get('industry') or '').strip() or '其他'])
    print('Nasdaq 篩選：', len(rows), '→', len(market))
    cache['market'] = market
except Exception as e:  # noqa: BLE001
    print('Nasdaq 篩選資料抓不到：', e)
    if cache.get('market'):
        market = cache['market']
        print('用快取的全市場清單：', len(market))
    else:  # 備用：Nasdaq Trader 公開的上市代號清單（沒有市值、產業別）
        has_cap = False
        try:
            for url, col in (('https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt', 0),
                             ('https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt', 0)):
                lines = get(url, 60).decode('utf-8', 'ignore').splitlines()
                head = lines[0].split('|')
                for ln in lines[1:]:
                    f = dict(zip(head, ln.split('|')))
                    sym = clean(f.get('Symbol') or f.get('ACT Symbol') or '')
                    name = (f.get('Security Name') or '').lower()
                    if (not sym or f.get('ETF') == 'Y' or f.get('Test Issue') == 'Y' or '$' in sym
                            or any(b in name for b in BAD) or 'common' not in name and 'ordinary' not in name and 'class' not in name and 'depositary' not in name):
                        continue
                    market.append([sym, '', ''])
            print('備用清單（Nasdaq Trader）：', len(market))
        except Exception as e2:  # noqa: BLE001
            print('備用清單也抓不到：', e2)

custom = {s[2] for s in stocks}
etf_syms = {e[2] for e in etf + etf_all}
market_syms = {m[0] for m in market}
todo = ['SPY'] + sorted(custom | etf_syms) + sorted(market_syms - custom - etf_syms)  # 自訂題材先抓

# ---------- 抓價格 ----------
today = datetime.date.today()
cut = (today - datetime.timedelta(days=3 * 366 + 30)).isoformat()
full = 0
try:
    for i, s in enumerate(todo):
        have = px.get(s) or {}
        age = (today - datetime.date.fromisoformat(max(have))).days if have else None
        if age is None:
            if full >= MAX_FULL:
                continue
            full += 1
            rng = '3y'
        else:
            if age <= 7 and s not in custom and s not in etf_syms and s != 'SPY' and vol.get(s, 0) < MIN_VOL:
                continue  # 流動性不夠的股票一週才更新一次
            rng = '5d' if age <= 6 else '1mo' if age <= 25 else '3y'
        got = fetch(s, rng)
        if got:
            closes, vols = got
            have.update(closes)
            px[s] = {d: v for d, v in have.items() if d >= cut}
            recent = [v for d, v in sorted(vols.items())[-50:]]
            if len(recent) >= 20:  # 抓長資料時重算均量
                vol[s] = int(sum(recent) / len(recent))
            elif recent and s in vol:  # 每天的短資料：慢慢更新
                vol[s] = int(vol[s] * 0.9 + sum(recent) / len(recent) * 0.1)
        if i % 200 == 0:
            print(i, '/', len(todo), '新抓 3 年：', full)
except Blocked:
    print('Yahoo 連續限流，今天先停，用快取資料計算')
CACHE.parent.mkdir(exist_ok=True)
CACHE.write_bytes(gzip.compress(json.dumps(cache, separators=(',', ':')).encode()))
pending = sum(1 for s in todo if s not in px)
print('還沒抓到的股票：', pending)

days = sorted(px.get('SPY', {}))
if len(days) < 300:
    raise SystemExit('SPY 資料不足，不更新')

# RS 比較基準：自訂題材的股票 ＋ 全市場裡流動性夠的股票
def liquid(s):
    if vol.get(s, 0) < MIN_VOL:
        return False
    if has_cap:
        return True
    last = px.get(s) and px[s][max(px[s])]
    return bool(last) and last >= MIN_PRICE and last * vol[s] >= MIN_DOLLAR_VOL


base_syms = sorted((custom | {s for s in market_syms if liquid(s)}) & set(px))
base_set = set(base_syms)
syms = sorted((base_set | etf_syms) & set(px))


def period_ends(kind):
    if kind == 'd':
        return days
    key = (lambda d: d[:7]) if kind == 'm' else (lambda d: datetime.date.fromisoformat(d).isocalendar()[:2])
    ends = {}
    for d in days:
        ends[key(d)] = d
    return [ends[k] for k in sorted(ends)]


dates = {k: period_ends(k)[-n:] for k, n in KEEP.items()}
need = sorted(set().union(*dates.values()))
idx = {d: i for i, d in enumerate(days)}

series, first = {}, {}
for s in syms:
    p, last, row = px[s], None, []
    for d in days:
        last = p.get(d, last)
        row.append(last)
    series[s] = row
    first[s] = next((i for i, v in enumerate(row) if v is not None), None)


def weighted(s, i):
    f, row = first[s], series[s]
    if f is None or row[i] is None or i - f < MIN_HISTORY:
        return None
    tot = wsum = 0
    for n, w in LOOKBACK:
        if i - n >= f and row[i - n]:
            tot += w * (row[i] / row[i - n] - 1)
            wsum += w
    return tot / wsum if wsum else None


rs = {s: {} for s in syms}
for d in need:
    i = idx[d]
    vals = {s: weighted(s, i) for s in syms}
    base = sorted(v for s, v in vals.items() if v is not None and s in base_set)
    if len(base) < 20:
        continue
    for s, v in vals.items():
        if v is None:
            continue
        lo = bisect.bisect_left(base, v)
        eq = bisect.bisect_right(base, v) - lo
        rs[s][d] = max(1, min(99, round((lo + eq / 2) / len(base) * 98 + 1)))


def groups(rows, min_n, extra=None):
    """rows: [(族群, 代號)] → {族群: {'n', 'rank': {k: []}, 'rs': {k: []}, ...}}"""
    members = {}
    for g, t in rows:
        if t in rs:
            members.setdefault(g, []).append(t)
    out = {g: {'n': len(ts), 'rank': {}, 'rs': {}} for g, ts in members.items()}
    if extra:
        for g in out:
            out[g].update(extra(g, members[g]))
    for k, ds in dates.items():
        for g in out:
            out[g]['rank'][k], out[g]['rs'][k] = [], []
        for d in ds:
            med = {}
            for g, ts in members.items():
                v = [rs[t][d] for t in ts if d in rs[t]]
                med[g] = statistics.median(v) if len(v) >= min_n else None
            order = sorted((v, g) for g, v in med.items() if v is not None)[::-1]
            rk = {g: n + 1 for n, (v, g) in enumerate(order)}
            for g in out:
                out[g]['rank'][k].append(rk.get(g))
                out[g]['rs'][k].append(None if med[g] is None else round(med[g], 1))
    return out


big_of = {s[1]: s[0] for s in stocks}
sector_of = {m[2]: SECTOR_ZH.get(m[1], m[1]) for m in market}
industry = groups([(m[2], m[0]) for m in market if m[0] in base_set and m[2]], MIN_MEMBERS,
                  lambda g, ts: {'big': sector_of.get(g, ''), 'm': sorted(ts)})
shown = custom | etf_syms | {t for g in industry.values() for t in g['m']}

data = {
    '_updated': days[-1],
    'dates': dates,
    'stocks': stocks,
    'etf': etf,
    'etfAll': etf_all,
    'big': groups([(s[0], s[2]) for s in stocks], MIN_MEMBERS),
    'small': groups([(s[1], s[2]) for s in stocks], MIN_MEMBERS, lambda g, ts: {'big': big_of.get(g, '')}),
    'industry': industry,
    'etfRank': groups([(e[2], e[2]) for e in etf], 1),
    'etfAllRank': groups([(e[2], e[2]) for e in etf_all], 1),
    'rs': {s: {k: [rs[s].get(d) for d in ds] for k, ds in dates.items()} for s in sorted(shown) if rs.get(s)},
    'base': len(base_syms),
    'pending': pending,
    'missing': sorted(s for s in custom | etf_syms if s not in px),
}
OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print('saved', OUT.name, days[-1], 'RS 基準', len(base_syms), '檔；產業', len(industry), '個；還沒抓', pending)
