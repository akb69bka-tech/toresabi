// このファイルは update_fill.py が ../index.html から自動で作ります。直接は編集しないでください。
// 空欄にだけ入力し、送信ボタンは押しません。画像認証にも触れません。
function kenshoFill(p,opt){
    opt=opt||{};
    var filled=0, docs=[document];
    try{ Array.prototype.forEach.call(document.querySelectorAll('iframe'),function(f){ try{ if(f.contentDocument) docs.push(f.contentDocument); }catch(e){} }); }catch(e){}
    var hira=function(s){return (s||'').replace(/[ァ-ヶ]/g,function(c){return String.fromCharCode(c.charCodeAt(0)-0x60);});};
    var digits=function(s){return (s||'').replace(/[^\d]/g,'');};
    var low=function(s){return (s||'').toLowerCase();};
    var full=function(a,b){return [a,b].filter(Boolean).join('　');};
    function txt(n){return n?(n.textContent||'').replace(/\s+/g,' ').trim().slice(0,60):'';}
    function own(el,doc){
        var t=[];
        ['name','id','placeholder','autocomplete','aria-label','title','data-name'].forEach(function(a){var v=el.getAttribute(a); if(v)t.push(v);});
        if(el.id){ try{ var l=doc.querySelector('label[for="'+(window.CSS&&CSS.escape?CSS.escape(el.id):el.id)+'"]'); if(l)t.push(txt(l)); }catch(e){} }
        var lb=el.getAttribute('aria-labelledby'); if(lb){ lb.split(/\s+/).forEach(function(i){var n=doc.getElementById(i); if(n)t.push(txt(n));}); }
        return t.join(' ');
    }
    function ctx(el){
        var t=[], pl=el.closest('label'); if(pl) t.push(txt(pl));
        var tr=el.closest('tr'); if(tr){ var th=tr.querySelector('th'); if(th) t.push(txt(th)); else { var td=tr.querySelector('td'); if(td && !td.contains(el)) t.push(txt(td)); } }
        var dd=el.closest('dd'); if(dd){ var dt=dd.previousElementSibling; if(dt&&dt.tagName==='DT') t.push(txt(dt)); }
        var par=el.parentElement;
        for(var i=0;i<3 && par;i++){
            var lab=par.querySelector('label,legend,.label,.title,h3,h4,p,span');
            if(lab && !lab.contains(el) && txt(lab)){ t.push(txt(lab)); break; }
            var prev=par.previousElementSibling; if(prev && txt(prev)){ t.push(txt(prev)); break; }
            par=par.parentElement;
        }
        return t.join(' ');
    }
    var SKIP=/captcha|recaptcha|認証|パスワード|password|nickname|ニックネーム|user ?name|username|login|ログイン|会社|法人|勤務先|商品名|店舗|店名|学校|団体|部署|クーポン|シリアル|serial|レシート番号|question|質問|回答|answer|感想|comment|コメント|メッセージ|ご意見|理由|search|検索|q$/i;
    function cls(s,el){
        var x=low(s);
        if(/zip|postal|post_?code|postcode|郵便|〒|yubin/.test(x)) return 'zip';
        if(SKIP.test(s)) return null;
        if(/e-?mail|mail|メール/.test(x)) return 'email';
        if(/birth|bday|生年月日|誕生|tanjo/.test(x)) return 'birth';
        if(/sex|gender|性別|seibetsu/.test(x)) return 'gender';
        if(/\btel|tel\b|tel_|phone|電話|携帯|denwa|mobile|keitai/.test(x)) return 'tel';
        if(/(^|[^a-z])age([^a-z]|$)|年齢|nenrei/.test(x)) return 'age';
        if(/pref|都道府県|todofuken|address-level1/.test(x)) return 'pref';
        if(/city|市区町村|address-level2|shiku|municipal/.test(x)) return 'city';
        if(/build|建物|マンション|apartment|address-line2|addr2|address2|address_2|jusho2|部屋/.test(x)) return 'building';
        if(/addr|住所|番地|street|address-line1|jusho|juusho/.test(x)) return 'address';
        if(/kana|カナ|かな|ﾌﾘｶﾞﾅ|フリガナ|ふりがな|furigana|yomi|ruby|ﾖﾐ/.test(x)) return 'kana';
        if(/name|氏名|名前|姓|名|shimei|onamae|family|given|sei|mei/.test(x)) return 'name';
        if(el.type==='email') return 'email';
        if(el.type==='tel') return 'tel';
        return null;
    }
    function part(s){
        var x=low(s);
        if(/seimei|fullname|full_name|full-name|shimei|氏名|お名前（|^name$/.test(x)) return 'full';
        if(/last|family|surname|sei(?!m)|姓|苗字|名字|myoji|せい|セイ|ｾｲ/.test(x)) return 'last';
        if(/first|given|forename|mei|めい|メイ|ﾒｲ|(^|[^氏前])名(?!前)/.test(x)) return 'first';
        return '';
    }
    function setVal(el,v){
        if(v===undefined||v===null||v==='') return;
        var tag=el.tagName;
        if(tag==='SELECT'){
            var opts=el.options, hit=-1, want=String(v);
            for(var i=0;i<opts.length;i++){ var o=opts[i]; if(o.value===want||o.text.trim()===want){hit=i;break;} }
            if(hit<0) for(var j=0;j<opts.length;j++){ var oo=opts[j]; if(/^\d+$/.test(want) && (parseInt(oo.value,10)===+want || parseInt(oo.text,10)===+want)){hit=j;break;} if(want.length>1 && oo.text.indexOf(want.replace(/[都府県]$/,''))===0 && oo.text.replace(/[都府県]$/,'')===want.replace(/[都府県]$/,'')){hit=j;break;} }
            if(hit<0) return;
            el.selectedIndex=hit;
        }else{
            var proto=tag==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
            var d=Object.getOwnPropertyDescriptor(proto,'value'); if(d&&d.set) d.set.call(el,v); else el.value=v;
        }
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
        el.style.outline='3px solid #f59e0b'; el.style.outlineOffset='1px';
        filled++;
    }
    function nohyphen(el,c){ var s=low((el.getAttribute('placeholder')||'')+' '+c); if(/ハイフン(なし|無し|不要|を除|を入れず)|半角数字のみ|数字のみ/.test(s)) return true; if(/-/.test(el.getAttribute('placeholder')||'')) return false; var ml=el.maxLength; if(ml>0&&ml<=11) return true; return false; }
    docs.forEach(function(doc){
        var els=Array.prototype.slice.call(doc.querySelectorAll('input,select,textarea'));
        var items=[];
        els.forEach(function(el){
            var ty=low(el.type);
            if(el.disabled||el.readOnly) return;
            if(/^(hidden|submit|button|reset|image|file|password|checkbox|search|range|color)$/.test(ty)) return;
            if(el.offsetParent===null && ty!=='radio' && getComputedStyle(el).position!=='fixed') return;
            var o=own(el,doc), c=ctx(el);
            var k=cls(o,el); if(k===null && !SKIP.test(o)) k=cls(o+' '+c,el);
            if(!k) return;
            if(ty==='radio' && k!=='gender') return;
            items.push({el:el,k:k,o:o,c:c,f:el.form||el.closest('form')||doc,box:el.closest('tr,dd,fieldset,li')||el.parentElement});
        });
        // 同じフォームの中に「市区町村」などの欄が別にあるかで、住所欄に入れる範囲を変える
        var hasMap=new Map();
        items.forEach(function(it){ var h=hasMap.get(it.f)||{}; h[it.k]=true; hasMap.set(it.f,h); });
        function idxInBox(it){ var arr=items.filter(function(j){return j.k===it.k&&j.box===it.box&&j.el.type!=='radio';}); return {i:arr.indexOf(it),n:arr.length}; }
        var lastName=p.last||'', firstName=p.first||'', lk=p.lastKana||'', fk=p.firstKana||'';
        var addr1=p.addr||'';
        items.forEach(function(it){
            var el=it.el, empty = el.tagName==='SELECT' ? el.selectedIndex<=0 : (el.type==='radio' ? true : !el.value);
            if(!empty) return;
            var has=hasMap.get(it.f)||{};
            var pi=idxInBox(it), pp=part(it.o)||(pi.n===2?(pi.i===0?'last':'first'):'')||part(it.c);
            switch(it.k){
                case 'name':
                    if(pp==='last') setVal(el,lastName); else if(pp==='first') setVal(el,firstName); else setVal(el,full(lastName,firstName)); break;
                case 'kana':
                    var hk=/ひらがな|ふりがな|かな(?!.*カナ)/.test(it.o+' '+it.c) && !/カナ|ｶﾅ|katakana/i.test(it.o+' '+it.c);
                    var L=hk?hira(lk):lk, Fi=hk?hira(fk):fk;
                    if(pp==='last') setVal(el,L); else if(pp==='first') setVal(el,Fi); else setVal(el,full(L,Fi)); break;
                case 'email': setVal(el,p.email); break;
                case 'zip':
                    var z=digits(p.zip);
                    if(pi.n===2) setVal(el, pi.i===0?z.slice(0,3):z.slice(3));
                    else setVal(el, nohyphen(el,it.c)||z.length!==7 ? z : z.slice(0,3)+'-'+z.slice(3)); break;
                case 'tel':
                    var tp=(p.tel||'').split(/[-ー－‐ ]/).filter(Boolean);
                    if(pi.n===3 && tp.length===3) setVal(el,tp[pi.i]);
                    else setVal(el, nohyphen(el,it.c)?digits(p.tel):p.tel); break;
                case 'pref': setVal(el,p.pref); break;
                case 'city': setVal(el, has.pref?p.city:(p.pref||'')+(p.city||'')); break;
                case 'address':
                    var a = has.city ? addr1 : (has.pref?'':(p.pref||''))+(p.city||'')+addr1;
                    if(!has.building && p.building) a=a+' '+p.building;
                    setVal(el,a); break;
                case 'building': setVal(el,p.building); break;
                case 'birth':
                    if(!p.birth) break;
                    var bd=p.birth.split('-'), x=low(it.o);
                    if(el.type==='date'){ setVal(el,p.birth); break; }
                    var sub = /year|_y$|yyyy|年(?!月)/.test(x)?0 : /month|_m$|月/.test(x)?1 : /day|_d$|日/.test(x)?2 : (pi.n===3?pi.i:-1);
                    if(sub>=0) setVal(el, el.tagName==='SELECT'?String(+bd[sub]):(sub===0?bd[0]:String(+bd[sub])));
                    else setVal(el, el.maxLength===8?bd.join(''):bd.join('/')); break;
                case 'age':
                    if(!p.birth) break;
                    var b=new Date(p.birth+'T00:00:00'), n=new Date(), age=n.getFullYear()-b.getFullYear();
                    if(n.getMonth()<b.getMonth()||(n.getMonth()===b.getMonth()&&n.getDate()<b.getDate())) age--;
                    setVal(el,String(age)); break;
                case 'gender':
                    if(!p.gender) break;
                    var female=p.gender==='female';
                    var isF=function(s){return /女|female|woman|^f$|^2$/i.test(s);}, isM=function(s){return !isF(s)&&/男|male|man|^m$|^1$/i.test(s);};
                    if(el.type==='radio'){
                        var lt=(el.closest('label')?txt(el.closest('label')):'')+' '+(el.id&&doc.querySelector('label[for="'+el.id+'"]')?txt(doc.querySelector('label[for="'+el.id+'"]')):'');
                        var hitR = female ? (isF(lt)||isF(el.value)) : (isM(lt)||isM(el.value));
                        if(hitR && !el.checked){ el.click(); if(!el.checked) el.checked=true; el.dispatchEvent(new Event('change',{bubbles:true})); el.style.outline='3px solid #f59e0b'; filled++; }
                    }else if(el.tagName==='SELECT'){
                        for(var q=0;q<el.options.length;q++){ var ot=el.options[q].text+' '+el.options[q].value; if(female?isF(el.options[q].text)||isF(el.options[q].value):isM(el.options[q].text)||isM(el.options[q].value)){ el.selectedIndex=q; el.dispatchEvent(new Event('change',{bubbles:true})); el.style.outline='3px solid #f59e0b'; filled++; break; } }
                    }else setVal(el, female?'女性':'男性');
                    break;
            }
        });
    });
    if(opt.quiet && !filled) return 0;
    try{
        var box=document.createElement('div');
        box.textContent='懸賞手帳: '+filled+'か所に入力しました（黄色の枠）。内容を確認して、送信ボタンはご自身で押してください。';
        box.setAttribute('style','position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);background:#2a1d17;color:#fff;padding:10px 16px;border-radius:10px;font:14px/1.6 sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.3);max-width:90vw');
        document.body.appendChild(box); setTimeout(function(){box.remove();},6000);
    }catch(e){}
    return filled;
}
