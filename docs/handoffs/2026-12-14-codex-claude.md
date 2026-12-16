---
artifact_contract: "ce-handoff/v1"
created_at: "2026-12-14T23:46:06Z"
title: "Integração TireFlow: Codex e Claude Code"
summary: "Contexto técnico compartilhado, limites de operação e entrada no checkout Windows original"
keywords: ["tireflow", "claude", "codex", "continuidade"]
cwd: "C:/Users/Emano/OneDrive/Documents/tireflow"
resume_focus: "Assumir a próxima tarefa do usuário preservando código, dados e documentação comum"
repository: "https://github.com/EmanoelCariolando/tireflow.git"
repo_root_sha: "00d34d79dc9c7267e62edfdc4f7b433cf8862e06"
branch: "feat/estorno-por-data"
head: "26045ca251846d90231a12ede24bd1e2ec49eb54"
---

# Transferência inicial — 14/12/2026

Retrato desta entrega; atualizações futuras pertencem a
[ESTADO_ATUAL.md](../ESTADO_ATUAL.md). Documento persistente no projeto, privado,
sem commit nesta etapa. Não inclui segredos. O acesso depende de poder ler o disco
local; o clone remoto ainda não contém estes arquivos. Não recriar a aplicação.

## Intenção e trabalho concluído

**O usuário pediu** integrar os dois agentes ao código original, transferir contexto,
compartilhar uma fonte comum e preservar a operação comercial. Autorizou análise e
documentação; vedou alteração funcional, produção, deploy, instalação desnecessária,
exclusão, sobrescrita de mudanças locais, commit e push.

**O Codex realizou** inventário do checkout, histórico local, schema, fontes/testes,
guias e instruções acessíveis sem dados reais; preparou protocolo e mapas comuns.
Escolheu documentos curtos de entrada e mapas por assunto, aproveitando os guias
existentes. Não executou Hermes por não haver benefício que justificasse delegação
nesta tarefa. Não modificou ferramentas, serviços ou configurações globais.

## Referências para orientação

- `AGENTS.md`: mantém integralmente as regras anteriores de assistência Hermes;
  recebeu apontamento para a fonte comum, após backup com nome único verificado.
- `CLAUDE.md`: entrada nova para Claude, com import do protocolo comum.
- `docs/CONTEXTO_COMPARTILHADO.md`: leitura inicial, regras de colaboração, autorização
  e preferências do usuário com indicação de origem.
- `docs/ARQUITETURA.md`: componentes, relacionamentos, dinheiro/estoque, WhatsApp,
  comandos, automação, PDF e justificativas com ponteiros às fontes.
- `docs/AMBIENTE.md`: caminhos reais, comandos, ferramentas por host e operação segura.
- `docs/ESTADO_ATUAL.md`: branch/HEAD, validação atual, pendências, histórico e campos
  para checkpoint do próximo agente. É o documento a atualizar ao encerrar tarefas.
- `docs/FINANCIAL_RULES.md` e `docs/FINANCIAL_ACTIVATION.md`: invariantes de comissões,
  estornos/retornos/fechamentos e limites de ativação/rollback; não aplicar ao banco real.
- `docs/CONTROL.md`, `PRODUCTION.md`, `DAILY_BACKUPS.md`: procedimentos operacionais,
  não autorização para executá-los. Guias antigos podem divergir do código atual.

## Estado e verificação capturados

Branch `feat/estorno-por-data`, HEAD `26045ca`, um commit à frente do tracking local,
um único worktree. Árvore inicialmente limpa; ao concluir, mudanças apenas em
instruções/documentação, sem commit. Não houve fetch, portanto o remoto pode divergir.

`npm.cmd run typecheck`: código 0. `npm.cmd test`: código 0, 794 testes aprovados,
zero falhas/cancelados/ignorados, em aproximadamente 178s, pelo runner isolado.
Build/check agregado/diagnóstico operacional e interface visual não foram executados.
Executável Claude instalado: 2.1.302; versão validada fora do sandbox, código 0.
Não foi iniciada sessão de desenvolvimento no Claude nem confirmado seu login.

Pendências principais: estado real das instalações e ativação financeira desconhecido;
limites A14 de entrega e A17 de fuso; sessões em memória; guias/grafo anteriores a
mudanças recentes; protetores sem preço; sidecars SQLite já versionados. Lista e
evidências estão no estado atual; nenhuma dessas tarefas foi iniciada.

Conhecimento de chats antigos não acessível não foi inventado. Documentação comum
foi criada com a skill `ce-handoff`, adaptada ao destino persistente solicitado;
não depende de a mesma skill estar instalada no Claude.

## Abrir no Windows

```powershell
Set-Location -LiteralPath 'C:\Users\Emano\OneDrive\Documents\tireflow'
claude
```

Se o link do PATH falhar, use o executável real indicado em `docs/AMBIENTE.md`.
Nenhum clone/WSL/reconstrução é necessário. A limitação de execução observada dentro
do sandbox do Codex não impede o acesso do Claude local à pasta Windows.

## Prompt pronto para copiar e colar no Claude Code

```text
Assuma a continuidade do TireFlow na pasta original:
C:\Users\Emano\OneDrive\Documents\tireflow

Leia CLAUDE.md, docs/CONTEXTO_COMPARTILHADO.md e docs/ESTADO_ATUAL.md.
Consulte docs/ARQUITETURA.md e docs/AMBIENTE.md por assunto; este handoff está em
docs/handoffs/2026-12-14-codex-claude.md. Antes de usar Hermes, leia AGENTS.md.

Confira raiz, branch, HEAD, git status, diffs e arquivos novos antes de editar.
A referência capturada em 14/12/2026 era feat/estorno-por-data, HEAD 26045ca,
um commit à frente do tracking local; confira o estado vivo. Preserve toda
alteração local, inclusive os documentos novos ainda não commitados pelo Codex.
Não clone nem recrie o projeto. Use a documentação comum como fonte de contexto;
não trate informação não verificada como fato de produção.

Coordene quem está editando cada arquivo. Um escritor por vez no checkout
original; trabalho simultâneo exige divisão explícita ou worktrees de dev
isolados, sem copiar configurações, bancos ou sessões reais. Investigue causa
raiz, preserve regras de estoque, reservas, cotações, pagamentos e comissões,
e priorize simplicidade, desempenho, estabilidade e segurança.

Não exponha .env, tokens, telefones, JIDs, QR, sessões ou dados comerciais.
Não inicie bot/serviços, não altere banco real, não migre, instale dependências,
remova arquivos, faça deploy, commit ou push como parte desta integração.
Uma futura intervenção depende do escopo que eu autorizar. Use as configurações
existentes localmente, sem pedir credenciais pelo chat nem copiá-las para memória.

Nos trabalhos de código autorizados, execute testes adequados exclusivamente
pelo npm.cmd test e confira tipos. A última validação foi typecheck e 794 testes
aprovados; isso não certifica produção. Ao terminar, informe arquivos alterados,
testes e limites; atualize docs/ESTADO_ATUAL.md e decisões/regras pertinentes.

Primeiro apresente sua leitura do estado e das pendências sem modificar o sistema.
A tarefa de implementação seguinte ainda será definida por mim.
```
