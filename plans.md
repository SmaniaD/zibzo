# Plano: Mexendo standalone (sem servidor)

Escrito em 26/11/2026, para fazer em 27/11 no Mac mini.

## Objetivo

Uma versão do editor (`colab/`) que:

- se instala a partir de um site estático (GitHub Pages), sem Node e sem terminal;
- funciona offline, instalada como app (PWA) no Mac, no iPad e no Android;
- mantém todas as funções, menos a colaboração pela internet ou pela rede local;
- tem uma **biblioteca interna de desenhos**, com salvar, abrir, renomear, duplicar e apagar dentro do próprio navegador ou app, além de GitHub, Dropbox e arquivo;
- deixa várias abas (ou janelas do app) editarem o mesmo desenho ao mesmo tempo, sincronizadas;
- salva no GitHub e no Dropbox automaticamente por uma aba só, e se essa aba fechar outra assume;
- continua com o mesmo código da versão colaborativa: o servidor (`server.mjs`) segue funcionando como hoje.

## O que já está pronto (não precisa mudar)

- **GitHub** (`public/github.js`): roda no navegador, com o token guardado no localStorage. A API do GitHub aceita chamadas de qualquer site.
- **Dropbox** (`public/dropbox.js`): também roda no navegador, com OAuth PKCE e sem segredo. A redirect URI é `location.origin + location.pathname`, e a App key é colada nos ajustes.
- **Exportações** (SVG, PDF, EPS, TikZ, PSfrag, PNG): já são feitas no navegador (`export.js`).
- **Fontes** (`public/fonts`) e **MathJax** (`public/vendor/mathjax`): já vêm junto com o editor, sem CDN.

O que o `server.mjs` faz e precisa de substituto: (1) entregar os arquivos, que passa para o GitHub Pages; (2) sincronizar as abas, que passa para o "hub local"; (3) gravar `data/<sala>.json`, que passa para o IndexedDB; (4) os links `/api/room/...`, que deixam de existir no standalone (os botões de exportar continuam).

## Arquitetura

### 1. Dois modos, um código

- `app.js` decide no início qual transporte usar:
  - **servidor**: o WebSocket atual (`net.connect()`), quando a página vem do `server.mjs`;
  - **local**: o hub no navegador, quando não há servidor (GitHub Pages, `?local`, ou quando `/ws` não existe).
- Detecção simples: o `server.mjs` injeta `window.MEXENDO_SERVER = true` (ou responde em `/ws`); o build estático não tem isso. Também dá para forçar com `?mode=local` ou `?mode=server`.
- O resto do `app.js` não sabe qual transporte está em uso: as mensagens são as mesmas (`hello`, `init`, `op`, `ack`, `sync`, `lorder`, `pres`).

### 2. Hub local (o "servidor" dentro do navegador)

- Novo arquivo `public/localhub.js`, com a lógica de sala que hoje está em `server.mjs` (`applyOp`, `cleanDoc`, `isLayerOp`, `lorder`, `sync` em op recusada). Essa lógica vira uma função compartilhada, usada tanto pelo `server.mjs` quanto pelo hub, para os dois modos não divergirem.
- Onde ele roda:
  - **SharedWorker** quando existir (Chrome e Edge no desktop, Safari 16+, Firefox). Uma instância por origem, compartilhada por todas as abas: é literalmente um servidor dentro do navegador.
  - Senão (Chrome no Android), **aba líder**: `navigator.locks.request('mexendo-hub:<sala>')`, e quem pega o lock vira o hub. As outras abas falam com ela por `BroadcastChannel('mexendo:<sala>')`. Quando a líder fecha, o lock passa sozinho para a próxima aba, que recarrega o documento do IndexedDB e assume.
- Persistência: IndexedDB (`mexendo` → store `drawings`), com gravação adiada de cerca de 700 ms, como `SAVE_DELAY` no servidor. Ao fechar a aba, grava o que estiver pendente (`pagehide`).
- Presença: os cursores das outras abas podem continuar aparecendo (útil para ver as duas janelas) ou ficar ocultos. A decidir.

### 3. Autosave no GitHub e no Dropbox por uma aba só

- No modo local, quem salva é o dono do lock `mexendo-cloud:<arquivo>` (Web Locks: o GitHub Pages é https, então funciona). Se a aba fecha ou trava, o lock passa para outra aba automaticamente.
- Os dois serviços usam o mesmo timer (`cloudKind`/`cloudApi` em `app.js`), então uma regra só cobre GitHub e Dropbox.
- As outras abas sabem do salvamento por `BroadcastChannel` (o ponto fica verde em todas).
- No modo servidor, vale a versão com lease em localStorage que está sendo feita na conversa "Salvar no GitHub por uma aba só", porque o http na rede local não tem Web Locks. Vale considerar usar a mesma camada nos dois modos: `navigator.locks` quando houver, e o lease quando não houver.
- A checagem de versão (sha / rev) continua como proteção entre navegadores e aparelhos diferentes.

### 4. Biblioteca interna de desenhos

- Painel "Drawings" (ou "Library"): uma lista com miniatura, nome, data da última edição e de onde veio (local, GitHub, Dropbox, arquivo).
- Ações: novo, abrir, renomear, duplicar, apagar (com lixeira por 30 dias), exportar `.json`/`.mexendo` e importar arquivo (arrastar e soltar também).
- Cada desenho é uma "sala" local: `?room=<id>` abre aquele desenho, e várias abas no mesmo `room` ficam sincronizadas.
- Miniatura: um SVG ou PNG pequeno gerado com `toSVG`, gravado junto quando o desenho é salvo.
- Ligação com a nuvem: o desenho guarda para onde ele salva (repositório e caminho no GitHub, ou caminho no Dropbox) e o último sha ou rev, para o autosave saber o destino.
- "Abrir do GitHub/Dropbox" baixa uma cópia para a biblioteca e mantém o vínculo.
- **Segurança dos dados**: chamar `navigator.storage.persist()` (para o navegador não apagar a biblioteca) e mostrar um aviso se não for concedido. O Safari apaga dados de sites que não foram instalados depois de 7 dias sem uso, então no iPad e no Mac é recomendado instalar como app. Botão "Backup": um `.zip` com todos os desenhos.

### 5. Offline (PWA)

- `public/manifest.webmanifest`: nome, ícones e `display: standalone`.
- `public/sw.js`: um service worker que guarda tudo na primeira visita (html, js, fontes, MathJax, cerca de 6 MB) e serve do cache depois. A versão do cache vem do commit, e há um aviso "nova versão, recarregar" quando o site muda.
- MathJax: hoje ele só é carregado quando alguém usa fórmula. No PWA ele entra no cache desde o início, para funcionar offline.
- Botão "Instalar" quando o navegador oferece (`beforeinstallprompt`). No iPad: Compartilhar → Adicionar à Tela de Início.

### 6. Publicação (GitHub Pages)

- Um workflow `.github/workflows/pages.yml` publica `colab/public/` (o conteúdo é estático, então não precisa de build). O Daniel ativa o Pages nas configurações do repositório.
- Endereço provável: `https://smaniad.github.io/moving/`.
- **Dropbox**: cadastrar `https://smaniad.github.io/moving/` (ou o endereço exato que a janela de ajustes mostrar) como Redirect URI no app do Dropbox. A App key continua a mesma, mas precisa ser colada de novo no site novo, porque o localStorage é por site. O "Connect with a code" continua como alternativa.
- **GitHub**: colar o token de novo no site novo. Sugestão: um token fine-grained só para o repositório das figuras.
- Cuidado: `smaniad.github.io` é a mesma origem para todos os repositórios com Pages do Daniel, e os tokens ficam no localStorage dessa origem. Se isso incomodar, dá para usar um domínio próprio.

## O que muda ou se perde no standalone

- Não há colaboração entre aparelhos ou pessoas (de propósito). Entre o Mac e o iPad a ponte passa a ser o GitHub ou o Dropbox.
- Não há links `/api/room/<nome>.pdf`. Exportar continua pelos botões.
- Os desenhos ficam no navegador (IndexedDB), e não em `data/*.json`. Uma ferramenta de import/export cobre a migração dos desenhos atuais (`data/main.json` etc.).
- O aviso "restart the server" (`S.stale`) vira o aviso de nova versão do service worker.

## Etapas (ordem sugerida)

1. **Separar a lógica de sala** do `server.mjs` num módulo compartilhado (`public/room.js`). O servidor passa a usá-lo, e os testes conferem que ele continua igual.
2. **Transporte local**: `localhub.js` (SharedWorker, com fallback para lock + BroadcastChannel) e IndexedDB, mais a troca de transporte no `app.js`. Testar 3 abas no mesmo desenho, fechar a líder no meio de uma edição, desfazer/refazer e camadas.
3. **Autosave por uma aba** com Web Locks (GitHub e Dropbox), integrado ao que vier da outra conversa.
4. **Biblioteca de desenhos**: painel, miniaturas, importar/exportar, lixeira, `storage.persist()` e backup.
5. **PWA**: manifest, service worker, ícones, instalação e aviso de versão nova.
6. **GitHub Pages**: workflow, testar no Chrome, no Safari, no iPad e offline (modo avião). Cadastrar a redirect URI do Dropbox.
7. **Documentação** no `colab/README.md`: como instalar e as diferenças entre os modos.

Estimativa: etapas 1–3 em cerca de 1 dia, e etapas 4–6 em mais 1 dia.

## Pendências antes de começar

- A mudança "autosave por uma aba só" está **sem commit no MacBook**. Para o Mac mini recebê-la, é preciso fazer commit e push no MacBook, e depois `git pull` no mini.
- Decidir: as outras abas mostram os cursores umas das outras no modo local?
- Decidir: nome e endereço do site (GitHub Pages padrão ou domínio próprio).
