// Cacheta: dois baralhos, 9 cartas na mão. Baixe trincas e sequências e bata primeiro.
// O servidor confere cada jogo baixado e calcula as vidas.

export const label = 'Cacheta';
export const description = 'Dois baralhos, 9 cartas na mão. Baixe trincas e sequências e bata primeiro. Quem bate faz os outros perderem uma vida.';

export const defaultSettings = { startingCards: 9, lives: 5, turnSeconds: 45 };

const NAIPES = ['espadas', 'copas', 'ouros', 'paus'];
const LOW = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const HIGH = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_SYMBOL = { espadas: '♠', copas: '♥', ouros: '♦', paus: '♣' };

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function buildDecks() {
  const deck = [];
  let n = 0;
  for (let copy = 0; copy < 2; copy += 1) {
    for (const naipe of NAIPES) {
      for (const value of LOW) {
        deck.push({ id: `x${n++}`, naipe, value, kind: 'numero' });
      }
    }
  }
  return shuffle(deck);
}

function colorOf(naipe) {
  return naipe === 'copas' || naipe === 'ouros' ? 'vermelho' : 'preto';
}

function nextValue(value) {
  return LOW[(LOW.indexOf(value) + 1) % LOW.length];
}

function isCuringa(card, game) {
  return card.value === game.curingaValue && colorOf(card.naipe) === game.curingaColor;
}

function nameOf(game, playerId) {
  return game.names[playerId] || 'Jogador';
}

function pushLog(game, text) {
  game.log.push({ at: Date.now(), text });
  if (game.log.length > 60) game.log.splice(0, game.log.length - 60);
}

function cardName(card) {
  return `${card.value}${SUIT_SYMBOL[card.naipe] || ''}`;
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
  if (game.phase !== 'comprar' && game.phase !== 'descartar') return null;
  return game.seats[game.turnIndex] || null;
}

function activeSeats(game) {
  return game.seats.filter((id) => !game.out[id]);
}

function fitsSequence(values, total, curingas) {
  const check = (order) => {
    const indexes = values.map((value) => order.indexOf(value));
    if (indexes.some((index) => index < 0)) return false;
    const min = Math.min(...indexes);
    const max = Math.max(...indexes);
    const windowLength = max - min + 1;
    if (windowLength > total) return false;
    const missing = windowLength - values.length;
    return missing <= curingas;
  };
  return check(LOW) || check(HIGH);
}

export function validateMeld(cards, game) {
  if (!Array.isArray(cards) || cards.length < 3) return 'Um jogo precisa de 3 cartas ou mais.';
  const curingas = cards.filter((card) => isCuringa(card, game));
  if (curingas.length > 1) return 'Use no máximo um curinga por jogo.';
  const rest = cards.filter((card) => !isCuringa(card, game));
  if (!rest.length) return 'Um jogo não pode ser só de curingas.';
  if (rest.every((card) => card.value === rest[0].value)) {
    if (cards.length > 4) return 'Trinca aceita no máximo 4 cartas.';
    return null;
  }
  const suit = rest[0].naipe;
  if (!rest.every((card) => card.naipe === suit)) {
    return 'Ou é trinca (mesmo valor) ou sequência (mesmo naipe).';
  }
  const values = rest.map((card) => card.value);
  if (new Set(values).size !== values.length) return 'Não repita a mesma carta na sequência.';
  if (cards.length > 13) return 'Sequência grande demais.';
  if (!fitsSequence(values, cards.length, curingas.length)) {
    return 'As cartas não estão em sequência seguidas.';
  }
  return null;
}

function deal(game) {
  const deck = buildDecks();
  game.vira = deck.pop();
  game.curingaValue = nextValue(game.vira.value);
  game.curingaColor = colorOf(game.vira.naipe);
  deck.unshift(game.vira);
  game.deck = deck;
  game.discard = [];
  game.hands = {};
  game.melds = {};
  game.phase = 'comprar';
  game.winnerId = null;
  game.penalty = 0;
  for (const id of game.seats) {
    game.hands[id] = game.out[id] ? [] : game.deck.splice(0, game.settings.startingCards);
    game.melds[id] = [];
  }
  game.turnIndex = (game.round - 1) % game.seats.length;
  pushLog(game, `Rodada ${game.round}: vira ${cardName(game.vira)}. Curinga: ${game.curingaValue} ${game.curingaColor === 'vermelho' ? 'vermelho' : 'preto'}.`);
  setClock(game);
}

export function create(seats, settings, previousScores = {}, round = 1, names = {}) {
  const merged = { ...defaultSettings, ...settings };
  const game = {
    kind: 'cacheta',
    settings: merged,
    seats: [...seats],
    names: { ...names },
    hands: {},
    melds: {},
    lives: {},
    scores: {},
    out: {},
    deck: [],
    discard: [],
    phase: 'comprar',
    round,
    turnIndex: 0,
    log: [],
    winnerId: null,
    championId: null,
  };
  for (const id of seats) {
    const previous = Number(previousScores[id]);
    game.lives[id] = Number.isFinite(previous) && previous > 0 ? previous : merged.lives;
    game.out[id] = game.lives[id] <= 0;
    game.scores[id] = game.lives[id];
  }
  deal(game);
  return game;
}

function finishRound(game, winnerId, penalty) {
  game.phase = 'roundEnd';
  game.winnerId = winnerId;
  game.penalty = penalty;
  game.turnIndex = 0;
  game.deadline = 0;
  game.phase = 'roundEnd';
  for (const id of game.seats) {
    if (id === winnerId || game.out[id]) continue;
    game.lives[id] -= penalty;
    game.scores[id] = game.lives[id];
    if (game.lives[id] <= 0) {
      game.out[id] = true;
      pushLog(game, `${nameOf(game, id)} chegou a zero vidas e saiu.`);
    }
  }
  const remaining = activeSeats(game);
  if (remaining.length <= 1) {
    game.phase = 'matchEnd';
    game.championId = remaining[0] || winnerId;
    pushLog(game, `${nameOf(game, game.championId)} venceu a partida de cacheta!`);
  } else {
    pushLog(game, `${nameOf(game, winnerId)} bateu. Os outros perderam ${penalty} vida(s).`);
  }
}

function nextTurn(game) {
  const total = game.seats.length;
  for (let i = 1; i <= total; i += 1) {
    const index = (game.turnIndex + i) % total;
    if (!game.out[game.seats[index]]) {
      game.turnIndex = index;
      break;
    }
  }
  game.phase = 'comprar';
  setClock(game);
}

function draw(game, playerId, from) {
  if (game.phase !== 'comprar') return { error: 'Você já comprou. Agora baixe jogos ou descarte.' };
  const hand = game.hands[playerId];
  if (from === 'lixo') {
    if (!game.discard.length) return { error: 'A lixeira está vazia.' };
    const card = game.discard.pop();
    hand.push(card);
    pushLog(game, `${nameOf(game, playerId)} pegou ${cardName(card)} da lixeira.`);
  } else {
    if (!game.deck.length) {
      if (!game.discard.length) return { error: 'Acabaram as cartas.' };
      const top = game.discard.pop();
      game.deck = shuffle(game.discard.splice(0, game.discard.length));
      game.discard = [top];
      pushLog(game, 'O monte foi embaralhado de novo.');
    }
    const card = game.deck.shift();
    hand.push(card);
    pushLog(game, `${nameOf(game, playerId)} comprou do monte.`);
  }
  game.phase = 'descartar';
  setClock(game);
  return { ok: true };
}

function layMelds(game, playerId, ids) {
  if (game.phase !== 'descartar') return { error: 'Compre uma carta antes de baixar jogos.' };
  if (!Array.isArray(ids) || !ids.length) return { error: 'Escolha as cartas do jogo.' };
  const hand = game.hands[playerId];
  const cards = [];
  for (const id of ids) {
    const card = hand.find((item) => item.id === id);
    if (!card) return { error: 'Carta inválida na seleção.' };
    cards.push(card);
  }
  const error = validateMeld(cards, game);
  if (error) return { error };
  for (const card of cards) hand.splice(hand.indexOf(card), 1);
  game.melds[playerId].push(cards);
  pushLog(game, `${nameOf(game, playerId)} baixou ${cards.map(cardName).join(' ')}.`);
  if (hand.length === 0) {
    finishRound(game, playerId, 2);
  }
  return { ok: true };
}

function discardCard(game, playerId, cardId) {
  if (game.phase !== 'descartar') return { error: 'Compre uma carta antes de descartar.' };
  const hand = game.hands[playerId];
  const card = hand.find((item) => item.id === cardId);
  if (!card) return { error: 'Carta inválida.' };
  const wouldBate = hand.length === 1;
  if (wouldBate && (game.melds[playerId] || []).length < 2) {
    return { error: 'Para bater você precisa de pelo menos 2 jogos baixados.' };
  }
  hand.splice(hand.indexOf(card), 1);
  game.discard.push(card);
  pushLog(game, `${nameOf(game, playerId)} descartou ${cardName(card)}.`);
  if (hand.length === 0) {
    finishRound(game, playerId, 1);
    return { ok: true };
  }
  nextTurn(game);
  return { ok: true };
}

export function act(game, playerId, action) {
  if (isOver(game)) return { error: 'A rodada terminou. O anfitrião inicia a próxima.' };
  if (game.out[playerId]) return { error: 'Você já saiu da partida.' };
  if (turnOf(game) !== playerId) return { error: 'Não é a sua vez.' };
  if (action.type === 'comprar') return draw(game, playerId, action.from === 'lixo' ? 'lixo' : 'monte');
  if (action.type === 'baixar') return layMelds(game, playerId, action.cards);
  if (action.type === 'descartar') return discardCard(game, playerId, action.cardId);
  if (action.type === 'jogar') return { error: 'Na cacheta, clique em comprar e depois descarte uma carta.' };
  return { error: 'Ação desconhecida.' };
}

function findMeld(game, playerId) {
  const hand = game.hands[playerId] || [];
  const normal = hand.filter((card) => !isCuringa(card, game));
  const byValue = {};
  for (const card of normal) {
    byValue[card.value] = byValue[card.value] || [];
    byValue[card.value].push(card);
  }
  for (const value of Object.keys(byValue)) {
    if (byValue[value].length >= 3) return byValue[value].slice(0, 3);
  }
  const bySuit = {};
  for (const card of normal) {
    bySuit[card.naipe] = bySuit[card.naipe] || [];
    bySuit[card.naipe].push(card);
  }
  for (const naipe of Object.keys(bySuit)) {
    const cards = [...bySuit[naipe]].sort((a, b) => LOW.indexOf(a.value) - LOW.indexOf(b.value));
    const unique = [];
    const seen = new Set();
    for (const card of cards) {
      if (seen.has(card.value)) continue;
      seen.add(card.value);
      unique.push(card);
    }
    for (let i = 0; i <= unique.length - 3; i += 1) {
      if (LOW.indexOf(unique[i + 1].value) === LOW.indexOf(unique[i].value) + 1
        && LOW.indexOf(unique[i + 2].value) === LOW.indexOf(unique[i].value) + 2) {
        return [unique[i], unique[i + 1], unique[i + 2]];
      }
    }
  }
  return null;
}

function chooseDiscard(game, playerId) {
  const hand = game.hands[playerId] || [];
  if (!hand.length) return null;
  const normal = hand.filter((card) => !isCuringa(card, game));
  const pool = normal.length ? normal : hand;
  return [...pool].sort((a, b) => LOW.indexOf(a.value) - LOW.indexOf(b.value))[0];
}

export function botAction(game) {
  const playerId = turnOf(game);
  if (!playerId) return null;
  if (game.phase === 'comprar') {
    const top = game.discard[game.discard.length - 1];
    const hand = game.hands[playerId] || [];
    const useful = top && hand.some((card) => card.value === top.value || card.naipe === top.naipe);
    return { type: 'comprar', from: useful && Math.random() < 0.4 ? 'lixo' : 'monte' };
  }
  if (game.phase === 'descartar') {
    const meld = findMeld(game, playerId);
    if (meld && (game.hands[playerId] || []).length > 1) {
      return { type: 'baixar', cards: meld.map((card) => card.id) };
    }
    const card = chooseDiscard(game, playerId);
    if (!card) return null;
    return { type: 'descartar', cardId: card.id };
  }
  return null;
}

export function timeout(game) {
  const playerId = turnOf(game);
  if (!playerId) return;
  if (game.phase === 'comprar') {
    draw(game, playerId, 'monte');
    return;
  }
  const card = chooseDiscard(game, playerId);
  if (card) discardCard(game, playerId, card.id);
}

export function removePlayer(game, playerId) {
  const index = game.seats.indexOf(playerId);
  if (index < 0) return;
  delete game.hands[playerId];
  delete game.melds[playerId];
  delete game.lives[playerId];
  delete game.out[playerId];
  delete game.scores[playerId];
  delete game.names[playerId];
  game.seats.splice(index, 1);
  if (game.turnIndex > index) game.turnIndex -= 1;
  if (game.turnIndex >= game.seats.length) game.turnIndex = 0;
  if (activeSeats(game).length < 2) {
    game.phase = 'abandoned';
    game.deadline = 0;
  }
}

export function view(game, playerId) {
  const counts = {};
  const melds = {};
  for (const id of game.seats) {
    counts[id] = (game.hands[id] || []).length;
    melds[id] = game.melds[id] || [];
  }
  return {
    kind: 'cacheta',
    over: isOver(game),
    phase: game.phase,
    round: game.round,
    turnId: turnOf(game),
    hand: game.hands[playerId] || [],
    myMelds: melds[playerId] || [],
    melds,
    counts,
    deckCount: game.deck.length,
    discard: game.discard.slice(-3),
    top: game.discard[game.discard.length - 1] || null,
    vira: game.vira,
    curingaValue: game.curingaValue,
    curingaColor: game.curingaColor,
    lives: game.lives,
    scores: game.scores,
    out: game.out,
    winnerId: game.winnerId,
    penalty: game.penalty,
    championId: game.championId,
    log: game.log.slice(-14),
    deadline: game.deadline,
    settings: game.settings,
    seats: game.seats,
  };
}
