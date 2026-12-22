// 懸賞手帳（アプリ）のページでだけ動く橋わたし役。
// アプリから「自分の情報・懸賞のURL一覧」を受け取り、記録待ちの応募と取り込んだページをアプリへ渡す。
(function () {
  if (!document.querySelector('meta[name="kensho-app"]')) return;   // 懸賞手帳以外のページでは何もしない
  var VERSION = chrome.runtime.getManifest().version;
  function post(msg) { msg.source = 'kensho-ext'; window.postMessage(msg, '*'); }
  function sendPending() {
    chrome.storage.local.get(['pending', 'imports'], function (r) {
      var pe = r.pending || [], im = r.imports || [];
      if (pe.length || im.length) post({ type: 'entries', entries: pe, imports: im });
    });
  }
  window.addEventListener('message', function (e) {
    if (e.source !== window) return;
    var d = e.data;
    if (!d || d.source !== 'kensho-app') return;
    if (d.type === 'hello') { post({ type: 'ready', version: VERSION }); return; }
    if (d.type === 'sync' && d.data) {
      var cs = Array.isArray(d.data.campaigns) ? d.data.campaigns.filter(function (c) {
        return c && typeof c.id === 'string' && typeof c.url === 'string' && /^https?:\/\//i.test(c.url);
      }).slice(0, 2000).map(function (c) { return { id: c.id, title: String(c.title || '').slice(0, 120), url: c.url, daily: !!c.daily }; }) : [];
      var p = d.data.profile && typeof d.data.profile === 'object' ? d.data.profile : {};
      chrome.storage.local.set({ profile: p, campaigns: cs, syncedAt: Date.now() }, sendPending);
      return;
    }
    if (d.type === 'ack') {
      var ae = Array.isArray(d.entries) ? d.entries : [], ai = Array.isArray(d.imports) ? d.imports : [];
      chrome.storage.local.get(['pending', 'imports', 'history'], function (r) {
        var hist = (r.history || []).concat((r.pending || []).filter(function (x) { return ae.indexOf(x.id) >= 0; })).slice(-200);
        chrome.storage.local.set({
          pending: (r.pending || []).filter(function (x) { return ae.indexOf(x.id) < 0; }),
          imports: (r.imports || []).filter(function (x) { return ai.indexOf(x.id) < 0; }),
          history: hist
        });
      });
    }
  });
  // 手帳を開いたまま、別のタブで応募したら、その場で手帳へ渡す
  chrome.storage.onChanged.addListener(function (ch, area) {
    if (area === 'local' && (ch.pending || ch.imports)) sendPending();
  });
  post({ type: 'ready', version: VERSION });
})();
