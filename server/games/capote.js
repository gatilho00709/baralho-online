// Capote: cada jogador aposta quantas vazas vai ganhar e precisa acertar na mosca.
// Cada ponto de diferença vira uma dose. Com quatro doses, o jogador capota e sai.

export const label = 'Capote';
export const description = 'Aposte quantas vazas vai ganhar e acerte exatamente. Cada erro vale uma dose. Quatro doses e você capota.';

export const defaultSettings = { startingCards: 3, targetDoses: 4, turnSeconds: 30 };

const NAIPES = ['espadas', 'copas', 'ouros', 'paus'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_SYMBOL = { espadas: '♠', copas: '♥', ouros: '♦', paus: '♣' };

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
  for (const naipe of NAIPES) {
    for (const rank of RANKS) {
      deck.push({ id: `c${n++}`, naipe, value: rank, kind: 'numero' });
    }
  }
  return shuffle(deck);
}

function nameOf(game, playerId) {
  return game.names[playerId] || 'Jogador';
}

function pushLog(game, text) {
  game.log.push({ at: Date.now(), text });
  if (game.log.length > 60) game.log.splice(0, game.log.length - 60);
}

function setClock(game) {
  game.turnStartedAt = Date.now();
  game.deadline = game.settings.turnSeconds > 0
    ? Date.now() + game.settings.turnSeconds * 1000
    : 0;
}

export function isOver(game) {
  return ['roundEnd', 'matchEnd', 'abandoned'].includes(game.phase);
}

export function turnOf(game) {
  if (game.phase !== 'apostar' && game.phase !== 'jogar') return null;
  return game.seats[game.turnIndex] || null;
}

function activeSeats(game) {
  return game.seats.filter((id) => !game.out[id]);
}

function nextActive(game, fromIndex) {
  const total = game.seats.length;
  for (let i = 1; i <= total; i += 1) {
    const index = (fromIndex + i) % total;
    if (!game.out[game.seats[index]]) return index;
  }
  return fromIndex;
}

function startRound(game) {
  const active = activeSeats(game);
  const maxCards = Math.max(1, Math.floor(52 / Math.max(1, active.length)) - 1);
  const size = Math.min(game.settings.startingCards, maxCards, 8);
  const deck = buildDeck();
  game.hands = {};
  game.bids = {};
  game.tricksWon = {};
  game.trick = [];
  game.trickLeader = null;
  game.handSize = size;
  game.tricksPlayed = 0;
  game.phase = 'apostar';
  for (const id of game.seats) {
    game.hands[id] = game.out[id] ? [] : deck.splice(0, size);
    game.tricksWon[id] = 0;
  }
  game.deck = deck;
  let index = game.leaderIndex % game.seats.length;
  if (game.out[game.seats[index]]) index = nextActive(game, index);
  game.turnIndex = index;
  game.turnId = game.seats[index];
  pushLog(game, `Nova rodada com ${size} carta(s). Cada um aposta quantas vazas vai levar.`);
  setClock(game);
}

export function create(seats, settings, previousScores = {}, round = 1, names = {}) {
  const merged = { ...defaultSettings, ...settings };
  const game = {
    kind: 'capote',
    settings: merged,
    seats: [...seats],
    names: { ...names },
    hands: {},
    bids: {},
    tricksWon: {},
    doses: {},
    out: {},
    scores: {},
    trick: [],
    trickLeader: null,
    tricksPlayed: 0,
    turnIndex: 0,
    leaderIndex: 0,
    phase: 'apostar',
    round,
    log: [],
    championId: null,
    matchWinnerId: null,
  };
  for (const id of seats) {
    const previous = Number(previousScores[id]);
    game.doses[id] = Number.isFinite(previous) && previous > 0 ? previous : 0;
    game.out[id] = game.doses[id] >= merged.targetDoses;
    game.scores[id] = game.doses[id];
  }
  startRound(game);
  return game;
}

function allBidsDone(game) {
  return activeSeats(game).every((id) => typeof game.bids[id] === 'number');
}

function highest(indexA, indexB) {
  return indexA > indexB ? indexA : indexB;
}

function resolveTrick(game) {
  let best = null;
  const ledSuit = game.trick[0].card.naipe;
  for (const play of game.trick) {
    if (play.card.naipe !== ledSuit) continue;
    const rank = RANKS.indexOf(play.card.value);
    if (!best || rank > best.rank) best = { ...play, rank };
  }
  game.tricksWon[best.playerId] += 1;
  game.tricksPlayed += 1;
  pushLog(game, `${nameOf(game, best.playerId)} levou a vaza ${game.tricksPlayed}.`);
  game.trick = [];
  game.lastTrick = { winnerId: best.playerId, cards: [] };
  const winnerIndex = game.seats.indexOf(best.playerId);
  game.turnIndex = winnerIndex;
  game.turnId = best.playerId;
  setClock(game);
  if (game.tricksPlayed >= game.handSize) finishRound(game);
}

function finishRound(game) {
  const lines = [];
  for (const id of game.seats) {
    if (game.out[id]) continue;
    const bid = game.bids[id] ?? 0;
    const won = game.tricksWon[id] || 0;
    const diff = Math.abs(bid - won);
    game.doses[id] = (game.doses[id] || 0) + diff;
    game.scores[id] = game.doses[id];
    if (diff > 0) {
      lines.push(`${nameOf(game, id)} apostou ${bid}, fez ${won} e tomou ${diff} dose(s).`);
    } else {
      lines.push(`${nameOf(game, id)} apostou ${bid} e acertou em cheio.`);
    }
    if (game.doses[id] >= game.settings.targetDoses) {
      game.out[id] = true;
      pushLog(game, `${nameOf(game, id)} capotou e saiu da partida.`);
    }
  }
  for (const line of lines) pushLog(game, line);
  game.turnId = null;
  game.deadline = 0;
  const active = activeSeats(game);
  if (active.length <= 1) {
    game.phase = 'matchEnd';
    game.matchWinnerId = active[0] || game.seats[0];
    game.championId = game.matchWinnerId;
    pushLog(game, `${nameOf(game, game.matchWinnerId)} é o campeão do Capote!`);
    return;
  }
  game.phase = 'roundEnd';
}

function bid(game, playerId, value) {
  const size = game.handSize;
  const bidValue = Math.max(0, Math.min(size, Math.round(Number(value) || 0)));
  game.bids[playerId] = bidValue;
  pushLog(game, `${nameOf(game, playerId)} apostou ${bidValue} vaza(s).`);
  if (allBidsDone(game)) {
    game.phase = 'jogar';
    game.turnIndex = game.leaderIndex % game.seats.length;
    game.turnId = game.seats[game.turnIndex];
    pushLog(game, 'Apostas fechadas. Começa a jogar.');
    setClock(game);
    return { ok: true };
  }
  game.turnIndex = nextActive(game, game.turnIndex);
  game.turnId = game.seats[game.turnIndex];
  setClock(game);
  return { ok: true };
}

function playCard(game, playerId, cardId) {
  const hand = game.hands[playerId] || [];
  const card = hand.find((item) => item.id === cardId);
  if (!card) return { error: 'Carta inválida.' };
  if (game.trick.length > 0) {
    const ledSuit = game.trick[0].card.naipe;
    if (card.naipe !== ledSuit && hand.some((item) => item.naipe === ledSuit)) {
      return { error: `Você tem ${ledSuit} (${SUIT_SYMBOL[ledSuit]}). É obrigatório servir o naipe.` };
    }
  }
  hand.splice(hand.indexOf(card), 1);
  game.trick.push({ playerId, card });
  pushLog(game, `${nameOf(game, playerId)} jogou ${card.value}${SUIT_SYMBOL[card.naipe] || ''}.`);
  const nextIndex = nextActive(game, game.seats.indexOf(playerId));
  const everyone = activeSeats(game).every((id) => game.trick.some((play) => play.playerId === id));
  if (everyone) {
    resolveTrick(game);
    return { ok: true };
  }
  game.turnIndex = nextIndex;
  game.turnId = game.seats[nextIndex];
  setClock(game);
  return { ok: true };
}

export function act(game, playerId, action) {
  if (isOver(game)) return { error: 'A rodada terminou.' };
  if (game.out[playerId]) return { error: 'Você capotou e não joga mais.' };
  if (game.turnId !== playerId) return { error: 'Não é a sua vez.' };
  if (game.phase === 'apostar' && action.type === 'apostar') return bid(game, playerId, action.value);
  if (game.phase === 'jogar' && action.type === 'carta') return playCard(game, playerId, action.cardId);
  return { error: 'Ação desconhecida.' };
}

function estimateBid(game, playerId) {
  const hand = game.hands[playerId] || [];
  if (!hand.length) return 0;
  let score = 0;
  for (const card of hand) {
    const rank = RANKS.indexOf(card.value);
    if (rank >= 11) score += 1;
    else if (rank >= 8) score += 0.5;
  }
  const guess = Math.round(score * 0.8);
  return Math.max(0, Math.min(hand.length, guess));
}

export function botAction(game) {
  if (game.phase === 'apostar') {
    const playerId = game.turnId;
    if (!playerId) return null;
    return { type: 'apostar', value: estimateBid(game, playerId) };
  }
  if (game.phase === 'jogar') {
    const playerId = game.turnId;
    if (!playerId) return null;
    const hand = game.hands[playerId] || [];
    if (!hand.length) return null;
    const ledSuit = game.trick[0]?.card.naipe;
    const legal = ledSuit ? hand.filter((card) => card.naipe === ledSuit) : hand;
    const pool = legal.length ? legal : hand;
    const isLast = game.trick.length === activeSeats(game).length - 1;
    if (isLast && game.trick.length > 0) {
      const bestRank = Math.max(...game.trick.filter((p) => p.card.naipe === game.trick[0].card.naipe)
        .map((p) => RANKS.indexOf(p.card.value)));
      const winning = pool
        .filter((card) => card.naipe === game.trick[0].card.naipe && RANKS.indexOf(card.value) > bestRank)
        .sort((a, b) => RANKS.indexOf(a.value) - RANKS.indexOf(b.value));
      if (winning[0]) return { type: 'carta', cardId: winning[0].id };
    }
    const sorted = [...pool].sort((a, b) => RANKS.indexOf(a.value) - RANKS.indexOf(b.value));
    return { type: 'carta', cardId: sorted[0].id };
  }
  return null;
}

export function timeout(game) {
  if (game.phase === 'apostar') {
    bid(game, game.turnId, 0);
    return;
  }
  if (game.phase === 'jogar') {
    const action = botAction(game);
    if (action) playCard(game, game.turnId, action.cardId);
  }
}

export function removePlayer(game, playerId) {
  const index = game.seats.indexOf(playerId);
  if (index < 0) return;
  delete game.hands[playerId];
  delete game.bids[playerId];
  delete game.tricksWon[playerId];
  delete game.out[playerId];
  delete game.scores[playerId];
  delete game.names[playerId];
  game.seats.splice(index, 1);
  if (game.turnIndex > index) game.turnIndex -= 1;
  if (game.turnIndex >= game.seats.length) game.turnIndex = 0;
  if (game.seats.length < 2) {
    game.phase = 'abandoned';
    game.turnId = null;
    game.deadline = 0;
    return;
  }
  const remaining = game.seats;
  if (game.phase === 'apostar' || game.phase === 'jogar') {
    if (game.turnId === playerId) game.turnId = remaining[game.turnIndex];
    const everyonePlayed = game.trick.length >= activeSeats(game).length;
    if (everyonePlayed) resolveTrick(game);
  }
}

export function view(game, playerId) {
  const active = activeSeats(game);
  const bidsVisible = game.phase === 'jogar' || isOver(game);
  return {
    kind: 'capote',
    over: isOver(game),
    phase: game.phase,
    round: game.round,
    handSize: game.handSize,
    tricksPlayed: game.tricksPlayed,
    turnId: game.phase === 'apostar' || game.phase === 'jogar' ? game.turnId : null,
    hand: game.hands[playerId] || [],
    myBid: game.bids[playerId] ?? null,
    bids: bidsVisible ? { ...game.bids } : null,
    tricksWon: { ...game.tricksWon },
    doses: { ...game.doses },
    out: { ...game.out },
    scores: game.scores,
    trick: game.trick,
    seats: game.seats,
    activeCount: active.length,
    targetDoses: game.settings.targetDoses,
    championId: game.championId,
    log: game.log.slice(-14),
    deadline: game.deadline,
    settings: game.settings,
  };
}
