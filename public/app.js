/* Baralho Online — cliente. O servidor é a única fonte de verdade. */
(() => {
  const socket = io({ transports: ['websocket', 'polling'] });

  const $ = (id) => document.getElementById(id);
  const views = {
    home: $('view-home'),
    create: $('view-create'),
    room: $('view-room'),
  };

  const state = {
    me: { id: localStorage.getItem('baralho.playerId') || null, name: localStorage.getItem('baralho.name') || '' },
    room: null,
    modalities: [],
    pendingWild: null,
    clockOffset: 0,
    pendingJoin: null,
  };

  const storedName = localStorage.getItem('baralho.name') || '';
  $('name').value = storedName;

  /* ---------------- utilidades ---------------- */

  const esc = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  function toast(text, type = 'info') {
    const box = $('toasts');
    const el = document.createElement('div');
    el.className = `toast ${type === 'err' ? 'err' : ''}`;
    el.textContent = text;
    box.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function show(view) {
    Object.entries(views).forEach(([key, element]) => element.classList.toggle('hidden', key !== view));
  }

  function myName() {
    return ($('name').value || '').trim() || state.me.name || 'Jogador';
  }

  function saveName(name) {
    state.me.name = name;
    localStorage.setItem('baralho.name', name);
  }

  const COLOR_LABEL = {
    vermelho: 'Vermelho', azul: 'Azul', verde: 'Verde', amarelo: 'Amarelo', preto: 'Preto',
  };

  const VALUES = {
    bloqueio: '⊘', inverter: '⇄', mais2: '+2', coringa: 'C', mais4: '+4',
  };

  const NAIPES = { espadas: '♠', copas: '♥', ouros: '♦', paus: '♣' };

  function cardFace(card, extra = '') {
    if (card.hidden) return `<div class="card back ${extra}"><span class="corner">?</span></div>`;
    if (card.kind === 'numero' && card.naipe) {
      const naipe = NAIPES[card.naipe] || '';
      const red = card.naipe === 'copas' || card.naipe === 'ouros';
      return `<div class="card ${extra}" style="background:linear-gradient(160deg,#fdf7ea,#e6ddc8);color:${red ? '#c0392b' : '#1d1d1d'};text-shadow:none">
        <span class="corner">${esc(card.value)}${naipe}</span>
        <span style="font-size:22px">${naipe}</span>
        <span class="corner br">${esc(card.value)}${naipe}</span>
      </div>`;
    }
    const value = card.kind === 'numero' ? card.value : (VALUES[card.value] || card.value);
    const color = card.color || 'preto';
    return `<div class="card ${color} ${extra}">
      <span class="corner">${esc(value)}</span>
      <span>${esc(value)}</span>
      <span class="corner br">${esc(value)}</span>
    </div>`;
  }

  function minutesAgo(ts) {
    const date = new Date(ts);
    return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  function inviteLink(code) {
    return `${location.origin}/sala/${code}`;
  }

  async function copyText(text, okMessage) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      toast(okMessage || 'Copiado.');
    } catch {
      toast('Não foi possível copiar. Copie manualmente: ' + text, 'err');
    }
  }

  /* ---------------- sessão ---------------- */

  function sendSession() {
    socket.emit('session', { playerId: state.me.id || undefined, name: myName() });
  }

  socket.on('connect', () => {
    sendSession();
    if (state.me.id) socket.emit('lobby:list');
  });

  socket.on('session-replaced', () => {
    toast('Sua sessão foi aberta em outra aba ou aparelho.', 'err');
  });

  socket.on('session', (data) => {
    state.me.id = data.playerId;
    state.me.name = data.name;
    localStorage.setItem('baralho.playerId', data.playerId);
    if (data.name && !$('name').value) {
      $('name').value = data.name;
      saveName(data.name);
    }
    if (state.pendingJoin) {
      const code = state.pendingJoin;
      state.pendingJoin = null;
      socket.emit('room:join', { code, name: myName() });
    }
  });

  socket.on('modalities', (list) => {
    state.modalities = list;
    const select = $('opt-modality');
    select.innerHTML = list
      .map((item) => `<option value="${esc(item.key)}">${esc(item.label)}</option>`)
      .join('');
    updateModalityHelp();
  });

  socket.on('lobby', (rooms) => {
    const list = $('room-list');
    if (!rooms.length) {
      list.innerHTML = '<li class="empty">Nenhuma sala pública agora. Crie a sua!</li>';
      return;
    }
    list.innerHTML = rooms.map((room) => `
      <li>
        <span>
          <strong>${esc(room.modalityLabel)}</strong>
          <span class="room-meta">· sala <span class="room-code">${esc(room.code)}</span>
          · ${room.players}/${room.maxPlayers} lugares · ${room.status === 'lobby' ? 'aguardando' : 'em jogo'}</span>
        </span>
        <button class="btn small" data-join="${esc(room.code)}">Entrar</button>
      </li>`).join('');
  });

  socket.on('error-msg', (message) => toast(message, 'err'));

  socket.on('entered', ({ code }) => {
    if (location.pathname !== `/sala/${code}`) {
      history.replaceState({}, '', `/sala/${code}`);
    }
  });

  socket.on('left', () => {
    state.room = null;
    history.replaceState({}, '', '/');
    show('home');
    socket.emit('lobby:list');
  });

  socket.on('kicked', ({ code }) => {
    toast(`Você foi removido da sala ${code}.`, 'err');
    state.room = null;
    history.replaceState({}, '', '/');
    show('home');
  });

  socket.on('state', (room) => {
    state.clockOffset = room.serverTime - Date.now();
    state.room = room;
    renderRoom(room);
  });

  /* ---------------- tela inicial ---------------- */

  $('name').addEventListener('change', () => {
    const name = myName();
    saveName(name);
    socket.emit('profile', { name });
  });

  $('btn-create').addEventListener('click', () => {
    saveName(myName());
    show('create');
  });

  $('btn-cancel-create').addEventListener('click', () => show('home'));

  $('join-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const code = $('code').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return toast('Digite o código da sala.', 'err');
    saveName(myName());
    socket.emit('room:join', { code, name: myName() });
  });

  $('room-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-join]');
    if (!button) return;
    saveName(myName());
    socket.emit('room:join', { code: button.dataset.join, name: myName() });
  });

  $('btn-refresh').addEventListener('click', () => socket.emit('lobby:list'));

  $('opt-modality').addEventListener('change', updateModalityHelp);

  function currentModality() {
    return state.modalities.find((item) => item.key === $('opt-modality').value);
  }

  const MODALITY_TARGET = {
    coringa: { label: 'Meta de pontos (0 = sem meta)', value: 0 },
    vinteum: { label: 'Meta de pontos (0 = sem meta)', value: 0 },
    truco: { label: 'Pontos para vencer a partida', value: 15 },
    cacheta: { label: 'Vidas iniciais por jogador', value: 5 },
    capote: { label: 'Doses para capotar', value: 4 },
  };

  function updateModalityHelp() {
    const modality = currentModality();
    $('modality-help').textContent = modality ? modality.description : '';
    const key = $('opt-modality').value;
    $('opt-stack-wrap').style.display = key === 'coringa' ? 'flex' : 'none';
    const target = MODALITY_TARGET[key] || MODALITY_TARGET.coringa;
    $('label-target').textContent = target.label;
    $('opt-target').value = target.value;
    const max = $('opt-max');
    max.max = key === 'truco' || key === 'cacheta' ? (key === 'truco' ? 4 : 5) : 10;
    if (Number(max.value) > Number(max.max)) max.value = max.max;
    if (modality?.defaultSettings) {
      $('opt-cards').value = modality.defaultSettings.startingCards ?? 7;
      $('opt-turn').value = modality.defaultSettings.turnSeconds ?? 30;
    }
  }

  $('btn-do-create').addEventListener('click', () => {
    const settings = {
      modality: $('opt-modality').value,
      private: $('opt-private').value === 'true',
      maxPlayers: Number($('opt-max').value),
      startingCards: Number($('opt-cards').value),
      turnSeconds: Number($('opt-turn').value),
      targetScore: Number($('opt-target').value),
      lives: Number($('opt-target').value),
      targetDoses: Number($('opt-target').value),
      reconnectGrace: Number($('opt-grace').value),
      stackDraws: $('opt-stack').checked,
    };
    socket.emit('room:create', { settings, name: myName() });
    show('home');
  });

  /* ---------------- sala ---------------- */

  $('btn-home').addEventListener('click', () => {
    socket.emit('room:leave');
  });

  $('btn-copy-code').addEventListener('click', () => {
    if (state.room) copyText(state.room.code, 'Código copiado.');
  });

  $('btn-copy-link').addEventListener('click', () => {
    if (state.room) copyText(inviteLink(state.room.code), 'Link de convite copiado.');
  });

  $('btn-share').addEventListener('click', async () => {
    if (!state.room) return;
    const link = inviteLink(state.room.code);
    const data = {
      title: 'Baralho Online',
      text: `Entra na minha sala de baralho! Código ${state.room.code}`,
      url: link,
    };
    if (navigator.share) {
      try {
        await navigator.share(data);
      } catch { /* usuário cancelou */ }
    } else {
      copyText(link, 'Link copiado para compartilhar.');
    }
  });

  $('chat-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text) return;
    socket.emit('chat:send', { text });
    input.value = '';
  });

  $('player-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === 'kick') socket.emit('room:kick', { playerId: id });
    if (action === 'mute') socket.emit('room:mute', { playerId: id });
  });

  $('host-controls').addEventListener('click', (event) => {
    const button = event.target.closest('[data-host]');
    if (!button) return;
    const action = button.dataset.host;
    if (action === 'start') socket.emit('game:start');
    if (action === 'next') socket.emit('game:next-round');
    if (action === 'end') socket.emit('game:end');
    if (action === 'restart') socket.emit('game:restart');
    if (action === 'bot') socket.emit('room:bot');
  });

  $('host-controls').addEventListener('change', (event) => {
    const field = event.target.closest('[data-setting]');
    if (!field) return;
    const key = field.dataset.setting;
    let value = field.type === 'checkbox' ? field.checked : field.value;
    if (field.type === 'number') value = Number(value);
    socket.emit('room:settings', { settings: { [key]: value } });
  });

  function renderRoom(room) {
    show('room');
    $('room-code').textContent = room.code;
    const badge = $('room-badge');
    badge.textContent = room.status === 'lobby' ? 'aguardando' : room.status === 'playing' ? 'em jogo' : 'rodada encerrada';
    badge.classList.toggle('live', room.status !== 'lobby');
    $('vagas').textContent = `${room.players.length}/${room.settings.maxPlayers} lugares`;

    const invite = $('invite');
    if (room.status === 'lobby') {
      invite.classList.remove('hidden');
      invite.innerHTML = `
        <span>Convite: <code>${esc(inviteLink(room.code))}</code></span>
        <span class="badge">código ${esc(room.code)}</span>`;
    } else {
      invite.classList.add('hidden');
    }

    renderPlayers(room);
    renderHostControls(room);
    renderChat(room);
    renderTable(room);
    updateTimer();
  }

  function renderPlayers(room) {
    const list = $('player-list');
    list.innerHTML = room.players.map((player) => {
      const tags = [];
      if (player.isHost) tags.push('anfitrião');
      if (player.isBot) tags.push('bot');
      if (player.muted) tags.push('silenciado');
      if (!player.connected && !player.isBot) tags.push('desconectado');
      const dot = player.isBot ? 'bot' : player.connected ? 'on' : 'off';
      const actions = [];
      if (room.isHost && player.id !== room.youId) {
        actions.push(`<button data-action="kick" data-id="${esc(player.id)}">Remover</button>`);
        actions.push(`<button data-action="mute" data-id="${esc(player.id)}">${player.muted ? 'Liberar' : 'Silenciar'}</button>`);
      }
      return `<li>
        <span class="dot ${dot}"></span>
        <span class="pname">${esc(player.name)}${player.score ? ` <span class="tag">${player.score} pts</span>` : ''}</span>
        ${tags.length ? `<span class="tag">${esc(tags.join(' · '))}</span>` : ''}
        <span class="pactions">${actions.join('')}</span>
      </li>`;
    }).join('');
  }

  function isHostMode(room) {
    return room.isHost;
  }

  function renderHostControls(room) {
    const box = $('host-controls');
    if (!isHostMode(room)) {
      box.innerHTML = `<p class="hint">O anfitrião é <strong>${esc(room.players.find((p) => p.isHost)?.name || '—')}</strong>.</p>`;
      return;
    }
    const pieces = [];
    if (room.status === 'lobby') {
      const options = state.modalities
        .map((mod) => `<option value="${esc(mod.key)}" ${mod.key === room.settings.modality ? 'selected' : ''}>${esc(mod.label)}</option>`)
        .join('');
      pieces.push(`<div class="row">
        <label>Modalidade<select data-setting="modality">${options}</select></label>
        <label>Lugares<input type="number" min="2" max="10" data-setting="maxPlayers" value="${room.settings.maxPlayers}"></label>
      </div>
      <div class="row">
        <label>Cartas iniciais<input type="number" min="2" max="12" data-setting="startingCards" value="${room.settings.startingCards}"></label>
        <label>Tempo (s)<input type="number" min="0" max="120" data-setting="turnSeconds" value="${room.settings.turnSeconds}"></label>
      </div>
      <div class="row">
        <label>Meta de pontos<input type="number" min="0" max="1000" data-setting="targetScore" value="${room.settings.targetScore}"></label>
        <label>Reserva (s)<input type="number" min="15" max="900" data-setting="reconnectGrace" value="${room.settings.reconnectGrace}"></label>
      </div>
      ${room.settings.modality === 'coringa' ? `<label class="check" style="display:flex;gap:8px;align-items:center">
        <input type="checkbox" data-setting="stackDraws" ${room.settings.stackDraws ? 'checked' : ''}> Emendar +2 e +4</label>` : ''}`);
      pieces.push(`<div class="row">
        <button class="btn primary" data-host="start">Iniciar partida</button>
        <button class="btn" data-host="bot">Adicionar bot</button>
      </div>`);
    } else {
      const over = !room.game || room.game.over === true;
      if (over) {
        pieces.push(`<button class="btn primary" data-host="next">Próxima rodada (mantém pontos)</button>`);
        pieces.push(`<div class="row">
          <button class="btn" data-host="restart">Reiniciar do zero</button>
          <button class="btn ghost" data-host="end">Encerrar partida</button>
        </div>`);
      } else {
        pieces.push(`<button class="btn danger" data-host="end">Encerrar partida</button>`);
        pieces.push(`<button class="btn ghost" data-host="restart">Reiniciar do zero</button>`);
      }
    }
    box.innerHTML = pieces.join('');
  }

  function renderChat(room) {
    const log = $('chat-log');
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    log.innerHTML = room.chat.map((message) => {
      if (message.system) {
        return `<li class="system">${esc(message.text)}</li>`;
      }
      return `<li>
        <span class="who">${esc(message.name)}<span class="when">${minutesAgo(message.at)}</span></span>
        <span>${esc(message.text)}</span>
      </li>`;
    }).join('');
    if (atBottom) log.scrollTop = log.scrollHeight;
  }

  function playerName(room, id) {
    return room.players.find((player) => player.id === id)?.name || 'Jogador';
  }

  function seatsHtml(room, game) {
    const counts = game.counts || {};
    return room.players.map((player) => {
      const isTurn = game.turnId === player.id;
      const cards = game.kind === 'coringa'
        ? Array.from({ length: counts[player.id] || 0 }, () => '<span class="mini-card"></span>').join('')
        : '';
      const score = game.scores?.[player.id];
      return `<div class="seat ${isTurn ? 'turn' : ''} ${player.id === room.youId ? 'me' : ''}">
        <div class="seat-name">${esc(player.name)}${player.isHost ? ' 👑' : ''}</div>
        <div class="seat-sub">${cards ? `${counts[player.id] || 0} cartas` : ''}${score ? ` · ${score} pts` : ''}</div>
        <div class="mini-cards">${cards}</div>
      </div>`;
    }).join('');
  }

  function renderTable(room) {
    const table = $('table');
    const game = room.game;

    if (!game) {
      const modality = state.modalities.find((item) => item.key === room.settings.modality);
      table.innerHTML = `
        <div class="center" style="flex-direction:column;gap:14px">
          <h2 style="margin:0">${esc(modality?.label || room.settings.modality)}</h2>
          <p class="hint" style="max-width:460px">${esc(modality?.description || '')}</p>
          <p class="badge">${room.players.length}/${room.settings.maxPlayers} participantes · ${
            room.settings.turnSeconds ? `${room.settings.turnSeconds}s por jogada` : 'sem limite de tempo'
          }${room.settings.targetScore ? ` · meta ${room.settings.targetScore} pontos` : ''}</p>
          <p class="hint">Compartilhe o link e o código <strong>${esc(room.code)}</strong> para os amigos entrarem.</p>
          <div class="board-actions">
            <button class="btn small" data-copy-room>Copiar link de convite</button>
            <button class="btn small" data-share-room>Compartilhar</button>
          </div>
          <p class="hint">${room.isHost ? 'Você é o anfitrião. Inicie a partida quando todos estiverem na sala.' : 'Aguardando o anfitrião iniciar a partida.'}</p>
        </div>`;
      table.querySelector('[data-copy-room]')?.addEventListener('click', () => copyText(inviteLink(room.code), 'Link copiado.'));
      table.querySelector('[data-share-room]')?.addEventListener('click', () => $('btn-share').click());
      return;
    }

    if (game.kind === 'coringa') renderCoringa(table, room, game);
    else if (game.kind === 'vinteum') renderVinteum(table, room, game);
    else if (game.kind === 'truco') renderTruco(table, room, game);
    else if (game.kind === 'cacheta') renderCacheta(table, room, game);
    else if (game.kind === 'capote') renderCapote(table, room, game);
  }

  function renderCoringa(table, room, game) {
    const myTurn = game.turnId === room.youId;
    const over = game.phase !== 'playing';
    const who = game.turnId ? `Vez de ${playerName(room, game.turnId)}` : 'Rodada encerrada';
    const turnClass = myTurn ? 'mine' : '';

    const handHtml = game.hand.map((card) => {
      const playable = game.playable.includes(card.id) && myTurn && !over;
      return `<button class="card-btn ${playable ? 'playable' : ''}" data-card="${esc(card.id)}"
        data-color="${esc(card.color)}" ${playable ? '' : 'disabled'}>${cardFace(card)}</button>`;
    }).join('');

    const actions = [];
    if (!over && myTurn) {
      if (game.drawnCard) {
        actions.push('<button class="btn" data-act="passar">Passar a vez</button>');
      } else {
        actions.push(`<button class="btn primary" data-act="comprar">Comprar carta (${game.deckCount})</button>`);
      }
    }
    if (!over && !myTurn) actions.push(`<span class="hint">Aguarde sua vez.</span>`);

    const resultHtml = over ? `<div class="result">
        <h3>${game.phase === 'abandoned' ? 'Partida encerrada' : `${esc(playerName(room, game.winnerId))} venceu a rodada!`}</h3>
        <p class="hint">${game.phase === 'roundEnd' ? `+${game.roundPoints} pontos` : ''}</p>
        ${game.championId ? `<p class="winners">Campeão da partida: ${esc(playerName(room, game.championId))}</p>` : ''}
        <ul class="score-list">${room.players.map((player) => `
          <li><span>${esc(player.name)}</span><span class="${player.id === game.winnerId ? 'up' : ''}">${game.scores[player.id] || 0} pts</span></li>`).join('')}
        </ul>
      </div>` : '';

    table.innerHTML = `
      <div class="turn-bar">
        <span class="who ${turnClass}">${esc(who)}${myTurn ? ' — sua vez' : ''}</span>
        <span class="timer" id="timer">${game.deadline ? '…' : ''}</span>
      </div>
      ${resultHtml}
      <div class="seats">${seatsHtml(room, game)}</div>
      <div class="center">
        <div class="pile">
          <span class="pile-label">Mesa · cor ${esc(COLOR_LABEL[game.currentColor] || game.currentColor)}</span>
          ${cardFace(game.top, '')}
          ${game.pendingDraw > 0 ? `<span class="badge">+${game.pendingDraw} acumulado</span>` : ''}
        </div>
        <div class="pile">
          <span class="pile-label">Baralho</span>
          <div class="card back"></div>
          <span class="pile-label">${game.deckCount} cartas</span>
        </div>
      </div>
      <div class="board-actions">${actions.join('')}</div>
      <div>
        <div class="pile-label" style="margin-bottom:4px">Sua mão (${game.hand.length})</div>
        <div class="my-hand">${handHtml || '<p class="hint">Sua mão está vazia.</p>'}</div>
      </div>
      <ul class="log">${game.log.map((entry) => `<li>${esc(entry.text)}</li>`).join('')}</ul>`;

    table.querySelectorAll('[data-card]').forEach((button) => {
      button.addEventListener('click', () => {
        const cardId = button.dataset.card;
        if (button.dataset.color === 'preto') {
          state.pendingWild = cardId;
          $('color-modal').classList.remove('hidden');
        } else {
          socket.emit('game:action', { type: 'jogar', cardId });
        }
      });
    });

    table.querySelector('[data-act="comprar"]')?.addEventListener('click', () => {
      socket.emit('game:action', { type: 'comprar' });
    });
    table.querySelector('[data-act="passar"]')?.addEventListener('click', () => {
      socket.emit('game:action', { type: 'passar' });
    });
  }

  function renderVinteum(table, room, game) {
    const myTurn = game.turnId === room.youId;
    const over = game.phase !== 'jogando';
    const dealerTotal = game.dealerTotal === null ? '?' : game.dealerTotal;
    const myTotal = game.myTotal;
    const who = game.turnId ? `Vez de ${playerName(room, game.turnId)}` : 'Rodada encerrada';

    const actions = [];
    if (!over && myTurn) {
      actions.push('<button class="btn primary" data-act="pedir">Pedir carta</button>');
      actions.push('<button class="btn" data-act="parar">Parar</button>');
    }

    const results = over ? `<div class="result">
      <h3>Banca: ${game.dealerTotal}</h3>
      <ul class="score-list">${room.players.map((player) => {
        const result = game.results[player.id];
        const label = !result ? '—' : result.outcome === 'vitoria' ? 'venceu' : result.outcome === 'empate' ? 'empate' : result.outcome === 'estourou' ? 'estourou' : 'perdeu';
        return `<li><span>${esc(player.name)} · ${game.totals[player.id] ?? 0}</span>
          <span class="${result?.outcome === 'vitoria' ? 'up' : ''}">${esc(label)} · ${game.scores[player.id] || 0} pts</span></li>`;
      }).join('')}</ul>
      ${game.championId ? `<p class="winners">Campeão da partida: ${esc(playerName(room, game.championId))}</p>` : ''}
    </div>` : '';

    table.innerHTML = `
      <div class="turn-bar">
        <span class="who ${myTurn ? 'mine' : ''}">${esc(who)}${myTurn ? ' — sua vez' : ''}</span>
        <span class="timer" id="timer">${game.deadline ? '…' : ''}</span>
      </div>
      ${results}
      <div class="center" style="flex-direction:column">
        <div class="pile-label">Banca (${dealerTotal})</div>
        <div class="my-hand" style="padding:0">${game.dealer.map((card) => cardFace(card, 'small')).join('')}</div>
      </div>
      <div class="seats">${room.players.map((player) => `
        <div class="seat ${game.turnId === player.id ? 'turn' : ''} ${player.id === room.youId ? 'me' : ''}">
          <div class="seat-name">${esc(player.name)}${player.isHost ? ' 👑' : ''}</div>
          <div class="seat-sub">${game.totals[player.id] ?? 0} pontos${game.busted[player.id] ? ' · estourou' : game.standing[player.id] ? ' · parou' : ''}</div>
          <div class="mini-cards">${(game.hands[player.id] || []).map((card) => cardFace(card, 'small')).join('')}</div>
        </div>`).join('')}
      </div>
      <div class="board-actions">${actions.join('')}</div>
      <div>
        <div class="pile-label" style="margin-bottom:4px">Sua mão (${myTotal} pontos)</div>
        <div class="my-hand">${game.myHand.map((card) => cardFace(card)).join('') || '<p class="hint">Sem cartas.</p>'}</div>
      </div>
      <ul class="log">${game.log.map((entry) => `<li>${esc(entry.text)}</li>`).join('')}</ul>`;

    table.querySelector('[data-act="pedir"]')?.addEventListener('click', () => {
      socket.emit('game:action', { type: 'pedir' });
    });
    table.querySelector('[data-act="parar"]')?.addEventListener('click', () => {
      socket.emit('game:action', { type: 'parar' });
    });
  }

  /* ---------------- truco ---------------- */

  const TRUCO_CALLS = ['truco', 'seis', 'nove', 'doze'];

  function renderTruco(table, room, game) {
    const myTurn = game.turnId === room.youId;
    const over = game.over;
    const pendingForMe = game.pending && game.pending.against === room.youId;
    const myTeam = game.myTeam;
    const who = pendingForMe
      ? 'Responda o truco'
      : game.turnId ? `Vez de ${playerName(room, game.turnId)}` : 'Mão encerrada';

    const seats = room.players.map((player) => {
      const team = game.teams[player.id];
      return `<div class="seat ${game.turnId === player.id ? 'turn' : ''} ${player.id === room.youId ? 'me' : ''}">
        <div class="seat-name">${esc(player.name)}${team === myTeam ? ' 🟢' : ' 🔴'}</div>
        <div class="seat-sub">equipe ${team + 1} · ${game.tricks[team]} queda(s)</div>
        <div class="mini-cards">${Array.from({ length: game.counts[player.id] || 0 }, () => '<span class="mini-card"></span>').join('')}</div>
      </div>`;
    }).join('');

    const trick = (game.trick || []).map((play) => `<div class="pile">
        ${cardFace(play.card, 'small')}
        <span class="pile-label">${esc(playerName(room, play.playerId))}</span>
      </div>`).join('');

    const actions = [];
    if (pendingForMe) {
      actions.push(`<button class="btn primary" data-truco-act="aceitar">Aceitar (${game.pending.value} pontos)</button>`);
      actions.push('<button class="btn danger" data-truco-act="correr">Correr</button>');
    } else if (!over && myTurn) {
      const canCall = game.lastRaiser !== myTeam && game.betLevel < 4;
      actions.push(`<button class="btn" data-truco-act="truco" ${canCall ? '' : 'disabled'}>Pedir ${TRUCO_CALLS[game.betLevel] || 'truco'}</button>`);
      actions.push('<span class="hint">Clique numa carta para jogar.</span>');
    }

    const hand = game.hand.map((card) => {
      const playable = myTurn && !over && !game.pending;
      return `<button class="card-btn ${playable ? 'playable' : ''}" data-truco-card="${esc(card.id)}" ${playable ? '' : 'disabled'}>${cardFace(card, 'small')}</button>`;
    }).join('');

    const result = over ? `<div class="result">
        <h3>${game.phase === 'matchEnd'
          ? `Equipe ${(game.handWinnerTeam ?? 0) + 1} venceu a partida!`
          : game.phase === 'abandoned' ? 'Partida encerrada' : `Equipe ${(game.handWinnerTeam ?? 0) + 1} fez a mão`}</h3>
        <p class="hint">Placar: ${game.teamScores[0]} x ${game.teamScores[1]} · meta ${game.target} pontos</p>
      </div>` : '';

    table.innerHTML = `
      <div class="turn-bar">
        <span class="who ${myTurn || pendingForMe ? 'mine' : ''}">${esc(who)}</span>
        <span class="timer" id="timer">${game.deadline ? '…' : ''}</span>
      </div>
      ${result}
      <div class="seats">${seats}</div>
      <div class="center">
        <div class="pile">
          <span class="pile-label">Vira · manilha ${esc(game.manilha)}</span>
          ${cardFace(game.vira, 'small')}
        </div>
        <div class="pile">
          <span class="pile-label">Mão ${game.handNumber} vale ${game.bet}</span>
          <span class="badge">quedas ${game.tricks[0]} x ${game.tricks[1]}</span>
        </div>
        <div class="seats" style="gap:6px">${trick}</div>
      </div>
      <div class="board-actions">${actions.join('')}</div>
      <div>
        <div class="pile-label" style="margin-bottom:4px">Sua mão (${game.hand.length})</div>
        <div class="my-hand">${hand || '<p class="hint">Sem cartas.</p>'}</div>
      </div>
      <ul class="log">${game.log.map((entry) => `<li>${esc(entry.text)}</li>`).join('')}</ul>`;

    table.querySelectorAll('[data-truco-card]').forEach((button) => {
      button.addEventListener('click', () => {
        socket.emit('game:action', { type: 'carta', cardId: button.dataset.trucoCard });
      });
    });
    table.querySelectorAll('[data-truco-act]').forEach((button) => {
      button.addEventListener('click', () => {
        socket.emit('game:action', { type: button.dataset.trucoAct });
      });
    });
  }

  /* ---------------- cacheta ---------------- */

  const selection = new Set();

  function renderCacheta(table, room, game) {
    const myTurn = game.turnId === room.youId;
    const over = game.over;
    const phase = game.phase;
    const selected = game.hand.filter((card) => selection.has(card.id));
    const who = game.turnId ? `Vez de ${playerName(room, game.turnId)}` : 'Rodada encerrada';

    const seats = room.players.map((player) => {
      const melds = game.melds[player.id] || [];
      return `<div class="seat ${game.turnId === player.id ? 'turn' : ''} ${player.id === room.youId ? 'me' : ''}">
        <div class="seat-name">${esc(player.name)}${game.out[player.id] ? ' 💀' : ''}</div>
        <div class="seat-sub">${game.counts[player.id] || 0} cartas · ${game.lives[player.id] ?? 0} vidas</div>
        <div class="mini-cards">${Array.from({ length: game.counts[player.id] || 0 }, () => '<span class="mini-card"></span>').join('')}</div>
        <div class="pile-label" style="margin-top:4px">${melds.length} jogo(s) baixado(s)</div>
      </div>`;
    }).join('');

    const meldsHtml = room.players.map((player) => {
      const melds = game.melds[player.id] || [];
      if (!melds.length) return '';
      return `<div class="meld-row">
        <span class="pile-label">${esc(player.name)}</span>
        ${melds.map((meld) => `<span class="meld">${meld.map((card) => cardFace(card, 'small')).join('')}</span>`).join('')}
      </div>`;
    }).join('');

    const actions = [];
    if (!over && myTurn) {
      if (phase === 'comprar') {
        actions.push('<button class="btn primary" data-cacheta="monte">Comprar do monte</button>');
        if (game.top) {
          actions.push(`<button class="btn" data-cacheta="lixo">Pegar ${esc(game.top.value)}${esc(suitSymbol(game.top.naipe))} do lixo</button>`);
        }
      } else if (phase === 'descartar') {
        actions.push(`<button class="btn primary" data-cacheta="baixar" ${selected.length >= 3 ? '' : 'disabled'}>Baixar selecionadas (${selected.length})</button>`);
        actions.push(`<button class="btn" data-cacheta="descartar" ${selected.length === 1 ? '' : 'disabled'}>Descartar selecionada</button>`);
        actions.push('<span class="hint">Clique nas cartas para selecionar uma trinca ou sequência.</span>');
      }
    } else if (!over) {
      actions.push('<span class="hint">Aguarde sua vez.</span>');
    }

    const hand = game.hand.map((card) => {
      const picked = selection.has(card.id);
      const clickable = myTurn && !over && phase === 'descartar';
      return `<button class="card-btn ${picked ? 'picked' : ''}" data-cacheta-card="${esc(card.id)}" ${clickable ? '' : 'disabled'}>${cardFace(card)}</button>`;
    }).join('');

    const result = over ? `<div class="result">
        <h3>${game.championId ? `${esc(playerName(room, game.championId))} venceu a partida!` : `${esc(playerName(room, game.winnerId))} bateu!`}</h3>
        <ul class="score-list">${room.players.map((player) => `<li><span>${esc(player.name)}</span><span class="${player.id === game.winnerId ? 'up' : ''}">${game.lives[player.id] ?? 0} vidas</span></li>`).join('')}</ul>
      </div>` : '';

    table.innerHTML = `
      <div class="turn-bar">
        <span class="who ${myTurn ? 'mine' : ''}">${esc(who)}${myTurn ? ' — sua vez' : ''}</span>
        <span class="timer" id="timer">${game.deadline ? '…' : ''}</span>
      </div>
      ${result}
      <div class="seats">${seats}</div>
      <div class="center">
        <div class="pile">
          <span class="pile-label">Vira · curinga ${esc(game.curingaValue)} ${esc(game.curingaColor)}</span>
          ${cardFace(game.vira, 'small')}
        </div>
        <div class="pile">
          <span class="pile-label">Monte (${game.deckCount})</span>
          <div class="card back small"></div>
        </div>
        <div class="pile">
          <span class="pile-label">Lixo</span>
          ${game.top ? cardFace(game.top, 'small') : '<span class="hint">vazio</span>'}
        </div>
      </div>
      <div class="melds">${meldsHtml}</div>
      <div class="board-actions">${actions.join('')}</div>
      <div>
        <div class="pile-label" style="margin-bottom:4px">Sua mão (${game.hand.length})</div>
        <div class="my-hand">${hand || '<p class="hint">Sem cartas.</p>'}</div>
      </div>
      <ul class="log">${game.log.map((entry) => `<li>${esc(entry.text)}</li>`).join('')}</ul>`;

    table.querySelectorAll('[data-cacheta-card]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.dataset.cachetaCard;
        if (selection.has(id)) selection.delete(id);
        else selection.add(id);
        renderTable(room);
      });
    });

    table.querySelectorAll('[data-cacheta]').forEach((button) => {
      button.addEventListener('click', () => {
        const action = button.dataset.cacheta;
        if (action === 'monte' || action === 'lixo') {
          socket.emit('game:action', { type: 'comprar', from: action });
        } else if (action === 'baixar') {
          socket.emit('game:action', { type: 'baixar', cards: [...selection] });
        } else if (action === 'descartar') {
          socket.emit('game:action', { type: 'descartar', cardId: [...selection][0] });
        }
        selection.clear();
      });
    });
  }

  function suitSymbol(naipe) {
    return ({ espadas: '♠', copas: '♥', ouros: '♦', paus: '♣' })[naipe] || '';
  }

  /* ---------------- capote ---------------- */

  function renderCapote(table, room, game) {
    const myTurn = game.turnId === room.youId;
    const over = game.over;
    const bidding = game.phase === 'apostar';
    const who = game.turnId
      ? `${bidding ? 'Aposta de' : 'Vez de'} ${playerName(room, game.turnId)}`
      : 'Rodada encerrada';

    const seats = room.players.map((player) => {
      const doses = game.doses[player.id] ?? 0;
      const bid = game.bids ? game.bids[player.id] : null;
      return `<div class="seat ${game.turnId === player.id ? 'turn' : ''} ${player.id === room.youId ? 'me' : ''}">
        <div class="seat-name">${esc(player.name)}${game.out[player.id] ? ' 💀' : ''}</div>
        <div class="seat-sub">${doses}/${game.targetDoses} doses${typeof bid === 'number' ? ` · apostou ${bid}` : ''}</div>
        <div class="seat-sub">${game.tricksWon[player.id] || 0} vaza(s)</div>
      </div>`;
    }).join('');

    const trick = (game.trick || []).map((play) => `<div class="pile">
        ${cardFace(play.card, 'small')}
        <span class="pile-label">${esc(playerName(room, play.playerId))}</span>
      </div>`).join('');

    const actions = [];
    if (!over && myTurn && bidding) {
      for (let value = 0; value <= game.handSize; value += 1) {
        actions.push(`<button class="btn ${value === 0 ? '' : 'primary'}" data-apostar="${value}">Apostar ${value}</button>`);
      }
    }
    if (!over && myTurn && game.phase === 'jogar') {
      actions.push('<span class="hint">Clique numa carta para jogar. Sirva o naipe quando puder.</span>');
    }

    const hand = game.hand.map((card) => {
      const playable = myTurn && !over && game.phase === 'jogar';
      return `<button class="card-btn ${playable ? 'playable' : ''}" data-capote-card="${esc(card.id)}" ${playable ? '' : 'disabled'}>${cardFace(card)}</button>`;
    }).join('');

    const result = over ? `<div class="result">
        <h3>${game.championId ? `${esc(playerName(room, game.championId))} venceu o Capote!` : 'Rodada encerrada'}</h3>
        <ul class="score-list">${room.players.map((player) => `<li><span>${esc(player.name)}</span><span class="${game.out[player.id] ? 'down' : ''}">${game.doses[player.id] ?? 0} doses</span></li>`).join('')}</ul>
      </div>` : '';

    table.innerHTML = `
      <div class="turn-bar">
        <span class="who ${myTurn ? 'mine' : ''}">${esc(who)}${myTurn ? ' — sua vez' : ''}</span>
        <span class="timer" id="timer">${game.deadline ? '…' : ''}</span>
        <span class="badge">sua aposta: ${typeof game.myBid === 'number' ? game.myBid : '—'}</span>
      </div>
      ${result}
      <div class="seats">${seats}</div>
      <div class="center" style="min-height:120px">
        ${trick || '<span class="hint">Mesa vazia. ' + (bidding ? 'Faça sua aposta.' : 'Aguardando a primeira carta.') + '</span>'}
      </div>
      <div class="board-actions">${actions.join('')}</div>
      <div>
        <div class="pile-label" style="margin-bottom:4px">Sua mão (${game.hand.length})</div>
        <div class="my-hand">${hand || '<p class="hint">Sem cartas.</p>'}</div>
      </div>
      <ul class="log">${game.log.map((entry) => `<li>${esc(entry.text)}</li>`).join('')}</ul>`;

    table.querySelectorAll('[data-apostar]').forEach((button) => {
      button.addEventListener('click', () => {
        socket.emit('game:action', { type: 'apostar', value: Number(button.dataset.apostar) });
      });
    });
    table.querySelectorAll('[data-capote-card]').forEach((button) => {
      button.addEventListener('click', () => {
        socket.emit('game:action', { type: 'carta', cardId: button.dataset.capoteCard });
      });
    });
  }

  /* ---------------- modal de cor ---------------- */

  $('color-modal').addEventListener('click', (event) => {
    const button = event.target.closest('[data-color]');
    if (!button) return;
    const cardId = state.pendingWild;
    state.pendingWild = null;
    $('color-modal').classList.add('hidden');
    if (cardId) socket.emit('game:action', { type: 'jogar', cardId, color: button.dataset.color });
  });

  $('color-cancel').addEventListener('click', () => {
    state.pendingWild = null;
    $('color-modal').classList.add('hidden');
  });

  /* ---------------- relógio do turno ---------------- */

  setInterval(updateTimer, 400);

  function updateTimer() {
    const element = $('timer');
    const room = state.room;
    if (!element || !room?.game?.deadline) {
      if (element) element.textContent = '';
      return;
    }
    const remaining = Math.max(0, Math.round((room.game.deadline - (Date.now() + state.clockOffset)) / 1000));
    element.textContent = remaining > 0 ? `${remaining}s` : 'tempo esgotado';
  }

  /* ---------------- entrada por link ---------------- */

  const match = location.pathname.match(/^\/sala\/([A-Za-z0-9]+)/);
  if (match) {
    state.pendingJoin = match[1].toUpperCase();
    if (!state.me.name) {
      show('home');
      toast('Coloque seu nome e entre na sala. Código: ' + state.pendingJoin);
      $('code').value = state.pendingJoin;
      state.pendingJoin = null;
    } else {
      socket.emit('room:join', { code: state.pendingJoin, name: state.me.name });
      state.pendingJoin = null;
    }
  }

  show('home');
})();
