// 野菜の全国市況（スマホ用）＋ 高知・宮崎の今日の市況
// 全国の画面とデータは GitHub から、高知・宮崎は市場の公式PDFから、開くたびに最新を読み込みます。
// 選んだ品目はこの Google アカウントに保存します。
// 高知・宮崎の数字は市場の公表資料です。公開範囲は「自分のみ」で使ってください。
const PAGE = 'https://raw.githubusercontent.com/akb69bka-tech/toresabi/main/shikyo/index.html';
const KOCHI = 'https://www.city.kochi.kochi.jp';
const KOCHI_LIST = KOCHI + '/soshiki/106/seikakako.html';
const MIYAZAKI_PDF = 'https://www.maru-miya.co.jp/sikyo/v_sikyo.pdf';

function doGet() {
  const html = UrlFetchApp.fetch(PAGE).getContentText('UTF-8');
  const tag = '<script src="data/market.js"></script>';
  if (html.indexOf(tag) < 0) throw new Error('画面の形が変わったため開けません。');
  const saved = PropertiesService.getUserProperties().getProperty('items') || '[]';
  const seed = JSON.stringify(saved).replace(/</g, '\\u003c');
  const add = '<script>(' + keepItems + ')(' + seed + ');(' + localMarkets + ')();</script>';
  return HtmlService.createHtmlOutput(html.split(tag).join(add))
    .setTitle('野菜の全国市況')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function saveItems(text) {
  const list = JSON.parse(text);
  if (!Array.isArray(list) || text.length > 8000) throw new Error('保存できない内容です。');
  PropertiesService.getUserProperties().setProperty('items', text);
}

// 市場のPDFを取ってきて画面に渡す
function getPdfs(place) {
  let urls = [MIYAZAKI_PDF];
  if (place === 'kochi') {
    const html = UrlFetchApp.fetch(KOCHI_LIST).getContentText('UTF-8');
    urls = ['せり', '相対'].map(function (kind) {
      const re = new RegExp('href="(/uploaded/[^"]+\\.pdf)"[^>]*>[^<]*売買取引結果[^<]*' + kind, 'g');
      let m, last = null;
      while ((m = re.exec(html))) last = m[1];   // 一番下が最新
      if (!last) throw new Error('高知市のページに市況が見つかりません。');
      return KOCHI + last;
    });
  }
  return urls.map(function (u) {
    return { url: u, data: Utilities.base64Encode(UrlFetchApp.fetch(u).getBlob().getBytes()) };
  });
}

/* ===== ここから下はスマホの画面側で動く部分 ===== */

function keepItems(v) {
  let t;
  Object.defineProperty(window, 'localStorage', { value: {
    getItem: function () { return v; },
    setItem: function (k, x) {
      v = x; clearTimeout(t);
      t = setTimeout(function () { google.script.run.saveItems(v); }, 400);
    }
  } });
}

function localMarkets() {
  const LIB = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
  const SRI = 'sha384-OemFRmhjDZwhIKuUld0HJozkF2YErsgDaCL41trxGQZt4/WgnopJQqQl2DvDZ07Z';
  const PLACES = {
    kochi: { name: '高知', title: '高知市中央卸売市場', page: 'https://www.city.kochi.kochi.jp/soshiki/106/seikakako.html' },
    miyazaki: { name: '宮崎', title: '宮崎中央青果（宮崎市）', page: 'https://www.maru-miya.co.jp/sikyo/v_sikyo.pdf' }
  };
  // 市場の表の品名 → アプリの品目名（ひらがなにそろえてから引く）
  const SAME = { 大根: 'だいこん', 洋にんじん: 'にんじん', 人参: 'にんじん', 牛蒡: 'ごぼう', 蓮根: 'れんこん', 白菜: 'はくさい',
    水菜: 'みずな', 小松菜: 'こまつな', ちんげん菜: 'ちんげんさい', ほうれん草: 'ほうれんそう', 法蓮草: 'ほうれんそう', 青ねぎ: 'ねぎ',
    白ねぎ: 'ねぎ', やっこねぎ: 'ねぎ', 春菊: 'しゅんぎく', 胡瓜: 'きゅうり', 南瓜: 'かぼちゃ', 茄子: 'なす', ししとう: 'ししとうがらし',
    馬鈴薯: 'ばれいしょ', めーくいん: 'ばれいしょ', 甘藷: 'かんしょ', 里芋: 'さといも', 長芋: 'やまのいも', 玉葱: 'たまねぎ',
    生しいたけ: '生しいたけ', 原木椎茸: '生しいたけ', 菌床椎茸: '生しいたけ', えのきだけ: 'えのきだけ', えのき茸: 'えのきだけ',
    ぶなしめじ: 'しめじ', きぬさや: 'さやえんどう', いんげん: 'さやいんげん', 枝豆: 'えだまめ', たけのこ: 'たけのこ', すいーとこーん: 'スイートコーン' };
  const hira = s => s.normalize('NFKC').replace(/[\s　]/g, '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96));
  const itemOf = s => hira(SAME[hira(s)] || s);   // くらべるときは両方ともひらがなにそろえる
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const yen = n => (n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString('ja-JP'));
  const got = {};
  let place = '', all = false, box, tabs;

  /* ---- PDFを読む ---- */
  let lib;
  function loadLib() {
    lib = lib || new Promise((ok, ng) => {
      const s = document.createElement('script');
      s.src = LIB + 'legacy/build/pdf.min.js'; s.integrity = SRI; s.crossOrigin = 'anonymous';
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIB + 'legacy/build/pdf.worker.min.js'; ok(window.pdfjsLib); };
      s.onerror = () => { lib = null; ng(new Error('PDFを読む部品を取れませんでした。')); };
      document.head.append(s);
    });
    return lib;
  }
  async function words(b64) {
    const pdf = await loadLib();
    const doc = await pdf.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)), cMapUrl: LIB + 'cmaps/', cMapPacked: true }).promise;
    const t = await (await doc.getPage(1)).getTextContent();
    return t.items.filter(i => i.str.trim()).map(i => ({ c: i.transform[4] + i.width / 2, y: i.transform[5], s: i.str.normalize('NFKC').trim() }));
  }
  const num = s => { const n = parseFloat((s || '').replace(/,/g, '')); return isNaN(n) ? null : n; };
  const near = (list, c) => list.reduce((a, b) => (Math.abs(b.c - c) < Math.abs(a.c - c) ? b : a));
  const changed = () => new Error('公式の表の作りが変わったようです。');
  // 各文字を、見出しの一番近い列に入れる
  function columns(line, heads) {
    const o = {};
    line.forEach(w => { const k = near(heads, w.c).s; o[k] = (o[k] || '') + w.s; });
    return o;
  }
  function row(name, note, o, unit) {
    const r = { name: name, note: note, hi: num(o['高値']), mid: num(o['中値']), lo: num(o['安値']), unit: unit, item: itemOf(name) };
    return r.hi == null && r.mid == null && r.lo == null ? null : r;
  }
  function dateOf(ws, re, base) {
    const m = ws.map(w => w.s).join('').replace(/\s/g, '').match(re);
    if (!m) throw changed();
    return [+m[1] + base, +m[2], +m[3]];
  }

  function readKochi(ws) {
    const top = ws.find(w => w.s === '高値');
    const heads = top && ws.filter(w => Math.abs(w.y - top.y) < 3 && w.s !== '品名');
    if (!heads || heads.map(h => h.s).sort().join() !== ['産地', '数量(トン)', '単位', '高値', '中値', '安値'].sort().join()) throw changed();
    const starts = ws.filter(w => w.c < 62 && w.y < top.y && /^\d+$/.test(w.s)).sort((a, b) => b.y - a.y);
    const rows = [];
    for (let i = 0; i < starts.length; i++) {
      if (+starts[i].s !== i + 1) break;          // 番号が1に戻ったら果物の表
      const line = ws.filter(w => Math.abs(w.y - starts[i].y) < 4).sort((a, b) => a.c - b.c);
      const kind = line.find(w => w.c > 62 && w.c < 95);
      const name = line.filter(w => w.c >= 95 && w.c < 235).map(w => w.s).join('');
      const o = columns(line.filter(w => w.c >= 235), heads);
      const r = kind && name && row(name, kind.s + '・' + o['産地'], o, o['単位']);
      if (r) rows.push(r);
    }
    return { date: dateOf(ws, /令和(\d+)年(\d+)月(\d+)日/, 2018), rows: rows };
  }

  function readMiyazaki(ws) {
    const tops = ws.filter(w => w.s === '高値').sort((a, b) => a.c - b.c);
    if (tops.length !== 2) throw changed();
    const heads = ws.filter(w => Math.abs(w.y - tops[0].y) < 3 && /産地名|入荷量|高値|中値|安値|量目|規格|概況/.test(w.s)).sort((a, b) => a.c - b.c);
    if (heads.map(h => h.s).join() !== Array(2).fill('産地名,入荷量,高値,中値,安値,量目,規格,概況').join()) throw changed();
    const H = 13.22, y0 = tops[0].y - 13, at = y => (y0 - y) / H;
    const rows = [];
    [0, 1].forEach(side => {
      const hs = heads.slice(side * 8, side * 8 + 8), left = side ? heads[7].c + 8 : 0;
      const mine = ws.filter(w => w.y < tops[0].y - 5 && w.c > left && w.c < hs[7].c + 13);
      const edge = hs[0].c - (side ? 39 : 40);      // これより左が品目、右が「ハウス」などの細かい種類
      let labels = mine.filter(w => w.c < edge).map(w => ({ s: w.s, r: Math.round(at(w.y) * 2) / 2 })).sort((a, b) => a.r - b.r);
      const g = labels.findIndex(l => l.s === 'グリーン');
      if (g >= 0) { labels[g] = { s: 'グリーンボール', r: 18.5 }; labels = labels.filter(l => l.s !== 'ボール'); }
      const owner = {};
      if (side === 0) {                             // 左側は枠がすき間なく並ぶので、枠の中心から範囲を決める
        if (!labels.length || labels[0].s !== '大根' || labels[0].r !== 1) throw changed();
        [0, 1, 2, 3].forEach(r => { owner[r] = '大根'; });
        let next = 4;
        labels.slice(1).forEach(l => {
          const end = 2 * l.r - next;
          if (end < next || end > next + 4) throw changed();
          for (; next <= end; next++) owner[next] = l.s;
        });
      } else {
        for (let r = 0; r < 49; r++) {
          // 品目名は枠の真ん中にある。反対側の行までの間に別の品目名がなければ、その枠の行とみなす
          const fit = labels.filter(l => {
            const d = Math.abs(l.r - r);
            return d <= 1.5 && !labels.some(m => m !== l &&
              [Math.floor(m.r), Math.ceil(m.r)].some(c => c >= l.r - d && c <= l.r + d));
          });
          const own = fit.filter(l => Math.abs(l.r - r) <= 0.5);
          if (fit.length) owner[r] = (own.length ? own : fit).map(l => l.s).join('か');   // 決められないときは両方出す
        }
      }
      for (let r = 0; r < 49; r++) {
        const line = mine.filter(w => w.c >= edge && Math.abs(at(w.y) - r) < 0.4);
        const o = columns(line.filter(w => w.c > hs[0].c - 14), hs);
        if (!o['高値'] && !o['中値'] && !o['安値']) continue;
        const sub = line.filter(w => w.c <= hs[0].c - 14).map(w => w.s).join('');
        const v = row(owner[r] || '', [sub, o['産地名']].filter(Boolean).join('・'), o, o['量目'] || o['規格']);
        if (!v) continue;
        if (!owner[r]) throw changed();
        rows.push(v);
      }
    });
    return { date: dateOf(ws, /(20\d\d)年(\d+)月(\d+)日/, 0), rows: rows };
  }

  async function load(p) {
    got[p] = { state: 'loading' }; draw();
    try {
      const files = await new Promise((ok, ng) => google.script.run.withSuccessHandler(ok).withFailureHandler(ng).getPdfs(p));
      const res = [];
      for (const f of files) res.push((p === 'kochi' ? readKochi : readMiyazaki)(await words(f.data)));
      const rows = [].concat(...res.map(r => r.rows));
      if (!rows.length || rows.some(r => r.hi != null && r.lo != null && r.hi < r.lo)) throw changed();
      if (res.some(r => r.date.join() !== res[0].date.join())) throw new Error('せりと相対の日付がそろっていません。');
      if (p === 'kochi') rows.sort((a, b) => a.item.localeCompare(b.item, 'ja'));
      got[p] = { state: 'ok', date: res[0].date, rows: rows, urls: files.map(f => f.url) };
    } catch (e) { got[p] = { state: 'error', message: e.message || String(e) }; }
    draw();
  }

  /* ---- 画面 ---- */
  function price(r) {
    const m = (r.unit || '').match(/^([\d.]+)(kg|k|g)$/i);
    const k = m ? 1 / (m[1] * (m[2].toLowerCase() === 'g' ? 0.001 : 1)) : 1;
    const f = n => (n == null ? '' : yen(n * k));
    return { range: r.hi == null && r.lo == null ? '' : f(r.lo) + '〜' + f(r.hi), mid: f(r.mid), per: m ? 'kg' : r.unit || '単位不明' };
  }
  const picks = () => { try { return JSON.parse(localStorage.getItem()) || []; } catch (e) { return []; } };
  const show = d => (all ? d.rows : d.rows.filter(r => picks().some(n => hira(n) === r.item)));
  const day = d => d[0] + '年' + d[1] + '月' + d[2] + '日';
  function draw() {
    document.body.classList.toggle('local', !!place);
    tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === place));
    box.hidden = !place || !document.getElementById('picker').hidden;
    if (!place) return;
    const P = PLACES[place], d = got[place];
    const link = `<p class="sub">出典: <a href="${P.page}" target="_blank" rel="noopener">${P.title}の公表資料</a>を加工して作成</p>`;
    if (!d || d.state === 'loading') { box.innerHTML = '<p>公式の表を読み込んでいます…</p>'; return; }
    if (d.state === 'error') {
      box.innerHTML = `<h2>${P.title}</h2><p>市況を読み込めませんでした。${esc(d.message)}</p><p><a href="${P.page}" target="_blank" rel="noopener">公式の表を開く</a></p><button data-retry>もう一度読み込む</button>`;
      return;
    }
    const rows = show(d), now = new Date(Date.now() + 324e5);
    const today = [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()].join() === d.date.join();
    box.innerHTML = `<h2>${P.title}</h2><p>${day(d.date)}の市況${today ? '（今日）' : '（公表されている一番新しい分）'}</p>
<label class="row"><input type="checkbox" data-all ${all ? 'checked' : ''}> 選んでいない品目も全部見る</label>` +
      (rows.length ? `<table><thead><tr><th>品目</th><th>安値〜高値</th><th>中値</th></tr></thead><tbody>${rows.map(r => {
        const v = price(r);
        return `<tr><td>${esc(r.name)}<br><span class="sub">${esc(r.note)}</span></td><td>${v.range || '－'}<br><span class="sub">円/${esc(v.per)}</span></td><td>${v.mid || '－'}</td></tr>`;
      }).join('')}</tbody></table>` : '<p>選んだ品目は、この市場の表に値段が出ていません。</p>') +
      '<p class="sub">箱ごとの値段を1kgあたりに直しています。束で売るものは、束の値段のままです。</p>' + link;
  }
  function text() {
    const d = got[place], P = PLACES[place];
    return [`【野菜市況】${day(d.date)} ${P.title}`].concat(show(d).map(r => {
      const v = price(r);
      return `・${r.name}（${r.note}）: ${v.range ? v.range + '円' : ''}${v.range && v.mid ? '、' : ''}${v.mid ? '中値' + v.mid + '円' : ''}/${v.per}`;
    }), `出典: ${P.title}の公表資料を加工して作成`).join('\n');
  }
  async function copy(b) {
    const d = got[place]; let ok = false;
    if (d && d.state === 'ok') {
      const t = text();
      try { await navigator.clipboard.writeText(t); ok = true; } catch (e) {
        const a = document.createElement('textarea'); a.value = t; document.body.append(a); a.select(); ok = document.execCommand('copy'); a.remove();
      }
    }
    b.textContent = ok ? 'コピーしました' : 'コピーできませんでした';
    setTimeout(() => { b.textContent = '報告文をコピー'; }, 2000);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const css = document.createElement('style');
    css.textContent = 'body.local #report,body.local #source,body.local #asof{display:none!important}#tabs button[aria-pressed=true]{background:var(--soft);border-color:var(--accent);font-weight:700}#localBox td{vertical-align:top}#localBox td:first-child{white-space:normal}#localBox input{width:20px;height:20px}';
    document.head.append(css);
    tabs = document.createElement('div');
    tabs.id = 'tabs'; tabs.className = 'row noprint'; tabs.style.marginTop = '14px';
    tabs.innerHTML = '<button data-p="">全国</button><button data-p="kochi">高知</button><button data-p="miyazaki">宮崎</button>';
    box = document.createElement('section'); box.id = 'localBox'; box.className = 'panel'; box.hidden = true;
    document.querySelector('header').after(tabs, box);
    tabs.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      place = b.dataset.p;
      if (place && (!got[place] || got[place].state === 'error')) load(place); else draw();
    };
    box.onclick = e => { if (e.target.closest('[data-retry]')) load(place); };
    box.onchange = e => { if (e.target.matches('[data-all]')) { all = e.target.checked; draw(); } };
    const c = document.getElementById('copy');
    c.addEventListener('click', e => { if (place) { e.stopImmediatePropagation(); copy(c); } }, true);
    new MutationObserver(draw).observe(document.getElementById('picker'), { attributes: true, attributeFilter: ['hidden'] });
    draw();
  });
}
