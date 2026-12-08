# Bonificação dos técnicos e Avaliação Mensal (a partir de 2027)

Migração **085** · Huddle (Folha dos técnicos), Área do Atleta e Manager App 0.30.0. Nada foi aplicado em produção.

## Regra (percentuais sobre as horas de treino aprovadas = hora-aula × horas; diárias e extras não entram)

| Critério | Regra | Adicional |
|---|---|---|
| Chamadas no prazo | Todas as chamadas do mês feitas até 30 min depois do fim de cada treino | +5% |
| Presença da equipe | Presença média do mês acima de 75% (estritamente acima) | +5% com 1 equipe, +7% com 2, +10% com 3 ou mais |
| Avaliação Mensal | Nota 0 a 100 = média dos três itens (0 a 5) ÷ 5, arredondada a 1 casa. De 70 a 80 (inclusive): +2%. Acima de 80: +5%. | +2% / +5% |
| Perda | 2 ou mais substituições pedidas pelo próprio técnico no mês zeram todo o bônus (se ganhou algum critério) | — |

Máximo possível: 20% (5 + 10 + 5). Tudo editável em Huddle → Folha dos técnicos → Bonificação (`v2_bonus_settings`); só vale para meses a partir de 01/01/2027.

## Início do programa (migração 093)

- **O programa começa oficialmente em fevereiro de 2027** (`effective_from` = 2027-02-01). O calendário da Apollo volta em 16/01/2027, então janeiro não fecharia um mês completo: janeiro de 2027 não tem bônus, liga nem pontos, e o pagamento de janeiro segue como em 2026.
- A 093 também tira o `effective_from` antigo das regras salvas pelo Huddle, para valer o novo início. Desfazer: `ROLLBACK_093.sql` (volta para 2027-01-01).

## Decisões de interpretação (conferir)

- **Presença:** média ponderada de todas as chamadas das equipes do técnico = presentes ÷ (presentes + faltas). Falta justificada e lesão ficam fora. O número de equipes é o das equipes ativas do técnico com ao menos uma chamada no mês.
- **Chamada no prazo:** o treino conta para o titular, ou para o substituto do dia. Treino com substituto sai da conta do titular. A chamada de uma equipe com dois técnicos vale para os dois. Treino confirmado sem chamada não conta como chamada. Chamada feita sem internet: o aparelho informa o horário (`manager_call_device_time`, uma vez, nunca no futuro nem antes do treino); sem horário confirmado ela conta como no prazo e aparece sinalizada na Folha.
- **Substituição que conta:** só a que o próprio técnico pediu (titular da equipe que indicou outro técnico). Substituição lançada pela administração, ou em que o substituto se ofereceu, não conta. Aviso no Manager App com 1 pedido. Quem registra a substituição fica em `assigned_by` (a função `manager_set_substitute` grava o usuário logado ao inserir e ao trocar); desfazer a substituição apaga a linha e ela deixa de contar; se a administração trocar o substituto depois, o pedido deixa de ser do técnico.
- **Nota:** média de todas as respostas das equipes do técnico. Menos de 3 respostas (configurável) = "sem nota", sem bônus. O técnico só vê a média de uma equipe (e a nota geral) com 3 ou mais respostas; abaixo disso vê só "N respostas". Comentários seguem a mesma regra e nunca identificam o autor. A administração vê as médias de qualquer tamanho.
- **Mês em andamento:** o bônus é provisório; só é calculado depois do último dia do mês. **A partir de 2027 o servidor recusa o pagamento de um mês que ainda não terminou** (senão o mês fecharia sem bônus para sempre). Mês de 2026 continua como antes.
- **Pagamento:** `v2_record_coach_payout` soma o bônus ao valor pago e congela o resultado (regras, números, % e R$) em `v2_coach_bonus_snapshots`. Mudança posterior de regra ou de dado não altera mês pago. O pagamento confere o valor: a tela envia o total que a pessoa viu (`p_expected_cents`) e o servidor recusa se mudou. A assinatura antiga `(uuid, date)` foi removida.

## Avaliação Mensal (Área do Atleta)

- A primeira avaliação é a de fevereiro de 2027 (parâmetro `eval_first_month`, migração 086).
- Abre no dia 20 (configurável de 1 a 28 no Huddle) e fecha ao fim do último dia do mês, no servidor (fuso de São Paulo).
- Um envio por atleta, equipe e mês. Só avalia quem treinou no mês (ao menos uma presença).
- Três itens de 0 a 5 com âncoras em 0, 3 e 5, mais comentário opcional (600 caracteres): profissionalismo, qualidade do treino, comunicação e relacionamento.
- Enquanto houver avaliação sem resposta, cada acesso mostra um aviso flutuante com os dias restantes ("hoje é o último dia" no último), além de um cartão na Início.
- O técnico nunca lê linhas individuais: só médias por equipe e comentários sem autoria.

## Pontos em aberto

1. Hoje só 1 de 177 atletas tem conta de responsável. Sem respostas suficientes o critério de nota rende zero para todos até a Área do Atleta ser adotada (PR do acesso com CPF). O mínimo de 3 respostas foi confirmado pelo usuário.
2. A frase "Família Apollo" ainda aparece no cabeçalho da Área do Atleta nesta base (já corrigida na branch da migração 081).
3. Chamada offline: o horário do aparelho é informado pelo próprio app; um técnico mal-intencionado poderia adiantar o relógio do celular. Fica sinalizada como "offline" na Folha para conferência.
4. Aviso por push ao técnico (substituição, nota fechada) não foi feito.

## Ranking em pontos (migração 087, Manager App 0.31.0)

- Os técnicos veem a posição de todos em **pontos**, com apelidos do voleibol; nunca valores em reais e nunca nomes (a administração vê o nome ao lado do apelido).
- Pontos do mês, de 0 a 100 por critério: **Chamadas** = no prazo ÷ vencidas; **Presença** = média do mês; **Avaliação** = nota 0 a 100, só com o mínimo de respostas e a partir de fevereiro de 2027. Máximo 300. 2 ou mais substituições pedidas pelo técnico zeram os pontos.
- Apelido sorteado uma vez por técnico (`v2_coach_aliases`) e mantido; 46 disponíveis.
- Mês corrente é provisório; mês pago usa o resultado congelado.
- A administração pode simular um técnico no Manager App e ver o ranking como ele vê.
