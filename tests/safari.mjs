// 真正的 Safari（macOS 或 iPad 模擬器），由 safaridriver 操作線上版。
import { spawn, execSync } from 'child_process';
import fs from 'fs';
const [kind, url, shots] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
let want = { browserName: 'safari' };
if (kind === 'ipad') {
  const all = JSON.parse(execSync('xcrun simctl list devices available -j')).devices, found = [];
  for (const [os, l] of Object.entries(all)) if (/iOS/.test(os)) for (const d of l) if (/^iPad/.test(d.name)) found.push({ os, ...d });
  const d = found[0];
  console.log('SIM', d.os, d.name);
  execSync(`xcrun simctl boot ${d.udid}; xcrun simctl bootstatus ${d.udid} -b`, { stdio: 'inherit', timeout: 600000 });
  await wait(90000); // 剛開機的模擬器還在建索引
  for (let i = 0; i < 4; i++) {
    try { execSync(`xcrun simctl openurl ${d.udid} ${url}`, { stdio: 'inherit', timeout: 120000 }); break; }
    catch (e) { console.log('openurl retry'); await wait(20000); }
  }
  await wait(30000);
  want = { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': d.udid };
}
const port = 4460, drv = spawn('safaridriver', ['-p', String(port)], { stdio: 'inherit' });
await wait(3000);
async function call(method, path, body) {
  const r = await fetch(`http://localhost:${port}${path}`, { method, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.value && j.value.error) throw new Error(path + ' ' + JSON.stringify(j.value).slice(0, 500));
  return j.value;
}
let failed = 0;
const check = (ok, n, extra = '') => { console.log(ok ? 'PASS' : 'FAIL', n, extra); if (!ok) failed++; };
let sid;
try {
  for (let i = 0; i < 8 && !sid; i++) {
    try {
      const s = await call('POST', '/session', { capabilities: { alwaysMatch: want } });
      sid = s.sessionId;
      console.log('SESSION', JSON.stringify(s.capabilities));
    } catch (e) { console.log(String(e)); await wait(15000); }
  }
  if (!sid) throw new Error('no session');
  const S = '/session/' + sid;
  const js = (script, ...args) => call('POST', S + '/execute/sync', { script, args });
  const find = async (using, value) => Object.values(await call('POST', S + '/element', { using, value }))[0];
  const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
  const click = async id => {
    if (kind === 'mac') return call('POST', `${S}/element/${id}/click`, {});
    // iPad：用觸控指標，等事件真的到頁面；沒送達才重送
    await js('arguments[0].scrollIntoView({block:"nearest"});window.__n=window.__n||0;if(!window.__h){window.__h=1;window.__ev=[];["touchstart","touchend","click"].forEach(function(t){document.addEventListener(t,function(e){window.__ev.push(t+":"+e.isTrusted);if(t==="click")window.__n++},true)})}', { [ELEMENT]: id });
    const n = await js('return window.__n');
    for (let i = 0; i < 4; i++) {
      // 依序試：元素點擊；觸控按下放開後再停一下，讓 touchend 立刻送出
      if (i % 2 === 0) await call('POST', `${S}/element/${id}/click`, {});
      else await call('POST', S + '/actions', { actions: [{ type: 'pointer', id: 'finger' + i, parameters: { pointerType: 'touch' }, actions: [{ type: 'pointerMove', duration: 0, origin: { [ELEMENT]: id }, x: 0, y: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }, { type: 'pause', duration: 500 }] }] });
      for (let k = 0; k < 12; k++) { if (await js('return window.__n') > n) { console.log('TAP via', i % 2 ? 'touch actions' : 'element click', JSON.stringify(await js('return window.__ev'))); return; } await wait(250); }
      console.log('tap not delivered', i % 2 ? 'touch actions' : 'element click', JSON.stringify(await js('return window.__ev')));
    }
    throw new Error('tap not delivered');
  };
  const tap = async css => click(await find('css selector', css));
  const button = async t => click(await find('xpath', `//*[@id="layer"]//button[normalize-space()="${t}"]`));
  const until = async (script, ms = 15000) => { for (let t = 0; t < ms; t += 250) { const v = await js(script); if (v) return v; await wait(250); } return null; };
  const shot = async n => fs.writeFileSync(`${shots}/${kind}-${n}.png`, Buffer.from(await call('GET', S + '/screenshot'), 'base64'));
  await call('POST', S + '/url', { url });
  check(await until('return document.documentElement.hasAttribute("data-ready")', 60000), 'page ready');
  console.log('UA', await js('return navigator.userAgent + " | " + innerWidth + "x" + innerHeight'));
  await wait(3000);
  const gate = await call('POST', S + '/execute/async', { script: 'var d=arguments[0],a=new Audio("assets/voice/05.mp3");a.play().then(function(){a.pause();d("allowed")},function(e){d(e.name)});setTimeout(function(){d("timeout")},5000)', args: [] });
  console.log('AUTOPLAY without tap:', gate);
  if (kind === 'ipad') {
    // 對照組：無樣式的純按鈕，判斷點擊沒送達是工具還是頁面問題
    const probe = async label => {
      const b = await find('css selector', '#probe');
      await call('POST', `${S}/element/${b}/click`, {});
      await wait(1500);
      console.log('CONTROL', label, JSON.stringify(await js('return window.__p')));
    };
    await js('window.__p=[];var b=document.createElement("button");b.id="probe";b.textContent="probe";b.style.cssText="position:fixed;left:300px;top:300px;z-index:99;width:120px;height:60px";["touchstart","touchend","click"].forEach(function(t){b.addEventListener(t,function(e){window.__p.push(t)})});document.body.appendChild(b)');
    await probe('on POS page');
    await call('POST', S + '/url', { url: 'data:text/html,<meta name=viewport content="width=device-width"><button id=probe style="width:120px;height:60px">probe</button><script>window.__p=[];["touchstart","touchend","click"].forEach(function(t){probe.addEventListener(t,function(){__p.push(t)})})</script>' });
    await wait(2000);
    await probe('on blank page');
    await call('POST', S + '/url', { url });
    await until('return document.documentElement.hasAttribute("data-ready")', 60000);
    await wait(2000);
  }
  await js('window.__t=0;Voice.media.addEventListener("timeupdate",function(){window.__t=Math.max(window.__t,Voice.media.currentTime)})');
  await tap('.card[data-id="5"]');
  await until('return Voice.state.playing>0||Voice.state.web>0||Voice.state.error');
  await wait(800);
  const v = await js('return {state:Voice.state,t:window.__t,dur:Voice.media.duration}');
  console.log('EVENTS', JSON.stringify(await js('return window.__ev||[]')));
  await shot('first-tap');
  check(v.state.playing > 0 && v.t > 0, 'first tap plays voice', JSON.stringify(v));
  await tap('#qty-keys div:nth-child(3) button');
  await tap('.card[data-id="1"]');
  await tap('.line:nth-child(2) .egg');
  check(await js('return document.getElementById("total").textContent') === '$275', 'total 60x3+95');
  await shot('order');
  await tap('#cash');
  for (const k of ['5', '0', '0']) await button(k);
  await button('結帳');
  const t1 = await until('var t=document.querySelector(".ticket");return t&&t.textContent');
  const d1 = await js('return document.querySelector(".dialog").textContent');
  check(/001 號/.test(t1) && /\$225/.test(d1), 'checkout 001, change 225', t1);
  await shot('receipt');
  await button('完成');
  await tap('.card[data-id="18"]');
  await tap('#checkout');
  check(/002 號/.test(await until('var t=document.querySelector(".ticket");return t&&t.textContent')), 'checkout 002');
  await call('POST', S + '/refresh', {});
  await until('return document.documentElement.hasAttribute("data-ready")');
  await tap('#history-open');
  check(/2 筆.*\$290/.test(await until('return document.querySelectorAll(".hist").length===2&&document.querySelector(".today").textContent')), 'history after reload, revenue 290');
  await shot('history');
  await tap('.hist:last-child .fix');
  await until('return document.querySelector("#order-head.editing")');
  await tap('.line:nth-child(1) .step');
  await tap('#checkout');
  const d2 = await until('var t=document.querySelector(".ticket");return t&&document.querySelector(".dialog").textContent');
  check(/001 號/.test(d2) && /已儲存修改/.test(d2), 'edit keeps 001');
  if (kind === 'ipad') {
    await button('完成');
    for (const o of ['LANDSCAPE', 'PORTRAIT']) {
      try { await call('POST', S + '/orientation', { orientation: o }); } catch (e) { console.log('orientation unsupported', String(e).slice(0, 120)); break; }
      await wait(2500);
      const m = await js('var r=document.getElementById("checkout").getBoundingClientRect();return {w:innerWidth,h:innerHeight,bottom:r.bottom,right:r.right,sw:document.documentElement.scrollWidth}');
      check(m.bottom <= m.h && m.right <= m.w && m.sw <= m.w, 'layout ' + o, JSON.stringify(m));
      await shot(o);
    }
  }
} catch (e) {
  failed++;
  console.log('ERROR', e.stack);
  if (kind === 'ipad') try { execSync(`xcrun simctl io booted screenshot ${shots}/ipad-error.png`); } catch (x) {}
}
try { if (sid) await call('DELETE', '/session/' + sid); } catch (e) {}
drv.kill();
process.exit(failed ? 1 : 0);
