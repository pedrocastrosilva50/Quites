# Como o Quites funciona por dentro

Um guia para ler o código sem precisar ler tudo.

## As pastas

| Pasta | O que tem | Comece por |
|---|---|---|
| `shared/` | Contas puras, sem tela e sem banco. O celular usa para a prévia e o servidor refaz antes de salvar | `money.ts`, `split.ts` |
| `server/` | API, permissões, banco, PDF e assistente | `ledger.ts` (dinheiro), `app.ts` (rotas) |
| `src/` | Telas e funcionamento sem internet | `main.tsx`, `data.ts` |
| `migrations/` | Tabelas do banco | `001_inicial.sql` |
| `tests/` | Testes de cálculo, API e interface | `calculos.test.ts` |

## Decisões e motivos

**Centavos inteiros.** `0.1 + 0.2` não dá `0.3` em ponto flutuante. Todo valor é um número inteiro de centavos. A função `allocate` divide e entrega os centavos que sobram, um a um, para quem teve a maior fração. Em empate, segue a ordem de entrada no grupo.

**Livro que só recebe linhas.** A tabela `ledger` guarda cada obrigação: quem deve, a quem, quanto e por quê. O próprio banco recusa alterar ou apagar uma linha. Editar uma despesa de R$ 100 para R$ 80 acrescenta uma linha de ajuste. A dívida é sempre a soma das linhas, e por isso dá para abrir e conferir.

**Dívidas nos dois sentidos.** O que A deve a B e o que B deve a A são somas separadas. Só um abatimento aprovado pelos dois reduz ambas.

**Pagou a mais depois de uma edição.** Se a despesa diminui depois do pagamento, o excedente vira uma linha de devolução no sentido contrário. O pagamento antigo não muda.

**Um por vez.** Cada escrita trava a linha do grupo no banco (`SELECT ... FOR UPDATE`). Dois toques ao mesmo tempo viram uma fila, e o segundo encontra o trabalho feito.

**Sem internet.** O lançamento vai para o IndexedDB do aparelho com um identificador próprio. Ao reconectar, o app envia. Se o mesmo identificador chegar duas vezes, o servidor devolve o lançamento que já existe. Edições, pagamentos e aprovações exigem conexão.

**Guia de instalação.** `src/install.tsx` identifica o aparelho e mostra o passo a passo uma vez. No Android, usa o aviso do navegador para instalar com um botão. No iPhone, que não permite isso, mostra o caminho. Como o iPhone guarda o app instalado separado do Safari, o app instalado pede primeiro o código pessoal, para ninguém virar duas pessoas sem querer.

**Excluir e arquivar.** Arquivar some só da lista de quem arquivou, e o grupo volta sozinho se surgir dívida. Excluir vale para todos: só um administrador pode, e só sem despesas ativas. O grupo fica 30 dias recuperável por administradores e por quem tem valor em aberto. Depois, `server/erase.ts` apaga de vez.

**Link de reconexão.** O administrador cria um link de uso único, que vence em 2 horas. Como ele entrega a conta de alguém, há três travas: a pessoa e os grupos dela são avisados; qualquer aparelho ainda conectado pode bloquear; e nas primeiras 24 horas a sessão nova só vê aquele grupo, sem mexer em Pix, código, comprovantes ou confirmações. A lista do que é permitido está em `allowedWhileLimited`, em `server/app.ts`.

**Compartilhar no Android.** O `share_target` do manifesto faz o Quites aparecer na lista de compartilhar. O arquivo fica no aparelho (`src/sw.js`) até a pessoa escolher a dívida.

**Movimento.** `src/motion.ts` concentra as transições, todas de até 250 ms. Quem pede menos movimento no aparelho não vê nenhuma.

**Atualizações.** Quando há versão nova, o app baixa em segundo plano e recarrega na próxima troca de tela, nunca no meio de um lançamento.

**Dois bancos, o mesmo SQL.** Em casa, o PGlite é um Postgres dentro do Node, sem instalação. Na publicação, um Postgres externo. Os anexos ficam no banco porque a hospedagem gratuita apaga arquivos do disco.

**Leitura de nota no aparelho.** O Tesseract roda no navegador. A foto não vai para nenhum serviço de terceiros. O valor lido é só sugestão.

**A IA não faz contas.** Ela devolve dados estruturados. O servidor confere: preço "pesquisado" precisa de um endereço que apareceu na pesquisa, e preço "informado" precisa ter sido escrito por alguém. Caso contrário, vira hipótese. `shared/estimate.ts` calcula os totais.

## Segurança

- O código pessoal tem 20 símbolos (cerca de 99 bits). O banco guarda só um HMAC dele. São 8 tentativas a cada 15 minutos por endereço.
- A sessão fica em cookie `HttpOnly`. O banco guarda só o hash.
- A chave Pix é criptografada (AES-256-GCM) e só aparece para quem tem valor em aberto com a pessoa.
- Um comprovante só abre para o devedor e o credor daquele pagamento. Para os demais, a resposta é a mesma de um arquivo que não existe.
- Quem sai do grupo só vê as despesas de que participou e ainda pode acertar as contas.

## Limites conhecidos

- Quem perder o código pessoal **e** todas as sessões depende de um administrador para criar um link de reconexão. Um administrador sozinho no grupo não tem a quem pedir.
- No link de reconexão, se a pessoa verdadeira não abrir nenhum aparelho antigo em 24 horas, quem entrou passa a ter a conta inteira. O aviso a todos os grupos dela é a defesa que resta.
- O Quites não sabe se um Pix caiu. Quem recebe confere no banco e confirma.
- O relatório em PDF usa a fonte Helvetica, que não desenha emojis.
- Limites por grupo: 60 pessoas e 80 MB de anexos. O plano gratuito da Neon tem 1 GB no total.
