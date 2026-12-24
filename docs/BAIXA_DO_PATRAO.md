# Baixa do patrão no privado

O patrão pega produtos e esquece a baixa. A pendência continua sendo aberta no grupo
(venda → **Pendência** → marcar o patrão com @), e o estoque cai na hora. O que muda é a
baixa: ele responde por número no próprio privado.

## No privado

- Um pendente: vem a pergunta direta. Mais de um: vem a lista numerada, com preço e data,
  e ele escolhe em qualquer ordem. `0` volta para a lista; `pendente` mostra a lista de novo.
- **Vendi**: segue o pagamento do grupo, no nome dele e com a comissão normal. Só aqui o
  comprovante é opcional ("Você tem o comprovante?"); a venda registra "Sem comprovante".
- **Outra loja**: encerra sem venda. A entrada na outra loja continua manual.
- **Devolvi**: volta ao estoque.
- **Ainda está comigo**: não pergunta no dia seguinte.
- Com mais de uma unidade, pergunta quantas; o restante vira outra pendência aberta.
  Pendência com desconto só é baixada inteira.

Nenhum outro comando funciona no privado. Conversa comum recebe no máximo uma orientação,
e nenhuma resposta quando não há pergunta aberta.

## No grupo

- Só o patrão, o número em `OWNER_PHONE` ou um `ADMIN` ativo baixa as pendências dele.
  Dono e administrador têm também "Encerrar sem venda (uso próprio)".
- O comprovante continua obrigatório. Toda baixa feita no privado é avisada no grupo.
- O lembrete das 16h só inclui as pendências dele após 3 dias sem resposta.

## Configuração e limites

- Exige `BOSS_PRIVATE_NUMBER`; vazio, tudo funciona como antes. Não há migração.
- Saída sem venda usa o status `RETURNED` e um ajuste "Baixa sem venda da pendência" sem
  saldo, porque a reserva já registrou a saída.
- `data/boss-pending-state.json` guarda só a última pergunta e as folgas. Perdê-lo não perde
  pendências: basta digitar `pendente`.
