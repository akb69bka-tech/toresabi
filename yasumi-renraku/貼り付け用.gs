/**
 * 出勤・休みボード — タブレットで出勤・休憩・退勤と体調を記録し、休みや来られる時間を申告する
 *
 * しくみ
 *   タブレット（index.html）→ この Apps Script（ウェブアプリ）→ Google スプレッドシートに記録
 *                                                          └→ LINE（Messaging API）に通知
 *
 * シート
 *   記録   … 申告のログ。変更・取消をしても行は消さず「状態」だけ変える
 *   従業員 … 名前の一覧（ここに名前を書き足すだけでも追加できる）。人ごとの色は自動でつく
 *   個人_名前 … 従業員ひとりずつの記録。「記録」から自動で集まる
 *   ボタン … 「休み」「午前休み」などの選択肢
 *   勤怠     … 出勤・休憩・退勤と、そのときの体調のログ。取り消しても行は残る
 *   勤怠日別 … 1 人 1 日 1 行のまとめ（働いた時間つき）。「勤怠」から自動で作る
 *   体調     … 「普通」「不調」などの選択肢
 *   設定   … 農園名、何日前まで受け付けるか など
 *
 * 安全のための約束
 *   ウェブアプリは「全員」に公開するため、google.script.run から呼べる関数は api だけにする。
 *   ほかの関数は名前の最後を "_" にして、外から呼べないようにしている。
 *   （onOpen・menu〜 はスプレッドシートの画面がないと動かないので、外から呼ばれても何も起きない）
 *
 * 設置方法は 使い方.md を参照。
 */

var TZ = 'Asia/Tokyo';
/** お見せする用の設定。本番では空のまま（build-gas.js がお試し用を作るときだけ書きかえる） */
var PRESET = { demo: false, pin: '' };
/** 初期設定のときの暗証番号。使い始めたら設定画面で変える */
var FIRST_PIN = '1234';
var WEEK = ['日', '月', '火', '水', '木', '金', '土'];

var REC = {
  name: '記録',
  header: ['受付番号', '受付日時', '名前', '対象日', '曜日', '連絡内容', '開始', '終了', '状態', '更新日時', 'LINE', '従業員ID', 'ボタンID'],
  no: 0, at: 1, emp: 2, date: 3, week: 4, label: 5, start: 6, end: 7, state: 8, upd: 9, line: 10, empId: 11, typeId: 12
};
var EMP = { name: '従業員', prefix: 'E', header: ['名前', '表示', '色', 'ID'], color: 2, id: 3 };
var TYPE = { name: 'ボタン', prefix: 'B', header: ['ボタンの名前', '種類', '開始', '終了', '色', '表示', '休みに数える', 'ID'], off: 6, id: 7 };
var HEALTH = { name: '体調', prefix: 'H', header: ['体調の名前', '色', 'LINEに知らせる', '表示', 'ID'], id: 4 };
var PUNCH = {
  name: '勤怠', header: ['受付番号', '記録日時', '名前', '日付', '曜日', '時刻', '区分', '体調', '状態', 'LINE', '従業員ID', '体調ID'],
  no: 0, at: 1, emp: 2, date: 3, week: 4, time: 5, kind: 6, health: 7, state: 8, line: 9, empId: 10, healthId: 11
};
var DAY = {
  name: '勤怠日別', header: ['日付', '曜日', '名前', '出勤', '退勤', '休憩（分）', '働いた時間', '働いた分', '体調', 'メモ', '従業員ID'],
  date: 0, empId: 10
};
var IN = '出勤', REST = '休憩入り', BACK = '休憩戻り', OUT = '退勤';
var RESTED = '出勤中（休憩ずみ）', NOREST = '退勤（休憩なし）';
/** いまの状態のときに押せるもの。STRICT は 1 日 1 回ずつ順番どおり（休憩なしの退勤はできる）、FREE は 2 回目の休憩・出勤し直しもできる */
var STRICT = { '': [IN], '出勤中': [REST, OUT], '休憩中': [BACK], '出勤中（休憩ずみ）': [OUT], '退勤': [], '退勤（休憩なし）': [] };
var FREE = { '': [IN], '出勤中': [REST, OUT], '休憩中': [BACK, OUT], '出勤中（休憩ずみ）': [REST, OUT], '退勤': [IN], '退勤（休憩なし）': [IN] };
function next_(s) { return s.order === '自由' ? FREE : STRICT; }
var CONF = { name: '設定', header: ['項目', '値', '説明'] };

var ACTIVE = '有効', CHANGED = '変更前', CANCELED = '取消';
var SHOW = '表示', HIDE = 'かくす';
var KIND_FIXED = '時間なし', KIND_TIME = '時間を選ぶ';
var COLORS = ['赤', '橙', '黄', '緑', '青', '紫', '灰'];

/** 従業員の色。追加した順に、まだ使っていない色を割りふる（20 人まで全員ちがう色） */
var PERSON_COLORS = ['#1f5fb4', '#d7261e', '#f2c230', '#1e8a45', '#8a3fc0', '#f08a24', '#17a2b0', '#e65a9c', '#7a4a1e', '#9ccc3c',
  '#14265e', '#f6b3c8', '#8fc7f2', '#0b5a4e', '#8c1238', '#c9b2ee', '#5a6470', '#b99a5a', '#9be0c2', '#2a1a3a'];
var YES = 'はい', NO = 'いいえ';

var DEFAULT_TYPES = [
  ['休み', KIND_FIXED, '', '', '赤'],
  ['午前休み', KIND_FIXED, '', '', '橙'],
  ['午後休み', KIND_FIXED, '', '', '紫'],
  ['時間を決めて来ます', KIND_TIME, '8:00', '12:00', '緑']
];

var DEFAULT_HEALTH = [['普通', '緑', NO], ['ちょっと疲労', '黄', NO], ['疲労', '橙', NO], ['不調', '赤', YES]];

/** 設定の一覧。min/max があるものは数字 */
var SETTINGS = [
  { key: 'farm', label: '農園名', def: 'ひらくファーム', note: '画面の上と LINE の文に出ます' },
  { key: 'mode', label: 'はじめに出す画面', def: '出勤・退勤', choices: ['出勤・退勤', '休み・予定'], note: '名前の画面の上のボタンで、いつでも切りかえられます' },
  { key: 'order', label: '出勤から退勤までの順番', def: '順番どおり', choices: ['順番どおり', '自由'], note: '「順番どおり」は 出勤→休憩入り→休憩戻り→退勤 の順に出ます（休憩なしの退勤もできます）。「自由」は 2 回目の休憩や、退勤したあとの出勤もできます' },
  { key: 'ask', label: '体調をたずねるとき', def: '出勤のときだけ', choices: ['出勤のときだけ', '毎回'], note: '「毎回」にすると、休憩と退勤のときも聞きます' },
  { key: 'lead', label: '受付のしめきり（何日前まで）', def: 0, min: 0, max: 60, note: '0 なら当日も受け付けます。3 なら 3 日前まで' },
  { key: 'months', label: '何か月先まで選べるか', def: 3, min: 1, max: 12, note: '' },
  { key: 'first', label: '選べる一番早い時刻', def: '5:00', time: true, note: '' },
  { key: 'last', label: '選べる一番遅い時刻', def: '20:00', time: true, note: '' },
  { key: 'step', label: '時刻の刻み（分）', def: 30, min: 5, max: 60, note: '30 なら 8:00 → 8:30 → 9:00' },
  { key: 'back', label: '送ったあと名前の画面に戻る秒数', def: 10, min: 3, max: 120, note: '' },
  { key: 'idle', label: 'さわらないと名前の画面に戻る秒数', def: 90, min: 20, max: 900, note: '次の人が別の人の画面を触らないように戻します' },
  { key: 'many', label: '同じ日に何人休むと目立たせるか', def: 2, min: 2, max: 50, note: '「みんなの予定」で黄色になります' },
  { key: 'share', label: '「みんなの予定」を従業員にも見せる', def: 'する', choices: ['する', 'しない'], note: '「しない」なら、設定画面からだけ見られます' },
  { key: 'punch', label: '出勤・退勤も LINE に知らせる', def: 'しない', choices: ['する', 'しない'], note: '毎日のことなので、「する」と無料の通数（月200通）をすぐ使い切ります' },
  { key: 'notify', label: 'LINE に知らせる', def: 'する', choices: ['する', 'しない'], note: '「しない」なら、体調もふくめて何も送りません。記録は残ります' }
];

// ======================================================================
//  小さな道具
// ======================================================================

/** 利用者にそのまま見せてよいエラー */
function fail_(msg) { var e = new Error(msg); e.shown = true; return e; }

function props_() { return PropertiesService.getScriptProperties(); }
function now_(fmt) { return Utilities.formatDate(new Date(), TZ, fmt); }
function today_() { return now_('yyyy-MM-dd'); }

/** 全角 → 半角、前後の空白を除く */
function norm_(v) { return String(v === null || v === undefined ? '' : v).normalize('NFKC').trim(); }

/** シートに書く名前。先頭の = + - @ は計算式と間違われるので取る */
function cleanName_(v, max) {
  return String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/^[\s=+\-@＝＋－＠']+/, '').trim().slice(0, max);
}

/** "2027/1/5"・"2027-01-05" → "2027-01-05"。実在しない日は '' */
function normDate_(v) {
  var m = norm_(v).match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (!m) return '';
  var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCMonth() !== +m[2] - 1) return '';
  return d.toISOString().slice(0, 10);
}
/** "8:00"・"08:00:00" → "8:00"。だめなら '' */
function normTime_(v) {
  var m = norm_(v).match(/^(\d{1,2}):(\d{2})/);
  if (!m || +m[1] > 24 || +m[2] > 59 || (+m[1] === 24 && +m[2] > 0)) return '';
  return +m[1] + ':' + m[2];
}
function mins_(t) { var p = t.split(':'); return +p[0] * 60 + +p[1]; }

function addDays_(ymd, n) {
  var d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** n か月後の月の最後の日 */
function endOfMonth_(ymd, n) {
  return new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) + n, 0)).toISOString().slice(0, 10);
}
function week_(ymd) { return WEEK[new Date(ymd + 'T00:00:00Z').getUTCDay()]; }
function jpDate_(ymd) { return +ymd.slice(5, 7) + '月' + +ymd.slice(8) + '日(' + week_(ymd) + ')'; }

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw fail_('混み合っています。もう一度押してください。');
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}

function randomKey_() { return Utilities.getUuid().replace(/-/g, ''); }
function hash_(salt, s) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + s, Utilities.Charset.UTF_8));
}

/** 失敗が続いたら 30 分受け付けない（LINE の合言葉の総当たりよけ） */
function guard_(name, max, ok, msg) {
  var c = CacheService.getScriptCache(), k = 'ng_' + name, n = +(c.get(k) || 0);
  if (n >= max) throw fail_('まちがいが続いたため、30分ほど使えません。');
  if (ok()) { c.remove(k); return; }
  c.put(k, String(n + 1), 1800);
  throw fail_(msg);
}

// ======================================================================
//  シートの読み書き（すべて文字として扱い、日付や時刻に勝手に変換されないようにする）
// ======================================================================

function sheet_(def) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(def.name);
  if (sh) return sh;
  sh = ss.insertSheet(def.name);
  sh.getRange(1, 1, sh.getMaxRows(), def.header.length).setNumberFormat('@');
  sh.getRange(1, 1, 1, def.header.length).setValues([def.header]).setFontWeight('bold').setBackground('#e8e4f3');
  sh.setFrozenRows(1);
  if (def === TYPE) DEFAULT_TYPES.forEach(function (t) { append_(def, t.concat([SHOW, t[1] === KIND_FIXED ? YES : NO, newId_(def)])); });
  if (def === HEALTH) DEFAULT_HEALTH.forEach(function (h) { append_(def, h.concat([SHOW, newId_(def)])); });
  if (def === CONF) SETTINGS.forEach(function (s) { append_(def, [s.label, String(s.def), s.note]); });
  return sh;
}
function newId_(def) { return def.prefix + randomKey_().slice(0, 8); }

/** 見出しを除いた行。row はシートの行番号 */
function rows_(def, tail) {
  var sh = sheet_(def), last = sh.getLastRow();
  if (last < 2) return [];
  var from = tail ? Math.max(2, last - tail + 1) : 2; // tail … 終わりの何行かだけ読む（毎日増えるシートを速く読むため）
  return sh.getRange(from, 1, last - from + 1, def.header.length).getDisplayValues()
    .map(function (v, i) { return { row: i + from, v: v }; });
}
function writeRow_(def, row, values) {
  var sh = sheet_(def);
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), row - sh.getMaxRows());
  sh.getRange(row, 1, 1, values.length).setNumberFormat('@').setValues([values.map(String)]);
}
function append_(def, values) { writeRow_(def, sheet_(def).getLastRow() + 1, values); }

function visible_(s) { return !/^(かくす|隠す|非表示|×|FALSE|false|いいえ)$/.test(norm_(s)); }

/** シートに名前だけ手で書き足した行に ID をつける（ロックの中で呼ぶ） */
function fillIds_() {
  var changed = false;
  [EMP, TYPE, HEALTH].forEach(function (def) {
    var used = {};
    rows_(def).forEach(function (r) {
      if (!r.v[0].trim()) return;
      var id = r.v[def.id].trim();
      if (def === EMP && !isColor_(r.v[EMP.color])) {
        r.v[EMP.color] = freeColor_();
        writeRow_(def, r.row, r.v);
        paint_(r.row, r.v[EMP.color]);
      }
      // 行をコピーして作ったときは ID が重なるので、つけ直す
      if (/^\w+$/.test(id) && !used[id]) { used[id] = true; return; }
      r.v[def.id] = newId_(def);
      used[r.v[def.id]] = true;
      // コピーした行は色も同じになっているので、色も選び直す
      if (def === EMP && id) { r.v[EMP.color] = freeColor_(); paint_(r.row, r.v[EMP.color]); }
      writeRow_(def, r.row, r.v);
      if (def === EMP) changed = true;
    });
  });
  if (changed) personSheets_();
}

function isColor_(c) { return /^#[0-9a-f]{6}$/i.test(String(c).trim()); }
/** いちばん使われていない色（同じ回数なら並び順で先のもの） */
function freeColor_() {
  var n = {};
  rows_(EMP).forEach(function (r) { var c = r.v[EMP.color].trim().toLowerCase(); if (r.v[0].trim()) n[c] = (n[c] || 0) + 1; });
  return PERSON_COLORS.slice().sort(function (a, b) { return (n[a] || 0) - (n[b] || 0) || PERSON_COLORS.indexOf(a) - PERSON_COLORS.indexOf(b); })[0];
}
/** 従業員シートの色のセルを、その色でぬる */
function paint_(row, color) { sheet_(EMP).getRange(row, EMP.color + 1).setBackground(color); }

/** 従業員ひとりずつのシートを用意する。中身は「記録」を見る式なので、連絡が入ると自動で増える */
function personSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), have = {}, names = {};
  ss.getSheets().forEach(function (sh) {
    names[sh.getName()] = true;
    if (/^個人_/.test(sh.getName())) have[sh.getRange(1, 8).getDisplayValues()[0][0]] = sh;
  });
  employees_().forEach(function (e) {
    var sh = have[e.id], title = '個人_' + e.name.replace(/[:\\\/?*\[\]]/g, ' ');
    // 前にいた同じ名前の人のシートが残っているとき
    if (names[title] && !(sh && sh.getName() === title)) title += '_' + e.id.slice(-4);
    if (!sh) {
      sh = ss.insertSheet(title, ss.getSheets().length);
      sh.getRange(1, 8).setValue(e.id).setFontColor('#ffffff');
      sh.getRange(3, 1, 1, 7).setValues([['対象日', '曜日', '連絡内容', '開始', '終了', '状態', '受付日時']]).setFontWeight('bold').setBackground('#e8e4f3');
      sh.getRange(4, 1).setFormula('=IFERROR(QUERY(\'' + REC.name + '\'!A2:M,"select D,E,F,G,H,I,B where L=\'' + e.id + '\' order by D desc, B desc",0),"まだ連絡はありません")');
      sh.getRange(3, 9, 1, 7).setValues([['勤怠の日付', '曜日', '出勤', '退勤', '休憩（分）', '働いた時間', '体調']]).setFontWeight('bold').setBackground('#e3f3e8');
      sh.getRange(4, 9).setFormula('=IFERROR(QUERY(\'' + DAY.name + '\'!A2:K,"select A,B,D,E,F,G,I where K=\'' + e.id + '\' order by A desc",0),"まだ勤怠はありません")');
      sh.setFrozenRows(3);
    } else if (sh.getName() !== title) sh.setName(title);
    names[title] = true;
    sh.getRange(1, 1).setValue(e.name + ' さんの記録').setFontWeight('bold').setFontSize(14);
    sh.setTabColor(e.color);
  });
}

function employees_() {
  return rows_(EMP).filter(function (r) { return r.v[0].trim() && r.v[EMP.id].trim(); }).map(function (r) {
    return { id: r.v[EMP.id].trim(), name: r.v[0].trim(), show: visible_(r.v[1]), color: isColor_(r.v[EMP.color]) ? r.v[EMP.color].trim() : '#5a6470', row: r.row };
  });
}
function types_() {
  return rows_(TYPE).filter(function (r) { return r.v[0].trim() && r.v[TYPE.id].trim(); }).map(function (r) {
    return {
      id: r.v[TYPE.id].trim(), name: r.v[0].trim(), time: norm_(r.v[1]) === KIND_TIME,
      start: normTime_(r.v[2]), end: normTime_(r.v[3]),
      color: COLORS.indexOf(r.v[4].trim()) >= 0 ? r.v[4].trim() : '灰', show: visible_(r.v[5]), off: norm_(r.v[TYPE.off]) ? norm_(r.v[TYPE.off]) !== NO : norm_(r.v[1]) !== KIND_TIME, row: r.row
    };
  });
}

function healths_() {
  return rows_(HEALTH).filter(function (r) { return r.v[0].trim() && r.v[HEALTH.id].trim(); }).map(function (r) {
    return { id: r.v[HEALTH.id].trim(), name: r.v[0].trim(), color: COLORS.indexOf(r.v[1].trim()) >= 0 ? r.v[1].trim() : '灰', tell: norm_(r.v[2]) === YES, show: visible_(r.v[3]), row: r.row };
  });
}

/** 設定値を検査。だめなら null */
function checkSetting_(s, v) {
  v = s.time ? normTime_(v) : (s.min !== undefined || s.choices) ? norm_(v) : cleanName_(v, 30);
  if (s.choices) return s.choices.indexOf(v) >= 0 ? v : null;
  if (s.min !== undefined) return /^\d+$/.test(v) && +v >= s.min && +v <= s.max ? +v : null;
  return v || null;
}
function settings_() {
  var raw = {}, out = {};
  rows_(CONF).forEach(function (r) { raw[r.v[0].trim()] = r.v[1]; });
  SETTINGS.forEach(function (s) {
    var v = checkSetting_(s, raw[s.label]);
    out[s.key] = v === null ? s.def : v;
  });
  if (mins_(out.first) >= mins_(out.last)) { out.first = '5:00'; out.last = '20:00'; }
  return out;
}

function record_(r) {
  return {
    row: r.row, no: r.v[REC.no], at: r.v[REC.at], emp: r.v[REC.emp], date: normDate_(r.v[REC.date]), label: r.v[REC.label],
    start: normTime_(r.v[REC.start]), end: normTime_(r.v[REC.end]), state: r.v[REC.state].trim(),
    line: r.v[REC.line], empId: r.v[REC.empId], typeId: r.v[REC.typeId]
  };
}
function records_(filter) {
  return rows_(REC).map(record_).filter(function (r) { return r.date && r.state === ACTIVE && filter(r); });
}
/** 「時間を決めて来ます 8:00〜12:00」 */
function what_(r) { return r.label + (r.start ? ' ' + r.start + '〜' + r.end : ''); }

// ======================================================================
//  勤怠
// ======================================================================

/** 今日の分を読むときに見る行数（40 人が 1 日 10 回押しても足りる） */
var TAIL = 400;

function punches_(filter, tail) {
  return rows_(PUNCH, tail).map(function (r) {
    return {
      row: r.row, no: r.v[PUNCH.no], emp: r.v[PUNCH.emp], date: normDate_(r.v[PUNCH.date]), time: normTime_(r.v[PUNCH.time]), kind: r.v[PUNCH.kind].trim().replace('休憩おわり', BACK), // 前の呼び名で残っている行も読む
     
      health: r.v[PUNCH.health], healthId: r.v[PUNCH.healthId], state: r.v[PUNCH.state].trim(), empId: r.v[PUNCH.empId], line: r.v[PUNCH.line]
    };
  }).filter(function (p) { return p.date && p.time && p.state === ACTIVE && filter(p); })
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : mins_(a.time) - mins_(b.time) || a.row - b.row; });
}

/** 1 人 1 日分の打刻（時刻順）→ いまの状態と、働いた分 */
function calc_(list, isPast) {
  var o = { state: '', first: '', last: '', rest: 0, work: 0, health: [], memo: '' }, inAt = null, restAt = null, segRest = 0, rested = false, anyRest = false;
  list.forEach(function (p) {
    var t = mins_(p.time);
    if (p.health && o.health[o.health.length - 1] !== p.health) o.health.push(p.health);
    if (p.kind === IN && inAt === null) { inAt = t; segRest = 0; rested = false; o.first = o.first || p.time; o.last = ''; }
    else if (p.kind === REST && inAt !== null && restAt === null) { restAt = t; anyRest = true; }
    else if (p.kind === BACK && restAt !== null) { segRest += t - restAt; restAt = null; rested = true; }
    else if (p.kind === OUT && inAt !== null) {
      if (restAt !== null) { segRest += t - restAt; restAt = null; }
      o.work += t - inAt - segRest; o.rest += segRest; inAt = null; segRest = 0; o.last = p.time;
    } else o.memo = '順番を確認';
  });
  if (inAt !== null) { o.rest += segRest; o.state = restAt !== null ? '休憩中' : rested ? RESTED : '出勤中'; if (isPast) o.memo = '退勤の押し忘れ'; }
  else if (o.last) o.state = anyRest ? '退勤' : NOREST;
  return o;
}
function hours_(m) { return Math.floor(m / 60) + ':' + ('0' + m % 60).slice(-2); }

/** 「勤怠日別」の 1 行を書き直す（ロックの中で呼ぶ） */
function writeDay_(emp, empId, date, list) {
  var row = rows_(DAY).filter(function (r) { return r.v[DAY.empId] === empId && normDate_(r.v[DAY.date]) === date; })[0];
  if (!list.length) { if (row) sheet_(DAY).deleteRow(row.row); return; }
  var c = calc_(list, date < today_());
  var v = [date.replace(/-/g, '/'), week_(date), emp, c.first, c.last, c.rest, c.last ? hours_(c.work) : '', c.last ? c.work : '', c.health.join('→'), c.memo, empId];
  if (row) writeRow_(DAY, row.row, v); else append_(DAY, v);
}
function addPunch_(emp, date, time, kind, health) {
  var v = [];
  v[PUNCH.no] = 'K' + now_('yyMMddHHmmss') + '-' + randomKey_().slice(0, 4); v[PUNCH.at] = now_('yyyy/MM/dd HH:mm:ss');
  v[PUNCH.emp] = emp.name; v[PUNCH.date] = date.replace(/-/g, '/'); v[PUNCH.week] = week_(date); v[PUNCH.time] = time; v[PUNCH.kind] = kind;
  v[PUNCH.health] = health ? health.name : ''; v[PUNCH.state] = ACTIVE; v[PUNCH.line] = ''; v[PUNCH.empId] = emp.id; v[PUNCH.healthId] = health ? health.id : '';
  append_(PUNCH, v);
  return v[PUNCH.no];
}
function dropPunch_(p) { sheet_(PUNCH).getRange(p.row, PUNCH.state + 1).setValue(CANCELED); }

/** 今日の全員の状態 {従業員ID: '出勤中'} */
function states_() {
  var by = {}, t = today_();
  punches_(function (p) { return p.date === t; }, TAIL).forEach(function (p) { (by[p.empId] = by[p.empId] || []).push(p); });
  Object.keys(by).forEach(function (k) { by[k] = calc_(by[k]).state; });
  return by;
}

function punch_(a) {
  var s = settings_(), tell = '', health = null;
  var out = withLock_(function () {
    var emp = byId_(employees_(), a.emp, 'この名前は使えなくなりました。'), t = today_(), now = normTime_(now_('HH:mm'));
    if (a.health) health = byId_(healths_(), a.health, 'この体調は使えなくなりました。');
    var mine = punches_(function (p) { return p.empId === emp.id && p.date === t; }, TAIL), last = mine[mine.length - 1];
    // 電波が切れてすぐ押し直したときは、同じものを二重に記録しない
    if (last && last.kind === a.kind && mins_(now) - mins_(last.time) <= 3) return { no: last.no, time: last.time, state: calc_(mine).state, name: emp.name };
    var state = calc_(mine).state;
    if (next_(s)[state].indexOf(a.kind) < 0) throw fail_('いまは「' + (state || 'まだ出勤していません') + '」です。「' + a.kind + '」は押せません。');
    if (!health && (s.ask === '毎回' || a.kind === IN) && healths_().some(function (h) { return h.show; })) throw fail_('先に 体調を選んでください。');
    var no = addPunch_(emp, t, now, a.kind, health);
    mine = punches_(function (p) { return p.empId === emp.id && p.date === t; }, TAIL);
    writeDay_(emp.name, emp.id, t, mine);
    // 同じ体調を 1 日に何度も知らせない
    var bad = health && health.tell && !mine.some(function (p) { return p.no !== no && p.healthId === health.id; });
    if (bad || s.punch === 'する') tell = (bad ? '【体調】' : '【勤怠】') + emp.name + 'さん\n' + now + ' ' + a.kind + (health ? '\n体調：' + health.name : '');
    var c = calc_(mine);
    return { no: no, time: now, state: c.state, name: emp.name, work: a.kind === OUT ? hours_(c.work) : '' };
  });
  if (tell) { var r = tell_(s, { no: out.no }, false, tell, PUNCH); out.line = r.line; out.preview = r.preview; }
  out.bad = !!(health && health.tell);
  return out;
}

/** 押したすぐあとの「まちがえた」。今日の自分の最後の 1 回だけ取り消せる */
function undo_(a) {
  withLock_(function () {
    var t = today_(), mine = punches_(function (p) { return p.empId === a.emp && p.date === t; }, TAIL), last = mine[mine.length - 1];
    if (!last || last.no !== a.no) throw fail_('もう取り消せません。管理者に知らせてください。');
    dropPunch_(last);
    writeDay_(last.emp, a.emp, t, mine.slice(0, -1));
  });
  return {};
}

/** 設定画面の「勤怠」。その日の全員と、その月の合計 */
function attend_(a) {
  var date = normDate_(a.date), t = today_(), by = {}, order = {}, days = [], month = {};
  if (!date) throw fail_('日にちを選んでください。');
  var emps = employees_();
  emps.forEach(function (e, i) { order[e.id] = { i: i, e: e }; });
  punches_(function (p) { return p.date.slice(0, 7) === date.slice(0, 7); }).forEach(function (p) { var k = p.date + '|' + p.empId; (by[k] = by[k] || []).push(p); });
  Object.keys(by).forEach(function (k) {
    var l = by[k], c = calc_(l, l[0].date < t), o = order[l[0].empId], id = l[0].empId;
    var who = { empId: id, emp: o ? o.e.name : l[0].emp, color: o ? o.e.color : '#5a6470', i: o ? o.i : 999 };
    var m = month[id] = month[id] || { empId: id, emp: who.emp, color: who.color, i: who.i, days: 0, work: 0, memo: 0 };
    m.days++; m.work += c.work; if (c.memo) m.memo++;
    if (l[0].date !== date) return;
    who.first = c.first; who.last = c.last; who.rest = c.rest; who.work = c.last ? hours_(c.work) : ''; who.state = c.state; who.memo = c.memo; who.health = c.health.join('→');
    who.list = l.map(function (p) { return { no: p.no, time: p.time, kind: p.kind, health: p.health }; });
    days.push(who);
  });
  // まだ何もない人も出しておくと、押し忘れをその場で足せる
  emps.filter(function (e) { return e.show && !days.some(function (d) { return d.empId === e.id; }); }).forEach(function (e) {
    days.push({ empId: e.id, emp: e.name, color: e.color, i: order[e.id].i, first: '', last: '', rest: 0, work: '', state: '', memo: '', health: '', list: [] });
  });
  var sort = function (x, y) { return x.i - y.i; };
  return { date: date, day: days.sort(sort), month: Object.keys(month).map(function (k) { month[k].work = hours_(month[k].work); return month[k]; }).sort(sort) };
}
/** 管理者が打刻を足す・取り消す */
function fixPunch_(a) {
  withLock_(function () {
    var date = normDate_(a.date);
    if (!date || date > today_()) throw fail_('この日は直せません。');
    var name, find = function (p) { return p.empId === a.emp && p.date === date; }, list = punches_(find);
    if (a.no) {
      var p = list.filter(function (x) { return x.no === a.no; })[0];
      if (!p) throw fail_('もう取り消してあります。');
      dropPunch_(p); name = p.emp;
    } else {
      var emp = byId_(employees_(), a.emp, 'この従業員は見つかりません。'), time = normTime_(a.time);
      if (!time || [IN, REST, BACK, OUT].indexOf(a.kind) < 0) throw fail_('時刻を入れてください。');
      addPunch_(emp, date, time, a.kind, null); name = emp.name;
    }
    writeDay_(name, a.emp, date, punches_(find));
  });
  return attend_(a);
}

// ======================================================================
//  画面からの入口
// ======================================================================

function doGet(e) {
  // お見せする用は、入っている番号が変わったときに 1 回だけ設定する（あとから自分で変えた番号は消さない）
  if (PRESET.demo && props_().getProperty('PRESET_PIN') !== PRESET.pin) withLock_(function () { prepare_(); setPin_(PRESET.pin); props_().setProperty('PRESET_PIN', PRESET.pin); });
  var key = PRESET.demo ? props_().getProperty('TABLET_KEY') : (e && e.parameter && e.parameter.k) || '';
  var t = HtmlService.createTemplate(INDEX_HTML);
  var boot;
  try { boot = goodKey_(key) ? boot_() : { locked: true, ready: !!props_().getProperty('PIN') }; }
  catch (err) { console.error(err); boot = { error: true }; }
  boot.key = goodKey_(key) ? key : '';
  t.boot = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
  return t.evaluate().setTitle('出勤・休みボード')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function goodKey_(k) { var x = props_().getProperty('TABLET_KEY'); return !!x && k === x; }

/** 画面から呼べるただ一つの関数。返事は {ok, data} か {ok:false, message} */
function api(name, auth, arg) {
  try {
    arg = arg || {};
    if (name === 'login') return { ok: true, data: login_(arg) };
    if (Object.prototype.hasOwnProperty.call(TABLET_API, name)) {
      if (!goodKey_(auth)) throw fail_('この画面は使えなくなりました。管理者に知らせてください。');
      return { ok: true, data: TABLET_API[name](arg) };
    }
    if (Object.prototype.hasOwnProperty.call(ADMIN_API, name)) {
      var cache = CacheService.getScriptCache();
      if (!auth || !cache.get('admin_' + auth)) return { ok: false, relogin: true, message: '時間がたったので、もう一度 暗証番号を入れてください。' };
      cache.put('admin_' + auth, '1', 3600);
      return { ok: true, data: ADMIN_API[name](arg) };
    }
    throw fail_('使えない操作です。');
  } catch (e) {
    if (!e.shown) console.error(name, e && e.stack || e);
    return { ok: false, message: e.shown ? e.message : 'うまくいきませんでした。もう一度押してください。' };
  }
}

function boot_() {
  withLock_(fillIds_);
  var s = settings_(), t = today_();
  return {
    today: t, now: Date.now(), states: states_(), next: next_(s),
    healths: healths_().filter(function (x) { return x.show; }).map(function (x) { return { id: x.id, name: x.name, color: x.color }; }),
    min: addDays_(t, s.lead), max: endOfMonth_(t, s.months), settings: s,
    employees: employees_().filter(function (x) { return x.show; }).map(function (x) { return { id: x.id, name: x.name, color: x.color }; }),
    types: types_().filter(function (x) { return x.show; }).map(function (x) {
      return { id: x.id, name: x.name, time: x.time, start: x.start, end: x.end, color: x.color };
    })
  };
}

/** 画面に出す形にした、いまの連絡の一覧（日付順。同じ日の中では従業員の並び順） */
function list_(filter) {
  var types = {}, emps = {};
  types_().forEach(function (t) { types[t.id] = t; });
  employees_().forEach(function (e, i) { emps[e.id] = { color: e.color, name: e.name, i: i }; });
  return records_(filter).map(function (r) {
    var t = types[r.typeId], e = emps[r.empId];
    return {
      date: r.date, empId: r.empId, emp: e ? e.name : r.emp, empColor: e ? e.color : '#5a6470', i: e ? e.i : 999,
      label: r.label, start: r.start, end: r.end, typeId: r.typeId, color: t ? t.color : '灰', off: t ? t.off : !r.start, line: r.line
    };
  }).sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : x.i - y.i; });
}

/** 今月からあとの連絡。見せない設定なら本人の分だけ */
function plans_(a) {
  var from = today_().slice(0, 8) + '01', all = settings_().share === 'する';
  return list_(function (r) { return r.date >= from && (all || r.empId === a.emp); }).map(function (r) { delete r.line; return r; });
}

function byId_(list, id, msg) {
  var x = list.filter(function (i) { return i.id === id; })[0];
  if (!x) throw fail_(msg);
  return x;
}
function checkDate_(v, s) {
  var d = normDate_(v), t = today_();
  if (!d || d > endOfMonth_(t, s.months)) throw fail_('この日は選べません。');
  if (d < addDays_(t, s.lead)) throw fail_('この日は しめきりを過ぎました。直接 知らせてください。');
  return d;
}

var TABLET_API = {
  boot: boot_,
  plans: plans_,
  punch: punch_,
  undo: undo_,

  submit: function (a) {
    var s = settings_();
    var saved = withLock_(function () {
      var emp = byId_(employees_(), a.emp, 'この名前は使えなくなりました。');
      var type = byId_(types_(), a.type, 'このボタンは使えなくなりました。');
      if (!emp.show || !type.show) throw fail_('設定が変わりました。はじめから やり直してください。');
      var date = checkDate_(a.date, s), start = '', end = '';
      if (type.time) {
        start = normTime_(a.start); end = normTime_(a.end);
        if (!start || !end || mins_(start) >= mins_(end) || mins_(start) < mins_(s.first) || mins_(end) > mins_(s.last)) throw fail_('時間を もう一度えらんでください。');
      }
      var olds = records_(function (r) { return r.empId === emp.id && r.date === date; });
      var last = olds[olds.length - 1];
      // 電波が切れて同じ内容をもう一度送ったとき、二重に記録しない
      if (last && last.typeId === type.id && last.label === type.name && last.start === start && last.end === end) {
        return { rec: last, done: last.line === '送信済み', before: '' };
      }
      var at = now_('yyyy/MM/dd HH:mm:ss');
      var v = [];
      v[REC.no] = 'R' + now_('yyMMddHHmmss') + '-' + randomKey_().slice(0, 4);
      v[REC.at] = at; v[REC.emp] = emp.name; v[REC.date] = date.replace(/-/g, '/'); v[REC.week] = week_(date);
      v[REC.label] = type.name; v[REC.start] = start; v[REC.end] = end; v[REC.state] = ACTIVE;
      v[REC.upd] = at; v[REC.line] = '送信中'; v[REC.empId] = emp.id; v[REC.typeId] = type.id;
      append_(REC, v);
      olds.forEach(function (r) { setState_(r, CHANGED); });
      return { rec: record_({ row: 0, v: v }), done: false, before: last ? what_(last) : '' };
    });
    var r = saved.rec;
    return tell_(s, r, saved.done,
      (saved.before ? '【変更】' : '【連絡】') + r.emp + 'さん\n' + jpDate_(r.date) + '\n' +
      (saved.before ? saved.before + '\n → ' : '') + what_(r));
  },

  cancel: function (a) {
    var s = settings_();
    var r = withLock_(function () {
      var date = checkDate_(a.date, s);
      var olds = records_(function (x) { return x.empId === a.emp && x.date === date; });
      olds.forEach(function (x) { setState_(x, CANCELED); });
      return olds[olds.length - 1];
    });
    if (!r) return { line: '' }; // もう取り消してある
    return tell_(s, r, false, '【とりけし】' + r.emp + 'さん\n' + jpDate_(r.date) + '\n' + what_(r) + ' を取り消しました');
  }
};

function tell_(s, r, done, text, def) {
  var out = { line: done ? '送信済み' : notify_(s, r, text, def || REC) };
  if (PRESET.demo) out.preview = text; // お見せする用では、LINE に届く文を画面に出す
  return out;
}

function setState_(r, state) {
  sheet_(REC).getRange(r.row, REC.state + 1, 1, 2).setValues([[state, now_('yyyy/MM/dd HH:mm:ss')]]);
}

// ======================================================================
//  LINE
// ======================================================================

function dests_() { try { return JSON.parse(props_().getProperty('LINE_DESTS') || '[]'); } catch (e) { return []; } }
function saveDests_(d) { props_().setProperty('LINE_DESTS', JSON.stringify(d)); }

function line_(path, payload, token) {
  var opt = { headers: { Authorization: 'Bearer ' + (token || props_().getProperty('LINE_TOKEN') || '') }, muteHttpExceptions: true };
  if (payload) { opt.method = 'post'; opt.contentType = 'application/json'; opt.payload = JSON.stringify(payload); }
  return UrlFetchApp.fetch('https://api.line.me/v2/bot/' + path, opt);
}

/** 全部の宛先に送り、結果を短い言葉で返す。ここで失敗しても記録は残す */
function push_(text) {
  var ds = dests_();
  if (!props_().getProperty('LINE_TOKEN') || !ds.length) return '未設定';
  var errs = [];
  ds.forEach(function (d) {
    try {
      var c = line_('message/push', { to: d.id, messages: [{ type: 'text', text: text }] }).getResponseCode();
      if (c !== 200) errs.push(d.name + ': ' + ({ 401: 'トークンが違います', 429: '今月の通数の上限か、送りすぎです' }[c] || 'エラー' + c));
    } catch (e) { console.error(e); errs.push(d.name + ': つながりません'); }
  });
  return errs.length ? (errs.length < ds.length ? '一部失敗' : '失敗') + '（' + errs.join('、') + '）' : '送信済み';
}

/** LINE に送って、結果を記録シートに書く */
function notify_(s, rec, text, def) {
  var res = '失敗';
  try { res = s.notify === 'する' ? push_(text) : '通知しない設定'; } catch (e) { console.error(e); }
  try {
    withLock_(function () {
      // 待っている間に行が動くこともあるので、受付番号で探し直す
      var r = rows_(def).filter(function (x) { return x.v[def.no] === rec.no; })[0];
      if (r) sheet_(def).getRange(r.row, def.line + 1).setValue(res);
    });
  } catch (e) { console.error(e); }
  return res.slice(0, 2) === '失敗' || res.slice(0, 2) === '一部' ? '失敗' : res;
}

/** LINE からの受信。送り先の登録にだけ使う */
function doPost(e) {
  try {
    var k = props_().getProperty('WEBHOOK_KEY');
    if (k && e.parameter.k === k) (JSON.parse(e.postData.contents).events || []).forEach(event_);
  } catch (err) { console.error(err); }
  return HtmlService.createHtmlOutput('ok');
}

function event_(ev) {
  var src = ev.source || {}, id = src.groupId || src.roomId || src.userId;
  var say = function (t) { line_('message/reply', { replyToken: ev.replyToken, messages: [{ type: 'text', text: t }] }); };
  if (ev.type === 'join') return say('このグループに休みの連絡を送るには、設定画面に出ている合言葉を「登録 123456」のように送ってください。');
  if (ev.type === 'leave' || ev.type === 'unfollow') return withLock_(function () { saveDests_(dests_().filter(function (d) { return d.id !== id; })); });
  if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text' || !id) return;
  var m = norm_(ev.message.text).match(/^登録\s*(\d{6})$/);
  if (!m) return;
  var msg;
  try {
    withLock_(function () {
      guard_('code', 10, function () { return m[1] === props_().getProperty('LINE_CODE'); }, '合言葉が違います。設定画面の「LINE」で確認してください。');
      var ds = dests_().filter(function (d) { return d.id !== id; });
      ds.push({ id: id, name: destName_(src) });
      saveDests_(ds);
    });
    msg = '登録しました。これから休みの連絡がここに届きます。';
  } catch (err) { if (!err.shown) throw err; msg = err.message; }
  say(msg);
}
function destName_(src) {
  try {
    if (src.groupId) return 'グループ「' + JSON.parse(line_('group/' + src.groupId + '/summary').getContentText()).groupName + '」';
    if (src.userId && !src.roomId) return JSON.parse(line_('profile/' + src.userId).getContentText()).displayName + 'さん';
  } catch (e) { console.error(e); }
  return src.userId && !src.roomId ? '個人' : 'グループ';
}

// ======================================================================
//  設定画面
// ======================================================================

function checkPin_(pin) {
  var p = props_();
  if (!p.getProperty('PIN')) throw fail_('まだ初期設定がすんでいません。スプレッドシートのメニュー「出勤・休み → 初期設定」を押してください。');
  if (hash_(p.getProperty('PIN_SALT'), norm_(pin)) !== p.getProperty('PIN')) throw fail_('暗証番号が違います。');
}
function setPin_(pin) {
  pin = norm_(pin);
  if (!/^\d{4,8}$/.test(pin)) throw fail_('暗証番号は 4〜8 けたの数字にしてください。');
  var salt = randomKey_();
  props_().setProperties({ PIN_SALT: salt, PIN: hash_(salt, pin) });
}
function login_(a) {
  checkPin_(a.pin);
  var token = randomKey_();
  CacheService.getScriptCache().put('admin_' + token, '1', 3600);
  return { token: token, url: tabletUrl_() };
}
function webUrl_() { return ScriptApp.getService().getUrl() || ''; }
function tabletUrl_() { var u = webUrl_(); return u && u + '?k=' + props_().getProperty('TABLET_KEY'); }

function admin_() {
  withLock_(fillIds_);
  var p = props_(), s = settings_(), u = webUrl_();
  return {
    employees: employees_(), types: types_(), healths: healths_(), colors: COLORS, personColors: PERSON_COLORS,
    settings: SETTINGS.map(function (x) {
      return { key: x.key, label: x.label, note: x.note, value: s[x.key], min: x.min, max: x.max, time: !!x.time, choices: x.choices || null };
    }),
    tabletUrl: tabletUrl_(),
    line: {
      token: !!p.getProperty('LINE_TOKEN'), code: p.getProperty('LINE_CODE'),
      webhook: u && u + '?k=' + p.getProperty('WEBHOOK_KEY'),
      dests: dests_().map(function (d) { return d.name; })
    }
  };
}

/** 設定を変えて、新しい中身を返す */
function edit_(fn) { return function (a) { withLock_(function () { fn(a); }); return admin_(); }; }

function saveItem_(def, list, a, values) {
  var same = list.filter(function (x) { return x.name === values[0] && x.id !== a.id; })[0];
  if (same) throw fail_('同じ名前が もうあります' + (same.show ? '。' : '（いまは かくしてあります）。'));
  if (a.id) writeRow_(def, byId_(list, a.id, '見つかりません。画面を開き直してください。').row, values.concat([a.id]));
  else append_(def, values.concat([newId_(def)]));
}
function which_(a) { return a.kind === 'health' ? { def: HEALTH, list: healths_() } : a.kind === 'type' ? { def: TYPE, list: types_() } : { def: EMP, list: employees_() }; }

var ADMIN_API = {
  admin: admin_,

  saveEmployee: edit_(function (a) {
    var name = cleanName_(a.name, 20);
    if (!name) throw fail_('名前を入れてください。');
    var old = employees_().filter(function (x) { return x.id === a.id; })[0];
    var color = isColor_(a.color) ? a.color.toLowerCase() : old ? old.color : freeColor_();
    saveItem_(EMP, employees_(), a, [name, a.show === false ? HIDE : SHOW, color]);
    paint_(employees_().filter(function (x) { return x.name === name; })[0].row, color);
    personSheets_();
  }),
  saveType: edit_(function (a) {
    var name = cleanName_(a.name, 20), s = settings_(), start = '', end = '';
    if (!name) throw fail_('ボタンの名前を入れてください。');
    if (a.time) {
      start = normTime_(a.start); end = normTime_(a.end);
      if (!start || !end || mins_(start) >= mins_(end)) throw fail_('はじめに出す時間は、開始が終了より早くなるようにしてください。');
      if (mins_(start) < mins_(s.first) || mins_(end) > mins_(s.last)) throw fail_('時間は ' + s.first + '〜' + s.last + ' の間にしてください（「きほん」で広げられます）。');
    }
    if (COLORS.indexOf(a.color) < 0) throw fail_('色を選んでください。');
    saveItem_(TYPE, types_(), a, [name, a.time ? KIND_TIME : KIND_FIXED, start, end, a.color, a.show === false ? HIDE : SHOW, a.off ? YES : NO]);
  }),
  saveHealth: edit_(function (a) {
    var name = cleanName_(a.name, 20);
    if (!name) throw fail_('名前を入れてください。');
    if (COLORS.indexOf(a.color) < 0) throw fail_('色を選んでください。');
    saveItem_(HEALTH, healths_(), a, [name, a.color, a.tell ? YES : NO, a.show === false ? HIDE : SHOW]);
  }),
  attend: attend_,
  fixPunch: fixPunch_,
  move: edit_(function (a) {
    var w = which_(a), i = w.list.map(function (x) { return x.id; }).indexOf(a.id), j = i + (a.up ? -1 : 1);
    if (i < 0 || j < 0 || j >= w.list.length) return;
    var all = {}, A = w.list[i].row, B = w.list[j].row;
    rows_(w.def).forEach(function (r) { all[r.row] = r.v; });
    writeRow_(w.def, A, all[B]);
    writeRow_(w.def, B, all[A]);
    if (w.def === EMP) { paint_(A, all[B][EMP.color]); paint_(B, all[A][EMP.color]); }
  }),
  remove: edit_(function (a) {
    var w = which_(a);
    sheet_(w.def).deleteRow(byId_(w.list, a.id, 'もう消えています。').row);
  }),
  saveSettings: edit_(function (a) {
    var cur = settings_(), rows = rows_(CONF);
    SETTINGS.forEach(function (s) {
      if (a[s.key] === undefined) return;
      var v = checkSetting_(s, a[s.key]);
      if (v === null) throw fail_('「' + s.label + '」を確認してください' + (s.min !== undefined ? '（' + s.min + '〜' + s.max + ' の数字）' : '') + '。');
      cur[s.key] = v;
    });
    if (mins_(cur.first) >= mins_(cur.last)) throw fail_('一番早い時刻は、一番遅い時刻より前にしてください。');
    SETTINGS.forEach(function (s) {
      var r = rows.filter(function (x) { return x.v[0].trim() === s.label; })[0];
      if (r) writeRow_(CONF, r.row, [s.label, String(cur[s.key]), s.note]);
      else append_(CONF, [s.label, String(cur[s.key]), s.note]);
    });
  }),
  changePin: edit_(function (a) { setPin_(a.pin); }),
  saveToken: edit_(function (a) {
    var t = norm_(a.token);
    if (!/^[\x21-\x7e]{40,}$/.test(t)) throw fail_('チャネルアクセストークン（長い英数字）を貼り付けてください。');
    var c = line_('info', null, t).getResponseCode();
    if (c === 200) props_().setProperty('LINE_TOKEN', t);
    else { throw fail_('LINE につながりませんでした。トークンを確認してください（エラー' + c + '）。'); }
  }),
  removeDest: edit_(function (a) {
    var ds = dests_();
    if (ds[a.index] && ds[a.index].name === a.name) { ds.splice(a.index, 1); saveDests_(ds); }
  }),
  testLine: function () { return { line: push_('【テスト】' + settings_().farm + 'の出勤・休みボードから送りました。') }; },

  /** ひと月分の連絡（日付順） */
  month: function (a) {
    if (!/^\d{4}-\d{2}$/.test(a.ym)) throw fail_('月を選んでください。');
    return list_(function (r) { return r.date.slice(0, 7) === a.ym; });
  }
};

// ======================================================================
//  スプレッドシートのメニュー
// ======================================================================

function onOpen() {
  SpreadsheetApp.getUi().createMenu('出勤・休み')
    .addItem('初期設定', 'menuSetup')
    .addItem('暗証番号を決め直す', 'menuPin')
    .addItem('「勤怠日別」を作り直す', 'menuDays')
    .addToUi();
}
function prepare_() {
  [REC, PUNCH, DAY, EMP, TYPE, HEALTH, CONF].forEach(sheet_);
  var p = props_();
  if (!p.getProperty('TABLET_KEY')) p.setProperty('TABLET_KEY', randomKey_());
  if (!p.getProperty('WEBHOOK_KEY')) p.setProperty('WEBHOOK_KEY', randomKey_());
  if (!p.getProperty('LINE_CODE')) p.setProperty('LINE_CODE', String(100000 + parseInt(randomKey_().slice(0, 8), 16) % 900000));
  fillIds_();
  personSheets_();
}
function menuSetup() {
  var ui = SpreadsheetApp.getUi();
  withLock_(prepare_);
  var first = !props_().getProperty('PIN');
  if (first) setPin_(FIRST_PIN);
  ui.alert('初期設定ができました。\n\n' + (first ? '設定画面の暗証番号は ' + FIRST_PIN + ' です。使い始める前に「出勤・休み → 暗証番号を決め直す」で変えてください。\n\n' : '') + '次は Apps Script の画面で「デプロイ → 新しいデプロイ → ウェブアプリ」です（使い方.md の手順 4）。');
}
/** 「勤怠」シートを手で直したあとに、まとめを作り直す */
function menuDays() {
  var ui = SpreadsheetApp.getUi();
  withLock_(function () {
    var by = {}, t = today_(), sh = sheet_(DAY);
    punches_(function () { return true; }).forEach(function (p) { var k = p.date + '|' + p.empId; (by[k] = by[k] || []).push(p); });
    var out = Object.keys(by).map(function (k) {
      var l = by[k], c = calc_(l, l[0].date < t), d = l[0].date;
      return [d.replace(/-/g, '/'), week_(d), l[l.length - 1].emp, c.first, c.last, String(c.rest), c.last ? hours_(c.work) : '', c.last ? String(c.work) : '', c.health.join('→'), c.memo, l[0].empId];
    });
    var old = sh.getLastRow() - 1;
    if (old > 0) sh.getRange(2, 1, old, DAY.header.length).clearContent();
    if (out.length + 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), out.length + 1 - sh.getMaxRows());
    if (out.length) sh.getRange(2, 1, out.length, DAY.header.length).setNumberFormat('@').setValues(out);
  });
  ui.alert('作り直しました。');
}
function menuPin() {
  var ui = SpreadsheetApp.getUi();
  if (askPin_(ui)) { CacheService.getScriptCache().remove('ng_pin'); ui.alert('暗証番号を変えました。'); } // 前の版の「30分停止」が残っていても解く
}
function askPin_(ui) {
  var r = ui.prompt('設定画面の暗証番号', '4〜8 けたの数字を決めて入れてください（6 けた以上がおすすめ）', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return false;
  try { setPin_(r.getResponseText()); return true; } catch (e) { ui.alert(e.message); return false; }
}

// ===== タブレットの画面（index.html と同じ中身。直すときは index.html を直して build-gas.js を動かす） =====
var INDEX_HTML = [
  "<!DOCTYPE html>",
  "<html lang=\"ja\">",
  "<head>",
  "<base target=\"_top\">",
  "<meta charset=\"utf-8\">",
  "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
  "<title>出勤・休みボード</title>",
  "<link rel=\"stylesheet\" href=\"https://fonts.googleapis.com/css2?family=BIZ+UDPGothic:wght@400;700&display=swap\">",
  "<style>",
  ":root{color-scheme:light;--nasu:#3a2057;--nasu2:#efe9f6;--ink:#1c1424;--sub:#5a5163;--line:#b9aec6;--go:#17703a;--bad:#b3261e}",
  "*{box-sizing:border-box;min-width:0}",
  "html,body{height:100%}",
  "body{margin:0;background:#fff;color:var(--ink);font:700 24px/1.4 \"BIZ UDPGothic\",\"BIZ UDGothic\",\"Hiragino Sans\",\"Noto Sans JP\",sans-serif;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation}",
  "button,input,select{font:inherit;color:inherit}",
  "button{cursor:pointer;border:3px solid var(--nasu);background:#fff;border-radius:14px;min-height:64px;padding:8px 20px;touch-action:manipulation}",
  "button:active:not(:disabled){transform:translateY(2px);filter:brightness(.92)}",
  "button:disabled{opacity:.35;cursor:default}",
  ":focus-visible{outline:5px solid #f2b500;outline-offset:2px}",
  "h1{font-size:clamp(28px,4vw,38px);line-height:1.25;margin:0;text-wrap:balance}",
  "p{margin:0}",
  "[hidden]{display:none!important}",
  "#app{min-height:100%;display:grid;grid-template-rows:auto 1fr auto}",
  "header{background:var(--nasu);color:#fff;padding:12px 24px;display:flex;align-items:center;justify-content:space-between;gap:8px 24px;flex-wrap:wrap}",
  "header b{font-size:22px}",
  ".steps{display:flex;list-style:none;margin:0;padding:0;gap:6px;font-size:20px}",
  ".steps li{padding:4px 14px;border-radius:99px;color:#cbbbdd}",
  ".steps .on{background:#fff;color:var(--nasu)}",
  ".steps .past{color:#fff}",
  "button,h1,.now,p{word-break:auto-phrase}",
  ".month button,.main,.tabs button{white-space:nowrap}",
  "main{padding:20px 24px;width:100%;max-width:1240px;margin:0 auto;display:flex;flex-direction:column;gap:18px}",
  "footer{padding:0 24px 18px;width:100%;max-width:1240px;margin:0 auto;display:flex;justify-content:space-between;align-items:end;gap:16px}",
  ".back{min-height:72px;font-size:26px;padding-inline:30px}",
  ".small{font-size:18px;min-height:52px;border-width:2px;color:var(--sub);border-color:var(--line)}",
  ".names{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:16px}",
  ".names button{min-height:104px;font-size:32px;border-color:transparent}",
  ".see{background:var(--nasu);color:#fff}",
  ".empty{font-size:24px;color:var(--sub);padding:32px 0}",
  ".names small{display:block;font-size:20px;line-height:1.2}",
  ".modes{display:grid;grid-template-columns:1fr 1fr;border:3px solid var(--nasu);border-radius:16px;overflow:hidden}",
  ".modes button{border:0;border-radius:0;min-height:76px;font-size:30px;color:var(--nasu)}",
  ".modes .on{background:var(--nasu);color:#fff}",
  ".scroll{overflow-x:auto}",
  "table{border-collapse:collapse;width:100%;font-size:19px}",
  "th{text-align:left;font-size:16px;color:var(--sub);white-space:nowrap}",
  "th,td{padding:8px 12px 8px 0;border-bottom:1px solid var(--line);white-space:nowrap}",
  ".ng{color:var(--bad)}",
  "/* カレンダー */",
  ".month{display:flex;align-items:center;justify-content:space-between;gap:12px}",
  ".month h2{margin:0;font-size:34px;white-space:nowrap}",
  ".cal{flex:1;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-template-rows:auto;grid-auto-rows:minmax(74px,1fr);gap:6px}",
  ".cal i{font-style:normal;text-align:center;font-size:20px}",
  ".cal .sun{color:var(--bad)}.cal .sat{color:#1d5fa8}",
  ".cal button{padding:4px;border-width:2px;border-color:var(--line);border-radius:10px;font-size:30px;line-height:1.1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;overflow:hidden}",
  ".cal button span{font-size:17px;line-height:1.15;overflow-wrap:anywhere}",
  ".cal button.today{border:5px solid var(--nasu)}",
  ".cal button.off{background:#eeecf0;border-color:#eeecf0;color:#77707e;opacity:1}",
  ".cal button.off[style]{opacity:.55}",
  ".flow{display:flex;flex-wrap:wrap;gap:8px 6px;list-style:none;margin:0;padding:0;font-size:22px;justify-content:center;align-items:center}",
  ".flow li{padding:8px 16px;border-radius:99px;border:3px solid var(--line);color:var(--sub);white-space:nowrap}",
  ".flow li+li{position:relative;margin-left:26px}",
  ".flow li+li::before{content:\"→\";position:absolute;left:-29px;color:var(--sub)}",
  ".flow .did{background:#e3f3e8;border-color:#17703a;color:#17703a}",
  ".flow .nx{background:var(--nasu);border-color:var(--nasu);color:#fff}",
  ".types.one{grid-template-columns:1fr}.types.one button{font-size:52px}",
  "/* みんなの予定 */",
  ".board button{align-items:stretch;justify-content:flex-start;gap:3px;padding:3px 4px;font-size:22px;text-align:left}",
  ".board{grid-auto-rows:minmax(96px,auto)}",
  ".board .top{display:flex;justify-content:space-between;align-items:center;font-size:24px;padding:0 2px}",
  ".board .top b{font-size:16px;white-space:nowrap}",
  ".board .many{background:#ffe680;border:4px solid #c23a00}",
  ".board .many .top b{background:#c23a00;color:#fff;border-radius:6px;padding:2px 7px}",
  ".board .who{border-radius:6px;padding:2px 6px;font-size:16px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:clip;border:2px solid transparent}",
  ".board .come{background:#fff!important;color:var(--ink)!important;border:2px dashed}",
  ".board .rest{color:var(--ink);padding:0 4px}",
  ".key{display:flex;gap:8px 20px;flex-wrap:wrap;font-size:18px;align-items:center}",
  ".key span{display:inline-flex;align-items:center;gap:8px}",
  ".key i{width:34px;height:22px;border-radius:5px;border:3px solid transparent}",
  ".dayList{list-style:none;margin:0;padding:0;display:grid;gap:10px}",
  ".dayList li{display:flex;align-items:center;gap:14px;flex-wrap:wrap;font-size:24px;font-weight:700}",
  ".dayList .who{border-radius:10px;padding:8px 16px}",
  ".others{background:#ffe680;border-radius:14px;padding:12px 20px;display:flex;gap:8px 12px;flex-wrap:wrap;align-items:center}",
  ".others .who{border-radius:8px;padding:3px 12px}",
  ".others.few{background:var(--nasu2)}",
  ".note{background:#e3f3e8;border-radius:14px;padding:12px 22px;font-size:20px;white-space:pre-line}",
  ".note small{display:block;color:#17703a;font-size:16px}",
  "/* 連絡の種類 */",
  ".types{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;flex:1;grid-auto-rows:minmax(96px,190px)}",
  ".types button{font-size:36px}",
  ".now{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;background:#fff3c4;border-radius:14px;padding:14px 20px;font-size:26px}",
  ".now button{border-color:var(--bad);color:var(--bad)}",
  "/* 確認 */",
  ".card{border:3px solid var(--nasu);border-radius:18px;padding:18px 26px;display:grid;gap:8px;font-size:34px;line-height:1.3}",
  ".card em{font-style:normal;color:#fff;border-radius:12px;padding:8px 18px;justify-self:start}",
  ".times{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:16px}",
  ".time{background:var(--nasu2);border-radius:16px;padding:12px 16px;display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:8px;text-align:center}",
  ".time small{grid-column:1/-1;font-size:24px}",
  ".time output{font-size:50px;line-height:1.1;font-variant-numeric:tabular-nums}",
  ".time button{width:104px;min-height:88px;font-size:24px;padding:4px}",
  ".go{background:var(--go);border-color:var(--go);color:#fff;font-size:40px;min-height:116px;width:100%}",
  ".go.red{background:var(--bad);border-color:var(--bad)}",
  ".done{flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:20px;font-size:28px}",
  ".done svg{width:150px;height:150px}",
  ".done h1{font-size:44px}",
  ".done .row{display:flex;gap:18px;flex-wrap:wrap;justify-content:center;margin-top:12px}",
  ".done .row button{min-height:92px;font-size:28px;padding-inline:32px}",
  ".warn{background:#fff3c4;border-radius:14px;padding:12px 20px;font-size:24px}",
  "#msg{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 32px);background:var(--ink);color:#fff;border-radius:16px;padding:18px 28px;font-size:26px;z-index:9;box-shadow:0 6px 30px #0006}",
  "#wait{position:fixed;inset:0;background:#fffc;display:grid;place-content:center;font-size:38px;z-index:8}",
  "/* 暗証番号 */",
  ".pad{display:grid;grid-template-columns:repeat(3,minmax(0,130px));gap:12px;justify-content:center}",
  ".pad button{min-height:84px;font-size:34px;padding:4px}",
  ".dots{font-size:44px;height:56px;line-height:56px;letter-spacing:.2em;text-align:center}",
  ".mid{text-align:center}",
  "/* 設定画面 */",
  ".adm{font-size:19px;font-weight:400;gap:22px}",
  ".adm h2{font-size:26px;margin:0}",
  ".adm button{min-height:50px;border-width:2px;font-size:18px;padding:6px 16px;border-radius:10px}",
  ".adm button.main,dialog button.main{background:var(--nasu);color:#fff}",
  ".tabs{display:flex;flex-wrap:wrap;gap:8px}",
  ".tabs .on{background:var(--nasu);color:#fff}",
  ".list{list-style:none;margin:0;padding:0;border-top:2px solid var(--line)}",
  ".list li{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}",
  ".list li>span{flex:1 1 180px;font-size:22px;font-weight:700}",
  ".list small{font-weight:400;font-size:16px;color:var(--sub);display:block}",
  ".chip{display:inline-block;color:#fff;border-radius:8px;padding:3px 12px;font-weight:700}",
  ".field{display:grid;gap:4px}",
  ".field small{color:var(--sub);font-size:16px}",
  ".field input,.field select{border:2px solid var(--line);border-radius:10px;padding:10px 12px;background:#fff;width:100%;font-size:20px;min-height:52px;user-select:text;-webkit-user-select:text}",
  ".grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:18px 28px}",
  ".row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}",
  ".swatch{display:flex;gap:10px;flex-wrap:wrap}",
  ".swatch label{cursor:pointer}",
  ".swatch input{position:absolute;opacity:0}",
  ".swatch span{display:block;padding:10px 16px;border-radius:10px;color:#fff;border:4px solid #fff;outline:2px solid transparent}",
  ".swatch input:checked+span{outline-color:var(--ink)}",
  ".swatch input:focus-visible+span{outline:5px solid #f2b500}",
  "dialog{max-height:calc(100vh - 24px);overflow:auto;border:0;border-radius:18px;padding:26px;width:min(620px,calc(100vw - 32px));font-size:19px;font-weight:400;color:var(--ink)}",
  "dialog::backdrop{background:#1c1424a0}",
  "dialog form{display:grid;gap:18px}",
  "dialog h2{margin:0;font-size:26px}",
  "dialog button{min-height:54px;border-width:2px;border-radius:10px}",
  ".del{color:var(--bad);border-color:var(--bad)}",
  "@media(max-width:640px){header{padding:10px 14px}.steps{font-size:16px;gap:0}.steps li{padding:4px 10px}.flow{font-size:15px}.flow li{padding:4px 9px;border-width:2px}.flow li+li{margin-left:14px}.flow li+li::before{left:-19px}main{padding:14px}footer{padding:0 14px 14px}.month h2{font-size:24px}.month button{padding:6px 10px;font-size:19px}.types{grid-template-columns:1fr;grid-auto-rows:minmax(92px,150px)}.names button{min-height:84px}.cal{gap:3px;grid-auto-rows:72px}.cal button{font-size:22px;padding:0}.board{grid-auto-rows:minmax(84px,auto)}.board .top{font-size:16px;flex-wrap:wrap}.board .top b{font-size:11px}.board .many .top b{padding:1px 3px}.board .who,.board .rest{font-size:10px!important;padding:1px 2px}.month h2{font-size:21px}.month button{font-size:16px;padding:4px 8px}.cal button span{font-size:12px}.time button{width:84px}.time output{font-size:40px}.go{font-size:32px}}",
  "@media(max-height:860px) and (min-width:641px){.cal{grid-auto-rows:minmax(60px,1fr)}main{padding-block:14px;gap:14px}.month button{min-height:56px}}",
  "@media(max-height:760px) and (min-width:641px){main{padding-block:12px;gap:12px}.cal{grid-auto-rows:minmax(58px,1fr)}.cal button{font-size:26px}.go{min-height:92px}.card{padding:12px 22px;font-size:30px}footer{padding-bottom:12px}.back{min-height:62px}}",
  "#d1{grid-column-start:var(--c)}",
  "@media(max-height:680px) and (min-width:641px){header{padding-block:4px}h1{font-size:28px}main{padding-block:8px;gap:8px}.month h2{font-size:28px}.month button{min-height:48px;padding-block:2px}.cal{gap:4px;grid-auto-rows:minmax(46px,1fr)}.cal i{font-size:17px;line-height:1.2;align-self:end}.cal button{font-size:23px;gap:0}.cal button span{font-size:14px}.back{min-height:54px;font-size:22px}footer{padding-bottom:8px}.types{grid-auto-rows:minmax(80px,170px);gap:12px}.now{padding:6px 16px}.now button{min-height:54px}.time{padding:6px 14px}.time button{min-height:74px}.go{min-height:80px}.card{padding:8px 20px;font-size:27px}.done{gap:10px}.done svg{width:100px;height:100px}.pad button{min-height:66px}.pad{gap:8px}}",
  "</style>",
  "</head>",
  "<body>",
  "<div id=\"app\"></div>",
  "<div id=\"msg\" role=\"alert\" hidden></div>",
  "<div id=\"wait\" role=\"status\" hidden>しばらく お待ちください</div>",
  "<dialog id=\"dlg\"></dialog>",
  "<script>",
  "var BOOT = <?!= boot ?>;",
  "</script>",
  "<script>",
  "(function () {",
  "  'use strict';",
  "  var COLOR = { '赤': '#b3261e', '橙': '#e8791a', '黄': '#f5cf3d', '緑': '#17703a', '青': '#1d5fa8', '紫': '#6b3fa0', '灰': '#55585f' };",
  "  var WEEK = '日月火水木金土';",
  "  var B = BOOT, KEY = B.key;            // 画面を作るためのデータ／この端末の鍵",
  "  var S = { view: 'home' };             // いまの画面の状態",
  "  var A = null, TOKEN = '';             // 設定画面のデータ／入った印",
  "  var MODE = null;                       // 名前の画面で選んでいるほう",
  "  var skew = (B.now || Date.now()) - Date.now(); // タブレットの時計のずれ",
  "  var lastTouch = Date.now(), changedAt = 0, seq = 0, doneTimer = null, msgTimer = null, lastBoot = Date.now();",
  "  var $ = function (id) { return document.getElementById(id); };",
  "  var MSG = $('msg');",
  "",
  "  function esc(v) { return String(v === null || v === undefined ? '' : v).replace(/[&<>\"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }",
  "  function utc(d) { return new Date(d + 'T00:00:00Z'); }",
  "  function jp(d) { return +d.slice(5, 7) + '月' + +d.slice(8) + '日（' + WEEK[utc(d).getUTCDay()] + '）'; }",
  "  function addMonth(ym, n) { return new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7); }",
  "  function mins(t) { var p = t.split(':'); return p[0] * 60 + +p[1]; }",
  "  function hm(m) { return Math.floor(m / 60) + ':' + ('0' + m % 60).slice(-2); }",
  "  /** 人の色。明るい色には黒、暗い色には白い文字をのせる */",
  "  function lum(c) { return [1, 3, 5].reduce(function (s, i, k) { var v = parseInt(c.substr(i, 2), 16) / 255; return s + [.2126, .7152, .0722][k] * (v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)); }, 0); }",
  "  function pc(c) { c = /^#[0-9a-f]{6}$/i.test(c) ? c : '#5a6470'; return 'style=\"background:' + c + ';border-color:' + c + ';color:' + (lum(c) > .2 ? '#1c1424' : '#fff') + '\"'; }",
  "  function find(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }",
  "  function bg(c) { return pc(COLOR[c] || COLOR['灰']); }",
  "  function span(r) { return r.start ? r.start + '〜' + r.end : ''; }",
  "",
  "  // ---- 通信 ----",
  "  function call(name, arg, auth) {",
  "    return new Promise(function (ok, ng) {",
  "      var t = setTimeout(function () { ng(new Error('つながりません。電波を確かめて、もう一度押してください。')); }, 40000);",
  "      google.script.run",
  "        .withSuccessHandler(function (r) {",
  "          clearTimeout(t);",
  "          if (r && r.ok) return ok(r.data);",
  "          if (r && r.relogin) { TOKEN = ''; A = null; close(); go({ view: 'pin' }); }",
  "          ng(new Error(r ? r.message : 'うまくいきませんでした。もう一度押してください。'));",
  "        })",
  "        .withFailureHandler(function () { clearTimeout(t); ng(new Error('つながりません。電波を確かめて、もう一度押してください。')); })",
  "        .api(name, auth === undefined ? KEY : auth, arg || {});",
  "    });",
  "  }",
  "  /** 待ち画面を出しながら呼ぶ。失敗したら知らせて undefined のまま止まる */",
  "  function busy(name, arg, auth) {",
  "    $('wait').hidden = false;",
  "    return call(name, arg, auth).then(function (d) { $('wait').hidden = true; return d; }, function (e) { $('wait').hidden = true; say(e.message); throw e; });",
  "  }",
  "  function quiet() {}",
  "  function say(t) {",
  "    var m = MSG, host = $('dlg').open ? $('dlg') : document.body;",
  "    host.appendChild(m); m.textContent = t; m.hidden = false;",
  "    clearTimeout(msgTimer); msgTimer = setTimeout(function () { m.hidden = true; }, 5000);",
  "  }",
  "  function close() { if ($('dlg').open) $('dlg').close(); }",
  "",
  "  // ---- 画面の切りかえ ----",
  "  function go(s) {",
  "    clearInterval(doneTimer);",
  "    S = s; seq++; changedAt = Date.now();",
  "    draw(); window.scrollTo(0, 0);",
  "  }",
  "  function home() { MODE = null; TOKEN = ''; A = null; close(); go({ view: 'home' }); refresh(); }",
  "  /** もう 1 台のタブレットで押されていたときに、状態だけ合わせる */",
  "  function refreshStates() { call('boot').then(function (d) { B.states = d.states; if (S.view === 'punch') { changedAt = Date.now(); draw(); } }).catch(quiet); }",
  "  function refresh() {",
  "    lastBoot = Date.now();",
  "    call('boot').then(function (d) {",
  "      d.key = KEY; skew = d.now - Date.now(); d.now = B.now;",
  "      var same = JSON.stringify(d) === JSON.stringify(B);",
  "      // 操作の途中では中身を差しかえない（次に名前の画面へ戻ったときに新しくなる）",
  "      if (S.view !== 'home' || same) return;",
  "      B = d; draw();",
  "    }).catch(quiet);",
  "  }",
  "",
  "  function clock() {",
  "    var d = new Date(Date.now() + skew + 9 * 3600e3);",
  "    return (d.getUTCMonth() + 1) + '月' + d.getUTCDate() + '日（' + WEEK[d.getUTCDay()] + '） ' + hm(d.getUTCHours() * 60 + d.getUTCMinutes());",
  "  }",
  "  function shell(step, body, foot, names) {",
  "    names = names || ['名前', '日にち', '連絡', '送る'];",
  "    return '<header><b>' + esc(B.settings ? B.settings.farm : '') + '　出勤・休みボード</b>' + (B.settings && !step ? '<b id=\"clock\">' + clock() + '</b>' : '') +",
  "      (step ? '<ol class=\"steps\">' + names.map(function (n, i) {",
  "        return '<li class=\"' + (i + 1 === step ? 'on\" aria-current=\"step' : i + 1 < step ? 'past' : '') + '\">' + n + '</li>';",
  "      }).join('') + '</ol>' : '') + '</header><main' + (S.view === 'admin' ? ' class=\"adm\"' : '') + '>' + body + '</main><footer>' + (foot || '') + '</footer>';",
  "  }",
  "  function back(to) { return '<button class=\"back\" data-a=\"' + to + '\">← もどる</button>'; }",
  "  function draw() { $('app').innerHTML = VIEW[S.view](); }",
  "",
  "  /** 出勤から退勤までの、いまどこかの図 */",
  "  function flow(st) {",
  "    var all = ['出勤', '休憩入り', '休憩戻り', '退勤'], did = { '': 0, '出勤中': 1, '休憩中': 2, '出勤中（休憩ずみ）': 3, '退勤': 4, '退勤（休憩なし）': 4 }[st || ''], none = st === '退勤（休憩なし）', nx = B.next[st || ''];",
  "    return '<ol class=\"flow\">' + all.map(function (k, i) { var ok = i < did && !(none && (i === 1 || i === 2)); return '<li class=\"' + (ok ? 'did' : nx[0] === k && !none ? 'nx' : '') + '\">' + (ok ? '✓ ' : '') + k + '</li>'; }).join('') + '</ol>';",
  "  }",
  "  var P3 = ['名前', '体調', '出勤・退勤'], P2 = ['名前', '出勤・退勤'];",
  "  var TICK = '<svg viewBox=\"0 0 100 100\" aria-hidden=\"true\"><circle cx=\"50\" cy=\"50\" r=\"48\" fill=\"#17703a\"/><path d=\"M27 52l16 16 31-35\" fill=\"none\" stroke=\"#fff\" stroke-width=\"10\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>';",
  "  function mode() { return MODE || B.settings.mode; }",
  "  var VIEW = {",
  "    error: function () {",
  "      return shell(0, '<div class=\"done\"><h1>うまく開けませんでした</h1><p>電波を確かめて、画面を開き直してください。</p></div>');",
  "    },",
  "    home: function () {",
  "      var punch = mode() === '出勤・退勤';",
  "      return shell(0, '<div class=\"modes\"><button data-a=\"mode\" data-m=\"出勤・退勤\" class=\"' + (punch ? 'on' : '') + '\">出勤・退勤</button><button data-a=\"mode\" data-m=\"休み・予定\" class=\"' + (punch ? '' : 'on') + '\">休み・予定</button></div><h1>' + (punch ? '出勤・休憩・退勤：' : '休みの連絡：') + 'あなたの名前を 押してください</h1>' + (B.employees.length",
  "        ? '<div class=\"names\">' + B.employees.map(function (e) { return '<button data-a=\"name\" data-id=\"' + esc(e.id) + '\" ' + pc(e.color) + '>' + esc(e.name) + (punch && B.states[e.id] ? '<small>' + esc(B.states[e.id].slice(0, 2) === '退勤' ? '退勤ずみ' : B.states[e.id].slice(0, 3) + (B.next[B.states[e.id]].length === 1 ? '・次は ' + B.next[B.states[e.id]][0] : '')) + '</small>' : '') + '</button>'; }).join('') + '</div>'",
  "        : '<p class=\"empty\">まだ名前がありません。右下の「設定」から従業員を追加してください。</p>'),",
  "      (B.settings.share === 'する' && !punch ? '<button class=\"back see\" data-a=\"board\">みんなの予定を見る</button>' : '<span></span>') + '<button class=\"small\" data-a=\"pin\">設定（管理者）</button>');",
  "    },",
  "    health: function () {",
  "      return shell(2, '<h1>' + esc(S.emp.name) + 'さん、いまの体調は？</h1><div class=\"types\">' + B.healths.map(function (x) { return '<button data-a=\"health\" data-id=\"' + esc(x.id) + '\" ' + bg(x.color) + '>' + esc(x.name) + '</button>'; }).join('') + '</div>', back('home'), P3);",
  "    },",
  "    punch: function () {",
  "      var st = B.states[S.emp.id] || '', ok = B.next[st], C = { '出勤': '緑', '休憩入り': '青', '休憩戻り': '青', '退勤': '紫' };",
  "      return shell(S.health ? 3 : 2, '<h1>' + esc(S.emp.name) + 'さん</h1><div class=\"now\"><span>いま：' + (st || 'まだ出勤していません') + '</span>' + (S.health ? '<span class=\"chip\" ' + bg(S.health.color) + '>体調 ' + esc(S.health.name) + '</span>' : '') + '</div>' +",
  "        flow(st) + (ok.length ? '<div class=\"types' + (ok.length === 1 ? ' one' : '') + '\">' + ok.map(function (k) { return '<button data-a=\"punch\" data-k=\"' + k + '\" ' + bg(C[k]) + '>' + (k === '退勤' && st === '出勤中' ? '休憩なしで退勤' : k) + '</button>'; }).join('') + '</div>'",
  "          : '<p class=\"empty\">きょうは もう退勤しています。おつかれさまでした。<br>直したいときは、管理者に知らせてください。</p>'), back(S.health ? 'toHealth' : 'home'), S.health ? P3 : P2);",
  "    },",
  "    punched: function () {",
  "      var word = { '出勤': '出勤しました', '休憩入り': '休憩に入りました', '休憩戻り': '休憩から戻りました', '退勤': 'おつかれさまでした' }[S.kind];",
  "      return shell(0, '<div class=\"done\">' + (S.undone ? '<h1>とりけしました</h1>' : TICK + '<h1>' + word + '</h1><p>' + esc(S.emp.name) + 'さん　<b style=\"font-size:44px\">' + esc(S.res.time) + '</b>　' + S.kind + (S.res.work ? '<br>きょう働いた時間　' + esc(S.res.work) : '') + '</p>' + flow(S.res.state) +",
  "        (B.next[S.res.state].length && S.kind !== '退勤' ? '<p>次は「' + B.next[S.res.state].join('」か「') + '」です。そのときに また名前を押してください</p>' : '') +",
  "        (S.res.bad ? '<p class=\"warn\">無理をしないで、近くの人にも伝えてください。</p>' : '') +",
  "        (S.res.preview ? '<p class=\"note\"><small>LINEには こう届きます（お試しなので送信はしません）</small>' + esc(S.res.preview) + '</p>' : '')) +",
  "        '<div class=\"row\">' + (S.undone ? '' : '<button data-a=\"undo\">まちがえた（とりけす）</button>') + '<button class=\"go\" style=\"width:auto\" data-a=\"home\">おわる</button></div><p id=\"count\" style=\"font-size:20px\"></p></div>');",
  "    },",
  "    cal: function () {",
  "      var ym = S.ym, first = utc(ym + '-01').getUTCDay(), n = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).getUTCDate(), h = '';",
  "      for (var w = 0; w < 7; w++) h += '<i class=\"' + (w === 0 ? 'sun' : w === 6 ? 'sat' : '') + '\">' + WEEK[w] + '</i>';",
  "      // 今月は、もう過ぎた週を出さない（その分ボタンを大きくできる）",
  "      var from = ym === B.today.slice(0, 7) ? Math.max(1, +B.today.slice(8) - utc(B.today).getUTCDay()) : 1;",
  "      if (from > 1) first = 0;",
  "      for (var d = from; d <= n; d++) {",
  "        var date = ym + '-' + ('0' + d).slice(-2), wd = (first + d - from) % 7, r = S.recs && S.recs[date];",
  "        var off = date < B.min || date > B.max;",
  "        h += '<button data-a=\"day\" data-d=\"' + date + '\" class=\"' + (off ? 'off ' : '') + (date === B.today ? 'today ' : '') + (r ? '' : wd === 0 ? 'sun' : wd === 6 ? 'sat' : '') + '\"' +",
  "          (d === from ? ' id=\"d1\"' : '') + (r ? ' ' + bg(r.color) : '') + ' aria-label=\"' + jp(date) + (r ? ' ' + esc(r.label + span(r)) : '') + '\">' + d +",
  "          (r ? '<span>' + (r.start ? r.start + '〜<wbr>' + r.end : esc(r.label)) + '</span>' : date === B.today ? '<span>きょう</span>' : '') + '</button>';",
  "      }",
  "      return shell(2, '<h1>' + esc(S.emp.name) + 'さん、日にちを 押してください</h1>' +",
  "        '<div class=\"month\"><button data-a=\"prev\"' + (ym <= B.today.slice(0, 7) ? ' disabled' : '') + '>← 前の月</button><h2>' + +ym.slice(0, 4) + '年 ' + +ym.slice(5) + '月</h2>' +",
  "        '<button data-a=\"next\"' + (ym >= B.max.slice(0, 7) ? ' disabled' : '') + '>次の月 →</button></div>' +",
  "        '<div class=\"cal\" style=\"--c:' + (first + 1) + ';max-height:' + (50 + 130 * Math.ceil((first + n - from + 1) / 7)) + 'px\">' + h + '</div>', back('home'));",
  "    },",
  "    board: function () {",
  "      return shell(0, '<h1>みんなの予定</h1>' + board(S.ym, S.rows, ym(B.today), ym(B.max)), back('home'));",
  "    },",
  "    type: function () {",
  "      var r = S.recs && S.recs[S.date];",
  "      var os = (S.all || []).filter(function (x) { return x.date === S.date && x.empId !== S.emp.id && x.off; });",
  "      return shell(3, '<h1>' + esc(S.emp.name) + 'さん　' + jp(S.date) + '</h1>' +",
  "        (r ? '<div class=\"now\"><span>いまの連絡：' + esc(r.label + ' ' + span(r)) + '</span><button data-a=\"askCancel\">とりけす</button></div><p>変えるときは、下から選んでください</p>' : '<p>どれですか？</p>') +",
  "        (os.length ? '<div class=\"others' + (os.length + 1 >= B.settings.many ? '' : ' few') + '\"><span>この日は、もう ' + os.length + '人 休みます</span>' + os.map(function (o) { return '<span class=\"who\" ' + pc(o.empColor) + '>' + esc(o.emp) + '</span>'; }).join('') + '</div>' : '') +",
  "        '<div class=\"types\">' + B.types.map(function (t) { return '<button data-a=\"type\" data-id=\"' + esc(t.id) + '\" ' + bg(t.color) + '>' + esc(t.name) + '</button>'; }).join('') + '</div>', back('toCal'));",
  "    },",
  "    send: function () {",
  "      var t = S.type, lim = B.settings, step = lim.step;",
  "      function box(k, label) {",
  "        var v = S[k], lo = k === 'start' ? mins(lim.first) : mins(lim.first) + step, hi = k === 'start' ? mins(lim.last) - step : mins(lim.last);",
  "        return '<div class=\"time\"><small>' + label + '</small><button data-a=\"time\" data-k=\"' + k + '\" data-n=\"-1\"' + (v <= lo ? ' disabled' : '') + '>早く</button><output>' + hm(v) + '</output><button data-a=\"time\" data-k=\"' + k + '\" data-n=\"1\"' + (v >= hi ? ' disabled' : '') + '>おそく</button></div>';",
  "      }",
  "      return shell(4, '<h1>これで よければ 送ってください</h1><div class=\"card\"><div>' + esc(S.emp.name) + 'さん　' + jp(S.date) + '</div><em ' + bg(t.color) + '>' + esc(t.name) + '</em></div>' +",
  "        (t.time ? '<div class=\"times\">' + box('start', '来る時間') + box('end', '帰る時間') + '</div>' : '') +",
  "        '<button class=\"go\" data-a=\"submit\">送る</button>', back('toType'));",
  "    },",
  "    cancel: function () {",
  "      var r = S.recs[S.date];",
  "      return shell(4, '<h1>この連絡を とりけしますか？</h1><div class=\"card\"><div>' + esc(S.emp.name) + 'さん　' + jp(S.date) + '</div><em ' + bg(r.color) + '>' + esc(r.label + ' ' + span(r)) + '</em></div>' +",
  "        '<button class=\"go red\" data-a=\"cancel\">とりけす</button>', back('toType'));",
  "    },",
  "    done: function () {",
  "      return shell(0, '<div class=\"done\">' + TICK +",
  "        '<h1>' + (S.canceled ? 'とりけしました' : '送りました') + '</h1><p>' + esc(S.emp.name) + 'さん　' + jp(S.date) + '<br>' + esc(S.text) + '</p>' +",
  "        (S.line === '失敗' ? '<p class=\"warn\">記録はできましたが、LINEに送れませんでした。<br>念のため、口でも伝えてください。</p>' : '') +",
  "        (S.preview ? '<p class=\"note\"><small>LINEには こう届きます（お試しなので送信はしません）</small>' + esc(S.preview) + '</p>' : '') +",
  "        '<div class=\"row\"><button data-a=\"more\">別の日も 連絡する</button><button class=\"go\" style=\"width:auto\" data-a=\"home\">おわる</button></div><p id=\"count\" style=\"font-size:20px\"></p></div>');",
  "    },",
  "    pin: function () {",
  "      var keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'けす', '0', '決定'];",
  "      return shell(0, '<h1 class=\"mid\">' + (B.locked ? 'この端末で はじめて使います。<br>管理者の暗証番号を入れてください' : '管理者の暗証番号を入れてください') + '</h1><p style=\"text-align:center;margin:0\">新しい版（12月28日-2）</p><div class=\"dots\" id=\"dots\" aria-live=\"polite\">' + '●'.repeat((S.pin || '').length) + '</div>' +",
  "        '<div class=\"pad\">' + keys.map(function (k) { return '<button data-a=\"key\" data-k=\"' + k + '\">' + k + '</button>'; }).join('') + '</div>', B.locked ? '' : back('home'));",
  "    },",
  "    setup: function () {",
  "      return shell(0, '<div class=\"done\"><h1>まだ初期設定がすんでいません</h1><p>スプレッドシートのメニュー<br>「出勤・休み → 初期設定」を押してから、開き直してください。</p></div>');",
  "    },",
  "    link: function () {",
  "      return shell(0, '<div class=\"done\"><h1>この端末を使えるようにします</h1><p>下のボタンで開いた画面を<br>「ホーム画面に追加」しておいてください。</p><p><a href=\"' + esc(S.url) + '\" target=\"_top\" class=\"go\" style=\"display:block;border-radius:14px;padding:26px 40px;text-decoration:none\">連絡ボードを開く</a></p></div>');",
  "    },",
  "    admin: function () {",
  "      var tabs = [['att', '勤怠'], ['month', 'みんなの予定'], ['emp', '従業員'], ['type', '休みのボタン'], ['health', '体調'], ['conf', 'きほん'], ['line', 'LINE'], ['dev', '端末・暗証番号']];",
  "      return shell(0, '<div class=\"tabs\">' + tabs.map(function (t) { return '<button data-a=\"tab\" data-t=\"' + t[0] + '\" class=\"' + (S.tab === t[0] ? 'on' : '') + '\">' + t[1] + '</button>'; }).join('') + '</div>' + TAB[S.tab](),",
  "        '<button class=\"back\" data-a=\"home\">← 設定をおわる</button>');",
  "    }",
  "  };",
  "",
  "  // ---- みんなの予定 ----",
  "  function ym(d) { return d.slice(0, 7); }",
  "  /** ひと月分の表。min・max は動ける月の範囲（なければどこまでも） */",
  "  function board(m, rows, min, max) {",
  "    var first = utc(m + '-01').getUTCDay(), n = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate(), h = '', days = {};",
  "    (rows || []).forEach(function (r) { (days[r.date] = days[r.date] || []).push(r); });",
  "    for (var w = 0; w < 7; w++) h += '<i class=\"' + (w === 0 ? 'sun' : w === 6 ? 'sat' : '') + '\">' + WEEK[w] + '</i>';",
  "    for (var d = 1; d <= n; d++) {",
  "      var date = m + '-' + ('0' + d).slice(-2), wd = (first + d - 1) % 7;",
  "      var l = (days[date] || []).slice().sort(function (a, b) { return b.off - a.off || a.i - b.i; });",
  "      var off = l.filter(function (r) { return r.off; }).length, show = l.length > 4 ? 3 : 4;",
  "      h += '<button data-a=\"who\" data-d=\"' + date + '\" class=\"' + (off >= B.settings.many ? 'many ' : '') + (date === B.today ? 'today' : '') + '\"' + (d === 1 ? ' id=\"d1\"' : '') + '>' +",
  "        '<div class=\"top\"><u style=\"text-decoration:none\" class=\"' + (wd === 0 ? 'sun' : wd === 6 ? 'sat' : '') + '\">' + d + '</u>' + (off ? '<b>休み ' + off + '人</b>' : '') + '</div>' +",
  "        l.slice(0, show).map(function (r) { return '<div class=\"who' + (r.off ? '' : ' come') + '\" ' + pc(r.empColor) + '>' + esc(r.emp) + '</div>'; }).join('') +",
  "        (l.length > show ? '<div class=\"rest\" style=\"font-size:16px\">ほか ' + (l.length - show) + '人</div>' : '') + '</button>';",
  "    }",
  "    return '<div class=\"month\"><button data-a=\"mPrev\"' + (min && m <= min ? ' disabled' : '') + '>← 前の月</button><h2>' + +m.slice(0, 4) + '年 ' + +m.slice(5) + '月</h2><button data-a=\"mNext\"' + (max && m >= max ? ' disabled' : '') + '>次の月 →</button></div>' +",
  "      '<div class=\"key\"><span><i style=\"background:#ffe680;border-color:#c23a00\"></i>' + B.settings.many + '人以上 休む日</span><span><i style=\"background:var(--nasu)\"></i>ぬりつぶし：休み</span><span><i style=\"border:2px dashed var(--nasu)\"></i>点線：時間を決めて来る</span><span>日にちを押すと くわしく見られます</span></div>' +",
  "      (rows ? '' : '<p>読みこんでいます…</p>') + '<div class=\"cal board\" style=\"--c:' + (first + 1) + '\">' + h + '</div>';",
  "  }",
  "  function dayDialog(date) {",
  "    var l = (S.rows || []).filter(function (r) { return r.date === date; }), off = l.filter(function (r) { return r.off; }).length;",
  "    $('dlg').innerHTML = '<form method=\"dialog\"><h2>' + jp(date) + (off ? '　休み ' + off + '人' : '') + '</h2>' + (l.length ? '<ul class=\"dayList\">' + l.map(function (r) {",
  "      return '<li><span class=\"who\" ' + pc(r.empColor) + '>' + esc(r.emp) + '</span><span>' + esc(r.label + ' ' + span(r)) + '</span>' + (/失敗/.test(r.line) ? '<small style=\"color:var(--bad)\">LINE ' + esc(r.line) + '</small>' : '') + '</li>';",
  "    }).join('') + '</ul>' : '<p>この日の連絡は ありません。</p>') + '<button type=\"button\" class=\"main\" data-a=\"close\">とじる</button></form>';",
  "    $('dlg').showModal();",
  "  }",
  "",
  "  // ---- 設定画面の中身 ----",
  "  function items(kind, list, text) {",
  "    return '<ul class=\"list\">' + list.map(function (x, i) {",
  "      var b = 'data-kind=\"' + kind + '\" data-id=\"' + esc(x.id) + '\"';",
  "      return '<li><span>' + text(x) + (x.show ? '' : '<small>かくしています</small>') + '</span><button data-a=\"up\" ' + b + (i ? '' : ' disabled') + ' aria-label=\"上へ\">↑</button><button data-a=\"down\" ' + b + (i < list.length - 1 ? '' : ' disabled') + ' aria-label=\"下へ\">↓</button><button data-a=\"edit\" ' + b + '>なおす</button></li>';",
  "    }).join('') + '</ul>';",
  "  }",
  "  function field(id, label, input, note) { return '<div class=\"field\"><label for=\"' + id + '\">' + label + '</label>' + input + (note ? '<small>' + esc(note) + '</small>' : '') + '</div>'; }",
  "  function pad(t) { return t ? ('0' + t).slice(-5) : ''; }",
  "  function copyField(id, label, v, note) {",
  "    return '<div class=\"field\"><label for=\"' + id + '\">' + label + '</label><div class=\"row\" style=\"flex-wrap:nowrap\"><input id=\"' + id + '\" readonly value=\"' + esc(v || '（デプロイすると出ます）') + '\"><button type=\"button\" data-a=\"copy\" data-id=\"' + id + '\" style=\"white-space:nowrap\">コピー</button></div><small>' + note + '</small></div>';",
  "  }",
  "  var TAB = {",
  "    month: function () {",
  "      return board(S.ym, S.rows) + '<p>取り消しや変更前もふくめた全部の記録は、スプレッドシートの「記録」にあります。</p>';",
  "    },",
  "    att: function () {",
  "      var d = S.att, h = '<div class=\"month\"><button data-a=\"aPrev\">← 前の日</button><h2>' + jp(S.date) + '</h2><button data-a=\"aNext\"' + (S.date >= B.today ? ' disabled' : '') + '>次の日 →</button></div>';",
  "      if (!d) return h + '<p>読みこんでいます…</p>';",
  "      return h + '<div class=\"scroll\"><table><tr><th>名前</th><th>出勤</th><th>退勤</th><th>休憩</th><th>働いた時間</th><th>体調</th><th></th></tr>' + d.day.map(function (x, i) {",
  "        return '<tr><td><span class=\"chip\" ' + pc(x.color) + '>' + esc(x.emp) + '</span></td><td>' + esc(x.first) + '</td><td>' + esc(x.last || (x.memo ? '' : x.state)) + (x.memo ? '<b class=\"ng\">' + esc(x.memo) + '</b>' : '') + '</td><td>' + (x.rest ? x.rest + '分' : '') + '</td><td>' + esc(x.work) + '</td><td>' + esc(x.health) + '</td><td><button data-a=\"fix\" data-i=\"' + i + '\">なおす</button></td></tr>';",
  "      }).join('') + '</table></div><h2>' + +S.date.slice(5, 7) + '月の合計</h2>' + (d.month.length ? '<div class=\"scroll\"><table><tr><th>名前</th><th>出勤した日</th><th>働いた時間</th><th></th></tr>' + d.month.map(function (x) {",
  "        return '<tr><td><span class=\"chip\" ' + pc(x.color) + '>' + esc(x.emp) + '</span></td><td>' + x.days + '日</td><td>' + esc(x.work) + '</td><td>' + (x.memo ? '<b class=\"ng\">確認が必要な日 ' + x.memo + '日</b>' : '') + '</td></tr>';",
  "      }).join('') + '</table></div>' : '<p>まだ記録がありません。</p>') + '<p>くわしい記録は、スプレッドシートの「勤怠」と「勤怠日別」にあります。</p>';",
  "    },",
  "    health: function () {",
  "      return '<div class=\"row\"><button class=\"main\" data-a=\"edit\" data-kind=\"health\">＋ 体調を追加</button></div>' + items('health', A.healths, function (x) { return '<span class=\"chip\" ' + bg(x.color) + '>' + esc(x.name) + '</span><small>' + (x.tell ? '選ばれたらLINEに知らせる' : '知らせない') + '</small>'; });",
  "    },",
  "    emp: function () {",
  "      return '<div class=\"row\"><button class=\"main\" data-a=\"edit\" data-kind=\"emp\">＋ 従業員を追加</button><span>色は自動でつきます</span></div>' + (A.employees.length ? items('emp', A.employees, function (x) { return '<span class=\"chip\" ' + pc(x.color) + '>' + esc(x.name) + '</span>'; }) : '<p>まだ誰もいません。</p>');",
  "    },",
  "    type: function () {",
  "      return '<div class=\"row\"><button class=\"main\" data-a=\"edit\" data-kind=\"type\">＋ ボタンを追加</button></div>' + items('type', A.types, function (x) {",
  "        return '<span class=\"chip\" ' + bg(x.color) + '>' + esc(x.name) + '</span>' + '<small>' + (x.time ? '時間を選ぶ（はじめは ' + esc(x.start + '〜' + x.end) + '）・' : '') + (x.off ? '休みに数える' : '休みに数えない') + '</small>';",
  "      });",
  "    },",
  "    conf: function () {",
  "      return '<form data-f=\"conf\" class=\"grid\">' + A.settings.map(function (s) {",
  "        var id = 'c_' + s.key;",
  "        return field(id, s.label, s.choices",
  "          ? '<select id=\"' + id + '\">' + s.choices.map(function (c) { return '<option' + (c === s.value ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select>'",
  "          : '<input id=\"' + id + '\" ' + (s.time ? 'type=\"time\" value=\"' + pad(s.value) + '\"' : s.min !== undefined && s.min !== null ? 'type=\"number\" min=\"' + s.min + '\" max=\"' + s.max + '\" value=\"' + s.value + '\"' : 'maxlength=\"30\" value=\"' + esc(s.value) + '\"') + ' required>', s.note);",
  "      }).join('') + '<div class=\"row\"><button class=\"main\">保存する</button></div></form>';",
  "    },",
  "    line: function () {",
  "      var l = A.line;",
  "      return '<h2>1. LINE公式アカウントとつなぐ</h2><form data-f=\"token\" class=\"field\"><label for=\"token\">チャネルアクセストークン（' + (l.token ? '登録ずみ' : 'まだ') + '）</label><div class=\"row\" style=\"flex-wrap:nowrap\"><input id=\"token\" autocomplete=\"off\" placeholder=\"' + (l.token ? '変えるときだけ貼り付け' : 'LINE Developers でコピーしたもの') + '\"><button class=\"main\">保存</button></div></form>' +",
  "        copyField('hook', 'Webhook URL', l.webhook, 'LINE Developers の「Messaging API設定」に貼り付けます') +",
  "        '<h2>2. 送り先を登録する</h2><p>公式アカウントを友だち追加するか、グループに招待して、そのトークで <b style=\"user-select:text;-webkit-user-select:text\">登録 ' + esc(l.code) + '</b> と送ります。</p>' +",
  "        (l.dests.length ? '<ul class=\"list\">' + l.dests.map(function (d, i) { return '<li><span>' + esc(d) + '</span><button data-a=\"delDest\" data-i=\"' + i + '\" class=\"del\">はずす</button></li>'; }).join('') + '</ul>' : '<p>まだ送り先がありません。</p>') +",
  "        '<div class=\"row\"><button data-a=\"reload\">送り先を読み直す</button><button class=\"main\" data-a=\"test\"' + (l.token && l.dests.length ? '' : ' disabled') + '>テストで送る</button></div>';",
  "    },",
  "    dev: function () {",
  "      return '<h2>タブレットを増やす</h2>' + copyField('turl', 'タブレット用のURL', A.tabletUrl, 'このURLを知っている人は誰でも連絡を入れられます。従業員以外には教えないでください') +",
  "        '<h2>暗証番号を変える</h2><form data-f=\"pin\" class=\"field\"><label for=\"npin\">新しい暗証番号（4〜8けたの数字）</label><div class=\"row\" style=\"flex-wrap:nowrap\"><input id=\"npin\" inputmode=\"numeric\" pattern=\"[0-9]{4,8}\" maxlength=\"8\" autocomplete=\"off\" required><button class=\"main\">変える</button></div></form>';",
  "    }",
  "  };",
  "  function loadMonth(ym) {",
  "    S.ym = ym; S.rows = null; draw();",
  "    var my = seq;",
  "    call('month', { ym: ym }, TOKEN).then(function (r) { if (my === seq && S.ym === ym) { S.rows = r; if (S.tab === 'month') draw(); } }).catch(function (e) { say(e.message); });",
  "  }",
  "  function turn(n) { if (S.view === 'admin') return loadMonth(addMonth(S.ym, n)); S.ym = addMonth(S.ym, n); draw(); }",
  "  function loadAtt(date) {",
  "    S.date = date; S.att = null; draw();",
  "    var my = seq;",
  "    call('attend', { date: date }, TOKEN).then(function (r) { if (my === seq && S.date === date) { S.att = r; if (S.tab === 'att') draw(); } }).catch(function (e) { say(e.message); });",
  "  }",
  "  function addDay(d, n) { return new Date(utc(d).getTime() + n * 864e5).toISOString().slice(0, 10); }",
  "  function fixDialog(i) {",
  "    var x = S.att.day[i];",
  "    $('dlg').innerHTML = '<form data-f=\"punch\" data-emp=\"' + esc(x.empId) + '\"><h2>' + esc(x.emp) + '　' + jp(S.date) + '</h2>' + (x.list.length ? '<ul class=\"list\">' + x.list.map(function (p) {",
  "      return '<li><span>' + esc(p.time + '　' + p.kind) + (p.health ? '<small>' + esc(p.health) + '</small>' : '') + '</span><button type=\"button\" class=\"del\" data-a=\"drop\" data-no=\"' + esc(p.no) + '\">とりけす</button></li>';",
  "    }).join('') + '</ul>' : '<p>この日の記録は ありません。</p>') + '<h2>足す</h2><div class=\"grid\" style=\"grid-template-columns:1fr 1fr\">' +",
  "      field('p_kind', '区分', '<select id=\"p_kind\">' + ['出勤', '休憩入り', '休憩戻り', '退勤'].map(function (k) { return '<option>' + k + '</option>'; }).join('') + '</select>') + field('p_time', '時刻', '<input type=\"time\" id=\"p_time\" required>') +",
  "      '</div><div class=\"row\"><button class=\"main\">足す</button><button type=\"button\" data-a=\"close\">とじる</button></div></form>';",
  "    $('dlg').showModal();",
  "  }",
  "  function fix(arg, msg) { arg.date = S.date; return busy('fixPunch', arg, TOKEN).then(function (r) { S.att = r; close(); draw(); say(msg); }).catch(quiet); }",
  "  function save(name, arg, msg) { return busy(name, arg, TOKEN).then(function (d) { A = d; close(); draw(); say(msg || '保存しました'); }).catch(quiet); }",
  "",
  "  function editor(kind, id) {",
  "    var isType = kind === 'type', isH = kind === 'health', x = find(isH ? A.healths : isType ? A.types : A.employees, id) || { name: '', show: true, off: true, time: false, start: '8:00', end: '12:00', color: '青' };",
  "    $('dlg').innerHTML = '<form data-f=\"item\" data-kind=\"' + kind + '\" data-id=\"' + esc(id || '') + '\"><h2>' + (isH ? '体調' : isType ? 'ボタン' : '従業員') + (id ? 'をなおす' : 'を追加') + '</h2>' +",
  "      field('i_name', isType || isH ? 'ボタンに出す文字' : '名前', '<input id=\"i_name\" maxlength=\"20\" required autocomplete=\"off\" value=\"' + esc(x.name) + '\">', '') +",
  "      (isType ? field('i_time', '種類', '<select id=\"i_time\"><option value=\"\">押すだけ（休み・半休など）</option><option value=\"1\"' + (x.time ? ' selected' : '') + '>時間を選んでもらう（何時から何時まで）</option></select>', '') +",
  "        '<div class=\"grid\" id=\"i_range\"' + (x.time ? '' : ' hidden') + ' style=\"grid-template-columns:1fr 1fr\">' + field('i_start', 'はじめに出す 来る時間', '<input type=\"time\" id=\"i_start\" value=\"' + pad(x.start || '8:00') + '\">', '') + field('i_end', 'はじめに出す 帰る時間', '<input type=\"time\" id=\"i_end\" value=\"' + pad(x.end || '12:00') + '\">', '') + '</div>' : '') + (isType || isH ? '<div class=\"field\"><span>色</span><div class=\"swatch\">' + A.colors.map(function (c) { return '<label><input type=\"radio\" name=\"color\" value=\"' + c + '\"' + (c === x.color ? ' checked' : '') + '><span ' + bg(c) + '>' + c + '</span></label>'; }).join('') + '</div></div>' + (isH ? field('i_tell', 'これが選ばれたら', '<select id=\"i_tell\"><option value=\"1\">LINEに知らせる</option><option value=\"\"' + (x.tell ? '' : ' selected') + '>知らせない</option></select>', '同じ人に 1 日 1 回だけ送ります') :",
  "        field('i_off', '「みんなの予定」で', '<select id=\"i_off\"><option value=\"1\">休みの人数に数える</option><option value=\"\"' + (x.off ? '' : ' selected') + '>数えない（来る連絡）</option></select>', ''))",
  "        : id ? '<div class=\"field\"><span>この人の色</span><div class=\"swatch\">' + (A.personColors.indexOf(x.color) < 0 ? [x.color] : []).concat(A.personColors).map(function (c, i) {",
  "          var by = A.employees.filter(function (o) { return o.color === c && o.id !== id; })[0];",
  "          return '<label><input type=\"radio\" name=\"color\" aria-label=\"色' + (i + 1) + '\" value=\"' + c + '\"' + (c === x.color ? ' checked' : '') + '><span ' + pc(c).replace(/border-color:[^;]*;/, '') + '>' + (by ? esc(by.name) : '　') + '</span></label>';",
  "        }).join('') + '</div><small>名前が入っている色は、ほかの人が使っています</small></div>' : '') +",
  "      field('i_show', '画面に', '<select id=\"i_show\"><option value=\"1\">出す</option><option value=\"\"' + (x.show ? '' : ' selected') + '>かくす（記録は残ります）</option></select>', '') +",
  "      '<div class=\"row\"><button class=\"main\">保存する</button><button type=\"button\" data-a=\"close\">やめる</button>' + (id ? '<button type=\"button\" class=\"del\" data-a=\"del\" style=\"margin-left:auto\">消す</button>' : '') + '</div></form>';",
  "    $('dlg').showModal();",
  "  }",
  "",
  "  // ---- 押したとき ----",
  "  function finish(d, canceled) {",
  "    go({ view: 'done', emp: S.emp, date: S.date, ym: S.ym, line: d.line, canceled: canceled, text: S.text, preview: d.preview });",
  "    countdown();",
  "  }",
  "  function countdown() {",
  "    clearInterval(doneTimer);",
  "    var left = B.settings.back;",
  "    var tick = function () { if ($('count')) $('count').textContent = left + '秒で 名前の画面に もどります'; if (left-- <= 0) home(); };",
  "    doneTimer = setInterval(tick, 1000); tick();",
  "  }",
  "  function openCal(emp, ym) {",
  "    go({ view: 'cal', emp: emp, ym: ym, recs: null });",
  "    var my = S;",
  "    call('plans', { emp: emp.id }).then(function (all) {",
  "      var r = {};",
  "      all.forEach(function (x) { if (x.empId === emp.id) r[x.date] = x; });",
  "      my.recs = r; my.all = all;",
  "      if (S.emp === emp) {",
  "        S.recs = r; S.all = all;",
  "        if (S.view === 'cal') draw();",
  "        // いま出ている連絡があるとボタンの位置がずれるので、押しまちがいよけも働かせる",
  "        if (S.view === 'type' && all.some(function (x) { return x.date === S.date; })) { changedAt = Date.now(); draw(); }",
  "      } }).catch(function (e) { if (S.emp === emp) say(e.message); });",
  "  }",
  "  function to(view, more) { var s = {}, k; for (k in S) s[k] = S[k]; s.view = view; for (k in more || {}) s[k] = more[k]; go(s); }",
  "  function login() {",
  "    busy('login', { pin: S.pin || '' }).then(function (d) {",
  "      if (B.locked) return go({ view: 'link', url: d.url });",
  "      TOKEN = d.token;",
  "      return busy('admin', {}, TOKEN).then(function (a) { A = a; go({ view: 'admin', tab: a.employees.length ? 'att' : 'emp', ym: B.today.slice(0, 7), date: B.today }); loadAtt(S.date); });",
  "    }).catch(function () { if (S.view === 'pin') { S.pin = ''; draw(); } });",
  "  }",
  "",
  "  var DO = {",
  "    home: home,",
  "    name: function (d) {",
  "      var emp = find(B.employees, d.id);",
  "      if (mode() !== '出勤・退勤') return openCal(emp, B.min.slice(0, 7));",
  "      var nx = B.next[B.states[emp.id] || ''], ask = B.healths.length && nx.length && (B.settings.ask === '毎回' || nx[0] === '出勤');",
  "      go({ view: ask ? 'health' : 'punch', emp: emp });",
  "    },",
  "    prev: function () { to('cal', { ym: addMonth(S.ym, -1) }); },",
  "    next: function () { to('cal', { ym: addMonth(S.ym, 1) }); },",
  "    day: function (d) {",
  "      if (d.d < B.min) return say(d.d < B.today ? 'すぎた日は選べません' : 'この日は しめきりを過ぎました。直接 知らせてください');",
  "      if (d.d > B.max) return say('まだ選べない日です');",
  "      to('type', { date: d.d });",
  "    },",
  "    type: function (d) {",
  "      var t = find(B.types, d.id), lim = B.settings, r = S.recs && S.recs[S.date];",
  "      if (r && r.typeId !== t.id) r = null;",
  "      var a = mins((r && r.start) || t.start || lim.first), b = mins((r && r.end) || t.end || lim.last);",
  "      a = Math.min(Math.max(a, mins(lim.first)), mins(lim.last) - lim.step); b = Math.min(Math.max(b, a + lim.step), mins(lim.last));",
  "      to('send', { type: t, start: a, end: b });",
  "    },",
  "    time: function (d) {",
  "      var st = B.settings.step, lo = mins(B.settings.first), hi = mins(B.settings.last);",
  "      var v = S[d.k] + d.n * st;",
  "      if (d.k === 'start') { S.start = Math.min(Math.max(v, lo), hi - st); S.end = Math.min(Math.max(S.end, S.start + st), hi); }",
  "      else { S.end = Math.min(Math.max(v, lo + st), hi); S.start = Math.max(Math.min(S.start, S.end - st), lo); }",
  "      draw();",
  "    },",
  "    submit: function () {",
  "      var t = S.type, a = { emp: S.emp.id, date: S.date, type: t.id };",
  "      if (t.time) { a.start = hm(S.start); a.end = hm(S.end); }",
  "      S.text = t.name + (t.time ? ' ' + a.start + '〜' + a.end : '');",
  "      busy('submit', a).then(function (d) { finish(d, false); }).catch(quiet);",
  "    },",
  "    askCancel: function () { to('cancel'); },",
  "    cancel: function () {",
  "      var r = S.recs[S.date]; S.text = r.label + ' ' + span(r);",
  "      busy('cancel', { emp: S.emp.id, date: S.date }).then(function (d) { finish(d, true); }).catch(quiet);",
  "    },",
  "    toCal: function () { to('cal'); },",
  "    toType: function () { to('type'); },",
  "    more: function () { openCal(S.emp, S.ym); },",
  "    pin: function () { go({ view: 'pin' }); },",
  "    key: function (d) {",
  "      if (d.k === '決定') return login();",
  "      S.pin = d.k === 'けす' ? (S.pin || '').slice(0, -1) : ((S.pin || '') + d.k).slice(0, 8);",
  "      $('dots').textContent = '●'.repeat(S.pin.length);",
  "    },",
  "    tab: function (d) { S.tab = d.t; draw(); if (d.t === 'att') loadAtt(S.date); if (d.t === 'month') loadMonth(S.ym); },",
  "    mode: function (d) { MODE = d.m; go({ view: 'home' }); },",
  "    health: function (d) { to('punch', { health: find(B.healths, d.id) }); },",
  "    toHealth: function () { to('health'); },",
  "    punch: function (d) {",
  "      var emp = S.emp;",
  "      busy('punch', { emp: emp.id, kind: d.k, health: S.health && S.health.id }).then(function (r) {",
  "        B.states[emp.id] = r.state;",
  "        go({ view: 'punched', emp: emp, kind: d.k, res: r }); countdown();",
  "      }).catch(function () { refreshStates(); });",
  "    },",
  "    undo: function () { busy('undo', { emp: S.emp.id, no: S.res.no }).then(function () { to('punched', { undone: true }); countdown(); }).catch(quiet); },",
  "    aPrev: function () { loadAtt(addDay(S.date, -1)); },",
  "    aNext: function () { loadAtt(addDay(S.date, 1)); },",
  "    fix: function (d) { fixDialog(+d.i); },",
  "    drop: function (d, el) {",
  "      if (!d.sure) { el.dataset.sure = 1; el.textContent = 'もう一度押すと とりけします'; return; }",
  "      fix({ emp: $('dlg').querySelector('form').dataset.emp, no: d.no }, 'とりけしました');",
  "    },",
  "    mPrev: function () { turn(-1); },",
  "    mNext: function () { turn(1); },",
  "    board: function () {",
  "      go({ view: 'board', ym: ym(B.today), rows: null });",
  "      var my = seq;",
  "      call('plans').then(function (r) { if (my === seq) { S.rows = r; draw(); } }).catch(function (e) { say(e.message); });",
  "    },",
  "    who: function (d) { dayDialog(d.d); },",
  "    up: function (d) { save('move', { kind: d.kind, id: d.id, up: true }, '上へ動かしました'); },",
  "    down: function (d) { save('move', { kind: d.kind, id: d.id, up: false }, '下へ動かしました'); },",
  "    edit: function (d) { editor(d.kind, d.id); },",
  "    close: close,",
  "    del: function (d, el) {",
  "      if (!d.sure) { el.dataset.sure = 1; el.textContent = 'もう一度押すと消えます'; return; }",
  "      var f = $('dlg').querySelector('form').dataset;",
  "      save('remove', { kind: f.kind, id: f.id }, '消しました（これまでの記録は残っています）');",
  "    },",
  "    delDest: function (d, el) {",
  "      if (!d.sure) { el.dataset.sure = 1; el.textContent = 'もう一度押すと はずれます'; return; }",
  "      save('removeDest', { index: +d.i, name: A.line.dests[d.i] }, 'はずしました');",
  "    },",
  "    reload: function () { save('admin', {}, '読み直しました'); },",
  "    test: function () { busy('testLine', {}, TOKEN).then(function (d) { say(d.line === '送信済み' ? 'LINEに送りました' : 'LINE：' + d.line); }).catch(quiet); },",
  "    copy: function (d) {",
  "      var i = $(d.id); i.focus(); i.select();",
  "      var old = function () { try { return document.execCommand('copy'); } catch (e) { return false; } };",
  "      var tell = function (ok) { say(ok ? 'コピーしました' : '長押しでコピーしてください'); };",
  "      if (navigator.clipboard) navigator.clipboard.writeText(i.value).then(function () { tell(true); }, function () { tell(old()); }); else tell(old());",
  "    }",
  "  };",
  "  var FORM = {",
  "    conf: function () { var a = {}; A.settings.forEach(function (s) { a[s.key] = $('c_' + s.key).value; }); save('saveSettings', a); },",
  "    punch: function (f) { fix({ emp: f.dataset.emp, kind: $('p_kind').value, time: $('p_time').value }, '足しました'); },",
  "    token: function () { save('saveToken', { token: $('token').value }, 'LINEとつながりました'); },",
  "    pin: function () { save('changePin', { pin: $('npin').value }, '暗証番号を変えました'); },",
  "    item: function (f) {",
  "      var a = { id: f.dataset.id, name: $('i_name').value, show: !!$('i_show').value };",
  "      a.color = (f.querySelector('[name=color]:checked') || {}).value;",
  "      if (f.dataset.kind === 'type') {",
  "        a.off = !!$('i_off').value;",
  "        a.time = !!$('i_time').value; a.start = $('i_start').value; a.end = $('i_end').value;",
  "      }",
  "      if (f.dataset.kind === 'health') a.tell = !!$('i_tell').value;",
  "      save({ type: 'saveType', health: 'saveHealth', emp: 'saveEmployee' }[f.dataset.kind], a);",
  "    }",
  "  };",
  "",
  "  document.addEventListener('click', function (e) {",
  "    var el = e.target.closest('[data-a]');",
  "    if (!el || el.disabled || !$('wait').hidden) return;",
  "    // 画面が変わった直後の「二度押し」で、次の画面のボタンを押してしまうのを防ぐ",
  "    if (Date.now() - changedAt < 450) return;",
  "    MSG.hidden = true;",
  "    DO[el.dataset.a](el.dataset, el);",
  "  });",
  "  document.addEventListener('submit', function (e) { e.preventDefault(); if ($('wait').hidden) FORM[e.target.dataset.f](e.target); });",
  "  document.addEventListener('change', function (e) { if (e.target.id === 'i_time') $('i_range').hidden = !e.target.value; });",
  "  document.addEventListener('contextmenu', function (e) { if (!e.target.closest('input')) e.preventDefault(); });",
  "  ['pointerdown', 'keydown'].forEach(function (n) { document.addEventListener(n, function () { lastTouch = Date.now(); }, true); });",
  "",
  "  function watch() {",
  "    if (B.locked || B.error || !$('wait').hidden) return;",
  "    var idle = (Date.now() - lastTouch) / 1000, lim = B.settings.idle;",
  "    if (S.view === 'admin') lim = Math.max(lim, 600);",
  "    if (S.view !== 'home' && idle > lim) return home();",
  "    if (S.view === 'home' && Date.now() - lastBoot > 300000) refresh();",
  "  }",
  "  setInterval(watch, 5000);",
  "  setInterval(function () { if ($('clock')) $('clock').textContent = clock(); }, 5000);",
  "  document.addEventListener('visibilitychange', function () { if (!document.hidden) watch(); });",
  "",
  "  go({ view: B.error ? 'error' : B.locked ? (B.ready ? 'pin' : 'setup') : 'home' });",
  "})();",
  "</script>",
  "</body>",
  "</html>"
].join("\n");
