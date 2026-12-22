# Testes

Executados em 22/12/2026, Node 22, Chromium. "Celular" é 390 x 844 com toque; "computador" é 1280 x 860. São aparelhos **simulados no navegador**, em sessões separadas. Nenhum teste foi feito em iPhone ou Android físico.

| Conjunto | Comando | Resultado |
|---|---|---|
| Cálculos e API, banco embutido | `npm test` | 61 de 61 |
| Cálculos e API, PostgreSQL 16 | `TEST_DATABASE_URL=postgres://... npm test` | 61 de 61 |
| Interface, build de produção | `npm run test:e2e` | 18 de 18 |

| Caso | Tipo | O que foi conferido |
|---|---|---|
| T01 | Real | 33,34 / 33,33 / 33,33 na prévia, no servidor, ao reabrir e no segundo aparelho |
| T02 | Real | 120 / 72 / 48; 110% recusado na tela e na API; valores; item de duas pessoas |
| T03 | Real | Pendente, recusa, invalidação, aprovação com 8 pedidos simultâneos e duplo toque; restam R$ 100 |
| T04 | Real | Saldo aberto até confirmar; recusa com motivo; reenvio; terceiro recebe 403; total intacto |
| T05 | Real | R$ 300 e R$ 75 por ocupante; ninguém de fora; conversão única |
| T06 | Real | 600 / 400 / 200; R$ 60 só para três pessoas |
| T07 | Real | Recuperação por código; 403 para o convidado na API; histórico preservado |
| T08 | Real | Navegador offline, página fechada e reaberta; uma despesa no servidor e no segundo aparelho; categoria desativada pede correção |
| T09 | Real, com notas fictícias geradas | Lê R$ 100 com subtotal e desconto; sinaliza conta que não fecha; não inventa valor em imagem ilegível; duplicata; conversão única |
| T10 | Simulador: real. IA: **simulada** | R$ 400 por pessoa; fixo e variável; dívidas intactas; falta de chave e de conexão. O conector foi testado contra um servidor falso com o formato da API |
| T11 | Real | QR lido da imagem da tela igual ao Copia e Cola; exemplo oficial do Banco Central reproduzido com CRC 1D3D; comprovante negado a terceiros; PDF conferido por leitura do texto |

Também passaram: acessibilidade automática (axe, WCAG 2.2 AA) em 14 telas, nos temas claro e escuro; ausência de rolagem lateral; teclado; rede local sem https; demonstração e limpeza; reinício do servidor sem perder sessão nem dados.

## Ainda sem validação

- **Guia de instalação em aparelhos reais:** testado com o navegador se passando por iPhone (Safari 17 e 26), Instagram no iPhone e Android. O botão Instalar foi testado com o aviso do Android simulado.
- **Claude de verdade e pesquisa na internet:** exigem chave paga. A qualidade das respostas e dos preços não foi avaliada.
- **Pagamento Pix em um banco:** o código segue o manual e o exemplo oficial, mas nenhum app de banco foi usado. Faça o primeiro teste com um valor pequeno.
- **Aviso no aparelho (push):** inscrição, envio e filtro testados com um serviço simulado. A entrega real precisa de https e de um aparelho.
- **Publicação na Render e na Neon:** os arquivos estão prontos, mas não foram executados nesses serviços.
- **Leitura de notas reais:** papel amassado, sombra e letra apagada devem reduzir o acerto. O valor é sempre editável.

## Erros encontrados e corrigidos durante os testes

1. Carro com ida e volta: "as mesmas pessoas na volta" se desmarcava sozinho e metade do custo sumia da divisão. A tela foi corrigida e o servidor agora recusa trecho sem ocupantes.
2. O sobrenome dos membros ia para a IA dentro da simulação. Agora só vai o primeiro nome.
3. O formulário de despesa não incluía quem entrou no grupo segundos antes.
4. As datas seguiam o idioma do navegador. Agora são sempre dd/mm/aaaa.
