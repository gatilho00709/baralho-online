// Modo "Vinte e Um": cada jogador tenta chegar perto de 21 sem estourar.
// A banca compra depois de todos e o servidor calcula o resultado.

export const label = 'Vinte e Um';
export const description = 'Peça cartas até chegar perto de 21 sem estourar. Depois todos, a banca joga. Quem vence a banca ganha 10 pontos.';

export const defaultSettings = {
  startingCards: 2,
  turnSeconds: 30,
  targetScore: 0,
};

const VALUES = {
  A: 11, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, J: 10, Q: 10, K: 10,
};
const NAIPES = ['espadas', 'copas', 'ouros', 'paus'];

function buildDeck() {
  const deck = [];
  let n = 0;
  for (const naipe of NAIPES) {
    for (const value of Object.keys(VALUES)) {
      deck.push({ id: `v${n++}`, naipe, value, kind: 'numero' });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function total(hand) {
  let sum = 0;
  let aces = 0;
  for (const card of hand) {
    if (card.value === 'A') {
      aces += 1;
      sum += 11;
    } else {
      sum += VALUES[card.value] || 0;
    }
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces -= 1;
  }
  return sum;
}

export function isOver(game) {
  return ['fim', 'abandonada'].includes(game.phase);
}

export function turnOf(game) {
  if (game.phase !== 'jogando') return null;
  return game.seats[game.turnIndex] || null;
}

function pushLog(game, text) {
  game.log.push({ at: Date.now(), text });
  if (game.log.length > 60) game.log.splice(0, game.log.length - 60);
}

function refill(game) {
  if (game.deck.length === 0) {
    game.deck = buildDeck();
    pushLog(game, 'O baralho foi embaralhado de novo.');
  }
}

function take(game) {
  refill(game);
  return game.deck.pop();
}

function setTurnClock(game) {
  game.turnStartedAt = Date.now();
  game.deadline = game.settings.turnSeconds > 0
    ? Date.now() + game.settings.turnSeconds * 1000
    : 0;
}

export function create(seats, settings, previousScores = {}, round = 1, names = {}) {
  const merged = { ...defaultSettings, ...settings };
  const deck = buildDeck();
  const game = {
    kind: 'vinteum',
    settings: merged,
    seats: [...seats],
    names: { ...names },
    deck,
    hands: {},
    dealer: [],
    dealerRevealed: false,
    standing: {},
    busted: {},
    results: {},
    turnIndex: 0,
    phase: 'jogando',
    winnerId: null,
    championId: null,
    matchOver: false,
    scores: { ...previousScores },
    round,
    log: [],
    turnStartedAt: Date.now(),
    deadline: 0,
  };
  for (const id of seats) {
    game.hands[id] = [];
    game.standing[id] = false;
    game.busted[id] = false;
  }
  for (let i = 0; i < merged.startingCards; i += 1) {
    for (const id of seats) game.hands[id].push(take(game));
  }
  game.dealer.push(take(game));
  game.dealer.push(take(game));
  pushLog(game, `Rodada ${round} começou. Boa sorte!`);
  setTurnClock(game);
  return game;
}

function finish(game) {
  game.phase = 'fim';
  game.dealerRevealed = true;
  game.deadline = 0;
  while (total(game.dealer) < 17) game.dealer.push(take(game));
  const dealerTotal = total(game.dealer);
  const dealerBust = dealerTotal > 21;
  const winners = [];
  for (const id of game.seats) {
    const playerTotal = total(game.hands[id]);
    let outcome = 'derrota';
    if (playerTotal > 21) outcome = 'estourou';
    else if (dealerBust) outcome = 'vitoria';
    else if (playerTotal > dealerTotal) outcome = 'vitoria';
    else if (playerTotal === dealerTotal) outcome = 'empate';
    game.results[id] = { outcome, total: playerTotal };
    if (outcome === 'vitoria') {
      game.scores[id] = (game.scores[id] || 0) + 10;
      winners.push(id);
    } else if (outcome === 'empate') {
      game.scores[id] = (game.scores[id] || 0) + 5;
    }
  }
  game.winnerId = winners[0] || null;
  const target = game.settings.targetScore;
  const champion = target > 0 ? game.seats.find((id) => (game.scores[id] || 0) >= target) : null;
  if (champion) {
    game.matchOver = true;
    game.championId = champion;
  }
  pushLog(game, `Banca terminou com ${dealerTotal}${dealerBust ? ' (estourou)' : ''}.`);
  if (championsNames(game).length) {
    pushLog(game, `Vencedores: ${championsNames(game).join(', ')}.`);
  }
}

function championsNames(game) {
  return game.seats.filter((id) => game.results[id]?.outcome === 'vitoria').map((id) => game.names[id] || 'Jogador');
}

function nextPlayer(game) {
  const n = game.seats.length;
  for (let i = 0; i < n; i += 1) {
    game.turnIndex = (game.turnIndex + 1) % n;
    const id = game.seats[game.turnIndex];
    if (!game.standing[id] && !game.busted[id]) return;
  }
  finish(game);
}

export function act(game, playerId, action) {
  if (game.phase !== 'jogando') return { error: 'A rodada já terminou.' };
  if (turnOf(game) !== playerId) return { error: 'Não é a sua vez.' };
  const name = game.names[playerId] || 'Jogador';
  const hand = game.hands[playerId];

  if (action.type === 'pedir') {
    hand.push(take(game));
    const sum = total(hand);
    pushLog(game, `${name} pediu uma carta (${sum}).`);
    if (sum > 21) {
      game.busted[playerId] = true;
      pushLog(game, `${name} estourou com ${sum}.`);
      nextPlayer(game);
    } else if (sum === 21) {
      game.standing[playerId] = true;
      pushLog(game, `${name} chegou a 21.`);
      nextPlayer(game);
    }
    if (game.phase === 'jogando') setTurnClock(game);
    return { ok: true };
  }

  if (action.type === 'parar') {
    game.standing[playerId] = true;
    pushLog(game, `${name} parou com ${total(hand)}.`);
    nextPlayer(game);
    if (game.phase === 'jogando') setTurnClock(game);
    return { ok: true };
  }

  return { error: 'Ação desconhecida.' };
}

export function botAction(game) {
  const playerId = turnOf(game);
  if (!playerId) return null;
  const sum = total(game.hands[playerId]);
  if (sum < 16) return { type: 'pedir' };
  return { type: 'parar' };
}

export function timeout(game) {
  const playerId = turnOf(game);
  if (!playerId) return;
  game.standing[playerId] = true;
  pushLog(game, `${game.names[playerId] || 'Jogador'} demorou e parou automaticamente.`);
  nextPlayer(game);
  if (game.phase === 'jogando') setTurnClock(game);
}

export function removePlayer(game, playerId) {
  const index = game.seats.indexOf(playerId);
  if (index < 0) return;
  delete game.hands[playerId];
  delete game.names[playerId];
  delete game.standing[playerId];
  delete game.busted[playerId];
  delete game.results[playerId];
  game.seats.splice(index, 1);
  if (game.turnIndex > index) game.turnIndex -= 1;
  if (game.turnIndex >= game.seats.length) game.turnIndex = 0;
  if (game.seats.length === 0) {
    game.phase = 'abandonada';
    game.deadline = 0;
    return;
  }
  if (game.phase === 'jogando') {
    const current = game.seats[game.turnIndex];
    if (game.standing[current] || game.busted[current]) nextPlayer(game);
    if (game.phase === 'jogando') setTurnClock(game);
  }
}

export function view(game, playerId) {
  const hands = {};
  for (const id of game.seats) hands[id] = game.hands[id] || [];
  const dealer = game.dealerRevealed
    ? game.dealer
    : game.dealer.map((card, index) => (index === 0 ? card : { id: card.id, hidden: true }));
  return {
    kind: 'vinteum',
    round: game.round,
    phase: game.phase,
    over: isOver(game),
    seats: game.seats,
    turnId: turnOf(game),
    hands,
    totals: Object.fromEntries(game.seats.map((id) => [id, total(hands[id])])),
    dealer,
    dealerTotal: game.dealerRevealed ? total(game.dealer) : null,
    dealerRevealed: game.dealerRevealed,
    standing: game.standing,
    busted: game.busted,
    results: game.results,
    scores: game.scores,
    winnerId: game.winnerId,
    championId: game.championId || null,
    matchOver: game.matchOver,
    myHand: hands[playerId] || [],
    myTotal: total(hands[playerId] || []),
    log: game.log.slice(-14),
    deadline: game.deadline,
    deckCount: game.deck.length,
    settings: game.settings,
  };
}
