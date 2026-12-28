// ブラウザだけで動くお試し版（1 枚の HTML）を作る:  node yasumi-renraku/test/build-demo.js 出力先.html
// 本物と同じ Code.gs と index.html を、Google と LINE の偽物の上で動かす。データは開き直すと消える
'use strict';
const fs = require('fs'), path = require('path');
const rd = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const js = s => JSON.stringify(s).replace(/</g, '\\u003c');
const setup = `
var GAS = makeGas({ console: { error: function () {}, log: function () {} } }), APP = loadCode(GAS, ${js(rd('../Code.gs'))});
GAS.prompts.push('1234'); APP.menuSetup();
var K = GAS.store.TABLET_KEY, TK = APP.api('login', '', { pin: '1234' }).data.token;
['見本 花子', '見本 太郎', '見本 一郎', '見本 よし子', '見本 さくら', '見本 健'].forEach(function (n) { APP.api('saveEmployee', TK, { name: n }); });
GAS.store.LINE_TOKEN = 'demo'; GAS.store.LINE_DESTS = JSON.stringify([{ id: 'demo', name: 'グループ「見本」' }]);
var bt = APP.api('boot', K).data, day = function (n) { return new Date(new Date(bt.today + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10); };
[[0, 1, 0], [0, 3, 3], [1, 1, 1], [2, 4, 0], [3, 2, 2]].forEach(function (x) { APP.api('submit', K, { emp: bt.employees[x[0]].id, date: day(x[1]), type: bt.types[x[2]].id, start: '8:00', end: '12:00' }); });
GAS.ctl.onLine = function (u, b) {
  var el = document.getElementById('demo'); el.querySelector('p').textContent = b.messages[0].text.split('\\n').join('　'); el.hidden = false;
  clearTimeout(GAS.t); GAS.t = setTimeout(function () { el.hidden = true; }, 9000);
};
addEventListener('click', function () { document.getElementById('demo').hidden = true; });
var google = { script: {} };
Object.defineProperty(google.script, 'run', { get: function () {
  var ok, r = { withSuccessHandler: function (f) { ok = f; return r; }, withFailureHandler: function () { return r; }, api: function (n, a, x) { setTimeout(function () { ok(JSON.parse(JSON.stringify(APP.api(n, a, x)))); }, 350); } };
  return r;
} });
var BOOT = JSON.parse(APP.doGet({ parameter: { k: K } }).boot);`;
const box = `<style>body{display:flex;flex-direction:column}#app{flex:1 0 auto;min-height:0}#demo{padding:8px 16px;background:#e3f3e8;color:#12331d;text-align:center;font-size:18px;line-height:1.35}#demo small{font-size:15px;color:#17703a}#demoNote{font-size:15px;font-weight:400;text-align:center;padding:6px 16px;background:#efe9f6;color:#3a2057}</style>
<div id="demo" hidden><small>LINEには こう届きます（お試しなので送信はしません）</small><p></p></div>`;
let h = rd('../index.html');
const put = (a, b) => { if (h.split(a).length !== 2) throw new Error('見つからない: ' + a); h = h.replace(a, () => b); };
put('var BOOT = <?!= boot ?>;', rd('mock-gas.js') + setup);
put('<base target="_top">\n', '');
put('<title>休み連絡ボード</title>', '<title>休み連絡ボード お試し版</title>\n<meta name="claude:search" content="Tablet board where farm staff report days off or the hours they can come: tap a name, a day on the calendar, a kind of leave, then send. White screen with aubergine header and very large buttons, in Japanese. A demo with sample names; nothing is saved or sent. Leave request kiosk, shift availability form.">');
put('<div id="app"></div>', '<div id="demoNote">お試し版です。名前は見本で、開き直すと元に戻ります。設定の暗証番号は 1234</div>\n' + box + '\n<div id="app"></div>');
fs.writeFileSync(process.argv[2], h);
