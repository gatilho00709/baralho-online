// Modo "Coringa": cada jogador baixa cartas que combinam com a cor ou o valor da mesa.
// Toda a validação acontece no servidor.

export const label = 'Coringa';
export const description = 'Baixe cartas da mesma cor ou do mesmo valor. Use bloqueio, inverter, +2 e coringas para atrapalhar.';

export const COLORS = ['vermelho', 'azul', 'verde', 'amarelo'];

export const defaultSettings = {
  startingCards: 7,
  stackDraws: true,
  turnSeconds: 30,
  targetScore: 0,
};

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function buildDeck() {
  const deck = [];
  let n = 0;
  const add = (color, kind, value) => deck.push({ id: `k${n++}`, color, kind, value });
  for (const color of COLORS) {
    add(color, 'numero', 0);
    for (let v = 1; v <= 9; v += 1) {
      add(color, 'numero', v);
      add(color, 'numero', v);
    }
    for (const value of ['bloqueio', 'inverter', 'mais2']) {
      add(color, 'acao', value);
      add(color, 'acao', value);
    }
  }
  for (let i = 0; i < 4; i += 1) {
    add('preto', 'coringa', 'coringa');
    add('preto', 'coringa', 'mais4');
  }
  return deck;
}

export function cardPoints(card) {
  if (card.kind === 'numero') return card.value;
  if (card.value === 'coringa' || card.value === 'mais4') return 50;
  return 20;
}

export function isOver(game) {
  return ['roundEnd', 'abandoned'].includes(game.phase);
}

export function turnOf(game) {
  if (game.phase !== 'playing') return null;
  return game.seats[game.turnIndex] || null;
}

export function topCard(game) {
  return game.discard[game.discard.length - 1];
}

export function isPlayable(card, game) {
  const top = topCard(game);
  const settings = game.settings;
  if (game.pendingDraw > 0) {
    if (!settings.stackDraws) return false;
    if (top.value === 'mais4') return card.value === 'mais4';
    if (top.value === 'mais2') return card.value === 'mais2' || card.value === 'mais4';
    return false;
  }
  if (card.color === 'preto') return true;
  return card.color === game.currentColor || card.value === top.value;
}

function drawOne(game) {
  if (game.deck.length === 0) {
    if (game.discard.length <= 1) return null;
    const top = game.discard.pop();
    const rest = game.discard.splice(0, game.discard.length);
    game.deck = shuffle(rest);
    game.discard = [top];
    if (game.deck.length === 0) return null;
  }
  return game.deck.shift();
}

function giveCards(game, playerId, count) {
  const hand = game.hands[playerId];
  for (let i = 0; i < count; i += 1) {
    const card = drawOne(game);
    if (!card) break;
    hand.push(card);
  }
}

function pushLog(game, text) {
  game.log.push({ at: Date.now(), text });
  if (game.log.length > 60) game.log.splice(0, game.log.length - 60);
}

function advance(game, steps = 1) {
  const n = game.seats.length;
  if (n === 0) return;
  game.turnIndex = ((game.turnIndex + game.direction * steps) % n + n) % n;
  game.drawnCard = null;
  game.drawnBy = null;
  game.turnStartedAt = Date.now();
  game.deadline = game.settings.turnSeconds > 0
    ? Date.now() + game.settings.turnSeconds * 1000
    : 0;
}

export function create(seats, settings, previousScores = {}, round = 1, names = {}) {
  const merged = { ...defaultSettings, ...settings };
  const deck = shuffle(buildDeck());
  const hands = {};
  for (const id of seats) hands[id] = deck.splice(0, merged.startingCards);
  let index = deck.findIndex((card) => card.kind === 'numero');
  if (index < 0) index = 0;
  const first = deck.splice(index, 1)[0];
  const game = {
    kind: 'coringa',
    settings: merged,
    seats: [...seats],
    names: { ...names },
    hands,
    deck,
    discard: [first],
    currentColor: first.color,
    direction: 1,
    turnIndex: 0,
    pendingDraw: 0,
    drawnCard: null,
    drawnBy: null,
    phase: 'playing',
    winnerId: null,
    matchOver: false,
    roundPoints: 0,
    scores: { ...previousScores },
    round,
    log: [],
    turnStartedAt: Date.now(),
    deadline: 0,
  };
  advance(game, 0);
  pushLog(game, `Rodada ${round} começou. Mesa: ${describe(first)}.`);
  return game;
}

function describe(card) {
  if (card.kind === 'numero') return `${card.value} ${card.color}`;
  const names = { bloqueio: 'bloqueio', inverter: 'inverter', mais2: '+2', coringa: 'coringa', mais4: '+4' };
  return `${names[card.value] || card.value} ${card.color === 'preto' ? '' : card.color}`.trim();
}

function finishRound(game, winnerId) {
  let gained = 0;
  for (const id of game.seats) {
    if (id === winnerId) continue;
    gained += (game.hands[id] || []).reduce((sum, card) => sum + cardPoints(card), 0);
  }
  game.phase = 'roundEnd';
  game.winnerId = winnerId;
  game.roundPoints = gained;
  game.scores[winnerId] = (game.scores[winnerId] || 0) + gained;
  game.deadline = 0;
  const target = game.settings.targetScore;
  const champion = target > 0
    ? game.seats.find((id) => (game.scores[id] || 0) >= target)
    : null;
  if (champion) {
    game.matchOver = true;
    game.championId = champion;
    pushLog(game, `${game.names[champion] || 'Jogador'} venceu a partida com ${game.scores[champion]} pontos.`);
  }
  pushLog(game, `${game.names[winnerId] || 'Jogador'} baixou todas as cartas e ganhou ${gained} pontos.`);
}

function removeFromHand(game, playerId, card) {
  const hand = game.hands[playerId];
  hand.splice(hand.indexOf(card), 1);
}

export function play(game, playerId, action) {
  if (game.phase !== 'playing') return { error: 'A rodada já terminou.' };
  if (turnOf(game) !== playerId) return { error: 'Não é a sua vez.' };
  const hand = game.hands[playerId] || [];
  const card = hand.find((item) => item.id === action.cardId);
  if (!card) return { error: 'Carta inválida.' };
  if (game.drawnCard && game.drawnCard !== card.id) {
    return { error: 'Depois de comprar, você só pode jogar a carta comprada.' };
  }
  if (!isPlayable(card, game)) return { error: 'Essa carta não combina com a mesa.' };

  let color = null;
  if (card.color === 'preto') {
    color = COLORS.includes(action.color) ? action.color : null;
    if (!color) return { error: 'Escolha uma cor para o coringa.' };
  }

  removeFromHand(game, playerId, card);
  game.discard.push(card);
  game.drawnCard = null;
  game.drawnBy = null;
  game.currentColor = card.color === 'preto' ? color : card.color;

  let steps = 1;
  switch (card.value) {
    case 'bloqueio':
      steps = 2;
      break;
    case 'inverter':
      game.direction *= -1;
      steps = game.seats.length === 2 ? 2 : 1;
      break;
    case 'mais2':
      game.pendingDraw += 2;
      break;
    case 'mais4':
      game.pendingDraw += 4;
      break;
    default:
      break;
  }

  const name = game.names[playerId] || 'Jogador';
  pushLog(game, `${name} baixou ${describe(card)}${card.color === 'preto' ? ` e escolheu ${color}` : ''}.`);

  if (hand.length === 0) {
    finishRound(game, playerId);
    return { ok: true };
  }
  advance(game, steps);
  return { ok: true };
}

export function draw(game, playerId) {
  if (game.phase !== 'playing') return { error: 'A rodada já terminou.' };
  if (turnOf(game) !== playerId) return { error: 'Não é a sua vez.' };
  if (game.drawnCard) return { error: 'Você já comprou. Jogue a carta comprada ou passe.' };

  const name = game.names[playerId] || 'Jogador';

  if (game.pendingDraw > 0) {
    const amount = game.pendingDraw;
    game.pendingDraw = 0;
    giveCards(game, playerId, amount);
    pushLog(game, `${name} comprou ${amount} cartas.`);
    advance(game, 1);
    return { ok: true };
  }

  const card = drawOne(game);
  if (!card) {
    pushLog(game, 'O baralho acabou. A vez passou.');
    advance(game, 1);
    return { ok: true };
  }
  game.hands[playerId].push(card);
  if (isPlayable(card, game)) {
    game.drawnCard = card.id;
    game.drawnBy = playerId;
    pushLog(game, `${name} comprou uma carta e pode jogá-la.`);
  } else {
    pushLog(game, `${name} comprou uma carta e passou a vez.`);
    advance(game, 1);
  }
  return { ok: true };
}

export function pass(game, playerId) {
  if (game.phase !== 'playing') return { error: 'A rodada já terminou.' };
  if (turnOf(game) !== playerId) return { error: 'Não é a sua vez.' };
  if (!game.drawnCard) return { error: 'Você ainda precisa comprar uma carta.' };
  pushLog(game, `${game.names[playerId] || 'Jogador'} passou a vez.`);
  advance(game, 1);
  return { ok: true };
}

export function botAction(game) {
  const playerId = turnOf(game);
  const hand = game.hands[playerId] || [];
  if (game.drawnCard) {
    return { type: 'jogar', cardId: game.drawnCard, color: botColor(hand) };
  }
  const options = hand.filter((card) => isPlayable(card, game));
  if (options.length === 0) return { type: 'comprar' };
  const weight = (card) => {
    if (card.value === 'mais4') return 4;
    if (card.value === 'mais2') return 3;
    if (card.kind === 'acao') return 2;
    return 1;
  };
  options.sort((a, b) => weight(b) - weight(a));
  const pick = options[0];
  return { type: 'jogar', cardId: pick.id, color: botColor(hand) };
}

function botColor(hand) {
  const counts = {};
  for (const card of hand) {
    if (card.color !== 'preto') counts[card.color] = (counts[card.color] || 0) + 1;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : COLORS[0];
}

export function timeout(game) {
  if (game.phase !== 'playing') return;
  const playerId = turnOf(game);
  if (!playerId) return;
  if (game.drawnCard) {
    pushLog(game, `${game.names[playerId] || 'Jogador'} demorou e passou a vez.`);
    advance(game, 1);
    return;
  }
  draw(game, playerId);
}

export function removePlayer(game, playerId) {
  const index = game.seats.indexOf(playerId);
  if (index < 0) return;
  const hand = game.hands[playerId] || [];
  for (const card of hand) game.discard.push(card);
  delete game.hands[playerId];
  delete game.names[playerId];
  game.seats.splice(index, 1);
  if (game.turnIndex > index) game.turnIndex -= 1;
  if (game.turnIndex >= game.seats.length) game.turnIndex = 0;
  if (game.seats.length < 2) {
    game.phase = 'abandoned';
    game.deadline = 0;
    pushLog(game, 'Jogadores insuficientes. A partida foi encerrada.');
  }
}

export function view(game, playerId) {
  const hand = game.hands[playerId] || [];
  const playable = hand.filter((card) => isPlayable(card, game)).map((card) => card.id);
  const counts = {};
  for (const id of game.seats) counts[id] = (game.hands[id] || []).length;
  return {
    kind: 'coringa',
    round: game.round,
    phase: game.phase,
    over: isOver(game),
    top: game.discard[game.discard.length - 1],
    currentColor: game.currentColor,
    direction: game.direction,
    pendingDraw: game.pendingDraw,
    turnId: game.phase === 'playing' ? turnOf(game) : null,
    seats: game.seats,
    counts,
    hand,
    playable,
    drawnCard: game.drawnBy === playerId ? game.drawnCard : null,
    scores: game.scores,
    winnerId: game.winnerId,
    championId: game.championId || null,
    matchOver: game.matchOver,
    roundPoints: game.roundPoints,
    deckCount: game.deck.length,
    log: game.log.slice(-14),
    deadline: game.deadline,
    settings: game.settings,
  };
}

