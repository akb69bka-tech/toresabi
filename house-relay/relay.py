# -*- coding: utf-8 -*-
"""
ハウス中継（見るだけ版）
UECS-Pi が LAN に流している値（UDP 16520 の CCM）を受け取り、
5分ごとに Google の「受付」へ送る → スプレッドシート「ログ」に1行ずつ入る。
機器の操作は一切しない。Python 3.8 以上、追加インストール不要。

使い方（このファイルと同じフォルダで）:
  python relay.py --scan 60   … 60秒だけ受信して、届いた値と送り主IPを表示（送らない）
  python relay.py --dry       … 送る内容を画面に出すだけ（送らない）
  python relay.py             … 本番（ずっと動く）
"""
import json, math, os, re, socket, sys, time, urllib.request
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = 16520
FRESH_SEC = 600          # 10分より古い値は送らない
QUEUE_MAX = 300 * 6      # 送れなかった行は最大この数まで持っておき、次回まとめて送る

def log(msg):
    line = datetime.now().strftime('%Y-%m-%d %H:%M:%S ') + msg
    print(line, flush=True)
    try:
        p = os.path.join(HERE, 'relay.log')
        if os.path.exists(p) and os.path.getsize(p) > 2_000_000:
            os.replace(p, p + '.old')
        with open(p, 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    except OSError:
        pass

def load_config():
    with open(os.path.join(HERE, 'config.json'), encoding='utf-8') as f:
        return json.load(f)

DATA_RE = re.compile(r'<DATA\s+([^>]*)>([^<]*)</DATA>', re.I)
ATTR_RE = re.compile(r'(\w+)="([^"]*)"')
IP_RE = re.compile(r'<IP>([^<]+)</IP>', re.I)

def parse_ccm(text):
    """UECS の CCM（XML）から (種類, 属性, 値, 送り主IP) を取り出す"""
    m = DATA_RE.search(text)
    if not m:
        return None
    attrs = dict(ATTR_RE.findall(m.group(1)))
    ip = IP_RE.search(text)
    try:
        val = float(m.group(2).strip())
    except ValueError:
        return None
    return attrs.get('type', ''), attrs, val, (ip.group(1).strip() if ip else '')

def vpd(t, h):
    """飽差 g/m3（アプリの画面と同じ式）"""
    if t is None or h is None:
        return None
    es = 6.1078 * math.pow(10, (7.5 * t) / (t + 237.3))
    return round(217 * es / (t + 273.15) * (1 - h / 100), 1)

def post(cfg, rows):
    body = json.dumps({'key': cfg['key'], 'rows': rows}).encode('utf-8')
    req = urllib.request.Request(cfg['post_url'], data=body, headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=60) as r:   # Google の転送（302）は自動でたどる
        res = json.loads(r.read().decode('utf-8'))
    if not res.get('ok'):
        raise RuntimeError(res.get('error', '応答エラー'))
    return res

def open_socket():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(('', PORT))
    s.settimeout(1.0)
    return s

def scan(sec):
    s = open_socket()
    seen = {}
    end = time.time() + sec
    log(f'{sec}秒間 受信します（送りません）…')
    while time.time() < end:
        try:
            data, addr = s.recvfrom(4096)
        except socket.timeout:
            continue
        r = parse_ccm(data.decode('utf-8', 'replace'))
        if not r:
            continue
        typ, attrs, val, ip = r
        k = (ip or addr[0], typ, attrs.get('room'), attrs.get('region'), attrs.get('order'))
        seen[k] = val
    for k in sorted(seen):
        print(f'IP={k[0]:15} 種類={k[1]:22} room={k[2]} region={k[3]} order={k[4]}  値={seen[k]}')
    if not seen:
        print('何も届きませんでした。ファイアウォール（UDP 16520）と、同じLANにいるかを確認してください。')

def main(dry=False):
    cfg = load_config()
    houses, types = cfg['houses'], cfg['types']
    interval = int(cfg.get('interval_sec', 300))
    outside_from = cfg.get('outside_from', '3号')
    latest = {}   # (house, 項目) -> (値, 受け取った時刻)
    queue = []
    s = open_socket()
    log(f'開始（{"送らない確認モード" if dry else "本番"}）。{interval}秒ごとに送ります。')
    next_send = time.time() + 30   # 最初は30秒後に1回送る
    while True:
        try:
            data, addr = s.recvfrom(4096)
            r = parse_ccm(data.decode('utf-8', 'replace'))
            if r:
                typ, attrs, val, ip = r
                house = houses.get(ip) or houses.get(addr[0])
                item = types.get(typ.split('.')[0])
                if house and item:
                    latest[(house, item)] = (val, time.time())
        except socket.timeout:
            pass
        except OSError as e:
            log(f'受信エラー: {e}')
            time.sleep(5)

        if time.time() < next_send:
            continue
        next_send = time.time() + interval
        now = time.time()
        t_ms = int(now // 60 * 60 * 1000)   # 分単位にそろえる（今までのログと同じ）
        def get(h, k):
            v = latest.get((h, k))
            return v[0] if v and now - v[1] < FRESH_SEC else None
        rows = []
        for h in sorted(set(houses.values())):
            t, hu, c = get(h, 'temp'), get(h, 'hum'), get(h, 'co2')
            if t is None and hu is None and c is None:
                continue
            rows.append({'t': t_ms, 'house': h,
                         'temp': None if t is None else round(t, 1),
                         'hum': None if hu is None else round(hu),
                         'co2': None if c is None else round(c),
                         'vpd': vpd(t, hu), 'src': 'uecs'})
        ot = get(outside_from, 'out_temp')
        if ot is not None:
            rows.append({'t': t_ms, 'house': '外気', 'temp': round(ot, 1), 'src': 'uecs:' + outside_from})
        # 日射は「ログ」に列が無いので、今は手元のファイルに残すだけ（アプリへの追加は確認後）
        for h in sorted(set(houses.values())):
            rad = get(h, 'rad')
            if rad is not None:
                with open(os.path.join(HERE, 'radiation.csv'), 'a', encoding='utf-8') as f:
                    f.write(f'{datetime.fromtimestamp(now):%Y-%m-%d %H:%M},{h},{rad}\n')
        if not rows:
            log('送る値がありません（UECS から届いていない）')
            continue
        if dry:
            for r in rows:
                log('送る予定: ' + json.dumps(r, ensure_ascii=False))
            continue
        queue = (queue + rows)[-QUEUE_MAX:]
        try:
            res = post(cfg, queue)
            log(f'送信OK {res.get("added")}行')
            queue = []
        except Exception as e:
            log(f'送信できませんでした（次回まとめて再送・{len(queue)}行待ち）: {e}')

if __name__ == '__main__':
    a = sys.argv[1:]
    if a and a[0] == '--scan':
        scan(int(a[1]) if len(a) > 1 else 60)
    else:
        while True:   # 思わぬエラーで止まっても1分後にやり直す
            try:
                main(dry='--dry' in a)
            except KeyboardInterrupt:
                break
            except Exception as e:
                log(f'止まったので1分後に再開します: {e!r}')
                time.sleep(60)
