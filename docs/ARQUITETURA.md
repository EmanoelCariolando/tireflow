# TireFlow — arquitetura e regras de negócio

Base confirmada: checkout `26045ca`, inspecionado em 14/12/2026. Este mapa orienta
a leitura; código e testes devem ser conferidos quando uma tarefa alterar o tema.
Estado da instalação real não foi inspecionado. Consulte [o protocolo](CONTEXTO_COMPARTILHADO.md).

## Produto e estrutura

Sistema comercial de estoque e vendas de pneus e acessórios, operado pelo WhatsApp,
com instalações independentes de Congo e Monteiro. A proposta é permitir consulta,
movimentação e acompanhamento pelo canal usado pela equipe. Não foi recuperado um
plano comercial completo nem um histórico de conversas com todas as decisões.

| Caminho | Responsabilidade e ponto de entrada |
| --- | --- |
| `src/index.ts` | Bootstrap do bot, locks, startup, eventos, schedulers e encerramento |
| `src/config/env.ts`, `appPaths.ts` | Validação de variáveis e caminhos persistentes |
| `src/whatsapp/` | Cliente LocalAuth/Chrome, recuperação do perfil e roteador de mensagens |
| `src/commands/` | Reconhecimento de comandos, conversa, validação e confirmação |
| `src/services/` | Regras, transações, notificações, relatórios, fotos, saúde e automação |
| `src/repositories/` | Consultas e persistência; alguns serviços também usam Prisma diretamente |
| `src/utils/` | Sessões em memória, seleção, identidade, dinheiro, datas e formatação |
| `src/control/` | Servidor HTTP Node independente, operações locais/NSSM e interface estática |
| `src/services/pdf/`, `resources/report-fonts/` | Infraestrutura PDF compartilhada e fontes Lato |
| `prisma/schema.prisma`, `prisma/migrations/` | Modelo SQLite e evolução do schema |
| `scripts/` | Runner isolado, ativos do painel, reparo WhatsApp e operação Windows |
| `tests/` | Testes unitários, integração SQLite, comandos, transporte e segurança |
| `patches/`, `patches-media/`, `patches-bindings/` | Três patches cumulativos do SDK WhatsApp |
| `data/seed/` | Catálogos e decisões de importação datados; não são posição atual de estoque |
| `docs/` | Guias operacionais, auditorias, planos e memória compartilhada |
| `dist/`, `node_modules/` | Build e dependências locais, não fontes autoritativas |
| `data/`, `state/`, `logs/`, `uploads/`, `backups/`, `recovery/` | Podem conter estado/dados reais; não copiar para memória |

Stack observada: Node **26.13.0**, npm **11.2.0**, TypeScript **6.0.3**, tsx **4.22.4**,
Prisma/Client **6.19.3**, `whatsapp-web.js` **1.34.7**, PDFKit **0.20.1**, Puppeteer
**24.38.0**. Dependências conferidas no lockfile e pacotes locais; Node/npm são os
executáveis desta máquina. Não implica homologação dessas versões no servidor.
Projeto ESM, TS estrito, alvo ES2022, saída em `dist`. Painel sem framework web;
SQLite local, sem servidor de banco separado. Não há API pública de negócio nem
integração WhatsApp Cloud API neste checkout.

Fluxo principal:

```mermaid
flowchart LR
  W[WhatsApp Web e Chrome] --> R[messageHandler: identidade e acesso]
  R --> C[commands: sessão e confirmação]
  C --> S[services: regras e transações]
  S --> P[repositories e Prisma]
  P --> D[(SQLite da instalação)]
  S --> N[notificações e PDFs]
  N --> W
  T[schedulers] --> S
  L[painel local independente] --> O[adaptador NSSM ou processo filho]
  O --> B[processo do bot]
```

O startup valida configuração, migrations, uploads, acesso ao Chrome e integridade
SQLite; configura WAL e timeout. O lock de manutenção impede iniciar durante troca
incompleta de banco; o marcador de atualização incompleta também bloqueia o início.
SIGINT/SIGTERM encerram schedulers, monitor, cliente e Prisma. Produção encerra com
erro em desconexão para recuperação pelo supervisor. `check:runtime` chama parte
dessas rotinas e **não é uma validação puramente estática**.

## Banco e relacionamentos

Fonte completa: [`prisma/schema.prisma`](../prisma/schema.prisma). `DATABASE_URL`
seleciona o banco; caminhos `file:` relativos são resolvidos sob `prisma/`, conforme
`src/database/databasePath.ts`. O valor local não foi lido nesta integração.

| Modelo | Campos/relações e invariantes principais |
| --- | --- |
| `User` | Telefone único, nome, role, atividade; movimentos, pendências e autorizações financeiras |
| `Product` | Identidade única `(reference, description)`, categoria, marca opcional, saldo, mínimo, três preços, foto, local, atividade |
| `Movement` | Código único; SALE/ENTRY/ADJUSTMENT/PRICE_CHANGE; produto e usuário; saldos, quantidade, preço efetivo, pagamento e comissão; `saleGroupCode` agrega itens da venda |
| `UserSession`, `SearchSession` | Tabelas existentes vinculadas a usuário/conversa e expiração; não comprovam persistência das conversas atuais |
| `PendingSale` | Criador, responsável, OPEN/SOLD/RETURNED, totais/desconto e vínculo ao grupo vendido |
| `PendingSaleItem` | Posição única na pendência; produto e snapshot de descrição/preços/quantidade/saldos reservados |
| `PendingReminderDelivery` | Chave composta `(groupId, eventKey, assignedUserId)` para reserva de envio privado |
| `SaleReversal` | Código e operationId únicos, hash/solicitação, venda original, motivo e administrador |
| `SaleReversalItem` | Item original, quantidade, valor e meios de pagamento; vínculos ao estorno e ao movimento |
| `SaleReversalReturn` | Recebimento físico posterior; operationId e movimento de ajuste únicos; administrador |
| `FinancialClosing` | Período único, administrador, snapshot JSON e textos congelados |
| `FinancialClosingSeller` | Par fechamento/vendedor único, valor e marca de pagamento com autor/data |
| `CommissionAdjustment` | Um por item de estorno; vendedor, valor e eventual fechamento de compensação |

Categorias: `TIRE`, `MOTORCYCLE_TIRE`, `BATTERY`, `INNER_TUBE`,
`MOTORCYCLE_INNER_TUBE`, `RETREADED_TIRE`, `MOTORCYCLE_RETREADED_TIRE`, `TIRE_FLAP`.
Marcas de bateria: `MOURA` e `ZETTA`. Valores monetários no modelo usam `Decimal`;
rotinas de rateio trabalham em centavos. Não há modelo de saldo por filial ou por
depósito: `Product.stock` é o saldo e `stockLocation` é um atributo textual.

Há 14 migrations versionadas, de `20260704000000_init` até
`20261205000000_add_pending_reminder_deliveries`. A financeira é
`20261102000000_add_sale_reversals_and_financial_closings`. Sua aplicação real
depende de manutenção autorizada; presença da pasta não comprova instalação.

## Estoque, vendas, preços e pendências

- `saleService`, `entryService`, `adjustmentService` e `pendingSaleService` gravam
  operações em transações. `inventoryMutationLock.ts` serializa mutações dentro
  do processo; condições no repositório revalidam produto ativo e saldo. O lock
  persistente de manutenção coordena bot/cargas; ferramentas externas ainda exigem
  coordenação. O desenho assume uma instância escritora por instalação.
- Sessões de conversa e última consulta usam stores em memória por usuário e chat.
  Muitas operações usam TTL comum de 12 minutos. Reinício não restaura a conversa.
  Uma nova busca substitui a seleção; nunca reutilizar silenciosamente índice antigo.
  O coordenador bloqueia mensagens concorrentes da mesma sessão até a conclusão.
- Venda pode conter vários itens, com preço à vista, a prazo ou total unitário 10X,
  desconto e pagamento. Pagamento misto divide entre dois meios reais distintos de
  Dinheiro/PIX/Cartão e conserva centavos. Há fluxo de Nota e prefeitura. Registro
  de pagamento não equivale a gateway de cobrança ou emissão fiscal externa.
- Uma operação de venda com chave persiste recibo/hash no primeiro `Movement`
  (`id` derivado da chave e `observation`), junto da baixa. Mesma chave e conteúdo
  retornam o resultado original; conteúdo divergente é recusado. Não existe tabela
  separada de recibos. Uma nova sessão após reinício é uma nova operação.
- A reserva cria pendência OPEN, snapshots e reduz estoque **na abertura**. Concluir
  registra a venda sem segunda baixa; devolver repõe o saldo e registra ajuste.
  A reivindicação de OPEN e a resolução são transacionais. Renegociar altera a
  pendência, sem regravar preços do catálogo ou vendas anteriores.
- Transferência em `adjustmentService.registerStockTransfer` reduz um produto e
  aumenta outro **no mesmo banco**, com dois ajustes vinculados. O fluxo restringe
  categorias (baterias/câmaras/cobertos/protetores não usam essa transferência).
  **Não há transferência automática entre os bancos de Congo e Monteiro.** Não
  confundir transferência entre produtos com localização física ou unidade comercial.
- Entrada aceita vários itens, fornecedor e informações da nota, com possíveis
  atualizações de preço/local. Ajuste permite contagem, adição, retirada e transferência.
  Estoque e quantidade exigem inteiros seguros; valores monetários inválidos,
  negativos ou fora da faixa segura são recusados pelas rotinas de validação.
- `productPricing.ts`: cálculo a prazo usa acréscimo de **5,8%**; cálculo 10X usa
  à vista × **1,092**, com arredondamento em centavos. O 10X é o **total unitário**,
  não uma parcela. Ao mudar efetivamente o à vista, recalcula 10X; se o à vista não
  mudou, preserva o 10X importado independente. Não corrigir catálogo em massa.
- Cotação de sessão válida, inclusive 10X, é preservada mesmo se o cadastro mudar;
  confirmação ainda revalida produto e saldo. Histórico registra preço efetivo.
- Fotos ficam em `uploads/products/`; código valida armazenamento/download e identidade
  de mídia. Renomear/localizar produto usa fluxos próprios com confirmação. Em Monteiro,
  localização depende de flag. **Há duas numerações no código (confirmado pelo Claude em
  14/12):** entrada/cadastro usam `stockLocation.ts` (`1=W3`, `2=PMAIS`, `3=CG`); o
  comando `local <item>` usa `locationCommand.ts` (`1=PMAIS`, `2=W3`, `3=PMAIS / W3`,
  `4=CG`), coberto por `locationCommand.test.ts` e igual ao MONTEIRO_UPDATE. Risco de
  escolha trocada; unificar depende de decisão do usuário. Não inferir saldo por local.
- Catálogos exigem correspondência/decisão explícita; sincronização não apaga itens
  ausentes. Seeds/importadores têm efeitos distintos: leia seu guia e o código antes
  de aplicar. CSV datado não substitui reconciliação de vendas e reservas posteriores.

## Financeiro e comissões

Fonte detalhada, exemplos sintéticos e comandos: [FINANCIAL_RULES.md](FINANCIAL_RULES.md).
Plano de ativação/rollback: [FINANCIAL_ACTIVATION.md](FINANCIAL_ACTIVATION.md).

- Novas vendas: 2% sem desconto, 1% com desconto; baterias, câmaras e protetores
  mantêm 1%, e Nota de prefeitura isenta mantém 0%. Redução de pendência também
  conta como desconto; cotação preservada abaixo de novo cadastro não é desconto.
  Taxa efetiva fica no movimento; não reescrever vendas anteriores.
- Financeiro exige usuário previamente cadastrado `ADMIN` e ativo, inclusive
  revalidação na transação; não promove administrador automaticamente.
- Estorno financeiro preserva a venda original, usa seus valores e rateio proporcional
  dos meios originais. Recebimento físico é separado: só o recebido volta ao estoque.
  Retorno posterior não gera novo reembolso. Chaves e hashes protegem repetição.
- Busca por data considera São Paulo, agrupa itens e exclui vendas totalmente estornadas;
  há fluxo por código e parcial por item. Só grava na confirmação final.
- Fechamento explícito de mês encerrado congela snapshot e comissões. Enviar relatório
  automático não fecha o mês. Marcar comissão paga registra pagamento feito fora do
  sistema e aceita saldo positivo; não transfere dinheiro.
- Estorno gera ajuste proporcional da comissão congelada, consumido uma vez no próximo
  fechamento elegível; não muda fechamento original nem presume pagamentos históricos.
  Saldos negativos são compensações. Venda antiga sem detalhamento válido de pagamento
  tem estorno recusado e exige decisão específica de regularização.

## Comandos existentes

| Entrada | Comportamento / fonte |
| --- | --- |
| `175 70 14`, `0 175 70 14` | Pneus disponíveis/zerados; `pneuCommand`, normalização de medida |
| `mt 21`, `mt 90/90-18`, prefixo `0` | Moto por aro ou medida; `motorcycleTireCommand` |
| `bateria 60`, `0 bateria 60` | Baterias por amperagem; `batteryCommand` |
| `camara`, `camara mt`, prefixo `0` | Câmaras por categoria; `innerTubeCommand` |
| `coberto`, `coberto mt`, prefixo `0` | Cobertos; `retreadedTireCommand` |
| `protetor`, `0 protetor` | Protetores; variações recebem orientação |
| `venda <item> <quantidade>`, `entrada <item>`, `ajuste <item>` | Operações após consulta; conversas com confirmação |
| `preco <item>`, `foto <item>`, `addfoto <item>`, `nome <item>`, `local <item>` | Manutenção de cadastro e imagem |
| `cadastrar pneu`, `menu` | Cadastro e menu; opção 7 de estorno só para administrador |
| `pendente` / `pendentes` | Listagem e resolução de reservas; no privado, só o responsável configurado (veja [BAIXA_DO_PATRAO.md](BAIXA_DO_PATRAO.md)) |
| `baixo` / `baixo estoque`, `mais vendidos`, `relatorio hoje` | Relatórios de consulta |
| `relatorio estoque`, `relatorio mensal`, `relatorio comissoes` | Conferência atual, período e comissões |
| `financeiro`, `estorno`, `retorno estorno`, `fechar mes`, `fechamento`, `pagar comissao` | Consulte a sintaxe em FINANCIAL_RULES |
| `status`, `grupo id` | Saúde e identificação da própria conversa |

`pneu <medida>` é formato legado com aviso; use a medida sem prefixo. Guias antigos
que mostram `saude` ou a numeração antiga de local não descrevem o roteador atual.
Os parsers e `messageHandler.ts` são a referência para aliases e precedência.

## WhatsApp, autorização e automação

`whatsapp/client.ts` usa LocalAuth, Chrome/Puppeteer, perfil próprio por sessão,
recuperação de conflito de perfil, limites de inicialização e guard contra ciclos
de falha. Os três patches do SDK corrigem inicialização, identidade de mídia e
registro duplicado de bindings; preservar todos e o `postinstall`.

O roteador ignora mensagens do próprio bot, origens/identidades inválidas e duplicatas.
Operações comuns são coletivas no grupo oficial, sem exigir role/atividade do usuário;
outros grupos são bloqueados, com exceção da descoberta `grupo id`. Privado só em
ambiente não produtivo com flag explícita. Produção exige flag privada `false`.
Identidades `@c.us` e `@lid` não são equiparadas automaticamente. Números de dono e
responsável servem a notificações, não concedem autorização de comandos. Única exceção
(pedido do usuário, 23/12/2026): `bossPendingService` usa `BOSS_PRIVATE_NUMBER` para abrir
o privado do patrão somente à baixa das próprias pendências. A ligação entre `@c.us` e
`@lid` vem de `getContactLidAndPhone`; sem confirmação do WhatsApp, o acesso é negado.

| Automação | Estado e limites |
| --- | --- |
| Diário privado | `dailyReportScheduler`, horário configurado; recupera atraso do mesmo dia |
| PDF de estoque no grupo | Mesmo scheduler, intervalo mínimo 120h, tentativa de fixação por 7 dias; não apaga avisos alheios |
| Mensal ao responsável | `monthlyReportScheduler`, a partir do dia 1, mês anterior; texto e PDF com progresso persistido |
| Comissões ao responsável | A partir do dia 20; texto e PDF das vendas (`commissionPdfService`); relatório não implica fechamento ou pagamento |
| Comissões privadas por funcionário | HEAD `26045ca`: depende de fechamento existente, funcionário ativo e conta válida; marcador por período/vendedor, um para o texto e outro para o PDF |
| Pendências | Privado ao responsável da pendência, inclusive na abertura, e às 09:00; grupo às 16:00, relógio São Paulo. As do patrão só vão ao grupo após 3 dias sem resposta |
| Dicas de busca | Opt-in, dois horários configurados, padrão 08:30/14:00; catálogo ativo, rotação persistida antes do envio |
| Sugestão de compra | `purchaseSuggestionService`: segundas, 08:00 às 20:00 de São Paulo, ao responsável; vendas de 30 dias e pesquisas em falta; envio sem confirmação não se repete |
| Saúde | Monitor/log e heartbeat do painel; ver `healthService` e `control/heartbeat` |

Deduplicação de eventos é em memória (10 minutos, limite de registros). Não equivale
a garantia de entrega única. Alguns envios marcam **antes** do despacho para evitar
repetição incerta e podem perder uma entrega; outros persistem após aceite e podem
repetir após queda. Timeout não é prova de entrega nem de falha. Fuso ainda é misto:
pendências/dicas/comissões usam São Paulo, partes do diário/mensal usam o processo.
Veja pendências A14/A17 no estado atual.

PDFKit gera PDFs de conferência atual e período, com dados em `monthlyPdfData.ts`,
layout em `reportDocument.ts` e fontes Lato locais. Conferência atual usa pneus
ativos com saldo positivo, sem datas; relatório de período admite até 31 dias.
Geração manual não altera o marcador do envio automático. Testes verificam também
conteúdo textual; layout real precisa de conferência visual quando for alterado.

## Decisões e justificativas recuperáveis

| Decisão | Justificativa/evidência |
| --- | --- |
| Separar conversa, regra e acesso a dados | Responsabilidades explícitas em `index`/roteador e módulos; repositórios não são camada obrigatória para toda consulta |
| Um escritor SQLite e mutações serializadas | Evitar corrida de saldo, lock e sequência de códigos; `inventoryMutationLock` e auditorias A15/Lote 1 |
| Isolar testes antes de executar | Evitar banco/sessão/envio reais; Lote 1, `run-tests.cjs` e `offline.cjs` |
| Snapshot de preço/reserva/fechamento | Preservar cotação e histórico, impedir segunda baixa e recalculo retroativo; regras financeiras e testes |
| NSSM direto em Node, sem PM2 | Aproveitar operação Windows existente e não duplicar supervisores; `NSSM.md` |
| Painel independente só em loopback | Acesso local mesmo com bot parado, sem framework/serviço de banco novo; `CONTROL.md` e plano existente |
| Atualização com backup anterior e marcador de interrupção | Recusar execução sobre instalação parcial; `applyUpdate.ts`, `CONTROL.md`, commit `1964cde` |
| 10X recalculado só ao mudar o à vista | Preservar importados e evitar acréscimo acumulado/mudança em massa; `TEN_INSTALLMENT_PRICE.md` |
| Acessórios sem preço ficam pendentes | Decisão do usuário registrada em `PROTECTORS.md`; não inventar valor para permitir cadastro |
| Documentação comum com entradas pequenas | Pedido atual do usuário; reduz divergência entre agentes sem reconfigurar ferramentas |

Justificativas não registradas em fontes consultadas continuam desconhecidas.
