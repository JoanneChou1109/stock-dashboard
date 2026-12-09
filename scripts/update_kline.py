"""抓 QQQ、SPY、IWM 兩年日線（Yahoo Finance），存成 data/kline.json，給 K 線圖分頁用。
執行：python3 scripts/update_kline.py"""
import json, urllib.request, datetime, pathlib

SYMS = ['QQQ', 'SPY', 'IWM']
OUT = pathlib.Path(__file__).resolve().parent.parent / 'data' / 'kline.json'

def fetch(sym):
    url = f'https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=2y&interval=1d'
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    d = json.load(urllib.request.urlopen(req, timeout=30))['chart']['result'][0]
    off = d['meta'].get('gmtoffset', 0)
    q = d['indicators']['quote'][0]
    bars = []
    for i, t in enumerate(d['timestamp']):
        o, h, l, c, v = (q[k][i] for k in ('open', 'high', 'low', 'close', 'volume'))
        if None in (o, h, l, c):
            continue
        day = datetime.datetime.fromtimestamp(t + off, datetime.timezone.utc).date().isoformat()
        bars.append([day, round(o, 2), round(h, 2), round(l, 2), round(c, 2), int(v or 0)])
    return {'name': d['meta'].get('longName') or sym, 'bars': bars}

data = {s: fetch(s) for s in SYMS}
data['_updated'] = max(data[s]['bars'][-1][0] for s in SYMS)
OUT.write_text(json.dumps(data, separators=(',', ':')), encoding='utf-8')
print('saved', OUT.name, data['_updated'], {s: len(data[s]['bars']) for s in SYMS})
