// server.js
// Dot Command -- minimalist real-time strategy, online multiplayer.
// Zero npm dependencies: static file server + hand-rolled WebSocket server.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WSServer } = require('./ws-lite');
const { Room, makeCode } = require('./game');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let reqPath = decodeURIComponent(req.url.split('?')[0]);
  if (reqPath === '/') reqPath = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, reqPath));

  // Prevent path traversal outside public/
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WSServer();
server.on('upgrade', (req, socket) => {
  if (req.headers['upgrade'] !== 'websocket') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket);
});

// ---------- Room registry ----------

const rooms = new Map(); // code -> Room

function getOrCreateRoom() {
  let code;
  do {
    code = makeCode();
  } while (rooms.has(code));
  const room = new Room(code);
  rooms.set(code, room);
  return room;
}

function broadcastLobby(room) {
  const msg = JSON.stringify(room.lobbyState());
  for (const p of room.playerList) {
    if (p.connected && p.conn) p.conn.send(msg);
  }
}

function broadcastState(room) {
  const msg = JSON.stringify(room.gameState());
  for (const p of room.playerList) {
    if (p.connected && p.conn) p.conn.send(msg);
  }
}

function cleanupRoomIfEmpty(room) {
  if (room.isEmpty()) {
    room.destroy();
    rooms.delete(room.code);
  }
}

// Periodically broadcast state for rooms in play (production/starvation/combat
// happen on the room's own tick loop; we push a network update on a slightly
// slower cadence to keep bandwidth sane while staying responsive).
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.phase === 'playing') broadcastState(room);
  }
}, 100);

wss.on('connection', (conn) => {
  conn.playerId = crypto.randomBytes(8).toString('hex');
  conn.room = null;

  conn.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }

    try {
      handleMessage(conn, msg);
    } catch (e) {
      console.error('Error handling message', e);
      conn.send(JSON.stringify({ type: 'error', message: 'Server error.' }));
    }
  });

  conn.on('close', () => {
    const room = conn.room;
    if (!room) return;
    room.removePlayer(conn.playerId);
    if (room.phase === 'lobby') {
      broadcastLobby(room);
    } else {
      broadcastState(room);
    }
    cleanupRoomIfEmpty(room);
  });
});

function handleMessage(conn, msg) {
  switch (msg.type) {
    case 'create': {
      const room = getOrCreateRoom();
      const player = room.addPlayer(conn.playerId, msg.name, conn);
      conn.room = room;
      conn.send(JSON.stringify({ type: 'joined', code: room.code, playerId: player.id }));
      broadcastLobby(room);
      break;
    }
    case 'join': {
      const code = (msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) {
        conn.send(JSON.stringify({ type: 'error', message: `No room found with code ${code}.` }));
        return;
      }
      if (room.phase !== 'lobby') {
        conn.send(JSON.stringify({ type: 'error', message: 'That match has already started.' }));
        return;
      }
      if (room.playerList.length >= 6) {
        conn.send(JSON.stringify({ type: 'error', message: 'That room is full (6 players max).' }));
        return;
      }
      const player = room.addPlayer(conn.playerId, msg.name, conn);
      conn.room = room;
      conn.send(JSON.stringify({ type: 'joined', code: room.code, playerId: player.id }));
      broadcastLobby(room);
      break;
    }
    case 'start': {
      const room = conn.room;
      if (!room) return;
      if (conn.playerId !== room.hostId) {
        conn.send(JSON.stringify({ type: 'error', message: 'Only the host can start the match.' }));
        return;
      }
      const ok = room.start();
      if (!ok) {
        conn.send(JSON.stringify({ type: 'error', message: 'Need at least 2 players to start.' }));
        return;
      }
      broadcastState(room);
      break;
    }
    case 'send': {
      const room = conn.room;
      if (!room) return;
      room.sendFleet(conn.playerId, msg.from, msg.to, !!msg.all);
      break;
    }
    case 'playAgain': {
      const room = conn.room;
      if (!room) return;
      if (conn.playerId !== room.hostId) return;
      room.playAgain();
      broadcastLobby(room);
      break;
    }
    case 'leave': {
      const room = conn.room;
      if (!room) return;
      room.removePlayer(conn.playerId);
      conn.room = null;
      if (room.phase === 'lobby') broadcastLobby(room);
      else broadcastState(room);
      cleanupRoomIfEmpty(room);
      break;
    }
    default:
      break;
  }
}

server.listen(PORT, () => {
  console.log(`Dot Command server running at http://localhost:${PORT}`);
  console.log('Open that address in a browser, and share your LAN IP with friends to play together.');
});
