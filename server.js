// CubeVoice server — zero dependencies, just Node 18+.
// Stores accounts, sessions and solves in data/db.json.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const DAY = 24 * 60 * 60 * 1000;
const REMEMBER_MS = 30 * DAY; // "remember me" keeps you logged in 30 days
const SESSION_MS = 1 * DAY;   // otherwise: until the browser closes (max 1 day)

// ---------- tiny JSON "database" ----------
let db = { users: {}, sessions: {}, solves: {} };
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (fs.existsSync(DB_FILE)) {
  try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; }
  catch (e) { console.error('Could not read db.json, starting fresh:', e.message); }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE); // atomic swap so a crash can't corrupt the file
  }, 50);
}

// ---------- passwords ----------
function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return { salt, hash };
}
function checkPassword(pw, user) {
  const { hash } = hashPassword(pw, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}

// ---------- sessions ----------
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function createSession(res, username, remember) {
  const token = crypto.randomBytes(32).toString('hex');
  const ms = remember ? REMEMBER_MS : SESSION_MS;
  db.sessions[token] = { username, expires: Date.now() + ms };
  save();
  let cookie = `sid=${token}; HttpOnly; SameSite=Lax; Path=/`;
  if (remember) cookie += `; Max-Age=${Math.floor(ms / 1000)}`; // persistent cookie
  res.setHeader('Set-Cookie', cookie);
}
function getUser(req) {
  const token = parseCookies(req).sid;
  const s = token && db.sessions[token];
  if (!s) return null;
  if (s.expires < Date.now()) { delete db.sessions[token]; save(); return null; }
  return s.username;
}
// clean expired sessions every hour
setInterval(() => {
  const now = Date.now();
  for (const [t, s] of Object.entries(db.sessions)) if (s.expires < now) delete db.sessions[t];
  save();
}, 60 * 60 * 1000).unref();

// ---------- brute-force protection (per IP) ----------
const attempts = new Map();
function tooManyAttempts(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  attempts.set(ip, list);
  return list.length >= 20;
}
function recordAttempt(ip) { attempts.get(ip).push(Date.now()); }

// ---------- helpers ----------
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => {
      data += c;
      if (data.length > 1e5) { reject(new Error('too big')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); }
    });
  });
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};
function serveStatic(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}

// ---------- API ----------
async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  const ip = req.socket.remoteAddress;

  if (route === 'POST /api/register' || route === 'POST /api/login') {
    if (tooManyAttempts(ip)) return send(res, 429, { error: 'Too many tries. Wait a few minutes.' });
    recordAttempt(ip);
    const { username = '', password = '', remember = false } = await readBody(req);
    const name = String(username).trim();
    const key = name.toLowerCase();
    if (!/^[a-zA-Z0-9_\-]{3,20}$/.test(name))
      return send(res, 400, { error: 'Username: 3-20 letters, numbers, _ or -' });
    if (String(password).length < 4 || String(password).length > 200)
      return send(res, 400, { error: 'Password must be at least 4 characters' });

    if (route === 'POST /api/register') {
      if (db.users[key]) return send(res, 409, { error: 'That username is taken' });
      db.users[key] = { name, ...hashPassword(String(password)), created: Date.now() };
      db.solves[key] = [];
    } else {
      const user = db.users[key];
      if (!user || !checkPassword(String(password), user))
        return send(res, 401, { error: 'Wrong username or password' });
    }
    createSession(res, key, !!remember);
    return send(res, 200, { username: db.users[key].name });
  }

  if (route === 'POST /api/logout') {
    const token = parseCookies(req).sid;
    if (token) { delete db.sessions[token]; save(); }
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return send(res, 200, { ok: true });
  }

  // everything below needs to be logged in
  const user = getUser(req);
  if (!user) return send(res, 401, { error: 'Not logged in' });
  const solves = (db.solves[user] ||= []);

  if (route === 'GET /api/me') return send(res, 200, { username: db.users[user].name });
  if (route === 'GET /api/solves') return send(res, 200, { solves });

  if (route === 'POST /api/solves') {
    const { time, scramble = '', penalty = null } = await readBody(req);
    if (typeof time !== 'number' || !(time > 0) || time > 24 * 3600 * 1000)
      return send(res, 400, { error: 'Bad time' });
    const solve = {
      id: crypto.randomBytes(8).toString('hex'),
      time: Math.round(time),
      penalty: ['+2', 'DNF'].includes(penalty) ? penalty : null,
      scramble: String(scramble).slice(0, 300),
      date: Date.now(),
    };
    solves.push(solve);
    save();
    return send(res, 200, { solve });
  }

  const m = url.pathname.match(/^\/api\/solves\/([a-f0-9]+)$/);
  if (m) {
    const i = solves.findIndex(s => s.id === m[1]);
    if (i < 0) return send(res, 404, { error: 'Solve not found' });
    if (req.method === 'PATCH') {
      const { penalty } = await readBody(req);
      solves[i].penalty = ['+2', 'DNF'].includes(penalty) ? penalty : null;
      save();
      return send(res, 200, { solve: solves[i] });
    }
    if (req.method === 'DELETE') {
      solves.splice(i, 1);
      save();
      return send(res, 200, { ok: true });
    }
  }

  if (route === 'DELETE /api/solves') { db.solves[user] = []; save(); return send(res, 200, { ok: true }); }

  send(res, 404, { error: 'Unknown route' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    serveStatic(req, res);
  } catch (e) {
    send(res, 400, { error: e.message });
  }
}).listen(PORT, () => {
  console.log(`\n  🧊 CubeVoice running →  http://localhost:${PORT}\n`);
});
