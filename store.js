// Local "backend": accounts + solves saved in this browser (localStorage).
// No server needed, so the whole site is just static files.
// app.js talks to it with the same api(method, url, body) calls it used for the old server.
'use strict';

const Store = (() => {
  const USERS = 'cv_users';
  const SESSION = 'cv_session';
  const solvesKey = u => 'cv_solves_' + u;
  const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;

  const read = (k, fallback) => {
    try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; }
  };
  const write = (k, v) => {
    try { localStorage.setItem(k, JSON.stringify(v)); }
    catch { throw fail(507, 'Browser storage is full or blocked (private mode?)'); }
  };
  const fail = (status, msg) => Object.assign(new Error(msg), { status });
  const randomHex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
  const _testHash = (pw, salt, it) => toHex(pbkdf2Sha256(new TextEncoder().encode(pw), new TextEncoder().encode(salt), it));

  // Password hashing with PBKDF2-SHA256. Uses the browser's fast built-in version
  // (crypto.subtle) when the site is on https; on plain http browsers hide it,
  // so we fall back to the same math in plain JavaScript (same result either way).
  async function hash(password, salt) {
    const enc = new TextEncoder();
    if (window.crypto && crypto.subtle) {
      const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: enc.encode(salt), iterations: 150000, hash: 'SHA-256' }, key, 256);
      return toHex(new Uint8Array(bits));
    }
    return toHex(pbkdf2Sha256(enc.encode(password), enc.encode(salt), 150000));
  }
  const toHex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

  // --- pure-JS SHA-256 / HMAC / PBKDF2 (only used on http) ---
  const K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  const IV = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const W = new Uint32Array(64);
  function compress(H, block) { // block: Uint32Array(16)
    for (let i = 0; i < 16; i++) W[i] = block[i];
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  function sha256(bytes) {
    const len = bytes.length, total = Math.ceil((len + 9) / 64) * 64;
    const buf = new Uint8Array(total);
    buf.set(bytes); buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 4, len * 8); dv.setUint32(total - 8, Math.floor(len / 0x20000000));
    const H = Int32Array.from(IV), block = new Uint32Array(16);
    for (let o = 0; o < total; o += 64) {
      for (let i = 0; i < 16; i++) block[i] = dv.getUint32(o + i * 4);
      compress(H, block);
    }
    const out = new Uint8Array(32), odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
    return out;
  }
  function pbkdf2Sha256(password, salt, iterations) {
    let key = password.length > 64 ? sha256(password) : password;
    const k = new Uint8Array(64); k.set(key);
    const ipad = k.map(b => b ^ 0x36), opad = k.map(b => b ^ 0x5c);
    // pre-hash the pads once, then each HMAC is just 2 compressions
    const state = pad => { const H = Int32Array.from(IV), blk = new Uint32Array(16), dv = new DataView(pad.buffer);
      for (let i = 0; i < 16; i++) blk[i] = dv.getUint32(i * 4); compress(H, blk); return H; };
    const Hi = state(ipad), Ho = state(opad);
    const hmac32 = msg32 => { // HMAC of a 32-byte message given as 8 words
      const blk = new Uint32Array(16);
      blk.set(msg32); blk[8] = 0x80000000; blk[15] = (64 + 32) * 8;
      const a = Int32Array.from(Hi); compress(a, blk);
      blk.set(a); blk[8] = 0x80000000; blk[15] = (64 + 32) * 8;
      const b = Int32Array.from(Ho); compress(b, blk);
      return b;
    };
    // first round: HMAC(salt || INT(1)) — salt is arbitrary length, do it the long way
    const msg = new Uint8Array(salt.length + 4); msg.set(salt); msg[msg.length - 1] = 1;
    const inner = sha256(concat(ipad, msg));
    const u1 = sha256(concat(opad, inner));
    let U = new Int32Array(8); const dv = new DataView(u1.buffer);
    for (let i = 0; i < 8; i++) U[i] = dv.getUint32(i * 4);
    const T = Int32Array.from(U);
    for (let n = 1; n < iterations; n++) {
      U = hmac32(U);
      for (let i = 0; i < 8; i++) T[i] ^= U[i];
    }
    const out = new Uint8Array(32), odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setUint32(i * 4, T[i]);
    return out;
  }
  const concat = (a, b) => { const c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; };

  // "Remember me" → localStorage (survives closing the browser, 30 days).
  // Otherwise → sessionStorage (gone when the tab/browser closes).
  function setSession(user, remember) {
    const s = JSON.stringify({ user, expires: Date.now() + REMEMBER_MS });
    if (remember) localStorage.setItem(SESSION, s); else sessionStorage.setItem(SESSION, s);
  }
  function getSession() {
    for (const store of [sessionStorage, localStorage]) {
      try {
        const s = JSON.parse(store.getItem(SESSION));
        if (s && s.expires > Date.now() && read(USERS, {})[s.user]) return s.user;
        if (s) store.removeItem(SESSION);
      } catch {}
    }
    return null;
  }
  function clearSession() { localStorage.removeItem(SESSION); sessionStorage.removeItem(SESSION); }

  async function api(method, url, body = {}) {
    const route = `${method} ${url}`;

    if (route === 'POST /api/register' || route === 'POST /api/login') {
      const name = String(body.username || '').trim();
      const key = name.toLowerCase();
      const pw = String(body.password || '');
      if (!/^[a-zA-Z0-9_\-]{3,20}$/.test(name)) throw fail(400, 'Username: 3-20 letters, numbers, _ or -');
      if (pw.length < 4) throw fail(400, 'Password must be at least 4 characters');
      const users = read(USERS, {});
      if (route === 'POST /api/register') {
        if (users[key]) throw fail(409, 'That username is taken on this device');
        const salt = randomHex(16);
        users[key] = { name, salt, hash: await hash(pw, salt), created: Date.now() };
        write(USERS, users);
        if (!read(solvesKey(key), null)) write(solvesKey(key), []);
      } else {
        const u = users[key];
        if (!u || (await hash(pw, u.salt)) !== u.hash) throw fail(401, 'Wrong username or password');
      }
      setSession(key, !!body.remember);
      return { username: users[key].name };
    }

    if (route === 'POST /api/logout') { clearSession(); return { ok: true }; }

    const user = getSession();
    if (!user) throw fail(401, 'Not logged in');
    const solves = read(solvesKey(user), []);
    const saveSolves = () => write(solvesKey(user), solves);

    if (route === 'GET /api/me') return { username: read(USERS, {})[user].name };
    if (route === 'GET /api/solves') return { solves };
    if (route === 'POST /api/solves') {
      const solve = {
        id: randomHex(8), time: Math.round(body.time),
        penalty: ['+2', 'DNF'].includes(body.penalty) ? body.penalty : null,
        scramble: String(body.scramble || ''), date: Date.now(),
      };
      solves.push(solve); saveSolves();
      return { solve };
    }
    if (route === 'DELETE /api/solves') { write(solvesKey(user), []); return { ok: true }; }

    const m = url.match(/^\/api\/solves\/([a-f0-9]+)$/);
    if (m) {
      const i = solves.findIndex(s => s.id === m[1]);
      if (i < 0) throw fail(404, 'Solve not found');
      if (method === 'PATCH') {
        solves[i].penalty = ['+2', 'DNF'].includes(body.penalty) ? body.penalty : null;
        saveSolves();
        return { solve: solves[i] };
      }
      if (method === 'DELETE') { solves.splice(i, 1); saveSolves(); return { ok: true }; }
    }
    throw fail(404, 'Unknown route');
  }

  // Backup file: lets you move your times to another device/browser.
  function exportData() {
    const user = getSession();
    return { app: 'CubeVoice', version: 1, username: read(USERS, {})[user].name, exported: Date.now(), solves: read(solvesKey(user), []) };
  }
  function importData(data) {
    const user = getSession();
    if (!user) throw fail(401, 'Not logged in');
    if (!data || !Array.isArray(data.solves)) throw fail(400, "That file isn't a CubeVoice backup");
    const solves = read(solvesKey(user), []);
    const have = new Set(solves.map(s => s.id));
    let added = 0;
    for (const s of data.solves) {
      if (!s || typeof s.time !== 'number' || !(s.time > 0)) continue;
      const id = /^[a-f0-9]{1,32}$/.test(s.id) && !have.has(s.id) ? s.id : randomHex(8);
      if (have.has(s.id)) continue; // already imported
      solves.push({
        id, time: Math.round(s.time),
        penalty: ['+2', 'DNF'].includes(s.penalty) ? s.penalty : null,
        scramble: String(s.scramble || '').slice(0, 300),
        date: typeof s.date === 'number' ? s.date : Date.now(),
      });
      have.add(id); added++;
    }
    solves.sort((a, b) => a.date - b.date);
    write(solvesKey(user), solves);
    return added;
  }

  return { api, exportData, importData, _testHash };
})();
