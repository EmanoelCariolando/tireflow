# Ambiente, ferramentas e operação

Inventário local de **14/12/2026**. Leia [o protocolo compartilhado](CONTEXTO_COMPARTILHADO.md)
antes de executar comandos. Este documento não autoriza manutenção de produção.

## Localização e acesso pelo Claude

- Ambiente confirmado: **Windows local, PowerShell**, sem WSL/container/host remoto
  envolvido neste checkout. O sandbox limita o processo do Codex, não torna o
  diretório um projeto remoto. A pasta está dentro do OneDrive; isso não coordena agentes.
- Raiz e repositório: `C:\Users\Emano\OneDrive\Documents\tireflow`.
- Fontes: `C:\Users\Emano\OneDrive\Documents\tireflow\src`.
- Schema/migrations: `C:\Users\Emano\OneDrive\Documents\tireflow\prisma`.
- Documentação: `C:\Users\Emano\OneDrive\Documents\tireflow\docs` e `README.md`.
- Origin sanitizado: `https://github.com/EmanoelCariolando/tireflow.git`.
- Branch capturada: `feat/estorno-por-data`; HEAD `26045ca251846d90231a12ede24bd1e2ec49eb54`.
  A branch padrão da referência local `origin/HEAD` é `master`; não troque de branch
  por esse motivo. Confira o estado vivo em cada sessão.

No PowerShell do usuário, para abrir a pasta original, sem clone:

```powershell
Set-Location -LiteralPath 'C:\Users\Emano\OneDrive\Documents\tireflow'
claude
```

O executável instalado foi validado diretamente, com `--version`, fora do sandbox,
retornando **2.1.302 (Claude Code)** e código 0. Se o atalho `claude` não resolver,
o comando com o caminho real identificado é:

```powershell
Set-Location -LiteralPath 'C:\Users\Emano\OneDrive\Documents\tireflow'
& 'C:\Users\Emano\AppData\Local\Microsoft\WinGet\Packages\Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe\claude.exe'
```

Esse caminho do pacote pode mudar após atualização do WinGet; o comando normal
`claude` é a entrada habitual. O link encontrado está em
`C:\Users\Emano\AppData\Local\Microsoft\WinGet\Links\claude.exe`.
No sandbox, o link falhou com `Não há aplicativos associados ao arquivo especificado
para esta operação`; o alvo direto falhou com `Acesso negado`. Em ambos o processo
não iniciou, sem exit code nativo disponível. A chamada externa pontual de versão
passou; não foi necessário reparar, instalar, elevar permanentemente ou mudar permissões.
Login e sessão interativa de desenvolvimento ainda não foram testados.

O `CLAUDE.md` da raiz importa apenas `@docs/CONTEXTO_COMPARTILHADO.md`; os mapas
maiores são consultados por assunto. Essa organização usa o mecanismo documentado
de [memória/imports](https://code.claude.com/docs/en/memory). A abertura por `claude`
segue a [referência oficial da CLI](https://code.claude.com/docs/en/cli-reference),
consultada também via Context7. Não depende de instalar plugin de memória.

Esta pasta pode ser acessada pelo Claude local com a conta Windows do usuário.
Uma sessão Claude na nuvem não recebe acesso ao disco C: por esse comando; nessa
situação, use o Claude local ou compartilhe código/documentação por repositório
autorizado. Arquivos ainda não commitados não aparecerão em um clone remoto.
Não envie `.env`, banco ou sessão WhatsApp para fornecer contexto.

## Configurações e memórias existentes

| Local | Uso e tratamento |
| --- | --- |
| `.env` | Presente; configuração real, ignorada; conteúdo não lido nem copiado |
| `.env.example`, `src/config/env.ts` | Contrato de variáveis, validações e defaults sem precisar abrir segredos |
| `control.config.example.json`, `src/control/config.ts` | Contrato do painel; `control.config.json` não existe neste checkout |
| `package.json`, `package-lock.json`, `tsconfig.json` | Scripts, versões travadas e compilação |
| `prisma/schema.prisma`, `prisma/migrations/` | Contrato do banco; não usar banco operacional para descobrir arquitetura |
| `.gitignore` | Exclusões de configuração, sessões e dados; conferir antes de versionar novos arquivos |
| `AGENTS.md`, `CLAUDE.md`, `docs/` | Instruções e memória comuns, preparadas nesta entrega |
| `docs/superpowers/plans/2026-10-31-control-local.md` | Plano histórico do painel; não é estado atual |
| `graphify-out/GRAPH_REPORT.md`, `graph.json` | Grafo já existente, relatório datado de 01/11/2026; pode omitir mudanças recentes |
| `.agents/` | Diretório presente, sem arquivos encontrados nesta inspeção |
| `C:\Users\Emano\.claude\CLAUDE.md` | Preferências globais do usuário, consultadas; não alteradas |
| `C:\Users\Emano\.claude\settings.json`, `plugins/`, `skills/` | Plugins/skills locais do Claude; somente nomes de ferramentas foram inventariados |
| `C:\Users\Emano\.codex\config.toml`, `skills/`, `plugins/` | Configuração/ferramentas do Codex; somente seções MCP/nomes relevantes inventariados |
| `C:\Users\Emano\.codex\memories` | Diretório consultado, sem entradas |
| `C:\Users\Emano\.claude\projects` | Nenhuma entrada com `tireflow` no nome encontrada; outras localizações não excluídas |

Não foram abertos arquivos de autenticação, bancos privados de memória, transcrições
brutas ou logs operacionais. Históricos integrais dos chats não estão transferidos.
Dados reais dos catálogos, contratos, arquivos de recuperação e backups não foram
reproduzidos. O Git e os documentos técnicos fornecem o histórico verificável.

Variáveis principais, **somente os nomes**: `NODE_ENV`, `DATABASE_URL`, `BRANCH_NAME`,
`WHATSAPP_SESSION_NAME`, `WHATSAPP_AUTH_DATA_PATH`, `WHATSAPP_OFFICIAL_GROUP_ID`,
`CHROME_EXECUTABLE_PATH`, `WHATSAPP_WEB_VERSION`, `WHATSAPP_DEBUG`,
`WHATSAPP_HEADLESS`, `ALLOW_PRIVATE_TEST_MODE`, `BOSS_PRIVATE_NUMBER`, `OWNER_PHONE`,
`DAILY_REPORT_TIME`, `DAILY_TIPS_ENABLED`, `DAILY_TIPS_TIMES`, `MONTHLY_REPORT_TIME`,
`MONTHLY_COMMISSION_PERCENT`, `INVENTORY_LOCATIONS_ENABLED`, `BACKUP_ROOT`,
`BACKUP_RETENTION`, `LOG_MAX_BYTES`, `LOG_RETENTION_DAYS`, `LOG_TO_CONSOLE`,
`HEALTH_LOG_INTERVAL_MINUTES`. A aplicação carrega `.env` localmente, exceto nos testes;
o agente não deve transmitir os valores pelo contexto nem substituir o arquivo existente.

## Ferramentas disponíveis e portabilidade

| Ferramenta | Evidência e compartilhamento |
| --- | --- |
| Git, Node, npm | Executáveis locais e versões conferidas; utilizáveis pelos dois agentes |
| TypeScript, tsx, Prisma, PDFKit, SDK WhatsApp | Dependências presentes em `node_modules` e lockfile; usar scripts locais, sem duplicar instalação |
| Testes | `node:test`, assertions/mocks e bancos descartáveis; entrada obrigatória `scripts/run-tests.cjs` via npm |
| Análise estática | `npm.cmd run typecheck`, TS estrito; não foram encontrados scripts de ESLint/Prettier no pacote |
| TypeScript LSP | `typescript-language-server.ps1` no PATH e plugin `typescript-lsp` habilitado no Claude; handshake do editor não testado |
| Graphify | `C:\Users\Emano\.local\bin\graphify.exe`, skill Codex e plugin/skill Claude; grafo compartilhável como auxílio, com revisão de conteúdo e atualidade |
| Context7 | Ferramentas MCP disponíveis e consulta bem-sucedida nesta sessão; plugin habilitado/registrado no Claude, conexão deste último não testada |
| Ponytail | Skills disponíveis ao Codex; plugin habilitado/registrado no Claude; avaliação de simplicidade opcional, não requer serviço duplicado |
| Superpowers | Plugin habilitado/registrado no Claude e plano histórico no projeto; não presumir o mesmo conjunto no Codex |
| Hermes | `C:\Users\Emano\AppData\Local\hermes\bin\hermes.exe` no PATH; seção `[mcp_servers.hermes]` no Codex e bridge exposta nesta sessão; não acionado nesta tarefa |
| Claude Code | Versão 2.1.302 validada; plugins globais presentes, sem nova sessão/modelo acionado |
| Chrome | `C:\Program Files\Google\Chrome\Application\chrome.exe` presente; não iniciado para esta integração |
| NSSM | Não encontrado no PATH nem no caminho convencional `C:\Tools\nssm\win64\nssm.exe`; disponibilidade real no servidor não inspecionada |
| Memória | Arquivos Markdown e Git são compartilháveis; histórico privado, MCPs, autenticação e skills não passam automaticamente de um host para outro |

**Conferência do Claude Code (desktop, 14/12/2026)** — testado = executado nesta sessão:

| Ferramenta | Situação no Claude |
| --- | --- |
| Git 2.56, leitura do GitHub | Testado: `ls-remote` respondeu; remoto `feat/estorno-por-data` em `bb20309` |
| `gh` (GitHub CLI) | Indisponível (fora do PATH); PR/issues exigiriam instalação autorizada |
| Node 26.13, npm 11.2, TS 6.0.3, Prisma 6.19.3 | Testados: typecheck, suíte, `prisma validate` (só schema) e `npm ls` |
| TypeScript LSP | Testado: definição entre arquivos funciona; `findReferences` pode ser incompleto, confirmar com Grep |
| Graphify | Testado: `graphify query` lê o grafo antigo (1711 nós, 01/11) |
| Context7 | Testado: consulta MCP respondeu |
| Superpowers, Ponytail, Playwright, skills | Carregados na sessão; usar por tarefa |
| Hermes | Executável presente; **sem MCP Hermes no Claude** e não executado (exige aprovação pontual, AGENTS.md) |
| Memória | Compartilhada = `docs/` + Git; memória privada do Claude só para preferências |
| Agentes/subagentes | Disponíveis; usar só quando o usuário pedir ou a busca for ampla |
| NSSM | Ausente nesta máquina |

Checkout local contém `data/tireflow.db`, `data/wwebjs_auth` e `prisma/dev.db` (não
abertos). Por isso `npm.cmd run dev`/`control:local` aqui podem usar sessão WhatsApp e
dados reais: só com autorização explícita. Seis variáveis do exemplo não estão no
`.env` local (usam defaults de `env.ts`; conferido só por nome).

Outros plugins habilitados no Claude: `playwright`, `frontend-design`, `impeccable`,
`ui-ux-pro-max`, `remotion`, `hyperframes`. Não são dependências de runtime do TireFlow
e não foram testados nesta tarefa. Skills Claude locais também incluem `animate`,
`choreograph`, `pick-ui-library`, `ponytail-audit`, `readonly-codebase-audit` e
`review-animations`. Nenhuma foi instalada ou executada por esta transferência.
No Codex, skills úteis incluem `ce-handoff`, `ce-debug`, `ce-code-review`, `ce-proof`,
`ce-simplify-code`, `ce-worktree`, Graphify e Ponytail; são opcionais por tarefa.

Não há `.mcp.json`, `.claude/` ou `.codex/` de projeto neste checkout. As seções
globais MCP JSON do Claude consultadas não listaram servidores; plugins podem
fornecê-los por outro mecanismo. As ferramentas/apps disponíveis na sessão do
Codex pertencem ao host e não significam serviços instalados para o Claude.
Não copiar configurações com tokens; não registrar novo servidor sem necessidade.
Hermes segue integralmente `AGENTS.md`: o teste básico antigo não valida o fluxo
restrito de revisão; cada chamada externa exige aprovação específica.

## Scripts existentes

Execute na raiz. Comandos abaixo são inventário, não uma sequência de instalação.

| Comando npm (`npm.cmd run ...`, salvo `test`/`start`) | Efeito |
| --- | --- |
| `typecheck` | TS sem emissão; validação estática executada nesta entrega |
| `test` | `npm.cmd test`; runner em temporário, ambiente sintético e bloqueio de rede/WhatsApp |
| `build` | Compila TS e copia ativos do painel para `dist`; sobrescreve artefatos gerados |
| `check` | Tipos + testes + build + validação Prisma; não foi executado como agregado nesta entrega |
| `dev`, `start` | Bot real por tsx ou build; pode acessar configurações/dados/WhatsApp reais |
| `control:dev`, `control`, `control:local` | Painel; local usa bot real em 4282, modo NSSM em 4280; 4281 é laboratório histórico |
| `check:runtime` | Acessa instalação e pode criar diretórios/configurar WAL; não executar em produção como mera análise |
| `prisma:generate` | Gera cliente local; não substitui aplicação das migrations |
| `prisma:migrate` | `migrate dev`, exclusivo de banco de desenvolvimento descartável |
| `prisma:migrate:deploy`, `prisma:studio` | Aplicação de migrations e editor de dados; requerem destino/escopo conferidos |
| `backup`, `restore` | Snapshot de banco/fotos e restauração operacional; ler guias e autorização |
| `seed:products` | Carga inicial; não usar para atualização de banco existente |
| `import:motorcycle-tires`, `import:retreaded-tires`, `import:protectors` | Importadores com conferência/aplicação; CSVs datados e regras por filial |
| `sync:locations`, `sync:stocks`, `sync:catalog` | Sincronização específica; sem `--apply` planeja, com aplicação modifica dados |
| `clear:location-stock`, `restore:location-stock` | Manutenção seletiva de estoque, não substitui estorno comercial |
| `postinstall` | Aplica os três patches do WhatsApp; altera dependência instalada |
| `repair:whatsapp` | Busca pacote original, valida/aplica patches e troca arquivos com backup |
| `service:install`, `service:remove` | Administração de serviço Windows; não executar nesta integração |

Exemplos de desenvolvimento para uma tarefa futura autorizada: `npm.cmd run dev`
ou `npm.cmd run control:local`, nunca duas instâncias usando o mesmo banco/sessão.
Seleção de testes: `npm.cmd test -- tests/financialWorkflow.integration.test.ts`.
Nunca usar `tsx --test` diretamente: contorna `offline.cjs`, `.env` sintético e cópia
isolada. Não há script npm próprio para `importInnerTubes.ts` e
`importTenInstallmentPrices.ts`; consulte suas fontes/guias antes de usá-los.

## Infraestrutura, deploy e recuperação documentados

Hospedagem descrita em [PRODUCTION.md](PRODUCTION.md), [NSSM.md](NSSM.md) e
[CONGO_ON_MONTEIRO_SERVER.md](CONGO_ON_MONTEIRO_SERVER.md): Windows, Node direto em
NSSM, Chrome local, banco/arquivos por filial. Guias citam `C:\sistems\tireflowmtr`
e `C:\sistems\tireflowcongo`; outros exemplos usam `C:\TireFlow\...`. São caminhos
documentados do servidor, **não verificados agora**, e não substituem a raiz local.
Não foi identificada pipeline CI/CD entre os arquivos versionados; não há evidência
consultada que confirme um serviço de nuvem ou topologia operacional atual.

- Atualização por painel: `src/control/applyUpdate.ts` e [CONTROL.md](CONTROL.md).
  Confere branch/árvore, commit escolhido e avanço seguro, para serviço quando
  aplicável, cria backup na versão anterior, atualiza dependências/build/Prisma,
  migra e valida. Guarda marcador em caso de instalação parcial; não há rollback
  financeiro automático. Não remover marcador sem conferir instalação/backup.
- Atualização por terminal: `scripts/update-server.ps1`, com parada, backup antes
  de baixar código, `pull --ff-only`, `npm ci`, migrations, cliente e checks.
  Requer manutenção autorizada. Guias antigos mostram sequências diferentes;
  conferir script, schema instalado e [FINANCIAL_ACTIVATION.md](FINANCIAL_ACTIVATION.md)
  antes de seguir qualquer sequência. Não executar seed nem reset como atualização.
- Backup: `src/database/backup.ts` usa snapshot SQLite consistente (`VACUUM INTO`),
  fotos e manifesto v1 verificado. Não inclui `.env`/autenticação WhatsApp. Retenção
  só elimina cópias verificáveis da mesma filial; inválidos/incompatíveis são preservados.
- Agendamento: [DAILY_BACKUPS.md](DAILY_BACKUPS.md), scripts de tarefa Windows e
  `run-scheduled-backup.ps1`; backups por filial, destino externo, sem reiniciar bot.
  Instalação real dessas tarefas não foi consultada.
- Restauração: [AUDITORIA_LOTE_4.md](AUDITORIA_LOTE_4.md), staging/validação de
  schema, filial, manifesto, integridade e fotos; preserva estado anterior e bloqueia
  startup se interrompida. Manter serviço e escritores parados durante restauração.
  Backup antigo requer ferramentas/schema compatíveis, especialmente no financeiro.
- Recuperação seletiva de localização: [MONTEIRO_UPDATE.md](MONTEIRO_UPDATE.md) e
  [AUDITORIA_A15.md](AUDITORIA_A15.md), com recusa de históricos divergentes.
- Cópia no mesmo disco não protege contra perda do disco; o guia recomenda cópia
  externa e ensaio periódico. Existência/qualidade dessas cópias reais não foi validada.

Painel é somente `127.0.0.1`, com Host/Origin exatos, CSRF e operações pré-definidas;
não é portal multiusuário autenticado. QR fica em memória/canal loopback autenticado,
descritor local sensível e sem cache no navegador. Não exponha painel por túnel ou
firewall e não copie seus descritores para memória. Veja [CONTROL.md](CONTROL.md).
