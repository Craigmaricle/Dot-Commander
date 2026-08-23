# Dot Command

A minimalist real-time strategy game, inspired by *War of Dots*. Command an
army of dots in real time, capture cities, and outmaneuver up to five rivals
on a randomized map — free, no build step, and playable with friends over the
network.

## Core rules

- Every city has a garrison. Owned cities produce **+1 unit** every couple of
  seconds until they reach a garrison of **5**.
- Stack more than 5 units in one city (by reinforcing it) and the excess
  **starves off** over time — turtling is a losing strategy, you have to keep
  your army moving.
- Click one of your cities to select it, then click another city to send
  **half** your garrison at it. **Shift+click** (or toggle "Send all" on
  touch devices) sends **everything**.
- Sending units at an empty or enemy city: if your fleet outnumbers the
  defenders, you capture it. If not, you just weaken it.
- Capture every rival's last city to win the match.

## Running it

Requires [Node.js](https://nodejs.org) 18 or newer. There are **no
dependencies to install** — the whole multiplayer server is built on Node's
standard library, so you can skip `npm install` entirely.

```
node server.js
```

Then open **http://localhost:3000** in your browser. Create a room, share the
4-letter code, and have friends join from their own browsers.

(`npm start` does the same thing, if you'd rather use that.)

## Playing with friends

**Same room / same WiFi (LAN):** find your computer's local IP address
(`ipconfig` on Windows, `ifconfig` or `ip addr` on Mac/Linux — look for
something like `192.168.x.x`), then have others visit
`http://<your-ip>:3000` from their own devices. You may need to allow
incoming connections on port 3000 in your firewall.

**Over the internet:** you'll need to deploy the server somewhere reachable
from the internet. It's a plain Node.js app with zero dependencies, so any
Node host works. A couple of easy free options:

1. **Render.com** — create a new "Web Service", connect this folder (push it
   to a GitHub repo first), set the start command to `node server.js`, and
   deploy. Render gives you a public URL automatically.
2. **Railway.app** — similar flow: push to GitHub, "New Project" → "Deploy
   from GitHub repo", it detects Node.js and runs `npm start` automatically.

Either way, once deployed, everyone opens the same public URL and plays from
there — no port forwarding needed. The server reads the `PORT` environment
variable automatically (both platforms set this for you).

## Project layout

```
dot-command/
├── server.js       HTTP + WebSocket server, room registry, message routing
├── game.js         Game simulation: map generation, production, combat, win condition
├── ws-lite.js       A ~200-line dependency-free WebSocket server implementation
├── public/
│   ├── index.html   Menu / lobby / game / end screens
│   ├── style.css    Look and feel
│   └── client.js    Canvas rendering, input handling, networking
└── test/
    ├── unit.js       Engine tests (production, starvation, combat, win condition)
    └── sim.js        End-to-end test: spins up two simulated players against a
                       running server (run `node server.js` first, then this)
```

Run the engine tests any time with:

```
npm test
```

## Tuning the game

Most of the "feel" of a match lives at the top of `game.js` as named
constants: city capacity, production/starvation speed, fleet travel speed,
map size, and how many neutral cities get scattered around per player. Tweak
those and restart the server to try a different pace.

## Notes on scale

Rooms support 2–6 players. Map size (number of neutral cities) scales with
player count. There's no persistence or accounts — rooms live only in the
server's memory for as long as the process runs and at least one player is
connected.
