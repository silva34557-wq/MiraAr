# MiraAR

Jogo de tiro em realidade aumentada usando a câmera do celular com salas multiplayer em tempo real (`Express + WebSocket /ws`), armas 3D em Three.js, mira óptica/luneta com zoom real e balística por distância.

## Requisitos

- **Node.js 22.18+** (o servidor `server.ts` executa TypeScript nativamente)
- **HTTPS** para acesso à câmera e aos sensores (`devicemotion` / `deviceorientation`) no celular

## Rodar localmente

```bash
npm install
npm run dev
```

Acesse `http://localhost:3000`.

### Testar no celular pela internet (Cloudflare Tunnel grátis)

```bash
cloudflared tunnel --url http://localhost:3000
```

Abra o link `https://...trycloudflare.com` nos celulares dos jogadores.

## Publicar grátis no Render (Web Service)

1. Suba este repositório para o **GitHub**.
2. Acesse [render.com](https://render.com) → **New +** → **Blueprint** (ou **Web Service**).
3. Conecte seu repositório. O arquivo `render.yaml` já configura:
   - **Runtime:** Node 22 (Plano **Free**)
   - **Build Command:** `npm install --include=dev && npm run build`
   - **Start Command:** `npm start`
   - **Health Check:** `/api/health`
   - **Env:** `NODE_ENV=production`
4. Clique em **Deploy**. Ao finalizar, envie **esse mesmo link HTTPS** para todos os jogadores na sala.

> **Nota:** No plano gratuito do Render, o servidor entra em repouso após ~15 min sem acessos (a primeira abertura leva ~30–50s para acordar). Como as salas ficam em memória no servidor, se ele reiniciar basta criar uma nova sala.

## Publicar no Koyeb / Railway

- **Build Command:** `npm install --include=dev && npm run build`
- **Start Command:** `npm start`
- **Variável:** `NODE_ENV=production`
- **Porta:** automática via `PORT`
