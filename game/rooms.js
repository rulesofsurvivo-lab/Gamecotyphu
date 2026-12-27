'use strict';

const crypto = require('crypto');
const { PLAYER_COLORS, BOT_PROFILES } = require('./data');
const { GameEngine } = require('./engine');
const { recordMatch } = require('../data/store');

const rooms = new Map();

function randomCode() {
  let out = '';
  for (let i = 0; i < 6; i++) out += String(crypto.randomInt(10));
  return out;
}

function makeRoom(hostUser, { open = false, teams = false, perks = false, quick = false } = {}) {
  let code = randomCode();
  while (rooms.has(code)) code = randomCode();

  const room = {
    code,
    hostId: hostUser.id,
    status: 'waiting', // waiting | playing | finished
    open: !!open,
    teams: !!teams,
    perks: !!perks,
    perksOn: false,
    minutes: 30,
    maxMinutes: 0,
    startCash: 2000,
    build: '',
    quick: !!quick,
    quickAt: quick ? Date.now() + 4000 : 0,
    quickTimer: null,
    players: [
      {
        userId: hostUser.id,
        name: hostUser.displayName,
        seat: 0,
        color: PLAYER_COLORS[0],
        team: teams ? 1 : 0,
        ready: true,
        online: true,
        outfit: hostUser.outfit,
      },
    ],
    chat: [],
    sockets: new Map(), // userId -> Set<WebSocket>
    engine: null,
    createdAt: Date.now(),
  };

  if (room.quick) {
    room.quickTimer = setTimeout(() => {
      if (room.status !== 'waiting' || !rooms.has(room.code)) return;
      while (room.players.length < 4) {
        if (!addBotToRoom(room)) break;
      }
      room.quick = false;
      room.quickAt = 0;
      startGame(room);
    }, 4000);
    room.quickTimer.unref?.();
  }

  rooms.set(code, room);
  return room;
}

function findRoomForUser(userId) {
  for (const r of rooms.values()) {
    if (r.players.some((p) => p.userId === userId)) return r;
  }
  return null;
}

function createRoomForUser(user) {
  const existing = findRoomForUser(user.id);
  if (existing && existing.status !== 'finished') {
    return { room: existing, already: true };
  }
  if (existing && existing.status === 'finished') {
    leaveUserFromRoom(existing, user.id);
  }
  return { room: makeRoom(user), already: false };
}

function quickRoomForUser(user, mode = 'classic') {
  const isTeams = mode === 'teams';
  const existing = findRoomForUser(user.id);
  if (existing && existing.status !== 'finished') {
    return { room: existing, already: true };
  }
  if (existing && existing.status === 'finished') {
    leaveUserFromRoom(existing, user.id);
  }
  for (const r of rooms.values()) {
    if (r.status === 'waiting' && r.open && r.teams === isTeams && r.players.length < 4) {
      addUserToRoom(r, user);
      return { room: r, already: false };
    }
  }
  const room = makeRoom(user, { open: true, teams: isTeams, perks: false, quick: true });
  return { room, already: false };
}

function serializeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    open: room.open,
    teams: room.teams,
    perks: room.perks,
    perksOn: room.perksOn,
    minutes: room.minutes,
    maxMinutes: room.maxMinutes,
    startCash: room.startCash,
    build: room.build,
    quick: !!room.quick,
    quickWaitMs: room.quick && room.quickAt ? Math.max(0, room.quickAt - Date.now()) : 0,
    players: room.players.map((p) => ({
      userId: p.userId,
      name: p.name,
      seat: p.seat,
      color: p.color,
      team: p.team,
      ready: p.ready,
      online: p.online,
      outfit: p.outfit,
    })),
  };
}

function sendJson(ws, obj) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(obj));
  }
}

function broadcast(room, obj) {
  const raw = JSON.stringify(obj);
  for (const set of room.sockets.values()) {
    for (const ws of set) {
      if (ws.readyState === 1) ws.send(raw);
    }
  }
}

function nextFreeSeat(room) {
  const used = new Set(room.players.map((p) => p.seat));
  for (let i = 0; i < 4; i++) if (!used.has(i)) return i;
  return -1;
}

function addUserToRoom(room, user) {
  const existing = room.players.find((p) => p.userId === user.id);
  if (existing) {
    existing.name = user.displayName;
    existing.outfit = user.outfit;
    existing.online = true;
    return true;
  }
  if (room.status !== 'waiting' || room.players.length >= 4) return false;
  const seat = nextFreeSeat(room);
  if (seat < 0) return false;
  const team = room.teams
    ? (room.players.filter((p) => p.team === 1).length <= room.players.filter((p) => p.team === 2).length ? 1 : 2)
    : 0;
  room.players.push({
    userId: user.id,
    name: user.displayName,
    seat,
    color: PLAYER_COLORS[seat],
    team,
    ready: true,
    online: true,
    outfit: user.outfit,
  });
  return true;
}

function addBotToRoom(room) {
  if (room.status !== 'waiting' || room.players.length >= 4) return false;
  const seat = nextFreeSeat(room);
  if (seat < 0) return false;
  const usedBotIds = new Set(room.players.filter((p) => p.userId < 0).map((p) => p.userId));
  let botIdx = 0;
  while (usedBotIds.has(-(botIdx + 1)) && botIdx < 10) botIdx++;
  const profile = BOT_PROFILES[botIdx % BOT_PROFILES.length];
  const team = room.teams
    ? (room.players.filter((p) => p.team === 1).length <= room.players.filter((p) => p.team === 2).length ? 1 : 2)
    : 0;
  room.players.push({
    userId: -(botIdx + 1),
    name: profile.name,
    seat,
    color: PLAYER_COLORS[seat],
    team,
    ready: true,
    online: true,
    outfit: profile.outfit,
  });
  return true;
}

function startGame(room) {
  if (room.players.length < 2) return 'Cần ít nhất 2 người chơi.';
  if (room.teams) {
    const t1 = room.players.filter((p) => p.team === 1).length;
    const t2 = room.players.filter((p) => p.team === 2).length;
    if (t1 !== 2 || t2 !== 2) return 'Mỗi đội cần đúng 2 người chơi.';
  }

  room.players.sort((a, b) => a.seat - b.seat);
  room.status = 'playing';
  if (room.engine) room.engine.destroy();

  broadcast(room, { t: 'room', room: serializeRoom(room) });

  room.engine = new GameEngine(room, {
    onBroadcast: (events, gameSnap) => {
      broadcast(room, { t: 'events', events, game: gameSnap });
    },
    onFinish: ({ reason, winner, winnerTeam, ranking, minutes }) => {
      room.status = 'finished';
      broadcast(room, { t: 'room', room: serializeRoom(room) });
      const winPlayer = room.players[winner];
      recordMatch({
        code: room.code,
        mode: room.teams ? 'teams' : 'classic',
        reason,
        minutes,
        winnerUserId: winPlayer?.userId || 0,
        players: ranking.map((r, i) => {
          const p = room.players[r.player];
          return {
            userId: p.userId,
            name: p.name,
            color: p.color,
            team: p.team,
            netWorth: r.netWorth,
            bankrupt: room.engine?.players[r.player]?.bankrupt || false,
            rank: winnerTeam ? (p.team === winnerTeam ? 1 : 2) : i + 1,
          };
        }),
      });
    },
  });

  broadcast(room, { t: 'game', game: room.engine.snapshot() });
  return null;
}

function leaveUserFromRoom(room, userId) {
  const set = room.sockets.get(userId);
  if (set) {
    for (const ws of set) sendJson(ws, { t: 'left', why: 'leave' });
    room.sockets.delete(userId);
  }
  if (room.status === 'waiting' || room.status === 'finished') {
    room.players = room.players.filter((p) => p.userId !== userId);
    const humans = room.players.filter((p) => p.userId > 0);
    if (!humans.length) {
      clearTimeout(room.quickTimer);
      if (room.engine) room.engine.destroy();
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === userId) room.hostId = humans[0].userId;
    broadcast(room, { t: 'room', room: serializeRoom(room) });
  } else {
    const p = room.players.find((x) => x.userId === userId);
    if (p) p.online = false;
    if (room.engine) {
      const ep = room.engine.players.find((x) => x.userId === userId);
      if (ep) ep.online = false;
    }
    broadcast(room, { t: 'room', room: serializeRoom(room) });
  }
}

function handleSocket(ws, user, code) {
  const roomCode = String(code || '').trim().toUpperCase();
  const room = rooms.get(roomCode);
  if (!room) {
    sendJson(ws, { t: 'error', msg: 'Không tìm thấy phòng ' + roomCode });
    sendJson(ws, { t: 'left', why: 'missing' });
    return ws.close();
  }

  if (!addUserToRoom(room, user)) {
    sendJson(ws, { t: 'error', msg: 'Phòng đã đầy hoặc đang chơi.' });
    sendJson(ws, { t: 'left', why: 'full' });
    return ws.close();
  }

  if (!room.sockets.has(user.id)) room.sockets.set(user.id, new Set());
  room.sockets.get(user.id).add(ws);

  sendJson(ws, { t: 'room', room: serializeRoom(room) });
  sendJson(ws, { t: 'chatLog', items: room.chat });
  if (room.engine) sendJson(ws, { t: 'game', game: room.engine.snapshot() });
  broadcast(room, { t: 'room', room: serializeRoom(room) });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;

    const isHost = room.hostId === user.id;

    switch (msg.t) {
      case 'addBot':
        if (isHost && addBotToRoom(room)) {
          broadcast(room, { t: 'room', room: serializeRoom(room) });
        }
        break;
      case 'removeBot':
        if (isHost && room.status === 'waiting') {
          room.players = room.players.filter((p) => !(p.userId < 0 && p.seat === msg.seat));
          broadcast(room, { t: 'room', room: serializeRoom(room) });
        }
        break;
      case 'settings':
        if (!isHost || room.status !== 'waiting') break;
        if (typeof msg.open === 'boolean') room.open = msg.open;
        if (typeof msg.teams === 'boolean') {
          room.teams = msg.teams;
          room.players.forEach((p, idx) => {
            p.team = room.teams ? (idx % 2 === 0 ? 1 : 2) : 0;
          });
        }
        if ([20, 30, 60, 0].includes(msg.minutes)) room.minutes = msg.minutes;
        if ([1000, 2000, 3000, 5000].includes(msg.startCash)) room.startCash = msg.startCash;
        if (typeof msg.perks === 'boolean') room.perks = false; // classic mode supported locally
        broadcast(room, { t: 'room', room: serializeRoom(room) });
        break;
      case 'team':
        if (room.status === 'waiting' && room.teams) {
          const p = room.players.find((x) => x.userId === user.id);
          if (p && [0, 1, 2].includes(msg.team)) {
            p.team = msg.team;
            broadcast(room, { t: 'room', room: serializeRoom(room) });
          }
        }
        break;
      case 'start':
        if (isHost && room.status === 'waiting') {
          const err = startGame(room);
          if (err) sendJson(ws, { t: 'error', msg: err });
        }
        break;
      case 'again':
        if (room.status === 'finished') {
          const err = startGame(room);
          if (err) {
            room.status = 'waiting';
            broadcast(room, { t: 'room', room: serializeRoom(room) });
          }
        }
        break;
      case 'back':
        if (room.status === 'finished') {
          room.status = 'waiting';
          if (room.engine) {
            room.engine.destroy();
            room.engine = null;
          }
          broadcast(room, { t: 'room', room: serializeRoom(room) });
        }
        break;
      case 'leave':
        leaveUserFromRoom(room, user.id);
        break;
      case 'act':
        if (room.engine) room.engine.handleAction(user.id, msg);
        break;
      case 'reaction': {
        const idx = room.players.findIndex((p) => p.userId === user.id);
        if (idx >= 0) broadcast(room, { t: 'reaction', player: idx, reaction: msg.reaction });
        break;
      }
      case 'chat': {
        const text = String(msg.text || '').trim().slice(0, 200);
        if (!text) break;
        const p = room.players.find((x) => x.userId === user.id);
        const item = {
          id: Date.now() + Math.random(),
          userId: user.id,
          name: p?.name || user.displayName,
          color: p?.color || '#e53955',
          text,
          at: Date.now(),
        };
        room.chat.push(item);
        if (room.chat.length > 100) room.chat.shift();
        broadcast(room, { t: 'chat', ...item });
        break;
      }
      case 'ready':
      case 'here':
        break;
      default:
        break;
    }
  });

  ws.on('close', () => {
    const set = room.sockets.get(user.id);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        room.sockets.delete(user.id);
        const p = room.players.find((x) => x.userId === user.id);
        if (p) p.online = false;
        if (room.engine) {
          const ep = room.engine.players.find((x) => x.userId === user.id);
          if (ep) ep.online = false;
        }
        broadcast(room, { t: 'room', room: serializeRoom(room) });
      }
    }
  });
}

module.exports = {
  rooms,
  createRoomForUser,
  quickRoomForUser,
  serializeRoom,
  handleSocket,
};
