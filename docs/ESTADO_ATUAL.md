# Estado atual e continuidade

Atualizado pelo Codex em **14/12/2026** (America/Sao_Paulo), na transferência de
conhecimento solicitada pelo usuário; checkpoint de entrada do Claude no mesmo dia. Este arquivo é o checkpoint mutável comum;
o [handoff inicial](handoffs/2026-12-14-codex-claude.md) é um retrato histórico.
Leia também [CONTEXTO_COMPARTILHADO.md](CONTEXTO_COMPARTILHADO.md).

## Checkout e verificação desta entrega

| Item | Resultado confirmado |
| --- | --- |
| Raiz local | `C:\Users\Emano\OneDrive\Documents\tireflow` |
| Repositório | `https://github.com/EmanoelCariolando/tireflow.git` |
| Branch | `feat/estorno-por-data` |
| HEAD | `26045ca251846d90231a12ede24bd1e2ec49eb54` |
| Tracking local | Um commit à frente de `origin/feat/estorno-por-data`; sem fetch, não certifica o estado atual do GitHub |
| Estado inicial | `git status` e diff sem alterações; um único worktree registrado |
| Estado após entrega | Apenas documentação/instruções locais modificadas ou novas, ainda sem commit; conferir com `git status` |
| Typecheck | `npm.cmd run typecheck`: código 0 |
| Testes | `npm.cmd test`: código 0, **794 aprovados, 0 falhas/cancelados/ignorados**, ~178 segundos |
| Isolamento dos testes | Runner revisado; cópia temporária, banco sintético, `.env` real excluído, rede/WhatsApp reais bloqueados |
| Claude instalado | `2.1.302 (Claude Code)`, `--version` fora do sandbox: código 0 |
| Validação desta documentação | Links locais, import do Claude, preservação integral do AGENTS anterior e diff conferidos |

Não houve mudança em fontes, dependências, configurações operacionais ou schema.
Build, `npm run check` agregado e `check:runtime` não foram executados nesta etapa
de documentação. Não houve ensaio visual de PDFs/painel nem conexão WhatsApp.
Testes aprovados comprovam o checkout nos cenários automatizados, não a saúde da
instalação comercial. Logs sintéticos desta execução ficaram em
`tmp/claude-handoff-tests.log` (ignorado; não é memória durável).

Backup de instruções, criado antes da edição e conferido por SHA-256:
`tmp/agent-instructions-backups/AGENTS-20261214-728e174fa3644720bd8d8bc662fe73e5.md.bak`.
É cópia local ignorada, não acompanha o Git. Não foi removida.

## Trabalho em andamento

```text
Agente / tarefa / data: Claude Code / conferência do estoque esconde produto já escolhido em outra linha / 01/01/2027 (commit e push autorizados pelo usuário em 01/01)
Monteiro: lista de carro de 30/12 em conferência no painel da loja, ainda não confirmada

Agente / tarefa / data: Claude Code / bot avisa o grupo das novidades após atualizar / 01/01/2027 (commit e push autorizados pelo usuário em 01/01)
Feito: groupNewsCatalog (textos) e groupNewsService (08:00 às 20:00, cada novidade uma vez por loja;
  estado em data/group-news-state.json). Não testado no WhatsApp real

Agente / tarefa / data: Claude Code / tela do estoque esconde dia e hora quando o PDF já informa / 01/01/2027 (commit e push autorizados pelo usuário em 01/01)
Decisão do usuário em 01/01: pneu de moto lido do PDF recebe 10X = à vista + 9,2%

Agente / tarefa / data: Claude Code / painel lê a lista de pneus de carro de Monteiro / 01/01/2027 (commit e push autorizados pelo usuário em 01/01)
Feito: stockPdf com o formato de Monteiro (10 X, local, ### no total, páginas de anotações)
Conferido: PDF de 30/12 contra data/seed/monteiro_products.csv: 670 reconhecidos, 658 ganham 10X,
  12 não ganham porque o à vista difere. O cadastro real da loja pode ter mudado desde o seed
Monteiro atualizado para 7b7bed4 em 31/12, com backup; falta confirmar bot ligado

Agente / tarefa / data: Claude Code / backup da noite travado em Monteiro / 31/12/2026 (commit e push autorizados pelo usuário em 31/12)
Causa: run-scheduled-backup.ps1 usava 2>&1 sob ErrorActionPreference Stop; no PowerShell 5.1 o primeiro
  aviso (stderr) matava o node no meio e a trava ficava. A retenção avisa sobre cópias anteriores a uma
  migração, então o caso tende a repetir após atualização com migração. Provado em teste com PS 5.1;
  que foi esse aviso em 09/12 é inferência (primeira noite após a atualização de 08/12)
Feito: runner não morre por aviso; maintenanceLock retira trava de backup abandonada; painel avisa
  backup com mais de 36 h (app.js, backupTask.ts). Guia: docs/DAILY_BACKUPS.md
Testes: typecheck código 0; suíte completa 814/814 (junto da mudança do estoque abaixo); aviso visto no navegador
Monteiro (31/12): bot religado, trava antiga renomeada, código em 95f74e8, serviço `tireflowmtr`.
  Falta confirmar um backup novo e atualizar. Congo: conferir se os backups da noite estão saindo

Agente / tarefa / data: Claude Code / painel recebe motos, câmaras e protetores / 31/12/2026 (commit e push autorizados pelo usuário em 31/12)
Feito: stockPdf reconhece três listas (pneus, motos, câmaras); Produtos novos já vêm marcados para
  conferir; cada lista tem sua última contagem; pneu sem 10X ganha o da lista se o à vista for igual
Conferido com os dois PDFs de Monteiro de 30/12: 47 linhas/221 un. e 44 linhas/31 un., iguais ao total
Decidido: o 10X NÃO aparece na pesquisa de pneus; só na escolha do valor da venda (já era assim)
Falta: lista de pneus de carro de Monteiro com a coluna 10 X; mancal não tem categoria no bot;
  baterias e recapados sem leitura no painel. Nada gravado em loja; WhatsApp real não testado

Agente / tarefa / data: Claude Code / hora da lista pelo PDF, vendedores no diário, sugestão de compra, PDF das comissões, legenda do PDF de estoque / 26/12/2026
Branch: master, a partir de ddaf57f; commit e push autorizados pelo usuário em 26/12. Lojas ainda sem isto
Feito: public/stock.js lê CreationDate do PDF e preenche os campos, que continuam editáveis
  reportService: seção VENDEDORES em ordem alfabética, sem ranking (pedido do usuário), e estornos
  purchaseSuggestionService: resumo semanal ao patrão (regras em PRODUCTION.md); sem migração
  commissionPdfService: PDF das vendas junto das comissões do dia 20, ao responsável (todos) e a cada
  vendedor (só as dele, depois de fechar o mês); legenda e nome de arquivo claros
Decidido: NÃO ler valor de comprovante por foto (usuário descartou em 26/12)
Testes: typecheck código 0; suíte completa 810/810 (93 arquivos). WhatsApp real não testado
Congo: em ddaf57f, bot ligado, dicas configuradas no .env (24/12). Falta reabrir o painel, ler o PDF
  de 23/12 (criado às 10:58) SEM gravar e revisar o resumo com o usuário
```

```text
Agente / tarefa / data: Claude Code / barra e resumo da atualização no painel / 24/12/2026
Branch: master sobre b767cea; commit e push autorizados pelo usuário em 24/12/2026
Testes: typecheck código 0; suíte completa 808/808; barra, conclusão e erro vistos no navegador (dados falsos)
Feito: etapas (applyUpdate.onStage), lista de mudanças (updates.readChanges), progresso em
  /api/status, barra, resultado e aviso do que reiniciar. Guia: docs/CONTROL.md
Limite: a atualização que INSTALA esta versão ainda roda no painel antigo, sem barra; a barra vale
  da atualização seguinte em diante. O painel ainda precisa ser reaberto à mão
```

```text
Agente / tarefa / data: Claude Code / baixa do patrão no privado / 23/12/2026
Branch: master sobre fb89cde; commit e push autorizados pelo usuário em 24/12/2026
Feito: bossPendingService, bossPendingCommand, calendarDays; ajustes em venda, pendência, lembretes,
  relatório mensal e lista de estoque. Sem migração, sem dependência nova. Guia: docs/BAIXA_DO_PATRAO.md
Testes: typecheck código 0; suíte completa 808/808 (92 arquivos, em duas metades paralelas)
Não importar src/control/stockTask.ts em teste: é um worker e fica esperando stdin; use stockCatalog.ts
Não executado: WhatsApp real, bancos das lojas
Congo (24/12): atualizado pelo painel para b767cea, sem marcador pendente; serviço TireFlowCongo ficou
  parado, causa não apurada. Ligar, conferir o WhatsApp e testar a baixa com um pneu só
A conferir na loja: BOSS_PRIVATE_NUMBER preenchido; dono em OWNER_PHONE ou como ADMIN
Pendente (anterior): venda de pendência aberta ANTES da contagem e concluída depois ainda conta como
  saída posterior em stockCatalog.readCatalog; a tela pede decisão nesses casos
Próxima: entrada por XML (falta XML real). O menu já usa a opção 7 para estorno (administrador)
```

```text
Agente / tarefa / data: Claude Code / estoque pelo PDF e mensagens de comissão / 23/12/2026
Branch: master; commits locais sobre 2a606be, push a cargo do usuário
Feito: tela "Estoque" no painel (stockPdf, stockPlan, stockTask, stockUpdate, public/stock.js);
  dependência nova unpdf 3.1.0 (autorizada pelo usuário); mensagens de comissão separadas das vendas
Ensaio: PDF real de 23/12 em cópia isolada do banco deste PC (não é o do Congo): 782 linhas lidas,
  698 reconhecidas, 84 para decidir; só estoque mudou, vendas intactas
Não executado: banco do Congo, serviço NSSM real, WhatsApp, push
Pendente: total impresso do PDF 1209 x soma 1213 (provável fórmula que pula a 1ª linha, de 4 un.);
  dailyReportScheduler/todayReportFormatting dependem de outro teste migrar o banco comum
Guia: docs/CONTROL.md, "Atualizar estoque pelo PDF"
Depois: painel como programa (scripts/open-control.ps1 + install-control-startup.ps1 genérico para
  qualquer loja); atalho e janela testados com painel falso; tarefas do Windows ainda não
  testadas em loja (exigem Administrador e NSSM). Guia: "Abrir como programa, em qualquer loja"
```

```text
Agente / tarefa / início: Claude Code (desktop) / integração e validação / 14/12/2026
Branch e HEAD iniciais: feat/estorno-por-data, 26045ca (1 à frente; remoto em bb20309)
Alterações locais anteriores: documentação do Codex (AGENTS, README, CLAUDE, docs novos), preservada
Arquivos sob edição: nenhum (liberados)
Concluído: leitura integral dos guias comuns, conferência com o código, ferramentas,
  typecheck, suíte, prisma validate, npm ls, priorização das pendências
Testes: typecheck código 0; npm.cmd test código 0, 794/794 aprovados, ~171s;
  prisma validate OK (só schema); npm ls sem problema fora de opcionais de plataforma
Não executado: check:runtime (toca a instalação), build, bot, painel, Hermes
Alterado pelo Claude: este bloco/pendências; ARQUITETURA (numeração de locais);
  AMBIENTE (tabela de ferramentas do Claude). graphify-out/cache/last_query_stamp foi
  criado pelo `graphify query` (cache, não removido)
Auditoria profunda (14/12, Claude): docs/AUDITORIA_E_OPORTUNIDADES.md — só análise,
  nada implementado; achados [C]/[S]/[R], plano e decisões pendentes no fim do arquivo.
  Codex: revisar criticamente antes de implementar qualquer item.
Próximo passo: usuário escolhe a tarefa; sugestão do Claude = R1+R2+R3 (agendadores)
  Diretrizes permanentes da equipe registradas em CONTEXTO_COMPARTILHADO.md
Arquivos liberados para o outro agente: todos
```

```text
Agente / tarefa / data: Claude Code / falha do check no servidor do Congo / 16/12/2026
Sintoma (Congo, após atualização): backupIntegrity "two real processes..." AbortError
  após ~26,7 s; npm audit 24 vulnerabilidades; npm novo bloqueou 5 install-scripts.
Aqui: NÃO reproduz (3–5 s, inclusive com 1 núcleo e cache tsx frio); 794/794.
Causa ainda não comprovada: o teste escondia o stderr do processo "holder" e só
  esperava 15 s. Corrigido o diagnóstico em tests/backupIntegrity.test.ts (falha na
  hora com código/stdout/stderr do holder). Timeout NÃO aumentado.
Install-scripts: bloqueio é do npm novo (allowScripts). update-server.ps1 já roda
  `prisma generate` (gera client e baixa engines); o Chrome vem de
  CHROME_EXECUTABLE_PATH, não do download do puppeteer; esbuild usa o binário da
  plataforma. Aprovação dos scripts pendente de decisão do dono.
Audit (autorizado pelo dono, só sem quebra): 24 -> 20 (0 críticas). Lock: cross-spawn
  7.1.2, semver 7.8.6, ws 8.23.3, ip-address 10.7.7 (override em package.json).
  `npm audit fix` simples também subia whatsapp-web.js p/ 1.34.8: revertido, pois os
  3 patches são da 1.34.7. Backup: tmp/deps-backup-20261216/. zip-stream e os
  demais exigem downgrade (--force: whatsapp-web.js 1.17.1, prisma 6.12.0): não usar.
  Integrado na master local em 2c6dc40 (16/12, pedido do dono); push NÃO feito (bloqueado
  pela permissão; dono deve rodar `git push origin master`). install-scripts não aprovados.
Próximo passo: dono roda o check no Congo e envia a mensagem do holder.
```

Isolamento dos testes reconferido no código: cópia em `%TEMP%`, `.env`/bancos não
copiados, `dotenv` desligado em `NODE_ENV=test`, rede/HTTP/WhatsApp bloqueados em
`tests/offline.cjs`. Limite: `node_modules` entra por junction (teste que escrevesse
ali alteraria o real) e o runner fixa `TZ=America/Sao_Paulo`, mascarando A17.

Nas próximas sessões, substituir este bloco por:

```text
Agente / tarefa / início:
Branch e HEAD iniciais:
Alterações locais anteriores (autor conhecido ou desconhecido):
Arquivos sob edição e quem os reservou:
Concluído / em andamento / próximo passo:
Testes executados e resultado:
Decisões e pendências:
Arquivos liberados para o outro agente:
```

Se dois agentes precisarem escrever, coordenar antes de atualizar este próprio
checkpoint. Não existe lock técnico novo nem sincronização automática de sessões.

## Pendências confirmadas e limites conhecidos

| Tema | Evidência / ação para uma tarefa futura |
| --- | --- |
| Ativação financeira real | Guias FINANCIAL_RULES/ACTIVATION dizem que migração/ativação exigem intervenção autorizada. Não foi verificado se já ocorreu em alguma unidade; conferir versão/schema e backup no destino |
| Homologação operacional | Serviço NSSM, conta Windows, tarefas, branch de produção, sessão WhatsApp, reinício, backups externos e topologia não foram inspecionados; responsável deve validar no servidor |
| A14: entrega incerta | Auditoria e código reconhecem janela entre aceite remoto e estado persistido; não prometer envio único/entrega comprovada. Venda idempotente atual e marcadores privados reduzem problemas específicos, não eliminam o limite geral |
| A17: fuso | Diário e partes do mensal usam relógio do processo; pendências/dicas/comissões usam São Paulo. Não foi padronizado nem conferido o fuso do servidor |
| Sessões em memória | Conversas e deduplicação de evento não sobrevivem ao reinício; tabelas UserSession/SearchSession não significam retomada automática implementada |
| Vendas antigas | Sem detalhamento de pagamento válido, estorno é recusado. Histórico de comissão/pagamento não deve ser presumido; regularização requer decisão específica |
| Catálogo de protetores | PROTECTORS registra decisão do usuário: modelos 15, 17, 26, 28 e 34 sem preço continuam pendentes; não inventar valores |
| Guias parcialmente antigos | README ainda sugere bateria por marca/modelo; parser exige `bateria <amperagem>`. MONTEIRO_UPDATE traz `pneu`/`saude` (atual: medida sem prefixo e `status`). Correção do Claude: a numeração de local do MONTEIRO_UPDATE **é a atual do comando `local`**; a divergência está no código (ver próxima linha) |
| Numeração de locais divergente (nova, Claude) | `local` usa `1=PMAIS, 2=W3, 3=PMAIS / W3, 4=CG`; entrada/cadastro usam `1=W3, 2=PMAIS, 3=CG`. Operador pode gravar local trocado em Monteiro. Unificar exige decisão do usuário sobre a ordem canônica. **14/12: usuário adiou a decisão; não alterar até novo pedido** |
| Painel e novas comissões | README/CONTROL_VALIDATION antigos dizem atualização bloqueada; CONTROL e código atuais implementam aplicação confirmada. Envio privado de comissão a funcionários no HEAD não está detalhado nos guias antigos; mapa novo registra a condição de fechamento existente |
| Grafo antigo | `graphify-out/GRAPH_REPORT.md` é de 01/11, antes das mudanças de dezembro; não usá-lo como inventário completo nem regenerá-lo só para iniciar sessão |
| Higiene do Git | `prisma/dev.db-shm` e `prisma/dev.db-wal` já estão versionados, embora haja ignore de sidecars. Não foram abertos, copiados ou removidos; revisar tratamento em tarefa autorizada antes de compartilhar um pacote do repositório |
| Concorrência em teste | PROTECTORS relata corrida histórica de fixtures na execução paralela; execução atual de 794 testes passou. Se reaparecer, investigar isolamento da fixture antes de alterar regra operacional |
| Políticas de licença | README declara projeto privado/todos os direitos reservados, package.json declara ISC; alinhamento jurídico/comercial não foi definido nesta etapa |

### Priorização (Claude, 14/12/2026; revisar quando houver fato novo)

| Ordem | Pendência | Motivo resumido (gravidade · probabilidade · complexidade · produção) |
| --- | --- | --- |
| 1 | Ativação financeira + homologação (servidores) | Alto impacto financeiro/operacional; estado desconhecido; resolução é **inspeção somente leitura no servidor** pelo responsável (versão, migrations, serviço, backups externos, `TZ`) |
| 2 | Numeração de locais divergente | Erro humano provável e silencioso nos dados; mudança pequena e testável; **aguarda decisão do usuário sobre a ordem** |
| 3 | A17 fuso | Afeta limites de dia/mês em relatórios; se o servidor estiver em São Paulo o impacto é nulo — confirmar no item 1 antes de codar; mudança média com testes em outro `TZ` |
| 4 | Sidecars SQLite versionados | Possível vazamento de dados no repositório; correção simples (`git rm --cached` + commit autorizado), mas o histórico já os contém; avaliar conteúdo sem expor |
| 5 | Guias antigos (README/MONTEIRO_UPDATE) | Baixo risco, baixo custo; fazer junto do item 2 |
| 6 | Vendas antigas sem pagamento detalhado | Financeiro, mas só quando surgir estorno; exige decisão comercial |
| 7 | A14 entrega incerta | Limite estrutural, probabilidade baixa; mitigação cara; manter documentado |
| 8 | Sessões em memória | Reinício perde conversa, sem perda de dados gravados; baixa prioridade |
| 9 | Concorrência em teste | Não reapareceu (794/794); investigar só se voltar |
| 10 | Protetores sem preço | Depende de preços do usuário; não inventar |
| 11 | Grafo antigo | Regenerar só quando uma tarefa usar Graphify |
| 12 | Licença | Jurídico/comercial, sem impacto operacional |

Esses itens não autorizam correções, deploy ou alteração de dados nesta integração.
Não foi identificado um backlog único anterior. A tabela reúne limites registrados
e divergências verificadas, não uma lista completa de desejos comerciais futuros.

## Histórico e problemas resolvidos recuperados

O histórico local tem **103 commits alcançáveis no HEAD**, com primeiro commit em
28/06/2026. Datas/mensagens vêm do Git local; não são um diário completo de sessões.
Leia `git log` por assunto e `git show <hash> -- <arquivo>` ao aprofundar.

| Marco | Conhecimento recuperado e referência |
| --- | --- |
| Junho/julho | Fundação do bot, consultas/seed, Prisma e movimentos; `00d34d7`, migration inicial e README |
| 24/07 | Localização Monteiro e atualização preservando dados; `3acfa21`, MONTEIRO_UPDATE |
| Agosto | Evolução de pagamentos mistos, agrupamento de vendas e nota de prefeitura nas migrations; não inferir motivos de mensagens genéricas |
| Setembro | Pendências, categorias de bateria e comissão por movimento; migrations e `0793383`, `b98aba6` |
| Outubro | Câmaras, cobertos, 10X, protetores, nome e estabilidade WhatsApp; guias específicos |
| 23/10, Lote 1 | Isolamento de testes e proteção contra cancelamento concorrente; `e5d4937`, AUDITORIA_LOTE_1 |
| Lote 2 | Seleção antiga após busca substituída/falha; `ccfb2a1`, AUDITORIA_LOTE_2 |
| Lote 3 | Validação numérica e precisão financeira; `53c379c`, AUDITORIA_LOTE_3 |
| Lotes 4/5 | Restauração validada, estado anterior recuperável e retenção só de cópias verificáveis; `70a6930`, `e48d052` |
| 24/10, A13/A15 | Recepção/acesso coletivo e manutenção de estoque sem restaurar histórico divergente; `249e82e`, `68960e6`, auditorias específicas |
| Encerramento da auditoria | Preço efetivo, recuperação do diário, reserva no dia correto, 10X em baixo estoque, proteção de QR/erros e retenção; `5fff312`, `483775e`, `92a4710`, AUDITORIA_ENCERRAMENTO |
| 30–31/10 | Painel local, logs seguros, QR atual e controle do bot no desenvolvimento; `6ccb36b`, `34df8ec`, `7217256`, `765b8d8`, CONTROL/CONTROL_VALIDATION |
| Novembro | Atualização segura, lockfile via npm ci, leitura de BOM e remoção de bytes nulos em valores NSSM; `cd9679b`, `494305d`, `2703169`, `7769ba6` |
| Financeiro atual | Estornos, retorno físico, fechamento e marcação de comissão; FINANCIAL_RULES/ACTIVATION e testes financeiros; data da migration não comprova data de ativação |
| 07/12 `1964cde` | Atualização confirmada pelo painel, estorno por data, dicas e notificações privadas de pendências; inclui migration de entregas de lembretes |
| 08/12 `bb20309` | Busca moto por medida, instruções e inicialização do painel; conferir diff para detalhes |
| 14/12 `26045ca` | Infraestrutura PDF/fontes Lato, comissões privadas por funcionário, ajustes financeiros e do painel; commit local à frente do tracking |
| 14/12, esta entrega | Memória compartilhada, entradas Codex/Claude, inventário e handoff; nenhuma funcionalidade alterada |

Auditoria geral mais recente: [AUDITORIA_E_OPORTUNIDADES.md](AUDITORIA_E_OPORTUNIDADES.md) (14/12).
Índice de evidências existentes: `AUDITORIA_LOTE_1.md` a `AUDITORIA_LOTE_5.md`,
`AUDITORIA_A13.md`, `AUDITORIA_A15.md`, `AUDITORIA_ENCERRAMENTO.md`,
`DIAGNOSTICO_RECEPCAO.md`, `CONTROL_PLAN.md`, `CONTROL_QR_PLAN.md`,
`CONTROL_VALIDATION.md`. Planos e contagens de testes antigos são históricos.
Tecnologia, relações e justificativas estão em [ARQUITETURA.md](ARQUITETURA.md);
comandos e operação, em [AMBIENTE.md](AMBIENTE.md).

## Limitações da recuperação de conhecimento

Não se recuperou todo o histórico privado de conversas Codex/Claude/Hermes.
Não havia entradas em `.codex/memories` nem memória Claude de projeto identificada
pelo nome consultado. Instruções globais Claude e AGENTS existentes foram consideradas;
não foram abertas credenciais, bancos privados de memória, transcrições ou backups.
Não foi extraído o contrato PDF nem foi reproduzido conteúdo de catálogos reais.
Não houve consulta ao servidor, GitHub remoto, banco instalado ou WhatsApp ao vivo.

Não há confirmação do estado operacional atual, de migrações instaladas, da política
final de deploy por unidade ou de ferramentas autenticadas no Claude. Preservar essa
distinção; não substituir informação ausente por lembrança inventada.
