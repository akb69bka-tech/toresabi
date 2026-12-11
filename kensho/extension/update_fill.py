# 懸賞手帳（../index.html）の自動入力関数 kenshoFill を、拡張機能用の fill.js に写す。
# アプリ側の自動入力を直したら、このファイルを実行してから拡張機能を再読み込みしてください:  python3 update_fill.py
import pathlib, re
here = pathlib.Path(__file__).resolve().parent
src = (here.parent / 'index.html').read_text(encoding='utf-8')
start = src.index('function kenshoFill(p,opt){')
end = src.index('\nfunction bookmarkletCode(){', start)
body = src[start:end].rstrip()
out = ('// このファイルは update_fill.py が ../index.html から自動で作ります。直接は編集しないでください。\n'
       '// 空欄にだけ入力し、送信ボタンは押しません。画像認証にも触れません。\n' + body + '\n')
(here / 'fill.js').write_text(out, encoding='utf-8')
print('fill.js を更新しました (%d 文字)' % len(out))
