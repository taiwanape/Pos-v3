// 舊版紀錄轉換。對舊版資料一律唯讀：不寫入、不刪除、不建立舊版的儲存空間。
(function () {
  'use strict';
  var api = window.Legacy = {};

  function int(v) { var n = parseInt(String(v === undefined || v === null ? '' : v).replace(/[^\d.\-]/g, ''), 10); return isNaN(n) ? 0 : n; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  api.two = two;
  api.pad = function (n) { n = String(n); while (n.length < 3) n = '0' + n; return n; };

  // 2026/12/4、2026-12-04、民國115/12/4 → 2026-12-04
  api.date = function (value) {
    var m = String(value || '').match(/(\d{2,4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (!m) return '';
    var y = +m[1];
    if (y < 1911) y += 1911;
    return y + '-' + two(+m[2]) + '-' + two(+m[3]);
  };
  api.time = function (value) {
    var s = String(value || ''), m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return s;
    var h = +m[1];
    if (/下午|晚上|PM/i.test(s) && h < 12) h += 12;
    if (/上午|凌晨|AM/i.test(s) && h === 12) h = 0;
    return two(h % 24) + ':' + m[2] + ':' + (m[3] || '00');
  };

  function item(src, menu) {
    var name = String(src.name || '').trim();
    var egg = !!src.egg || /[+＋]蛋/.test(name);
    var base = name.replace(/\s*\(?[+＋]蛋\)?\s*$/, '').trim();
    var qty = int(src.qty !== undefined ? src.qty : src.quantity);
    if (qty < 1 || !base) return null;
    var found = null;
    for (var i = 0; i < menu.length; i++) if (menu[i].name === base) found = menu[i];
    var unit = src.unit !== undefined ? int(src.unit)
      : src.subtotal !== undefined ? int(src.subtotal) / qty
      : found ? found.price + (egg ? 10 : 0) : 0;
    return { id: found ? found.id : 0, name: base, egg: egg, qty: qty, unit: unit };
  }

  // 識別碼由來源、單號、日期、時間組成，同一筆重複匯入會被略過。
  api.order = function (o, source, menu) {
    if (!o || typeof o !== 'object' || !o.items || !o.items.length) return null;
    var items = [];
    for (var i = 0; i < o.items.length; i++) {
      var it = item(o.items[i] || {}, menu);
      if (it) items.push(it);
    }
    if (!items.length) return null;
    var date = api.date(o.date), time = api.time(o.time), seq = int(o.seq !== undefined ? o.seq : o.id);
    var total = int(o.total);
    var cash = o.cash !== undefined ? int(o.cash) : o.paid !== undefined ? int(o.paid) : total;
    var out = {
      uid: o.uid ? String(o.uid) : [source, seq, date, time].join('|'),
      source: source, seq: seq, queue: int(o.queue) || seq, date: date, time: time,
      dining: o.dining === '內用' ? '內用' : '外帶', items: items,
      total: total, cash: cash, change: cash - total
    };
    if (o.edited) out.edited = String(o.edited);
    if (o.voided) out.voided = String(o.voided);
    if (o.pay && o.pay !== '現金') out.pay = String(o.pay);
    if (typeof o.served === 'string') out.served = o.served;
    return out;
  };

  function mapAll(list, source, menu) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var o = api.order(list[i], (list[i] && list[i].source) || source, menu);
      if (o) out.push(o);
    }
    return out;
  }

  function fromLocal(key) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v && v.length ? v : []; } catch (e) { return []; }
  }

  function fromGodot(done) {
    var request, settled = false;
    function finish(list) { if (!settled) { settled = true; done(list); } }
    setTimeout(function () { finish([]); }, 4000);
    try { request = indexedDB.open('/userfs'); } catch (e) { finish([]); return; }
    // 沒有 Godot 存檔時中止，避免幫它建出空的資料庫。
    request.onupgradeneeded = function () { request.transaction.abort(); };
    request.onerror = function (e) { if (e.preventDefault) e.preventDefault(); finish([]); };
    request.onblocked = function () { finish([]); };
    request.onsuccess = function () {
      var db = request.result, list = [];
      if (!db.objectStoreNames.contains('FILE_DATA')) { db.close(); finish([]); return; }
      var cursor = db.transaction('FILE_DATA', 'readonly').objectStore('FILE_DATA').openCursor();
      cursor.onerror = function () { db.close(); finish([]); };
      cursor.onsuccess = function () {
        var c = cursor.result;
        if (!c) { db.close(); finish(list); return; }
        if (/wujie-pos-orders\.json$/.test(String(c.key)) && c.value && c.value.contents) {
          try {
            var bytes = new Uint8Array(c.value.contents), s = '';
            for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
            var data = JSON.parse(decodeURIComponent(escape(s)));
            if (data && data.orders) list = list.concat(data.orders);
          } catch (e) {}
        }
        c['continue']();
      };
    };
  }

  api.scan = function (menu, done) {
    var result = { v1: mapAll(fromLocal('wujie_orders'), 'v1', menu), v2: mapAll(fromLocal('wujie_v2_orders'), 'v2', menu), godot: [] };
    fromGodot(function (list) { result.godot = mapAll(list, 'godot', menu); done(result); });
  };

  function csvRows(text) {
    var rows = [], row = [], field = '', quoted = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (quoted) {
        if (ch !== '"') field += ch;
        else if (text.charAt(i + 1) === '"') { field += '"'; i++; }
        else quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (field !== '' || row.length) { row.push(field); rows.push(row); }
        row = [];
        field = '';
      } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function fromCsv(text, menu) {
    var rows = csvRows(text), head = rows.shift() || [], at = {}, out = [], i;
    for (i = 0; i < head.length; i++) at[head[i].trim()] = i;
    if (at['系統單號'] === undefined || at['日期'] === undefined) return null;
    var godot = at['取餐號'] !== undefined;
    function pick(row, names) {
      for (var k = 0; k < names.length; k++) if (at[names[k]] !== undefined) return row[at[names[k]]];
      return undefined;
    }
    for (i = 0; i < rows.length; i++) {
      var r = rows[i], items = [], parts = String(pick(r, ['餐點明細', '餐點']) || '').split(godot ? ' / ' : ' ; ');
      for (var p = 0; p < parts.length; p++) {
        var m = parts[p].match(/^(.*?)\s*[x×]\s*(\d+)(?:\s*@(\d+))?$/);
        if (!m) continue;
        var it = { name: m[1], qty: m[2] };
        if (m[3]) it.unit = m[3];
        items.push(it);
      }
      var o = api.order({
        uid: pick(r, ['識別碼']), id: pick(r, ['系統單號']), queue: pick(r, ['每日單號', '取餐號']),
        date: pick(r, ['日期']), time: pick(r, ['時間']), dining: pick(r, ['內用/外帶', '內用外帶']),
        total: pick(r, ['總金額', '總計']), cash: pick(r, ['收現']), voided: pick(r, ['作廢']), pay: pick(r, ['付款']), items: items
      }, pick(r, ['來源']) || (godot ? 'godot' : 'v2'), menu);
      if (o) out.push(o);
    }
    return out;
  }

  // 接受 v3 備份、Godot 的 wujie-pos-orders.json、舊版 localStorage 陣列、v2／Godot／v3 的 CSV
  api.parseFile = function (text, menu) {
    text = text.replace(/^﻿/, '');
    var data;
    try { data = JSON.parse(text); } catch (e) { return fromCsv(text, menu); }
    if (data && data.orders && data.orders.length !== undefined) return mapAll(data.orders, data.app === 'wujie-pos-v3' ? 'v3' : 'godot', menu);
    if (data && typeof data === 'object' && data.length !== undefined) return mapAll(data, 'v2', menu);
    return null;
  };

  api.csv = function (orders) {
    function cell(v) { v = String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    var out = '﻿每日單號,系統單號,日期,時間,內用/外帶,總金額,收現,找零,付款,作廢,餐點明細,來源,識別碼\r\n';
    for (var i = 0; i < orders.length; i++) {
      var o = orders[i], items = [];
      for (var k = 0; k < o.items.length; k++) {
        var it = o.items[k];
        items.push(it.name + (it.egg ? ' (+蛋)' : '') + ' x' + it.qty + ' @' + it.unit);
      }
      var row = ['#' + api.pad(o.queue), '#' + o.seq, o.date, o.time, o.dining, o.total, o.cash, o.change, o.pay || '現金', o.voided || '', items.join(' ; '), o.source, o.uid];
      for (k = 0; k < row.length; k++) row[k] = cell(row[k]);
      out += row.join(',') + '\r\n';
    }
    return out;
  };
}());
