// ブラウザだけで動くお試し版（1 枚の HTML）を作る:  node yasumi-renraku/test/build-demo.js 出力先.html
// 本物と同じ Code.gs と index.html を、Google と LINE の偽物の上で動かす。データは開き直すと消える
'use strict';
const fs = require('fs'), path = require('path');
const rd = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const js = s => JSON.stringify(s).replace(/</g, '\\u003c');
const setup = `
var GAS = makeGas({ console: { error: function () {}, log: function () {} } }), APP = loadCode(GAS, ${js(rd('../Code.gs').replace("{ demo: false, pin: '' }", "{ demo: true, pin: '1234' }"))});
GAS.demoPin = '1234'; APP.doGet({ parameter: {} });
seed(GAS, APP);
var google = { script: {} };
Object.defineProperty(google.script, 'run', { get: function () {
  var ok, r = { withSuccessHandler: function (f) { ok = f; return r; }, withFailureHandler: function () { return r; }, api: function (n, a, x) { setTimeout(function () { ok(JSON.parse(JSON.stringify(APP.api(n, a, x)))); }, 350); } };
  return r;
} });
var BOOT = JSON.parse(APP.doGet({ parameter: {} }).boot);`;
const box = `<style>body{display:flex;flex-direction:column}#app{flex:1 0 auto;min-height:0}#demoNote{font-size:15px;font-weight:400;text-align:center;padding:6px 16px;background:#efe9f6;color:#3a2057}</style>`;
let h = rd('../index.html');
const put = (a, b) => { if (h.split(a).length !== 2) throw new Error('見つからない: ' + a); h = h.replace(a, () => b); };
put('var BOOT = <?!= boot ?>;', rd('mock-gas.js') + rd('sample.js') + setup);
put('<base target="_top">\n', '');
put('<title>出勤・休みボード</title>', '<title>出勤・休みボード お試し版</title>\n<meta name="claude:search" content="Tablet board for farm staff: tap a name, pick how you feel, then clock in, take a break or clock out; or report days off on a calendar. A shared calendar shows who is off on the same day, one colour per person. Very large buttons, in Japanese. A demo with sample names; nothing is saved or sent. Time clock, attendance kiosk, leave request board.">');
put('<div id="app"></div>', '<div id="demoNote">お試し版です。名前は見本で、開き直すと元に戻ります。設定の暗証番号は 1234</div>\n' + box + '\n<div id="app"></div>');
fs.writeFileSync(process.argv[2], h);
