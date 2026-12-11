const $ = id => document.getElementById(id);
const say = t => { $('msg').textContent = t; };

function render() {
  chrome.storage.local.get(['profile', 'campaigns', 'pending', 'imports', 'settings', 'syncedAt'], r => {
    const p = r.profile || {}, cs = r.campaigns || [], pe = r.pending || [], im = r.imports || [];
    const name = [p.last, p.first].filter(Boolean).join(' ');
    const st = $('state'); st.textContent = '';
    [
      name ? `自分の情報: ${name} さん` : '自分の情報: まだありません（懸賞手帳を一度開いてください）',
      `連動している懸賞: ${cs.length}件`,
      r.syncedAt ? `最後に手帳とつながった時刻: ${new Date(r.syncedAt).toLocaleString('ja-JP')}` : '懸賞手帳とまだつながっていません',
      im.length ? `取り込み待ちのページ: ${im.length}件` : ''
    ].filter(Boolean).forEach(t => { const d = document.createElement('div'); d.textContent = t; st.appendChild(d); });
    $('auto').checked = (r.settings || {}).auto !== false;
    const ul = $('pending'); ul.textContent = '';
    if (!pe.length) { const li = document.createElement('li'); li.textContent = 'ありません'; ul.appendChild(li); }
    pe.slice(-10).reverse().forEach(x => {
      const c = cs.find(c => c.id === x.cid);
      const li = document.createElement('li'); li.textContent = `${x.at.replace('T', ' ')} ${c ? c.title : '（懸賞）'}`; ul.appendChild(li);
    });
  });
}

async function activeTab() { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return t; }

$('fill').addEventListener('click', async () => {
  const tab = await activeTab();
  if (!tab || !/^https?:/.test(tab.url || '')) { say('このページでは使えません'); return; }
  const { profile } = await chrome.storage.local.get('profile');
  if (!profile || !profile.last) { say('先に懸賞手帳で自分の情報を保存し、手帳を開いてください'); return; }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['fill.js'] });
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: p => kenshoFill(p), args: [profile] });
    say(`${res && res.result || 0}か所に入力しました`);
  } catch (e) { say('このページでは入力できませんでした'); }
});

// 見ているページの「題名・URL・応募要項らしい文章」だけを読む（アプリの取り込みボタンと同じ考え方）
function grabPage() {
  const lines = (document.body && document.body.innerText || '').split(/\n+/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const KW = /応募|締切|締め切り|〆切|期間|期限|名様|名に|賞品|景品|プレゼント|当選|対象商品|在住|レシート|ハガキ|はがき|毎日|万円|円分|円相当|抽選/;
  const keep = [];
  lines.forEach((l, i) => { if (KW.test(l) && l.length < 400) for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 1); j++) keep[j] = true; });
  let out = lines.filter((l, i) => keep[i]); if (!out.length) out = lines.slice(0, 60);
  const og = document.querySelector('meta[property="og:title"]');
  return { v: 1, t: ((og && og.content) || document.title || '').replace(/\s+/g, ' ').trim().slice(0, 120), u: location.href, s: out.join('\n').slice(0, 3000) };
}
$('grab').addEventListener('click', async () => {
  const tab = await activeTab();
  if (!tab || !/^https?:/.test(tab.url || '')) { say('このページでは使えません'); return; }
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabPage });
    const d = res && res.result; if (!d) throw 0;
    d.id = Date.now().toString(36);
    const { imports = [] } = await chrome.storage.local.get('imports');
    imports.push(d);
    await chrome.storage.local.set({ imports: imports.slice(-20) });
    say('取り込みました。懸賞手帳を開くと登録画面に入ります');
    render();
  } catch (e) { say('このページは取り込めませんでした'); }
});

$('auto').addEventListener('change', async e => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  settings.auto = e.target.checked;
  await chrome.storage.local.set({ settings });
  say(e.target.checked ? '自動入力をオンにしました' : '自動入力をオフにしました');
});

$('load').addEventListener('click', async () => {
  const t = $('code').value.trim();
  try {
    if (!t.startsWith('KENSHO-SYNC:')) throw 0;
    const d = JSON.parse(t.slice('KENSHO-SYNC:'.length));
    const cs = (Array.isArray(d.campaigns) ? d.campaigns : []).filter(c => c && typeof c.id === 'string' && /^https?:\/\//i.test(c.url || ''))
      .map(c => ({ id: c.id, title: String(c.title || '').slice(0, 120), url: c.url, daily: !!c.daily }));
    await chrome.storage.local.set({ profile: d.profile && typeof d.profile === 'object' ? d.profile : {}, campaigns: cs, syncedAt: Date.now() });
    $('code').value = ''; say(`読み込みました（懸賞${cs.length}件）`); render();
  } catch (e) { say('同期コードを読み込めませんでした'); }
});

render();
