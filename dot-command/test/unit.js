// Direct unit tests against the Room simulation logic (no networking).
const { Room } = require('../game');

function fakeConn() {
  return { send: () => {} };
}

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
  console.log('  ok:', msg);
}

// ---- Starvation ----
(() => {
  console.log('Test: starvation reduces garrison above cap');
  const room = new Room('TEST');
  room.addPlayer('p1', 'Alice', fakeConn());
  room.addPlayer('p2', 'Bob', fakeConn());
  room.start();
  room._stopLoop(); // drive ticks manually for determinism

  const city = room.cities.find((c) => c.owner === 'p1');
  city.garrison = 9; // above CITY_CAP (5)

  // STARVE_INTERVAL_MS = 1800, TICK_MS = 100 -> 18 ticks to lose one unit
  for (let i = 0; i < 18; i++) room._step();
  assert(city.garrison === 8, `garrison should drop to 8 after starve interval, got ${city.garrison}`);

  for (let i = 0; i < 18; i++) room._step();
  assert(city.garrison === 7, `garrison should drop to 7 after another interval, got ${city.garrison}`);

  // Should stop starving once at cap
  city.garrison = 5;
  for (let i = 0; i < 40; i++) room._step();
  assert(city.garrison === 5 || city.garrison === 6, `garrison should not starve below/at cap, got ${city.garrison}`);
  room.destroy();
})();

// ---- Production ----
(() => {
  console.log('Test: production grows garrison up to cap');
  const room = new Room('TEST2');
  room.addPlayer('p1', 'Alice', fakeConn());
  room.addPlayer('p2', 'Bob', fakeConn());
  room.start();
  room._stopLoop();

  const city = room.cities.find((c) => c.owner === 'p1');
  city.garrison = 2;
  // PRODUCTION_INTERVAL_MS = 2400 -> 24 ticks per +1
  for (let i = 0; i < 24; i++) room._step();
  assert(city.garrison === 3, `garrison should grow to 3, got ${city.garrison}`);

  city.garrison = 5; // at cap
  for (let i = 0; i < 100; i++) room._step();
  assert(city.garrison === 5, `garrison should not exceed cap from production, got ${city.garrison}`);
  room.destroy();
})();

// ---- Combat + win condition ----
(() => {
  console.log('Test: capturing all enemy cities ends the match');
  const room = new Room('TEST3');
  room.addPlayer('p1', 'Alice', fakeConn());
  room.addPlayer('p2', 'Bob', fakeConn());
  room.start();
  room._stopLoop();

  // Strip the map down to exactly the two home cities for a clean elimination test.
  const home1 = room.cities.find((c) => c.owner === 'p1');
  const home2 = room.cities.find((c) => c.owner === 'p2');
  room.cities = [home1, home2];
  home1.id = 0;
  home2.id = 1;
  home1.garrison = 10;
  home2.garrison = 2;

  room.sendFleet('p1', home1.id, home2.id, true);
  assert(home1.garrison === 0, 'sending all should empty the source city');
  assert(room.fleets.length === 1, 'one fleet should be in flight');

  // Force-resolve: fast-forward past travel time
  room.fleets[0].startedAt = Date.now() - room.fleets[0].travelTime - 10;
  room._step();

  assert(home2.owner === 'p1', `p2 home should be captured by p1, owner=${home2.owner}`);
  assert(room.phase === 'ended', `match should have ended, phase=${room.phase}`);
  assert(room.winner === 'p1', `winner should be p1, got ${room.winner}`);
  room.destroy();
})();

// ---- Half vs all send ----
(() => {
  console.log('Test: default send is half, rounded down, minimum 1');
  const room = new Room('TEST4');
  room.addPlayer('p1', 'Alice', fakeConn());
  room.addPlayer('p2', 'Bob', fakeConn());
  room.start();
  room._stopLoop();

  const home1 = room.cities.find((c) => c.owner === 'p1');
  const neutral = room.cities.find((c) => !c.owner);
  home1.garrison = 5;
  room.sendFleet('p1', home1.id, neutral.id, false);
  assert(home1.garrison === 3, `half of 5 rounded down = 2 sent, 3 remain, got ${home1.garrison}`);
  assert(room.fleets[0].count === 2, `fleet should carry 2 units, got ${room.fleets[0].count}`);

  home1.garrison = 1;
  room.sendFleet('p1', home1.id, neutral.id, false);
  assert(home1.garrison === 1, 'cannot split a garrison of 1 with a half-send (no-op)');
  room.destroy();
})();

console.log('\nALL UNIT TESTS PASSED');
