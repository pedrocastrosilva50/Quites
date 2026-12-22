# Quites

App para dividir despesas entre amigos e acertar as contas: grupos por convite, Pix, comprovantes, abatimento com aprovação dos dois lados, planejamento de viagem e uso sem internet.

## 1. Rodar no seu computador

**O que fazer**

1. Instale o [Node.js](https://nodejs.org) 22 ou mais novo.
2. Abra o terminal (no Windows, o "Prompt de Comando") dentro desta pasta.
3. Rode:

```
npm install
npm start
```

4. Abra http://localhost:3000. Para parar, aperte `Ctrl+C`.

**Por quê:** `npm install` baixa as peças do projeto. `npm start` compila na primeira vez e liga o servidor. O banco de dados já vem junto e fica na pasta `data/`. Se você mudar o código, rode `npm run build` antes de `npm start`.

## 2. Testar em dois aparelhos

| Jeito | Comando | O que funciona |
|---|---|---|
| Mesmo Wi-Fi | nenhum: use o endereço "Outro aparelho na mesma rede" que aparece no terminal | Tudo, menos instalar o app, usar sem internet e receber avisos no aparelho |
| Link https temporário | em outro terminal: `cloudflared tunnel --url http://localhost:3000` | Tudo |

O segundo usa o [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), gratuito e sem conta (no Windows: `winget install Cloudflare.cloudflared`). O endereço some quando você fecha o terminal.

**Por quê:** os navegadores só liberam instalação, uso offline e avisos em endereços https (ou em `localhost`).

Roteiro de 5 minutos:

1. No aparelho A, entre com um nome, guarde o código pessoal e crie um grupo.
2. Copie o convite e abra no aparelho B. Entre com outro nome.
3. A lança R$ 400 e B lança R$ 200, os dois dividindo por dois. B passa a dever R$ 200, e A deve R$ 100.
4. Em **Acertos**, B toca em **Abater** e propõe. A aprova. Sobram R$ 100.
5. A cadastra o Pix em **Meu perfil**. B toca em **Pagar**, confere o QR Code e anexa uma imagem qualquer como comprovante. A confirma.
6. Coloque A em modo avião, lance uma despesa, feche e abra o app, e volte a conectar.

## 3. Publicar de graça

Usa a **Render** (roda o app) e a **Neon** (guarda os dados). Conferido em 22/12/2026: a Neon oferece 1 GB por projeto sem cartão e sem prazo; a Render gratuita adormece após 15 minutos sem uso e leva cerca de um minuto para acordar. Confira as condições antes de publicar.

1. Suba esta pasta para um repositório no GitHub.
2. Na [Neon](https://neon.com), crie um projeto e copie o endereço de conexão (começa com `postgresql://`).
3. Na [Render](https://render.com), escolha **New > Blueprint**, selecione o repositório e cole o endereço em `DATABASE_URL`. A Render lê o arquivo `render.yaml` e gera o `APP_SECRET`.
4. Abra o endereço `https://...onrender.com` em uma janela anônima e faça o roteiro acima.

Não use o Postgres gratuito da própria Render para dados de verdade: ele expira. Guarde uma cópia do `APP_SECRET`: se ele mudar, os códigos pessoais e as chaves Pix salvas deixam de funcionar.

Também há um `Dockerfile` para outros serviços. Todas as variáveis estão explicadas em `.env.example`.

## 4. Dados de demonstração

Com o app fechado:

```
npm run demo:criar     # cria um grupo fictício e mostra 4 códigos de acesso
npm run demo:limpar    # apaga só a demonstração
```

Para entrar, use "Já tenho um código". A limpeza só apaga pessoas e grupos marcados como demonstração. Se alguém real tiver entrado em um grupo de demonstração, ela para sem apagar nada. Na versão publicada, rode os mesmos comandos no seu computador com `DATABASE_URL` e `APP_SECRET` da publicação no arquivo `.env`.

## 5. Ativar o assistente com IA (opcional e pago)

Sem chave, o **simulador manual** funciona e o app avisa que a pesquisa está indisponível.

1. Crie uma chave em https://platform.claude.com e compre créditos. A API não tem camada gratuita e a compra mínima é de US$ 5.
2. Coloque `ANTHROPIC_API_KEY=...` no arquivo `.env` (ou nas variáveis da Render) e reinicie.

Custo conferido em 22/12/2026: `claude-sonnet-5-6` custa US$ 2 por milhão de tokens de entrada e US$ 10 de saída, e cada mil pesquisas custam US$ 10. Os limites de uso ficam em `ASSISTANT_PER_USER_DAY`, `ASSISTANT_PER_DAY` e `ASSISTANT_MAX_SEARCHES`. Defina também um limite de gasto no painel da Anthropic.

Vão para a IA: o primeiro nome dos membros, o planejamento e o que a pessoa escreve. Não vão: códigos pessoais, chaves Pix, comprovantes e dívidas.

## 6. Testes

```
npm test                          # cálculos e API
npx playwright install chromium   # só na primeira vez
npm run test:e2e                  # interface, com celular e computador simulados
```

Resultados e limites em [docs/TESTES.md](docs/TESTES.md). Como o código está organizado: [docs/COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md).
