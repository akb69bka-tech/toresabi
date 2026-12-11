// 懸賞手帳に登録した懸賞のページでだけ動く。
// ・自分の情報を空欄に自動入力（送信ボタンは押さない）
// ・「応募完了」などの画面や送信を見つけたら、応募を記録して手帳へ渡す
(function () {
  if (window.top !== window) return;
  function norm(u) {
    try { var x = new URL(u); return { host: x.hostname.replace(/^www\./, ''), path: x.pathname.replace(/\/[^\/]*\.(html?|php|aspx?)$/i, '/').replace(/\/+$/, '/') }; }
    catch (e) { return null; }
  }
  chrome.storage.local.get(['profile', 'campaigns', 'settings'], function (r) {
    var here = norm(location.href); if (!here) return;
    var cs = r.campaigns || [], st = r.settings || {}, profile = r.profile || {};
    // 同じサイトで、登録URLのフォルダの中にあるページを「その懸賞のページ」とみなす
    var best = null;
    cs.forEach(function (c) {
      var u = norm(c.url); if (!u || u.host !== here.host) return;
      if (here.path.indexOf(u.path) === 0 || (here.path + '/').indexOf(u.path) === 0) { if (!best || u.path.length > best.len) best = { c: c, len: u.path.length }; }
    });
    if (!best) return;
    start(best.c, profile, st.auto !== false && !(st.offHosts || []).includes(here.host), here.host);
  });

  function start(c, profile, auto, host) {
    var recorded = false, filledTotal = 0;
    var DONE = /(応募|エントリー|ご応募|お申込み|お申し込み)(が|を|の)?(完了|受け付け|受付|承りました)|ご応募(いただき|頂き)?(誠に)?ありがとうございま|応募完了|エントリー完了|受付完了|応募を受け付けました/;
    // 画面の右下に小さな案内を出す（ページのデザインに影響しないよう Shadow DOM の中に作る）
    var host_ = document.createElement('div'); host_.style.cssText = 'all:initial;position:fixed;right:12px;bottom:12px;z-index:2147483647';
    var root = host_.attachShadow({ mode: 'closed' });
    root.innerHTML = '<style>.b{font:13px/1.6 sans-serif;background:#2a1d17;color:#fff;border-radius:12px;padding:10px 12px;max-width:300px;box-shadow:0 6px 20px rgba(0,0,0,.3)}.t{font-weight:700;margin-bottom:4px}.r{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}button{font:inherit;border:0;border-radius:8px;padding:4px 10px;cursor:pointer;background:#fff;color:#2a1d17}button.p{background:#a8321e;color:#fff}.x{float:right;background:transparent;color:#fff;padding:0 4px}.s{opacity:.85}</style>' +
      '<div class="b"><button class="x" title="閉じる">×</button><div class="t"></div><div class="s"></div><div class="r"><button class="p" data-a="fill">入力する</button><button data-a="done">応募した</button><button data-a="auto"></button></div></div>';
    root.querySelector('.t').textContent = '懸賞手帳: ' + c.title;
    var msg = root.querySelector('.s');
    function setAutoLabel() { root.querySelector('[data-a=auto]').textContent = auto ? 'このサイトの自動入力をやめる' : 'このサイトで自動入力する'; }
    setAutoLabel();
    msg.textContent = '送信ボタンはご自身で押してください。';
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.classList.contains('x')) { host_.remove(); return; }
      var a = b.getAttribute('data-a');
      if (a === 'fill') doFill(false);
      if (a === 'done') record('manual');
      if (a === 'auto') {
        auto = !auto; setAutoLabel();
        chrome.storage.local.get('settings', function (r) {
          var st = r.settings || {}; var off = st.offHosts || [];
          off = auto ? off.filter(function (h) { return h !== host; }) : off.concat([host]);
          st.offHosts = off; chrome.storage.local.set({ settings: st });
        });
        if (auto) doFill(true);
      }
    });
    (document.body || document.documentElement).appendChild(host_);

    function doFill(quiet) {
      var n = 0;
      try { n = kenshoFill(profile, { quiet: quiet }); } catch (e) { n = 0; }
      filledTotal += n;
      if (n) msg.textContent = filledTotal + 'か所に入力しました。内容を確認して、送信はご自身で。';
      else if (!quiet) msg.textContent = '入力できる空欄が見つかりませんでした。';
    }
    function record(kind) {
      if (recorded) return; recorded = true;
      var now = new Date(), p2 = function (n) { return String(n).padStart(2, '0'); };
      var at = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate()) + 'T' + p2(now.getHours()) + ':' + p2(now.getMinutes());
      chrome.storage.local.get('pending', function (r) {
        var pe = r.pending || [];
        if (!pe.some(function (x) { return x.cid === c.id && x.at.slice(0, 10) === at.slice(0, 10); })) {
          pe.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), cid: c.id, at: at, kind: kind, url: location.href });
          chrome.storage.local.set({ pending: pe.slice(-500) });
        }
      });
      msg.textContent = '応募を記録しました。懸賞手帳を開くと反映されます。';
      var bd = root.querySelector('[data-a=done]'); if (bd) bd.remove();
    }
    // 完了表示を探すのは「送信した直後」か「完了ページらしいURL」のときだけ
    // （募集ページの「よくある質問」などにある『応募完了後…』を誤って拾わないため）
    var DONE_URL = /(complete|thanks|thankyou|finish|done|kanryo|end|result)/i;
    function submittedRecently() {
      var sub = null; try { sub = sessionStorage.getItem('kensho-submitted'); } catch (e) {}
      return !!(sub && sub.split('|')[0] === c.id && Date.now() - (+sub.split('|')[1]) < 30 * 60 * 1000);
    }
    function markSubmitted() { try { sessionStorage.setItem('kensho-submitted', c.id + '|' + Date.now()); } catch (e) {} }
    function checkDone() {
      if (recorded || !(submittedRecently() || DONE_URL.test(location.pathname))) return;
      if (DONE.test((document.body && document.body.innerText || '').slice(0, 20000))) record('done');
    }
    // 送信（フォームの送信、または「送信」「応募する」などのボタンを押したこと）を覚えておく
    document.addEventListener('submit', markSubmitted, true);
    document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('button,input[type=submit],input[type=button],a');
      if (!b || host_.contains(b)) return;
      var t = (b.innerText || b.value || '').replace(/\s+/g, '');
      if (/^(送信|送信する|応募|応募する|この内容で応募|この内容で送信|エントリー|エントリーする|確定|申し込む|申込む)/.test(t)) markSubmitted();
    }, true);

    checkDone();
    if (auto && !recorded) doFill(true);
    // あとから表示されるフォーム・完了画面にも対応（数秒おきにまとめて確認）
    var timer = null, runs = 0;
    new MutationObserver(function () {
      if (timer || runs > 40) return;
      timer = setTimeout(function () { timer = null; runs++; checkDone(); if (auto && !recorded) doFill(true); }, 800);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
})();
