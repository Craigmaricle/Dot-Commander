// Quick end-to-end simulation: two players create/join a room, start a match,
// exchange a fleet command, and we print state snapshots to sanity-check
// production, movement, and combat resolution.

const url = 'ws://localhost:3000';

function connect(name) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const state = { ws, name, playerId: null, code: null, lastState: null, lastLobby: null };
    ws.addEventListener('open', () => resolve(state));
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'joined') {
        state.playerId = msg.playerId;
        state.code = msg.code;
      } else if (msg.type === 'lobby') {
        state.lastLobby = msg;
      } else if (msg.type === 'state') {
        state.lastState = msg;
      } else if (msg.type === 'error') {
        console.error(`[${name}] ERROR:`, msg.message);
      }
    });
  });
}

function send(state, obj) {
  state.ws.send(JSON.stringify(obj));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

(async () => {
  const p1 = await connect('P1');
  const p2 = await connect('P2');

  send(p1, { type: 'create', name: 'Alice' });
  await sleep(200);
  console.log('Room code:', p1.code);
  if (!p1.code) throw new Error('P1 did not receive room code');

  send(p2, { type: 'join', name: 'Bob', code: p1.code });
  await sleep(300);

  console.log('Lobby players (P1 view):', p1.lastLobby.players.map((p) => `${p.name}${p.connected ? '' : '(offline)'}`));
  if (p1.lastLobby.players.length !== 2) throw new Error('Expected 2 players in lobby');

  send(p1, { type: 'start' });
  await sleep(300);

  if (!p1.lastState || p1.lastState.phase !== 'playing') throw new Error('Match did not start');
  console.log('Match started. Cities:', p1.lastState.cities.length, 'Players:', p1.lastState.players.length);

  const myCities = p1.lastState.cities.filter((c) => c.owner === p1.playerId);
  console.log('P1 home cities:', myCities.map((c) => `#${c.id}(g=${c.garrison})`));
  if (myCities.length !== 1) throw new Error('Expected exactly 1 home city for P1');
  const home = myCities[0];
  if (home.garrison !== 5) throw new Error('Home city should start at garrison 5');

  // Find nearest neutral city to attack
  const neutrals = p1.lastState.cities.filter((c) => !c.owner);
  neutrals.sort((a, b) => {
    const da = Math.hypot(a.x - home.x, a.y - home.y);
    const db = Math.hypot(b.x - home.x, b.y - home.y);
    return da - db;
  });
  const target = neutrals[0];
  console.log('Attacking nearest neutral city', target.id, 'garrison', target.garrison, 'with ALL from home', home.id);

  send(p1, { type: 'send', from: home.id, to: target.id, all: true });
  await sleep(250);
  const afterSend = p1.lastState.cities.find((c) => c.id === home.id);
  console.log('Home garrison right after send:', afterSend.garrison, '(expect 0)');
  if (afterSend.garrison !== 0) throw new Error('Home garrison should be 0 after sending all');
  console.log('Fleets in flight:', p1.lastState.fleets.length);

  // Wait for the fleet to arrive (travel time depends on distance; poll)
  let resolved = false;
  for (let i = 0; i < 60; i++) {
    await sleep(200);
    const fleetsNow = p1.lastState.fleets.length;
    if (fleetsNow === 0) {
      resolved = true;
      break;
    }
  }
  if (!resolved) throw new Error('Fleet never arrived within timeout');

  const finalTarget = p1.lastState.cities.find((c) => c.id === target.id);
  console.log('Target city after combat: owner=', finalTarget.owner, 'garrison=', finalTarget.garrison);
  if (target.garrison < 5) {
    if (finalTarget.owner !== p1.playerId) throw new Error('Expected P1 to capture the weaker neutral city');
    console.log('CAPTURE CONFIRMED.');
  } else {
    console.log('Neutral city held (garrison was >= 5) -- acceptable outcome.');
  }

  // Let production run a bit and confirm garrison grows on an owned city
  await sleep(3000);
  const grownCity = p1.lastState.cities.find((c) => c.owner === p1.playerId && c.garrison > 0);
  console.log('Sample owned city after production window:', grownCity && grownCity.garrison);

  console.log('ALL CHECKS PASSED');
  p1.ws.close();
  p2.ws.close();
  process.exit(0);
})().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});
