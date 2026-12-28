/**
 * 休み連絡ボード — 従業員がタブレットで休み・来られる時間を申告し、LINE に知らせる
 *
 * しくみ
 *   タブレット（index.html）→ この Apps Script（ウェブアプリ）→ Google スプレッドシートに記録
 *                                                          └→ LINE（Messaging API）に通知
 *
 * シート
 *   記録   … 申告のログ。変更・取消をしても行は消さず「状態」だけ変える
 *   従業員 … 名前の一覧（ここに名前を書き足すだけでも追加できる）
 *   ボタン … 「休み」「午前休み」などの選択肢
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
var WEEK = ['日', '月', '火', '水', '木', '金', '土'];

var REC = {
  name: '記録',
  header: ['受付番号', '受付日時', '名前', '対象日', '曜日', '連絡内容', '開始', '終了', '状態', '更新日時', 'LINE', '従業員ID', 'ボタンID'],
  no: 0, at: 1, emp: 2, date: 3, week: 4, label: 5, start: 6, end: 7, state: 8, upd: 9, line: 10, empId: 11, typeId: 12
};
var EMP = { name: '従業員', prefix: 'E', header: ['名前', '表示', 'ID'], id: 2 };
var TYPE = { name: 'ボタン', prefix: 'B', header: ['ボタンの名前', '種類', '開始', '終了', '色', '表示', 'ID'], id: 6 };
var CONF = { name: '設定', header: ['項目', '値', '説明'] };

var ACTIVE = '有効', CHANGED = '変更前', CANCELED = '取消';
var SHOW = '表示', HIDE = 'かくす';
var KIND_FIXED = '時間なし', KIND_TIME = '時間を選ぶ';
var COLORS = ['赤', '橙', '緑', '青', '紫', '灰'];

var DEFAULT_TYPES = [
  ['休み', KIND_FIXED, '', '', '赤'],
  ['午前休み', KIND_FIXED, '', '', '橙'],
  ['午後休み', KIND_FIXED, '', '', '紫'],
  ['時間を決めて来ます', KIND_TIME, '8:00', '12:00', '緑']
];

/** 設定の一覧。min/max があるものは数字 */
var SETTINGS = [
  { key: 'farm', label: '農園名', def: 'ひらくファーム', note: '画面の上と LINE の文に出ます' },
  { key: 'lead', label: '受付のしめきり（何日前まで）', def: 0, min: 0, max: 60, note: '0 なら当日も受け付けます。3 なら 3 日前まで' },
  { key: 'months', label: '何か月先まで選べるか', def: 3, min: 1, max: 12, note: '' },
  { key: 'first', label: '選べる一番早い時刻', def: '5:00', time: true, note: '' },
  { key: 'last', label: '選べる一番遅い時刻', def: '20:00', time: true, note: '' },
  { key: 'step', label: '時刻の刻み（分）', def: 30, min: 5, max: 60, note: '30 なら 8:00 → 8:30 → 9:00' },
  { key: 'back', label: '送ったあと名前の画面に戻る秒数', def: 10, min: 3, max: 120, note: '' },
  { key: 'idle', label: 'さわらないと名前の画面に戻る秒数', def: 90, min: 20, max: 900, note: '次の人が別の人の画面を触らないように戻します' },
  { key: 'notify', label: 'LINE に知らせる', def: 'する', choices: ['する', 'しない'], note: '「しない」でも記録は残ります' }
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

/** 失敗が続いたら 30 分受け付けない（暗証番号の総当たりよけ） */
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
  if (def === TYPE) DEFAULT_TYPES.forEach(function (t) { append_(def, t.concat([SHOW, newId_(def)])); });
  if (def === CONF) SETTINGS.forEach(function (s) { append_(def, [s.label, String(s.def), s.note]); });
  return sh;
}
function newId_(def) { return def.prefix + randomKey_().slice(0, 8); }

/** 見出しを除いた行。row はシートの行番号 */
function rows_(def) {
  var sh = sheet_(def), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, def.header.length).getDisplayValues()
    .map(function (v, i) { return { row: i + 2, v: v }; });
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
  [EMP, TYPE].forEach(function (def) {
    var used = {};
    rows_(def).forEach(function (r) {
      if (!r.v[0].trim()) return;
      var id = r.v[def.id].trim();
      // 行をコピーして作ったときは ID が重なるので、つけ直す
      if (id && !used[id]) { used[id] = true; return; }
      r.v[def.id] = newId_(def);
      used[r.v[def.id]] = true;
      writeRow_(def, r.row, r.v);
    });
  });
}

function employees_() {
  return rows_(EMP).filter(function (r) { return r.v[0].trim() && r.v[EMP.id].trim(); }).map(function (r) {
    return { id: r.v[EMP.id].trim(), name: r.v[0].trim(), show: visible_(r.v[1]), row: r.row };
  });
}
function types_() {
  return rows_(TYPE).filter(function (r) { return r.v[0].trim() && r.v[TYPE.id].trim(); }).map(function (r) {
    return {
      id: r.v[TYPE.id].trim(), name: r.v[0].trim(), time: norm_(r.v[1]) === KIND_TIME,
      start: normTime_(r.v[2]), end: normTime_(r.v[3]),
      color: COLORS.indexOf(r.v[4].trim()) >= 0 ? r.v[4].trim() : '灰', show: visible_(r.v[5]), row: r.row
    };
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
//  画面からの入口
// ======================================================================

function doGet(e) {
  var key = (e && e.parameter && e.parameter.k) || '';
  var t = HtmlService.createTemplateFromFile('index');
  var boot;
  try { boot = goodKey_(key) ? boot_() : { locked: true, ready: !!props_().getProperty('PIN') }; }
  catch (err) { console.error(err); boot = { error: true }; }
  boot.key = goodKey_(key) ? key : '';
  t.boot = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
  return t.evaluate().setTitle('休み連絡ボード')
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
    today: t, min: addDays_(t, s.lead), max: endOfMonth_(t, s.months), settings: s,
    employees: employees_().filter(function (x) { return x.show; }).map(function (x) { return { id: x.id, name: x.name }; }),
    types: types_().filter(function (x) { return x.show; }).map(function (x) {
      return { id: x.id, name: x.name, time: x.time, start: x.start, end: x.end, color: x.color };
    })
  };
}

function person_(a) {
  var from = today_().slice(0, 8) + '01', out = {}, types = {};
  types_().forEach(function (t) { types[t.id] = t; });
  records_(function (r) { return r.empId === a.emp && r.date >= from; }).forEach(function (r) {
    out[r.date] = { label: r.label, start: r.start, end: r.end, typeId: r.typeId, color: types[r.typeId] ? types[r.typeId].color : '灰' };
  });
  return out;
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
  person: person_,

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
    var line = saved.done ? '送信済み' : notify_(s, r,
      (saved.before ? '【変更】' : '【連絡】') + r.emp + 'さん\n' + jpDate_(r.date) + '\n' +
      (saved.before ? saved.before + '\n → ' : '') + what_(r));
    return { line: line };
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
    return { line: notify_(s, r, '【とりけし】' + r.emp + 'さん\n' + jpDate_(r.date) + '\n' + what_(r) + ' を取り消しました') };
  }
};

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
function notify_(s, rec, text) {
  var res = '失敗';
  try { res = s.notify === 'する' ? push_(text) : '通知しない設定'; } catch (e) { console.error(e); }
  try {
    withLock_(function () {
      // 待っている間に行が動くこともあるので、受付番号で探し直す
      var r = rows_(REC).filter(function (x) { return x.v[REC.no] === rec.no; })[0];
      if (r) sheet_(REC).getRange(r.row, REC.line + 1).setValue(res);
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
  if (!p.getProperty('PIN')) throw fail_('まだ初期設定がすんでいません。スプレッドシートのメニュー「休み連絡 → 初期設定」を押してください。');
  withLock_(function () {
    guard_('pin', 5, function () { return hash_(p.getProperty('PIN_SALT'), norm_(pin)) === p.getProperty('PIN'); }, '暗証番号が違います。');
  });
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
    employees: employees_(), types: types_(), colors: COLORS,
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
function which_(a) { return a.kind === 'type' ? { def: TYPE, list: types_() } : { def: EMP, list: employees_() }; }

var ADMIN_API = {
  admin: admin_,

  saveEmployee: edit_(function (a) {
    var name = cleanName_(a.name, 20);
    if (!name) throw fail_('名前を入れてください。');
    saveItem_(EMP, employees_(), a, [name, a.show === false ? HIDE : SHOW]);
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
    saveItem_(TYPE, types_(), a, [name, a.time ? KIND_TIME : KIND_FIXED, start, end, a.color, a.show === false ? HIDE : SHOW]);
  }),
  move: edit_(function (a) {
    var w = which_(a), i = w.list.map(function (x) { return x.id; }).indexOf(a.id), j = i + (a.up ? -1 : 1);
    if (i < 0 || j < 0 || j >= w.list.length) return;
    var all = {}, A = w.list[i].row, B = w.list[j].row;
    rows_(w.def).forEach(function (r) { all[r.row] = r.v; });
    writeRow_(w.def, A, all[B]);
    writeRow_(w.def, B, all[A]);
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
  testLine: function () { return { line: push_('【テスト】' + settings_().farm + 'の休み連絡ボードから送りました。') }; },

  /** ひと月分の連絡（日付順） */
  month: function (a) {
    if (!/^\d{4}-\d{2}$/.test(a.ym)) throw fail_('月を選んでください。');
    var types = {};
    types_().forEach(function (t) { types[t.id] = t.color; });
    return records_(function (r) { return r.date.slice(0, 7) === a.ym; })
      .sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : x.row - y.row; })
      .map(function (r) { return { date: r.date, emp: r.emp, what: what_(r), color: types[r.typeId] || '灰', at: r.at, line: r.line }; });
  }
};

// ======================================================================
//  スプレッドシートのメニュー
// ======================================================================

function onOpen() {
  SpreadsheetApp.getUi().createMenu('休み連絡')
    .addItem('初期設定', 'menuSetup')
    .addItem('暗証番号を決め直す', 'menuPin')
    .addToUi();
}
function menuSetup() {
  var ui = SpreadsheetApp.getUi();
  [REC, EMP, TYPE, CONF].forEach(sheet_);
  var p = props_();
  if (!p.getProperty('TABLET_KEY')) p.setProperty('TABLET_KEY', randomKey_());
  if (!p.getProperty('WEBHOOK_KEY')) p.setProperty('WEBHOOK_KEY', randomKey_());
  if (!p.getProperty('LINE_CODE')) p.setProperty('LINE_CODE', String(100000 + parseInt(randomKey_().slice(0, 8), 16) % 900000));
  if (!p.getProperty('PIN') && !askPin_(ui)) return;
  ui.alert('初期設定ができました。\n\n次は Apps Script の画面で「デプロイ → 新しいデプロイ → ウェブアプリ」です（使い方.md の手順 4）。');
}
function menuPin() {
  var ui = SpreadsheetApp.getUi();
  if (askPin_(ui)) { CacheService.getScriptCache().remove('ng_pin'); ui.alert('暗証番号を変えました。'); }
}
function askPin_(ui) {
  var r = ui.prompt('設定画面の暗証番号', '4〜8 けたの数字を決めて入れてください（6 けた以上がおすすめ）', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return false;
  try { setPin_(r.getResponseText()); return true; } catch (e) { ui.alert(e.message); return false; }
}
