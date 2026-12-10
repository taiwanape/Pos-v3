// Safari 只允許在「手指點擊的同一個事件」裡開始播放，所以 play() 一定同步呼叫 media.play()。
// 主路徑是單一 <audio> 元素：不用先解鎖，第一次點餐就能出聲；Web Audio 只當備援。
(function () {
  'use strict';
  var KEY = 'wujie_v3_voice';
  var media = new Audio();
  media.preload = 'auto';
  var urls = {}, raw = {}, decoded = {};
  var latest = 0, ctx = null, source = null, last = 0;
  var enabled = true;
  try { enabled = localStorage.getItem(KEY) !== 'off'; } catch (e) {}
  // state 供測試查驗：實際出聲以 media 的 playing 事件為準
  var api = window.Voice = { onstate: null, media: media, state: { tries: 0, playing: 0, web: 0, error: '', src: '' } };
  media.addEventListener('playing', function () { api.state.playing++; });

  function path(id) { return 'assets/voice/' + (id < 10 ? '0' : '') + id + '.mp3'; }
  function report(blocked) { if (api.onstate) api.onstate(enabled, !!blocked); }

  // 先把 21 段音檔抓進記憶體，之後點餐不等網路。
  api.preload = function (ids) {
    var i = 0;
    function next() {
      if (i >= ids.length) return;
      var id = ids[i++], xhr = new XMLHttpRequest();
      xhr.open('GET', path(id));
      xhr.responseType = 'arraybuffer';
      xhr.onload = function () {
        if (xhr.status === 200 && xhr.response) {
          raw[id] = xhr.response;
          try { urls[id] = URL.createObjectURL(new Blob([xhr.response], { type: 'audio/mpeg' })); } catch (e) {}
        }
        next();
      };
      xhr.onerror = next;
      xhr.send();
    }
    next(); next(); next();
  };

  function stop() {
    media.pause();
    if (source) { try { source.stop(0); } catch (e) {} source = null; }
  }

  function fallback(id, request, why) {
    if (request !== latest) return;
    api.state.error = why;
    if (!ctx || ctx.state !== 'running' || !raw[id]) { report(true); return; }
    function start(buffer) {
      if (request !== latest) return;
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      api.state.web++;
      report(false);
    }
    if (decoded[id]) { start(decoded[id]); return; }
    ctx.decodeAudioData(raw[id].slice(0), function (buffer) { decoded[id] = buffer; start(buffer); },
      function () { if (request === latest) report(true); });
  }

  function warm() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    try {
      if (!ctx || ctx.state === 'closed') ctx = new Ctor();
      if (ctx.state !== 'running') { var p = ctx.resume(); if (p && p.then) p.then(null, function () {}); }
    } catch (e) { ctx = null; }
  }

  api.play = function (id) {
    last = id;
    if (!enabled) return;
    var request = ++latest, promise;
    stop();
    api.state.tries++;
    api.state.error = '';
    media.src = api.state.src = urls[id] || path(id);
    try { promise = media.play(); } catch (e) { warm(); fallback(id, request, e.name); return; }
    warm();
    if (!promise || !promise.then) return;
    promise.then(function () { if (request === latest) report(false); }, function (error) {
      if (error && error.name === 'AbortError') return;
      fallback(id, request, (error && error.name) || 'error');
    });
  };
  api.enabled = function () { return enabled; };
  api.set = function (on) {
    enabled = on;
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) {}
    if (on) api.play(last || 1); else { latest++; stop(); }
    report(false);
  };
  api.retry = function () { api.play(last || 1); };
  // 叫號用瀏覽器內建語音，必須在手指點擊時呼叫（iPad 才會出聲）
  api.say = function (text) {
    var s = window.speechSynthesis;
    api.state.said = text;
    if (!s || !window.SpeechSynthesisUtterance) return false;
    latest++;
    stop();
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    try { s.cancel(); } catch (e) {}
    var u = api.utterance = new SpeechSynthesisUtterance(text), vs = s.getVoices ? s.getVoices() : [];
    u.lang = 'zh-TW';
    u.rate = 0.9;
    for (var i = 0; i < vs.length; i++) if (/zh[-_]TW/i.test(vs[i].lang)) { u.voice = vs[i]; break; }
    s.speak(u);
    // Safari 有時停在暫停狀態，不叫 resume 就沒聲音
    try { s.resume(); } catch (e) {}
    return true;
  };
}());
