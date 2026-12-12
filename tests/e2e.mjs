// 用法：node tests/e2e.mjs <chrome|msedge|chromium|webkit|firefox> [截圖資料夾] [playwright 的 node_modules 資料夾]
import { createRequire } from 'module';
import http from 'http';
import fs from 'fs';
import path from 'path';
import assert from 'assert';
import { fileURLToPath } from 'url';

const [name = 'chrome', shots = 'shots', modules] = process.argv.slice(2);
const pw = createRequire(modules ? path.join(modules, 'x.js') : import.meta.url)('playwright');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp3': 'audio/mpeg' };
const server = http.createServer((q, s) => {
  let p = decodeURIComponent(q.url.split('?')[0]);
  if (!p.startsWith('/Pos-v3/')) { s.writeHead(404); return s.end(); }
  p = p.slice(8) || 'index.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); }
  const b = fs.readFileSync(f), h = { 'Content-Type': MIME[path.extname(f)] || 'text/plain', 'Accept-Ranges': 'bytes' };
  const r = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
  if (r) { const a = +r[1], z = r[2] ? Math.min(+r[2], b.length - 1) : b.length - 1; s.writeHead(206, { ...h, 'Content-Range': `bytes ${a}-${z}/${b.length}`, 'Content-Length': z - a + 1 }); s.end(b.subarray(a, z + 1)); }
  else { s.writeHead(200, { ...h, 'Content-Length': b.length }); s.end(b); }
}).listen(0);
const base = `http://localhost:${server.address().port}/Pos-v3/`;
fs.mkdirSync(shots, { recursive: true });

const engine = { webkit: pw.webkit, firefox: pw.firefox }[name] || pw.chromium;
const browser = await engine.launch(['chrome', 'msedge'].includes(name) ? { channel: name } : {});
console.log(name, browser.version());
const errors = [];
async function open(w, h, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, acceptDownloads: true, locale: 'zh-TW', ...extra });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await page.goto(base);
  await page.waitForSelector('html[data-ready]');
  return { ctx, page };
}
const tests = [];
const test = (n, f) => tests.push([n, f]);
const card = (p, id) => p.locator(`.card[data-id="${id}"]`);
const key = (p, n) => p.locator('#qty-keys button').nth(n - 1);
const text = async (p, s) => (await p.locator(s).innerText()).trim();
const press = (p, t) => p.locator('#layer').getByRole('button', { name: t, exact: true }).tap();
const rows = p => p.evaluate(() => new Promise(r => Store.list('', (e, l) => r(l))));

test('菜單 21 項、價格與順序和 menu.json 相同', async () => {
  const { ctx, page } = await open(1180, 820);
  const menu = JSON.parse(fs.readFileSync(path.join(root, 'menu.json')));
  // 加入主畫面後全螢幕：manifest 與 Apple 的 meta 都要在
  assert.equal(await page.getAttribute('link[rel=manifest]', 'href'), 'manifest.webmanifest');
  assert.equal(await page.getAttribute('meta[name=apple-mobile-web-app-capable]', 'content'), 'yes');
  const mf = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(mf.display, 'standalone');
  assert(fs.readFileSync(path.join(root, 'sw.js'), 'utf8').includes("'manifest.webmanifest'"));
  const seen = await page.$$eval('.card', l => l.map(c => [+c.dataset.id, c.getAttribute('aria-label') || c.querySelector('.card-name').textContent, c.querySelector('.card-price').textContent]));
  const byId = (a, b) => a[0] - b[0];
  assert.deepEqual(seen.slice().sort(byId), menu.map(m => [m.id, m.name, '$' + m.price]).sort(byId));
  // 分區順序，大小份合成一張
  assert.deepEqual(await page.$$eval('.sec-head', h => h.map(x => x.textContent)), ['煎類', '麵線・羹', '麵', '湯', '小吃']);
  assert.deepEqual(await page.$$eval('.pair', p => p.map(x => x.querySelector('.pair-name').textContent + [...x.querySelectorAll('.card')].map(c => c.textContent.replace(/×\d+/, '')).join('/'))),
    ['大腸麵線大$60/小$50', '清麵線大$55/小$45', '米粉羹大$40/小$35', '乾麵大$55/小$45']);
  await page.locator('#filters button', { hasText: '小吃' }).tap();
  await page.waitForFunction(() => document.querySelector('#filters .on').textContent === '小吃');
  assert.equal(seen.length, 21);
  await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
  await ctx.close();
});

test('第一次點餐就播放對應女聲', async () => {
  const { ctx, page } = await open(1180, 820);
  await card(page, 5).tap();
  const ok = await page.waitForFunction(() => Voice.state.playing > 0 || Voice.state.web > 0, null, { timeout: 8000 }).then(() => true, () => false);
  console.log('   voice', JSON.stringify(await page.evaluate(() => ({ ...Voice.state, t: Voice.media.currentTime }))));
  if (process.env.NO_MEDIA !== '1') assert(ok, 'no playing event');
  await ctx.close();
});

test('快選份數、加蛋、現金、結帳 001→002、列印、重整後查回', async () => {
  const { ctx, page } = await open(1180, 820);
  await page.evaluate(() => { window.printed = 0; window.print = () => { window.printed++; }; });
  assert(await key(page, 1).isDisabled());
  await card(page, 1).tap(); await key(page, 10).tap();
  await card(page, 2).tap(); await key(page, 3).tap();
  await page.locator('.line').nth(0).locator('.line-name').tap(); await key(page, 2).tap();
  await page.locator('.line').nth(0).locator('.egg').tap();
  assert.deepEqual(await page.$$eval('.line', l => l.map(x => x.querySelector('b').textContent + x.querySelector('.num').textContent)), ['綜合煎1', '綜合煎＋蛋1', '蚵仔煎3']);
  await key(page, 10).tap();
  assert.equal(await text(page, '#total'), '$1260');
  await page.screenshot({ path: `${shots}/${name}-landscape.png` });
  await page.locator('#dining button').nth(1).tap();
  await page.locator('#cash').tap();
  for (const k of ['1', '2', '0']) await press(page, k);
  await press(page, '返回');
  await page.locator('#checkout').tap();
  assert.match(await text(page, '.dialog'), /現金不足[\s\S]*尚差 \$1140/);
  await press(page, '確定');
  await page.locator('#cash').tap();
  await press(page, '清除');
  for (const k of ['1', '5', '0', '0']) await press(page, k);
  assert.match(await text(page, '.money'), /找零\s*\$240/);
  await page.screenshot({ path: `${shots}/${name}-cash.png` });
  await press(page, '結帳');
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.ticket'), /001 號/);
  assert.match(await text(page, '.dialog'), /內用[\s\S]*綜合煎＋蛋[\s\S]*× 10[\s\S]*\$950/);
  await page.screenshot({ path: `${shots}/${name}-receipt.png` });
  await press(page, '列印收據');
  assert.equal(await page.evaluate(() => window.printed), 1);
  assert.match(await page.evaluate(() => document.getElementById('print').textContent), /001 號.*合計 \$1260.*找零 \$240/);
  await press(page, '完成');
  await card(page, 18).tap();
  await page.locator('#checkout').tap();
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.ticket'), /002 號/);
  await page.reload();
  await page.waitForSelector('html[data-ready]');
  await page.locator('#history-open').tap();
  await page.waitForSelector('.hist');
  assert.match(await text(page, '.today'), /今日 \d+\/\d+（.）\s*營業額\s*\$1275\s*2 筆　現金 \$1275/);
  await page.locator('input[type=tel]').fill('001');
  assert.equal(await page.locator('.hist').count(), 1);
  await page.locator('.hist .open').tap();
  assert.match(await text(page, '.ticket'), /001 號/);
  await press(page, '修改訂單');
  await page.waitForSelector('#order-head.editing');
  assert.equal(await text(page, '#order-title'), '修改 001 號');
  await page.locator('.line').nth(2).locator('.line-name').tap(); await key(page, 1).tap();
  await page.reload();
  await page.waitForSelector('html[data-ready]');
  assert.equal(await text(page, '#order-title'), '修改 001 號');
  // 原本實收 $1260，改少後要退 $150；紀錄改成實收 $1110
  assert.match(await text(page, '#cash'), /已收 \$1260\s*退還 \$150/);
  await page.locator('#checkout').tap();
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.dialog'), /已儲存修改[\s\S]*001 號[\s\S]*\$1110/);
  const all = await rows(page);
  assert.equal(all.length, 2);
  assert.equal(all.find(o => o.queue === 1).cash, 1110);
  assert.equal(all.find(o => o.queue === 1).change, 0);
  await press(page, '完成');
  await page.locator('#history-open').tap();
  await page.waitForSelector('.hist');
  await page.screenshot({ path: `${shots}/${name}-history.png` });
  const [dl] = await Promise.all([page.waitForEvent('download'), press(page, '匯出 CSV')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  assert(csv.startsWith('﻿每日單號') && csv.trim().split('\r\n').length === 3 && csv.includes('綜合煎 (+蛋) x10 @95'));
  const again = await page.evaluate(([t, m]) => Legacy.parseFile(t, m), [csv, JSON.parse(fs.readFileSync(path.join(root, 'menu.json')))]);
  assert.deepEqual(again.map(o => o.uid).sort(), all.map(o => o.uid).sort());
  assert.deepEqual(again.find(o => o.queue === 1).items, all.find(o => o.queue === 1).items);
  await press(page, '銷售統計');
  await page.waitForSelector('.rows');
  assert.match(await text(page, '.dialog'), /綜合煎\s*11 份[\s\S]*加蛋\s*10 份/);
  await ctx.close();
});

test('換日從 001 重新編號', async () => {
  const { ctx, page } = await open(1024, 768);
  const r = await page.evaluate(() => new Promise(done => {
    const body = { items: [{ id: 18, name: '茶葉蛋', egg: false, qty: 1, unit: 15 }], dining: '外帶', total: 15, cash: 15 };
    const now = Store.now, out = [];
    Store.now = () => ({ date: '2030-01-01', time: '10:00:00' });
    Store.create('a', body, (e, o) => { out.push(o.queue); Store.create('b', body, (e, o) => { out.push(o.queue);
      Store.now = () => ({ date: '2030-01-02', time: '09:00:00' });
      Store.create('c', body, (e, o) => { out.push(o.queue, o.seq); Store.create('c', body, (e, o) => { out.push(o.queue); Store.now = now; done(out); }); }); }); });
  }));
  assert.deepEqual(r, [1, 2, 1, 3, 1]);
  await ctx.close();
});

test('兩個分頁同時結帳不重號、連點不重複下單', async () => {
  const { ctx, page } = await open(1024, 768);
  const two = await ctx.newPage();
  await two.goto(base); await two.waitForSelector('html[data-ready]');
  const mk = p => p.evaluate(() => Promise.all([1, 2, 3, 4, 5].map(() => new Promise(r => Store.create(Store.newUid(), { items: [], dining: '外帶', total: 0, cash: 0 }, (e, o) => r(o.queue))))));
  const q = (await Promise.all([mk(page), mk(two)])).flat().sort((a, b) => a - b);
  assert.deepEqual(q, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  await card(page, 5).tap();
  await page.evaluate(() => { const b = document.getElementById('checkout'); b.click(); b.click(); b.click(); });
  await page.waitForSelector('.ticket');
  assert.equal((await rows(page)).length, 11);
  await ctx.close();
});

test('三個舊版匯入：唯讀、可重複、當天續號、可修改', async () => {
  const { ctx, page } = await open(1024, 768);
  await page.evaluate(() => new Promise(done => {
    const d = new Date().toLocaleDateString('zh-TW');
    localStorage.setItem('wujie_orders', JSON.stringify([{ id: 9, queue: 7, dining: '內用', date: d, time: '11:05:00', items: [{ name: '綜合煎 (+蛋)', qty: 2, subtotal: 190 }], total: 190, paid: 200, change: 10 }, { id: 3, time: '上午9:00:00', items: [{ name: '已停賣的麵', qty: 2, subtotal: 60 }], total: 60 }]));
    localStorage.setItem('wujie_v2_orders', JSON.stringify([{ id: 9, queue: 2, dining: '外帶', date: '民國115/1/2', time: '24:05:00', items: [{ name: '大腸麵線(大)', qty: 1, subtotal: 60 }], total: 60, paid: 60, change: 0 }]));
    const q = indexedDB.open('/userfs', 21);
    q.onupgradeneeded = () => q.result.createObjectStore('FILE_DATA').createIndex('timestamp', 'timestamp');
    q.onsuccess = () => {
      const t = q.result.transaction('FILE_DATA', 'readwrite');
      t.objectStore('FILE_DATA').put({ timestamp: new Date(), mode: 33206, contents: new Int8Array(new TextEncoder().encode(JSON.stringify({ next_id: 2, orders: [{ cash: 255, change: 0, date: '2026-12-04', dining: '外帶', id: 1, items: [{ egg: false, id: 1, name: '綜合煎', quantity: 3 }, { egg: true, id: 2, name: '蚵仔煎＋蛋', quantity: 1 }], queue: 1, time: '11:40:30', total: 340 }] })).buffer) }, '/userfs/godot/app_userdata/五結大腸麵線點餐 Godot/wujie-pos-orders.json');
      t.oncomplete = () => { q.result.close(); done(); };
    };
  }));
  const before = await page.evaluate(() => localStorage.wujie_orders + localStorage.wujie_v2_orders);
  for (const expected of [/新增 4 筆，略過已有的 0 筆/, /新增 0 筆，略過已有的 4 筆/]) {
    await page.locator('#history-open').tap();
    await press(page, '備份／舊紀錄');
    await page.waitForSelector('text=原版 2 筆、HTML 第二版 1 筆、Godot 版 1 筆');
    await press(page, '匯入找到的舊紀錄');
    await page.waitForSelector('text=匯入完成');
    assert.match(await text(page, '.dialog'), expected);
    await press(page, '確定');
  }
  assert.equal(await page.evaluate(() => localStorage.wujie_orders + localStorage.wujie_v2_orders), before);
  const all = await rows(page);
  const g = all.find(o => o.source === 'godot');
  assert.deepEqual(g.items.map(i => [i.id, i.name, i.egg, i.qty, i.unit]), [[1, '綜合煎', false, 3, 85], [2, '蚵仔煎', true, 1, 85]]);
  assert.deepEqual([all.find(o => o.source === 'v2').date, all.find(o => o.source === 'v2').time], ['2026-01-02', '00:05:00']);
  await card(page, 18).tap();
  await page.locator('#checkout').tap();
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.ticket'), /008 號/);
  await press(page, '完成');
  // 菜單已沒有的品項，修改後仍保留
  const old = all.find(o => o.seq === 3);
  await page.locator('#history-open').tap();
  await page.waitForSelector('select option[value=""]', { state: 'attached' });
  await page.locator('select').selectOption('');
  await page.locator('.hist', { hasText: '已停賣的麵' }).locator('.fix').tap();
  await page.locator('#checkout').tap();
  await page.waitForSelector('.ticket');
  assert.equal((await rows(page)).find(o => o.uid === old.uid).total, 60);
  await ctx.close();
});

test('沒有 Godot 存檔時不留下空資料庫', async () => {
  const { ctx, page } = await open(1024, 768);
  await page.evaluate(() => new Promise(r => Legacy.scan([], r)));
  const names = await page.evaluate(async () => indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : []);
  assert(!names.includes('/userfs'), names.join());
  await ctx.close();
});

test('備份檔換裝置還原；v2 與 Godot CSV 匯入', async () => {
  const a = await open(1024, 768);
  await card(a.page, 13).tap();
  await a.page.locator('#checkout').tap();
  await a.page.waitForSelector('.ticket');
  await press(a.page, '完成');
  await a.page.locator('#history-open').tap();
  await press(a.page, '備份／舊紀錄');
  const [dl] = await Promise.all([a.page.waitForEvent('download'), press(a.page, '存備份檔')]);
  const json = fs.readFileSync(await dl.path());
  const before = await rows(a.page);
  await a.ctx.close();
  const b = await open(1024, 768);
  async function load(file, buffer) {
    await b.page.locator('#history-open').tap();
    await press(b.page, '備份／舊紀錄');
    await b.page.locator('input[type=file]').setInputFiles({ name: file, mimeType: 'text/plain', buffer });
    await b.page.waitForSelector('text=匯入完成');
    const t = await text(b.page, '.dialog');
    await press(b.page, '確定');
    return t;
  }
  assert.match(await load('b.json', json), /新增 1 筆/);
  assert.deepEqual(await rows(b.page), before);
  assert.match(await load('v2.csv', Buffer.from('﻿每日單號,系統單號,日期,時間,內用/外帶,總金額,收現,找零,餐點明細\n#001,#1,2026/12/3,10:00:00,內用,155,200,45,綜合煎 (+蛋) x1 ; 大腸麵線(大) x1\n')), /新增 1 筆/);
  assert.match(await load('g.csv', Buffer.from('﻿日期,時間,取餐號,系統單號,內用外帶,總計,收現,找零,餐點\r\n2026-12-03,10:00:00,004,4,外帶,155,155,0,"綜合煎＋蛋 × 1 / 大腸麵線(大) × 1"\r\n')), /新增 1 筆/);
  for (const s of ['v2', 'godot']) {
    const o = (await rows(b.page)).find(x => x.source === s);
    assert.deepEqual(o.items.map(i => [i.id, i.egg, i.unit]), [[1, true, 95], [5, false, 60]]);
  }
  await b.ctx.close();
});

test('卡片直接加蛋、收整張鈔票一鍵結帳、作廢與恢復', async () => {
  const { ctx, page } = await open(1180, 820);
  const egg = id => page.locator(`.card-egg[data-id="${id}"]`);
  assert.equal(await page.locator('.card-egg').count(), 4);
  await egg(2).tap(); await egg(2).tap(); await card(page, 2).tap();
  assert.deepEqual(await page.$$eval('.line', l => l.map(x => x.querySelector('b').textContent + x.querySelector('.num').textContent)), ['蚵仔煎＋蛋2', '蚵仔煎1']);
  assert.equal(await text(page, '#total'), '$245');
  const quick = page.locator('#quick button');
  assert.deepEqual(await quick.evaluateAll(b => b.map(x => x.textContent + x.disabled)), ['收 $300false', '收 $500false', '收 $1000false', '行動支付false']);
  await quick.nth(1).tap();
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.dialog'), /001 號[\s\S]*找零\s*\$255/);
  await page.screenshot({ path: `${shots}/${name}-quick-receipt.png` });
  await press(page, '作廢');
  await press(page, '作廢這筆');
  await page.waitForSelector('.ticket.void');
  assert.match(await text(page, '.dialog'), /已作廢[\s\S]*001 號/);
  await press(page, '完成');
  assert.equal(await page.locator('.line').count(), 0);
  await card(page, 18).tap();
  await quick.nth(0).tap();
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.ticket'), /002 號/);
  await press(page, '完成');
  await page.locator('#history-open').tap();
  await page.waitForSelector('.hist');
  assert.match(await text(page, '.today'), /營業額\s*\$15\s*1 筆　作廢 1 筆/);
  await page.screenshot({ path: `${shots}/${name}-history.png` });
  // 全部日期：每天一列小計
  await page.locator('.dialog select').selectOption('');
  await page.waitForSelector('.day-head');
  assert.match(await text(page, '.day-head'), /今日 \d+\/\d+（.）\s*1 筆\s*\$15/);
  assert.match(await text(page, '.today'), /全部日期 營業額\s*\$15/);
  assert.equal(await page.locator('.hist.void .fix').count(), 0);
  await page.screenshot({ path: `${shots}/${name}-void-history.png` });
  const [dl] = await Promise.all([page.waitForEvent('download'), press(page, '匯出 CSV')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  const back = await page.evaluate(([t, m]) => Legacy.parseFile(t, m), [csv, JSON.parse(fs.readFileSync(path.join(root, 'menu.json')))]);
  assert(back.find(o => o.queue === 1).voided && !back.find(o => o.queue === 2).voided, 'csv keeps void');
  await press(page, '銷售統計');
  await page.waitForSelector('.rows');
  assert.match(await text(page, '.dialog'), /1 筆\s*營收 \$15[\s\S]*茶葉蛋\s*1 份/);
  assert(!/蚵仔煎/.test(await text(page, '.dialog')));
  await press(page, '回紀錄');
  await page.waitForSelector('.hist.void');
  await page.locator('.hist.void .open').tap();
  await press(page, '恢復訂單');
  await page.waitForSelector('text=已恢復');
  assert.match(await text(page, '.ticket'), /取餐號[\s\S]*001 號/);
  assert(!(await rows(page)).some(o => o.voided));
  await ctx.close();
});

test('行動支付分開統計、待出餐叫號、售完與改價', async () => {
  const { ctx, page } = await open(1180, 820);
  await page.evaluate(() => { window.__said = []; Voice.say = t => { window.__said.push(t); return true; }; });
  assert.equal(await text(page, '#pickup-open'), '出餐');
  // 行動支付：一鍵結帳，金額＝合計，不找零
  await card(page, 5).tap(); await card(page, 18).tap();
  await page.locator('#quick .mobile-pay').tap();
  await press(page, 'LINE Pay');
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.dialog'), /001 號[\s\S]*合計\s*\$75[\s\S]*付款\s*LINE Pay/);
  await press(page, '完成');
  await card(page, 18).tap();
  await page.locator('#quick button').nth(0).tap();
  await page.waitForSelector('.ticket');
  await press(page, '完成');
  assert.equal(await text(page, '#pickup-open'), '待出餐 2');
  // 出餐：舊的在前，叫號用語音，完成後移到剛出餐，可退回
  await page.locator('#pickup-open').tap();
  await page.waitForSelector('.pick');
  assert.deepEqual(await page.$$eval('.pick:not(.done) .pick-top b', b => b.map(x => x.textContent)), ['001', '002']);
  await page.locator('.pick').first().getByRole('button', { name: '叫號' }).tap();
  assert.deepEqual(await page.evaluate(() => window.__said), ['1號，請取餐']);
  await page.locator('.pick').first().getByRole('button', { name: '出餐完成' }).tap();
  await page.waitForFunction(() => document.querySelectorAll('.pick.done').length === 1);
  assert.equal(await text(page, '#pickup-open'), '待出餐 1');
  await page.screenshot({ path: `${shots}/${name}-pickup.png` });
  // 已出餐的也看得到品項，可以直接修改
  assert.match(await text(page, '.pick.done .pick-items'), /×1.*\$\d+/);
  assert.equal(await page.locator('.pick.done').getByRole('button', { name: '修改' }).count(), 1);
  await press(page, '退回');
  await page.waitForFunction(() => document.querySelectorAll('.pick:not(.done)').length === 2);
  await page.locator('.pick').nth(1).getByRole('button', { name: '出餐完成' }).tap();
  await page.waitForFunction(() => document.querySelectorAll('.pick.done').length === 1);
  await press(page, '關閉');
  assert.equal(await text(page, '#pickup-open'), '待出餐 1');
  // 統計分付款方式；CSV 帶付款欄，可讀回
  await page.locator('#history-open').tap();
  await page.waitForSelector('.hist');
  assert.match(await text(page, '#layer'), /001 號\s*外帶・LINE Pay/);
  const [dl] = await Promise.all([page.waitForEvent('download'), press(page, '匯出 CSV')]);
  const back = await page.evaluate(([t, m]) => Legacy.parseFile(t, m), [fs.readFileSync(await dl.path(), 'utf8'), JSON.parse(fs.readFileSync(path.join(root, 'menu.json')))]);
  assert.equal(back.find(o => o.queue === 1).pay, 'LINE Pay');
  assert(!back.find(o => o.queue === 2).pay);
  await press(page, '銷售統計');
  await page.waitForSelector('.rows');
  assert.match(await text(page, '.dialog'), /付款方式\s*現金\s*\$15\s*LINE Pay\s*\$75/);
  // 菜單設定：售完不能點，改價後新點的照新價，重整後還在
  await press(page, '回紀錄');
  await press(page, '菜單設定');
  const set = id => page.locator(`.set[data-id="${id}"]`);
  await set(18).getByRole('button', { name: '供應中' }).tap();
  await set(1).getByRole('button', { name: '＋5' }).tap();
  await press(page, '完成');
  assert(await card(page, 18).isDisabled());
  assert.equal(await text(page, `.card[data-id="18"] .card-price`), '售完');
  await card(page, 1).tap();
  await page.locator('.card-egg[data-id="1"]').tap();
  assert.equal(await text(page, '#total'), '$190');
  await page.reload(); await page.waitForSelector('html[data-ready]');
  assert(await card(page, 18).isDisabled());
  assert.equal(await text(page, `.card[data-id="1"] .card-price`), '$90');
  assert.equal(await text(page, '#total'), '$190');
  await page.screenshot({ path: `${shots}/${name}-soldout.png` });
  // 修改行動支付的單，付款方式保留
  await page.locator('#clear').tap(); await press(page, '清空');
  await page.locator('#history-open').tap();
  await page.waitForSelector('.hist');
  await page.locator('.hist', { hasText: '001 號' }).getByRole('button', { name: '修改' }).tap();
  await page.waitForSelector('#order-head.editing');
  assert.match(await text(page, '#cash'), /LINE Pay/);
  await page.locator('#checkout').tap();
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.dialog'), /付款\s*LINE Pay/);
  await ctx.close();
});

test('上方不再出現備份提醒', async () => {
  const { ctx, page } = await open(1180, 820);
  await page.evaluate(() => new Promise(r => {
    const now = Store.now;
    Store.now = () => ({ date: '2020-01-01', time: '10:00:00' });
    Store.create(Store.newUid(), { items: [{ id: 18, name: '茶葉蛋', egg: false, qty: 1, unit: 15 }], dining: '外帶', total: 15, cash: 15 }, () => { Store.now = now; r(); });
  }));
  await page.reload(); await page.waitForSelector('html[data-ready]');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#backup-due').count(), 0);
  assert.doesNotMatch(await text(page, '#top'), /備份/);
  await page.locator('#history-open').tap();
  await page.waitForSelector('.dialog .today');
  assert.equal(await page.locator('.backup-line').count(), 0);
  await ctx.close();
});

test('修改已出餐的單：加餐點退回待出餐、補收不擋、返回回到原視窗、湊整百收現', async () => {
  const { ctx, page } = await open(1180, 820);
  await card(page, 18).tap();
  await page.locator('#checkout').tap();
  await page.waitForSelector('.ticket');
  await press(page, '作廢');
  await press(page, '返回');
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.dialog'), /結帳完成[\s\S]*001 號/);
  await press(page, '完成');
  await page.locator('#pickup-open').tap();
  await page.waitForSelector('.pick');
  assert.match(await text(page, '.pick-wait'), /剛點|等 \d+ 分/);
  await press(page, '出餐完成');
  await page.waitForSelector('.pick.done');
  assert.equal(await text(page, '#pickup-open'), '出餐');
  await page.locator('.pick.done').getByRole('button', { name: '修改' }).tap();
  await page.waitForSelector('#order-side.editing');
  await card(page, 17).tap();
  assert.match(await text(page, '#cash'), /已收 \$15\s*補收 \$20/);
  await page.locator('#checkout').tap();
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.dialog'), /已儲存修改[\s\S]*合計\s*\$35[\s\S]*收現\s*\$35/);
  await press(page, '完成');
  assert.equal(await text(page, '#pickup-open'), '待出餐 1');
  assert.equal(await page.locator('#order-side.editing').count(), 0);
  // 只改少、不加東西：維持已出餐
  await page.locator('#pickup-open').tap();
  await page.waitForSelector('.pick');
  await press(page, '出餐完成');
  await page.waitForSelector('.pick.done');
  await page.locator('.pick.done').getByRole('button', { name: '修改' }).tap();
  await page.waitForSelector('#order-side.editing');
  await page.locator('.line').nth(1).getByRole('button', { name: /減一份/ }).tap();
  await page.locator('#checkout').tap();
  await page.waitForSelector('.ticket');
  await press(page, '完成');
  assert.equal(await text(page, '#pickup-open'), '出餐');
  // 合計 $160：第一顆變成收 $200，找零 $40
  await card(page, 1).tap(); await card(page, 2).tap();
  assert.equal(await text(page, '#qty-caption'), '份數：蚵仔煎 ×1');
  assert.equal(await page.locator('#quick button').nth(0).innerText(), '收 $200');
  await page.locator('#quick button').nth(0).tap();
  await page.waitForSelector('.ticket');
  assert.match(await text(page, '.dialog'), /找零\s*\$40/);
  await press(page, '完成');
  // 統計有內用／外帶與時段
  await page.locator('#history-open').tap();
  await page.waitForSelector('.hist');
  await press(page, '銷售統計');
  await page.waitForSelector('text=各時段');
  assert.match(await text(page, '.dialog'), /內用／外帶[\s\S]*外帶\s*2 筆[\s\S]*各時段[\s\S]*\d\d 點/);
  await ctx.close();
});

test('各尺寸版面：不溢出、按鍵至少 44、菜單與訂單可捲動、拖動不會誤點', async () => {
  for (const [w, h] of [[1366, 1024], [1180, 820], [1024, 768], [1080, 740], [1024, 690], [820, 1180], [768, 1024], [1024, 1366], [430, 932], [375, 667], [320, 568], [812, 375], [667, 375]]) {
    const { ctx, page } = await open(w, h);
    for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) await page.evaluate(i => document.querySelector(`.card[data-id="${i}"]`).click(), id);
    const m = await page.evaluate(() => {
      const r = s => document.querySelector(s).getBoundingClientRect();
      const small = [...document.querySelectorAll('button')].filter(b => b.offsetParent).filter(b => b.getBoundingClientRect().height < 43.5 || b.getBoundingClientRect().width < 43.5).map(b => b.textContent);
      const clipped = [...document.querySelectorAll('button')].filter(b => b.offsetParent && (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1)).map(b => b.textContent);
      const a = document.getElementById('lines'), c = document.getElementById('menu');
      return { small, clipped, sw: document.documentElement.scrollWidth, bottom: r('#checkout').bottom, right: Math.max(r('#checkout').right, r('#qty-keys').right), lines: a.clientHeight, over: a.scrollHeight > a.clientHeight, menu: c.clientHeight, menuOver: c.scrollHeight - c.clientHeight, lineOver: [...document.querySelectorAll('.line')].some(l => l.scrollWidth > l.clientWidth + 1) };
    });
    console.log('  ', w, h, JSON.stringify(m));
    await page.screenshot({ path: `${shots}/${name}-${w}x${h}.png` });
    assert(m.sw <= w && m.bottom <= h && m.right <= w && m.lines >= 60 && m.menu >= 90, `${w}x${h} overflow`);
    assert.deepEqual([m.small, m.clipped, m.lineOver], [[], [], false]);
    await ctx.close();
  }
  if (name === 'webkit' || name === 'firefox') return; // 真實手指拖動需 CDP
  const { ctx, page } = await open(768, 1024);
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await page.evaluate(i => document.querySelector(`.card[data-id="${i}"]`).click(), id);
  await page.evaluate(() => { document.getElementById('lines').scrollTop = 0; });
  const cdp = await ctx.newCDPSession(page);
  for (const id of ['menu', 'lines']) {
    const b = await page.locator('#' + id).boundingBox(), x = b.x + 100, y = b.y + b.height - 30, n = await text(page, '#total');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 12 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(400);
    const top = await page.evaluate(i => document.getElementById(i).scrollTop, id);
    console.log('   drag', id, 'scrollTop', top);
    assert(top > 20);
    assert.equal(await text(page, '#total'), n);
  }
  await ctx.close();
});

let failed = 0;
for (const [n, f] of tests) {
  try { await f(); console.log('PASS', n); } catch (e) { failed++; console.log('FAIL', n, '\n', e.stack); }
}
if (errors.length) { failed++; console.log('頁面錯誤', errors); }
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
