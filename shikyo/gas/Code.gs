// 野菜の全国市況（スマホ用）
// 画面とデータは GitHub から毎回最新を読み込み、選んだ品目はこの Google アカウントに保存します。
const PAGE = 'https://raw.githubusercontent.com/akb69bka-tech/toresabi/main/shikyo/index.html';

function doGet() {
  const html = UrlFetchApp.fetch(PAGE).getContentText('UTF-8');
  const tag = '<script src="data/market.js"></script>';
  if (html.indexOf(tag) < 0) throw new Error('画面の形が変わったため開けません。');
  const saved = PropertiesService.getUserProperties().getProperty('items') || '[]';
  const seed = JSON.stringify(saved).replace(/</g, '\\u003c');
  const bridge = '<script>(function(){var v=' + seed + ',t;' +
    'Object.defineProperty(window,"localStorage",{value:{getItem:function(){return v},' +
    'setItem:function(k,x){v=x;clearTimeout(t);t=setTimeout(function(){google.script.run.saveItems(v)},400)}}})})()</script>';
  return HtmlService.createHtmlOutput(html.split(tag).join(bridge))
    .setTitle('野菜の全国市況')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function saveItems(text) {
  const list = JSON.parse(text);
  if (!Array.isArray(list) || text.length > 8000) throw new Error('保存できない内容です。');
  PropertiesService.getUserProperties().setProperty('items', text);
}
