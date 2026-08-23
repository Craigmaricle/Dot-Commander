// game.js
// Pure(ish) game simulation for Dot Command. No networking here -- server.js
// wires this up to WebSocket connections. Each Room owns one match.

const MAP_W = 1600;
const MAP_H = 900;
const EDGE_MARGIN = 70;
const CITY_MIN_DIST = 115;

const CITY_CAP = 5; // garrison a city can sustain without starving
const HOME_START_GARRISON = 5;
const NEUTRAL_MIN = 2;
const NEUTRAL_MAX = 6;

const PRODUCTION_INTERVAL_MS = 2400; // time to grow +1 unit while under cap
const STARVE_INTERVAL_MS = 1800; // time to lose -1 unit while over cap
const FLEET_SPEED = 150; // px / second
const TICK_MS = 100;

const PLAYER_COLORS = [
  '#ff5d5d', // red
  '#4da8ff', // blue
  '#ffd23f', // yellow
  '#6fd66f', // green
  '#c98bff', // purple
  '#ff9e4a', // orange
];
const NEUTRAL_COLOR = '#8a8f98';

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

class Room {
  constructor(code) {
    this.code = code;
    this.phase = 'lobby'; // lobby | playing | ended
    this.players = new Map(); // id -> {id,name,color,conn,alive,connected}
    this.hostId = null;
    this.cities = [];
    this.fleets = [];
    this.nextFleetId = 1;
    this.tickHandle = null;
    this.winner = null;
    this.tick = 0;
    this.createdAt = Date.now();
  }

  get playerList() {
    return [...this.players.values()];
  }

  addPlayer(id, name, conn) {
    const usedColors = new Set(this.playerList.map((p) => p.color));
    const color = PLAYER_COLORS.find((c) => !usedColors.has(c)) || '#ffffff';
    const player = {
      id,
      name: (name || 'Commander').slice(0, 16),
      color,
      conn,
      alive: true,
      connected: true,
    };
    this.players.set(id, player);
    if (!this.hostId) this.hostId = id;
    return player;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    if (this.phase === 'lobby') {
      this.players.delete(id);
      if (this.hostId === id) {
        this.hostId = this.playerList[0] ? this.playerList[0].id : null;
      }
    } else {
      // Mid-game: mark disconnected but leave their cities/fleets in play
      // for a bit so a refresh can rejoin. They're eliminated only when
      // they lose their last city like anyone else.
      p.connected = false;
    }
  }

  isEmpty() {
    return this.playerList.every((p) => !p.connected) || this.players.size === 0;
  }

  // ---------- Map generation ----------

  generateMap() {
    const players = this.playerList;
    const n = players.length;
    this.cities = [];

    const center = { x: MAP_W / 2, y: MAP_H / 2 };
    const homeRadius = Math.min(MAP_W, MAP_H) * 0.36;
    const angleOffset = Math.random() * Math.PI * 2;

    players.forEach((p, i) => {
      const angle = angleOffset + (i / n) * Math.PI * 2;
      const jitter = randRange(-0.06, 0.06);
      const x = center.x + Math.cos(angle + jitter) * homeRadius;
      const y = center.y + Math.sin(angle + jitter) * homeRadius;
      this.cities.push({
        id: this.cities.length,
        x,
        y,
        owner: p.id,
        garrison: HOME_START_GARRISON,
        prodTimer: 0,
        starveTimer: 0,
        isHome: true,
      });
    });

    const neutralCount = Math.min(40, Math.round(6 + n * 3.5 + Math.random() * 4));
    let attempts = 0;
    while (this.cities.length < neutralCount + n && attempts < 3000) {
      attempts++;
      const x = randRange(EDGE_MARGIN, MAP_W - EDGE_MARGIN);
      const y = randRange(EDGE_MARGIN, MAP_H - EDGE_MARGIN);
      const candidate = { x, y };
      const tooClose = this.cities.some((c) => dist(c, candidate) < CITY_MIN_DIST);
      if (tooClose) continue;
      this.cities.push({
        id: this.cities.length,
        x,
        y,
        owner: null,
        garrison: Math.round(randRange(NEUTRAL_MIN, NEUTRAL_MAX)),
        prodTimer: 0,
        starveTimer: 0,
        isHome: false,
      });
    }
  }

  // ---------- Lifecycle ----------

  start() {
    if (this.phase !== 'lobby') return false;
    if (this.playerList.length < 2) return false;
    this.generateMap();
    this.fleets = [];
    this.winner = null;
    this.phase = 'playing';
    this.playerList.forEach((p) => {
      p.alive = true;
    });
    this._startLoop();
    return true;
  }

  playAgain() {
    this._stopLoop();
    this.phase = 'lobby';
    this.cities = [];
    this.fleets = [];
    this.winner = null;
    this.tick = 0;
    // drop players who disconnected during the previous match
    for (const [id, p] of this.players) {
      if (!p.connected) this.players.delete(id);
    }
    if (!this.players.has(this.hostId)) {
      this.hostId = this.playerList[0] ? this.playerList[0].id : null;
    }
  }

  _startLoop() {
    this._stopLoop();
    this.tickHandle = setInterval(() => this._step(), TICK_MS);
  }

  _stopLoop() {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
  }

  destroy() {
    this._stopLoop();
  }

  // ---------- Commands ----------

  sendFleet(playerId, fromId, toId, all) {
    if (this.phase !== 'playing') return;
    const from = this.cities[fromId];
    const to = this.cities[toId];
    if (!from || !to || from === to) return;
    if (from.owner !== playerId) return;

    let sendCount;
    if (all) {
      if (from.garrison < 1) return;
      sendCount = from.garrison;
    } else {
      if (from.garrison < 2) return; // nothing meaningful to split off a lone defender
      sendCount = Math.floor(from.garrison / 2);
    }

    from.garrison -= sendCount;
    const travelTime = (dist(from, to) / FLEET_SPEED) * 1000;
    this.fleets.push({
      id: this.nextFleetId++,
      owner: playerId,
      fromId,
      toId,
      count: sendCount,
      startedAt: Date.now(),
      travelTime,
    });
  }

  // ---------- Simulation ----------

  _step() {
    this.tick++;
    const now = Date.now();

    // Production & starvation
    for (const city of this.cities) {
      if (!city.owner) continue;
      const owner = this.players.get(city.owner);
      if (!owner) continue;
      if (city.garrison < CITY_CAP) {
        city.prodTimer += TICK_MS;
        if (city.prodTimer >= PRODUCTION_INTERVAL_MS) {
          city.prodTimer = 0;
          city.garrison += 1;
        }
        city.starveTimer = 0;
      } else if (city.garrison > CITY_CAP) {
        city.starveTimer += TICK_MS;
        if (city.starveTimer >= STARVE_INTERVAL_MS) {
          city.starveTimer = 0;
          city.garrison -= 1;
        }
        city.prodTimer = 0;
      } else {
        city.prodTimer = 0;
        city.starveTimer = 0;
      }
    }

    // Fleet movement & arrivals
    const arrived = [];
    const stillFlying = [];
    for (const f of this.fleets) {
      const progress = (now - f.startedAt) / f.travelTime;
      if (progress >= 1) {
        arrived.push(f);
      } else {
        stillFlying.push(f);
      }
    }
    this.fleets = stillFlying;

    // Resolve arrivals in order (stable order = order added, i.e. order sent)
    for (const f of arrived) {
      const city = this.cities[f.toId];
      if (!city) continue;
      if (city.owner === f.owner) {
        city.garrison += f.count;
      } else if (city.garrison >= f.count) {
        city.garrison -= f.count;
      } else {
        city.owner = f.owner;
        city.garrison = f.count - city.garrison;
        city.prodTimer = 0;
        city.starveTimer = 0;
      }
    }

    this._checkWinCondition();
  }

  _checkWinCondition() {
    if (this.phase !== 'playing') return;
    const activeOwners = new Set();
    for (const c of this.cities) if (c.owner) activeOwners.add(c.owner);
    for (const f of this.fleets) activeOwners.add(f.owner);

    for (const p of this.playerList) {
      p.alive = activeOwners.has(p.id);
    }

    const remaining = this.playerList.filter((p) => p.alive);
    if (remaining.length <= 1 && this.playerList.length >= 2) {
      this.phase = 'ended';
      this.winner = remaining[0] ? remaining[0].id : null;
      this._stopLoop();
    }
  }

  // ---------- Serialization ----------

  lobbyState() {
    return {
      type: 'lobby',
      code: this.code,
      hostId: this.hostId,
      players: this.playerList.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        connected: p.connected,
      })),
    };
  }

  gameState() {
    return {
      type: 'state',
      phase: this.phase,
      tick: this.tick,
      mapW: MAP_W,
      mapH: MAP_H,
      cityCap: CITY_CAP,
      cities: this.cities.map((c) => ({
        id: c.id,
        x: c.x,
        y: c.y,
        owner: c.owner,
        garrison: c.garrison,
        isHome: c.isHome,
      })),
      fleets: this.fleets.map((f) => {
        const from = this.cities[f.fromId];
        const to = this.cities[f.toId];
        const progress = Math.min(1, (Date.now() - f.startedAt) / f.travelTime);
        return {
          id: f.id,
          owner: f.owner,
          count: f.count,
          fromId: f.fromId,
          toId: f.toId,
          x: from.x + (to.x - from.x) * progress,
          y: from.y + (to.y - from.y) * progress,
        };
      }),
      players: this.playerList.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        alive: p.alive,
        connected: p.connected,
        cityCount: this.cities.filter((c) => c.owner === p.id).length,
        unitCount:
          this.cities.filter((c) => c.owner === p.id).reduce((s, c) => s + c.garrison, 0) +
          this.fleets.filter((f) => f.owner === p.id).reduce((s, f) => s + f.count, 0),
      })),
      winner: this.winner,
    };
  }
}

module.exports = { Room, makeCode, NEUTRAL_COLOR, PLAYER_COLORS, CITY_CAP };
