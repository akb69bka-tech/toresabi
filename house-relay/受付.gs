/**
 * ハウス中継 受付（新しい Apps Script プロジェクト専用）
 * 中継プログラム（relay.py）から届いた値を「ハウス環境ログ」の「ログ」シートに1行ずつ足すだけ。
 * 今のアプリ（ハウス環境ログの Apps Script）には貼らないこと。
 *
 * 1) このコードだけにして保存（Ctrl+S）
 * 2) 上の関数の選択を「動作確認」にして ▶実行 → 許可 → 実行ログに「OK」が出るのを確認
 * 3) デプロイ → 新しいデプロイ → ウェブアプリ（自分 / 全員）
 */

// ▶実行 で動かす確認用。シートには何も書かない。
function 動作確認() {
  var ss = SpreadsheetApp.openById(RELAY_SHEET_ID_());
  var names = ss.getSheets().map(function (s) { return s.getName(); });
  ['ログ', '設定'].forEach(function (n) {
    if (names.indexOf(n) < 0) throw new Error('シート「' + n + '」が見つかりません');
  });
  var key = String(ss.getSheetByName('設定').getRange('B1').getValue());
  if (!key) throw new Error('「設定」シート B1 が空です');
  var sh = ss.getSheetByName('ログ');
  Logger.log('OK：「ログ」は ' + sh.getLastRow() + ' 行。最後の行: ' + sh.getRange(sh.getLastRow(), 1, 1, 7).getDisplayValues()[0].join(' / '));
}

function doPost(e) {
  try {
    if (!e || !e.postData) return relayOut_({ ok: false, error: 'no data（エディタからは「動作確認」を実行してください）' });
    var body = JSON.parse(e.postData.contents);
    var ss = SpreadsheetApp.openById(RELAY_SHEET_ID_());
    var key = String(ss.getSheetByName('設定').getRange('B1').getValue());
    if (!key || String(body.key) !== key) return relayOut_({ ok: false, error: 'unauthorized' });

    var rows = (body.rows || []).map(function (r) {
      return [new Date(Number(r.t)), String(r.house), relayNum_(r.temp), relayNum_(r.hum),
              relayNum_(r.co2), relayNum_(r.vpd), String(r.src || 'uecs')];
    });
    if (!rows.length) return relayOut_({ ok: true, added: 0 });

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var sh = ss.getSheetByName('ログ');
      rows.forEach(function (row) { sh.appendRow(row); });   // 行が足りなければ自動で増える
    } finally {
      lock.releaseLock();
    }
    return relayOut_({ ok: true, added: rows.length });
  } catch (err) {
    return relayOut_({ ok: false, error: String(err) });
  }
}

// ブラウザで URL を開いたときの確認用（シートには何も書かない）
function doGet() {
  return relayOut_({ ok: true, app: 'ハウス中継 受付' });
}

function RELAY_SHEET_ID_() { return '1c-1HCBtkgIDt4u4FnuQnL_HgcmoYps7ZwL_VADBkvTg'; }
function relayNum_(v) { return (v === null || v === undefined || v === '' || isNaN(v)) ? '' : Number(v); }
function relayOut_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
