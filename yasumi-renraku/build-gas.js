// Code.gs と index.html を、1 回で貼り付けられる 1 つのファイルにまとめる
//   本番用:        node yasumi-renraku/build-gas.js
//   お見せする用:  node yasumi-renraku/build-gas.js --demo 暗証番号 出力先.gs
'use strict';
const fs = require('fs'), path = require('path');
const rd = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
function build(demoPin) {
  let s = rd('Code.gs');
  const put = (a, b) => { if (s.split(a).length !== 2) throw new Error('見つからない: ' + a); s = s.replace(a, () => b); };
  put("createTemplateFromFile('index')", 'createTemplate(INDEX_HTML)');
  if (demoPin) put("{ demo: false, pin: '' }", `{ demo: true, pin: '${demoPin}' }`);
  const lines = rd('index.html').trimEnd().split('\n').map(l => '  ' + JSON.stringify(l)).join(',\n');
  return s.trimEnd() + '\n\n// ===== タブレットの画面（index.html と同じ中身。直すときは index.html を直して build-gas.js を動かす） =====\nvar INDEX_HTML = [\n' + lines + '\n].join("\\n");\n';
}
module.exports = { build };
if (require.main === module) {
  const [, , flag, pin, out] = process.argv;
  if (flag === '--demo') { if (!/^\d{4,8}$/.test(pin) || !out) throw new Error('暗証番号と出力先を指定してください'); fs.writeFileSync(out, build(pin)); }
  else fs.writeFileSync(path.join(__dirname, '貼り付け用.gs'), build());
}
