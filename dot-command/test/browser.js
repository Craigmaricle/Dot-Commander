// Visual/UX smoke test: drives two real browser contexts against a running
// server (start `node server.js` first) to make sure the actual DOM/canvas
// flow works, not just the WebSocket protocol.
const { chromium } = require('playwright');
const path = require('path');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium/chrome-linux/chrome' }).catch(() => chromium.launch());
  const consoleErrors = [];

  const ctx1 = await browser.newContext();
  const ctx2 = await browser.newContext();
  const page1 = await ctx1.newPage();
  const page2 = await ctx2.newPage();
  for (const [label, page] of [['P1', page1], ['P2', page2]]) {
    page.on('console', (msg) => {
      const text = msg.text();
      // Ignore font-loading failures: this sandbox's network egress blocks
      // fonts.googleapis.com, which is unrelated to the app's own code and
      // simply falls back to the declared fallback font stack.
      if (/fonts\.g(oogleapis|static)\.com|ERR_TUNNEL_CONNECTION_FAILED/.test(text)) return;
      if (msg.type() === 'error') consoleErrors.push(`[${label}] ${text}`);
    });
    page.on('pageerror', (err) => consoleErrors.push(`[${label}] pageerror: ${err.message}`));
  }

  await page1.goto('http://localhost:3000');
  await page2.goto('http://localhost:3000');

  await page1.fill('#name-input', 'Alice');
  await page1.click('#btn-create');
  await page1.waitForSelector('#screen-lobby.active', { timeout: 5000 });
  const code = (await page1.textContent('#lobby-code')).trim();
  console.log('Room code from UI:', code);
  if (!/^[A-Z0-9]{4}$/.test(code)) throw new Error('Lobby code did not render correctly: ' + code);

  await page2.fill('#name-input', 'Bob');
  await page2.fill('#code-input', code);
  await page2.click('#btn-join');
  await page2.waitForSelector('#screen-lobby.active', { timeout: 5000 });

  await page1.waitForFunction(() => {
    const items = document.querySelectorAll('#lobby-players li');
    return items.length === 2;
  }, { timeout: 5000 });
  console.log('Both players visible in lobby.');

  const startEnabled = await page1.isEnabled('#btn-start');
  if (!startEnabled) throw new Error('Start button should be enabled for host with 2 players');
  await page1.click('#btn-start');

  await page1.waitForSelector('#screen-game.active', { timeout: 5000 });
  await page2.waitForSelector('#screen-game.active', { timeout: 5000 });
  console.log('Both clients transitioned to the game screen.');

  await sleep(800);
  const scoreboardText = await page1.textContent('#scoreboard');
  console.log('Scoreboard:', scoreboardText.replace(/\s+/g, ' ').trim());
  if (!scoreboardText.includes('Alice') || !scoreboardText.includes('Bob')) {
    throw new Error('Scoreboard missing a player name');
  }

  // Try an actual click-to-select / click-to-send interaction on P1's canvas.
  const canvasBox = await page1.locator('#game-canvas').boundingBox();
  console.log('Canvas box:', canvasBox);
  if (!canvasBox || canvasBox.width < 10) throw new Error('Canvas did not render with real size');

  // Exercise the actual click-to-select / click-to-send interaction: click
  // Alice's home city, then click a neutral city, and confirm a fleet spawns.
  const fleetCountBefore = await page1.evaluate(() => window.__dcDebugFleetCount ? window.__dcDebugFleetCount() : null);
  const cityInfo = await page1.evaluate(() => {
    const s = window.__dcDebugState ? window.__dcDebugState() : null;
    if (!s || !s.state) return null;
    const mine = s.state.cities.find((c) => c.owner === s.myId);
    const neutral = s.state.cities.find((c) => !c.owner);
    return { mine, neutral, mapW: s.state.mapW, mapH: s.state.mapH };
  });
  if (cityInfo && cityInfo.mine && cityInfo.neutral) {
    const box = canvasBox;
    const toScreen = (logicalX, logicalY) => ({
      x: box.x + (logicalX / cityInfo.mapW) * box.width,
      y: box.y + (logicalY / cityInfo.mapH) * box.height,
    });
    const from = toScreen(cityInfo.mine.x, cityInfo.mine.y);
    const to = toScreen(cityInfo.neutral.x, cityInfo.neutral.y);
    await page1.mouse.click(from.x, from.y);
    await sleep(150);
    await page1.mouse.click(to.x, to.y);
    await sleep(300);
    const fleetsAfter = await page1.evaluate(() => (window.__dcDebugState ? window.__dcDebugState().state.fleets.length : -1));
    console.log('Fleets after click-to-send interaction:', fleetsAfter);
    if (fleetsAfter < 1) throw new Error('Click-to-send did not create a fleet');
  } else {
    console.warn('Skipping click-to-send interaction check (debug hook or cities unavailable)');
  }

  // Take a screenshot of both clients for a visual sanity check.
  await page1.screenshot({ path: path.join(__dirname, 'shot-p1.png') });
  await page2.screenshot({ path: path.join(__dirname, 'shot-p2.png') });

  await sleep(500);
  if (consoleErrors.length) {
    console.warn('Console errors captured:\n' + consoleErrors.join('\n'));
    throw new Error('Console errors occurred during the run');
  }

  console.log('BROWSER SMOKE TEST PASSED');
  await browser.close();
  process.exit(0);
})().catch((e) => {
  console.error('BROWSER TEST FAILED:', e);
  process.exit(1);
});
