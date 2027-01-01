# TireFlow Control no Windows

Painel independente do bot em `http://127.0.0.1:4280`. Usa o Node já instalado e
o NSSM existente. Não abre acesso pela rede e não precisa de framework web.

## Estado desta entrega

- Status do processo NSSM/Node, uptime, versão/commit e heartbeat do WhatsApp.
- Iniciar, parar e reiniciar o serviço configurado, com confirmação de interrupção,
  validação da instalação, permissão de administrador e conferência do processo.
- Backup pelo mecanismo existente; inspeção periódica do último backup em cópia
  temporária, sem abrir o banco operacional. Verificação de SQLite, fotos e schema.
- Logs incrementais, somente leitura, filtros e limite de 300 eventos.
- Espaço para o QR atual do WhatsApp, com substituição automática e limpeza ao conectar.
- Consulta ao GitHub por HTTPS e instalação confirmada do commit apresentado,
  com backup verificado, compilação e migração antes de iniciar o bot.

## Preparação inicial

### Teste do bot real neste PC, sem NSSM

Se `npm run dev` já funciona, encerre essa execução com Ctrl+C e abra o painel:

```powershell
npm.cmd run control:local
```

Acesse **`http://127.0.0.1:4282`** e clique **Iniciar**. Esse modo abre o bot real
com o mesmo Node/tsx, `src/index.ts`, `.env`, banco e sessão usados por
`npm run dev`; não é um ambiente com dados fictícios. O painel não inicia o bot
sozinho. Aguarde a confirmação da conexão nos logs; se a sessão exigir nova
autenticação, o QR real aparece na área Conectar WhatsApp.

**Parar** solicita o encerramento normal, incluindo Chrome e liberação do banco;
**Reiniciar** aguarda essa limpeza antes de abrir outro processo. O painel só
controla o filho que ele próprio criou. Uma execução manual no terminal não é
adotada pelo painel; a proteção existente do banco recusa uma segunda instância.
`Online` indica processo ativo, enquanto o card WhatsApp confirma a conexão.

Mantenha o terminal do painel aberto: erros anteriores ao logger aparecem nele.
Fechar apenas a aba do navegador mantém painel e bot em execução. Ctrl+C no
terminal do painel solicita também o encerramento do bot. Em caso de espera
prolongada, confira os logs; o painel não força o encerramento nem remove locks.

Backups e atualizações ficam bloqueados nesse modo. Nenhum serviço Windows é
instalado ou alterado. O comando `control` continua usando o modo NSSM descrito
abaixo. A porta **4281 é somente o laboratório de demonstração** e não inicia o
bot real; use 4282 para este teste.

### Instalação com NSSM

Na instalação correta, depois de revisar e integrar os commits locais:

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
Copy-Item -LiteralPath control.config.example.json -Destination control.config.json
```

Edite `control.config.json` localmente, informando os valores reais. O arquivo é
ignorado pelo Git. Exemplo de formato, **substitua os nomes** antes de usar:

```json
{
  "port": 4280,
  "serviceName": "TireFlow-Monteiro",
  "nssmPath": "C:\\Tools\\nssm\\win64\\nssm.exe",
  "productionBranch": "BRANCH_CONFIRMADA_PELO_RESPONSAVEL"
}
```

Com `serviceName` como `null`, o painel abre para consulta, sem controlar o serviço.
Com `productionBranch` como `null`, ele usa a branch padrão registrada no clone
Git (`origin/HEAD`). Defina a branch explicitamente se o clone não tiver essa referência
ou se a instalação acompanhar outra branch. A porta deve estar entre 1024 e 65535. O bind é sempre
`127.0.0.1`; não há opção de endereço externo. Não adicione regra de firewall,
proxy público, túnel ou acesso remoto. Use uma porta por instalação/filial.

Para conferir manualmente o painel após instalação:

```powershell
npm.cmd run control
```

Abra exatamente `http://127.0.0.1:4280`; `localhost`, endereços de rede e outros
nomes são rejeitados. Sem elevação administrativa os controles Windows ficam
indisponíveis. O painel valida o executável NSSM, diretório, Node e entrada do bot
antes de controlar o serviço. O Node usado no painel deve ser o mesmo do serviço.
Não reinstale nem altere o serviço do bot para acomodar o painel.

## Abrir como programa, em qualquer loja

Depois de instalar o serviço do bot e configurar `control.config.json`, rode uma vez na
pasta da instalação, no PowerShell **como Administrador** e na conta Windows que usa o
painel. Feche antes o terminal que estiver com `npm run control`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-control-startup.ps1
```

O instalador lê serviço, porta e pasta da própria instalação; nada é fixo por loja. Ele:

- cria a tarefa `TireFlow Painel - <serviço>`, que liga o painel escondido no logon, com
  a elevação necessária, e tenta de novo se ele cair;
- cria a tarefa que abre a janela no logon e o ícone `TireFlow <loja>` na área de trabalho.

O ícone (`scripts/open-control.ps1`) liga o painel se estiver desligado e abre o Edge em
modo aplicativo, sem abas nem endereço; sem Edge usa o Chrome e, por último, o navegador
padrão. Rodar de novo só refaz tarefas e ícone. Para remover, apague o ícone e as duas
tarefas no Agendador do Windows. Não instale também o painel como serviço NSSM: os dois
disputariam a mesma porta.

## Interpretação dos estados

`Online` exige encontrar o processo Node filho do NSSM com a entrada esperada;
o wrapper NSSM sozinho não basta. `Iniciando` e `Parando` são transições do
serviço; problemas de consulta ou permissão aparecem como `Não disponível`.
O uptime corresponde ao processo Node do bot, não ao painel.

WhatsApp usa um heartbeat mínimo publicado a cada 15 segundos pelo monitor
existente. Dados vencidos há mais de 45 segundos, PID diferente e serviço parado
não são anunciados como conectados. O bot só publica depois de chegar ao monitor;
antes disso o status é `Não disponível`. O QR usa um canal separado descrito abaixo;
arquivos da sessão não são expostos pelo painel.

## QR do WhatsApp

A área **Conectar WhatsApp** mostra somente o QR atual quando o bot solicita
autenticação. No celular, abra WhatsApp → Aparelhos conectados → Conectar um
aparelho. Cada novo evento `qr` substitui a imagem inteira; o painel consulta esse
estado a cada dois segundos. O intervalo de renovação é definido pelo WhatsApp,
sem garantia de ocorrer a cada 20 segundos.

Ao autenticar, conectar, desconectar ou perder comunicação, a imagem é apagada.
O limite adicional de exibição é de 60 segundos por código; também é apagada ao
ocultar a aba. Quando necessário, o painel aguarda outro QR enviado pelo bot.

O QR fica em memória, sem registro nos logs, arquivos de imagem ou armazenamento
do navegador. O bot publica um canal de leitura em porta efêmera de `127.0.0.1`,
protegido por credencial aleatória. O arquivo ignorado
`data/control-pairing-endpoint.json` contém somente PID, porta e credencial; exige
as mesmas permissões privadas do diretório da instalação. O painel confere o PID
do serviço antes de consultar o canal. O endpoint do navegador exige Origin local
e token CSRF, e todas as respostas usam `no-store`.

Essa integração precisa do bot e do painel com o novo build. Um processo antigo
não passa a publicar QR apenas porque o navegador foi atualizado. A ativação no
servidor deve ocorrer em manutenção autorizada; nenhum reinício operacional foi
executado durante o desenvolvimento.

No laboratório deste PC, `http://127.0.0.1:4281`, o botão **Iniciar** aciona somente
um processo descartável e libera um QR identificado como demonstração, trocado a
cada 20 segundos. Esse código não autentica uma conta WhatsApp. **Parar** apaga a
demonstração. Os auxiliares do laboratório ficam em `tmp`, fora do versionamento.

A versão é o `package.json`, acompanhada pelo commit quando houver Git. A data da
última atualização é registrada após uma instalação bem-sucedida pelo painel.

## Atualizar pelo painel geral

A primeira instalação desta versão do painel é manual. Na pasta da unidade, pare o
bot e crie um backup verificado com `npm.cmd run backup` **antes de baixar o código**.
Depois de baixar os commits publicados, execute `npm.cmd ci`, `npm.cmd run prisma:generate`,
`npm.cmd run build`, `npm.cmd run prisma:migrate:deploy` e `npm.cmd run check:runtime`.
Inicie o bot e reinicie o processo do painel para carregar o botão. Cada painel trabalha
na própria pasta, com o serviço NSSM, branch e origem Git daquela instalação.

1. Em **Verificar atualização**, confira o commit encontrado. A instalação deve estar
   na branch consultada, com arquivos versionados limpos e o GitHub acessível à conta
   que executa o painel. A conta deve poder controlar o NSSM e usar o npm do Node instalado.
2. Se quiser, clique antes em **Fazer backup**: só cria a cópia, com o bot ligado, e mostra se ela
   falha sem parar o atendimento. Depois clique em **Atualizar** e confirme o commit (a atualização
   sempre faz a própria cópia com o bot parado, para nenhuma venda ficar fora dela). O painel confere se o
   commit continua disponível e se o histórico pode avançar sem merge ou reset.
3. O painel para o bot se estiver online e cria um backup verificado do banco e das fotos.
   Depois aplica o commit, instala as dependências pelo lockfile, gera o Prisma Client,
   compila, migra e valida a instalação. Se o bot já estava parado, permanece parado.
   A área **Atualizações** mostra a barra com as oito etapas (`UPDATE_STAGES`), o tempo e,
   no fim, o que precisa ou não reiniciar. O progresso fica no processo do painel: recarregar
   a página não o perde. Antes de instalar aparece **O que vai mudar** e depois **O que mudou
   na última atualização**, com os títulos dos commits; por isso escreva títulos que o dono
   entenda. A lista fica em `data/control-update-completed.json`.
4. Após a conclusão, confira o estado do bot e a conexão com o WhatsApp. Reinicie o
   processo do painel para carregar eventuais mudanças nos controles e na interface.

Se a tentativa falhar antes de alterar o código, o painel procura restabelecer o estado
anterior do serviço. Depois de uma alteração parcial, ele guarda o commit original,
o destino e o horário do backup em `data/control-update-pending.json`. O painel bloqueia
nova atualização e criação de backup. O bot também verifica esse marcador ao iniciar,
inclusive se o Windows tentar religá-lo após um reinício do servidor.
Em manutenção, preserve o backup, confira a etapa informada pelo painel e conclua a
instalação ou restaure usando uma versão compatível com o backup. Retire o marcador
somente depois de validar código, dependências e banco. Mantenha a configuração `.env`
da unidade em sua pasta e coordene operações por terminal ou tarefas agendadas.

A primeira consulta de backup e as seguintes, espaçadas em pelo menos cinco
minutos, verificam a cópia mais recente. A operação ocupa o bloqueio administrativo
e seu progresso é indicado como conferência. Backup criado pelo painel também
passa pelo validador existente. Falhas, ausência de configuração e indisponibilidade
do worker são estados explícitos; não há restauração pelo navegador.

Os logs vêm dos arquivos reais `logs\tireflow-AAAA-MM-DD.log`, incluindo suas
rotações por tamanho. Mensagens operacionais, como carregamento do WhatsApp,
autenticação e agendamento, preservam o texto original quando seguro. Payloads,
conteúdo de mensagens, credenciais, QR, endereços e identificadores são ocultados.
Texto livre não reconhecido e stdout/stderr bruto continuam protegidos.

A tela identifica os arquivos de origem e mostra a data/hora no fuso do computador
(os arquivos continuam gravados em UTC). O topo mostra a unidade (`BRANCH_NAME` do
`.env`, único valor lido desse arquivo pelo painel) e uma faixa com a situação do bot
em linguagem simples: parado, iniciando, sem WhatsApp, atualização interrompida ou
painel sem resposta; com o bot parado e o serviço controlável, oferece **Iniciar o bot**.
O leitor reúne os últimos três arquivos em ordem cronológica, acompanha a criação
do arquivo do novo dia, lê no máximo 32 KiB por arquivo por consulta e mantém até
300 eventos. Se o arquivo crescer muito entre consultas, prioriza a cauda recente.
O filtro age sobre esse conjunto; não é uma busca em todo o histórico. A rotação
diária e a retenção existentes permanecem; nenhum arquivo é unido ou modificado
pelo painel. Atividades administrativas ficam em memória e são limpas ao encerrar
o painel.

A criação de backup não tem cancelamento nem timeout forçado: o worker precisa
liberar os bloqueios persistentes pelo próprio fluxo existente. Se uma criação
não terminar, o painel continua acessível e mantém os demais comandos bloqueados;
solicite inspeção local sem iniciar outro backup. A conferência em cópia temporária
tem limite de dois minutos, pois não adquire o bloqueio de criação.

## Atualizar estoque pelo PDF

Em **Estoque**, escolha a lista mensal e clique em **Ler PDF**. A leitura não grava nada.
O dia e a hora vêm da data de criação do PDF e separam as vendas feitas depois. Os campos
não aparecem: a tela só mostra quando a lista foi feita, com **Corrigir dia e hora** para o
caso de ela estar sem as últimas vendas. PDF sem essa data, ou feito em dia diferente do
nome do arquivo, abre os campos para informar.

- O painel reconhece a lista pelo próprio PDF e só mexe nos produtos dela: pneus (`PNEUS E
  RODAS`), pneus de moto (`PNEUS MOTOS`) ou câmaras e protetores (`CAMARAS`). Cada uma
  guarda a sua última contagem. Baterias e recapados ainda não entram pelo painel.
- A lista de pneus de Monteiro (`MONTEIRO dd/mm/aaaa`, com local e sem `PNEUS E RODAS`) também é
  lida; as páginas de anotações no fim são ignoradas. Sem total legível, o painel pede para conferir a soma.
- Loja que ainda não tem aquele tipo: os produtos vão para **Produtos novos**, já marcados
  para cadastrar, e basta conferir. O local (`CG/P.MAIS`, `W3`) vem do PDF.
- Só produtos reconhecidos com certeza entram sozinhos. Nome não
  reconhecido, venda pendente aberta ou lançamento depois da contagem exigem decisão;
  o botão de gravar fica travado enquanto faltar alguma.
- Produto novo parecido com outro: **cadastrar** (medida, nome e, se a loja usa, local; preços do PDF),
  **é um destes que já existem** (a ligação fica guardada) ou **não mexer**.
- Linha ilegível, conta que não fecha, pneu repetido, desativado ou duas linhas no mesmo
  produto ficam de fora. Em moto e câmaras, conta que não fecha pede decisão. Produto ausente do PDF nunca é zerado.
- São recusados: outro formato de PDF, lista de outra loja, contagem no futuro ou
  anterior à última aplicada, e PDF com menos da metade dos pneus reconhecida.
- Ao confirmar: bot para, backup verificado, gravação em uma única transação, bot volta
  ao estado anterior. Se o estoque mudou durante a conferência, nada é gravado.
- Cada mudança vira `ADJUSTMENT` do usuário `Painel TireFlow`, que aparece nos relatórios
  de movimentação. Vendas, comissões, preços, fotos e locais existentes não mudam.
- Única exceção: pneu sem 10X cadastrado ganha o 10X da lista, se o preço à vista for igual.
- A lista de pneus de moto não traz o 10X: o painel calcula à vista + 9,2%, a mesma regra do bot,
  e avisa na conferência. Câmaras e protetores continuam sem 10X.
- Ligações de nomes e a última contagem ficam em `data/stock-list-state.json` (por loja).
- Desativado no modo `--local`, que não faz backup.

## Limites e validação

O bloqueio serializa controles, backups, consultas e instalação deste painel.
Os bloqueios de banco e backup já existentes continuam atuando nos workers.
Operações externas por terminal, NSSM ou agendador precisam ser coordenadas com
o responsável; o painel não assume controle desses operadores.

As ações HTTP exigem Host e Origin exatos, JSON limitado e token CSRF aleatório
por processo. O servidor não recebe comandos, caminhos nem nomes de serviço do
navegador. O diretório da instalação e a configuração devem continuar protegidos
pelas permissões Windows. Usuários e processos locais autorizados a abrir o painel
podem realizar suas ações administrativas; não há autenticação multiusuário.

Desenvolvimento e testes não executam parada, reinício, atualização ou criação de
backup na instalação operacional. Testes usam o runner isolado já existente e
adaptadores controlados para Windows/Git. A conta Windows, o serviço instalado e
o ciclo operacional real precisam ser homologados no servidor pelo responsável.
