# Auditoria profunda e oportunidades de simplificação — TireFlow

Autor: Claude Code, 14/12/2026. Base: checkout `26045ca` (branch `feat/estorno-por-data`),
sem alterações de código. Estado vivo e pendências: [ESTADO_ATUAL.md](ESTADO_ATUAL.md).
Este relatório é **somente análise**: nada foi implementado, nenhum banco foi tocado.

## Método e grau de confiança

- Cinco revisões somente leitura em paralelo (fluxos WhatsApp; financeiro/banco;
  runtime/automação/performance; painel/segurança/scripts; testes), seguidas de
  **conferência pessoal no código** dos achados principais. Ferramentas: Grep/leitura,
  LSP TypeScript, Graphify (só como mapa; grafo é de 01/11), Context7 (Prisma).
- Medições seguras feitas: typecheck (3,5 s), suíte completa isolada (794/794, ~171 s),
  `prisma validate`, `npm ls`, tamanho de `node_modules` (429 MB) e verificação numérica
  exaustiva do preço a prazo (abaixo).
- Marcação: **[C]** comprovado no código; **[S]** suspeita que exige medição/teste;
  **[R]** hipótese levantada e **refutada** por verificação.
- Números de linha referem-se a `26045ca`. Nenhum ganho percentual foi estimado sem medição.

### Hipóteses refutadas (não fazer)

| Hipótese | Verificação | Conclusão |
| --- | --- | --- |
| `calculateCreditPrice` erra meio centavo por usar float (`productPricing.ts:5`) | Comparação exaustiva de todos os preços de R$ 0,00 a R$ 100.000,00 contra arredondamento exato *half-up* em inteiros: **0 divergências** | [R] Sem bug. Trocar por Decimal só por consistência estética, sem prioridade |
| `allocateCommissionCents` pode distribuir resto negativo (`commissionAllocation.ts:10-11`) | Soma de pisos ≤ soma exata ⇒ resto ≥ 0 para valores não negativos | [R] Sem bug com entradas válidas; vale só um teste de propriedade |
| Dependências mortas (`qrcode-terminal` etc.) | Todas usadas (`client.ts:2`, `pairing.ts:7`, `postinstall`) | [R] Nenhuma dependência a remover |

---

## 1. Melhorias rápidas — alto benefício, baixo risco

### R1 — Não repetir envio após *timeout* (relatórios duplicados ao chefe/grupo) [C]
- **Atual:** `sendPrivateMessageWithRetry` tenta de novo após `NotificationTimeoutError`
  para dono/chefe; só funcionários param no timeout (`notificationService.ts:319-334`,
  timeout 20 s em `:8`). Os agendadores só gravam "enviado" após sucesso
  (`dailyReportScheduler.ts:72-78`; PDF de estoque `:94-103`; mensal
  `monthlyReportScheduler.ts:158-173`, comissões `:195-203`) e rodam a cada 30 s.
- **Por quê:** timeout não prova falha. Com rede lenta ou PDF grande, cada tick reenvia
  o mesmo relatório/PDF: o chefe ou o grupo pode receber várias cópias. Agrava A14.
- **Proposta:** aplicar a todos a regra já usada para funcionários (sem retry após
  timeout) e, nos agendadores, tratar timeout como "incerto": gravar o estado e logar WARN.
- **Depois:** pior caso = uma entrega perdida e registrada, nunca N duplicatas
  (mesma política já aceita para dicas e funcionários).
- **Benefício:** fim de spam no grupo/chefe; menos CPU. **Complexidade:** baixa.
  **Risco:** baixo (perde-se o retry quando o timeout era falha real).
  **Dependências:** nenhuma. **Prioridade:** alta.
- **Testes:** `sendMessage` que nunca resolve ⇒ um único envio em vários ticks, estado gravado.

### R2 — Recuo (*backoff*) nos agendadores após falha [C]
- **Atual:** sem espera entre tentativas. Diário refaz `buildTodayReport` e loga ERROR a
  cada 30 s até a meia-noite (`dailyReportScheduler.ts:63-79`); estoque regera o PDF
  (`:94`); mensal fica "devido" o mês inteiro (`monthlyReportScheduler.ts:80-89`) e relê
  dois meses de movimentos com `include` a cada falha (`monthlyReportService.ts:193-197`).
- **Proposta:** em cada agendador, `failureCount/nextAttemptAt` em memória; espera
  `min(1 min·2ⁿ, 60 min)`; logar só a primeira falha e a recuperação.
- **Depois:** algumas tentativas por hora em vez de ~120; log limpo para o painel.
- **Complexidade:** baixa (as funções já recebem `now`). **Risco:** atraso ≤ 1 h após
  a recuperação. **Prioridade:** alta (fazer junto de R1).
- **Testes:** relógio injetado: falha → ticks ignorados → nova tentativa após o recuo.

### R3 — Escrita atômica dos arquivos de estado [C]
- **Atual:** `writeFile` direto em `dailyReportScheduler.ts:175-181`,
  `monthlyReportScheduler.ts:247-253`, `startupRecoveryGuard.ts:332`. Dicas, pendências,
  estoque e heartbeat já usam tmp+rename.
- **Por quê:** queda de energia durante a escrita ⇒ JSON truncado ⇒ estado lido como
  vazio ⇒ relatório inteiro reenviado (inclusive PDF mensal).
- **Proposta:** reutilizar o padrão tmp+rename existente. **Complexidade:** trivial.
  **Risco:** mínimo. **Prioridade:** alta. **Testes:** arquivo truncado na leitura.

### R4 — Texto fixo "Monteiro" nas pendências (errado no Congo) [C]
- **Evidência:** `pendingSaleFormatting.ts:35,87,97`. `saleFormatting.ts:449` já usa
  `env.branchName`. **Proposta:** usar a unidade configurada.
- **Benefício:** mensagens corretas nas duas unidades. **Complexidade/risco:** trivial.
  **Prioridade:** média-alta (afeta a operação do Congo). **Testes:** formatação com
  `BRANCH_NAME` de teste.

### R5 — Dicas de busca ensinam o formato legado [C]
- **Atual:** "Pesquise novamente: *pneu 175/70 R14*" (`saleCommand.ts:153`,
  `entryCommand.ts:121`, `adjustmentCommand.ts:95`, `priceCommand.ts:66`) e variantes
  (`locationCommand.ts:83`, `productPhotoCommand.ts:324`). Seguir a dica gera apenas o
  aviso de formato legado (`messageHandler.ts:197-201`).
- **Proposta:** uma constante única com "*175 70 14*". **Complexidade:** trivial.
  **Prioridade:** média. **Testes:** asserts de texto existentes ajustados.

### R6 — Item adicional da entrada promete o que não aceita [C]
- **Atual:** prompt compartilhado sugere "*bateria 60*, *camara*, *protetor*, *coberto*,
  *mt 17*" (`operationPrompts.ts:25-31`), mas a entrada só aceita medida de pneu
  (`entryCommand.ts:486-489`, `normalizeTireSize`). A venda usa
  `searchNonTireProductsForSale` (`saleCommand.ts:641`).
- **Proposta mínima (rápida):** prompt próprio da entrada só com pneus.
  **Completa (ver O3):** reutilizar a busca da venda. **Prioridade:** alta para notas
  de fornecedor com itens mistos.

### R7 — Prévia/PDF de comissão divergem do fechamento em vendas antigas [C]
- **Atual:** para vendas com `commissionPercent` nulo (anteriores à migration de 24/09):
  fechamento usa a taxa padrão por categoria (`financialService.ts:274-275`); prévia em
  texto e PDF usam `env.monthlyCommissionPercent` (`monthlyReportService.ts:453-456`,
  `pdf/monthlyPdfData.ts:76`), que vale **0 quando a variável não está definida**
  (`env.ts:207`) — e ela não está no `.env` local (conferido só pelo nome). Com 0,
  `getCommissionPercentForCategory` devolve 0 até para baterias (`commissionRates.ts:29`).
  `summarizeSellers` ainda soma em float (`monthlyReportService.ts:450-466`).
- **Proposta:** uma função única "taxa efetiva de uma venda gravada" em
  `commissionRates.ts`, usada pelos três; prévia reutiliza `allocateCommissionCents`.
- **Benefício:** prévia, PDF e fechamento mostram os mesmos centavos.
  **Complexidade:** baixa. **Risco:** prévias de meses antigos mudam de valor (correção).
  **Dependência:** confirmar se `MONTHLY_COMMISSION_PERCENT` está definido nas unidades.
  **Prioridade:** média-alta. **Testes:** taxa nula × categoria comum/bateria × variável
  ausente/definida ⇒ prévia == fechamento.

### R8 — Entrada: falha após o commit induz confirmação duplicada [C]
- **Atual:** `updateLastQueryProductLocation` roda após o commit dentro do mesmo `try`
  (`entryCommand.ts:724-733`); o `catch` diz "Nenhum item foi registrado" e volta para
  `awaiting_confirmation` (`:742`). Entrada não tem chave de operação
  (`entryService.ts:72-209`).
- **Por quê:** raro, mas um novo "confirmar" soma o estoque de novo.
- **Proposta:** tirar o pós-commit do `try` (mínimo). O padrão completo de chave já existe
  na venda (`saleService.ts:142-156`) — ver S7. **Complexidade:** baixa.
  **Prioridade:** média. **Testes:** exceção forçada após o commit ⇒ sem duplicação.

### R9 — Scripts que gravam no banco sem trava de manutenção [C]
- **Evidência:** `syncProductLocations.ts:204-216` (`--apply` sem
  `withDatabaseMaintenanceLock`), `importInnerTubes.ts:26`,
  `importTenInstallmentPrices.ts:41`, `seedProducts.ts` (sem `--apply`). Padrão correto
  já em `importTireFlaps.ts`.
- **Por quê:** rodar com o bot ativo mistura escritas concorrentes de dois processos.
- **Proposta:** envolver o `--apply` na trava existente. **Complexidade:** trivial.
  **Prioridade:** média. **Testes:** estender `inventoryMaintenance.integration.test.ts`.

### R10 — Pequenos defeitos visíveis [C]
| Item | Evidência | Correção |
| --- | --- | --- |
| Cadastro manda "escolha *4*", mas Cadastrar é 3 | `productRegistrationCommand.ts:78,122`; `menuCommand.ts:47-48` | Número correto |
| "voltar" no nome da nota é gravado como nome | `saleCommand.ts:1285-1295` (falta `isBackResponse`, presente em `:1312`) | Tratar "voltar" |
| Erro engolido sem detalhe | `monthlyReportScheduler.ts:127` (`catch {}`) | Passar o erro ao log (já sanitizado) |
| Releitura de disco a cada 30 s | `dailyReportScheduler.ts:88-93` não atualiza `lastStockSent` | Uma linha |
| Painel mostra horário UTC nos logs | `control/public/app.js:164` | Formatar local |
| Legenda do PDF de estoque sem fuso | `dailyReportScheduler.ts:96` (`toLocaleString` sem `timeZone`) | Usar formatação SP existente |

Todos triviais, risco mínimo, prioridade média-baixa; testes pontuais de texto/estado.

---

## 2. Simplificações para os funcionários

### O1 — Avisar quando a operação expirou [C]
- **Atual:** o roteador descarta sessões expiradas **em silêncio** antes dos handlers
  (`messageHandler.ts:155-157`, `operationSessionCoordinator.ts:95-110`). Um "confirmar"
  ou "1" depois de 12 min não recebe resposta (o roteador não tem resposta padrão,
  `messageHandler.ts:385-400`). As mensagens "⌛ OPERAÇÃO EXPIRADA" dos handlers
  (`saleCommand.ts:128,202`, `entryCommand.ts:97,153`, `adjustmentCommand.ts:73,131` e
  outros) ficam inalcançáveis.
- **Exemplo hoje:** funcionário monta a venda, atende um cliente, volta 15 min depois,
  envia "1" (confirmar) → silêncio; pode supor que registrou.
- **Depois:** "⌛ Operação expirada — nada foi registrado. Refaça a consulta." quando a
  mensagem for confirmação/cancelamento/voltar/número; comandos novos seguem normais.
  Remove o código de expiração duplicado nos handlers.
- **Benefício:** elimina a dúvida "gravou ou não?". **Complexidade:** baixa.
  **Risco:** baixo (não responder a conversas comuns do grupo). **Prioridade:** alta.
- **Testes:** confirmação após expirar recebe aviso; comando novo após expirar funciona;
  texto livre qualquer continua sem resposta.

### O2 — Atalhos "pneu …" e "0 …" não podem atropelar a conversa em andamento [C]
- **Atual:** as checagens de `isPneuCommand`/`isZeroStockCommand` vêm antes das conversas
  (`messageHandler.ts:196-205`). `isPneuCommand` aceita qualquer texto iniciado por
  "pneu " (`pneuCommand.ts:94-97`): um motivo de ajuste "pneu com avaria", um fornecedor
  ou nome de produto vira aviso de formato legado. "0 bateria 60" no meio de uma venda
  chama `clearAllOperationSessions` (`menuCommand.ts:105`, `batteryCommand.ts:124`) e
  descarta a venda sem aviso; a trava "operação em andamento" (`:207`) só roda depois.
- **Proposta:** aplicar esses atalhos só quando não houver operação ativa (ou movê-los
  para depois dos handlers de conversa).
- **Depois:** motivo "pneu furado" aceito; "0 175 70 14" durante a venda responde
  "operação em andamento — confirme ou cancele".
- **Complexidade:** baixa. **Risco:** médio (ordem do roteador; exige testes de rota).
  **Prioridade:** alta.

### O3 — Entrada de mercadoria com menos mensagens [C]
- **Hoje (~8 mensagens por item):** `entrada 1` → quantidade → nº da nota → fornecedor →
  [local, sempre perguntado: `entryCommand.ts:335-354`] → "Alterar preço? 1/2" →
  "Adicionar mais? 1/2" → confirmação.
- **Depois:** `entrada 1 4` (quantidade no comando, como já ocorre em `venda 1 2`);
  local sugerido "📍 Atual: W3 — *ok* mantém" (o cadastro já oferece pular,
  `productRegistrationCommand.ts:361`); preço "Atual R$ X — digite o novo ou *manter*"
  (elimina o 1/2); confirmação com "3 ➕ adicionar item" (elimina "Adicionar mais?");
  item adicional aceita bateria/câmara/etc. (R6); "cadastro" reaproveita a medida já
  pesquisada (`productRegistrationCommand.ts:97-111`).
- **Benefício:** 3–4 mensagens a menos por item, mantendo nota, fornecedor e confirmação.
- **Complexidade:** média. **Risco:** médio (fluxo de 825 linhas, bem testado).
  **Dependência:** não mexer na numeração de locais (decisão pendente).
  **Prioridade:** média. **Testes:** caminhos novos + regressão dos atuais.

### O4 — Atalhos que hoje falham sem aviso [C]
- "venda 1" sem quantidade é ignorado (regex `saleCommand.ts:117`, sem resposta padrão).
  **Depois:** pergunta "Quantos?" (padrão já existe em `productActionCommand.ts:233-247`).
- "1 2" na lista de produtos vira busca da medida "1/2" (`normalizeTireSize.ts:86`) e
  limpa as sessões (`pneuCommand.ts:172`). **Depois:** "N Q" na lista = "venda N Q".
- "preco 1 450" direto para a confirmação; a confirmação de preço passa a mostrar o 10X
  que será recalculado [S] (`priceService.ts:48-49`).
- **Complexidade:** baixa. **Prioridade:** média.

### O5 — Uniformizar o vocabulário das conversas [C]
- **Atual:** "0" cancela em uns fluxos e volta em outros (`adjustmentCommand.ts:142` ×
  `saleCommand.ts:220,487`); "voltar" cancela tudo só no estorno
  (`reversalConversation.ts:19`); financeiro/estorno pedem "*confirmar*" escrito
  enquanto os demais mostram 1/2/0; 5 textos de cancelamento e 5 de expiração; a trava
  de operação em andamento tem 2 regex e 4 textos (`operationSessionCoordinator.ts:112-121`,
  `messageHandler.ts:208`, `saleCommand.ts:134`, `adjustmentCommand.ts:160`,
  `productRegistrationCommand.ts:166`). O menu de ações muda de número conforme a unidade
  (opção "Nome" 7 ou 8, `productActionCommand.ts:84-109`).
- **Proposta:** regra única: 1 confirma, 2 corrige, 0 cancela, "voltar" volta um passo;
  textos únicos de cancelado/expirado/em andamento em `operationResponse`.
- **Benefício:** menos treinamento e menos erro, igual nas duas unidades.
  **Complexidade:** média (muitos textos/testes). **Risco:** médio. **Prioridade:** média.

### O6 — Reserva: "voltaram ao estoque" grava sem confirmação [C]
- **Atual:** opção 3 da pendência repõe o estoque direto (`pendingSaleCommand.ts:121-145`),
  ao lado das opções 1 e 2. É a única mutação sem confirmação.
- **Proposta:** confirmação padrão. Acrescenta um passo, mas evita reposição indevida por
  toque errado. **Complexidade:** baixa. **Prioridade:** média.

### O7 — Outras reduções de etapas [C]
| Fluxo | Hoje | Depois |
| --- | --- | --- |
| Ajuste | motivo sempre digitado | motivos rápidos numerados + texto livre (motivo continua obrigatório) |
| Estorno | sempre pergunta itens | venda com um item pula a escolha |
| Relatório de estoque/menu 6 | pede "1 Gerar PDF" mesmo sendo leitura (`monthlyInventoryReportCommand.ts:54,65-67`) | gera direto pelo comando explícito |
| Local | só aceita número (`locationCommand.ts:168`) | aceitar também o nome digitado ("W3"); **depende da decisão sobre a numeração** |

Complexidade baixa cada; prioridade baixa-média.

**Manter como está:** confirmações de venda, estorno, ajuste e fechamento; exigência de
comprovante por meio de pagamento; perguntas de "recebido?" e motivo no estorno.

---

## 3. Simplificações do código e da arquitetura

### C1 — Stores de sessão quase idênticos [C]
- **Atual:** 13 stores; `locationSessionStore.ts` e `priceSessionStore.ts` iguais linha a
  linha; o coordenador repete a lista 3 vezes (`operationSessionCoordinator.ts:62-110`).
- **Proposta:** uma fábrica `createSessionStore<T>()` e um registro único iterado pelo
  coordenador, preservando as variações reais (TTL absoluto de `addPhotoSessionStore.ts:25`,
  `expiresAt` de ação/menu). Remove a manutenção manual da lista (esquecer um store novo
  hoje quebra cancelamento/expiração).
- **Complexidade:** média. **Risco:** médio. **Prioridade:** média (fazer junto de O1).
- **Testes:** cancelamento e expiração para cada tipo de sessão.

### C2 — Duplicações pequenas e diretas [C]
| Duplicação | Evidência | Unificar em |
| --- | --- | --- |
| Nome do contato (7×) | `saleCommand.ts:1670`, `entryCommand.ts:818`, `adjustmentCommand.ts:832`, `priceCommand.ts:300`, `productRegistrationCommand.ts:669`, `pendingSaleCommand.ts:205`, `saleCommand.ts:609-615` | `messageContext.ts` |
| Publicação de resultado de consulta (7×) | `pneuCommand.ts:171-240`, `batteryCommand.ts:77-143`, `innerTubeCommand.ts:29-45`, `motorcycleTireCommand.ts:74-110`, `menuCommand.ts:206-239`, coberto, protetor | uma função |
| Nº de nota | `saleParsers.ts:20-32` = `entrySessionHelpers.ts` | um parser |
| "Voltar ao preparado" | `saleCommand.ts:1635-1668` ≈ `entryCommand.ts:785-816` | helper comum |
| Categorias sem transferência | `adjustmentCommand.ts:64` e `:200` | constante |
| Aviso ao dono por `.replace` do título | `adjustmentCommand.ts:794,826` | formatador próprio |
| `parseCsvLine` (4×), `normalizeKey` (5×), `parseMoney` (4×) nos scripts | `seedProducts.ts:45`, `syncProductCatalog.ts:51`, `syncProductLocations.ts:24`, `syncProductStocks.ts:25` | `src/database/csv.ts` com a versão **estrita** do Catalog (as outras aceitam CSV quebrado em silêncio) |

Complexidade baixa; risco baixo; reduz pontos de divergência futura. Prioridade média-baixa,
de preferência quando o arquivo for tocado por outra tarefa.

### C3 — `saleCommand.ts` (1.677 linhas) [C]
- `handleConfirmationStep` com ~230 linhas mistura voltar, pendência e venda
  (`saleCommand.ts:1342-1573`); cadeia de `if` por passo (`:198-350`); ramo redundante
  (`:1156-1161`). **Proposta:** extrair apenas o registro de pendência para handler próprio
  quando houver tarefa nessa área. **Não** dividir o arquivo só por tamanho.
  **Prioridade:** baixa.

### C4 — Código morto e resíduos [C]
- Pagamento por transferência desativado (`TRANSFER_PAYMENT_ENABLED=false`,
  `saleParsers.ts:5`) com ramos em `saleCommand.ts:461-477,1242-1262,1368-1376` e
  `formatTransferLines`: remover **só com decisão do usuário** (pode ser reativado).
- `EntrySession.invoiceName` nunca preenchido (`entryCommand.ts:718`, `entryFormatting.ts:198-250`).
- Verificações de expiração nos handlers (inalcançáveis, ver O1).
- `graphify-out/` (grafo e caches, ~8 MB) está **versionado** no Git e desatualizado;
  é baixado pelos servidores em cada atualização. Proposta: ignorar no Git (decisão do usuário).

### C5 — Regra única para "erro desconhecido ao gravar" [C]
- **Atual:** venda/entrada/nome mantêm a confirmação; preço/ajuste/local/pendência
  descartam (`priceCommand.ts:216`, `adjustmentCommand.ts:496`, `locationCommand.ts:248`,
  `saleCommand.ts:1479`). **Proposta:** documentar e aplicar: manter a confirmação só onde
  repetir é seguro (idempotência ou checagem otimista). Liga-se a R8 e S7.

### C6 — Dois caminhos de atualização do servidor [C]
- `scripts/update-server.ps1` não verifica a branch, migra antes de gerar/compilar, não
  respeita o marcador `control-update-pending.json` e não grava `control-update-completed.json`.
  O painel faz generate → build → migrate → check:runtime (`applyUpdate.ts:115-124`).
  `scripts/install-control-startup.ps1` tem pasta/branch/commit fixos e registra o painel
  como Tarefa Agendada, contrariando `CONTROL.md` (serviço NSSM).
- **Proposta:** o script recusa rodar com marcador presente e segue a ordem do painel, ou
  vira "somente emergência"; mover o instalador antigo para `scripts/legacy/` (mover, não apagar).
- **Complexidade:** baixa. **Prioridade:** média.

### C7 — Scripts de importação de uso único [C]
- `importInnerTubes`, `importTenInstallmentPrices` (sem script npm), `importTireFlaps`,
  `importMotorcycleTires`, `importRetreadedTires` apontam para arquivos datados do Congo;
  `clearLocationStock` foi pontual (A15). **Proposta:** mover para `src/database/legacy/`
  mantendo testes; deixar ativos `sync:*`, `restore:location-stock`, `backup`, `restore`.
  Antes, confirmar se `seedProducts` ainda é necessário para instalar unidade nova.
  **Prioridade:** baixa.

---

## 4. Performance e consumo de recursos

**Gargalos comprovados** (crescem com o uso, mas nenhum foi medido como lento hoje):

### P1 — "mais vendidos" carrega todo o histórico de vendas e ignora estornos [C]
- `buildBestSellersReport` → `findByType(SALE)` sem limite, com `include product+user`
  (`reportService.ts:110-112`, `movementRepository.ts:59-70`), agregado em JS; nada consulta
  `SaleReversalItem`. **Proposta:** `groupBy` por produto no banco, com janela de tempo,
  descontando estornos; buscar só os 10 produtos. **Benefício:** memória e latência
  constantes; ranking correto. **Complexidade:** baixa-média. **Prioridade:** média.
  **Testes:** saída antiga × nova na mesma fixture; venda estornada sai do ranking.

### P2 — Logger faz E/S síncrona com `stat` por linha [C]
- `existsSync` + `statSync` em laço + `appendFileSync` a cada linha (`logger.ts:55-64,88`);
  chave de data em UTC (`:19`, arquivo vira às 21:00 de Brasília); retenção só por dias.
- **Proposta:** manter escrita síncrona (protege contra perda), guardar caminho/tamanho em
  memória, chave de data em São Paulo. **Complexidade:** baixa. **Prioridade:** média-baixa.

### P3 — Retentativas sem recuo (R2) são o maior desperdício de CPU/consultas comprovado.

### P4 — Atualização pelo painel sempre roda `npm ci` [C]
- `applyUpdate.ts:116` reinstala tudo (~429 MB) mesmo quando `package-lock.json` e os
  patches não mudaram entre os commits. É o passo mais lento e o que mais depende de rede.
- **Proposta:** pular `npm ci` quando `git diff --quiet <atual> <novo> -- package-lock.json
  package.json patches*` (os patches e o `postinstall` continuam aplicados). Reduz tempo e
  o principal ponto de falha da atualização (ver S2). **Complexidade:** baixa.
  **Risco:** baixo (comparar exatamente os arquivos que afetam `node_modules`).
  **Prioridade:** média-alta.

**Suspeitas que exigem medição antes de agir:**

| Item | Evidência | Como medir | Agir só se |
| --- | --- | --- | --- |
| RAM dominada pelo Chrome | `client.ts:440-450` | `process.memoryUsage()` no log `[HEALTH]` (`healthService.ts:196`) + soma de `chrome.exe` 1×/dia por uma semana | crescimento contínuo |
| PDF bloqueia o atendimento | PDFKit síncrono; fontes registradas a cada build (`pdf/reportDocument.ts:45-60`) | cronometrar geração; `monitorEventLoopDelay` no `[HEALTH]` | segundos de bloqueio |
| Índice `movements(type, createdAt)` ausente | consultas por tipo+período (`financialService.ts:268`, `:70`, `findByType`) | `EXPLAIN QUERY PLAN` numa cópia | plano com varredura cara |
| Índices sem uso | `products(reference)` coberto pelo único; `movements(invoiceNumber)`, `sale_reversals(saleGroupCode)` sem consulta | — | remover é opcional, ganho pequeno |
| `integrity_check` completo a cada startup | `startupService.ts:20` | tempo entre logs de startup | startup lento → `quick_check` |
| Crescimento de `wwebjs_auth`/`.wwebjs_cache` | `client.ts:426` (cache relativo ao cwd) | tamanho mensal | crescimento relevante |
| Backlog offline processado ao reconectar | sem filtro por `message.timestamp` (`messageHandler.ts:110-144`) | consultas com bot parado | comandos velhos executados |

**Já adequado:** polling de 30 s nos agendadores (custo desprezível, resiste a mudança de
relógio/hibernação); deduplicação limitada (5000 IDs/10 min); stores com TTL.

---

## 5. Automação determinística (sem IA)

### AU1 — Conferência diária de consistência do estoque [nova, base [C]]
- **Base:** cada `Movement` guarda `previousStock`/`newStock` (`schema.prisma:98-99`).
  Mudanças feitas fora do fluxo (ex.: `syncProductStocks.ts:225-232` altera `stock` sem
  movimento; edição manual) deixam `product.stock` diferente do `newStock` do último movimento.
- **Proposta:** no relatório diário ao dono, uma linha "⚠️ N produtos com saldo divergente
  do último movimento" (consulta única; sem nova notificação, sem novo serviço).
- **Benefício:** detecta automaticamente alterações fora do sistema. **Complexidade:** baixa.
  **Risco:** falso positivo em produtos sem movimento (ignorar esses). **Prioridade:** média.

### AU2 — Reposição sugerida pelo ritmo de vendas [nova]
- **Atual:** "baixo estoque" compara com o mínimo fixo do cadastro.
- **Proposta:** no mesmo relatório "baixo", acrescentar "cobertura ≈ X dias" = saldo ÷ média
  de vendas dos últimos 30 dias (já armazenadas). Só ordenação e um número; sem previsão
  estatística. **Complexidade:** baixa. **Prioridade:** baixa-média.

### AU3 — Sinais de movimentação incomum no diário do dono [nova]
- Regras fixas sobre dados já gravados: retiradas por ajuste acima de N unidades, ajustes
  repetidos no mesmo produto no dia, estornos do dia, vendas com desconto acima de X%.
  Uma seção curta no relatório diário existente, sem alertas avulsos.
- **Complexidade:** baixa-média. **Dependência:** limites definidos pelo usuário.
  **Prioridade:** baixa-média.

### AU4 — Recuperação automática já proposta em outras seções
- Estado real de conexão e reinício em queda do Chrome (S1); lembretes de pendência com
  janela de recuperação (S6); retorno automático de atualização que falhou antes de migrar (S2).

### AU5 — Menos notificações repetitivas
- R1/R2 eliminam repetições; consolidar avisos ao dono no diário (AU1/AU3) em vez de
  mensagens avulsas. Não criar novos canais.

---

## 6. Segurança e confiabilidade

### S1 — "Conectado" não reflete queda de internet nem do Chrome [C]
- `whatsappReady` só muda em `qr`/`auth_failure`/`disconnected` (`client.ts:459-501`);
  `change_state` só é logado (`:503-505`); saúde/heartbeat publicam esse booleano
  (`healthService.ts:157,186`); produção só encerra em `disconnected` (`index.ts:94-98`).
- **Por quê:** sem internet ou com Chrome travado, painel e `status` mostram "conectado",
  nada reinicia e os envios batem em timeout (agrava R1/R2).
- **Proposta:** registrar o estado do socket; conectado = pronto **e** `CONNECTED`; em
  produção, encerrar se o navegador cair (NSSM + `startupRecoveryGuard` reiniciam);
  agendadores pulam o tick quando desconectados.
- **Complexidade:** baixa-média. **Risco:** médio (oscilação no startup; o guard limita
  laços). **Medição pendente [S]:** se o SDK já emite `disconnected` quando o Chrome cai.
  **Prioridade:** média-alta.

### S2 — Atualização que falha deixa o bot parado até intervenção técnica [C]
- Depois do `merge` (`applyUpdate.ts:106-107`), falha em `npm ci`/generate/build
  (`:115-120`) mantém o marcador e o serviço parado (`:151`). Como `npm ci` apaga
  `node_modules` antes de instalar, nem a versão antiga roda.
- **Proposta:** se a falha ocorrer **antes** de "migrar", voltar ao commit anterior
  (`git reset --hard <current>` registrado no marcador), reinstalar/compilar, apagar o
  marcador e religar; falha no rollback ou após o migrate mantém o comportamento atual.
  Combinar com P4 (pular `npm ci` sem mudança de dependências) reduz muito a chance.
- **Complexidade:** média. **Risco:** médio. **Prioridade:** alta (falha de rede deixa a
  loja sem bot). **Testes:** `controlApplyUpdate.test.ts`: falha no build → rollback e
  religa; falha no rollback → marcador mantido; falha no migrate → sem rollback.
- Relacionado: `npm` sem timeout (`timeout 0`) pode prender o painel; usar limite
  generoso exceto no migrate.

### S3 — "relatorio comissoes" visível a qualquer membro do grupo [C]
- `monthlyCommissionReportCommand.ts:34-44,194-196` não exige ADMIN e responde no grupo;
  `financeiro`/estorno exigem (`financialService.ts:19-25`). `ARQUITETURA.md` lista o
  comando como coletivo. **Decisão do usuário:** se não for intencional, aplicar
  `assertFinancialAdministrator` como em `menuCommand.ts:132`. **Complexidade:** trivial.

### S4 — Sidecars SQLite versionados [C, pendência já registrada]
- `prisma/dev.db-shm` e `dev.db-wal` estão no Git apesar do ignore. Não foram abertos.
  WAL pode conter dados. **Proposta:** `git rm --cached` + commit autorizado; avaliar se o
  histórico precisa de limpeza. **Prioridade:** média.

### S5 — Fuso horário misto (A17) [C]
- Relógio do processo: `reportService.ts:215-223`, `dailyReportScheduler.ts:152-162`,
  `monthlyReportScheduler.ts:80-89`, `monthlyReportService.ts:286-292,641-659`,
  `monthlyInventoryReportCommand.ts:303-409`, `monthlyCommissionReportCommand.ts:228-238`,
  `backup.ts:28-31`. São Paulo explícito: financeiro, estorno por data, pendências, dicas,
  comissões, PDFs. Logger em UTC. A suíte fixa `TZ=America/Sao_Paulo` (`run-tests.cjs:59`),
  por isso não detecta.
- **Alternativas:** (a) fixar `TZ=America/Sao_Paulo` no serviço NSSM e logar o fuso no
  startup — rápido, sem código de negócio, mas depende de configuração por servidor;
  (b) um `getSaoPauloDayRange` único em `financialPeriod.ts` usado por todos — correto
  independentemente do servidor. **Recomendação:** (a) agora como proteção, (b) como
  correção definitiva, com testes em `TZ=UTC`. Confirmar antes o fuso real dos servidores.

### S6 — Lembretes de pendência só no minuto exato [C]
- `pendingSaleReminderScheduler.ts:298-311` (e dicas `dailyTipsScheduler.ts:223-224`).
  Reinício às 09:00/16:00 perde o lembrete do dia. **Proposta:** janela "≥ horário e
  < horário + 2 h"; as chaves persistidas já evitam repetição. **Complexidade:** baixa.

### S7 — Reserva (pendência) sem chave de operação [C/S]
- `pendingSaleService.ts:80` cria a pendência sem `operationId`; venda já tem chave
  (`saleService.ts:142-156`). Após timeout incerto, o funcionário pode refazer a reserva e
  baixar o estoque duas vezes. **Proposta:** mesma chave determinística da venda.
  **Prioridade:** média. **Testes:** repetição com a mesma chave não duplica.

### S8 — Alterações de estoque sem trilha [C]
- `syncProductStocks.ts:225-232` muda `stock` sem `Movement` e sem considerar reservas
  abertas; importadores de preço não registram `PRICE_CHANGE`. **Proposta:** registrar
  ADJUSTMENT "Sincronização" e avisar se houver pendências abertas. **Prioridade:** média-baixa.

### S9 — Nome do usuário sobrescrito a cada operação [C]
- `upsertByPhone` grava o nome do WhatsApp sobre o cadastrado (`userRepository.ts:32-43`);
  nomes podem mudar entre fechamentos. **Proposta:** só preencher se vazio. **Prioridade:** baixa.

### S10 — Concorrência do SQLite [S]
- `busy_timeout` aplicado em uma conexão do pool (`startupService.ts:18`); escritas fora
  da trava de inventário (`pendingSaleEmployeeNotification.ts:30-49`); fechamento faz
  consultas por ajuste dentro da transação interativa (`financialService.ts:294-306`).
  **Medir:** ocorrências de `SQLITE_BUSY`/P1008 nos logs. **Opção simples:**
  `connection_limit=1` na URL (coerente com um escritor) e `timeout` explícito no fechamento.

---

## 7. Melhorias estruturais de longo prazo

| Item | Proposta | Por que esperar |
| --- | --- | --- |
| L1 — `ADJUSTMENT` com 4 significados [C] | Coluna aditiva `adjustmentKind` (ajuste manual, transferência, retorno de pendência, devolução de estorno), preenchida nos serviços, texto como fallback para antigos. Hoje o PDF classifica por `startsWith` de textos (`monthlyPdfData.ts:125-126,144`) | Exige migration e ativação nas duas unidades |
| L2 — Data de São Paulo única (S5-b) | Utilitário único de dia/mês SP | Após confirmar o fuso dos servidores |
| L3 — Vocabulário e roteador (O1, O2, O5, C1) | Feito em etapas com testes de rota | Mexe no centro da interação |
| L4 — Chaves de operação em todas as mutações (R8, S7) | Mesmo padrão da venda | Incremental, por fluxo |

**Não recomendado:**
- Persistir conversas em banco (as tabelas `UserSession`/`SearchSession` existem): custo e
  risco altos para reabrir conversas de até 12 min; o aviso de expiração (O1) resolve a
  dor real.
- Migrar valores para centavos inteiros: todos os consumidores já arredondam em centavos;
  arredondar ao gravar (`saleSessionHelpers.ts:61`) basta.
- Trocar SQLite/Prisma, adicionar fila, Redis, PM2 ou framework web: sem necessidade
  comprovada para o volume de uma loja.
- Dividir arquivos grandes só pelo tamanho.

---

## 8. Componentes bem implementados (não alterar)

- **Venda idempotente:** id do movimento derivado da chave + hash + recibo na mesma
  transação; repetição divergente recusada (`saleService.ts:142-156,310-315`).
- **Pendências:** reivindicação OPEN com `updateMany` condicional impede baixa dupla;
  `decreaseStockIfAvailable` exige produto ativo e saldo.
- **Estorno e fechamento:** rateio em centavos proporcional aos meios; ADMIN revalidado na
  transação; chaves/hashes; snapshot congelado; ajustes consumidos uma vez.
- **Backup/restauração:** `VACUUM INTO`, manifesto verificado, restauração em etapas com
  marcadores e `--recover`, retenção só de cópias validadas.
- **Painel:** loopback, Host/Origin exatos, CSRF com `timingSafeEqual`, CSP, corpo limitado,
  `execFile` sem shell, sanitização de logs, QR só em memória.
- **Autorização WhatsApp:** só grupo oficial; privado só fora de produção com flag;
  `@lid`/`@c.us` não equiparados.
- **Runtime:** startup com recuo e proteção contra laços de reinício; três patches do SDK;
  fila serializada de envios privados; download de mídia com limites e timeout.
- **Testes:** isolamento forte; integração com SQLite real; poucos mocks; cenários difíceis
  (idempotência após reinício, concorrência de estorno, crash em backup/restauração).
- **Regras de preço/10X** e **cotação preservada** na sessão.

---

## 9. Qualidade dos testes

| # | Achado | Evidência | Proposta | Prioridade |
| --- | --- | --- | --- | --- |
| T1 | Fuso fixo esconde A17 [C] | `run-tests.cjs:59`; 5 arquivos já testam `TZ=UTC` em subprocesso | Mesmo padrão para relatório de hoje, diário e mensais | Alta |
| T2 | Script destrutivo sem caminho de sucesso testado [C] | `clearLocationStock` só testado na recusa por trava (`inventoryMaintenance.integration.test.ts:82`) | Teste do `--apply` + restauração | Média-alta |
| T3 | Rollback de transferência não testado [C] | `adjustmentService.ts:159-176`; `operations.integration.test.ts:391-440` só sucesso/saldo | Destino inativo ⇒ origem intacta | Média |
| T4 | Sem testes de `mais vendidos`, `status`, `relatorio hoje`, `startupService` [C] | busca por uso nos testes | Smoke via `handleIncomingMessage` | Baixa |
| T5 | Alocação de dinheiro só testada indiretamente [C] | `commissionAllocation.ts`, `saleAllocation.ts` | Teste de propriedade (soma = total, ≤1 centavo por linha) | Média |
| T6 | Teste reescreve CSV compartilhado com concorrência 4 [C] | `tireFlaps.integration.test.ts:98-109` | Caminho do CSV por argumento; cópia própria | Média |
| T7 | Bootstrap de banco repetido em 29 arquivos; `createMessage` em ~25 [C] | ex.: `financialReversal:14-18` | `tests/helpers/` (banco e mensagem) | Média |
| T8 | Retry após timeout do chefe e repetição dos agendadores sem teste [C] | — | Junto com R1/R2 | Alta |
| T9 | Esperas por tempo real [C] | `entryCommand.test.ts:243,250`; polling em `pendingSaleEmployeeNotification:66-71` | `t.mock.timers` | Baixa |
| T10 | Subtestes encadeados por estado [C] | `financialReversal.integration.test.ts:66-80` | Manter (simula o mês); isolar só em fluxos novos | Baixa |

**Tempo da suíte (medido: 794 testes, 170,6 s; soma ~448 s em 4 workers):** 37 testes
acima de 2 s somam ~80% do tempo; maiores: `restoreBackup` 34,8 s,
`financialMigrationRollback` 31,3 s, `inventoryMaintenance` 30,3 s, `backupIntegrity`
25,4 s, `patchInstallation` 20,5 s. Propostas [S, medir]: banco-modelo migrado uma vez e
copiado por arquivo (hoje 29 `migrate deploy`); iniciar os arquivos lentos primeiro (ordem
alfabética hoje, `run-tests.cjs:8-9`); menos subprocessos `tsx` só para testar recusa por
trava. Manter a suíte completa antes de commit.

---

## 10. Plano de evolução

### As 10 melhores oportunidades (benefício × esforço × risco)
1. **R1 + R2 + R3** — agendadores sem duplicatas, com recuo e estado atômico.
2. **O1** — aviso de operação expirada.
3. **O2** — atalhos não atropelam conversa em andamento.
4. **S2 + P4** — atualização que não derruba a loja; pular `npm ci` sem mudança de dependências.
5. **S1** — estado de conexão real e reinício automático em queda do Chrome.
6. **R7** — comissão única entre prévia, PDF e fechamento.
7. **S5 (a)** — fixar fuso no serviço após confirmar o servidor; depois (b).
8. **R4 + R5 + R6 + R10** — textos e prompts corretos nas duas unidades.
9. **S7 + R8** — chave de operação em reserva e entrada.
10. **AU1** — conferência automática de saldo × último movimento no diário.

### 5 simplificações operacionais
1. O1 aviso de expiração. 2. O3 entrada com menos mensagens. 3. O4 atalhos ("venda 1",
"N Q", "preco 1 450"). 4. O5 vocabulário único. 5. O7 motivos rápidos e estorno de item único.

### 5 simplificações de código
1. C1 fábrica/registro de sessões. 2. C2 duplicações (contato, consulta, nota, CSV).
3. C5 regra única de erro ao gravar. 4. C4 remover código morto (com decisão).
5. C6/C7 um caminho de atualização; scripts históricos em `legacy/`.

### Reduzir consumo de recursos
R2 (fim de retentativas a cada 30 s), P1 (mais vendidos agregado no banco), P2 (logger
sem `stat` por linha), P4 (atualização sem `npm ci` desnecessário), C4 (tirar `graphify-out`
do Git). Medir RAM/event loop antes de qualquer outra otimização.

### Reduzir trabalho manual
O3/O4 (menos mensagens), AU1/AU3 (conferência automática no diário), S2 (atualização que
se recupera sozinha), S1 (reinício automático), S6 (lembrete recuperado após reinício).

### O que não vale a pena modificar
Ver seção 7 ("Não recomendado") e seção 8. Também: polling de 30 s dos agendadores,
confirmações financeiras, arredondamento do preço a prazo (verificado correto).

### O que eu implementaria primeiro
**R1 + R2 + R3 juntos**, numa única mudança pequena em `notificationService.ts` e nos
quatro agendadores. Motivos: é o único defeito comprovado que **repete efeitos externos**
(mensagens duplicadas ao chefe e ao grupo) sem ação humana, piora com rede ruim — cenário
comum — e também desperdiça CPU/consultas; a solução reaproveita padrões que já existem
no próprio código (regra de timeout dos funcionários, tmp+rename), não toca banco nem regra
de negócio, vale igualmente para as duas unidades e é testável com relógio injetado.
Em seguida, O1 + O2 (dúvida "gravou ou não?" dos funcionários).

### Decisões pendentes do usuário
- Ordem canônica da numeração de locais (não alterar até decisão).
- `relatorio comissoes` deve ser só de administrador? (S3)
- Remover o pagamento por transferência desativado? (C4)
- Retirar `graphify-out/` e sidecars SQLite do Git? (C4, S4)
- Limites para os sinais de movimentação incomum (AU3).
- Confirmação do fuso e de `MONTHLY_COMMISSION_PERCENT` nos servidores (S5, R7).
