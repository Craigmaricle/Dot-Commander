(() => {
  'use strict';

  // ---------- DOM ----------
  const screens = {
    menu: document.getElementById('screen-menu'),
    lobby: document.getElementById('screen-lobby'),
    game: document.getElementById('screen-game'),
  };
  const nameInput = document.getElementById('name-input');
  const codeInput = document.getElementById('code-input');
  const btnCreate = document.getElementById('btn-create');
  const btnJoin = document.getElementById('btn-join');
  const menuError = document.getElementById('menu-error');

  const lobbyCode = document.getElementById('lobby-code');
  const lobbyPlayers = document.getElementById('lobby-players');
  const btnStart = document.getElementById('btn-start');
  const btnLeaveLobby = document.getElementById('btn-leave-lobby');
  const lobbyError = document.getElementById('lobby-error');

  const gameCode = document.getElementById('game-code');
  const scoreboardEl = document.getElementById('scoreboard');
  const sendAllCheck = document.getElementById('sendall-check');
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');
  const canvasWrap = document.querySelector('.canvas-wrap');

  const overlayEnd = document.getElementById('overlay-end');
  const endEyebrow = document.getElementById('end-eyebrow');
  const endTitle = document.getElementById('end-title');
  const endStandings = document.getElementById('end-standings');
  const btnPlayAgain = document.getElementById('btn-play-again');
  const endWait = document.getElementById('end-wait');
  const btnLeaveEnd = document.getElementById('btn-leave-end');

  // ---------- State ----------
  let ws = null;
  let myId = null;
  let hostId = null;
  let roomCode = null;
  let selectedCityId = null;

  let prevState = null; // for interpolation
  let curState = null;
  let prevReceivedAt = 0;
  let curReceivedAt = 0;

  const NEUTRAL_COLOR = '#8a8f98';

  function showScreen(name) {
    Object.values(screens).forEach((s) => s.classList.remove('active'));
    if (screens[name]) screens[name].classList.add('active');
  }

  function persistedName() {
    try {
      return localStorage.getItem('dc-name') || '';
    } catch (e) {
      return '';
    }
  }
  function persistName(n) {
    try {
      localStorage.setItem('dc-name', n);
    } catch (e) {
      /* ignore */
    }
  }
  nameInput.value = persistedName();

  // ---------- Networking ----------
  function connect() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return ws;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);
    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      handleServerMessage(msg);
    });
    ws.addEventListener('close', () => {
      if (screens.game.classList.contains('active') || screens.lobby.classList.contains('active')) {
        showMenuError('Connection lost. Refresh to reconnect.');
        showScreen('menu');
      }
    });
    return ws;
  }

  function send(obj) {
    const socket = connect();
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(obj));
    } else {
      socket.addEventListener('open', () => socket.send(JSON.stringify(obj)), { once: true });
    }
  }

  function showMenuError(text) {
    menuError.textContent = text;
    menuError.hidden = false;
  }
  function showLobbyError(text) {
    lobbyError.textContent = text;
    lobbyError.hidden = false;
  }

  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'joined':
        myId = msg.playerId;
        roomCode = msg.code;
        menuError.hidden = true;
        lobbyError.hidden = true;
        lobbyCode.textContent = roomCode;
        gameCode.textContent = `ROOM ${roomCode}`;
        showScreen('lobby');
        break;
      case 'lobby':
        renderLobby(msg);
        break;
      case 'state':
        onState(msg);
        break;
      case 'error':
        if (screens.lobby.classList.contains('active')) showLobbyError(msg.message);
        else showMenuError(msg.message);
        break;
      default:
        break;
    }
  }

  // ---------- Menu ----------
  btnCreate.addEventListener('click', () => {
    const name = nameInput.value.trim() || 'Commander';
    persistName(name);
    menuError.hidden = true;
    send({ type: 'create', name });
  });

  btnJoin.addEventListener('click', () => {
    const name = nameInput.value.trim() || 'Commander';
    const code = codeInput.value.trim().toUpperCase();
    if (code.length !== 4) {
      showMenuError('Enter the 4-letter room code.');
      return;
    }
    persistName(name);
    menuError.hidden = true;
    send({ type: 'join', name, code });
  });
  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  });
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnJoin.click();
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnCreate.click();
  });

  // ---------- Lobby ----------
  function renderLobby(msg) {
    hostId = msg.hostId;
    roomCode = msg.code;
    lobbyCode.textContent = roomCode;
    gameCode.textContent = `ROOM ${roomCode}`;
    lobbyPlayers.innerHTML = '';
    msg.players.forEach((p) => {
      const li = document.createElement('li');
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = p.color;
      li.appendChild(sw);
      const label = document.createElement('span');
      label.textContent = p.name + (p.id === myId ? ' (you)' : '');
      li.appendChild(label);
      if (p.id === msg.hostId) {
        const tag = document.createElement('span');
        tag.className = 'host-tag';
        tag.textContent = 'HOST';
        li.appendChild(tag);
      } else if (!p.connected) {
        const tag = document.createElement('span');
        tag.className = 'offline-tag';
        tag.textContent = 'offline';
        li.appendChild(tag);
      }
      lobbyPlayers.appendChild(li);
    });

    const isHost = myId === msg.hostId;
    const enough = msg.players.length >= 2;
    if (isHost) {
      btnStart.disabled = !enough;
      btnStart.textContent = enough ? 'Start Match' : 'Need at least 2 players';
    } else {
      btnStart.disabled = true;
      btnStart.textContent = 'Waiting for host to start…';
    }
    showScreen('lobby');
    overlayEnd.hidden = true;
  }

  btnStart.addEventListener('click', () => {
    if (btnStart.disabled) return;
    send({ type: 'start' });
  });
  btnLeaveLobby.addEventListener('click', () => {
    send({ type: 'leave' });
    location.reload();
  });
  btnLeaveEnd.addEventListener('click', () => {
    send({ type: 'leave' });
    location.reload();
  });

  // ---------- Game state ----------
  function onState(msg) {
    if (msg.phase === 'playing' || msg.phase === 'ended') {
      showScreen('game');
    }
    prevState = curState || msg;
    prevReceivedAt = curReceivedAt || performance.now();
    curState = msg;
    curReceivedAt = performance.now();

    renderScoreboard(msg);

    if (msg.phase === 'ended') {
      showEndOverlay(msg);
    } else {
      overlayEnd.hidden = true;
    }
  }

  function renderScoreboard(state) {
    scoreboardEl.innerHTML = '';
    state.players.forEach((p) => {
      const chip = document.createElement('span');
      chip.className = 'score-chip' + (p.alive ? '' : ' dead');
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = p.color;
      chip.appendChild(sw);
      const label = document.createElement('span');
      label.textContent = `${p.name}: ${p.cityCount}c / ${p.unitCount}u`;
      chip.appendChild(label);
      scoreboardEl.appendChild(chip);
    });
  }

  function showEndOverlay(state) {
    const winner = state.players.find((p) => p.id === state.winner);
    const iWon = state.winner === myId;
    endEyebrow.textContent = 'Match over';
    endTitle.textContent = winner ? `${winner.name} wins${iWon ? ' — that\'s you!' : ''}` : 'Draw';

    endStandings.innerHTML = '';
    [...state.players]
      .sort((a, b) => b.cityCount - a.cityCount || b.unitCount - a.unitCount)
      .forEach((p) => {
        const row = document.createElement('div');
        row.className = 'standing-row';
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = p.color;
        row.appendChild(sw);
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = p.name + (p.id === myId ? ' (you)' : '');
        row.appendChild(name);
        const stats = document.createElement('span');
        stats.textContent = `${p.cityCount} cities · ${p.unitCount} units`;
        row.appendChild(stats);
        endStandings.appendChild(row);
      });

    const isHost = myId === hostId;
    btnPlayAgain.hidden = !isHost;
    endWait.hidden = isHost;
    overlayEnd.hidden = false;
  }

  btnPlayAgain.addEventListener('click', () => {
    send({ type: 'playAgain' });
  });

  // ---------- Canvas rendering ----------
  let logicalW = 1600;
  let logicalH = 900;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const wrapW = canvasWrap.clientWidth;
    const wrapH = canvasWrap.clientHeight;
    const scale = Math.min(wrapW / logicalW, wrapH / logicalH);
    const cssW = Math.max(1, Math.floor(logicalW * scale));
    const cssH = Math.max(1, Math.floor(logicalH * scale));
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
  }
  window.addEventListener('resize', resizeCanvas);
  // The canvas wrapper only gets real dimensions once the game screen becomes
  // visible (it's `display: none` before that), and a class toggle doesn't
  // fire a window 'resize' event -- so watch the element itself.
  if (window.ResizeObserver) {
    new ResizeObserver(() => resizeCanvas()).observe(canvasWrap);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function interpolatedState() {
    if (!curState) return null;
    if (!prevState || prevState === curState) return curState;
    const span = curReceivedAt - prevReceivedAt || 1;
    const t = Math.max(0, Math.min(1, (performance.now() - curReceivedAt) / span + 1));
    // t in [0,1] mapped across the interval leading up to curState's arrival
    const cities = curState.cities.map((c) => {
      const prev = prevState.cities.find((pc) => pc.id === c.id);
      if (!prev) return c;
      return { ...c, garrison: lerp(prev.garrison, c.garrison, t) };
    });
    const fleets = curState.fleets.map((f) => {
      const prev = prevState.fleets.find((pf) => pf.id === f.id);
      if (!prev) return f;
      return { ...f, x: lerp(prev.x, f.x, t), y: lerp(prev.y, f.y, t) };
    });
    return { ...curState, cities, fleets };
  }

  function cityRadius(garrison) {
    return 13 + Math.min(garrison, 12) * 2.1;
  }

  function draw() {
    requestAnimationFrame(draw);
    if (!curState) return;
    logicalW = curState.mapW || logicalW;
    logicalH = curState.mapH || logicalH;

    const state = interpolatedState();
    ctx.clearRect(0, 0, logicalW, logicalH);

    // faint grid
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    const step = 80;
    for (let x = 0; x < logicalW; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, logicalH);
      ctx.stroke();
    }
    for (let y = 0; y < logicalH; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(logicalW, y);
      ctx.stroke();
    }
    ctx.restore();

    const playersById = new Map(state.players.map((p) => [p.id, p]));

    // fleets (draw under cities' glow but over grid)
    state.fleets.forEach((f) => {
      const color = playersById.get(f.owner) ? playersById.get(f.owner).color : NEUTRAL_COLOR;
      const from = state.cities.find((c) => c.id === f.fromId);
      const to = state.cities.find((c) => c.id === f.toId);
      if (from && to) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.fillStyle = color;
      ctx.arc(f.x, f.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0a0d13';
      ctx.font = '600 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(Math.round(f.count), f.x, f.y + 0.5);
    });

    // cities
    state.cities.forEach((c) => {
      const color = c.owner ? (playersById.get(c.owner) ? playersById.get(c.owner).color : NEUTRAL_COLOR) : NEUTRAL_COLOR;
      const r = cityRadius(c.garrison);
      const isSelected = c.id === selectedCityId;

      if (isSelected) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, r + 7, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // subtle glow
      const grad = ctx.createRadialGradient(c.x, c.y, r * 0.2, c.x, c.y, r * 1.8);
      grad.addColorStop(0, color + '55');
      grad.addColorStop(1, color + '00');
      ctx.beginPath();
      ctx.fillStyle = grad;
      ctx.arc(c.x, c.y, r * 1.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.fillStyle = color;
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();

      if (c.isHome) {
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 2;
        ctx.arc(c.x, c.y, r + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = '#06090f';
      ctx.font = '600 13px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(Math.round(c.garrison), c.x, c.y + 1);
    });
  }
  requestAnimationFrame(draw);

  // ---------- Input ----------
  function canvasPointToLogical(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = logicalW / rect.width;
    const scaleY = logicalH / rect.height;
    return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
  }

  function cityAt(point) {
    if (!curState) return null;
    let best = null;
    let bestDist = Infinity;
    for (const c of curState.cities) {
      const d = Math.hypot(c.x - point.x, c.y - point.y);
      const r = cityRadius(c.garrison) + 6;
      if (d <= r && d < bestDist) {
        best = c;
        bestDist = d;
      }
    }
    return best;
  }

  let pointerDownCity = null;

  canvas.addEventListener('pointerdown', (e) => {
    if (!curState || curState.phase !== 'playing') return;
    const pt = canvasPointToLogical(e.clientX, e.clientY);
    pointerDownCity = cityAt(pt);
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!curState || curState.phase !== 'playing') return;
    const pt = canvasPointToLogical(e.clientX, e.clientY);
    const upCity = cityAt(pt);

    const startCity = pointerDownCity;
    pointerDownCity = null;

    if (!upCity) {
      selectedCityId = null;
      return;
    }

    const isMine = (c) => c && c.owner === myId;

    // Dragged from an owned city to a different city: issue order directly.
    if (startCity && upCity && startCity.id !== upCity.id && isMine(startCity)) {
      const sendAll = e.shiftKey || sendAllCheck.checked;
      send({ type: 'send', from: startCity.id, to: upCity.id, all: sendAll });
      selectedCityId = startCity.id;
      return;
    }

    // Simple click on the currently selected city's target
    if (selectedCityId !== null && selectedCityId !== upCity.id) {
      const from = curState.cities.find((c) => c.id === selectedCityId);
      if (isMine(from)) {
        const sendAll = e.shiftKey || sendAllCheck.checked;
        send({ type: 'send', from: from.id, to: upCity.id, all: sendAll });
        return;
      }
    }

    // Otherwise: select/deselect
    if (isMine(upCity)) {
      selectedCityId = selectedCityId === upCity.id ? null : upCity.id;
    } else {
      selectedCityId = null;
    }
  });

  window.addEventListener('load', () => {
    resizeCanvas();
    connect();
  });

  // Lightweight debug hook used by the automated smoke test (test/browser.js).
  // Harmless in production: it only exposes state the client already holds.
  window.__dcDebugState = () => ({ myId, state: curState });

  window.addEventListener('beforeunload', () => {
    if (ws && ws.readyState === WebSocket.OPEN) send({ type: 'leave' });
  });
})();
