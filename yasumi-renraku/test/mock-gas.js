// Google Apps Script と LINE の偽物。Node のテストと、ブラウザで動くお試し版の両方で使う
function makeGas(opt) {
  opt = opt || {};
  const store = {}, cache = {}, sheets = {}, sent = [], ctl = { lineCode: 200, now: opt.now || (() => new Date()) };
  const prompts = [];
  let uid = 0;
  function sheet(name) {
    const data = [], fmt = {};
    let max = 1000;
    const sh = {
      name, getName: () => sh.name, setName(n) { if (sheets[n]) throw new Error('同じ名前のシート'); delete sheets[sh.name]; sh.name = n; sheets[n] = sh; }, setTabColor(c) { sh.tab = c; },
      data, getMaxRows: () => max, insertRowsAfter: (a, n) => { max += n; },
      getLastRow: () => { for (let i = data.length; i > 0; i--) if ((data[i - 1] || []).some(x => x !== '' && x !== undefined)) return i; return 0; },
      setFrozenRows() {}, deleteRow(i) { data.splice(i - 1, 1); max--; },
      getRange(r, c, nr = 1, nc = 1) {
        if (r < 1 || nr < 1 || r + nr - 1 > max) throw new Error('範囲外 ' + name + ' ' + r + ',' + nr);
        const c0 = c, g = {
          setValues(v) {
            if (v.length !== nr || v.some(x => x.length !== nc)) throw new Error('大きさが違う');
            v.forEach((row, i) => row.forEach((x, j) => {
              if (x === undefined) throw new Error('undefined を書こうとした');
              // 本物と同じく、文字の書式でないセルは日付や時刻に変換されてしまう
              if (typeof x === 'string' && fmt[(r + i) + ',' + (c + j)] !== '@' && /^\d+[:\/]\d/.test(x)) x = 'CONVERTED';
              (data[r - 1 + i] = data[r - 1 + i] || [])[c - 1 + j] = x;
            }));
            return g;
          },
          clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (data[r - 1 + i]) data[r - 1 + i][c - 1 + j] = ''; return g; },
          setValue: v => g.setValues([[v]]),
          getDisplayValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const x = (data[r - 1 + i] || [])[c - 1 + j]; return x === undefined ? '' : String(x); })),
          setNumberFormat(f) { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) fmt[(r + i) + ',' + (c + j)] = f; return g; },
          setFormula(f) { sh.formula = (sh.formula || '') + f; (sh.formulas = sh.formulas || {})[r + ',' + c0] = f; return g; },
          setFontWeight: () => g, setFontSize: () => g, setFontColor: () => g, setBackground: c => { (sh.bg = sh.bg || {})[r + ',' + c0] = c; return g; }
        };
        return g;
      }
    };
    return sh;
  }
  const P = { getProperty: k => k in store ? store[k] : null, setProperty: (k, v) => { store[k] = String(v); }, setProperties: o => { Object.assign(store, o); }, deleteProperty: k => { delete store[k]; } };
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const ui = {
    Button: { OK: 'OK' }, ButtonSet: { OK_CANCEL: 1 }, alerts: [],
    alert: t => ui.alerts.push(t), prompt: () => { const t = prompts.shift(); return { getSelectedButton: () => t === undefined ? 'CANCEL' : 'OK', getResponseText: () => t }; },
    createMenu: () => { const m = { addItem: () => m, addToUi() {} }; return m; }
  };
  const env = {
    console: opt.console || console,
    PropertiesService: { getScriptProperties: () => P },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => { if (ctl.locked) throw new Error('ロックの入れ子'); ctl.locked = true; return true; }, releaseLock: () => { ctl.locked = false; } }) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/EXAMPLE/exec' }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => { if (sheets[n]) throw new Error('同じ名前のシート'); return (sheets[n] = sheet(n)); }, getSheets: () => Object.values(sheets) }), flush() {}, getUi: () => ui },
    Utilities: {
      Charset: { UTF_8: 1 }, DigestAlgorithm: { SHA_256: 1 },
      getUuid: () => { uid++; const r = () => Math.random().toString(16).slice(2, 10).padEnd(8, '0'); return r() + '-' + r() + '-' + r() + '-' + pad(uid, 8); },
      computeDigest: (_, s) => 'h:' + s, base64Encode: s => s,
      formatDate(d, tz, f) {
        const j = new Date(d.getTime() + 9 * 3600e3), y = String(j.getUTCFullYear());
        return f.replace(/yyyy|yy|MM|dd|HH|mm|ss/g, k => ({ yyyy: y, yy: y.slice(2), MM: pad(j.getUTCMonth() + 1), dd: pad(j.getUTCDate()), HH: pad(j.getUTCHours()), mm: pad(j.getUTCMinutes()), ss: pad(j.getUTCSeconds()) }[k]));
      }
    },
    UrlFetchApp: {
      fetch(url, o) {
        if (ctl.lineDown) throw new Error('DNS');
        const body = o.payload && JSON.parse(o.payload);
        sent.push({ url, body, auth: o.headers.Authorization });
        if (ctl.onLine) ctl.onLine(url, body);
        const res = /summary$/.test(url) ? { groupName: '事務所' } : /profile/.test(url) ? { displayName: '園主' } : {};
        return { getResponseCode: () => ctl.lineCode, getContentText: () => JSON.stringify(res) };
      }
    },
    HtmlService: {
      createHtmlOutput: t => ({ text: t }),
      createTemplate: () => env.HtmlService.createTemplateFromFile(), createTemplateFromFile: () => { const t = { evaluate: () => { const o = { boot: t.boot, setTitle: () => o, addMetaTag: () => o }; return o; } }; return t; }
    }
  };
  const RealDate = Date;
  env.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(ctl.now().getTime()); } };
  return { env, store, cache, sheets, sent, ctl, prompts, ui };
}
/** Code.gs を偽物の上で動かす */
function loadCode(gas, src) {
  const names = Object.keys(gas.env);
  return new Function(...names, src + '\nreturn {api:api,doGet:doGet,doPost:doPost,menuSetup:menuSetup,menuPin:menuPin,menuDays:menuDays,onOpen:onOpen};')(...names.map(n => gas.env[n]));
}
if (typeof module !== 'undefined') module.exports = { makeGas, loadCode };
