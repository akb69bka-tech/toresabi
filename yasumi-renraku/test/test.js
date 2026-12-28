// サーバー側（Code.gs）の動作テスト:  node yasumi-renraku/test/test.js
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const { makeGas, loadCode } = require('./mock-gas.js');
const SRC = fs.readFileSync(path.join(__dirname, '../Code.gs'), 'utf8');
const quiet = { error() {}, log() {} };

function start() {
  let now = new Date('2026-12-28T10:00:00+09:00');
  const gas = makeGas({ now: () => now, console: quiet }), app = loadCode(gas, SRC);
  app.menuSetup(); gas.prompts.push('123456'); app.menuPin();
  const key = gas.store.TABLET_KEY;
  const raw = (n, a, k = key) => { const r = JSON.parse(JSON.stringify(app.api(n, k, a))); assert(!gas.ctl.locked, 'ロックが残った'); return r; };
  const ok = (n, a, k) => { const r = raw(n, a, k); assert(r.ok, n + ': ' + r.message); return r.data; };
  const token = ok('login', { pin: '123456' }).token;
  const adm = (n, a) => ok(n, a, token), admRaw = (n, a) => raw(n, a, token);
  adm('saveEmployee', { name: '山田 花子' }); adm('saveEmployee', { name: '佐藤 一郎' });
  const line = () => {
    adm('saveToken', { token: 'x'.repeat(60) });
    app.doPost({ parameter: { k: gas.store.WEBHOOK_KEY }, postData: { contents: JSON.stringify({ events: [{ type: 'message', replyToken: 'r', source: { type: 'group', groupId: 'G1', userId: 'U1' }, message: { type: 'text', text: '登録　' + gas.store.LINE_CODE } }] }) } });
    gas.sent.length = 0;
  };
  const b = ok('boot');
  return { gas, app, key, raw, ok, adm, admRaw, token, line, emp: b.employees, types: b.types, setNow: t => { now = new Date(t); }, rec: () => gas.sheets['記録'].data.slice(1) };
}
const T = {
  '初期設定で4つのシートと選択肢ができる'() {
    const x = start();
    assert.deepStrictEqual(Object.keys(x.gas.sheets), ['記録', '勤怠', '勤怠日別', '従業員', 'ボタン', '体調', '設定', '個人_山田 花子', '個人_佐藤 一郎']);
    assert.deepStrictEqual(x.types.map(t => t.name), ['休み', '午前休み', '午後休み', '時間を決めて来ます']);
    x.app.menuSetup(); // もう一度押しても壊れない
    assert.strictEqual(x.ok('boot').types.length, 4); assert.strictEqual(x.gas.store.TABLET_KEY, x.key);
  },
  '休みを送ると記録と LINE に入る'() {
    const x = start(); x.line();
    assert.strictEqual(x.ok('submit', { emp: x.emp[0].id, date: '2027-01-05', type: x.types[0].id }).line, '送信済み');
    const r = x.rec()[0];
    assert.deepStrictEqual(r.slice(1, 11), ['2026/12/28 10:00:00', '山田 花子', '2027/01/05', '火', '休み', '', '', '有効', '2026/12/28 10:00:00', '送信済み']);
    assert.strictEqual(x.gas.sent[0].body.to, 'G1');
    assert.strictEqual(x.gas.sent[0].body.messages[0].text, '【連絡】山田 花子さん\n1月5日(火)\n休み');
    assert.deepStrictEqual(x.ok('plans', {}).map(p => [p.date, p.emp, p.label, p.off]), [['2027-01-05', '山田 花子', '休み', true]]);
  },
  '変更すると前の行は「変更前」、取り消しは「取消」で残る'() {
    const x = start(); x.line(); const e = x.emp[0].id;
    x.ok('submit', { emp: e, date: '2027-01-05', type: x.types[0].id });
    x.ok('submit', { emp: e, date: '2027-01-05', type: x.types[3].id, start: '08:30', end: '12:00' });
    assert.deepStrictEqual(x.rec().map(r => r[8]), ['変更前', '有効']);
    assert.strictEqual(x.gas.sent[1].body.messages[0].text, '【変更】山田 花子さん\n1月5日(火)\n休み\n → 時間を決めて来ます 8:30〜12:00');
    x.ok('cancel', { emp: e, date: '2027-01-05' });
    assert.deepStrictEqual(x.rec().map(r => r[8]), ['変更前', '取消']);
    assert(/とりけし/.test(x.gas.sent[2].body.messages[0].text));
    x.ok('cancel', { emp: e, date: '2027-01-05' }); assert.strictEqual(x.gas.sent.length, 3);
  },
  '同じ内容の二度送りは増えない'() {
    const x = start(); x.line(); const a = { emp: x.emp[0].id, date: '2027-01-05', type: x.types[0].id };
    x.ok('submit', a); x.ok('submit', a);
    assert.strictEqual(x.rec().length, 1); assert.strictEqual(x.gas.sent.length, 1);
  },
  'LINE が止まっていても記録は残り、送り直せる'() {
    const x = start(); x.line(); const a = { emp: x.emp[0].id, date: '2027-01-05', type: x.types[0].id };
    x.gas.ctl.lineDown = true; assert.strictEqual(x.ok('submit', a).line, '失敗');
    x.gas.ctl.lineDown = false; x.gas.ctl.lineCode = 429; assert.strictEqual(x.ok('submit', a).line, '失敗'); assert(/上限/.test(x.rec()[0][10]));
    x.gas.ctl.lineCode = 200; assert.strictEqual(x.ok('submit', a).line, '送信済み');
    assert.strictEqual(x.rec().length, 1); assert.strictEqual(x.rec()[0][10], '送信済み');
  },
  '選べない日・おかしな時間は断る'() {
    const x = start(), e = x.emp[0].id, t = x.types;
    for (const d of ['2026-12-27', '2027-04-01', '2027-02-30', '', null]) assert(!x.raw('submit', { emp: e, date: d, type: t[0].id }).ok, d);
    assert(x.raw('submit', { emp: e, date: '2026-12-28', type: t[0].id }).ok); assert(x.raw('submit', { emp: e, date: '2027-03-31', type: t[0].id }).ok);
    for (const [s, n] of [['12:00', '8:00'], ['8:00', '8:00'], ['4:00', '8:00'], ['8:00', '21:00'], ['', '']]) assert(!x.raw('submit', { emp: e, date: '2027-01-06', type: t[3].id, start: s, end: n }).ok);
    x.adm('saveSettings', { lead: '3' });
    assert(!x.raw('submit', { emp: e, date: '2026-12-30', type: t[0].id }).ok); assert(x.raw('submit', { emp: e, date: '2026-12-31', type: t[0].id }).ok);
    assert(!x.raw('cancel', { emp: e, date: '2026-12-28' }).ok);
  },
  '日本時間の夜中でも日付がずれない'() {
    const x = start(); x.setNow('2027-01-01T00:10:00+09:00');
    const b = x.ok('boot'); assert.strictEqual(b.today, '2027-01-01'); assert.strictEqual(b.max, '2027-04-30');
  },
  '鍵・暗証番号がないと何もできない'() {
    const x = start();
    for (const k of ['', null, 'x', undefined]) { const r = JSON.parse(JSON.stringify(x.app.api('boot', k, {}))); assert(!r.ok); }
    assert(!x.raw('admin', {}, x.key).ok); assert(!x.raw('admin', {}, 'x').ok);
    for (const n of ['constructor', 'toString', '__proto__', 'setPin_']) assert(!x.raw(n, {}).ok);
    const locked = JSON.parse(x.app.doGet({ parameter: {} }).boot); assert.deepStrictEqual(locked, { locked: true, ready: true, key: '' });
    const page = x.app.doGet({ parameter: { k: x.key } }).boot; assert(JSON.parse(page).employees.length === 2);
    assert(!JSON.stringify(x.adm('admin')).includes('x'.repeat(60)));
    for (let i = 0; i < 5; i++) assert(!x.raw('login', { pin: '000000' }).ok);
    assert(x.raw('login', { pin: '123456' }).ok, '何回まちがえても、正しければ入れる');
    x.gas.prompts.push('9999'); x.app.menuPin(); assert(x.raw('login', { pin: '９９９９' }).ok);
  },
  '最初の暗証番号は 1234。見せる用は前の番号から 1 回だけ入れ替わり、自分で変えた番号は残る'() {
    const boot = (gas, pin) => { const app = loadCode(gas, SRC.replace("{ demo: false, pin: '' }", `{ demo: true, pin: '${pin}' }`)); app.doGet({ parameter: {} }); return app; };
    const can = (app, gas, pin) => app.api('login', gas.store.TABLET_KEY, { pin }).ok;
    const g = makeGas({ console: quiet }), a = loadCode(g, SRC); a.menuSetup(); assert(can(a, g, '1234')); assert(g.ui.alerts.join().includes('1234'));
    g.prompts.push('5678'); a.menuPin(); a.menuSetup(); assert(can(a, g, '5678') && !can(a, g, '1234'), '初期設定をもう一度押しても戻らない');
    const d = makeGas({ console: quiet }); let b = boot(d, '888888'); delete d.store.PRESET_PIN; d.cache.ng_pin = '5';
    b = boot(d, '1234'); assert(can(b, d, '1234') && !can(b, d, '888888')); d.prompts.push('7777'); b.menuPin(); b = boot(d, '1234'); assert(can(b, d, '7777') && !can(b, d, '1234'));
  },
  '公開される関数は決めたものだけ'() {
    const pub = [...SRC.matchAll(/^function (\w+)/gm)].map(m => m[1]).filter(n => !n.endsWith('_'));
    assert.deepStrictEqual(pub.sort(), ['api', 'doGet', 'doPost', 'menuDays', 'menuPin', 'menuSetup', 'onOpen']);
  },
  '従業員の追加・改名・かくす・消す・並べかえ'() {
    const x = start(), names = () => x.ok('boot').employees.map(e => e.name);
    assert(!x.admRaw('saveEmployee', { name: ' 山田 花子 ' }).ok); assert(!x.admRaw('saveEmployee', { name: ' = ' }).ok);
    x.adm('saveEmployee', { name: '=IMPORTXML(1)' }); assert.deepStrictEqual(names(), ['山田 花子', '佐藤 一郎', 'IMPORTXML(1)']);
    const id = x.ok('boot').employees[2].id;
    x.adm('move', { kind: 'emp', id, up: true }); x.adm('move', { kind: 'emp', id, up: true }); x.adm('move', { kind: 'emp', id, up: true });
    assert.deepStrictEqual(names(), ['IMPORTXML(1)', '山田 花子', '佐藤 一郎']);
    x.adm('saveEmployee', { id, name: '鈴木', show: false }); assert.deepStrictEqual(names(), ['山田 花子', '佐藤 一郎']);
    assert(!x.raw('submit', { emp: id, date: '2027-01-05', type: x.types[0].id }).ok);
    x.adm('saveEmployee', { id, name: '鈴木', show: true }); x.ok('submit', { emp: id, date: '2027-01-05', type: x.types[0].id });
    x.adm('remove', { kind: 'emp', id }); assert.deepStrictEqual(names(), ['山田 花子', '佐藤 一郎']);
    assert.strictEqual(x.adm('month', { ym: '2027-01' })[0].emp, '鈴木');
  },
  'シートに手で書いた名前・日付も読める'() {
    const x = start(); x.gas.sheets['従業員'].data.push(['手書き 太郎', '', '', '']); x.gas.sheets['従業員'].data.push(['コピー 次郎', '表示', x.emp[0].color, x.emp[0].id]);
    const b = x.ok('boot'); assert.strictEqual(b.employees.length, 4); assert.strictEqual(new Set(b.employees.map(e => e.id)).size, 4); assert.strictEqual(b.employees[0].id, x.emp[0].id);
    assert.strictEqual(new Set(b.employees.map(e => e.color)).size, 4); assert(x.gas.sheets['個人_手書き 太郎']);
    x.gas.sheets['記録'].data.push(['', '', '山田 花子', '2027/1/7', '木', '休み', '', '', '有効', '', '', x.emp[0].id, '']);
    assert.strictEqual(x.ok('plans', {})[0].date, '2027-01-07');
  },
  '人の色は自動でつき、20人まで重ならない'() {
    const x = start(); for (let i = 3; i <= 21; i++) x.adm('saveEmployee', { name: '人' + i });
    let e = x.ok('boot').employees; assert.strictEqual(new Set(e.slice(0, 20).map(p => p.color)).size, 20); assert.strictEqual(e[20].color, e[0].color);
    const gone = e[4]; x.adm('remove', { kind: 'emp', id: gone.id }); x.adm('saveEmployee', { name: '新人' });
    e = x.ok('boot').employees; assert.strictEqual(e[e.length - 1].color, gone.color, '空いた色を使う');
    x.adm('saveEmployee', { id: e[1].id, name: '佐藤 一郎' }); assert.strictEqual(x.ok('boot').employees[1].color, e[1].color, '名前を直しても色はそのまま');
    x.adm('saveEmployee', { id: e[1].id, name: '佐藤 一郎', color: '#123456' }); assert.strictEqual(x.ok('boot').employees[1].color, '#123456');
    x.adm('move', { kind: 'emp', id: e[1].id, up: true }); assert.strictEqual(x.gas.sheets['従業員'].bg['2,3'], '#123456');
  },
  '個人のシートは名前の変更についていき、消しても残る'() {
    const x = start(), id = x.emp[0].id, sh = x.gas.sheets['個人_山田 花子']; assert(sh.formula.includes("L='" + id + "'")); assert.strictEqual(sh.tab, x.emp[0].color);
    x.adm('saveEmployee', { id, name: '山田 はな' }); assert.strictEqual(x.gas.sheets['個人_山田 はな'], sh);
    x.adm('remove', { kind: 'emp', id }); x.adm('saveEmployee', { name: '山田 はな' });
    assert.strictEqual(x.gas.sheets['個人_山田 はな'], sh); assert.strictEqual(Object.keys(x.gas.sheets).filter(n => /^個人_山田 はな/.test(n)).length, 2);
    x.app.menuSetup(); x.adm('saveEmployee', { name: 'もう一人' }); assert.strictEqual(Object.keys(x.gas.sheets).filter(n => /^個人_/.test(n)).length, 4);
  },
  'みんなの予定：休みと来る連絡を分け、見せない設定なら本人の分だけ'() {
    const x = start(), go = (e, t, d = '2027-01-05') => x.ok('submit', { emp: x.emp[e].id, date: d, type: x.types[t].id, start: '8:00', end: '12:00' });
    go(1, 0); go(0, 3); go(0, 1, '2027-01-04');
    assert.deepStrictEqual(x.ok('plans', {}).map(p => [p.date.slice(8), p.emp, p.off, p.empColor]), [['04', '山田 花子', true, x.emp[0].color], ['05', '山田 花子', false, x.emp[0].color], ['05', '佐藤 一郎', true, x.emp[1].color]]);
    assert(x.ok('plans', {}).every(p => !('line' in p)));
    x.adm('saveSettings', { share: 'しない' }); assert.deepStrictEqual(x.ok('plans', { emp: x.emp[1].id }).map(p => p.emp), ['佐藤 一郎']); assert.strictEqual(x.ok('plans', {}).length, 0);
    assert.strictEqual(x.adm('month', { ym: '2027-01' }).length, 3);
  },
  'お見せする用は、鍵なしで開けて LINE の文を画面に出す（本番は出さない）'() {
    const gas = makeGas({ console: quiet }), app = loadCode(gas, SRC.replace("{ demo: false, pin: '' }", "{ demo: true, pin: '4321' }"));
    const b = JSON.parse(app.doGet({ parameter: {} }).boot); assert(b.key && b.types.length === 4); assert(app.api('login', '', { pin: '4321' }).ok);
    const x = start(); assert(!('preview' in x.ok('submit', { emp: x.emp[0].id, date: '2027-01-05', type: x.types[0].id })));
  },
  'ボタンと設定を変えられる'() {
    const x = start();
    x.adm('saveType', { name: '有休', color: '青', show: true, time: false });
    x.adm('saveType', { name: '夕方だけ', color: '緑', show: true, time: true, start: '15:00', end: '18:00' });
    const t = x.ok('boot').types; assert.deepStrictEqual(t.slice(4).map(a => [a.name, a.time, a.start]), [['有休', false, ''], ['夕方だけ', true, '15:00']]);
    assert(!x.admRaw('saveType', { name: '夜', color: '緑', time: true, start: '19:00', end: '22:00' }).ok);
    x.adm('saveSettings', { farm: '試験農園', last: '22:00', step: '15' }); x.adm('saveType', { name: '夜', color: '緑', time: true, start: '19:00', end: '22:00' });
    assert.strictEqual(x.ok('boot').settings.farm, '試験農園'); assert.strictEqual(x.ok('boot').settings.step, 15);
    assert(!x.admRaw('saveSettings', { step: '0' }).ok); assert(!x.admRaw('saveSettings', { first: '23:00' }).ok);
  },
  'LINE の送り先は鍵と合言葉がそろったときだけ登録'() {
    const x = start(), post = (k, text, src) => x.app.doPost({ parameter: { k }, postData: { contents: JSON.stringify({ events: [{ type: 'message', source: src || { userId: 'U9' }, message: { type: 'text', text } }] }) } });
    const n = () => x.adm('admin').line.dests; const W = x.gas.store.WEBHOOK_KEY, C = x.gas.store.LINE_CODE;
    post('bad', '登録 ' + C); assert.strictEqual(n().length, 0); post(W, '登録 ' + (C === '111111' ? '222222' : '111111')); post(W, 'こんにちは'); assert.strictEqual(n().length, 0);
    post(W, '登録 ' + C); post(W, '登録' + C); assert.deepStrictEqual(n(), ['園主さん']); assert(/^\d{6}$/.test(C));
    x.app.doPost({ parameter: {} }); // 壊れた受信でも落ちない
    x.adm('saveSettings', { notify: 'しない' }); x.gas.sent.length = 0;
    x.ok('submit', { emp: x.emp[0].id, date: '2027-01-05', type: x.types[0].id }); assert.strictEqual(x.gas.sent.length, 0); assert.strictEqual(x.rec()[0][10], '通知しない設定');
    x.adm('removeDest', { index: 0, name: '園主さん' }); assert.strictEqual(n().length, 0);
  },
  '貼り付け用.gs が最新で、画面の中身が index.html と同じ'() {
    const s = fs.readFileSync(path.join(__dirname, '../貼り付け用.gs'), 'utf8'); assert.strictEqual(s, require('../build-gas.js').build(), 'node build-gas.js を動かしてください');
    assert.strictEqual(new Function(s + '\nreturn INDEX_HTML;')(), fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8').trimEnd());
    const gas = makeGas({ console: quiet }), app = loadCode(gas, s); assert(app.doGet({ parameter: {} }).boot);
  },
  '出勤→休憩→退勤が記録され、働いた時間が出る'() {
    const x = start(); x.line(); const e = x.emp[0].id, H = x.ok('boot').healths, at = t => x.setNow('2026-12-28T' + t + ':20+09:00'), p = (k, h = 0) => x.ok('punch', { emp: e, kind: k, health: H[h].id });
    assert.deepStrictEqual(H.map(h => h.name), ['普通', 'ちょっと疲労', '疲労', '不調']);
    at('08:03'); assert.strictEqual(p('出勤').state, '出勤中'); at('12:00'); p('休憩入り', 1); assert.strictEqual(x.ok('boot').states[e], '休憩中'); at('13:00'); p('休憩戻り'); at('17:10');
    const r = p('退勤'); assert.strictEqual(r.work, '8:07'); assert.strictEqual(r.state, '退勤');
    assert.deepStrictEqual(x.gas.sheets['勤怠'].data[1].slice(2, 9), ['山田 花子', '2026/12/28', '月', '8:03', '出勤', '普通', '有効']);
    assert.deepStrictEqual(x.gas.sheets['勤怠日別'].data[1], ['2026/12/28', '月', '山田 花子', '8:03', '17:10', '60', '8:07', '487', '普通→ちょっと疲労→普通', '', e]); assert.strictEqual(x.gas.sheets['勤怠日別'].data.length, 2);
    assert.strictEqual(x.gas.sent.length, 0, '普段の打刻は LINE に送らない');
    at('18:00'); assert(!x.raw('punch', { emp: e, kind: '出勤', health: H[0].id }).ok); x.adm('saveSettings', { order: '自由' }); p('出勤'); at('19:00'); assert.strictEqual(p('退勤').work, '9:07', '1日に2回出勤しても合計される');
  },
  '順番ちがい・二度押し・体調なしを防ぎ、直前だけ取り消せる'() {
    const x = start(), e = x.emp[0].id, h = x.ok('boot').healths[0].id;
    for (const k of ['退勤', '休憩入り', '休憩戻り', 'x', undefined]) assert(!x.raw('punch', { emp: e, kind: k, health: h }).ok);
    assert(!x.raw('punch', { emp: e, kind: '出勤' }).ok); const a = x.ok('punch', { emp: e, kind: '出勤', health: h }), b = x.ok('punch', { emp: e, kind: '出勤', health: h });
    assert.strictEqual(a.no, b.no); assert.strictEqual(x.gas.sheets['勤怠'].data.length, 2);
    assert(!x.raw('undo', { emp: e, no: 'x' }).ok); assert(!x.raw('undo', { emp: x.emp[1].id, no: a.no }).ok);
    x.ok('undo', { emp: e, no: a.no }); assert.strictEqual(x.ok('boot').states[e], undefined); assert.strictEqual(x.gas.sheets['勤怠'].data[1][8], '取消'); assert.strictEqual(x.gas.sheets['勤怠日別'].data.length, 1);
    x.adm('saveSettings', { ask: '出勤のときだけ' }); assert(!x.raw('punch', { emp: e, kind: '出勤' }).ok); x.ok('punch', { emp: e, kind: '出勤', health: h }); assert(x.raw('punch', { emp: e, kind: '休憩入り' }).ok);
  },
  '順番どおりなら次のものしか押せない。休憩なしの退勤はできる'() {
    const x = start(), e = x.emp[0].id, h = x.ok('boot').healths[0].id, all = ['出勤', '休憩入り', '休憩戻り', '退勤']; let m = 0;
    for (const k of all) {
      x.setNow(new Date(Date.parse('2026-12-28T08:00:00+09:00') + m++ * 3600e3).toISOString());
      const b = x.ok('boot'); const can = k === '休憩入り' ? [k, '退勤'] : [k]; assert.deepStrictEqual(b.next[b.states[e] || ''], can);
      for (const o of all) if (!can.includes(o)) assert(!x.raw('punch', { emp: e, kind: o, health: h }).ok, k + 'の番に' + o);
      x.ok('punch', { emp: e, kind: k, health: h });
    }
    const b = x.ok('boot'); assert.deepStrictEqual(b.next[b.states[e]], []); assert.strictEqual(x.gas.sheets['勤怠日別'].data[1][6], '2:00');
    const f = x.emp[1].id; x.ok('punch', { emp: f, kind: '出勤', health: h }); x.setNow('2026-12-28T15:00:00+09:00'); const r = x.ok('punch', { emp: f, kind: '退勤' }); assert.strictEqual(r.work, '4:00'); assert.strictEqual(r.state, '退勤（休憩なし）');
    assert.deepStrictEqual(x.gas.sheets['勤怠日別'].data[2].slice(3, 7), ['11:00', '15:00', '0', '4:00']); assert(!x.raw('punch', { emp: f, kind: '出勤', health: h }).ok); assert.strictEqual(x.ok('boot').states[f], '退勤（休憩なし）');
  },
  '体調を聞くのは出勤のときだけ。前の呼び名「休憩おわり」の行も読める'() {
    const x = start(), e = x.emp[0].id, b = x.ok('boot'); assert.strictEqual(b.settings.ask, '出勤のときだけ'); assert(!x.raw('punch', { emp: e, kind: '出勤' }).ok);
    x.setNow('2026-12-28T08:00:00+09:00'); x.ok('punch', { emp: e, kind: '出勤', health: b.healths[1].id });
    x.setNow('2026-12-28T12:00:00+09:00'); x.ok('punch', { emp: e, kind: '休憩入り' }); x.setNow('2026-12-28T13:00:00+09:00'); x.ok('punch', { emp: e, kind: '休憩戻り' });
    x.gas.sheets['勤怠'].data[3][6] = '休憩おわり'; x.setNow('2026-12-28T17:00:00+09:00'); assert.strictEqual(x.ok('punch', { emp: e, kind: '退勤' }).work, '8:00');
    assert.strictEqual(x.gas.sheets['勤怠日別'].data[1][8], 'ちょっと疲労');
  },
  '不調は LINE に知らせる（同じ日に何度も送らない）'() {
    const x = start(); x.line(); const e = x.emp[0].id, h = x.ok('boot').healths[3].id;
    const r = x.ok('punch', { emp: e, kind: '出勤', health: h }); assert(r.bad); assert.strictEqual(r.line, '送信済み'); assert(/【体調】山田 花子さん\n10:00 出勤\n体調：不調/.test(x.gas.sent[0].body.messages[0].text)); assert.strictEqual(x.gas.sheets['勤怠'].data[1][9], '送信済み');
    x.ok('punch', { emp: e, kind: '休憩入り', health: h }); assert.strictEqual(x.gas.sent.length, 1);
    x.adm('saveSettings', { punch: 'する' }); x.ok('punch', { emp: e, kind: '休憩戻り', health: x.ok('boot').healths[0].id }); assert.strictEqual(x.gas.sent.length, 2);
    x.adm('saveHealth', { name: '頭が痛い', color: '赤', tell: true }); assert.strictEqual(x.ok('boot').healths.length, 5);
  },
  '押し忘れを管理者が直せて、まとめも作り直せる'() {
    const x = start(), e = x.emp[0].id; x.ok('punch', { emp: e, kind: '出勤', health: x.ok('boot').healths[0].id }); x.setNow('2026-12-29T09:00:00+09:00');
    assert.strictEqual(x.ok('boot').states[e], undefined, '次の日は新しく始まる');
    let d = x.adm('attend', { date: '2026-12-28' }); assert.strictEqual(d.day[0].memo, '退勤の押し忘れ'); assert.strictEqual(d.day.length, 2);
    d = x.adm('fixPunch', { emp: e, date: '2026-12-28', kind: '退勤', time: '17:00' }); assert.strictEqual(d.day[0].work, '7:00'); assert.strictEqual(d.month[0].work, '7:00'); assert.strictEqual(d.month[0].memo, 0);
    assert(!x.admRaw('fixPunch', { emp: e, date: '2026-12-30', kind: '出勤', time: '8:00' }).ok); assert(!x.admRaw('fixPunch', { emp: e, date: '2026-12-28', kind: '出勤', time: '' }).ok); assert(!x.raw('attend', { date: '2026-12-28' }).ok);
    x.gas.sheets['勤怠'].data[2][5] = '18:00'; x.app.menuDays(); assert.strictEqual(x.gas.sheets['勤怠日別'].data[1][6], '8:00');
    d = x.adm('fixPunch', { emp: e, date: '2026-12-28', no: d.day[0].list[0].no }); assert.strictEqual(d.day[0].memo, '順番を確認');
  },
  '1000行をこえても書ける'() {
    const x = start(), d = x.gas.sheets['記録'].data; while (d.length < 1000) d.push(['old', '', '', '2026/01/01', '', '', '', '', '有効', '', '', 'E0', '']);
    x.ok('submit', { emp: x.emp[0].id, date: '2027-01-05', type: x.types[3].id, start: '8:00', end: '12:00' }); assert.strictEqual(d.length, 1001); assert.strictEqual(d[1000][6], '8:00');
  }
};
let ng = 0;
for (const [n, f] of Object.entries(T)) { try { f(); console.log('ok   ' + n); } catch (e) { ng++; console.log('NG   ' + n + '\n' + e.stack); } }
process.exit(ng ? 1 : 0);
