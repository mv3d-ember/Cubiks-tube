// CubeVoice front-end: auth, timer, voice control, stats, chart, effects.
'use strict';

const $ = id => document.getElementById(id);
const state = {
  user: null,
  solves: [],
  scramble: '',
  phase: 'idle',       // idle | armed | running | stopped
  startAt: 0,
  raf: 0,
  mic: false,
};

// ======================================================================
//  API
// ======================================================================
const api = Store.api; // everything is saved in this browser (see store.js)

$('unsupported').addEventListener('click', () => $('unsupported').classList.add('hidden'));
function toast(msg, ms = 4000, ok = false) {
  const t = $('unsupported');
  t.textContent = msg;
  t.classList.toggle('ok', ok);
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}

// ======================================================================
//  AUTH
// ======================================================================
let authMode = 'login';
document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => {
  authMode = tab.dataset.mode;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
  $('authBtn').textContent = authMode === 'login' ? 'Log in' : 'Create account';
  $('password').autocomplete = authMode === 'login' ? 'current-password' : 'new-password';
  $('authError').textContent = '';
}));

$('authForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('authError').textContent = '';
  $('authBtn').disabled = true;
  try {
    const { username } = await api('POST', `/api/${authMode}`, {
      username: $('username').value, password: $('password').value, remember: $('remember').checked,
    });
    $('password').value = '';
    await enterApp(username);
  } catch (err) {
    $('authError').textContent = err.message;
  } finally {
    $('authBtn').disabled = false;
  }
});

$('logoutBtn').addEventListener('click', async () => {
  await api('POST', '/api/logout').catch(() => {});
  stopMic();
  state.user = null;
  state.solves = [];
  showAuth();
});

function showAuth() {
  $('app').classList.add('hidden');
  $('auth').classList.remove('hidden');
  document.querySelector('.tab[data-mode=login]').click();
  Cube.build3D($('authCube'));
  $('username').focus();
}

async function enterApp(username) {
  state.user = username;
  $('who').textContent = '🧊 ' + username;
  $('auth').classList.add('hidden');
  $('app').classList.remove('hidden');
  const { solves } = await api('GET', '/api/solves');
  state.solves = solves;
  newScramble();
  setPhase('idle');
  renderAll();
}

// ======================================================================
//  FORMATTING + STATS
// ======================================================================
const eff = s => (s.penalty === 'DNF' ? Infinity : s.time + (s.penalty === '+2' ? 2000 : 0));

function fmt(ms, digits = 2) {
  if (ms == null || Number.isNaN(ms)) return '–';
  if (ms === Infinity) return 'DNF';
  const total = ms / 1000;
  const m = Math.floor(total / 60);
  const s = (total - m * 60).toFixed(digits);
  return m ? `${m}:${s.padStart(digits + 3, '0')}` : s;
}

// WCA-style average: drop best & worst 5% (1 each for ao5/ao12), DNF if too many DNFs.
function average(list) {
  const n = list.length;
  const trim = Math.ceil(n * 0.05);
  const sorted = list.map(eff).sort((a, b) => a - b);
  const mid = sorted.slice(trim, n - trim);
  if (mid.some(t => t === Infinity)) return Infinity;
  return mid.reduce((a, b) => a + b, 0) / mid.length;
}
const aoAt = (solves, n, end) => (end >= n ? average(solves.slice(end - n, end)) : null);
function bestAo(solves, n) {
  let best = null;
  for (let i = n; i <= solves.length; i++) {
    const a = aoAt(solves, n, i);
    if (a !== Infinity && (best === null || a < best)) best = a;
  }
  return best;
}
function bestSingle(solves) {
  let best = null;
  for (const s of solves) { const t = eff(s); if (t !== Infinity && (best === null || t < best)) best = t; }
  return best;
}
function computeStats(solves) {
  const ok = solves.map(eff).filter(t => t !== Infinity);
  const today = new Date().toDateString();
  return {
    count: solves.length,
    today: solves.filter(s => new Date(s.date).toDateString() === today).length,
    pb: bestSingle(solves),
    mean: ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null,
    ao5: aoAt(solves, 5, solves.length),
    ao12: aoAt(solves, 12, solves.length),
    ao100: aoAt(solves, 100, solves.length),
    bestAo5: bestAo(solves, 5),
    bestAo12: bestAo(solves, 12),
  };
}

// ======================================================================
//  RENDER: tiles + history
// ======================================================================
function renderAll() {
  renderTiles();
  renderHistory();
  drawChart(true);
  renderLastActions();
}

function renderTiles(flashKeys = []) {
  const st = computeStats(state.solves);
  const tiles = [
    ['pb', 'PERSONAL BEST', fmt(st.pb), `${st.count} solves · ${st.today} today`, 'hero'],
    ['ao5', 'AO5', fmt(st.ao5), `best ${fmt(st.bestAo5)}`],
    ['ao12', 'AO12', fmt(st.ao12), `best ${fmt(st.bestAo12)}`],
    ['ao100', 'AO100', fmt(st.ao100), 'last 100'],
    ['bestAo5', 'BEST AO5', fmt(st.bestAo5), 'all time'],
    ['bestAo12', 'BEST AO12', fmt(st.bestAo12), 'all time'],
    ['mean', 'MEAN', fmt(st.mean), 'excludes DNFs'],
  ];
  $('tiles').innerHTML = tiles.map(([k, label, v, sub, cls = '']) => `
    <div class="glass tile ${cls} ${flashKeys.includes(k) ? 'flash' : ''}">
      <div><div class="label">${label}</div><div class="v">${v}</div></div>
      <div class="s">${sub}</div>
    </div>`).join('');
}

function renderHistory() {
  const list = $('history');
  if (!state.solves.length) {
    list.innerHTML = '<li class="empty" style="display:block">No solves yet — say "start" and go!</li>';
    return;
  }
  // which solves were a PB at the time they happened
  const pbIds = new Set();
  let best = Infinity;
  for (const s of state.solves) { const t = eff(s); if (t < best) { best = t; pbIds.add(s.id); } }

  const rows = [];
  for (let i = state.solves.length - 1; i >= 0; i--) {
    const s = state.solves[i];
    const time = s.penalty === 'DNF' ? `DNF<small>(${fmt(s.time)})</small>`
      : fmt(eff(s)) + (s.penalty === '+2' ? '<small>+2</small>' : '');
    rows.push(`<li data-id="${s.id}">
      <span class="n">#${i + 1}</span>
      <div><span class="t ${pbIds.has(s.id) ? 'pb' : ''}">${time}${pbIds.has(s.id) ? ' ★' : ''}</span>
        <span class="sc">${escapeHtml(s.scramble)}</span></div>
      <span class="acts">
        <button data-pen="+2" class="${s.penalty === '+2' ? 'on' : ''}">+2</button>
        <button data-pen="DNF" class="${s.penalty === 'DNF' ? 'on' : ''}">DNF</button>
        <button data-pen="del" title="Delete">✕</button>
      </span></li>`);
  }
  list.innerHTML = rows.join('');
}
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

$('history').addEventListener('click', e => {
  const btn = e.target.closest('button[data-pen]');
  if (!btn) return;
  const id = btn.closest('li').dataset.id;
  const s = state.solves.find(x => x.id === id);
  if (btn.dataset.pen === 'del') deleteSolve(id);
  else setPenalty(id, s.penalty === btn.dataset.pen ? null : btn.dataset.pen);
});

async function setPenalty(id, penalty) {
  try {
    const { solve } = await api('PATCH', `/api/solves/${id}`, { penalty });
    const i = state.solves.findIndex(s => s.id === id);
    state.solves[i] = solve;
    if (i === state.solves.length - 1 && state.phase === 'stopped') $('timer').textContent = fmt(eff(solve));
    renderAll();
  } catch (err) { toast(err.message); }
}
async function deleteSolve(id) {
  try {
    await api('DELETE', `/api/solves/${id}`);
    state.solves = state.solves.filter(s => s.id !== id);
    renderAll();
  } catch (err) { toast(err.message); }
}
$('clearAll').addEventListener('click', async () => {
  if (!state.solves.length || !confirm('Delete ALL your solves? This cannot be undone.')) return;
  await api('DELETE', '/api/solves').catch(err => toast(err.message));
  state.solves = [];
  setPhase('idle');
  renderAll();
});

// action buttons under the timer act on the most recent solve
function renderLastActions() {
  const last = state.solves[state.solves.length - 1];
  const show = state.phase === 'stopped' && last;
  $('lastActions').classList.toggle('hidden', !show);
  if (!show) return;
  $('lastActions').querySelectorAll('button').forEach(b => {
    const p = b.dataset.pen;
    b.classList.toggle('on', (p === 'ok' && !last.penalty) || p === last.penalty);
  });
}
$('lastActions').addEventListener('click', e => {
  e.stopPropagation();
  const btn = e.target.closest('button');
  const last = state.solves[state.solves.length - 1];
  if (!btn || !last) return;
  const p = btn.dataset.pen;
  if (p === 'del') { deleteSolve(last.id); setPhase('idle'); $('timer').textContent = '0.00'; }
  else setPenalty(last.id, p === 'ok' ? null : p);
});

// ---------- backup / restore (move times between devices) ----------
$('exportBtn').addEventListener('click', () => {
  const data = Store.exportData();
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `cubevoice-${data.username}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const added = Store.importData(JSON.parse(await file.text()));
    state.solves = (await api('GET', '/api/solves')).solves;
    renderAll();
    toast(`Imported ${added} solve${added === 1 ? '' : 's'} ✔`, 4000, true);
  } catch (err) {
    toast(err instanceof SyntaxError ? "That file isn't a CubeVoice backup" : err.message);
  }
});

// ======================================================================
//  SCRAMBLE
// ======================================================================
function newScramble() {
  state.scramble = Cube.scramble();
  $('scramble').innerHTML = state.scramble.split(' ')
    .map((m, i) => `<span style="animation-delay:${i * 22}ms">${m}</span>`).join(' ');
  Cube.renderNet($('net'), state.scramble);
}
$('newScramble').addEventListener('click', e => { e.stopPropagation(); if (state.phase !== 'running') newScramble(); });

// ======================================================================
//  TIMER
// ======================================================================
const PHASE_TEXT = {
  idle: ['READY', 'Say <b>"start"</b> — or press <kbd>Space</kbd>'],
  armed: ['RELEASE TO START', 'Let go of <kbd>Space</kbd> to start'],
  running: ['SOLVING', 'Say <b>"done"</b> — or press any key · <kbd>Esc</kbd> cancels'],
  stopped: ['SAVED', 'Say <b>"start"</b> for the next solve'],
};
function setPhase(p) {
  state.phase = p;
  const card = $('timerCard');
  card.classList.remove('idle', 'armed', 'running', 'stopped');
  card.classList.add(p);
  $('statePill').textContent = PHASE_TEXT[p][0];
  $('hint').innerHTML = PHASE_TEXT[p][1];
  renderLastActions();
}

function startTimer(at = performance.now()) {
  if (state.phase === 'running') return;
  state.startAt = at;
  setPhase('running');
  $('prBanner').textContent = '';
  const tick = () => {
    $('timer').textContent = fmt(performance.now() - state.startAt, 2);
    state.raf = requestAnimationFrame(tick);
  };
  tick();
}

async function stopTimer(at = performance.now()) {
  if (state.phase !== 'running') return;
  cancelAnimationFrame(state.raf);
  const time = Math.max(1, at - state.startAt);
  $('timer').textContent = fmt(time, 2);
  setPhase('stopped');
  const scramble = state.scramble;
  newScramble();

  const before = computeStats(state.solves);
  try {
    const { solve } = await api('POST', '/api/solves', { time, scramble });
    state.solves.push(solve);
  } catch (err) {
    toast('Could not save solve: ' + err.message);
    if (err.status === 401) showAuth();
    return;
  }
  const after = computeStats(state.solves);
  checkPRs(before, after);
  renderHistory();
  drawChart(true);
  renderLastActions();
}

function cancelTimer() {
  if (state.phase !== 'running') return;
  cancelAnimationFrame(state.raf);
  $('timer').textContent = '0.00';
  setPhase('idle');
}

function checkPRs(before, after) {
  const beat = (k, prev) => after[k] != null && after[k] !== Infinity && (prev == null || after[k] < prev);
  const hits = [];
  if (before.count > 0 && beat('pb', before.pb)) hits.push(['pb', 'NEW PB SINGLE!']);
  if (beat('bestAo5', before.bestAo5) && before.bestAo5 != null) hits.push(['bestAo5', 'NEW BEST AO5!']);
  if (beat('bestAo12', before.bestAo12) && before.bestAo12 != null) hits.push(['bestAo12', 'NEW BEST AO12!']);
  renderTiles(hits.map(h => h[0]));
  if (!hits.length) return;
  const b = $('prBanner');
  b.textContent = '🏆 ' + hits.map(h => h[1]).join('  ');
  b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  confetti(hits[0][0] === 'pb' ? 220 : 120);
}

// ---------- keyboard + tap controls ----------
let ignoreKeyUp = false;
const typing = e => e.target.matches('input, textarea');

document.addEventListener('keydown', e => {
  if (!state.user || typing(e) || e.repeat) return;
  if (state.phase === 'running') {
    e.preventDefault();
    if (e.key === 'Escape') cancelTimer(); else { stopTimer(); ignoreKeyUp = true; }
    return;
  }
  if (e.code === 'Space') { e.preventDefault(); setPhase('armed'); }
});
document.addEventListener('keyup', e => {
  if (!state.user || typing(e)) return;
  if (e.code === 'Space') e.preventDefault(); // don't "click" a focused button
  if (ignoreKeyUp) { ignoreKeyUp = false; return; }
  if (e.code === 'Space' && state.phase === 'armed') startTimer();
});
// touch/click on the timer card (phones, tablets)
$('timerCard').addEventListener('pointerdown', e => {
  if (e.target.closest('button')) return;
  if (state.phase === 'running') { stopTimer(); ignoreKeyUp = true; }
  else setPhase('armed');
});
$('timerCard').addEventListener('pointerup', e => {
  if (e.target.closest('button')) return;
  if (ignoreKeyUp) { ignoreKeyUp = false; return; }
  if (state.phase === 'armed') startTimer();
});

// ======================================================================
//  VOICE CONTROL
//  - SpeechRecognition hears the words "start" / "done"
//  - an AnalyserNode watches the volume so we know WHEN you started
//    speaking; recognition is ~0.5s late, so we back-date to that moment.
// ======================================================================
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const START_WORDS = /^(start|starts|started|starting|go)$/;
const DONE_WORDS = /^(done|dun|stop|stopped|finish|finished)$/;
let rec = null, audioCtx = null, analyser = null, micStream = null, meterRaf = 0;
let seenWords = new Map(); // result index -> number of words already handled
const onsets = [];         // timestamps (performance.now) where your voice started

$('micBtn').addEventListener('click', () => (state.mic ? stopMic() : startMic()));

const UA = navigator.userAgent;
const IS_IOS = /iPad|iPhone|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IOS_BROWSER = /CriOS/.test(UA) ? 'Chrome' : /EdgiOS/.test(UA) ? 'Edge' : /FxiOS/.test(UA) ? 'Firefox' : 'Safari';

// Explain exactly why the mic failed and how to fix it on this device.
function micHelp(err) {
  const name = (err && (err.name || err.error)) || 'Error';
  if (name === 'NotFoundError' || name === 'audio-capture' && !IS_IOS)
    return "No microphone found. Plug one in (or check it isn't muted), then try again.";
  if (name === 'NotReadableError')
    return 'Another app is using the microphone (FaceTime, Discord, Zoom…). Close it and try again.';
  if (name === 'NotAllowedError' || name === 'not-allowed' || name === 'service-not-allowed' || name === 'SecurityError') {
    if (IS_IOS) return `The mic is blocked before the website can even ask. Fix it on the iPad:\n` +
      `1. Open the Settings app → scroll down to ${IOS_BROWSER} → turn on Microphone` +
      (IOS_BROWSER === 'Safari' ? ' (Settings → Apps → Safari → Microphone → Ask/Allow)' : '') + `.\n` +
      `2. Check Settings → Screen Time → Content & Privacy Restrictions → Microphone is set to Allow.\n` +
      `3. Speech: Settings → General → Keyboard → Enable Dictation must be on.\n` +
      `4. Fully close ${IOS_BROWSER} (swipe it away), reopen this page, tap Turn on mic.`;
    return 'The mic is blocked for this site. Click the icon at the left of the address bar → ' +
      'Site settings → Microphone → Allow, then reload the page. Also check your computer allows the browser to use the mic.';
  }
  return `Couldn't start the mic (${name}). Try reloading the page.`;
}

let micErr = null; // the getUserMedia error, if voice is running without the sound meter

async function startMic() {
  if (!window.isSecureContext || !navigator.mediaDevices) {
    toast('The mic only works on https:// sites. Turn on HTTPS / SSL for your domain, then open https://' + location.host, 9000);
    return;
  }
  if (!SR) {
    toast(IS_IOS ? `${IOS_BROWSER} on this iPad has no speech recognition. Try Safari, or use the spacebar / tap the timer.`
      : 'Voice needs Chrome or Edge (this browser has no speech recognition). Spacebar still works!', 9000);
    return;
  }
  // Make the AudioContext now, while we're still inside the tap (iPad requires that).
  const AC = window.AudioContext || window.webkitAudioContext;
  audioCtx = new AC();
  audioCtx.resume?.();
  micErr = null;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    // No raw mic access. Speech recognition has its own permission, so still try it
    // (just without the sound meter and latency fix).
    console.warn('getUserMedia failed:', err);
    micErr = err;
    audioCtx.close(); audioCtx = null;
  }
  state.mic = true;
  $('micBtn').classList.add('on');
  $('micBtn').setAttribute('aria-pressed', 'true');
  $('micLabel').textContent = 'Listening…';

  if (micStream) startMeter();
  startRecognition();
}

function startMeter() {
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  audioCtx.createMediaStreamSource(micStream).connect(analyser);
  runMeter();
}
function stopMeter() {
  if (micStream) micStream.getTracks().forEach(t => t.stop());
  if (audioCtx) audioCtx.close();
  cancelAnimationFrame(meterRaf);
  micStream = audioCtx = analyser = null;
  drawMeter([]);
}

function startRecognition() {
  rec = new SR();
  rec.continuous = true;
  rec.interimResults = true; // react as soon as the word appears, not after the sentence ends
  rec.lang = 'en-US';
  rec.maxAlternatives = 1;
  rec.onresult = onSpeech;
  rec.onstart = () => {
    if (micErr) toast('Voice is on ✔ (sound meter and latency fix are off on this device)', 5000, true);
    micErr = null;
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      toast(micHelp(micErr || e), 30000);
      stopMic();
    } else if (e.error === 'audio-capture' && micStream) {
      // some devices (iPad) can't share the mic between the meter and speech: drop the meter
      stopMeter();
    } else if (e.error === 'audio-capture') {
      toast(micHelp(micErr || e), 30000);
      stopMic();
    } else if (e.error === 'network') {
      toast('Speech recognition needs internet (your browser sends the audio to its speech service).');
    }
  };
  rec.onend = () => { // recognition stops after silence — keep it alive
    seenWords = new Map();
    if (state.mic) setTimeout(() => { try { rec && rec.start(); } catch {} }, 150);
  };
  try { rec.start(); } catch (err) { toast(micHelp(err), 30000); stopMic(); }
}

function stopMic() {
  state.mic = false;
  $('micBtn').classList.remove('on');
  $('micBtn').setAttribute('aria-pressed', 'false');
  $('micLabel').textContent = 'Turn on mic';
  if (rec) { rec.onend = null; try { rec.stop(); } catch {} rec = null; }
  stopMeter();
}

function onSpeech(e) {
  for (let i = e.resultIndex; i < e.results.length; i++) {
    const text = e.results[i][0].transcript.toLowerCase();
    $('heard').textContent = text.trim() || '…';
    const words = text.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
    const done = seenWords.get(i) || 0;
    const fresh = words.slice(Math.min(done, words.length));
    seenWords.set(i, Math.max(done, words.length));
    for (const w of fresh) handleWord(w);
  }
}

function handleWord(w) {
  const now = performance.now();
  if (START_WORDS.test(w) && (state.phase === 'idle' || state.phase === 'stopped')) {
    startTimer(voiceTime(now, 0));
    flashHeard();
  } else if (DONE_WORDS.test(w) && state.phase === 'running') {
    stopTimer(voiceTime(now, state.startAt + 500));
    flashHeard();
  }
}

// Find when you actually began saying the word (latest voice onset in the last 1.5s).
function voiceTime(now, notBefore) {
  if (!$('compensate').checked) return now;
  for (let i = onsets.length - 1; i >= 0; i--) {
    const t = onsets[i];
    if (t > now) continue;
    if (now - t > 1500) break;
    if (t > notBefore) return t;
  }
  return now;
}

function flashHeard() {
  const h = $('heard');
  h.style.color = 'var(--good)';
  setTimeout(() => (h.style.color = ''), 600);
}

// --- volume meter + onset detector ---
let noiseFloor = 0.01, quietSince = 0, wasLoud = false;
function runMeter() {
  const buf = new Float32Array(analyser.fftSize);
  const freq = new Uint8Array(analyser.frequencyBinCount);
  const loop = () => {
    if (!analyser) return;
    analyser.getFloatTimeDomainData(buf);
    analyser.getByteFrequencyData(freq);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const rms = Math.sqrt(sum / buf.length);
    const now = performance.now();
    const threshold = Math.max(0.015, noiseFloor * 3);
    if (rms > threshold) {
      if (!wasLoud && now - quietSince > 120) {
        onsets.push(now);
        if (onsets.length > 30) onsets.shift();
      }
      wasLoud = true;
    } else {
      if (wasLoud) quietSince = now;
      wasLoud = false;
      noiseFloor = noiseFloor * 0.98 + rms * 0.02; // slowly learn background noise
    }
    drawMeter(freq, rms > threshold);
    meterRaf = requestAnimationFrame(loop);
  };
  loop();
}

function drawMeter(freq, loud) {
  const c = $('meter');
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const bars = 32, gap = 3, bw = (w - gap * (bars - 1)) / bars;
  for (let i = 0; i < bars; i++) {
    const v = freq.length ? freq[Math.floor((i / bars) * freq.length * 0.5)] / 255 : 0;
    const bh = Math.max(3, v * h);
    const grad = g.createLinearGradient(0, h, 0, 0);
    grad.addColorStop(0, loud ? '#3dff9e' : '#36e2ff');
    grad.addColorStop(1, '#b45cff');
    g.fillStyle = grad;
    g.beginPath();
    g.roundRect(i * (bw + gap), (h - bh) / 2, bw, bh, 2);
    g.fill();
  }
}

// ======================================================================
//  CHART (canvas, with crosshair tooltip)
// ======================================================================
let chartGeom = null, chartAnim = 0;
function drawChart(animate = false) {
  const canvas = $('chart');
  const solves = state.solves;
  const start = performance.now();
  cancelAnimationFrame(chartAnim);
  const frame = () => {
    const p = animate ? Math.min(1, (performance.now() - start) / 700) : 1;
    paintChart(canvas, solves, 1 - Math.pow(1 - p, 3));
    if (p < 1) chartAnim = requestAnimationFrame(frame);
  };
  frame();
}

function paintChart(canvas, solves, progress, hoverIdx = null) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  if (canvas.width !== W * dpr || canvas.height !== H * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);

  const pad = { l: 52, r: 12, t: 10, b: 24 };
  const singles = solves.map(eff).map(t => (t === Infinity ? null : t));
  const ao5s = solves.map((_, i) => { const a = aoAt(solves, 5, i + 1); return a === Infinity ? null : a; });
  const vals = singles.filter(v => v != null);
  g.font = '500 11px JetBrains Mono, monospace';

  if (vals.length < 2) {
    g.fillStyle = '#9aa0c8';
    g.textAlign = 'center';
    g.font = '600 15px Rajdhani, sans-serif';
    g.fillText('Do 2+ solves to see your progress graph', W / 2, H / 2);
    chartGeom = null;
    return;
  }

  let lo = Math.min(...vals), hi = Math.max(...vals);
  const span = Math.max(hi - lo, 1000);
  lo = Math.max(0, lo - span * 0.1); hi = hi + span * 0.1;
  const n = solves.length;
  const x = i => pad.l + (n === 1 ? 0 : (i / (n - 1)) * (W - pad.l - pad.r));
  const y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);

  // grid + y labels (recessive)
  const step = niceStep((hi - lo) / 4);
  g.strokeStyle = 'rgba(255,255,255,0.06)';
  g.fillStyle = '#9aa0c8';
  g.textAlign = 'right';
  g.lineWidth = 1;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    g.beginPath(); g.moveTo(pad.l, y(v)); g.lineTo(W - pad.r, y(v)); g.stroke();
    g.fillText(fmt(v, step < 1000 ? 1 : 0), pad.l - 8, y(v) + 4);
  }
  // x labels
  g.textAlign = 'center';
  const xs = Math.max(1, Math.ceil(n / 8));
  for (let i = 0; i < n; i += xs) g.fillText('#' + (i + 1), x(i), H - 6);

  // reveal animation: clip left → right
  g.save();
  g.beginPath(); g.rect(0, 0, pad.l + (W - pad.l) * progress, H); g.clip();

  const line = (data, color, width) => {
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round';
    g.beginPath();
    let pen = false;
    data.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      pen ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v));
      pen = true;
    });
    g.stroke();
  };
  // soft glow under singles
  const grad = g.createLinearGradient(0, pad.t, 0, H - pad.b);
  grad.addColorStop(0, 'rgba(58,168,216,0.22)');
  grad.addColorStop(1, 'rgba(58,168,216,0)');
  g.fillStyle = grad;
  g.beginPath();
  let first = true;
  singles.forEach((v, i) => { if (v != null) { first ? g.moveTo(x(i), y(v)) : g.lineTo(x(i), y(v)); first = false; } });
  g.lineTo(x(n - 1), H - pad.b); g.lineTo(x(0), H - pad.b); g.closePath(); g.fill();

  line(singles, '#3aa8d8', 2);
  line(ao5s, '#d0802a', 2);

  // PB markers (each time the record dropped), with a surface ring
  let best = Infinity;
  singles.forEach((v, i) => {
    if (v == null || v >= best) return;
    best = v;
    g.beginPath(); g.arc(x(i), y(v), 5, 0, Math.PI * 2);
    g.fillStyle = '#ffd84a'; g.fill();
    g.lineWidth = 2; g.strokeStyle = '#141428'; g.stroke();
  });
  g.restore();

  // crosshair for hover
  if (hoverIdx != null) {
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x(hoverIdx), pad.t); g.lineTo(x(hoverIdx), H - pad.b); g.stroke();
    for (const [data, color] of [[singles, '#3aa8d8'], [ao5s, '#d0802a']]) {
      const v = data[hoverIdx];
      if (v == null) continue;
      g.beginPath(); g.arc(x(hoverIdx), y(v), 5, 0, Math.PI * 2);
      g.fillStyle = color; g.fill(); g.lineWidth = 2; g.strokeStyle = '#141428'; g.stroke();
    }
  }
  chartGeom = { x, y, n, pad, W, singles, ao5s };
}

function niceStep(raw) {
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow;
}

$('chart').addEventListener('pointermove', e => {
  if (!chartGeom) return;
  const r = e.currentTarget.getBoundingClientRect();
  const mx = e.clientX - r.left;
  const { n, pad, W } = chartGeom;
  const i = Math.max(0, Math.min(n - 1, Math.round(((mx - pad.l) / (W - pad.l - pad.r)) * (n - 1))));
  paintChart($('chart'), state.solves, 1, i);
  const s = state.solves[i];
  const tip = $('tooltip');
  const a = chartGeom.ao5s[i];
  tip.innerHTML = `<b>Solve #${i + 1}</b><br><i style="background:#3aa8d8"></i>Single ${fmt(eff(s))}${s.penalty === '+2' ? ' (+2)' : ''}` +
    (a != null ? `<br><i style="background:#d0802a"></i>Ao5 ${fmt(a)}` : '') +
    `<br><span style="color:#9aa0c8">${new Date(s.date).toLocaleString()}</span>`;
  tip.classList.remove('hidden');
  const tx = Math.max(90, Math.min(W - 90, chartGeom.x(i)));
  const v = chartGeom.singles[i] ?? a;
  tip.style.left = tx + 'px';
  tip.style.top = (v != null ? chartGeom.y(v) : 40) + 'px';
});
$('chart').addEventListener('pointerleave', () => {
  $('tooltip').classList.add('hidden');
  paintChart($('chart'), state.solves, 1);
});
window.addEventListener('resize', () => state.user && paintChart($('chart'), state.solves, 1));

// ======================================================================
//  EFFECTS: floating-cube background + confetti
// ======================================================================
(function background() {
  const c = $('bg'), g = c.getContext('2d');
  const colors = Object.values(Cube.COLORS);
  let W, H, parts = [];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = innerWidth; H = innerHeight;
    c.width = W * dpr; c.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round((W * H) / 38000);
    parts = Array.from({ length: count }, () => ({
      x: Math.random() * W, y: Math.random() * H,
      s: 6 + Math.random() * 16, a: Math.random() * 6.28,
      va: (Math.random() - 0.5) * 0.01, vy: -0.1 - Math.random() * 0.3,
      c: colors[Math.floor(Math.random() * colors.length)], o: 0.05 + Math.random() * 0.12,
    }));
  }
  function loop() {
    g.clearRect(0, 0, W, H);
    const boost = state.phase === 'running' ? 3 : 1; // things speed up while you solve
    for (const p of parts) {
      p.y += p.vy * boost; p.a += p.va * boost;
      if (p.y < -30) { p.y = H + 30; p.x = Math.random() * W; }
      g.save();
      g.translate(p.x, p.y); g.rotate(p.a);
      g.globalAlpha = p.o;
      g.fillStyle = p.c;
      g.beginPath(); g.roundRect(-p.s / 2, -p.s / 2, p.s, p.s, p.s * 0.2); g.fill();
      g.restore();
    }
    if (!reduce) requestAnimationFrame(loop);
  }
  addEventListener('resize', resize);
  resize(); loop();
})();

function confetti(count) {
  const c = $('confetti'), g = c.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const colors = [...Object.values(Cube.COLORS), '#36e2ff', '#b45cff'];
  const parts = Array.from({ length: count }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 200, y: innerHeight * 0.45,
    vx: (Math.random() - 0.5) * 18, vy: -Math.random() * 16 - 4,
    s: 5 + Math.random() * 7, a: Math.random() * 6.28, va: (Math.random() - 0.5) * 0.4,
    c: colors[Math.floor(Math.random() * colors.length)],
  }));
  const t0 = performance.now();
  (function loop() {
    const t = performance.now() - t0;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.45; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      g.save(); g.translate(p.x, p.y); g.rotate(p.a);
      g.globalAlpha = Math.max(0, 1 - t / 3000);
      g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      g.restore();
    }
    if (t < 3000) requestAnimationFrame(loop); else g.clearRect(0, 0, innerWidth, innerHeight);
  })();
}

// ======================================================================
//  BOOT: if "remember me" cookie is still valid, skip the login screen
// ======================================================================
(async () => {
  try {
    const { username } = await api('GET', '/api/me');
    await enterApp(username);
  } catch {
    showAuth();
  }
  if (!SR) $('micLabel').textContent = 'Voice: use Chrome/Edge';
  if (!window.isSecureContext) document.querySelectorAll('.https-warn').forEach(el => el.classList.remove('hidden'));
  if (location.protocol === 'file:') toast('Tip: voice works best when the site is on your domain (https), not opened as a file.', 7000);
})();
