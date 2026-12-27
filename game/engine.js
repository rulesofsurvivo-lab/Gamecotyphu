'use strict';

const {
  RENT_MULT,
  BEACH_RENTS,
  FESTIVAL_MULT,
  MAPS,
  BOARD_BY_MAP,
  CHANCE_CARDS,
  CHEST_CARDS,
} = require('./data');

const ACTION_TIMEOUT_MS = 45_000;
const JAIL_TILE = 8;
const FEST_TILE = 16;
const AIR_TILE = 24;
const SALARY = 300;
const JAIL_FINE = 100;
const UPGRADE_RATE = 1; // cost to build each level = Math.round(tile.price * 0.5 * delta)

function randDie() {
  return 1 + Math.floor(Math.random() * 6);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class GameEngine {
  constructor(room, { onBroadcast, onFinish }) {
    this.room = room;
    this.onBroadcast = onBroadcast;
    this.onFinish = onFinish;

    this.map = MAPS[Math.floor(Math.random() * MAPS.length)];
    this.board = BOARD_BY_MAP[this.map].map((t) => ({ ...t }));
    this.arena = room.players.find((p) => p.userId === room.hostId)?.outfit?.arena || 0;
    this.teams = !!room.teams;
    this.minutes = Number(room.minutes || 0);
    this.startCash = Number(room.startCash || 2000);
    this.salary = SALARY;
    this.fine = JAIL_FINE;
    this.upgradeRate = UPGRADE_RATE;

    this.players = room.players.map((p, idx) => ({
      idx,
      userId: p.userId,
      seat: p.seat,
      name: p.name,
      color: p.color,
      team: this.teams ? p.team : 0,
      cash: this.startCash,
      pos: 0,
      lap: 0,
      jailed: false,
      jailTries: 0,
      jailCards: 0,
      flight: false,
      bankrupt: false,
      online: true,
      outfit: p.outfit,
    }));

    this.props = this.board.map(() => ({
      owner: -1,
      level: 0,
      festivals: 0,
      gold: false,
      shield: false,
      blackoutLaps: 0,
    }));

    this.festival = -1;
    this.turn = 0;
    this.round = 1;
    this.doublesCount = 0;
    this.extraTurn = false;
    this.over = false;
    this.winner = -1;
    this.winnerTeam = 0;
    this.reason = null;
    this.ranking = null;
    this.pending = null;
    this.debt = null; // { player, creditor, amount }
    this.afterMoveQueue = [];

    this.chanceDeck = shuffle(CHANCE_CARDS);
    this.chestDeck = shuffle(CHEST_CARDS);

    this.startedAt = Date.now();
    this.deadline = this.minutes > 0 ? this.startedAt + this.minutes * 60_000 : 0;

    this.botTimer = null;
    this.turnTimer = null;
    this.endTimer = null;
    this.destroyed = false;

    if (this.deadline) {
      this.endTimer = setTimeout(() => this.finishByTime(), this.minutes * 60_000);
      this.endTimer.unref?.();
    }

    // Choose first player
    const first = Math.floor(Math.random() * this.players.length);
    this.turn = first;
    const events = [
      { e: 'order', first },
      { e: 'turn', p: first },
    ];
    this.setPendingRoll(first);
    this.emit(events);
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.botTimer);
    clearTimeout(this.turnTimer);
    clearTimeout(this.endTimer);
  }

  isTeammate(a, b) {
    if (!this.teams || a < 0 || b < 0) return false;
    const pa = this.players[a];
    const pb = this.players[b];
    return !!pa && !!pb && pa.team > 0 && pa.team === pb.team;
  }

  groupTiles(group) {
    const out = [];
    for (let i = 0; i < this.board.length; i++) {
      if (this.board[i].kind === 'prop' && this.board[i].group === group) out.push(i);
    }
    return out;
  }

  hasFullGroup(ownerIdx, group) {
    const tiles = this.groupTiles(group);
    if (!tiles.length) return false;
    const owner = this.players[ownerIdx];
    return tiles.every((i) => {
      const o = this.props[i].owner;
      if (o < 0) return false;
      return o === ownerIdx || (this.teams && owner.team > 0 && this.players[o]?.team === owner.team);
    });
  }

  countFullGroups(ownerIdx) {
    let count = 0;
    for (let g = 0; g < 8; g++) {
      const tiles = this.groupTiles(g);
      if (tiles.length && tiles.every((i) => this.props[i].owner === ownerIdx)) count++;
    }
    return count;
  }

  countBeaches(ownerIdx) {
    let count = 0;
    const owner = this.players[ownerIdx];
    for (let i = 0; i < this.board.length; i++) {
      if (this.board[i].kind !== 'beach') continue;
      const o = this.props[i].owner;
      if (o === ownerIdx || (this.teams && owner.team > 0 && o >= 0 && this.players[o]?.team === owner.team)) {
        count++;
      }
    }
    return count;
  }

  countOwnBeaches(ownerIdx) {
    let count = 0;
    for (let i = 0; i < this.board.length; i++) {
      if (this.board[i].kind === 'beach' && this.props[i].owner === ownerIdx) count++;
    }
    return count;
  }

  rentForTile(tileIdx) {
    const tile = this.board[tileIdx];
    const prop = this.props[tileIdx];
    if (!tile || !prop || prop.owner < 0 || prop.blackoutLaps > 0) return 0;

    if (tile.kind === 'beach') {
      const cnt = Math.min(4, Math.max(1, this.countBeaches(prop.owner)));
      return BEACH_RENTS[cnt];
    }
    if (tile.kind === 'prop') {
      const lvl = Math.min(5, Math.max(1, prop.level || 1));
      let rent = Math.round((tile.price * RENT_MULT[lvl]) / 10);
      if (this.hasFullGroup(prop.owner, tile.group)) rent *= 2;
      if (this.festival === tileIdx || prop.festivals > 0) {
        const mult = FESTIVAL_MULT[Math.min(prop.festivals || 1, FESTIVAL_MULT.length - 1)];
        rent = Math.round(rent * mult);
      }
      if (prop.gold) rent = Math.round(rent * 1.5);
      return rent;
    }
    return 0;
  }

  buildCostForLevel(tileIdx, currentLevel, targetLevel) {
    const tile = this.board[tileIdx];
    if (!tile) return 0;
    if (tile.kind === 'beach') return tile.price;
    if (currentLevel === 0) {
      // Base price for tile + extra house cost for levels above 1
      return tile.price + (targetLevel - 1) * Math.round(tile.price * 0.5);
    }
    return Math.max(0, targetLevel - currentLevel) * Math.round(tile.price * 0.5);
  }

  buyoutPrice(tileIdx) {
    const prop = this.props[tileIdx];
    const tile = this.board[tileIdx];
    if (!prop || !tile) return 0;
    const invested = tile.price + Math.max(0, (prop.level || 1) - 1) * Math.round(tile.price * 0.5);
    return Math.round(invested * 2);
  }

  sellRefund(tileIdx) {
    const prop = this.props[tileIdx];
    const tile = this.board[tileIdx];
    if (!prop || !tile || prop.owner < 0) return 0;
    if (tile.kind === 'beach') return Math.round(tile.price * 0.5);
    if (prop.level > 1) return Math.round(tile.price * 0.35);
    return Math.round(tile.price * 0.5);
  }

  netWorth(playerIdx) {
    const p = this.players[playerIdx];
    if (!p || p.bankrupt) return 0;
    let total = Math.max(0, p.cash);
    for (let i = 0; i < this.board.length; i++) {
      if (this.props[i].owner === playerIdx) {
        const t = this.board[i];
        total += t.price;
        if (t.kind === 'prop' && this.props[i].level > 1) {
          total += (this.props[i].level - 1) * Math.round(t.price * 0.5);
        }
      }
    }
    return total;
  }

  buildLevelsOptions(playerIdx, tileIdx, isBuy) {
    const p = this.players[playerIdx];
    const tile = this.board[tileIdx];
    const prop = this.props[tileIdx];
    if (tile.kind === 'beach') {
      return [{ level: 1, cost: tile.price, state: p.cash >= tile.price ? 'ok' : 'cash' }];
    }
    const cur = isBuy ? 0 : prop.level;
    const maxLevel = isBuy ? 4 : 4;
    const out = [];
    for (let lvl = 1; lvl <= maxLevel; lvl++) {
      if (!isBuy && lvl <= cur) {
        out.push({ level: lvl, cost: 0, state: 'built' });
        continue;
      }
      const cost = this.buildCostForLevel(tileIdx, cur, lvl);
      if (lvl === 4 && p.lap < 1) {
        out.push({ level: lvl, cost, state: 'lap' });
      } else if (p.cash < cost) {
        out.push({ level: lvl, cost, state: 'cash' });
      } else {
        out.push({ level: lvl, cost, state: 'ok' });
      }
    }
    return out;
  }

  snapshot() {
    const propsView = this.props.map((pr, idx) => ({
      owner: pr.owner,
      level: pr.level,
      rent: this.rentForTile(idx),
      color: pr.owner >= 0 ? this.players[pr.owner]?.color || '#999999' : undefined,
      festivals: pr.festivals || 0,
      gold: !!pr.gold,
      shield: !!pr.shield,
      blackoutLaps: pr.blackoutLaps || 0,
    }));

    return {
      map: this.map,
      arena: this.arena,
      board: this.board,
      props: propsView,
      players: this.players.map((p) => ({
        userId: p.userId,
        seat: p.seat,
        name: p.name,
        color: p.color,
        team: p.team,
        cash: p.cash,
        pos: p.pos,
        lap: p.lap,
        jailed: p.jailed,
        jailTries: p.jailTries,
        jailCards: p.jailCards,
        flight: p.flight,
        bankrupt: p.bankrupt,
        online: p.online,
        outfit: p.outfit,
      })),
      turn: this.turn,
      round: this.round,
      festival: this.festival,
      fine: this.fine,
      salary: this.salary,
      upgradeRate: this.upgradeRate,
      minutes: this.minutes,
      deadline: this.deadline,
      now: Date.now(),
      over: this.over,
      winner: this.winner,
      winnerTeam: this.winnerTeam,
      reason: this.reason,
      ranking: this.ranking,
      pending: this.pending,
    };
  }

  emit(events) {
    if (this.destroyed) return;
    const snap = this.snapshot();
    this.onBroadcast(events, snap);
    this.scheduleNext();
  }

  setPendingRoll(playerIdx) {
    const p = this.players[playerIdx];
    const deadline = Date.now() + ACTION_TIMEOUT_MS;
    if (p.jailed) {
      this.pending = { kind: 'jail', player: playerIdx, deadline, fine: this.fine };
    } else if (p.flight) {
      const tiles = [];
      for (let i = 0; i < this.board.length; i++) if (i !== p.pos) tiles.push(i);
      this.pending = { kind: 'fly', player: playerIdx, deadline, tiles };
    } else {
      this.pending = { kind: 'roll', player: playerIdx, deadline };
    }
  }

  scheduleNext() {
    clearTimeout(this.botTimer);
    clearTimeout(this.turnTimer);
    if (this.over || !this.pending || this.destroyed) return;

    const actor = this.players[this.pending.player];
    if (!actor || actor.bankrupt) return;

    if (actor.userId < 0) {
      this.botTimer = setTimeout(() => {
        if (!this.over && !this.destroyed) this.playBot();
      }, 1350);
      this.botTimer.unref?.();
    } else {
      this.turnTimer = setTimeout(() => {
        if (!this.over && !this.destroyed) this.handleTimeout();
      }, ACTION_TIMEOUT_MS + 1000);
      this.turnTimer.unref?.();
    }
  }

  handleTimeout() {
    if (!this.pending || this.over) return;
    const p = this.pending.player;
    const k = this.pending.kind;
    if (k === 'roll' || k === 'fly') return this.handleAction(this.players[p].userId, { a: 'roll' });
    if (k === 'jail') return this.handleAction(this.players[p].userId, { a: 'roll' });
    if (k === 'sell') {
      const tile = this.pending.tiles?.[0];
      if (tile !== undefined) return this.handleAction(this.players[p].userId, { a: 'sell', tile });
    }
    if (['festival', 'shield', 'freebuild', 'quake', 'blackout', 'fire'].includes(k)) {
      const tile = this.pending.tiles?.[0];
      if (tile !== undefined) return this.handleAction(this.players[p].userId, { a: 'pick', tile });
    }
    return this.handleAction(this.players[p].userId, { a: 'skip' });
  }

  playBot() {
    if (!this.pending || this.over) return;
    const pend = this.pending;
    const pIdx = pend.player;
    const p = this.players[pIdx];
    const uid = p.userId;

    switch (pend.kind) {
      case 'roll':
        return this.handleAction(uid, { a: 'roll' });
      case 'fly': {
        // Prefer unowned property/beach or festival
        const unowned = pend.tiles.filter((i) => ['prop', 'beach'].includes(this.board[i].kind) && this.props[i].owner === -1);
        const pick = unowned.length
          ? unowned[Math.floor(Math.random() * unowned.length)]
          : pend.tiles[Math.floor(Math.random() * pend.tiles.length)];
        if (Math.random() < 0.7 && p.cash > 250) {
          return this.handleAction(uid, { a: 'pick', tile: pick });
        }
        return this.handleAction(uid, { a: 'roll' });
      }
      case 'jail':
        if (p.jailCards > 0) return this.handleAction(uid, { a: 'useCard' });
        if (p.cash >= this.fine + 350) return this.handleAction(uid, { a: 'payFine' });
        return this.handleAction(uid, { a: 'roll' });
      case 'buy': {
        const okLevels = (pend.levels || []).filter((l) => l.state === 'ok');
        if (!okLevels.length) return this.handleAction(uid, { a: 'skip' });
        const best = okLevels.filter((l) => p.cash - l.cost >= 150).pop() || (p.cash >= okLevels[0].cost ? okLevels[0] : null);
        if (best) return this.handleAction(uid, { a: 'buy', level: best.level });
        return this.handleAction(uid, { a: 'skip' });
      }
      case 'upgrade': {
        const okLevels = (pend.levels || []).filter((l) => l.state === 'ok' && p.cash - l.cost >= 200);
        if (okLevels.length) return this.handleAction(uid, { a: 'upgrade', level: okLevels[okLevels.length - 1].level });
        return this.handleAction(uid, { a: 'skip' });
      }
      case 'hotel':
        if (p.cash >= pend.price + 200) return this.handleAction(uid, { a: 'upgrade', level: 5 });
        return this.handleAction(uid, { a: 'skip' });
      case 'buyout':
        if (p.cash >= pend.price + 250) return this.handleAction(uid, { a: 'buyout' });
        return this.handleAction(uid, { a: 'skip' });
      case 'sell': {
        const tiles = pend.tiles || [];
        if (tiles.length) return this.handleAction(uid, { a: 'sell', tile: tiles[0] });
        break;
      }
      case 'festival':
      case 'shield':
      case 'freebuild':
      case 'quake':
      case 'blackout':
      case 'fire': {
        const tiles = pend.tiles || [];
        if (tiles.length) {
          const pick = tiles[Math.floor(Math.random() * tiles.length)];
          return this.handleAction(uid, { a: 'pick', tile: pick });
        }
        break;
      }
      default:
        return this.handleAction(uid, { a: 'skip' });
    }
  }

  handleAction(userId, msg) {
    if (this.over || !this.pending) return;
    const actor = this.players[this.pending.player];
    if (!actor || actor.userId !== userId) return;

    const a = msg.a;
    const events = [];

    if (this.pending.kind === 'roll' && a === 'roll') {
      const d1 = randDie();
      const d2 = randDie();
      const isDouble = d1 === d2;
      events.push({ e: 'roll', p: actor.idx, dice: [d1, d2] });

      if (isDouble && this.doublesCount >= 2) {
        this.doublesCount = 0;
        this.extraTurn = false;
        this.sendToJail(actor.idx, events);
        this.advanceTurn(events);
        return this.emit(events);
      }

      if (isDouble) {
        this.doublesCount++;
        this.extraTurn = true;
      } else {
        this.doublesCount = 0;
        this.extraTurn = false;
      }

      this.moveAndResolve(actor.idx, d1 + d2, events);
      return this.emit(events);
    }

    if (this.pending.kind === 'fly') {
      if (a === 'pick' && this.pending.tiles.includes(msg.tile)) {
        actor.flight = false;
        this.extraTurn = false;
        const oldPos = actor.pos;
        const target = msg.tile;
        if (target < oldPos) {
          actor.lap++;
          actor.cash += this.salary;
          events.push({ e: 'goto', p: actor.idx, to: target, why: 'fly' });
          events.push({ e: 'salary', p: actor.idx, amount: this.salary });
        } else {
          events.push({ e: 'goto', p: actor.idx, to: target, why: 'fly' });
        }
        actor.pos = target;
        this.resolveTile(actor.idx, events);
        return this.emit(events);
      }
      if (a === 'roll') {
        actor.flight = false;
        events.push({ e: 'skip', p: actor.idx, what: 'fly' });
        const d1 = randDie();
        const d2 = randDie();
        this.extraTurn = d1 === d2;
        this.doublesCount = d1 === d2 ? 1 : 0;
        events.push({ e: 'roll', p: actor.idx, dice: [d1, d2] });
        this.moveAndResolve(actor.idx, d1 + d2, events);
        return this.emit(events);
      }
      return;
    }

    if (this.pending.kind === 'jail') {
      if (a === 'useCard' && actor.jailCards > 0) {
        actor.jailCards--;
        actor.jailed = false;
        actor.jailTries = 0;
        events.push({ e: 'jailFree', p: actor.idx, how: 'card' });
        this.setPendingRoll(actor.idx);
        return this.emit(events);
      }
      if (a === 'payFine' && actor.cash >= this.fine) {
        actor.cash -= this.fine;
        actor.jailed = false;
        actor.jailTries = 0;
        events.push({ e: 'jailFree', p: actor.idx, how: 'fine', fine: this.fine });
        this.setPendingRoll(actor.idx);
        return this.emit(events);
      }
      if (a === 'roll') {
        const d1 = randDie();
        const d2 = randDie();
        events.push({ e: 'roll', p: actor.idx, dice: [d1, d2] });
        if (d1 === d2) {
          actor.jailed = false;
          actor.jailTries = 0;
          this.extraTurn = false;
          events.push({ e: 'jailFree', p: actor.idx, how: 'doubles' });
          this.moveAndResolve(actor.idx, d1 + d2, events);
          return this.emit(events);
        }
        actor.jailTries++;
        if (actor.jailTries >= 3) {
          actor.jailed = false;
          actor.jailTries = 0;
          events.push({ e: 'jailFree', p: actor.idx, how: 'served' });
          this.moveAndResolve(actor.idx, d1 + d2, events);
          return this.emit(events);
        }
        events.push({ e: 'jailStay', p: actor.idx, tries: actor.jailTries });
        this.extraTurn = false;
        this.advanceTurn(events);
        return this.emit(events);
      }
      return;
    }

    if (this.pending.kind === 'buy') {
      const tileIdx = this.pending.tile;
      if (a === 'skip') {
        events.push({ e: 'skip', p: actor.idx, what: 'buy' });
        this.finishStepOrTurn(events);
        return this.emit(events);
      }
      if (a === 'buy') {
        const level = this.board[tileIdx].kind === 'beach' ? 1 : Math.min(4, Math.max(1, Number(msg.level || 1)));
        const cost = this.buildCostForLevel(tileIdx, 0, level);
        if (actor.cash < cost) return;
        actor.cash -= cost;
        this.props[tileIdx].owner = actor.idx;
        this.props[tileIdx].level = level;
        events.push({ e: 'buy', p: actor.idx, tile: tileIdx, level, price: cost });
        this.checkGroupBonus(actor.idx, tileIdx, events);
        if (!this.checkInstantWin(actor.idx, events)) {
          this.finishStepOrTurn(events);
        }
        return this.emit(events);
      }
      return;
    }

    if (this.pending.kind === 'upgrade') {
      const tileIdx = this.pending.tile;
      if (a === 'skip') {
        events.push({ e: 'skip', p: actor.idx, what: 'upgrade' });
        this.finishStepOrTurn(events);
        return this.emit(events);
      }
      if (a === 'upgrade') {
        const cur = this.props[tileIdx].level;
        const level = Math.min(4, Math.max(cur + 1, Number(msg.level || cur + 1)));
        const cost = this.buildCostForLevel(tileIdx, cur, level);
        if (actor.cash < cost) return;
        actor.cash -= cost;
        this.props[tileIdx].level = level;
        events.push({ e: 'build', p: actor.idx, tile: tileIdx, level, cost });
        this.finishStepOrTurn(events);
        return this.emit(events);
      }
      return;
    }

    if (this.pending.kind === 'hotel') {
      const tileIdx = this.pending.tile;
      if (a === 'skip') {
        events.push({ e: 'skip', p: actor.idx, what: 'hotel' });
        this.finishStepOrTurn(events);
        return this.emit(events);
      }
      if (a === 'upgrade') {
        const cost = this.pending.price;
        if (actor.cash < cost) return;
        actor.cash -= cost;
        this.props[tileIdx].level = 5;
        events.push({ e: 'build', p: actor.idx, tile: tileIdx, level: 5, cost });
        this.finishStepOrTurn(events);
        return this.emit(events);
      }
      return;
    }

    if (this.pending.kind === 'buyout') {
      const tileIdx = this.pending.tile;
      if (a === 'skip') {
        events.push({ e: 'skip', p: actor.idx, what: 'buyout' });
        this.finishStepOrTurn(events);
        return this.emit(events);
      }
      if (a === 'buyout') {
        const prop = this.props[tileIdx];
        const from = prop.owner;
        const price = this.pending.price;
        if (actor.cash < price) return;
        actor.cash -= price;
        this.players[from].cash += price;
        if (this.festival === tileIdx) {
          this.festival = -1;
          prop.festivals = 0;
        }
        prop.owner = actor.idx;
        events.push({ e: 'buyout', p: actor.idx, from, tile: tileIdx, level: prop.level, price });
        this.checkGroupBonus(actor.idx, tileIdx, events);
        if (!this.checkInstantWin(actor.idx, events)) {
          this.finishStepOrTurn(events);
        }
        return this.emit(events);
      }
      return;
    }

    if (this.pending.kind === 'sell' && a === 'sell') {
      const tileIdx = msg.tile;
      if (!this.pending.tiles.includes(tileIdx)) return;
      const prop = this.props[tileIdx];
      const refund = this.sellRefund(tileIdx);
      actor.cash += refund;
      if (this.board[tileIdx].kind === 'prop' && prop.level > 1) {
        prop.level--;
      } else {
        prop.owner = -1;
        prop.level = 0;
        prop.shield = false;
        prop.festivals = 0;
        if (this.festival === tileIdx) this.festival = -1;
      }
      events.push({ e: 'sell', p: actor.idx, tile: tileIdx, level: prop.level, refund });

      if (actor.cash >= 0) {
        this.debt = null;
        this.finishStepOrTurn(events);
      } else {
        this.promptSellOrBankrupt(actor.idx, this.debt?.creditor ?? -1, events);
      }
      return this.emit(events);
    }

    if (['festival', 'shield', 'freebuild', 'quake', 'blackout', 'fire'].includes(this.pending.kind) && a === 'pick') {
      const tileIdx = msg.tile;
      if (!this.pending.tiles.includes(tileIdx)) return;
      const prop = this.props[tileIdx];

      if (this.pending.kind === 'festival') {
        if (this.festival >= 0 && this.festival !== tileIdx) {
          this.props[this.festival].festivals = 0;
        }
        this.festival = tileIdx;
        prop.festivals = Math.min(4, (prop.festivals || 0) + 1);
        events.push({ e: 'festival', p: actor.idx, tile: tileIdx, times: prop.festivals });
      } else if (this.pending.kind === 'shield') {
        prop.shield = true;
        events.push({ e: 'shield', p: actor.idx, tile: tileIdx });
      } else if (this.pending.kind === 'freebuild') {
        if (prop.level < 5) {
          prop.level++;
          events.push({ e: 'build', p: actor.idx, tile: tileIdx, level: prop.level, cost: 0 });
        }
      } else if (this.pending.kind === 'quake') {
        if (prop.shield) {
          prop.shield = false;
          events.push({ e: 'insured', p: actor.idx, owner: prop.owner, tile: tileIdx, by: 'quake' });
        } else if (prop.level > 1) {
          prop.level--;
          events.push({ e: 'quake', p: actor.idx, owner: prop.owner, tile: tileIdx, level: prop.level });
        }
      } else if (this.pending.kind === 'blackout') {
        if (prop.shield) {
          prop.shield = false;
          events.push({ e: 'insured', p: actor.idx, owner: prop.owner, tile: tileIdx, by: 'blackout' });
        } else {
          prop.blackoutLaps = 2;
          events.push({ e: 'blackout', p: actor.idx, owner: prop.owner, tile: tileIdx });
        }
      } else if (this.pending.kind === 'fire') {
        if (prop.shield) {
          prop.shield = false;
          events.push({ e: 'insured', p: actor.idx, owner: prop.owner, tile: tileIdx, by: 'fire' });
        } else if (prop.level > 1) {
          prop.level--;
          events.push({ e: 'houseDamage', p: actor.idx, owner: prop.owner, tile: tileIdx, level: prop.level, by: 'fire' });
        }
      }

      this.finishStepOrTurn(events);
      return this.emit(events);
    }
  }

  sendToJail(playerIdx, events) {
    const p = this.players[playerIdx];
    p.pos = JAIL_TILE;
    p.jailed = true;
    p.jailTries = 0;
    events.push({ e: 'goto', p: playerIdx, to: JAIL_TILE, why: 'jail' });
    events.push({ e: 'jailed', p: playerIdx });
  }

  moveAndResolve(playerIdx, steps, events) {
    const p = this.players[playerIdx];
    const len = this.board.length;
    const from = p.pos;
    const raw = from + steps;
    const to = ((raw % len) + len) % len;
    p.pos = to;
    events.push({ e: 'move', p: playerIdx, from, to, steps });

    if (steps > 0 && raw >= len) {
      p.lap++;
      p.cash += this.salary;
      events.push({ e: 'salary', p: playerIdx, amount: this.salary });
    }

    this.resolveTile(playerIdx, events);
  }

  resolveTile(playerIdx, events) {
    const p = this.players[playerIdx];
    const tileIdx = p.pos;
    const tile = this.board[tileIdx];
    const prop = this.props[tileIdx];

    if (tile.kind === 'start') {
      return this.finishStepOrTurn(events);
    }

    if (tile.kind === 'jail') {
      // Visiting jail only
      return this.finishStepOrTurn(events);
    }

    if (tile.kind === 'fest') {
      const own = this.ownedTiles(playerIdx).filter((i) => this.board[i].kind === 'prop');
      if (own.length) {
        this.pending = { kind: 'festival', player: playerIdx, deadline: Date.now() + ACTION_TIMEOUT_MS, tiles: own };
        return;
      }
      return this.finishStepOrTurn(events);
    }

    if (tile.kind === 'air') {
      p.flight = true;
      events.push({ e: 'ticket', p: playerIdx });
      return this.finishStepOrTurn(events);
    }

    if (tile.kind === 'tax') {
      const byWorth = Math.round(this.netWorth(playerIdx) * 0.1);
      const byCash = Math.round(Math.max(0, p.cash) * 0.2);
      const amount = Math.min(byWorth, byCash);
      p.cash -= amount;
      events.push({ e: 'tax', p: playerIdx, amount, byWorth, byCash });
      if (p.cash < 0) return this.promptSellOrBankrupt(playerIdx, -1, events);
      return this.finishStepOrTurn(events);
    }

    if (tile.kind === 'chance' || tile.kind === 'chest') {
      return this.drawCard(playerIdx, tile.kind, events);
    }

    if (tile.kind === 'prop' || tile.kind === 'beach') {
      if (prop.owner === -1) {
        const levels = this.buildLevelsOptions(playerIdx, tileIdx, true);
        if (levels.some((l) => l.state === 'ok')) {
          this.pending = {
            kind: 'buy',
            player: playerIdx,
            deadline: Date.now() + ACTION_TIMEOUT_MS,
            tile: tileIdx,
            price: tile.price,
            levels,
          };
          return;
        }
        events.push({ e: 'skip', p: playerIdx, what: 'buy' });
        return this.finishStepOrTurn(events);
      }

      if (prop.owner === playerIdx) {
        if (tile.kind === 'prop' && prop.level < 4) {
          const levels = this.buildLevelsOptions(playerIdx, tileIdx, false);
          if (levels.some((l) => l.state === 'ok')) {
            this.pending = {
              kind: 'upgrade',
              player: playerIdx,
              deadline: Date.now() + ACTION_TIMEOUT_MS,
              tile: tileIdx,
              price: tile.price,
              levels,
            };
            return;
          }
        } else if (tile.kind === 'prop' && prop.level === 4 && p.lap >= 1) {
          const price = Math.round(tile.price * 0.5);
          if (p.cash >= price) {
            this.pending = {
              kind: 'hotel',
              player: playerIdx,
              deadline: Date.now() + ACTION_TIMEOUT_MS,
              tile: tileIdx,
              price,
            };
            return;
          }
        }
        return this.finishStepOrTurn(events);
      }

      // Opponent tile
      if (this.isTeammate(playerIdx, prop.owner)) {
        return this.finishStepOrTurn(events);
      }

      if (prop.blackoutLaps > 0) {
        events.push({ e: 'rentWaived', p: playerIdx, owner: prop.owner, tile: tileIdx });
        return this.finishStepOrTurn(events);
      }

      const rent = this.rentForTile(tileIdx);
      const ownerIdx = prop.owner;
      p.cash -= rent;
      this.players[ownerIdx].cash += rent;
      events.push({ e: 'rent', p: playerIdx, owner: ownerIdx, tile: tileIdx, amount: rent });

      if (p.cash < 0) {
        return this.promptSellOrBankrupt(playerIdx, ownerIdx, events);
      }

      // Optional buyout (only for prop below level 5)
      if (tile.kind === 'prop' && prop.level < 5) {
        if (prop.shield) {
          prop.shield = false;
          events.push({ e: 'insured', p: playerIdx, owner: ownerIdx, tile: tileIdx, by: 'buyout' });
        } else {
          const price = this.buyoutPrice(tileIdx);
          if (p.cash >= price) {
            this.pending = {
              kind: 'buyout',
              player: playerIdx,
              deadline: Date.now() + ACTION_TIMEOUT_MS,
              tile: tileIdx,
              price,
            };
            return;
          }
          events.push({ e: 'noBuyout', p: playerIdx, tile: tileIdx, short: price - p.cash });
        }
      }

      return this.finishStepOrTurn(events);
    }

    return this.finishStepOrTurn(events);
  }

  drawCard(playerIdx, deck, events) {
    const cards = deck === 'chance' ? this.chanceDeck : this.chestDeck;
    if (!cards.length) {
      if (deck === 'chance') this.chanceDeck = shuffle(CHANCE_CARDS);
      else this.chestDeck = shuffle(CHEST_CARDS);
    }
    const card = (deck === 'chance' ? this.chanceDeck : this.chestDeck).shift();
    const deltas = this.players.map(() => 0);
    const p = this.players[playerIdx];

    if (card.effect === 'cash') {
      p.cash += card.amount;
      deltas[playerIdx] = card.amount;
      events.push({ e: 'card', p: playerIdx, deck, art: card.art, text: card.text, deltas });
      if (p.cash < 0) return this.promptSellOrBankrupt(playerIdx, -1, events);
      return this.finishStepOrTurn(events);
    }

    if (card.effect === 'fromAll') {
      let total = 0;
      for (const other of this.players) {
        if (other.idx === playerIdx || other.bankrupt) continue;
        const pay = Math.min(card.amount, Math.max(0, other.cash));
        other.cash -= pay;
        deltas[other.idx] -= pay;
        total += pay;
      }
      p.cash += total;
      deltas[playerIdx] = total;
      events.push({ e: 'card', p: playerIdx, deck, art: card.art, text: card.text, deltas });
      return this.finishStepOrTurn(events);
    }

    if (card.effect === 'toAll') {
      let total = 0;
      for (const other of this.players) {
        if (other.idx === playerIdx || other.bankrupt) continue;
        other.cash += card.amount;
        deltas[other.idx] += card.amount;
        total += card.amount;
      }
      p.cash -= total;
      deltas[playerIdx] = -total;
      events.push({ e: 'card', p: playerIdx, deck, art: card.art, text: card.text, deltas });
      if (p.cash < 0) return this.promptSellOrBankrupt(playerIdx, -1, events);
      return this.finishStepOrTurn(events);
    }

    events.push({ e: 'card', p: playerIdx, deck, art: card.art, text: card.text, deltas });

    if (card.effect === 'ticket') {
      p.flight = true;
      events.push({ e: 'ticket', p: playerIdx });
      return this.finishStepOrTurn(events);
    }
    if (card.effect === 'jailCard') {
      p.jailCards++;
      return this.finishStepOrTurn(events);
    }
    if (card.effect === 'jail') {
      this.extraTurn = false;
      this.sendToJail(playerIdx, events);
      return this.advanceTurn(events);
    }
    if (card.effect === 'gotoStart') {
      p.pos = 0;
      p.lap++;
      p.cash += this.salary;
      events.push({ e: 'goto', p: playerIdx, to: 0, why: 'fly' });
      events.push({ e: 'salary', p: playerIdx, amount: this.salary });
      return this.finishStepOrTurn(events);
    }
    if (card.effect === 'stepBack') {
      return this.moveAndResolve(playerIdx, card.steps, events);
    }

    if (card.effect === 'shield') {
      const tiles = this.ownedTiles(playerIdx).filter((i) => this.board[i].kind === 'prop' && !this.props[i].shield);
      if (tiles.length) {
        this.pending = { kind: 'shield', player: playerIdx, deadline: Date.now() + ACTION_TIMEOUT_MS, tiles };
        return;
      }
    }
    if (card.effect === 'freebuild') {
      const tiles = this.ownedTiles(playerIdx).filter((i) => this.board[i].kind === 'prop' && this.props[i].level < 5);
      if (tiles.length) {
        this.pending = { kind: 'freebuild', player: playerIdx, deadline: Date.now() + ACTION_TIMEOUT_MS, tiles };
        return;
      }
    }
    if (card.effect === 'festival') {
      const tiles = this.ownedTiles(playerIdx).filter((i) => this.board[i].kind === 'prop');
      if (tiles.length) {
        this.pending = { kind: 'festival', player: playerIdx, deadline: Date.now() + ACTION_TIMEOUT_MS, tiles };
        return;
      }
    }
    if (card.effect === 'quake') {
      const tiles = this.opponentTiles(playerIdx).filter((i) => this.board[i].kind === 'prop' && this.props[i].level > 1);
      if (tiles.length) {
        this.pending = { kind: 'quake', player: playerIdx, deadline: Date.now() + ACTION_TIMEOUT_MS, tiles };
        return;
      }
    }
    if (card.effect === 'blackout') {
      const tiles = this.opponentTiles(playerIdx).filter((i) => this.board[i].kind === 'prop' && !this.props[i].blackoutLaps);
      if (tiles.length) {
        this.pending = { kind: 'blackout', player: playerIdx, deadline: Date.now() + ACTION_TIMEOUT_MS, tiles };
        return;
      }
    }

    return this.finishStepOrTurn(events);
  }

  ownedTiles(playerIdx) {
    const out = [];
    for (let i = 0; i < this.board.length; i++) if (this.props[i].owner === playerIdx) out.push(i);
    return out;
  }

  opponentTiles(playerIdx) {
    const out = [];
    for (let i = 0; i < this.board.length; i++) {
      const o = this.props[i].owner;
      if (o >= 0 && o !== playerIdx && !this.isTeammate(playerIdx, o)) out.push(i);
    }
    return out;
  }

  promptSellOrBankrupt(playerIdx, creditorIdx, events) {
    const p = this.players[playerIdx];
    const tiles = this.ownedTiles(playerIdx);
    if (!tiles.length) {
      return this.declareBankrupt(playerIdx, creditorIdx, events);
    }
    this.debt = { player: playerIdx, creditor: creditorIdx, amount: -p.cash };
    this.pending = {
      kind: 'sell',
      player: playerIdx,
      deadline: Date.now() + ACTION_TIMEOUT_MS,
      price: -p.cash,
      tiles,
      refunds: tiles.map((t) => this.sellRefund(t)),
    };
  }

  declareBankrupt(playerIdx, creditorIdx, events) {
    const p = this.players[playerIdx];
    p.bankrupt = true;
    this.debt = null;
    if (creditorIdx >= 0 && this.players[creditorIdx]) {
      this.players[creditorIdx].cash += Math.min(0, p.cash);
    }
    p.cash = 0;
    for (let i = 0; i < this.props.length; i++) {
      if (this.props[i].owner === playerIdx) {
        this.props[i].owner = -1;
        this.props[i].level = 0;
        this.props[i].shield = false;
        this.props[i].festivals = 0;
        this.props[i].blackoutLaps = 0;
        if (this.festival === i) this.festival = -1;
      }
    }
    events.push({ e: 'bankrupt', p: playerIdx, creditor: creditorIdx });

    if (this.checkLastStanding(events)) return;
    this.extraTurn = false;
    this.advanceTurn(events);
  }

  checkGroupBonus(playerIdx, tileIdx, events) {
    const tile = this.board[tileIdx];
    if (tile.kind !== 'prop') return;
    if (this.hasFullGroup(playerIdx, tile.group)) {
      events.push({ e: 'group', p: playerIdx, group: tile.group });
    }
  }

  checkInstantWin(playerIdx, events) {
    if (this.countOwnBeaches(playerIdx) >= 4) {
      this.finishGame(playerIdx, 'beaches', events);
      return true;
    }
    if (this.countFullGroups(playerIdx) >= 3) {
      this.finishGame(playerIdx, 'monopoly', events);
      return true;
    }
    return false;
  }

  checkLastStanding(events) {
    const alive = this.players.filter((p) => !p.bankrupt);
    if (this.teams) {
      const teamsAlive = [...new Set(alive.map((p) => p.team).filter((t) => t > 0))];
      if (teamsAlive.length <= 1) {
        const winPlayer = alive[0]?.idx ?? 0;
        this.finishGame(winPlayer, 'last', events, teamsAlive[0] || 0);
        return true;
      }
      return false;
    }
    if (alive.length <= 1) {
      this.finishGame(alive[0]?.idx ?? 0, 'last', events);
      return true;
    }
    return false;
  }

  finishByTime() {
    if (this.over || this.destroyed) return;
    const events = [];
    const ranked = this.computeRanking();
    if (this.teams) {
      const totals = [0, 0, 0];
      for (const r of ranked) {
        const t = this.players[r.player].team;
        if (t > 0) totals[t] += r.netWorth;
      }
      const winTeam = totals[1] >= totals[2] ? 1 : 2;
      const winPlayer = ranked.find((r) => this.players[r.player].team === winTeam)?.player ?? ranked[0].player;
      this.finishGame(winPlayer, 'time', events, winTeam);
    } else {
      this.finishGame(ranked[0].player, 'time', events);
    }
    this.emit(events);
  }

  computeRanking() {
    return this.players
      .map((p) => ({
        player: p.idx,
        netWorth: this.netWorth(p.idx),
        bankrupt: p.bankrupt,
      }))
      .sort((a, b) => Number(a.bankrupt) - Number(b.bankrupt) || b.netWorth - a.netWorth)
      .map(({ player, netWorth }) => ({ player, netWorth }));
  }

  finishGame(winnerIdx, reason, events, winnerTeam = 0) {
    if (this.over) return;
    this.over = true;
    this.pending = null;
    this.winner = winnerIdx;
    this.winnerTeam = this.teams ? (winnerTeam || this.players[winnerIdx]?.team || 1) : 0;
    this.reason = reason;
    this.ranking = this.computeRanking();
    clearTimeout(this.botTimer);
    clearTimeout(this.turnTimer);
    clearTimeout(this.endTimer);

    events.push({
      e: 'gameOver',
      winner: this.winner,
      winnerTeam: this.winnerTeam,
      reason,
      ranking: this.ranking,
    });

    if (this.onFinish) {
      this.onFinish({
        reason,
        winner: this.winner,
        winnerTeam: this.winnerTeam,
        ranking: this.ranking,
        minutes: this.minutes,
      });
    }
  }

  finishStepOrTurn(events) {
    if (this.over) return;
    const p = this.players[this.turn];
    if (this.extraTurn && p && !p.bankrupt && !p.jailed) {
      this.extraTurn = false;
      this.setPendingRoll(this.turn);
      events.push({ e: 'turn', p: this.turn });
      return;
    }
    this.advanceTurn(events);
  }

  advanceTurn(events) {
    if (this.over) return;
    const n = this.players.length;
    let next = this.turn;
    for (let i = 0; i < n; i++) {
      next = (next + 1) % n;
      if (next === 0) {
        this.round++;
        for (let t = 0; t < this.props.length; t++) {
          if (this.props[t].blackoutLaps > 0) {
            this.props[t].blackoutLaps--;
            if (this.props[t].blackoutLaps === 0) {
              events.push({ e: 'powerRestored', tile: t });
            }
          }
        }
      }
      if (!this.players[next].bankrupt) break;
    }
    this.turn = next;
    this.doublesCount = 0;
    this.extraTurn = false;
    this.setPendingRoll(next);
    events.push({ e: 'turn', p: next });
  }
}

module.exports = { GameEngine };
