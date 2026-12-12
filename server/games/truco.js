// Truco paulista: 2 jogadores (1x1) ou 4 jogadores (2x2, duplas por posição na mesa).
// A manilha sai da vira. Truco, seis, nove e doze. Tudo validado no servidor.

export const label = 'Truco';
export const description = 'Truco paulista para 2 ou 4 jogadores. A manilha vem da vira. Peça truco (3), seis (6), nove (9) e doze (12).';

export const defaultSettings = { targetScore: 15, turnSeconds: 30 };

const VALORES = ['4', '5', '6', '7', 'Q', 'J', 'K', 'A', '2', '3'];
const NAIPES = ['ouros', 'espadas', 'copas', 'paus'];
const SUIT_RANK = { ouros: 0, espadas: 1, copas: 2, paus: 3 };
const BET_VALUES = [1, 3, 6, 9, 12];
const CALL_NAMES = { 1: 'truco', 2: 'seis', 3: 'nove', 4: 'doze' };
const PHASES_OVER = ['handEnd', 'matchEnd', 'abandoned'];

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
    for (const valor of VALORES) {
      deck.push({ id: `t${n++}`, naipe, value: valor, kind: 'numero' });
    }
  }
  return shuffle(deck);
}

function nextValue(value) {
  const index = VALORES.indexOf(value);
  return VALORES[(index + 1) % VALORES.length];
}

function nameOf(game, playerId) {
  return game.names[playerId] || 'Jogador';
}

function cardName(card) {
  return `${card.value} de ${card.naipe}`;
}

function pushLog(game, text) {
  game.log.push({ at: Date.now(), text });
  if (game.log.length > 60) game.log.splice(0, game.log.length - 60);
}

function strength(card, manilha) {
  if (card.value === manilha) return 10 + (SUIT_RANK[card.naipe] ?? 0);
  return VALORES.indexOf(card.value);
}

function cyclic(game, startIndex) {
  const out = [];
  for (let i = 0; i < game.seats.length; i += 1) {
    out.push(game.seats[(startIndex + i) % game.seats.length]);
  }
  return out;
}

function setClock(game) {
  game.turnStartedAt = Date.now();
  game.deadline = game.settings.turnSeconds > 0
    ? Date.now() + game.settings.turnSeconds * 1000
    : 0;
}

function refreshScores(game) {
  game.scores = {};
  for (const id of game.seats) game.scores[id] = game.teamScores[game.teams[id]] || 0;
}

export function isOver(game) {
  return PHASES_OVER.includes(game.phase);
}

export function turnOf(game) {
  return game.phase === 'playing' ? game.turnId || null : null;
}

function deal(game) {
  const deck = buildDeck();
  game.hands = {};
  for (const id of game.seats) game.hands[id] = deck.splice(0, 3);
  game.vira = deck.pop();
  game.manilha = nextValue(game.vira.value);
  game.trick = [];
  game.tricks = [0, 0];
  game.bet = 1;
  game.betLevel = 0;
  game.lastRaiser = null;
  game.pending = null;
  game.lastTrick = null;
  game.handWinnerTeam = null;
  game.matchWinnerId = null;
  game.phase = 'playing';
  game.handNumber = (game.handNumber || 0) + 1;
  const startIndex = (game.handNumber - 1) % game.seats.length;
  game.queue = cyclic(game, startIndex);
  game.trickStarter = game.queue[0];
  game.turnId = game.queue[0];
  pushLog(game, `Mão ${game.handNumber}: vira ${cardName(game.vira)}. Manilha: ${game.manilha}.`);
  setClock(game);
}

export function create(seats, settings, previousScores = {}, round = 1, names = {}) {
  const merged = { ...defaultSettings, ...settings };
  const game = {
    kind: 'truco',
    settings: merged,
    seats: [...seats],
    names: { ...names },
    teams: {},
    teamScores: [0, 0],
    scores: {},
    round,
    log: [],
    phase: 'playing',
    handNumber: 0,
    target: merged.targetScore || 15,
  };
  seats.forEach((id, index) => {
    game.teams[id] = index % 2;
  });
  for (const id of seats) {
    const previous = Number(previousScores[id]);
    if (Number.isFinite(previous)) {
      game.teamScores[game.teams[id]] = Math.max(game.teamScores[game.teams[id]], previous);
    }
  }
  refreshScores(game);
  deal(game);
  return game;
}

function finishHand(game, team, reason) {
  game.teamScores[team] += game.bet;
  refreshScores(game);
  game.handWinnerTeam = team;
  game.pending = null;
  game.turnId = null;
  game.deadline = 0;
  if (game.teamScores[team] >= game.target) {
    game.phase = 'matchEnd';
    game.matchWinnerId = game.seats.find((id) => game.teams[id] === team) || null;
    pushLog(game, `Equipe ${team + 1} venceu a partida com ${game.teamScores[team]} pontos.`);
  } else {
    game.phase = 'handEnd';
  }
  if (reason) pushLog(game, reason);
}

function nextOpponent(game, playerId) {
  const team = game.teams[playerId];
  const start = game.seats.indexOf(playerId);
  for (let i = 1; i <= game.seats.length; i += 1) {
    const id = game.seats[(start + i) % game.seats.length];
    if (game.teams[id] !== team) return id;
  }
  return null;
}

function callTruco(game, playerId) {
  if (game.pending) return { error: 'Já existe um pedido aguardando resposta.' };
  if (game.betLevel >= 4) return { error: 'O truco já está no valor máximo (12).' };
  const team = game.teams[playerId];
  if (game.lastRaiser === team) return { error: 'Sua equipe já aumentou nesta mão.' };
  const nextLevel = game.betLevel + 1;
  const against = nextOpponent(game, playerId);
  if (!against) return { error: 'Não há adversário na mesa.' };
  game.pending = {
    by: playerId,
    team,
    level: nextLevel,
    value: BET_VALUES[nextLevel],
    against,
    resumeTurn: playerId,
  };
  game.turnId = against;
  pushLog(game, `${nameOf(game, playerId)} pediu ${CALL_NAMES[nextLevel]} (${BET_VALUES[nextLevel]} pontos)!`);
  setClock(game);
  return { ok: true };
}

function answerTruco(game, playerId, accepted) {
  const pending = game.pending;
  if (!pending || pending.against !== playerId) return { error: 'Não há pedido para você responder.' };
  if (accepted) {
    game.bet = pending.value;
    game.betLevel = pending.level;
    game.lastRaiser = pending.team;
    game.pending = null;
    game.turnId = pending.resumeTurn;
    pushLog(game, `${nameOf(game, playerId)} aceitou. A mão agora vale ${game.bet} pontos.`);
    setClock(game);
    return { ok: true };
  }
  const team = pending.team;
  game.pending = null;
  finishHand(game, team, `${nameOf(game, playerId)} correu. Equipe ${team + 1} levou ${game.bet} ponto(s).`);
  return { ok: true };
}

function playCard(game, playerId, cardId) {
  const hand = game.hands[playerId] || [];
  const card = hand.find((item) => item.id === cardId);
  if (!card) return { error: 'Carta inválida.' };
  if (!game.queue.includes(playerId)) return { error: 'Não é a sua vez.' };
  hand.splice(hand.indexOf(card), 1);
  game.queue = game.queue.filter((id) => id !== playerId);
  game.trick.push({ playerId, card });
  pushLog(game, `${nameOf(game, playerId)} jogou ${cardName(card)}.`);
  if (game.queue.length === 0) {
    resolveTrick(game);
  } else {
    game.turnId = game.queue[0];
    setClock(game);
  }
  return { ok: true };
}

function resolveTrick(game) {
  let best = null;
  for (const play of game.trick) {
    if (!best || strength(play.card, game.manilha) > strength(best.card, game.manilha)) best = play;
  }
  const team = game.teams[best.playerId];
  game.tricks[team] += 1;
  game.lastTrick = { winnerId: best.playerId, cards: game.trick.slice() };
  pushLog(game, `${nameOf(game, best.playerId)} ganhou a queda.`);
  if (game.tricks[team] >= 2) {
    finishHand(game, team, `Equipe ${team + 1} fez a mão (${game.tricks[team]} quedas) e ganhou ${game.bet} ponto(s).`);
    return;
  }
  game.trick = [];
  game.queue = cyclic(game, game.seats.indexOf(best.playerId));
  game.turnId = game.queue[0];
  game.trickStarter = game.turnId;
  setClock(game);
}

export function act(game, playerId, action) {
  if (isOver(game)) return { error: 'A mão terminou. Espere a próxima.' };
  if (action.type === 'aceitar' || action.type === 'correr') {
    return answerTruco(game, playerId, action.type === 'aceitar');
  }
  if (game.pending) {
    if (action.type === 'truco') return { error: 'Espere a resposta ao pedido anterior.' };
    return { error: 'Espere a resposta do adversário.' };
  }
  if (game.turnId !== playerId) return { error: 'Não é a sua vez.' };
  if (action.type === 'truco') return callTruco(game, playerId);
  if (action.type === 'carta') return playCard(game, playerId, action.cardId);
  return { error: 'Ação desconhecida.' };
}

function weakestWinning(game, playerId) {
  const hand = game.hands[playerId] || [];
  const leaderPlay = game.trick[0];
  if (!leaderPlay) return null;
  const target = strength(leaderPlay.card, game.manilha);
  const options = hand
    .filter((card) => strength(card, game.manilha) > target)
    .sort((a, b) => strength(a, game.manilha) - strength(b, game.manilha));
  return options[0] || null;
}

function lowestCard(game, playerId) {
  const hand = game.hands[playerId] || [];
  if (!hand.length) return null;
  return [...hand].sort((a, b) => strength(a, game.manilha) - strength(b, game.manilha))[0];
}

function shouldAccept(game, playerId) {
  const hand = game.hands[playerId] || [];
  const manilhas = hand.filter((card) => card.value === game.manilha).length;
  const strong = hand.filter((card) => strength(card, game.manilha) >= 8).length;
  const tricks = game.tricks[game.teams[playerId]];
  if (tricks >= 1) return true;
  if (manilhas >= 1) return true;
  if (strong >= 2) return true;
  if (game.pending && game.pending.value >= 9) return false;
  return Math.random() < 0.45;
}

export function botAction(game) {
  if (game.phase !== 'playing') return null;
  const playerId = game.turnId;
  if (!playerId) return null;
  if (game.pending) {
    if (game.pending.against !== playerId) return null;
    return { type: shouldAccept(game, playerId) ? 'aceitar' : 'correr' };
  }
  const team = game.teams[playerId];
  const hasManilha = (game.hands[playerId] || []).some((card) => card.value === game.manilha);
  if (game.lastRaiser !== team && game.betLevel < 4 && hasManilha && Math.random() < 0.3) {
    return { type: 'truco' };
  }
  const isLast = game.queue.length === 1;
  const card = (isLast && weakestWinning(game, playerId)) || lowestCard(game, playerId);
  if (!card) return null;
  return { type: 'carta', cardId: card.id };
}

export function timeout(game) {
  if (game.phase !== 'playing') return;
  if (game.pending) {
    answerTruco(game, game.pending.against, true);
    return;
  }
  const card = lowestCard(game, game.turnId);
  if (card) playCard(game, game.turnId, card.id);
}

export function removePlayer(game, playerId) {
  game.phase = 'abandoned';
  game.turnId = null;
  game.deadline = 0;
  pushLog(game, `${nameOf(game, playerId)} saiu. A partida de truco foi encerrada.`);
}

export function view(game, playerId) {
  const hand = game.hands[playerId] || [];
  const counts = {};
  for (const id of game.seats) counts[id] = (game.hands[id] || []).length;
  return {
    kind: 'truco',
    over: isOver(game),
    phase: game.phase,
    handNumber: game.handNumber,
    target: game.target,
    bet: game.bet,
    betLevel: game.betLevel,
    callName: CALL_NAMES[game.betLevel] || 'truco',
    vira: game.vira,
    manilha: game.manilha,
    turnId: game.phase === 'playing' ? game.turnId : null,
    pending: game.pending
      ? {
        by: game.pending.by,
        team: game.pending.team,
        value: game.pending.value,
        level: game.pending.level,
        against: game.pending.against,
      }
      : null,
    hand,
    counts,
    trick: game.trick,
    lastTrick: game.lastTrick,
    tricks: game.tricks,
    teamScores: game.teamScores,
    teams: game.teams,
    myTeam: game.teams[playerId] ?? 0,
    handWinnerTeam: game.handWinnerTeam,
    championId: game.matchWinnerId,
    scores: game.scores,
    log: game.log.slice(-14),
    deadline: game.deadline,
    settings: game.settings,
    seats: game.seats,
  };
}
