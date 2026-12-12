# Baralho Online

Salão de jogos de baralho multiplayer no navegador. Um servidor Node.js entrega o site e controla
todas as partidas em tempo real com Socket.IO. Nenhum jogador instala nada: basta abrir o link.

## O que está pronto

- Salas públicas e privadas, com código de 6 letras e link de convite (`/sala/ABC123`).
- Anfitrião com controles: modalidade, regras, vagas, bots, remover jogador, iniciar, encerrar,
  reiniciar e passar rodada.
- Servidor autoritativo: distribui cartas, valida jogadas, calcula pontos e esconde as cartas.
- Realtime com Socket.IO (WebSocket com volta automática para polling).
- Reconexão com lugar reservado (tempo configurável, 15 s a 900 s) e sem jogador duplicado.
- Chat com histórico da sessão, identificação do remetente, silenciar e moderação do anfitrião.
- Interface responsiva para Windows, Linux, Android, iPhone e tablet.
- Dois jogos: **Coringa** (estilo uno) e **Vinte e Um** (banca automática).

## Rodar no computador (só para testar ou desenvolver)

```bash
npm install
npm start
```

Abra `http://127.0.0.1:3000`. Para testar com dois jogadores, abra uma janela anônima.

Variáveis:

- `PORT` — porta do servidor (padrão `3000`).
- `HOST` — endereço de escuta (padrão `0.0.0.0`).

## Publicar na internet

Veja `DEPLOY.md`: lá estão as opções de hospedagem, os custos e o passo a passo de cada uma.
O projeto já vem com `Dockerfile`, `render.yaml`, `fly.toml` e `.dockerignore`.

## Estrutura

```
server/index.js            servidor HTTP + Socket.IO, salas, anfitrião, chat, reconexão
server/games/coringa.js    regras e validação do Coringa
server/games/vinteum.js    regras e validação do Vinte e Um
public/index.html          telas (início, criar sala, sala)
public/app.js              cliente: envia ações e desenha o estado que o servidor manda
public/styles.css          estilo responsivo
```

## Segurança e privacidade

- O cliente nunca recebe a mão dos outros jogadores: cada socket recebe uma visão própria do estado.
- Toda ação é validada no servidor (vez, carta na mão, combinação, cor escolhida, aposta no turno).
- Jogada fora do turno ou ação inválida retorna erro e não muda o estado.
- O servidor não expõe o baralho restante nem dados internos (a visão só tem contagens públicas).

O estado das partidas fica na memória do servidor. Se o processo reiniciar (deploy, queda do
provedor), as salas abertas se perdem — as partidas em andamento precisam ser recriadas.
