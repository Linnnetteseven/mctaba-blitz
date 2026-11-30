'use strict';

const path = require('path');
const http = require('http');
const os = require('os');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { GameStore, LIMITS } = require('./lib/game');

function createApp(opts = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 512 * 1024 });
  const store = new GameStore({
    getReadyMs: opts.getReadyMs != null ? opts.getReadyMs : process.env.GET_READY_MS,
    podiumMs: opts.podiumMs != null ? opts.podiumMs : process.env.PODIUM_MS
  });

  app.disable('x-powered-by');
  app.get('/healthz', (req, res) => res.type('text').send('ok'));
  app.get('/host', (req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));

  // QR code for the join link, drawn as SVG. Nothing is stored.
  app.get('/api/qr', async (req, res) => {
    const text = String(req.query.text || '').slice(0, 300);
    if (!text) return res.status(400).end();
    try {
      const svg = await QRCode.toString(text, {
        type: 'svg', margin: 1, errorCorrectionLevel: 'M',
        color: { dark: '#0F1B2D', light: '#FFFFFF' }
      });
      res.set('Cache-Control', 'public, max-age=3600').type('image/svg+xml').send(svg);
    } catch (e) {
      res.status(400).end();
    }
  });

  // ----- question pictures -----
  // The host screen uploads each picture after it opens a game. Pictures live
  // in memory with that game and are gone when the game closes.

  function sniffImage(buf) {
    if (buf.length < 12) return null;
    if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
    if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    return null;
  }

  app.put('/api/games/:pin/images/:index',
    express.raw({ type: () => true, limit: LIMITS.imageBytes }),
    (req, res) => {
      const game = store.get(req.params.pin);
      if (!game || req.get('x-host-key') !== game.hostKey) return res.status(403).json({ error: 'That game is no longer running.' });
      const type = Buffer.isBuffer(req.body) ? sniffImage(req.body) : null;
      if (!type) return res.status(415).json({ error: 'Pictures must be PNG, JPG, GIF or WebP.' });
      const result = game.addImage(Number(req.params.index), type, req.body);
      res.status(result.error ? 400 : 200).json(result);
    });

  app.get('/img/:pin/:id', (req, res) => {
    const game = store.get(req.params.pin);
    const image = game && game.images.get(req.params.id);
    if (!image) return res.status(404).end();
    res.set({
      'Content-Type': image.type,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Cache-Control': 'private, max-age=3600'
    }).send(image.data);
  });

  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'That picture is too big (4 MB at most).' });
    next(err);
  });

  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

  const hostRoom = (pin) => `host:${pin}`;

  function pushState(game) {
    io.to(hostRoom(game.pin)).emit('host:state', game.hostState());
    for (const p of game.players.values()) {
      if (p.connected && p.socketId) io.to(p.socketId).emit('player:state', game.playerState(p));
    }
  }

  function wire(game) {
    game.listener = (type, payload) => {
      if (type === 'state') pushState(game);
      else if (type === 'answers') {
        io.to(hostRoom(game.pin)).emit('host:answers', { answersIn: game.answersIn(), players: game.players.size });
      } else if (type === 'kicked' && payload.socketId) {
        io.to(payload.socketId).emit('player:kicked');
        const s = io.sockets.sockets.get(payload.socketId);
        if (s) s.data.playerId = null;
      }
    };
  }

  function closeGame(game) {
    for (const p of game.players.values()) {
      if (p.socketId) io.to(p.socketId).emit('game:closed');
    }
    io.to(hostRoom(game.pin)).emit('game:closed');
    io.socketsLeave(hostRoom(game.pin));
    store.remove(game.pin);
  }

  const sweeper = setInterval(() => store.sweep((game) => closeGame(game)), 10 * 60 * 1000);
  sweeper.unref();

  io.on('connection', (socket) => {
    const on = (event, handler) => {
      socket.on(event, (data, ack) => {
        const reply = typeof ack === 'function' ? ack : typeof data === 'function' ? data : () => {};
        try {
          reply(handler(data && typeof data === 'object' ? data : {}) || { ok: true });
        } catch (err) {
          console.error(event, err);
          reply({ error: 'Something went wrong. Please try again.' });
        }
      });
    };

    const hostGame = () => {
      const game = store.get(socket.data.hostPin);
      return game && socket.data.hostKey === game.hostKey ? game : null;
    };
    const playerCtx = () => {
      const game = store.get(socket.data.pin);
      const player = game && game.players.get(socket.data.playerId);
      return player ? { game, player } : null;
    };

    // ----- host -----

    on('host:create', ({ questions, streakBonus }) => {
      const old = hostGame();
      if (old) closeGame(old);
      const made = store.create(questions, { streakBonus });
      if (made.error) return { error: made.error };
      const game = made.game;
      wire(game);
      socket.data.hostPin = game.pin;
      socket.data.hostKey = game.hostKey;
      socket.join(hostRoom(game.pin));
      return { ok: true, pin: game.pin, hostKey: game.hostKey, state: game.hostState() };
    });

    on('host:resume', ({ pin, hostKey }) => {
      const game = store.get(pin);
      if (!game || !hostKey || game.hostKey !== hostKey) return { error: 'That game is no longer running.' };
      socket.data.hostPin = game.pin;
      socket.data.hostKey = game.hostKey;
      socket.join(hostRoom(game.pin));
      return { ok: true, pin: game.pin, state: game.hostState() };
    });

    const hostAction = (event, fn) => on(event, (data) => {
      const game = hostGame();
      if (!game) return { error: 'That game is no longer running.' };
      return fn(game, data);
    });

    hostAction('host:start', (game) => game.start());
    hostAction('host:next', (game) => game.next());
    hostAction('host:kick', (game, { playerId }) => (game.kick(String(playerId)) ? { ok: true } : { error: 'Player not found.' }));
    hostAction('host:streak', (game, { on: enabled }) => {
      game.streakBonus = !!enabled;
      game.emit('state');
    });
    hostAction('host:resultsCsv', (game) => ({ ok: true, csv: game.resultsCsv() }));
    hostAction('host:close', (game) => {
      closeGame(game);
      socket.data.hostPin = socket.data.hostKey = null;
    });

    // ----- players -----

    on('player:check', ({ pin }) => (store.get(pin) ? { ok: true } : { error: "We can't find a game with that PIN. Check the big screen." }));

    const attach = (game, player) => {
      // If this player is open in another tab, the newest tab wins.
      if (player.socketId && player.socketId !== socket.id) {
        const old = io.sockets.sockets.get(player.socketId);
        if (old) {
          old.data.playerId = null;
          old.emit('player:replaced');
        }
      }
      socket.data.pin = game.pin;
      socket.data.playerId = player.id;
      game.setConnected(player, socket.id);
      return { ok: true, pin: game.pin, playerId: player.id, token: player.token, state: game.playerState(player) };
    };

    on('player:join', ({ pin, nickname, avatar, color }) => {
      const game = store.get(pin);
      if (!game) return { error: "We can't find a game with that PIN. Check the big screen.", gone: true };
      if (playerCtx()) return { error: 'You are already in a game.' };
      const res = game.join({ nickname, avatar, color: Number(color) });
      if (res.error) return { error: res.error };
      return attach(game, res.player);
    });

    on('player:rejoin', ({ pin, playerId, token }) => {
      const game = store.get(pin);
      const player = game && game.rejoin(String(playerId), String(token));
      if (!player) return { error: 'That game has ended.', gone: true };
      return attach(game, player);
    });

    on('player:answer', ({ choice }) => {
      const ctx = playerCtx();
      if (!ctx) return { error: 'You are not in a game.' };
      return ctx.game.answer(ctx.player, Number(choice));
    });

    on('player:leave', () => {
      const ctx = playerCtx();
      if (!ctx) return;
      socket.data.playerId = null;
      // Leaving in the lobby frees the nickname; later on the score is kept.
      if (ctx.game.phase === 'lobby') {
        ctx.game.players.delete(ctx.player.id);
        ctx.game.emit('state');
      } else {
        ctx.game.setConnected(ctx.player, null);
      }
    });

    socket.on('disconnect', () => {
      const ctx = playerCtx();
      if (ctx && ctx.player.socketId === socket.id) ctx.game.setConnected(ctx.player, null);
    });
  });

  return { app, server, io, store };
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) if (net.family === 'IPv4' && !net.internal) out.push(net.address);
  }
  return out;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = createApp();
  server.listen(port, '0.0.0.0', () => {
    console.log('\n  Mctaba Blitz is running\n');
    console.log(`  Host screen (you):   http://localhost:${port}/host`);
    console.log(`  Players join at:     http://localhost:${port}/`);
    for (const ip of lanAddresses()) console.log(`  Same Wi-Fi:          http://${ip}:${port}/`);
    console.log('\n  Students at home need a tunnel or a deployed link. See README.md.\n');
  });
}

module.exports = { createApp };
