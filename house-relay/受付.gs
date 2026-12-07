/**
 * ハウス中継 受付（新しい Apps Script プロジェクト用・単独）
 * 中継プログラム（relay.py）から届いた値を「ハウス環境ログ」の「ログ」シートに1行ずつ足すだけ。
 * 既存のアプリ（ダッシュボード）のコードには触れない。
 *
 * 使い方:
 *  1) https://script.google.com/ → 新しいプロジェクト → このファイルの中身を全部貼る → 保存
 *  2) デプロイ → 新しいデプロイ → 種類「ウェブアプリ」
 *     次のユーザーとして実行: 自分 / アクセスできるユーザー: 全員 → デプロイ（初回は許可画面が出る）
 *  3) 表示された .../exec の URL を relay の config.json の "post_url" に入れる
 */
const SHEET_ID = '1c-1HCBtkgIDt4u4FnuQnL_HgcmoYps7ZwL_VADBkvTg';

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const key = String(ss.getSheetByName('設定').getRange('B1').getValue());
    if (!key || body.key !== key) return out_({ ok: false, error: 'unauthorized' });

    const rows = (body.rows || []).map(function (r) {
      return [new Date(Number(r.t)), String(r.house), num_(r.temp), num_(r.hum), num_(r.co2), num_(r.vpd), String(r.src || 'uecs')];
    });
    if (!rows.length) return out_({ ok: true, added: 0 });

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sh = ss.getSheetByName('ログ');
      rows.forEach(function (row) { sh.appendRow(row); });   // appendRow は行が足りなければ自動で増やす
    } finally {
      lock.releaseLock();
    }
    return out_({ ok: true, added: rows.length });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

// ブラウザで URL を開いたときの動作確認用（シートには何も書かない）
function doGet() {
  return out_({ ok: true, app: 'ハウス中継 受付' });
}

function num_(v) {
  return (v === null || v === undefined || v === '' || isNaN(v)) ? '' : Number(v);
}
function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
