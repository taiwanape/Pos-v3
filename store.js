// 訂單存 IndexedDB（每筆一列），不受 localStorage 約 5MB 上限影響。
// 取餐號與訂單在同一個交易寫入，開兩個分頁也不會重號。
(function () {
  'use strict';
  var NAME = 'wujie-pos-v3', db = null;
  var api = window.Store = {};

  function open(cb) {
    if (db) { cb(null, db); return; }
    var req, done = false;
    // 舊版 Safari 偶爾開資料庫沒有任何回應：等 5 秒就當失敗，畫面才不會卡住
    var timer = setTimeout(function () { finish(new Error('open-timeout')); }, 5000);
    function finish(err, value) { clearTimeout(timer); if (!done) { done = true; cb(err, value); } }
    try { req = indexedDB.open(NAME, 1); } catch (e) { finish(e); return; }
    req.onupgradeneeded = function () {
      var d = req.result;
      var orders = d.createObjectStore('orders', { keyPath: 'uid' });
      orders.createIndex('date', 'date');
      d.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onerror = function () { finish(req.error || new Error('open')); };
    req.onblocked = function () { finish(new Error('blocked')); };
    req.onsuccess = function () {
      if (done) { try { req.result.close(); } catch (e) {} return; }
      db = req.result;
      var conn = db;
      conn.onclose = function () { if (db === conn) db = null; };
      conn.onversionchange = function () { try { conn.close(); } catch (e) {} if (db === conn) db = null; };
      finish(null, db);
    };
  }

  // iPad 從背景回來時 Safari 可能丟失連線；重開後重試一次。work 必須可重複執行。
  // guard＝單筆的短動作：8 秒沒結果就中止重試，避免結帳一直轉圈
  function run(mode, work, cb, retried, guard) {
    open(function (err, d) {
      if (err) { cb(err); return; }
      var tx, box = {}, ended = false, timer = null;
      function fail(e) {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        if (!retried && !(e && e.name === 'QuotaExceededError')) {
          try { if (db) db.close(); } catch (x) {}
          db = null;
          run(mode, work, cb, true, guard);
        } else cb(e || new Error('tx'));
      }
      try { tx = d.transaction(['orders', 'meta'], mode); } catch (e) { fail(e); return; }
      tx.oncomplete = function () { if (!ended) { ended = true; clearTimeout(timer); cb(null, box.value); } };
      // 中止不了代表已經在寫入：不當作失敗，等它自己回報結果
      if (guard) timer = setTimeout(function () { try { tx.abort(); } catch (x) { return; } fail(new Error('timeout')); }, 8000);
      tx.onabort = function () { fail(tx.error); };
      try { work(tx.objectStore('orders'), tx.objectStore('meta'), box, tx); }
      catch (e) { try { tx.abort(); } catch (x) {} fail(e); }
    });
  }

  api.now = function () {
    var d = new Date(), t = window.Legacy.two;
    return { date: d.getFullYear() + '-' + t(d.getMonth() + 1) + '-' + t(d.getDate()),
      time: t(d.getHours()) + ':' + t(d.getMinutes()) + ':' + t(d.getSeconds()) };
  };
  api.newUid = function () { return 'v3-' + new Date().getTime().toString(36) + '-' + Math.random().toString(36).slice(2, 10); };

  function apply(o, body) {
    o.dining = body.dining;
    o.items = body.items;
    o.total = body.total;
    o.cash = body.cash;
    o.change = body.cash - body.total;
    if (body.pay && body.pay !== '現金') o.pay = body.pay; else delete o.pay;
    return o;
  }

  // body: {items, dining, total, cash, pay}；served 為空字串＝還沒出餐
  api.create = function (uid, body, cb) {
    var now = api.now();
    run('readwrite', function (orders, meta, box) {
      orders.get(uid).onsuccess = function (e) {
        // 上次其實已寫入、只是沒收到回覆：沿用原取餐號
        if (e.target.result) { box.value = apply(e.target.result, body); orders.put(box.value); return; }
        meta.get('counter').onsuccess = function (ev) {
          var c = ev.target.result || { key: 'counter', seq: 0, date: '', queue: 0 };
          var highest = c.date === now.date ? c.queue : 0;
          // 當天匯入過舊版訂單時接著編，避免同一天兩個相同取餐號。
          orders.index('date').openCursor(IDBKeyRange.only(now.date)).onsuccess = function (cur) {
            var row = cur.target.result;
            if (row) {
              if (row.value.queue > highest) highest = row.value.queue;
              row['continue']();
              return;
            }
            c.date = now.date;
            c.queue = highest + 1;
            c.seq += 1;
            box.value = apply({ uid: uid, source: 'v3', seq: c.seq, queue: c.queue, date: now.date, time: now.time, served: '' }, body);
            meta.put(c);
            orders.put(box.value);
          };
        };
      };
    }, cb, false, true);
  };

  api.update = function (uid, body, cb) {
    var now = api.now();
    run('readwrite', function (orders, meta, box, tx) {
      orders.get(uid).onsuccess = function (e) {
        if (!e.target.result) { tx.abort(); return; }
        box.value = apply(e.target.result, body);
        box.value.edited = now.date + ' ' + now.time;
        // 已出餐的單又加了東西：退回待出餐，才不會漏做
        if (body.unserve && box.value.source === 'v3' && box.value.served) { box.value.served = ''; box.value.requeued = now.time; }
        orders.put(box.value);
      };
    }, cb, false, true);
  };

  // 作廢只做標記：取餐號不重用，可以恢復。
  api.setVoid = function (uid, on, cb) {
    var now = api.now();
    run('readwrite', function (orders, meta, box, tx) {
      orders.get(uid).onsuccess = function (e) {
        if (!e.target.result) { tx.abort(); return; }
        box.value = e.target.result;
        if (on) box.value.voided = now.date + ' ' + now.time; else delete box.value.voided;
        orders.put(box.value);
      };
    }, cb, false, true);
  };

  // 出餐：記下出餐時間；退回時清成空字串，回到待出餐
  api.setServed = function (uid, on, cb) {
    var now = api.now();
    run('readwrite', function (orders, meta, box, tx) {
      orders.get(uid).onsuccess = function (e) {
        if (!e.target.result) { tx.abort(); return; }
        box.value = e.target.result;
        box.value.served = on ? now.time : '';
        // 退回待出餐：等待時間從現在重新算
        if (!on) box.value.requeued = now.time;
        orders.put(box.value);
      };
    }, cb, false, true);
  };

  api.get = function (uid, cb) {
    run('readonly', function (orders, meta, box) {
      orders.get(uid).onsuccess = function (e) { box.value = e.target.result || null; };
    }, cb, false, true);
  };

  function newest(a, b) {
    var x = a.date + a.time, y = b.date + b.time;
    return x === y ? b.seq - a.seq : x < y ? 1 : -1;
  }
  // date 空白＝全部
  api.list = function (date, cb) {
    run('readonly', function (orders, meta, box) {
      var out = box.value = [];
      var req = date ? orders.index('date').openCursor(IDBKeyRange.only(date)) : orders.openCursor();
      req.onsuccess = function () { var c = req.result; if (c) { out.push(c.value); c['continue'](); } };
    }, function (err, out) { if (out) out.sort(newest); cb(err, out); });
  };

  api.dates = function (cb) {
    run('readonly', function (orders, meta, box) {
      var out = box.value = [];
      var req = orders.index('date').openKeyCursor(null, 'prevunique');
      req.onsuccess = function () { var c = req.result; if (c) { if (c.key) out.push(c.key); c['continue'](); } };
    }, cb);
  };

  // 已有相同識別碼就略過，不覆寫新版裡改過的內容。
  api.importAll = function (list, cb) {
    run('readwrite', function (orders, meta, box) {
      box.value = { added: 0, skipped: 0 };
      var i = 0, top = 0;
      function next() {
        if (i >= list.length) {
          meta.get('counter').onsuccess = function (e) {
            var c = e.target.result || { key: 'counter', seq: 0, date: '', queue: 0 };
            if (top > c.seq) { c.seq = top; meta.put(c); }
          };
          return;
        }
        var o = list[i++];
        if (o.source === 'v3' && o.seq > top) top = o.seq;
        orders.get(o.uid).onsuccess = function (e) {
          if (e.target.result) box.value.skipped++;
          else { orders.put(o); box.value.added++; }
          next();
        };
      }
      next();
    }, cb);
  };
}());
