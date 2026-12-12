# Publicar o Baralho Online

O jogo é um único serviço Node.js que serve o site e mantém as salas em tempo real (Socket.IO).
Basta publicar esse serviço e você recebe um link `https://...` que abre no navegador de qualquer
aparelho. O computador do anfitrião pode ficar desligado: quem manda no jogo é o servidor.

## Opções de hospedagem (preços de dezembro de 2026)

| Opção | Custo | Prós | Limitações |
|---|---|---|---|
| **Render — plano Free** (recomendado para começar) | R$ 0 | Sem cartão, HTTPS e WebSocket inclusos, deploy pelo GitHub | Dorme após 15 min sem tráfego; acorda em ~1 min e **perde as salas abertas**. 750 h/mês. 512 MB |
| **Render — instância paga** | US$ 7/mês (0,5 CPU, 512 MB) | Nunca dorme, salas continuam de pé | Custo mensal |
| **Fly.io — plano Free** | US$ 0 até US$ 5/mês de uso; a máquina `shared-cpu-1x 256 MB` custa ~US$ 2,19/mês | Máquina liga/desliga sozinha, região `gru` (São Paulo), resposta rápida | Pede cartão; acima de US$ 5 vira pagamento por uso |
| **Railway — Free** | US$ 1/mês de uso, depois do teste de 30 dias | Deploy fácil | Dorme após 5–10 min parado; US$ 1 acaba rápido |
| **VPS (Hetzner, DigitalOcean, Contabo)** | ~US$ 5/mês | Sempre ligado, controle total | Você cuida de sistema, TLS e atualizações |

**Sugestão:** comece no Render Free para testar com os amigos. Se o jogo pegar, suba para o Render
de US$ 7/mês (sempre ligado, sem perder sala) ou use o Fly.io com uma máquina de ~US$ 2,19/mês.
Free com "dormir" derruba partidas em andamento — avise o grupo.

Banco de dados: **não é necessário** para jogar. As salas vivem na memória do servidor (é o que
garante a velocidade e a privacidade das cartas). Se um dia quiser histórico de partidas, adicione
um Postgres (Render Free expira em 30 dias; Fly Postgres é pago) ou um Redis para várias instâncias.

## Passo 1 — colocar o código no GitHub

1. Crie um repositório vazio em github.com.
2. No seu computador, dentro da pasta do projeto:

```bash
git init
git add .
git commit -m "Baralho Online"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/baralho-online.git
git push -u origin main
```

O `.gitignore` já deixa `node_modules` de fora.

## Passo 2 — Render (caminho mais rápido)

1. Entre em render.com e crie a conta.
2. **New → Blueprint**, escolha o repositório. O `render.yaml` já vem pronto e cria o serviço.
   (Alternativa: **New → Web Service** → runtime Node → Build `npm install` → Start `node server/index.js`.)
3. Espere o deploy. O endereço sai como `https://baralho-online.onrender.com`.
4. Para domínio próprio (`meujogo.com`): **Settings → Custom Domains**, adicione o domínio e aponte
   o CNAME no seu provedor de DNS. O jogo usa o domínio atual automaticamente no link de convite.

## Passo 3 — Fly.io (alternativa barata, sempre ligado)

```bash
npm i -g flyctl
fly auth signup
fly launch --copy-config --now      # usa o fly.toml deste projeto
fly scale count 1 --region gru
```

O endereço sai como `https://baralho-online.fly.dev`.

## Passo 4 — Docker em qualquer servidor

```bash
docker build -t baralho .
docker run -d -p 3000:3000 --restart unless-stopped baralho
```

Coloque um Nginx ou Caddy na frente com HTTPS (Caddy resolve o certificado automático):

```
meujogo.com {
    reverse_proxy 127.0.0.1:3000
}
```

## Verificação depois de publicar

1. Abra o link no celular e no computador.
2. Crie uma sala e copie o link de convite.
3. Abra o link em outro aparelho: deve entrar direto na sala certa.
4. Deixe a partida começar e recarregue a página no meio: você volta para o mesmo lugar.

## Limites que vale saber

- Uma instância aguenta bem dezenas de salas simultâneas (o estado é leve, só listas de cartas).
- Não use `npm run dev` em produção: use `npm start`.
- O servidor guarda o estado em memória. Reinício do provedor = salas fechadas. Para partidas longas
  em torneio, use um plano que não durma.
- HTTPS é obrigatório para o botão "Compartilhar" do celular. Todos os provedores acima já dão HTTPS.
