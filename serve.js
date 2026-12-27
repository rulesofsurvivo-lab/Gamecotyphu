#!/usr/bin/env node
// Cờ Tỷ Phú — Máy chủ độc lập (tự host hoàn toàn, không proxy ra bên ngoài)
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const {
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
  getMatchesForUser,
  getLeaderboard,
  getAllUsers,
  addReport,
} = require('./data/store');
const { PERKS_CATALOG } = require('./game/data');
const {
  rooms,
  createRoomForUser,
  quickRoomForUser,
  handleSocket,
} = require('./game/rooms');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.env': 'application/octet-stream',
};

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= 1_000_000) chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function requireAuth(req, res) {
  const user = getSessionUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Bạn chưa đăng nhập' });
    return null;
  }
  return user;
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method || 'GET';

  if (p === '/api/visit' && method === 'POST') {
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/legal' && method === 'GET') {
    return sendJson(res, 200, { terms: null, privacy: null });
  }

  if (p === '/api/perks' && method === 'GET') {
    return sendJson(res, 200, PERKS_CATALOG);
  }

  if (p === '/api/me' && method === 'GET') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, publicUser(user));
  }

  if (p === '/api/register/check' && method === 'POST') {
    const body = await readJsonBody(req);
    const u = String(body.username || '').trim();
    const d = String(body.displayName || '').trim();
    if (u && findUserByUsername(u)) {
      return sendJson(res, 409, { error: 'Tên đăng nhập này đã có người dùng.' });
    }
    if (d && findUserByDisplayName(d)) {
      return sendJson(res, 409, { error: 'Tên hiển thị này đã có người dùng.' });
    }
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/register' && method === 'POST') {
    const body = await readJsonBody(req);
    const result = registerUser(body);
    if (result.error) return sendJson(res, result.status || 400, { error: result.error });
    const sid = createSession(result.user.id);
    return sendJson(res, 201, publicUser(result.user), {
      'set-cookie': cookieHeaderFor(req, sid),
    });
  }

  if (p === '/api/login' && method === 'POST') {
    const body = await readJsonBody(req);
    const result = loginUser(body);
    if (result.error) return sendJson(res, result.status || 401, { error: result.error });
    const sid = createSession(result.user.id);
    return sendJson(res, 200, publicUser(result.user), {
      'set-cookie': cookieHeaderFor(req, sid),
    });
  }

  if (p === '/api/logout' && method === 'POST') {
    destroySession(req);
    return sendJson(res, 200, { ok: true }, {
      'set-cookie': clearCookieHeader(req),
    });
  }

  if (p === '/api/me/terms' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, publicUser(user));
  }

  if (p === '/api/me/visits' && method === 'PUT') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/me/outfit' && method === 'PUT') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    updateUserOutfit(user, body);
    return sendJson(res, 200, publicUser(user));
  }

  if (p === '/api/me/name' && method === 'PUT') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    const resName = updateUserName(user, body.displayName);
    if (resName.error) return sendJson(res, resName.status || 400, { error: resName.error });
    return sendJson(res, 200, publicUser(resName.user));
  }

  if (p === '/api/me/password' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    const out = updateUserPassword(user, body.password, body.newPassword);
    if (out.error) return sendJson(res, out.status || 400, { error: out.error });
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/me/delete' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    const out = deleteUser(user, body.password);
    if (out.error) return sendJson(res, out.status || 400, { error: out.error });
    return sendJson(res, 200, { ok: true }, { 'set-cookie': clearCookieHeader(req) });
  }

  if (p === '/api/me/profile' && (method === 'GET' || method === 'PUT')) {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, publicUser(user));
  }

  if (p === '/api/me/achievements' && method === 'GET') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, { items: [] });
  }

  if (p === '/api/me/matches' && method === 'GET') {
    const user = requireAuth(req, res);
    if (!user) return;
    const before = Number(url.searchParams.get('before') || 0);
    return sendJson(res, 200, getMatchesForUser(user.id, before));
  }

  if (p === '/api/me/data' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, { user: publicUser(user), matches: getMatchesForUser(user.id).matches });
  }

  if (p === '/api/me/requests') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, { items: [] });
  }

  if (p === '/api/shop' && method === 'GET') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, publicShopFor(user));
  }

  if (p === '/api/shop/gifts/seen' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/shop/orders' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 400, { error: 'Chế độ tự host không bật cửa hàng thanh toán.' });
  }

  if (p === '/api/leaderboard' && method === 'GET') {
    const user = getSessionUser(req);
    const board = url.searchParams.get('board') || 'wins';
    return sendJson(res, 200, getLeaderboard(board, user));
  }

  if (p === '/api/friends/stream' && method === 'GET') {
    const user = requireAuth(req, res);
    if (!user) return;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    });
    const sendState = () => {
      const payload = { userId: user.id, now: Date.now(), contacts: [], invites: [] };
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    sendState();
    const timer = setInterval(() => {
      if (res.writableEnded) return clearInterval(timer);
      res.write(': ping\n\n');
    }, 25_000);
    req.on('close', () => clearInterval(timer));
    return;
  }

  if (p === '/api/friends/search' && method === 'GET') {
    const user = requireAuth(req, res);
    if (!user) return;
    const q = String(url.searchParams.get('username') || '').trim().toLowerCase();
    const found = q
      ? getAllUsers()
          .filter((u) => u.id !== user.id && u.username.toLowerCase().includes(q))
          .slice(0, 10)
          .map((u) => ({ id: u.id, username: u.username, displayName: u.displayName, outfit: u.outfit }))
      : [];
    return sendJson(res, 200, { items: found });
  }

  if (p === '/api/friends') {
    const user = requireAuth(req, res);
    if (!user) return;
    return sendJson(res, 200, { userId: user.id, now: Date.now(), contacts: [], invites: [] });
  }

  if (p === '/api/rooms' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    const { room, already } = createRoomForUser(user);
    return sendJson(res, already ? 409 : 201, { code: room.code });
  }

  if (p === '/api/rooms/quick' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    const mode = url.searchParams.get('mode') || 'classic';
    const { room, already } = quickRoomForUser(user, mode);
    return sendJson(res, already ? 409 : 201, { code: room.code });
  }

  if (p === '/api/reports' && method === 'POST') {
    const user = requireAuth(req, res);
    if (!user) return;
    const body = await readJsonBody(req);
    addReport({ fromUserId: user.id, ...body });
    return sendJson(res, 200, { ok: true });
  }

  if (p.startsWith('/api/admin/')) {
    const user = requireAuth(req, res);
    if (!user) return;
    if (p === '/api/admin/setup') {
      return sendJson(res, 200, { needed: false, ready: true });
    }
    if (p === '/api/admin/overview') {
      return sendJson(res, 200, {
        users: getAllUsers().length,
        rooms: rooms.size,
        online: [...rooms.values()].reduce((s, r) => s + r.sockets.size, 0),
      });
    }
    return sendJson(res, 200, { items: [], ok: true });
  }

  return sendJson(res, 404, { error: 'Không tìm thấy API: ' + p });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const p = decodeURIComponent(url.pathname);

  if (p === '/__healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('ok');
  }

  if (p.startsWith('/api/') || p === '/api') {
    handleApi(req, res, url).catch((err) => {
      console.error('API error:', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Lỗi máy chủ nội bộ' });
    });
    return;
  }

  let filePath = path.join(ROOT, p === '/' ? 'index.html' : p);
  const resolvedFile = path.resolve(filePath);
  if (resolvedFile !== ROOT && !resolvedFile.startsWith(ROOT + path.sep)) {
    res.writeHead(403);
    return res.end('forbidden');
  }

  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      if (!path.extname(p)) {
        filePath = path.join(ROOT, 'index.html');
      } else {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end('not found');
      }
    }
    const ext = path.extname(filePath).toLowerCase();
    const isHashed = p.startsWith('/assets/');
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': isHashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const user = getSessionUser(req);
  if (!user) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  const code = url.searchParams.get('room') || '';
  wss.handleUpgrade(req, socket, head, (ws) => {
    handleSocket(ws, user, code);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Cờ Tỷ Phú (máy chủ độc lập) đang chạy tại: http://${HOST}:${PORT}`);
});
