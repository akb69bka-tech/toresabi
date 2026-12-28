// サーバー側（Code.gs）の動作テスト:  node yasumi-renraku/test/test.js
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const { makeGas, loadCode } = require('./mock-gas.js');
const SRC = fs.readFileSync(path.join(__dirname, '../Code.gs'), 'utf8');
const quiet = { error() {}, log() {} };

function start() {
  let now = new Date('2026-12-28T10:00:00+09:00');
  const gas = makeGas({ now: () => now, console: quiet }), app = loadCode(gas, SRC);
  gas.prompts.push('123456'); app.menuSetup();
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
    assert.deepStrictEqual(Object.keys(x.gas.sheets), ['記録', '従業員', 'ボタン', '設定']);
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
    assert.strictEqual(x.ok('person', { emp: x.emp[0].id })['2027-01-05'].label, '休み');
    assert.deepStrictEqual(x.ok('person', { emp: x.emp[1].id }), {});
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
    assert(!x.raw('login', { pin: '123456' }).ok, '5回まちがえたら正しくても止まる');
    x.gas.prompts.push('9999'); x.app.menuPin(); assert(x.raw('login', { pin: '９９９９' }).ok);
  },
  '公開される関数は決めたものだけ'() {
    const pub = [...SRC.matchAll(/^function (\w+)/gm)].map(m => m[1]).filter(n => !n.endsWith('_'));
    assert.deepStrictEqual(pub.sort(), ['api', 'doGet', 'doPost', 'menuPin', 'menuSetup', 'onOpen']);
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
    const x = start(); x.gas.sheets['従業員'].data.push(['手書き 太郎', '', '']); x.gas.sheets['従業員'].data.push(['コピー 次郎', '表示', x.emp[0].id]);
    const b = x.ok('boot'); assert.strictEqual(b.employees.length, 4); assert.strictEqual(new Set(b.employees.map(e => e.id)).size, 4); assert.strictEqual(b.employees[0].id, x.emp[0].id);
    x.gas.sheets['記録'].data.push(['', '', '山田 花子', '2027/1/7', '木', '休み', '', '', '有効', '', '', x.emp[0].id, '']);
    assert(x.ok('person', { emp: x.emp[0].id })['2027-01-07']);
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
  '1000行をこえても書ける'() {
    const x = start(), d = x.gas.sheets['記録'].data; while (d.length < 1000) d.push(['old', '', '', '2026/01/01', '', '', '', '', '有効', '', '', 'E0', '']);
    x.ok('submit', { emp: x.emp[0].id, date: '2027-01-05', type: x.types[3].id, start: '8:00', end: '12:00' }); assert.strictEqual(d.length, 1001); assert.strictEqual(d[1000][6], '8:00');
  }
};
let ng = 0;
for (const [n, f] of Object.entries(T)) { try { f(); console.log('ok   ' + n); } catch (e) { ng++; console.log('NG   ' + n + '\n' + e.stack); } }
process.exit(ng ? 1 : 0);
