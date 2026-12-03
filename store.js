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

  // Password hashing with PBKDF2 (built into every modern browser).
  async function hash(password, salt) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 150000, hash: 'SHA-256' }, key, 256);
    return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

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

  return { api, exportData, importData };
})();
