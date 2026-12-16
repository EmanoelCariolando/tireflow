# TireFlow

> Controle de estoque e vendas de pneus e baterias diretamente pelo WhatsApp.

O **TireFlow** transforma o WhatsApp em uma interface simples para consultar produtos, registrar vendas e manter o estoque atualizado em tempo real.

O [TireFlow Control](docs/CONTROL.md) oferece um painel local independente para
status, logs, controles NSSM e backups pelo navegador. A aplicação de atualizações
aguarda a definição da política de produção descrita nessa documentação.
Para controlar o bot real neste PC sem NSSM, use `npm run control:local` e abra
`http://127.0.0.1:4282`. O botão Iniciar usa a mesma configuração de `npm run dev`;
encerre antes a execução manual no terminal. O laboratório 4281 é demonstração.

## Funcionalidades

- Consulta de pneus por medida
- Consulta de baterias Moura e Zetta por amperagem, marca ou modelo
- Vendas com múltiplos produtos
- Pagamento à vista, a prazo ou misto
- Entrada e ajuste de estoque
- Cadastro de produtos e preços
- Fotos e localização física dos pneus
- Relatórios de vendas e baixo estoque
- Notificações privadas ao responsável
- Backup do banco de dados e das imagens

## Exemplo de uso

Consulte pneus com estoque digitando somente a medida:

```text
175 70 14
```

Consulte somente os pneus zerados da medida:

```
0 175 70 14
```

Consulte baterias pela amperagem:

```text
bateria 60
```

O bot retorna os produtos disponíveis. Para vender duas unidades da primeira opção:

```text
venda 1 2
```

Depois, basta seguir as instruções enviadas pelo próprio bot para escolher o pagamento e confirmar a operação.

## Principais comandos

| Comando | Ação |
| --- | --- |
| `<medida>` | Consultar pneus com estoque |
| `0 <medida>` | Consultar somente pneus zerados |
| `bateria 60` | Consultar baterias Moura e Zetta com estoque |
| `0 bateria 60` | Consultar somente baterias zeradas |
| `protetor` | Consultar protetores com estoque |
| `0 protetor` | Consultar somente protetores zerados |
| `venda <item> <quantidade>` | Registrar uma venda |
| `entrada <item>` | Adicionar estoque |
| `ajuste <item>` | Contar, adicionar, retirar ou transferir estoque |
| `preco <item>` | Atualizar preços |
| `foto <item>` | Visualizar uma foto |
| `addfoto <item>` | Cadastrar uma foto |
| `nome <item>` | Corrigir o nome do produto, com confirmação |
| `local <item>` | Atualizar a localização física |
| `cadastrar pneu` | Cadastrar um novo produto |
| `menu` | Abrir o menu de relatórios |
| `relatorio estoque` | Gerar PDF dos pneus com saldo atual positivo, sem período |
| `relatorio mensal` | Gerar PDF das vendas e produtos que zeraram no último mês ou em até 31 dias |
| `status` | Verificar o estado do sistema |

> Os comandos que utilizam um item devem ser executados depois de uma consulta.

O preparo e a importação segura do catálogo de baterias estão descritos em
[docs/BATTERIES.md](docs/BATTERIES.md).

O catálogo e a importação dos protetores estão em [docs/PROTECTORS.md](docs/PROTECTORS.md).
Variações como `protetores`, `protetro` ou `protetor 16` recebem orientação para usar `protetor`.

## Tecnologias

- Node.js
- TypeScript
- WhatsApp Web.js
- Prisma ORM
- SQLite

## Como executar

### Pré-requisitos

- Node.js LTS
- Google Chrome
- Uma conta do WhatsApp

### Instalação

```bash
git clone https://github.com/EmanoelCariolando/tireflow.git
cd tireflow
npm install
```

Crie o arquivo de configuração:

```powershell
Copy-Item .env.example .env
```

Preencha o `.env` usando o arquivo [`.env.example`](.env.example) como referência. Depois, prepare o banco:

```bash
npx prisma generate
npx prisma migrate deploy
```

Inicie o projeto:

```bash
npm run dev
```

Na primeira execução, leia o QR Code exibido no terminal para conectar o WhatsApp.

## Scripts

```bash
npm run dev        # desenvolvimento
npm run build      # compilar o projeto
npm start          # executar a versão compilada
npm test           # executar os testes
npm run check      # validar tipos, testes, build e Prisma
npm run backup     # criar um backup
```

Execute os testes com `npm test`. Para selecionar um arquivo, use
`npm test -- tests/operationConcurrency.test.ts`.
O runner cria uma cópia temporária das fontes e fixtures públicas, configura um
banco de testes e bloqueia rede e operações reais do WhatsApp, inclusive nos
subprocessos Node que herdam seu ambiente. Não execute `tsx --test` diretamente:
isso contorna o isolamento. Veja a validação do primeiro lote em
[docs/AUDITORIA_LOTE_1.md](docs/AUDITORIA_LOTE_1.md).

## Estrutura

```text
src/
├── commands/       # comandos do WhatsApp
├── config/         # configurações
├── database/       # banco, seed e backups
├── repositories/   # acesso aos dados
├── services/       # regras de negócio
├── utils/          # funções auxiliares
└── whatsapp/       # cliente e mensagens

prisma/             # schema e migrations
tests/              # testes automatizados
docs/               # documentação de produção
```

## Documentação

Para implantação, serviço Windows e backups automáticos, consulte a pasta [`docs`](docs).

Para continuar o desenvolvimento entre Codex e Claude Code, comece pela
[memória compartilhada](docs/CONTEXTO_COMPARTILHADO.md) e pelo
[estado atual](docs/ESTADO_ATUAL.md). Os mapas de
[arquitetura e regras](docs/ARQUITETURA.md) e
[ambiente e ferramentas](docs/AMBIENTE.md) apontam para as fontes específicas.
O [handoff inicial](docs/handoffs/2026-12-14-codex-claude.md) inclui o comando de abertura
na pasta original e o prompt para o Claude.

## Autor

Desenvolvido por **Emanoel Messias**.

## Licença

Projeto privado. Todos os direitos reservados.
