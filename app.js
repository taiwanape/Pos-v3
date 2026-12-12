(function () {
  'use strict';
  var EGG = 10, DRAFT = 'wujie_v3_draft', SETTINGS = 'wujie_v3_menu', PAGE = 100, QUICK = [100, 500, 1000];
  var PHONE = '03-9505237', PAYS = ['LINE Pay', '街口支付', '台灣Pay', '轉帳'];
  // 分區與順序；[大, 小] 兩個編號合成一張卡
  var SECTIONS = [['煎類', [1, 2, 3, 4], 'two'], ['麵線・羹', [[5, 6], [20, 21], [9, 10]]], ['麵', [[19, 13], 11, 12]], ['湯', [14, 15, 16]], ['小吃', [7, 8, 17, 18], 'four']];
  var SOURCE = { v1: '原版', v2: 'HTML 第二版', godot: 'Godot 版', v3: '新版' };
  var pad = window.Legacy.pad, Store = window.Store, Voice = window.Voice, Legacy = window.Legacy;
  var menu = [], byId = {}, cards = {}, qtyKeys = [];
  // cart line: {id, name, egg, qty, unit}；id 為 0 表示舊訂單裡菜單已沒有的品項，原樣保留
  var cart = [], selected = -1, dining = '外帶', cash = '', pay = '現金', editing = null, saving = false, pendingUid = '';
  var settings = { prices: {}, out: {}, was: {} };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function btn(text, cls, fn) {
    var b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }
  function empty(e) { while (e.firstChild) e.removeChild(e.firstChild); }
  function add(parent) { for (var i = 1; i < arguments.length; i++) parent.appendChild(arguments[i]); return parent; }
  function label(it) { return it.name + (it.egg ? '＋蛋' : ''); }
  function total() { var t = 0; for (var i = 0; i < cart.length; i++) t += cart[i].unit * cart[i].qty; return t; }

  /* ---------- 草稿：Safari 重新載入時保住還沒結帳的明細 ---------- */
  function saveDraft() {
    try {
      if (!cart.length && !editing) localStorage.removeItem(DRAFT);
      else localStorage.setItem(DRAFT, JSON.stringify({ cart: cart, dining: dining, cash: cash, pay: pay, editing: editing, uid: pendingUid }));
    } catch (e) {}
  }
  function loadDraft() {
    try {
      var d = JSON.parse(localStorage.getItem(DRAFT));
      if (d && d.cart) { cart = d.cart; dining = d.dining; cash = d.cash || ''; pay = d.pay || '現金'; editing = d.editing || null; pendingUid = d.uid || ''; }
    } catch (e) {}
  }

  /* ---------- 菜單設定：改價與售完只存在這台裝置；售完到隔天自動恢復 ---------- */
  function loadSettings() {
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS));
      if (s && s.prices && s.out) settings = s;
    } catch (e) {}
    // 前幾天的售完記號已經失效，順手清掉
    var today = Store.now().date;
    Object.keys(settings.out).forEach(function (id) { if (settings.out[id] !== today) delete settings.out[id]; });
    if (!settings.was) settings.was = {};
    var stale = false;
    menu.forEach(function (m) {
      m.base = m.price;
      var p = settings.prices[m.id], was = settings.was[m.id];
      // 菜單的原價後來改過：這台之前的手動改價就不再套用
      if (p > 0 && was !== undefined && was !== m.base) { delete settings.prices[m.id]; delete settings.was[m.id]; stale = true; }
      else if (p > 0) { m.price = p; if (was === undefined) { settings.was[m.id] = m.base; stale = true; } }
    });
    if (stale) saveSettings();
  }
  function saveSettings() { try { localStorage.setItem(SETTINGS, JSON.stringify(settings)); } catch (e) {} }
  function soldOut(id) { return settings.out[id] === Store.now().date; }
  function setPrice(m, price) {
    m.price = Math.max(5, Math.min(9995, price));
    if (m.price === m.base) { delete settings.prices[m.id]; delete settings.was[m.id]; }
    else { settings.prices[m.id] = m.price; settings.was[m.id] = m.base; }
    saveSettings();
    paintMenu();
  }
  function setOut(m, on) {
    if (on) settings.out[m.id] = Store.now().date; else delete settings.out[m.id];
    saveSettings();
    paintMenu();
  }
  function paintMenu() {
    menu.forEach(function (m) {
      var c = cards[m.id], out = soldOut(m.id);
      c.price.textContent = out ? '售完' : '$' + m.price;
      c.card.disabled = out;
      c.card.className = c.card.className.replace(/ out/g, '') + (out ? ' out' : '');
      if (c.egg) { c.egg.disabled = out; c.eggPrice.textContent = '$' + (m.price + EGG); }
    });
  }

  /* ---------- 菜單：分區上色、不放圖，字放大；大小份合成一張 ---------- */
  function eggButton(item, cell) {
    var egg = btn('', 'card-egg', function () { addItem(item.id, true); }), eggPrice = el('small', '', '$' + (item.price + EGG));
    egg.setAttribute('data-id', item.id);
    egg.setAttribute('aria-label', item.name + '加蛋');
    add(cell, add(egg, el('b', '', '＋蛋'), eggPrice));
    cards[item.id].egg = egg;
    cards[item.id].eggPrice = eggPrice;
  }
  function single(item, sec) {
    var card = btn('', 'card', function () { addItem(item.id); });
    card.setAttribute('data-id', item.id);
    var text = el('span', 'card-text'), count = el('span', 'card-count'), price = el('span', 'card-price', '$' + item.price);
    add(text, el('span', 'card-name', item.name), count, price);
    add(card, text);
    var cell = add(el('div', 'cell ' + sec), card);
    cards[item.id] = { card: card, base: 'card', count: count, price: price };
    if (item.canAddEgg) eggButton(item, cell);
    return cell;
  }
  // 大、小兩份：一張圖一個名字，下面兩顆大按鈕
  function pair(big, small, sec) {
    var name = big.name.replace(/\(.*\)$/, ''), box = el('div', 'pair-box'), btns = el('div', 'pair-btns'), side = el('div', 'pair-side');
    [[big, '大'], [small, '小']].forEach(function (p) {
      var item = p[0], card = btn('', 'card half ' + (p[1] === '大' ? 'big' : 'small'), function () { addItem(item.id); });
      card.setAttribute('data-id', item.id);
      card.setAttribute('aria-label', item.name);
      var count = el('span', 'card-count'), price = el('span', 'card-price', '$' + item.price);
      add(card, el('span', 'card-name', p[1]), price, count);
      add(btns, card);
      cards[item.id] = { card: card, base: 'card half ' + (p[1] === '大' ? 'big' : 'small'), count: count, price: price };
    });
    add(box, add(side, el('span', 'pair-name', name), btns));
    return add(el('div', 'cell pair ' + sec), box);
  }
  function buildMenu() {
    var list = el('div'), used = {}, heads = [], jumping = 0;
    list.id = 'menu-list';
    var secs = SECTIONS.map(function (s) { return [s[0], s[1].slice(), s[2] || '']; }), rest = [];
    secs.forEach(function (s) { s[1].forEach(function (x) { (x.length ? x : [x]).forEach(function (id) { used[id] = 1; }); }); });
    menu.forEach(function (m) { if (!used[m.id]) rest.push(m.id); });
    if (rest.length) secs.push(['其他', rest]);
    secs.forEach(function (s, index) {
      var sec = 'sec-' + (index % 6), head = el('div', 'sec ' + sec + (s[2] ? ' ' + s[2] : '')), box = el('div', 'sec-cells'), n = 0;
      add(list, add(head, el('div', 'sec-head', s[0]), box));
      s[1].forEach(function (x) {
        if (x.length) {
          if (byId[x[0]] && byId[x[1]]) { add(box, pair(byId[x[0]], byId[x[1]], sec)); n++; }
          else x.forEach(function (id) { if (byId[id]) { add(box, single(byId[id], sec)); n++; } });
        } else if (byId[x]) { add(box, single(byId[x], sec)); n++; }
      });
      if (!n) { list.removeChild(head); return; }
      heads.push(head);
      var b = btn(s[0], sec, function () {
        mark(heads.indexOf(head));
        jumping = new Date().getTime();
        $('menu').scrollTop = head.offsetTop;
      });
      add($('filters'), b);
    });
    add($('menu'), list);
    function mark(k) {
      var all = $('filters').children;
      for (var i = 0; i < all.length; i++) all[i].className = all[i].className.replace(/ on/g, '') + (i === k ? ' on' : '');
    }
    mark(0);
    // 捲動時標出目前所在的分區
    $('menu').addEventListener('scroll', function () {
      if (new Date().getTime() - jumping < 600) return;
      var top = $('menu').scrollTop + 8, k = 0;
      for (var i = 0; i < heads.length; i++) if (heads[i].offsetTop <= top) k = i;
      mark(k);
    });
    for (var n = 1; n <= 10; n++) (function (amount) {
      var b = btn(String(amount), '', function () { setQty(amount); });
      b.setAttribute('aria-label', '改為 ' + amount + ' 份');
      qtyKeys.push(b);
      add($('qty-keys'), add(el('div'), b));
    }(n));
  }

  function addItem(id, egg) {
    if (soldOut(id)) return;
    Voice.play(id);
    var item = byId[id], unit = item.price + (egg ? EGG : 0);
    egg = !!egg;
    for (var i = 0; i < cart.length; i++) {
      if (cart[i].id === id && cart[i].egg === egg && cart[i].unit === unit) { cart[i].qty++; select(i); return; }
    }
    cart.push({ id: id, name: item.name, egg: egg, qty: 1, unit: unit });
    select(cart.length - 1);
  }
  function select(i) { selected = i; render(); reveal(); }
  // 明細超出時，上下緣加陰影，提醒還有被捲走的品項
  function shade() {
    var b = $('lines'), up = b.scrollTop > 2, down = b.scrollTop + b.clientHeight < b.scrollHeight - 2;
    b.className = 'scroll' + (up ? ' up' : '') + (down ? ' down' : '');
  }
  // 營業中螢幕不要自己變暗鎖住（iPadOS 16.4 以上支援）
  var lock = null, asking = false, everLocked = false;
  function awake() {
    try {
      if (lock || asking || document.hidden || !navigator.wakeLock) return;
      asking = true;
      navigator.wakeLock.request('screen').then(function (l) { asking = false; lock = l; everLocked = true; l.addEventListener('release', function () { lock = null; }); }, function () { asking = false; });
    } catch (e) { asking = false; }
  }
  function reveal() {
    var box = $('lines'), row = box.children[selected];
    if (selected < 0 || !row) return;
    var b = box.getBoundingClientRect(), r = row.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop -= b.top - r.top;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
    shade();
  }
  function setQty(n) { if (cart[selected]) { cart[selected].qty = n; render(); } }
  function step(i, delta) {
    cart[i].qty += delta;
    if (cart[i].qty < 1) { cart.splice(i, 1); selected = -1; render(); } else select(i);
  }
  // 每按一次切換一份，與原版、Godot 版相同
  function toggleEgg(i) {
    var line = cart[i], egg = !line.egg, unit = line.unit + (egg ? EGG : -EGG);
    for (var k = 0; k < cart.length; k++) {
      if (k !== i && cart[k].id === line.id && cart[k].egg === egg && cart[k].unit === unit) {
        cart[k].qty++;
        line.qty--;
        if (line.qty < 1) { cart.splice(i, 1); if (k > i) k--; }
        select(k);
        return;
      }
    }
    // 沒有可合併的那一行：留在原位，不跳到清單最下面
    if (line.qty === 1) { line.egg = egg; line.unit = unit; select(i); return; }
    line.qty--;
    cart.splice(i + 1, 0, { id: line.id, name: line.name, egg: egg, qty: 1, unit: unit });
    select(i + 1);
  }
  function reset() { cart = []; selected = -1; dining = '外帶'; cash = ''; pay = '現金'; editing = null; pendingUid = ''; render(); }

  // 快速收現：合計超過 100 時，第一顆改成「往上湊整百」，例如 $245 → 收 $300
  var quickNow = QUICK.slice();
  function quickAmounts(sum) {
    var a = QUICK.slice(), up = Math.ceil(sum / 100) * 100;
    if (sum > 100 && a.indexOf(up) < 0) a[0] = up;
    return a;
  }

  /* ---------- 訂單畫面 ---------- */
  function render() {
    var box = $('lines'), keep = box.scrollTop, sum = total(), counts = {};
    empty(box);
    if (!cart.length) add(box, el('div', 'empty', editing ? '這筆訂單目前沒有餐點。' : '點左側或上方餐點加入。'));
    cart.forEach(function (line, i) {
      counts[line.id] = (counts[line.id] || 0) + line.qty;
      var row = el('div', 'line' + (i === selected ? ' sel' : ''));
      var name = btn('', 'line-name', function () { select(i); });
      add(name, el('b', '', label(line)), el('i', '', '$' + line.unit * line.qty));
      add(row, name);
      if (line.id && byId[line.id] && byId[line.id].canAddEgg) {
        add(row, btn(line.egg ? '去蛋' : '＋蛋 $' + EGG, 'egg' + (line.egg ? ' on' : ''), function () { toggleEgg(i); }));
      }
      var minus = btn('−', 'step', function () { step(i, -1); }), plus = btn('＋', 'step', function () { step(i, 1); });
      minus.setAttribute('aria-label', label(line) + ' 減一份');
      plus.setAttribute('aria-label', label(line) + ' 加一份');
      add(row, minus, el('span', 'num', String(line.qty)), plus);
      add(box, row);
    });
    box.scrollTop = keep;
    var pieces = 0;
    cart.forEach(function (l) { pieces += l.qty; });
    $('order-count').textContent = '共 ' + pieces + ' 份';
    $('order-count').hidden = !pieces;
    shade();
    var current = cart[selected];
    $('qty-caption').textContent = current ? '份數：' + label(current) + ' ×' + current.qty : '先點餐點，再按份數';
    qtyKeys.forEach(function (b, i) {
      b.disabled = !current;
      b.className = current && current.qty === i + 1 ? 'on' : '';
    });
    menu.forEach(function (m) {
      var n = counts[m.id] || 0, c = cards[m.id];
      c.count.textContent = '×' + n;
      c.count.hidden = !n;
      c.card.className = c.base + (n ? ' has' : '') + (current && current.id === m.id ? ' sel' : '') + (soldOut(m.id) ? ' out' : '');
    });
    $('total').textContent = '$' + sum;
    $('order-title').textContent = editing ? '修改 ' + pad(editing.queue) + ' 號' : '本筆訂單';
    $('order-head').className = editing ? 'editing' : '';
    $('order-side').className = editing ? 'editing' : '';
    $('clear').textContent = editing ? '取消修改' : '清空';
    $('clear').disabled = !cart.length && !editing;
    var d = $('dining').children;
    for (var i = 0; i < d.length; i++) {
      var on = d[i].getAttribute('data-dining') === dining;
      d[i].className = on ? 'on' : '';
      d[i].setAttribute('aria-pressed', String(on));
    }
    var c = $('cash');
    empty(c);
    if (pay !== '現金') add(c, document.createTextNode(pay), el('br'), document.createTextNode('免找零'));
    else if (cash === '') c.textContent = '輸入現金';
    else if (owes() !== null) add(c, document.createTextNode('已收 $' + editing.paid), el('br'), document.createTextNode(owes() > 0 ? '補收 $' + owes() : owes() < 0 ? '退還 $' + -owes() : '不用補'));
    else {
      var diff = +cash - sum;
      add(c, document.createTextNode('收現 $' + cash), el('br'), document.createTextNode(diff >= 0 ? '找零 $' + diff : '尚差 $' + -diff));
    }
    $('checkout').disabled = !cart.length || saving;
    var q = $('quick').children;
    quickNow = quickAmounts(sum);
    for (i = 0; i < q.length; i++) {
      if (i < quickNow.length) q[i].textContent = '收 $' + quickNow[i];
      q[i].disabled = !cart.length || saving || (i < quickNow.length && quickNow[i] < sum);
    }
    $('checkout').textContent = editing ? '儲存修改' : '結帳';
    saveDraft();
  }

  /* ---------- 浮窗 ---------- */
  var returnFocus = null;
  function dialog(title, wide) {
    var layer = $('layer');
    if (layer.hidden) returnFocus = document.activeElement;
    empty(layer);
    var box = el('div', 'dialog' + (wide ? ' wide' : '')), head = el('div', 'dialog-head'), body = el('div', 'dialog-body scroll'), foot = el('div', 'dialog-foot');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', title);
    var x = btn('關閉', 'plain', close);
    add(head, el('h2', '', title), x);
    add(layer, add(box, head, body, foot));
    layer.hidden = false;
    $('app').setAttribute('aria-hidden', 'true');
    x.focus();
    return { body: body, foot: foot, head: head };
  }
  function close() {
    $('layer').hidden = true;
    empty($('layer'));
    $('app').removeAttribute('aria-hidden');
    if (returnFocus && returnFocus.focus && document.body.contains(returnFocus)) returnFocus.focus();
  }
  function notice(title, text) {
    var d = dialog(title);
    add(d.body, el('p', 'note', text));
    add(d.foot, add(el('div', 'row'), btn('確定', 'primary', close)));
  }
  // back：按「返回」時回到原本那個視窗，而不是整個關掉
  function confirm(title, text, yes, fn, back) {
    var d = dialog(title);
    if (text) add(d.body, el('p', 'note', text));
    add(d.foot, add(el('div', 'row'), btn('返回', '', back || close), btn(yes, 'primary', function () { close(); fn(); })));
  }
  function storageError() {
    notice('訂單沒有儲存', '瀏覽器無法寫入紀錄，餐點仍保留在明細中。請確認不是無痕視窗、裝置還有儲存空間，再按一次結帳。');
  }

  /* ---------- 現金與結帳 ---------- */
  function cashDialog() {
    var d = dialog('輸入現金'), money = el('div', 'money'), vals = [], ways = el('div', 'row pay-ways');
    ['現金'].concat(PAYS).forEach(function (w) {
      var b = btn(w, '', function () { pay = w; if (w !== '現金') cash = ''; touched(); show(); });
      b.setAttribute('data-pay', w);
      add(ways, b);
    });
    ['合計', '收現', '找零'].forEach(function (t, i) {
      var cell = el('div', i === 2 ? 'change' : '', ''), name = el('span', '', t), b = el('b');
      vals.push({ name: name, b: b });
      add(money, add(cell, name, b));
    });
    function show() {
      var t = total(), paid = cash === '' || pay !== '現金' ? t : +cash, diff = paid - t, due = owes();
      for (var w = 0; w < ways.children.length; w++) ways.children[w].className = ways.children[w].getAttribute('data-pay') === pay ? 'on' : '';
      vals[0].b.textContent = '$' + t;
      vals[1].name.textContent = pay === '現金' ? '收現' : '付款';
      vals[1].b.textContent = pay !== '現金' ? pay : cash === '' ? '—' : '$' + cash;
      vals[2].name.textContent = diff >= 0 ? '找零' : '尚差';
      vals[2].b.textContent = '$' + Math.abs(diff);
      // 修改舊單、還沒重新輸入現金：跟訂單區一樣顯示已收與補收／退還
      if (due !== null) {
        vals[1].name.textContent = '已收';
        vals[1].b.textContent = '$' + editing.paid;
        vals[2].name.textContent = due >= 0 ? '補收' : '退還';
        vals[2].b.textContent = '$' + Math.abs(due);
      }
      render();
    }
    var quick = el('div', 'row');
    function touched() { if (editing) editing.cashSet = true; }
    add(quick, btn('剛好', '', function () { pay = '現金'; cash = String(total()); touched(); show(); }));
    [100, 500, 1000].forEach(function (n) { add(quick, btn('$' + n, '', function () { pay = '現金'; cash = String(n); touched(); show(); })); });
    var keys = el('div', 'pad');
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '清除', '0', '⌫'].forEach(function (k) {
      add(keys, add(el('div'), btn(k, '', function () {
        pay = '現金';
        touched();
        if (k === '清除') cash = '';
        else if (k === '⌫') cash = cash.slice(0, -1);
        else if (cash.length < 6) cash = String(+(cash + k));
        show();
      })));
    });
    add(d.body, ways, money, quick, keys);
    var go = btn(editing ? '儲存修改' : '結帳', 'primary', function () { close(); checkout(); });
    go.disabled = !cart.length;
    add(d.foot, add(el('div', 'row'), btn('返回', '', close), go));
    show();
  }

  function checkout() {
    if (!cart.length || saving) return;
    var sum = total(), paid = cash === '' || pay !== '現金' ? sum : +cash;
    // 修改舊單時加了餐點：沒有重新輸入現金就當作補收到剛好，不擋下來
    if (owes() !== null) paid = owes() === 0 ? Math.max(paid, sum) : sum;
    else if (paid < sum && editing && !editing.cashSet) paid = sum;
    if (paid < sum) { notice('現金不足', '尚差 $' + (sum - paid) + '，請確認收現金額。'); return; }
    var body = { items: JSON.parse(JSON.stringify(cart)), dining: dining, total: sum, cash: paid, pay: pay };
    if (editing && editing.was) {
      var now = {};
      cart.forEach(function (l) { now[lineKey(l)] = (now[lineKey(l)] || 0) + l.qty; });
      Object.keys(now).forEach(function (k) { if (now[k] > (editing.was[k] || 0)) body.unserve = true; });
    }
    saving = true;
    if (!editing && !pendingUid) pendingUid = Store.newUid();
    render();
    function done(err, order) {
      saving = false;
      if (err || !order) { render(); storageError(); return; }
      var edited = !!editing;
      reset();
      refreshPickup();
      receipt(order, edited ? '已儲存修改' : '結帳完成');
    }
    if (editing) Store.update(editing.uid, body, done); else Store.create(pendingUid, body, done);
  }

  // 收整張鈔票直接結帳，少開一次現金視窗
  function quickPay(n) {
    if (!cart.length || saving || n < total()) return;
    pay = '現金';
    cash = String(n);
    if (editing) editing.cashSet = true;
    checkout();
  }
  // LINE Pay、街口等：選了就直接結帳，金額＝合計
  function payDialog() {
    if (!cart.length || saving) return;
    var d = dialog('行動支付　合計 $' + total()), ways = el('div', 'pay-pick');
    PAYS.forEach(function (w) {
      add(ways, add(el('div'), btn(w, '', function () { close(); pay = w; cash = ''; checkout(); })));
    });
    add(d.body, el('p', 'note small', '確認客人付款成功後再按，會直接結帳。'), ways);
    add(d.foot, add(el('div', 'row'), btn('返回', '', close)));
  }
  function payOf(o) { return o.pay || '現金'; }
  // 修改舊單、還沒重新輸入現金時：以原本實收的金額（原合計）算要補收或退還多少；其他情況回傳 null
  function owes() {
    if (!editing || editing.cashSet || pay !== '現金' || typeof editing.paid !== 'number') return null;
    return total() - editing.paid;
  }
  function lineKey(l) { return l.id + '|' + l.name + '|' + (l.egg ? 1 : 0); }

  function itemRows(order) {
    var rows = el('div', 'rows');
    order.items.forEach(function (it) {
      add(rows, add(el('div'), el('span', '', label(it)), el('span', '', '× ' + it.qty), el('span', '', '$' + it.unit * it.qty)));
    });
    return rows;
  }
  function receipt(order, title, fromHistory) {
    var d = dialog(title), off = !!order.voided;
    add(d.body, add(el('div', 'ticket' + (off ? ' void' : '')), document.createTextNode(off ? '已作廢' : '取餐號'), el('b', '', pad(order.queue) + ' 號'), document.createTextNode(order.dining)),
      el('p', 'note small', order.date + ' ' + order.time + (order.edited ? '　修改於 ' + order.edited : '') + (off ? '　作廢於 ' + order.voided : '') + (order.source !== 'v3' ? '　來自' + (SOURCE[order.source] || order.source) : '')), itemRows(order));
    var money = el('div', 'money'), cells = payOf(order) === '現金' ?
      [['合計', '$' + order.total], ['收現', '$' + order.cash], [order.change < 0 ? '尚差' : '找零', '$' + Math.abs(order.change)]] :
      [['合計', '$' + order.total], ['付款', payOf(order)]];
    cells.forEach(function (m, i) {
      add(money, add(el('div', i === 2 ? 'change' : ''), document.createTextNode(m[0]), el('b', '', m[1])));
    });
    add(d.foot, money);
    var tools = el('div', 'row'), row = el('div', 'row');
    function again() { receipt(order, title, fromHistory); }
    if (off) add(tools, btn('恢復訂單', '', function () { setVoid(order, false, fromHistory); }));
    else add(tools, btn('修改訂單', '', function () { requestEdit(order, again); }), btn('作廢', 'danger', function () { setVoid(order, true, fromHistory, again); }), btn('列印收據', '', function () { print(order); }));
    if (fromHistory) add(row, btn('回紀錄', '', function () { history(); }));
    add(row, btn('完成', 'primary', close));
    add(d.foot, tools, row);
  }
  function setVoid(order, on, fromHistory, back) {
    function go() {
      Store.setVoid(order.uid, on, function (err, fresh) {
        if (err || !fresh) { notice('沒有儲存', '請重新整理頁面後再試。'); return; }
        if (on && editing && editing.uid === fresh.uid) reset();
        refreshPickup();
        receipt(fresh, on ? '已作廢' : '已恢復', fromHistory);
      });
    }
    if (on) confirm('作廢 ' + pad(order.queue) + ' 號？', '這筆不再算進營收與銷售統計，取餐號也不會再給別人。之後可以在購買紀錄裡恢復。', '作廢這筆', go, back);
    else go();
  }
  function print(order) {
    var p = $('print');
    empty(p);
    add(p, el('h1', '', '五結大腸麵線'), el('p', '', '電話 ' + PHONE), el('h2', '', order.dining + ' ' + pad(order.queue) + ' 號'), el('p', '', order.date + ' ' + order.time));
    order.items.forEach(function (it) { add(p, add(el('div'), el('span', '', label(it) + ' ×' + it.qty), el('span', '', '$' + it.unit * it.qty))); });
    add(p, el('h1', '', '合計 $' + order.total), el('p', '', payOf(order) === '現金' ? '收現 $' + order.cash + '　找零 $' + order.change : '付款 ' + payOf(order)), el('p', '', '謝謝光臨'));
    window.print();
  }

  /* ---------- 購買紀錄 ---------- */
  var view = { date: '', search: '', limit: PAGE };
  function live(list) { return list.filter(function (o) { return !o.voided; }); }
  function sumOf(list) { var t = 0; live(list).forEach(function (o) { t += o.total; }); return t; }
  function dayLine(list) {
    var n = live(list).length, off = list.length - n;
    return n + ' 筆　營收 $' + sumOf(list) + (off ? '　作廢 ' + off + ' 筆' : '');
  }
  // 12/12（六）
  function dayName(day) {
    var p = day.split('-'), w = new Date(+p[0], +p[1] - 1, +p[2]).getDay();
    return +p[1] + '/' + +p[2] + '（' + '日一二三四五六'.charAt(w) + '）';
  }
  // 營業額大字＋筆數與付款方式
  function daySummary(box, list, title) {
    empty(box);
    var byPay = {}, parts = [];
    live(list).forEach(function (o) { var w = payOf(o); byPay[w] = (byPay[w] || 0) + o.total; });
    ['現金'].concat(PAYS).forEach(function (w) { if (byPay[w] !== undefined) parts.push(w + ' $' + byPay[w]); });
    var off = list.length - live(list).length;
    add(box, add(el('div', 'day-top'), el('span', 'day-title', title + ' 營業額'), el('b', 'day-total', '$' + sumOf(list))),
      el('div', 'day-sub', live(list).length + ' 筆' + (off ? '　作廢 ' + off + ' 筆' : '') + (parts.length ? '　' + parts.join('・') : '')));
  }
  function history(fresh) {
    var today = Store.now().date;
    if (fresh) view = { date: today, search: '', limit: PAGE };
    var d = dialog('購買紀錄', true), top = el('div', 'today', '讀取中…'), tools = el('div', 'row'), list = el('div');
    var pick = el('select'), find = el('input');
    pick.setAttribute('aria-label', '日期');
    find.type = 'tel';
    find.placeholder = '輸入單號';
    find.setAttribute('aria-label', '單號');
    find.value = view.search;
    add(tools, pick, find);
    d.head.parentNode.insertBefore(top, d.body);
    d.head.parentNode.insertBefore(tools, d.body);
    add(d.body, list);
    var orders = [];
    function draw() {
      empty(list);
      var key = view.search.replace(/\D/g, ''), hits = orders.filter(function (o) { return !key || o.queue === +key; });
      if (!hits.length) add(list, el('div', 'empty', key ? '這個日期沒有 ' + pad(key) + ' 號。' : '沒有購買紀錄。'));
      // 全部日期：每一天前面加一列，寫那天的筆數與營業額
      var perDay = {}, lastDay = '';
      if (!view.date) orders.forEach(function (o) { (perDay[o.date] || (perDay[o.date] = [])).push(o); });
      hits.slice(0, view.limit).forEach(function (o) {
        if (!view.date && o.date !== lastDay) {
          lastDay = o.date;
          var dl = perDay[o.date] || [];
          add(list, add(el('div', 'day-head'), el('span', '', (o.date === today ? '今日 ' : '') + (o.date ? dayName(o.date) : '日期不明')), el('span', '', live(dl).length + ' 筆'), el('b', '', '$' + sumOf(dl))));
        }
        var row = el('div', 'hist' + (o.voided ? ' void' : '')), open = btn('', 'open', function () { receipt(o, '訂單明細', true); });
        add(open, el('b', '', pad(o.queue) + ' 號'), document.createTextNode(o.voided ? '已作廢' : o.dining + (o.pay ? '・' + o.pay : '')), el('em', '', '$' + o.total),
          el('small', '', (view.date ? '' : o.date + ' ') + o.time + '　' + o.items.map(function (it) { return label(it) + '×' + it.qty; }).join('、')));
        add(list, add(row, open));
        if (!o.voided) add(row, btn('修改', 'fix', function () { requestEdit(o, function () { history(); }); }));
      });
      if (hits.length > view.limit) add(list, btn('顯示更多', '', function () { view.limit += PAGE; draw(); }));
    }
    function load() {
      Store.list(view.date, function (err, out) {
        if (err) { top.textContent = '讀不到購買紀錄，請重新整理頁面。'; return; }
        orders = out;
        daySummary(top, out, !view.date ? '全部日期' : view.date === today ? '今日 ' + dayName(today) : dayName(view.date));
        draw();
      });
    }
    pick.addEventListener('change', function () { view.date = pick.value; view.limit = PAGE; load(); });
    find.addEventListener('input', function () { view.search = find.value; draw(); });
    Store.dates(function (err, dates) {
      dates = dates || [];
      if (dates.indexOf(today) < 0) dates.unshift(today);
      dates.forEach(function (day) { add(pick, option(day, day === today ? '今日 ' + day : day)); });
      add(pick, option('', '全部日期'));
      pick.value = view.date;
      load();
    });
    add(d.foot, add(el('div', 'row'), btn('銷售統計', '', report), btn('匯出 CSV', '', function () {
      var day = view.date;
      if (!orders.length) { notice('沒有資料', '這個日期沒有購買紀錄。'); return; }
      download('五結營業紀錄-' + (day || '全部') + '.csv', Legacy.csv(orders), 'text/csv;charset=utf-8');
    }), btn('備份／舊紀錄', '', transfer), btn('菜單設定', '', settingsDialog)));
  }

  function settingsDialog() {
    var d = dialog('菜單設定', true), list = el('div');
    add(d.body, el('p', 'note small', '價格改了之後新點的餐點照新價；已結帳的訂單不變。售完到隔天自動恢復。設定只存在這台裝置。'), list);
    function draw() {
      empty(list);
      menu.forEach(function (m) {
        var out = soldOut(m.id), row = el('div', 'set' + (out ? ' out' : ''));
        row.setAttribute('data-id', m.id);
        add(row, el('span', 'set-name', m.name + (m.price !== m.base ? '（原價 $' + m.base + '）' : '')),
          btn('−5', 'step', function () { setPrice(m, m.price - 5); draw(); }),
          el('b', 'set-price', '$' + m.price),
          btn('＋5', 'step', function () { setPrice(m, m.price + 5); draw(); }),
          btn(out ? '售完' : '供應中', 'sold' + (out ? ' on' : ''), function () { setOut(m, !out); draw(); }));
        add(list, row);
      });
    }
    draw();
    add(d.foot, add(el('div', 'row'),
      btn('恢復原價', '', function () { confirm('全部恢復原價？', '', '恢復原價', function () { menu.forEach(function (m) { m.price = m.base; }); settings.prices = {}; settings.was = {}; saveSettings(); paintMenu(); settingsDialog(); }, settingsDialog); }),
      btn('全部供應', '', function () { settings.out = {}; saveSettings(); paintMenu(); draw(); }),
      btn('完成', 'primary', close)));
  }

  /* ---------- 出餐與叫號：新版結帳的訂單先進「待出餐」，做好按完成 ---------- */
  function waiting(o) { return o.served === '' && !o.voided; }
  function refreshPickup() {
    Store.list(Store.now().date, function (err, list) {
      if (err) return;
      var n = list.filter(waiting).length, b = $('pickup-open');
      b.textContent = n ? '待出餐 ' + n : '出餐';
      b.className = 'top-btn' + (n ? ' hot' : '');
    });
  }
  function call(o) {
    if (!Voice.say(o.queue + '號，請取餐')) notice('沒有語音', '這台裝置的瀏覽器不支援朗讀，請直接喊號。');
  }
  // 等了幾分鐘；超過 SLOW 分變黃、超過 LATE 分變紅
  var SLOW = 8, LATE = 15;
  function waited(time) {
    var n = Store.now().time;
    return (+n.slice(0, 2) * 60 + +n.slice(3, 5)) - (+time.slice(0, 2) * 60 + +time.slice(3, 5));
  }
  function items(o) { return o.items.map(function (it) { return label(it) + '×' + it.qty; }).join('、') + '　$' + o.total; }
  function pickup() {
    var d = dialog('出餐與叫號', true), box = el('div');
    add(d.body, box);
    function serve(o, on) {
      Store.setServed(o.uid, on, function (err) {
        if (err) { notice('沒有儲存', '請重新整理頁面後再試。'); return; }
        refreshPickup();
        draw();
      });
    }
    function draw() {
      Store.list(Store.now().date, function (err, list) {
        empty(box);
        if (err) { add(box, el('div', 'empty', '讀不到訂單，請重新整理頁面。')); return; }
        var wait = list.filter(waiting).reverse(), done = list.filter(function (o) { return o.served && !o.voided && o.source === 'v3'; }).sort(function (a, b) { return a.served < b.served ? 1 : a.served > b.served ? -1 : 0; }).slice(0, 8);
        add(box, el('h3', 'sub', '待出餐 ' + wait.length + ' 筆'));
        if (!wait.length) add(box, el('div', 'empty', '目前沒有待出餐的訂單。'));
        wait.forEach(function (o) {
          var m = waited(o.requeued || o.time), row = el('div', 'pick' + (m >= LATE ? ' late' : m >= SLOW ? ' slow' : ''));
          row.setAttribute('data-uid', o.uid);
          add(row, add(el('div', 'pick-main'), add(el('div', 'pick-top'), el('b', '', pad(o.queue)), document.createTextNode(o.dining + '　' + o.time.slice(0, 5)), el('span', 'pick-wait', m > 0 ? '等 ' + m + ' 分' : '剛點')),
            el('div', 'pick-items', items(o))),
            btn('修改', 'fix', function () { requestEdit(o, pickup); }), btn('叫號', 'call', function () { call(o); }), btn('出餐完成', 'primary', function () { serve(o, true); }));
          add(box, row);
        });
        if (done.length) {
          add(box, el('h3', 'sub', '剛出餐'));
          done.forEach(function (o) {
            var row = el('div', 'pick done');
            add(row, add(el('div', 'pick-main'), add(el('div', 'pick-top'), el('b', '', pad(o.queue)), document.createTextNode(o.dining + '　出餐 ' + o.served.slice(0, 5))),
              el('div', 'pick-items', items(o))),
              btn('修改', 'fix', function () { requestEdit(o, pickup); }), btn('再叫一次', 'call', function () { call(o); }), btn('退回', '', function () { serve(o, false); }));
            add(box, row);
          });
        }
      });
    }
    draw();
    // 開著的時候每 30 秒更新等待分鐘數
    var tick = setInterval(function () { if (document.body.contains(box)) draw(); else clearInterval(tick); }, 30000);
  }
  function option(value, text) { var o = el('option', '', text); o.value = value; return o; }

  function report() {
    var day = view.date;
    Store.list(day, function (err, list) {
      if (err) { notice('讀取失敗', '請重新整理頁面。'); return; }
      var d = dialog('銷售統計'), count = {}, eggs = 0;
      live(list).forEach(function (o) { o.items.forEach(function (it) { count[it.name] = (count[it.name] || 0) + it.qty; if (it.egg) eggs += it.qty; }); });
      add(d.body, el('div', 'today', (day || '全部日期') + '　' + dayLine(list)));
      var rows = el('div', 'rows');
      Object.keys(count).sort(function (a, b) { return count[b] - count[a]; }).forEach(function (n) { add(rows, add(el('div'), el('span', '', n), el('span', '', count[n] + ' 份'))); });
      if (eggs) add(rows, add(el('div'), el('span', '', '加蛋'), el('span', '', eggs + ' 份')));
      // 付款方式分開算，收工對錢櫃只看現金
      var byPay = {}, ways = el('div', 'rows');
      live(list).forEach(function (o) { var w = payOf(o); byPay[w] = (byPay[w] || 0) + o.total; });
      ['現金'].concat(PAYS).forEach(function (w) {
        if (byPay[w] !== undefined) add(ways, add(el('div'), el('span', '', w), el('span', '', '$' + byPay[w])));
      });
      // 內用／外帶與各時段：看什麼時候最忙、外帶袋要備多少
      var byDining = {}, byHour = {}, dine = el('div', 'rows'), hours = el('div', 'rows');
      live(list).forEach(function (o) {
        var h = /^\d\d:/.test(o.time || '') ? o.time.slice(0, 2) + ' 點' : '時間不明', a = byDining[o.dining] || (byDining[o.dining] = { n: 0, t: 0 }), b = byHour[h] || (byHour[h] = { n: 0, t: 0 });
        a.n++; a.t += o.total; b.n++; b.t += o.total;
      });
      ['外帶', '內用'].forEach(function (k) {
        if (byDining[k]) add(dine, add(el('div'), el('span', '', k), el('span', '', byDining[k].n + ' 筆'), el('span', '', '$' + byDining[k].t)));
      });
      Object.keys(byHour).sort().forEach(function (h) {
        add(hours, add(el('div'), el('span', '', h), el('span', '', byHour[h].n + ' 筆'), el('span', '', '$' + byHour[h].t)));
      });
      add(d.body, el('h3', 'sub', '付款方式'), ways, el('h3', 'sub', '內用／外帶'), dine, el('h3', 'sub', '各時段'), hours, el('h3', 'sub', '品項份數'), rows);
      add(d.foot, add(el('div', 'row'), btn('回紀錄', '', function () { history(); }), btn('完成', 'primary', close)));
    });
  }

  function requestEdit(order, back) {
    // 以資料庫目前內容為準
    Store.get(order.uid, function (err, fresh) {
      if (err || !fresh) { notice('讀取失敗', '找不到這筆訂單，請重新整理頁面。'); return; }
      if (fresh.voided) { notice('已作廢', pad(fresh.queue) + ' 號已作廢。要修改請先在明細裡按「恢復訂單」。'); return; }
      var lines = 0;
      fresh.items.forEach(function (it) { lines += it.unit * it.qty; });
      function load() {
        if (cart.length || editing) confirm('載入 ' + pad(fresh.queue) + ' 號？', '目前還沒結帳的明細會被取代。', '載入這筆', function () { edit(fresh); }, back);
        else { close(); edit(fresh); }
      }
      // 舊版匯入的單沒有記單價，是用現在的價錢估的
      if (lines !== fresh.total) confirm('這筆是舊紀錄', '品項單價是估算的。修改並儲存後，合計會從 $' + fresh.total + ' 重新算成 $' + lines + '（再加上你改動的部分）。', '照樣修改', load, back);
      else load();
    });
  }
  function edit(order) {
    cart = JSON.parse(JSON.stringify(order.items));
    selected = -1;
    dining = order.dining;
    cash = String(order.cash);
    pay = payOf(order);
    if (pay !== '現金') cash = '';
    editing = { uid: order.uid, queue: order.queue, cashSet: false, was: {}, paid: pay === '現金' ? order.total : null };
    order.items.forEach(function (it) { editing.was[lineKey(it)] = (editing.was[lineKey(it)] || 0) + it.qty; });
    pendingUid = '';
    render();
  }

  /* ---------- 備份與舊紀錄 ---------- */
  function transfer() {
    var d = dialog('備份與舊紀錄');
    add(d.body, el('p', 'note', '同一台裝置、同一個瀏覽器用過的舊版，可以直接找出紀錄匯入。舊版的資料只會被讀取，不會更動；重複匯入會自動略過。'));
    var found = el('p', 'note small', '正在找舊版紀錄…'), go = btn('匯入找到的舊紀錄', 'primary');
    go.disabled = true;
    add(d.body, found, add(el('div', 'row'), go));
    Legacy.scan(menu, function (r) {
      var all = r.v1.concat(r.v2, r.godot);
      found.textContent = '原版 ' + r.v1.length + ' 筆、HTML 第二版 ' + r.v2.length + ' 筆、Godot 版 ' + r.godot.length + ' 筆';
      go.disabled = !all.length;
      go.addEventListener('click', function () { runImport(all); });
    });
    add(d.body, el('p', 'note', '換裝置時：在舊裝置存備份檔，再到新裝置選檔匯入。也能讀第二版與 Godot 版匯出的 CSV。'));
    var file = el('input');
    file.type = 'file';
    file.accept = '.json,.csv,application/json,text/csv,text/plain';
    file.setAttribute('aria-label', '選擇備份或 CSV');
    file.style.width = '100%';
    file.style.paddingTop = '8px';
    file.addEventListener('change', function () {
      if (!file.files[0]) return;
      var reader = new FileReader();
      reader.onerror = function () { notice('讀取失敗', '無法開啟這個檔案。'); };
      reader.onload = function () {
        var list = null;
        try { list = Legacy.parseFile(String(reader.result), menu); } catch (e) {}
        if (!list || !list.length) { notice('沒有匯入', '檔案裡找不到可辨識的訂單。'); return; }
        runImport(list);
      };
      reader.readAsText(file.files[0]);
    });
    add(d.body, file);
    // 只是狀態說明，不會主動跳提醒
    var info = el('p', 'note small', ''), parts = { v: '', mode: '', keep: '', wake: '' };
    var app = navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    // 主畫面 App 和 Safari 分頁的紀錄是分開存的，標出現在是哪一個
    parts.mode = app ? '目前開啟方式：主畫面 App' : '目前開啟方式：Safari 分頁';
    function paint() { info.textContent = [parts.v, parts.mode, parts.keep, parts.wake].filter(function (x) { return x; }).join('　｜　'); }
    parts.wake = everLocked ? '螢幕常亮：已開啟' : navigator.wakeLock ? '' : '這台無法自動保持螢幕開啟，請到 設定＞螢幕顯示與亮度＞自動鎖定 選「永不」';
    try {
      if (window.caches && caches.keys) caches.keys().then(function (keys) {
        var top = 0;
        keys.forEach(function (k) { if (k.indexOf('wujie-v3-') === 0) top = Math.max(top, +k.slice(9) || 0); });
        if (top) { parts.v = '版本 ' + top; paint(); }
      }, function () {});
      if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then(function (on) {
        parts.keep = on ? '紀錄保護：已開啟' : '紀錄保護：未開啟（超過一週沒開這個網頁，Safari 可能清掉紀錄）';
        paint();
      }, function () {});
    } catch (e) {}
    paint();
    add(d.body, info);
    add(d.foot, add(el('div', 'row'), btn('回紀錄', '', function () { history(); }), btn('存備份檔', '', saveBackup)));
  }

  /* ---------- 備份提醒：紀錄只在這台裝置，隔天還沒備份就在上方提醒 ---------- */
  function saveBackup() {
    Store.list('', function (err, list) {
      if (err || !list.length) { notice('沒有備份', err ? '讀不到紀錄，請重新整理頁面。' : '目前沒有購買紀錄。'); return; }
      var now = Store.now();
      download('五結點餐備份-' + now.date + '.json', JSON.stringify({ app: 'wujie-pos-v3', version: 1, orders: list }), 'application/json');
      notice('已存備份檔', '共 ' + list.length + ' 筆。iPad 會存到「檔案」App 的「下載項目」，建議放在 iCloud 雲碟；換裝置或資料不見時，在「備份／舊紀錄」選這個檔案匯入。');
    });
  }
  function runImport(list) {
    Store.importAll(list, function (err, r) {
      if (err) { notice('匯入失敗', '紀錄沒有寫入，請確認儲存空間後再試。'); return; }
      view = { date: '', search: '', limit: PAGE };
      notice('匯入完成', '新增 ' + r.added + ' 筆，略過已有的 ' + r.skipped + ' 筆。');
    });
  }
  function download(name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type })), a = el('a');
    a.href = url;
    if ('download' in a) a.download = name; else a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  /* ---------- 新版：離線快取換新後，閒置時自動重新載入，不必手動重整好幾次 ---------- */
  function registerWorker() {
    var sw = navigator.serviceWorker, had = !!sw.controller, pending = false;
    function idle() { return !cart.length && !editing && !saving && $('layer').hidden; }
    function apply() { if (pending && idle()) location.reload(); }
    sw.addEventListener('controllerchange', function () {
      if (!had) return; // 第一次安裝，頁面本來就是最新的
      pending = true;
      $('update-ready').hidden = false;
      apply();
    });
    $('update-ready').addEventListener('click', function () { location.reload(); });
    // 結完帳、關掉視窗時再看一次
    document.addEventListener('click', function () { setTimeout(apply, 0); }, true);
    sw.register('sw.js').then(function (reg) {
      document.addEventListener('visibilitychange', function () { if (!document.hidden) try { reg.update(); } catch (e) {} });
      setInterval(function () { try { reg.update(); } catch (e) {} }, 30 * 60000);
    }, function () {});
  }

  /* ---------- 啟動 ---------- */
  function fit() { $('app').style.height = window.innerHeight + 'px'; reveal(); }
  function start() {
    menu.forEach(function (m) { byId[m.id] = m; });
    loadSettings();
    buildMenu();
    paintMenu();
    loadDraft();
    render();
    refreshPickup();
    $('pickup-open').addEventListener('click', pickup);
    // 跨日、或另一個分頁結帳後，出餐數字要跟著變
    setInterval(function () { refreshPickup(); paintMenu(); }, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { refreshPickup(); paintMenu(); } });
    $('lines').addEventListener('scroll', shade);
    // 需要先有一次觸控才能要求不鎖螢幕
    document.addEventListener('click', awake, true);
    document.addEventListener('visibilitychange', awake);
    awake();
    fit();
    Voice.preload(menu.map(function (m) { return m.id; }));
    window.addEventListener('resize', fit);
    window.addEventListener('orientationchange', function () { setTimeout(fit, 300); });
    $('history-open').addEventListener('click', function () { history(true); });
    $('cash').addEventListener('click', cashDialog);
    $('checkout').addEventListener('click', checkout);
    QUICK.forEach(function (n, k) { add($('quick'), btn('收 $' + n, '', function () { quickPay(quickNow[k]); })); });
    add($('quick'), btn('行動支付', 'mobile-pay', payDialog));
    render();
    $('clear').addEventListener('click', function () {
      if (editing) confirm('取消修改？', '原訂單會維持不變。', '取消修改', reset);
      else confirm('清空目前明細？', '', '清空', reset);
    });
    for (var i = 0; i < 2; i++) (function (b) {
      b.addEventListener('click', function () { dining = b.getAttribute('data-dining'); render(); });
    }($('dining').children[i]));
    var v = $('voice-toggle'), blocked = false;
    Voice.onstate = function (on, isBlocked) {
      blocked = isBlocked;
      v.textContent = isBlocked ? '重試語音' : on ? '語音 開' : '語音 關';
      v.className = 'top-btn' + (isBlocked ? ' warn' : '');
      v.setAttribute('aria-pressed', String(on));
    };
    Voice.onstate(Voice.enabled(), false);
    v.addEventListener('click', function () { if (blocked) Voice.retry(); else Voice.set(!Voice.enabled()); });
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Escape' || e.keyCode === 27) && !$('layer').hidden) close();
    });
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(null, function () {}); } catch (e) {}
    if ('serviceWorker' in navigator && location.protocol === 'https:') registerWorker();
    document.documentElement.setAttribute('data-ready', '1');
  }
  var xhr = new XMLHttpRequest();
  xhr.open('GET', 'menu.json');
  xhr.onload = function () {
    try { menu = JSON.parse(xhr.responseText); } catch (e) { xhr.onerror(); return; }
    start();
  };
  xhr.onerror = function () { $('lines').textContent = '菜單讀取失敗，請確認網路後重新整理。'; };
  xhr.send();
}());
