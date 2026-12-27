'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { defaultOutfit, sanitizeOutfit } = require('../game/data');

const DATA_DIR = path.join(__dirname);
const DB_FILE = path.join(DATA_DIR, 'db.json');

const SESSION_COOKIE = 'ctp_sid';

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function loadDb() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      return {
        nextUserId: parsed.nextUserId || 1,
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
        matches: Array.isArray(parsed.matches) ? parsed.matches : [],
        friends: Array.isArray(parsed.friends) ? parsed.friends : [],
        reports: Array.isArray(parsed.reports) ? parsed.reports : [],
      };
    }
  } catch (e) {
    console.warn('Could not read local db.json, initializing fresh store:', e.message);
  }
  return { nextUserId: 1, users: [], sessions: {}, matches: [], friends: [], reports: [] };
}

let db = loadDb();
let saveTimer = null;

function saveDb() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
    } catch (e) {
      console.warn('Failed to save db.json:', e.message);
    }
  }, 100);
}

function saveDbSync() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
  } catch (e) {
    console.warn('Failed to save db.json:', e.message);
  }
}

function publicShopFor(user) {
  return {
    userId: user.id,
    enabled: false,
    sets: {},
    names: {},
    featured: [],
    gifts: [],
    rename: {
      displayName: user.displayName,
      cards: 99,
      freeAt: 0,
      price: 0,
      pending: null,
    },
  };
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    outfit: sanitizeOutfit(user.outfit),
    isAdmin: !!user.isAdmin,
    isTester: !!user.isTester,
    wins: user.wins || 0,
    games: user.games || 0,
    gamesPlayed: user.games || 0,
    coins: user.coins || 0,
    createdAt: user.createdAt,
    termsOk: true,
    privacyOk: true,
    shop: publicShopFor(user),
  };
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function getSessionUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE];
  if (!sid) return null;
  const userId = db.sessions[sid];
  if (!userId) return null;
  return db.users.find((u) => u.id === userId) || null;
}

function createSession(userId) {
  const sid = crypto.randomBytes(32).toString('hex');
  db.sessions[sid] = userId;
  saveDb();
  return sid;
}

function destroySession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE];
  if (sid && db.sessions[sid]) {
    delete db.sessions[sid];
    saveDb();
  }
}

function cookieHeaderFor(req, sid, maxAge = 60 * 60 * 24 * 30) {
  const isHttps = String(req.headers['x-forwarded-proto'] || '').includes('https');
  let cookie = `${SESSION_COOKIE}=${encodeURIComponent(sid)}; Path=/; HttpOnly; Max-Age=${maxAge}`;
  if (isHttps) {
    cookie += '; SameSite=None; Secure; Partitioned';
  } else {
    cookie += '; SameSite=Lax';
  }
  return cookie;
}

function clearCookieHeader(req) {
  return cookieHeaderFor(req, '', 0);
}

function findUserByUsername(username) {
  const norm = String(username || '').trim().toLowerCase();
  return db.users.find((u) => u.username.toLowerCase() === norm) || null;
}

function findUserByDisplayName(displayName) {
  const norm = String(displayName || '').trim().toLowerCase();
  return db.users.find((u) => u.displayName.toLowerCase() === norm) || null;
}

function registerUser({ username, displayName, password }) {
  const u = String(username || '').trim();
  const d = String(displayName || u).trim();
  const p = String(password || '');

  if (u.length < 2 || u.length > 24) {
    return { error: 'Tên đăng nhập cần từ 2 đến 24 ký tự.', status: 400 };
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(u)) {
    return { error: 'Tên đăng nhập chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.', status: 400 };
  }
  if (d.length < 1 || d.length > 24) {
    return { error: 'Tên hiển thị cần từ 1 đến 24 ký tự.', status: 400 };
  }
  if (p.length < 4) {
    return { error: 'Mật khẩu cần ít nhất 4 ký tự.', status: 400 };
  }
  if (findUserByUsername(u)) {
    return { error: 'Tên đăng nhập này đã có người dùng.', status: 409 };
  }

  const isFirst = db.users.length === 0;
  const user = {
    id: db.nextUserId++,
    username: u,
    displayName: d,
    passwordHash: hashPassword(p),
    outfit: defaultOutfit(),
    isAdmin: isFirst,
    isTester: isFirst,
    wins: 0,
    games: 0,
    coins: 0,
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  saveDbSync();
  return { user };
}

function loginUser({ username, password }) {
  const user = findUserByUsername(username);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return { error: 'Sai tên đăng nhập hoặc mật khẩu.', status: 401 };
  }
  return { user };
}

function updateUserOutfit(user, outfit) {
  user.outfit = sanitizeOutfit(outfit);
  saveDb();
  return user;
}

function updateUserName(user, newName) {
  const d = String(newName || '').trim();
  if (d.length < 1 || d.length > 24) {
    return { error: 'Tên hiển thị cần từ 1 đến 24 ký tự.', status: 400 };
  }
  user.displayName = d;
  saveDb();
  return { user };
}

function updateUserPassword(user, oldPass, newPass) {
  if (!verifyPassword(oldPass, user.passwordHash)) {
    return { error: 'Mật khẩu hiện tại không đúng.', status: 400 };
  }
  if (String(newPass || '').length < 4) {
    return { error: 'Mật khẩu mới cần ít nhất 4 ký tự.', status: 400 };
  }
  user.passwordHash = hashPassword(newPass);
  saveDb();
  return { ok: true };
}

function deleteUser(user, password) {
  if (!verifyPassword(password, user.passwordHash)) {
    return { error: 'Mật khẩu không đúng.', status: 400 };
  }
  db.users = db.users.filter((u) => u.id !== user.id);
  for (const [sid, uid] of Object.entries(db.sessions)) {
    if (uid === user.id) delete db.sessions[sid];
  }
  saveDbSync();
  return { ok: true };
}

function recordMatch({ code, mode, reason, winnerUserId, players, minutes, finishedAt }) {
  const id = Date.now() + Math.floor(Math.random() * 1000);
  const entry = {
    id,
    code,
    mode,
    reason,
    minutes,
    finishedAt: finishedAt || new Date().toISOString(),
    winnerUserId,
    players: players.map((p) => ({
      userId: p.userId,
      name: p.name,
      color: p.color,
      team: p.team || 0,
      netWorth: p.netWorth || 0,
      bankrupt: !!p.bankrupt,
      rank: p.rank || 0,
    })),
  };
  db.matches.unshift(entry);
  if (db.matches.length > 500) db.matches.length = 500;

  for (const p of players) {
    if (p.userId > 0) {
      const u = db.users.find((x) => x.id === p.userId);
      if (u) {
        u.games = (u.games || 0) + 1;
        if (p.rank === 1) u.wins = (u.wins || 0) + 1;
        u.coins = Math.max(u.coins || 0, p.netWorth || 0);
      }
    }
  }
  saveDb();
}

function getMatchesForUser(userId, before = 0) {
  const all = db.matches
    .filter((m) => m.players.some((p) => p.userId === userId))
    .filter((m) => !before || m.id < Number(before));
  const list = all.slice(0, 20);
  return { matches: list, more: all.length > 20 };
}

function getLeaderboard(board = 'wins', currentUser = null) {
  const scoreOf = (u) => {
    if (board === 'coins' || board === 'rich') return u.coins || 0;
    if (board === 'rate') return u.games ? Math.round((100 * (u.wins || 0)) / u.games) : 0;
    return u.wins || 0;
  };
  const outfitHead = (u) => {
    const o = sanitizeOutfit(u.outfit);
    const g = o.gender === 1 ? 'm' : 'f';
    return { gender: o.gender, costume: o[g]?.head || 0 };
  };
  const eligible = db.users.filter((u) => {
    if (board === 'rich' || board === 'coins') return (u.games || 0) > 0;
    if (board === 'rate') return (u.games || 0) >= 20 && (u.wins || 0) > 0;
    return (u.wins || 0) > 0;
  });
  const sorted = [...eligible].sort((a, b) => scoreOf(b) - scoreOf(a) || (b.games || 0) - (a.games || 0));
  const entries = sorted.slice(0, 20).map((u) => ({
    id: u.id,
    displayName: u.displayName,
    username: u.username,
    score: scoreOf(u),
    wins: u.wins || 0,
    games: u.games || 0,
    ...outfitHead(u),
  }));
  const meIdx = currentUser ? sorted.findIndex((u) => u.id === currentUser.id) : -1;
  const me = currentUser
    ? {
        rank: meIdx >= 0 ? meIdx + 1 : 0,
        score: meIdx >= 0 ? scoreOf(currentUser) : 0,
        ...outfitHead(currentUser),
      }
    : { rank: 0, score: 0, gender: 0, costume: 0 };
  return { entries, me };
}

function getAllUsers() {
  return db.users;
}

function addReport(report) {
  db.reports.push({ ...report, at: new Date().toISOString() });
  saveDb();
}

module.exports = {
  SESSION_COOKIE,
  getSessionUser,
  createSession,
  destroySession,
  cookieHeaderFor,
  clearCookieHeader,
  publicUser,
  publicShopFor,
  registerUser,
  loginUser,
  findUserByUsername,
  findUserByDisplayName,
  updateUserOutfit,
  updateUserName,
  updateUserPassword,
  deleteUser,
  recordMatch,
  getMatchesForUser,
  getLeaderboard,
  getAllUsers,
  addReport,
};
