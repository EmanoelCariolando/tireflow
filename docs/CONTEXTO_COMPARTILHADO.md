# Memória compartilhada — TireFlow

Fonte comum de orientação para Codex e Claude Code. Criada em **14/12/2026** por
solicitação do usuário, a partir do checkout local e do histórico Git até `26045ca`.
Não contém credenciais nem cópias de dados operacionais.

## Leitura inicial e autoridade

1. Leia este protocolo e [ESTADO_ATUAL.md](ESTADO_ATUAL.md) antes de alterar arquivos.
2. Consulte [ARQUITETURA.md](ARQUITETURA.md) para localizar módulos, modelos e regras.
3. Consulte [AMBIENTE.md](AMBIENTE.md) para ferramentas, comandos e limites operacionais.
4. Leia a documentação específica indicada nesses mapas e o código/testes envolvidos.
5. Para a transferência inicial, use [o handoff de 14/12/2026](handoffs/2026-12-14-codex-claude.md).

`AGENTS.md` é a entrada do Codex; `CLAUDE.md` é a entrada do Claude. Ambos apontam
para esta fonte. O conteúdo de Hermes em `AGENTS.md` continua válido; o Claude deve
consultá-lo antes de qualquer delegação a Hermes. Instruções atuais do usuário têm
prioridade sobre a documentação. Memórias privadas dos agentes são auxiliares:
decisões que afetam a equipe precisam ficar nesta documentação.

**Confirmado** significa observado no checkout, Git, configuração sem segredos ou
comando registrado. **Documentado** significa descrito em um guia, sem inspeção da
instalação operacional. **A verificar** não pode ser tratado como fato de produção.
Uma divergência entre código, guia e pedido do usuário deve ser explicitada;
não transforme automaticamente um comportamento encontrado em regra desejada.

## Protocolo de trabalho

- Ao iniciar, execute `git status --short --branch`, `git diff --stat`,
  `git diff --name-only`, `git ls-files --others --exclude-standard` e
  `git log -5 --oneline`. Inspecione apenas os diffs necessários, sem imprimir
  arquivos sensíveis. Registre branch, HEAD, tarefa, agente e arquivos pretendidos
  na seção de trabalho em andamento de `ESTADO_ATUAL.md`.
- Compare com o último checkpoint. O Git não identifica qual agente escreveu um
  arquivo: confirme pelo registro e pelo diff; autoria de alterações locais é
  desconhecida quando não há evidência. Preserve todo trabalho anterior.
- No checkout original, use **um agente escrevendo por vez**. Antes da passagem,
  encerre edições e comandos mutáveis, registre o checkpoint e libere os arquivos.
  Não execute checkout/reset/clean/stash, não apague arquivos e não substitua
  mudanças locais para obter uma árvore limpa. Se houver sobreposição, coordene
  a tarefa com o usuário antes de editar os trechos afetados.
- Trabalho paralelo só com divisão explícita de arquivos ou branches e worktrees
  de desenvolvimento separados. Uma branch sozinha não isola o mesmo diretório.
  Não crie worktrees como rotina, não mova o usuário de branch e não copie `.env`,
  banco, sessões ou uploads para eles. Integre apenas após revisão dos diffs e
  testes, com autorização para commits/merge quando necessária. **Worktrees não
  são o isolamento exigido para Hermes.** OneDrive também não é um lock entre agentes.
- Investigue a causa raiz e preserve as funcionalidades e regras existentes.
  Prefira a menor mudança completa; evite dependências, serviços e abstrações sem
  necessidade. Prioridades: desempenho, estabilidade, segurança e simplicidade.
- Use os testes adequados via `npm.cmd test -- tests/ARQUIVO.test.ts` (substitua
  pelo arquivo existente); não invoque o runner TypeScript diretamente. Para
  mudanças em dinheiro, estoque ou autorização, inclua regressão relevante e
  validação de integridade. Confira tipos. Execute a suíte completa quando o
  alcance justificar, sem tarefas pesadas concorrentes.
- Registre decisões importantes junto do motivo e evidência em `ARQUITETURA.md`
  ou no guia específico. Atualize o estado, pendências e validações ao encerrar.
  Não recopie o histórico inteiro: Git guarda o detalhe; o checkpoint guarda a
  intenção, limitações e a próxima ação.
- Informe os arquivos modificados, os testes executados e seus resultados reais.
  Falha ou verificação não executada deve ficar explícita; resultado histórico não
  equivale a teste executado agora. O agente seguinte deve conferir o estado vivo.

## Segurança e escopo autorizado

Esta integração autoriza análise e documentação. **Não autoriza** deploy, alteração
do banco operacional, migração real, reinício do bot/serviços, instalação de
dependências, exclusão de arquivos, commits ou pushes. Tarefas futuras dependem
do escopo que o usuário solicitar; ler um procedimento não autoriza executá-lo.

- Nunca exponha `.env`, tokens, telefones, JIDs, QR real, credenciais, dados de
  vendas/funcionários/clientes, sessões ou backups em conversa ou memória.
- Os processos locais usam as configurações já presentes; o agente não precisa
  recebê-las por chat. Para mapear configuração, leia o código e exemplos públicos,
  ou obtenha somente nomes de variáveis/presença/validação com valores ocultos.
  Não execute `Get-Content .env`, dumps de ambiente ou configurações globais cruas.
- Não substitua `.env` a partir do exemplo em uma instalação existente. Não altere
  permissões, autenticação ou configurações globais para facilitar testes.
- Não inicie o bot para validar documentação: mesmo desenvolvimento e o painel
  local podem usar banco, sessão e destinatários reais.
- Antes de editar `AGENTS.md`, crie backup com nome único, conforme sua regra
  existente. Nunca envie código ou dados ao Hermes fora das condições desse arquivo.

## Preferências duradouras e origem

- **Pedido de 14/12/2026:** os dois agentes trabalham na pasta original, compartilham
  contexto, evitam duplicação e preservam a operação comercial; documentação simples
  e carregada por assunto para reduzir tokens. Nenhum commit/push/deploy nesta etapa.
- **Diretrizes permanentes da equipe, 14/12/2026** (complementam o protocolo acima):
  Codex e Claude são desenvolvedores equivalentes do mesmo projeto, com autonomia
  técnica para escolher a implementação **dentro da tarefa pedida**. Problema fora da
  tarefa vira pendência em `ESTADO_ATUAL.md`, sem correção não autorizada. Preservar
  também a identidade visual (PDFs, painel, mensagens) e avaliar o impacto nas duas
  unidades (Congo e Monteiro) em toda mudança. Evitar paliativos e código duplicado.
  Antes de compactar contexto, trocar de sessão ou passar a vez, gravar no checkpoint
  o que ainda não estiver em `docs/`/Git. Responder pelo próprio projeto o que for
  verificável; perguntar só decisões do usuário. Sem instalar ferramentas ausentes
  (ex.: `gh`, NSSM) até novo pedido; usar os recursos existentes.
- **Pedido de 01/01/2027:** depois de uma atualização, o bot avisa o grupo do que mudou, só com
  o que quem está no grupo percebe nas mensagens. Toda mudança assim ganha uma linha simples em
  `src/services/groupNewsCatalog.ts`, no mesmo commit. Mudança interna, do painel, de backup, de
  segurança ou vista só pelo dono/patrão **não** entra; sem linha nova, o bot não avisa nada.
- **AGENTS.md existente:** Codex coordena a assistência de Hermes e verifica suas
  sugestões; contexto sanitizado, execução restrita e aprovação pontual externa.
- **Instruções globais locais do Claude, consultadas em 14/12:** localizar antes de
  ler, evitar releituras/históricos integrais, uma tarefa pesada por vez, causa raiz,
  menor diff completo, testes e checkpoint; usar ferramentas quando trouxerem valor.
  O arquivo global permanece em `C:\Users\Emano\.claude\CLAUDE.md` e não foi alterado.
- **Documentação comercial existente:** não executar seed para atualizar instalação
  com histórico; preservar cotação/histórico financeiro; não inventar preços ausentes
  de catálogos; manter unidades operacionais independentes. Veja os guias vinculados.

Preferências adicionais de conversas antigas não recuperadas não devem ser inventadas.
