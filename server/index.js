import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as coringa from './games/coringa.js';
import * as vinteum from './games/vinteum.js';
import * as truco from './games/truco.js';
import * as cacheta from './games/cacheta.js';
import * as capote from './games/capote.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const GAMES = { coringa, vinteum, truco, cacheta, capote };
const MODALITIES = Object.entries(GAMES).map(([key, mod]) => ({
  key,
  label: mod.label,
  description: mod.description,
  defaultSettings: mod.defaultSettings,
}));

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const DEFAULT_SETTINGS = {
  modality: 'coringa',
  maxPlayers: 6,
  private: false,
  startingCards: 7,
  stackDraws: true,
  turnSeconds: 30,
  targetScore: 0,
  lives: 5,
  targetDoses: 4,
  reconnectGrace: 120,
};

const app = express();
app.disable('x-powered-by');

const httpServer = createServer(app);
const io = new Server(httpServer, {
  pingInterval: 10000,
  pingTimeout: 20000,
  cors: { origin: '*' },
});

app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
app.get('/sala/:code', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, salas: rooms.size, jogadores: playerIndex.size });
});
app.get('/api/rooms', (_req, res) => {
  res.json(publicRooms());
});

const rooms = new Map();
const playerIndex = new Map();
let joinCounter = 0;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newCode() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return `S${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

function num(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sanitizeSettings(input = {}) {
  const settings = { ...DEFAULT_SETTINGS };
  if (input.modality && GAMES[input.modality]) settings.modality = input.modality;
  settings.maxPlayers = Math.round(clamp(num(input.maxPlayers, 6), 2, 10));
  if (settings.modality === 'truco') settings.maxPlayers = Math.min(settings.maxPlayers, 4);
  if (settings.modality === 'cacheta') settings.maxPlayers = Math.min(settings.maxPlayers, 5);
  settings.lives = Math.round(clamp(num(input.lives, 5), 1, 10));
  settings.targetDoses = Math.round(clamp(num(input.targetDoses, 4), 1, 10));
  settings.private = Boolean(input.private);
  const modalityDefaults = GAMES[settings.modality].defaultSettings || {};
  settings.startingCards = Math.round(clamp(num(input.startingCards, modalityDefaults.startingCards ?? 7), 2, 12));
  settings.stackDraws = input.stackDraws === undefined ? true : Boolean(input.stackDraws);
  settings.turnSeconds = Math.round(clamp(num(input.turnSeconds, 30), 0, 120));
  settings.targetScore = Math.round(clamp(num(input.targetScore, 0), 0, 1000));
  settings.reconnectGrace = Math.round(clamp(num(input.reconnectGrace, 120), 15, 900));
  return settings;
}

function cleanText(value, max = 20) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.slice(0, max);
}

function publicRooms() {
  return [...rooms.values()]
    .filter((room) => !room.settings.private)
    .map((room) => ({
      code: room.code,
      modality: room.settings.modality,
      modalityLabel: GAMES[room.settings.modality].label,
      players: room.players.length,
      maxPlayers: room.settings.maxPlayers,
      humans: room.players.filter((player) => !player.isBot).length,
      status: room.status,
    }))
    .sort((a, b) => {
      const weight = (room) => (room.status === 'lobby' ? 0 : 1);
      return weight(a) - weight(b) || b.humans - a.humans;
    });
}

function broadcastLobby() {
  io.emit('lobby', publicRooms());
}

function orderedPlayers(room) {
  return [...room.players].sort((a, b) => a.joinedAt - b.joinedAt);
}

function roomState(room, viewerId) {
  const mod = GAMES[room.settings.modality];
  const players = orderedPlayers(room);
  return {
    code: room.code,
    status: room.status,
    settings: room.settings,
    hostId: room.hostId,
    youId: viewerId,
    isHost: room.hostId === viewerId,
    emptySeats: Math.max(0, room.settings.maxPlayers - players.length),
    players: players.map((player) => ({
      id: player.id,
      name: player.name,
      isBot: player.isBot,
      connected: player.connected,
      muted: player.muted,
      isHost: player.id === room.hostId,
      score: player.score || 0,
    })),
    modalities: MODALITIES,
    game: room.game ? mod.view(room.game, viewerId) : null,
    round: room.round || 0,
    chat: room.chat.slice(-100),
    serverTime: Date.now(),
    grace: room.settings.reconnectGrace,
  };
}

function pushState(room) {
  for (const player of room.players) {
    if (!player.socketId) continue;
    const socket = io.sockets.sockets.get(player.socketId);
    if (!socket) continue;
    socket.emit('state', roomState(room, player.id));
  }
}

function pushStateTo(room, playerId) {
  const player = room.players.find((item) => item.id === playerId);
  if (!player || !player.socketId) return;
  const socket = io.sockets.sockets.get(player.socketId);
  if (socket) socket.emit('state', roomState(room, player.id));
}

function systemMessage(room, text) {
  room.chat.push({
    id: crypto.randomBytes(6).toString('hex'),
    name: 'Sistema',
    text,
    at: Date.now(),
    system: true,
  });
  if (room.chat.length > 200) room.chat.splice(0, room.chat.length - 200);
}

function transferHost(room) {
  const next = orderedPlayers(room).find((player) => !player.isBot && player.connected)
    || orderedPlayers(room).find((player) => !player.isBot);
  if (!next) return;
  room.hostId = next.id;
  systemMessage(room, `${next.name} agora é o anfitrião.`);
}

function addPlayer(room, data) {
  joinCounter += 1;
  const baseName = cleanText(data.name, 20) || 'Jogador';
  let name = baseName;
  let suffix = 2;
  while (room.players.some((player) => player.name.toLowerCase() === name.toLowerCase())) {
    name = `${baseName} ${suffix}`;
    suffix += 1;
  }
  const player = {
    id: data.id,
    name,
    isBot: Boolean(data.isBot),
    socketId: data.socketId || null,
    connected: Boolean(data.socketId),
    muted: false,
    score: 0,
    joinedAt: joinCounter,
  };
  room.players.push(player);
  playerIndex.set(player.id, { name, code: room.code });
  return player;
}

function botsCap(room) {
  const humans = room.players.filter((player) => !player.isBot).length;
  return Math.max(0, room.settings.maxPlayers - humans);
}

function removeBotsBeyondCap(room) {
  while (room.players.filter((player) => player.isBot).length > botsCap(room)) {
    const bot = [...room.players].reverse().find((player) => player.isBot);
    if (!bot) break;
    removePlayerFromRoom(room, bot.id, { silent: true });
  }
}

function removePlayerFromRoom(room, playerId, options = {}) {
  const index = room.players.findIndex((player) => player.id === playerId);
  if (index < 0) return;
  const [player] = room.players.splice(index, 1);
  playerIndex.delete(playerId);
  if (room.game) {
    GAMES[room.settings.modality].removePlayer(room.game, playerId);
    if (room.game.phase === 'abandoned' || room.game.phase === 'abandonada') {
      room.status = 'lobby';
      room.game = null;
    }
  }
  if (!options.silent) systemMessage(room, `${player.name} saiu da sala.`);
  if (room.hostId === playerId) transferHost(room);
  if (room.players.length === 0) {
    rooms.delete(room.code);
    broadcastLobby();
    return;
  }
  if (player.socketId && !options.silent) {
    const socket = io.sockets.sockets.get(player.socketId);
    if (socket) {
      socket.emit('left', { reason: 'removido' });
      socket.leave(room.code);
      socket.data.code = null;
    }
  }
  pushState(room);
  broadcastLobby();
}

function startGame(room, options = {}) {
  const mod = GAMES[room.settings.modality];
  const players = orderedPlayers(room);
  if (players.length < 2) return 'É preciso pelo menos 2 participantes.';
  if (room.settings.modality === 'truco' && ![2, 4].includes(players.length)) {
    return 'O truco precisa de 2 jogadores (1x1) ou 4 (2x2).';
  }
  if (room.settings.modality === 'cacheta' && players.length > 5) {
    return 'A cacheta aceita até 5 jogadores.';
  }
  const seats = players.map((player) => player.id);
  const names = Object.fromEntries(players.map((player) => [player.id, player.name]));
  const previousScores = {};
  if (options.keepScores) {
    for (const player of players) previousScores[player.id] = player.score || 0;
  } else {
    for (const player of players) player.score = 0;
  }
  room.round = options.keepScores ? (room.round || 1) + 1 : 1;
  room.game = mod.create(seats, room.settings, previousScores, room.round, names);
  room.status = 'playing';
  room.gameStartedAt = Date.now();
  systemMessage(room, `Partida de ${mod.label} iniciada (rodada ${room.round}).`);
  return null;
}

function syncScores(room) {
  if (!room.game) return;
  for (const player of room.players) {
    player.score = room.game.scores?.[player.id] ?? player.score ?? 0;
  }
}

function handleGameAction(room, player, action) {
  if (!room.game) return 'Não há partida em andamento.';
  if (room.status !== 'playing') return 'A partida não está ativa.';
  const mod = GAMES[room.settings.modality];
  if (mod.isOver(room.game)) {
    syncScores(room);
    return 'A rodada terminou. O anfitrião deve iniciar a próxima.';
  }
  let result;
  if (action.type === 'jogar') {
    result = mod.play
      ? mod.play(room.game, player.id, action)
      : mod.act(room.game, player.id, action);
  } else if (action.type === 'comprar') {
    result = mod.draw
      ? mod.draw(room.game, player.id, action)
      : mod.act(room.game, player.id, action);
  } else if (action.type === 'passar') {
    result = mod.pass
      ? mod.pass(room.game, player.id, action)
      : mod.act(room.game, player.id, action);
  } else {
    result = mod.act ? mod.act(room.game, player.id, action) : { error: 'Ação desconhecida.' };
  }
  if (result?.error) return result.error;
  syncScores(room);
  if (mod.isOver(room.game)) room.status = 'finished';
  return null;
}

const BOT_NAMES = ['Bot Ana', 'Bot Bia', 'Bot Caio', 'Bot Duda', 'Bot Edu', 'Bot Fê', 'Bot Gil', 'Bot Hugo'];

function addBot(room) {
  if (room.players.filter((player) => player.isBot).length >= botsCap(room)) return 'Não há vagas para bots.';
  if (room.players.length >= room.settings.maxPlayers) return 'A sala está cheia.';
  const used = new Set(room.players.map((player) => player.name));
  const name = BOT_NAMES.find((item) => !used.has(item)) || `Bot ${room.players.length + 1}`;
  const id = `bot_${crypto.randomBytes(6).toString('hex')}`;
  addPlayer(room, { id, name, isBot: true });
  systemMessage(room, `Bot ${name.replace('Bot ', '')} entrou na sala.`);
  return null;
}

io.on('connection', (socket) => {
  socket.emit('modalities', MODALITIES);
  socket.emit('lobby', publicRooms());

  socket.on('session', (data = {}) => {
    const provided = typeof data.playerId === 'string' ? data.playerId : '';
    const valid = /^[a-zA-Z0-9_]{8,64}$/.test(provided);
    const playerId = valid ? provided : crypto.randomBytes(12).toString('hex');
    const requestedName = cleanText(data.name, 20) || 'Jogador';

    const known = playerIndex.get(playerId);
    if (known && known.code) {
      const room = rooms.get(known.code);
      const player = room?.players.find((item) => item.id === playerId);
      if (room && player) {
        if (player.socketId && player.socketId !== socket.id) {
          const old = io.sockets.sockets.get(player.socketId);
          if (old) {
            old.emit('session-replaced');
            old.disconnect(true);
          }
        }
        if (requestedName && requestedName !== 'Jogador') player.name = requestedName;
        player.socketId = socket.id;
        player.connected = true;
        player.disconnectedAt = null;
        socket.data.playerId = playerId;
        socket.data.code = room.code;
        socket.join(room.code);
        playerIndex.set(playerId, { name: player.name, code: room.code });
        socket.emit('session', { playerId, name: player.name });
        systemMessage(room, `${player.name} voltou para a sala.`);
        pushState(room);
        broadcastLobby();
        return;
      }
    }

    socket.data.playerId = playerId;
    socket.data.name = requestedName;
    playerIndex.set(playerId, { name: requestedName, code: null });
    socket.emit('session', { playerId, name: requestedName });
  });

  socket.on('profile', (data = {}) => {
    const name = cleanText(data.name, 20);
    if (!name || !socket.data.playerId) return;
    socket.data.name = name;
    const known = playerIndex.get(socket.data.playerId);
    if (known) known.name = name;
    const room = rooms.get(socket.data.code);
    const player = room?.players.find((item) => item.id === socket.data.playerId);
    if (room && player) {
      player.name = name;
      pushState(room);
    }
  });

  socket.on('lobby:list', () => {
    socket.emit('lobby', publicRooms());
  });

  socket.on('room:create', (data = {}) => {
    const playerId = socket.data.playerId;
    if (!playerId) return socket.emit('error-msg', 'Sessão inválida. Recarregue a página.');
    leaveRoom(socket, true);
    const settings = sanitizeSettings(data.settings || {});
    const room = {
      code: newCode(),
      createdAt: Date.now(),
      hostId: playerId,
      players: [],
      chat: [],
      game: null,
      status: 'lobby',
      round: 0,
      settings,
    };
    rooms.set(room.code, room);
    addPlayer(room, { id: playerId, name: data.name || socket.data.name, socketId: socket.id });
    socket.data.code = room.code;
    socket.join(room.code);
    systemMessage(room, `Sala ${room.code} criada.`);
    socket.emit('entered', { code: room.code });
    pushState(room);
    broadcastLobby();
  });

  socket.on('room:join', (data = {}) => {
    const playerId = socket.data.playerId;
    if (!playerId) return socket.emit('error-msg', 'Sessão inválida. Recarregue a página.');
    const code = cleanText(String(data.code || ''), 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const room = rooms.get(code);
    if (!room) return socket.emit('error-msg', 'Sala não encontrada. Confira o código.');

    const existing = room.players.find((item) => item.id === playerId);
    if (!existing) {
      if (room.players.length >= room.settings.maxPlayers) return socket.emit('error-msg', 'A sala está cheia.');
      if (room.status !== 'lobby') return socket.emit('error-msg', 'A partida desta sala já começou. Peça ao anfitrião para reiniciar.');
      if (room.settings.private && !data.viaLink && !data.code) {
        return socket.emit('error-msg', 'Sala privada. Use o link de convite.');
      }
    }

    if (socket.data.code && socket.data.code !== room.code) leaveRoom(socket, true);

    let player = existing;
    if (!player) {
      player = addPlayer(room, { id: playerId, name: data.name || socket.data.name, socketId: socket.id });
      systemMessage(room, `${player.name} entrou na sala.`);
    } else {
      if (player.socketId && player.socketId !== socket.id) {
        const old = io.sockets.sockets.get(player.socketId);
        if (old) {
          old.emit('session-replaced');
          old.disconnect(true);
        }
      }
      player.socketId = socket.id;
      player.connected = true;
      player.disconnectedAt = null;
      if (data.name) player.name = cleanText(data.name, 20) || player.name;
    }
    socket.data.playerId = player.id;
    socket.data.code = room.code;
    socket.join(room.code);
    playerIndex.set(player.id, { name: player.name, code: room.code });
    socket.emit('entered', { code: room.code });
    pushState(room);
    broadcastLobby();
  });

  socket.on('room:leave', () => leaveRoom(socket, false));

  socket.on('room:settings', (data = {}) => {
    const room = rooms.get(socket.data.code);
    const playerId = socket.data.playerId;
    if (!room || !playerId) return;
    if (room.hostId !== playerId) return socket.emit('error-msg', 'Só o anfitrião pode mudar as regras.');
    if (room.status === 'playing') return socket.emit('error-msg', 'Termine a partida antes de mudar as regras.');
    const patch = { ...data.settings };
    if (patch.modality && patch.modality !== room.settings.modality && patch.startingCards === undefined) {
      patch.startingCards = GAMES[patch.modality].defaultSettings.startingCards ?? 7;
    }
    const next = sanitizeSettings({ ...room.settings, ...patch });
    room.settings = next;
    if (room.game) room.game.settings = { ...room.game.settings, ...next };
    removeBotsBeyondCap(room);
    systemMessage(room, 'O anfitrião atualizou as regras.');
    pushState(room);
    broadcastLobby();
  });

  socket.on('room:bot', () => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostId !== socket.data.playerId) return;
    if (room.status === 'playing') return socket.emit('error-msg', 'Adicione bots antes de iniciar.');
    const error = addBot(room);
    if (error) return socket.emit('error-msg', error);
    pushState(room);
    broadcastLobby();
  });

  socket.on('room:kick', (data = {}) => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostId !== socket.data.playerId) return;
    if (!data.playerId || data.playerId === room.hostId) return;
    const target = room.players.find((player) => player.id === data.playerId);
    if (!target) return;
    if (target.socketId) {
      const targetSocket = io.sockets.sockets.get(target.socketId);
      if (targetSocket) {
        targetSocket.emit('kicked', { code: room.code });
        targetSocket.leave(room.code);
        targetSocket.data.code = null;
      }
    }
    removePlayerFromRoom(room, target.id);
  });

  socket.on('room:mute', (data = {}) => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostId !== socket.data.playerId) return socket.emit('error-msg', 'Só o anfitrião pode silenciar.');
    const target = room.players.find((player) => player.id === data.playerId);
    if (!target || target.id === room.hostId) return;
    target.muted = !target.muted;
    systemMessage(room, `${target.name} foi ${target.muted ? 'silenciado' : 'liberado'} no chat.`);
    pushState(room);
  });

  socket.on('chat:send', (data = {}) => {
    const room = rooms.get(socket.data.code);
    const playerId = socket.data.playerId;
    if (!room || !playerId) return;
    const player = room.players.find((item) => item.id === playerId);
    if (!player) return;
    if (player.muted) return socket.emit('error-msg', 'Você está silenciado nesta sala.');
    const text = cleanText(data.text, 400);
    if (!text) return;
    const now = Date.now();
    if (player.lastChatAt && now - player.lastChatAt < 700) {
      return socket.emit('error-msg', 'Espere um pouco antes de enviar outra mensagem.');
    }
    player.lastChatAt = now;
    room.chat.push({
      id: crypto.randomBytes(6).toString('hex'),
      playerId: player.id,
      name: player.name,
      text,
      at: now,
    });
    if (room.chat.length > 200) room.chat.splice(0, room.chat.length - 200);
    pushState(room);
  });

  socket.on('game:start', () => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostId !== socket.data.playerId) return socket.emit('error-msg', 'Só o anfitrião pode iniciar.');
    if (room.status === 'playing') return socket.emit('error-msg', 'A partida já começou.');
    const error = startGame(room, { keepScores: false });
    if (error) return socket.emit('error-msg', error);
    pushState(room);
    broadcastLobby();
  });

  socket.on('game:next-round', () => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostId !== socket.data.playerId) return socket.emit('error-msg', 'Só o anfitrião pode iniciar a rodada.');
    const finished = !room.game || ['roundEnd', 'fim', 'abandoned', 'abandonada'].includes(room.game.phase);
    if (!finished && room.status === 'playing') return socket.emit('error-msg', 'A rodada atual ainda está em andamento.');
    syncScores(room);
    const error = startGame(room, { keepScores: true });
    if (error) return socket.emit('error-msg', error);
    pushState(room);
    broadcastLobby();
  });

  socket.on('game:end', () => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostId !== socket.data.playerId) return socket.emit('error-msg', 'Só o anfitrião pode encerrar.');
    if (!room.game) return;
    syncScores(room);
    room.status = 'lobby';
    room.game = null;
    room.round = 0;
    systemMessage(room, 'O anfitrião encerrou a partida.');
    for (const player of room.players) player.score = 0;
    pushState(room);
    broadcastLobby();
  });

  socket.on('game:restart', () => {
    const room = rooms.get(socket.data.code);
    if (!room || room.hostId !== socket.data.playerId) return socket.emit('error-msg', 'Só o anfitrião pode reiniciar.');
    room.status = 'lobby';
    room.game = null;
    room.round = 0;
    for (const player of room.players) player.score = 0;
    const error = startGame(room, { keepScores: false });
    if (error) {
      room.status = 'lobby';
      return socket.emit('error-msg', error);
    }
    pushState(room);
    broadcastLobby();
  });

  socket.on('game:action', (action = {}) => {
    const room = rooms.get(socket.data.code);
    const playerId = socket.data.playerId;
    if (!room || !playerId) return;
    const player = room.players.find((item) => item.id === playerId);
    if (!player) return;
    const error = handleGameAction(room, player, action);
    if (error) return socket.emit('error-msg', error);
    pushState(room);
  });

  socket.on('disconnect', () => {
    const playerId = socket.data.playerId;
    if (!playerId) return;
    const known = playerIndex.get(playerId);
    const room = rooms.get(known?.code || socket.data.code);
    if (!room) return;
    const player = room.players.find((item) => item.id === playerId);
    if (!player) return;
    if (player.socketId && player.socketId !== socket.id) return;
    player.connected = false;
    player.socketId = null;
    player.disconnectedAt = Date.now();
    systemMessage(room, `${player.name} perdeu a conexão. O lugar fica reservado por ${room.settings.reconnectGrace}s.`);
    if (room.hostId === playerId) {
      const next = orderedPlayers(room).find((item) => item.id !== playerId && !item.isBot && item.connected);
      if (next) transferHost(room);
    }
    pushState(room);
    broadcastLobby();
  });
});

function leaveRoom(socket, silent) {
  const room = rooms.get(socket.data.code);
  const playerId = socket.data.playerId;
  socket.data.code = null;
  if (!room || !playerId) return;
  socket.leave(room.code);
  const player = room.players.find((item) => item.id === playerId);
  if (player) {
    removePlayerFromRoom(room, playerId, { silent });
  }
  if (!silent) socket.emit('left', { reason: 'saiu' });
}

function botsTick() {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (!room.game || room.status !== 'playing') continue;
    const mod = GAMES[room.settings.modality];
    const turnId = mod.turnOf(room.game);
    if (!turnId) continue;
    const player = room.players.find((item) => item.id === turnId);
    if (!player) continue;

    if (player.isBot) {
      if (now - (room.game.turnStartedAt || 0) < 1000) continue;
      const action = mod.botAction(room.game);
      if (!action) continue;
      handleGameAction(room, player, action);
      syncScores(room);
      if (mod.isOver(room.game)) room.status = 'finished';
      pushState(room);
      continue;
    }

    if (room.game.deadline && now > room.game.deadline + 500) {
      mod.timeout(room.game);
      syncScores(room);
      if (mod.isOver(room.game)) room.status = 'finished';
      pushState(room);
    }
  }
}

function cleanupTick() {
  const now = Date.now();
  let changed = false;
  for (const room of [...rooms.values()]) {
    for (const player of [...room.players]) {
      if (player.isBot) continue;
      if (player.connected) continue;
      const since = player.disconnectedAt || now;
      if (now - since > room.settings.reconnectGrace * 1000) {
        removePlayerFromRoom(room, player.id);
        changed = true;
      }
    }
    if (rooms.has(room.code) && room.players.length === 0) {
      rooms.delete(room.code);
      changed = true;
    }
    if (rooms.has(room.code) && room.players.length > 0 && !room.players.some((p) => p.id === room.hostId)) {
      transferHost(room);
      changed = true;
    }
  }
  if (changed) broadcastLobby();
}

setInterval(botsTick, 700);
setInterval(cleanupTick, 5000);

setInterval(() => {
  for (const room of rooms.values()) {
    for (const player of room.players) {
      if (!player.socketId) continue;
      if (!io.sockets.sockets.get(player.socketId)) {
        player.socketId = null;
        player.connected = false;
        player.disconnectedAt = player.disconnectedAt || Date.now();
      }
    }
  }
}, 15000);

httpServer.listen(PORT, HOST, () => {
  console.log(`Baralho Online em http://127.0.0.1:${PORT}`);
});
