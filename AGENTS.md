## Contexto compartilhado do TireFlow

- Antes de alterar o projeto, leia `docs/CONTEXTO_COMPARTILHADO.md` e `docs/ESTADO_ATUAL.md`.
- Use `docs/ARQUITETURA.md` e `docs/AMBIENTE.md` como mapas para código, regras e operação. O Claude usa a mesma fonte por `CLAUDE.md`.
- Preserve mudanças locais, coordene a posse dos arquivos e atualize o checkpoint conforme o protocolo compartilhado. As restrições de Hermes abaixo permanecem válidas.

## Hermes como agente auxiliar

- Codex é o agente principal: decide, edita os arquivos, executa os testes e verifica os resultados. Hermes auxilia com análises pequenas, revisão de lógica, explicações e sugestões de testes; suas sugestões devem ser conferidas pelo Codex.
- Delegue essas tarefas quando houver economia real de tokens ou benefício técnico claro. Use `hermes -z "<tarefa curta e contexto sanitizado>"`, observando as restrições abaixo. Evite consultas triviais, repetidas ou sem escopo definido. Peça respostas concisas, preferencialmente até 5 linhas, com achado, evidência e sugestão quando aplicável.
- Para cada chamada fora do sandbox, solicite aprovação específica pelo mecanismo oficial do Codex (`sandbox_permissions: "require_escalated"`), limitada ao comando e aos argumentos daquela execução. Não configure `prefix_rule`, não conceda aprovações permanentes e não desative o sandbox globalmente. A validação anterior não autoriza novas chamadas.
- Use Graphify quando relações entre arquivos ajudarem a análise e Ponytail para avaliar simplicidade e mudanças mínimas. São opcionais: não instale dependências nem gere um grafo apenas para delegar. Codex pode fornecer resultados sanitizados dessas ferramentas ao Hermes.
- Nunca envie segredos, credenciais ou dados reais no prompt, nos arquivos, no histórico ou em resultados de ferramentas. Prepare uma cópia temporária independente, fora do projeto, contendo somente os trechos necessários, previamente revisados e sanitizados. Não copie `.env*`, credenciais, bancos, sessões, logs, uploads, backups, `.git` ou grafos sem revisão. Use dados sintéticos nos exemplos.
- Hermes deve executar exclusivamente na cópia isolada e somente leitura, sem alterar ou acessar o projeto original. Não use links simbólicos, junctions, hard links ou um worktree que compartilhe metadados com o original. Marque os arquivos da cópia como somente leitura; isso sozinho não constitui uma sandbox.
- Para revisão de trechos fornecidos no prompt, execute a partir da cópia: `hermes --safe-mode --toolsets clarify --model "<modelo existente>" --provider "<provedor existente>" -z "<tarefa curta e contexto sanitizado>"`. Esse conjunto não oferece ferramentas de arquivos ou terminal; `--safe-mode` desativa customizações, plugins, MCP e a injeção de regras e memórias. O modo seguro exige modelo explícito. Use o modelo/provedor já configurado por opções desta execução, sem alterar configurações persistentes. Autenticação existente serve apenas ao cliente local e nunca deve entrar no contexto enviado ao modelo.
- Codex lê a cópia sanitizada e inclui apenas o contexto necessário no prompt, pois o comando acima não permite ao Hermes ler arquivos. Reitere no prompt: somente analisar, não executar comandos, não modificar arquivos e responder em até 5 linhas. Não retome sessões anteriores nem habilite ferramentas adicionais nesse fluxo.
- Para consultas que realmente exijam ferramentas, só delegue depois de estabelecer uma sandbox efetiva que exponha apenas a cópia sanitizada em leitura e bloqueie o projeto original. Se isso não estiver disponível, Codex executa a consulta e envia somente o resultado sanitizado pelo fluxo restrito acima.
- Preserve configurações existentes. Antes de editar este `AGENTS.md`, crie uma cópia de segurança com nome único. Não instale dependências, não faça deploy e não altere arquivos de produção como parte da configuração ou do teste de delegação.
- No teste, use uma tarefa pequena com conteúdo sintético, confira o código de saída e a resposta e compare os hashes dos arquivos da cópia antes/depois. Somente Codex aplica qualquer mudança aprovada ao projeto original.
- Se houver falha no sandbox, a execução externa depende de aprovação específica conforme a regra acima. Se o mecanismo não estiver disponível ou a execução aprovada falhar, reporte o bloqueio, a mensagem exata e o código de saída. Não reinicie serviços, altere permissões, atualize o Hermes ou enfraqueça o isolamento para concluir a delegação.

### Teste de configuração — 2026-11-02

- Tarefa: revisar uma função sintética `average(values)` e identificar o caso de lista vazia, com resposta de até 4 linhas; nenhuma informação real do projeto foi enviada.
- A cópia temporária independente continha apenas estas instruções e o exemplo sintético, ambos marcados como somente leitura. A chamada usou modo seguro, ferramentas restritas e modelo/provedor existentes.
- Resultado inicial: código de saída 1, sem resposta de análise. O gateway retornou `gateway_elevated`: estava executando como administrador e o cliente desta sessão não conseguiu acessá-lo. Naquela execução, a delegação não foi validada; nenhuma configuração foi alterada para contornar o bloqueio.

### Validação da integração Codex → Hermes — 2026-11-02

- Fora do sandbox, mediante aprovação pontual pelo mecanismo oficial do Codex, `hermes.exe --version` retornou Hermes v0.22.5 e código de saída 0.
- Uma segunda chamada, com aprovação específica, executou `hermes -z "Responda apenas: DELEGACAO_OK"` e recebeu `DELEGACAO_OK`, com código de saída 0 e sem erros exibidos.
- Esse teste sintético valida a chamada básica fora do sandbox; não valida a revisão com modo seguro e ferramentas restritas. Não foram concedidas permissões permanentes. Cada nova chamada externa exige sua própria aprovação, preservando as restrições de sanitização e isolamento acima.
