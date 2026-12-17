# Peças prontas no Estúdio e folha de funcionários (proposta)

16/12/2026. As quatro recomendações foram aprovadas. A Fase 1 foi publicada (v2.43.0, migração 125, PR 62). A Fase 2 está no branch `folha-marketing` (v2.44.0, migração 126). A Fase 3 continua como proposta.

## Por que mudar

- O Estúdio só cria peças a partir de um layout (`template_id` é obrigatório). Não dá para enviar uma peça que foi feita em outra ferramenta, e nenhuma peça tem valor.
- A Folha dos Técnicos considera só quem tem `profiles.role='coach'`. Social media (perfil Marketing) e atendentes (perfil Atendimento) já têm usuário no Huddle, mas não têm valor/hora nem chave Pix, e não aparecem em nenhum lugar da folha.
- Hoje nada no sistema paga esses profissionais. O que se paga a eles fica fora do Financeiro.

## Parte 1: enviar uma peça pronta para aprovação

### Como fica para quem é do Marketing

No Estúdio, ao lado de "Nova peça", entra um botão **"Enviar peça pronta"**. O formulário tem:

1. Título e campanha (a campanha é opcional, como já funciona hoje).
2. Formato: feed, story, quadrado ou carrossel, como hoje. Entra também **vídeo**.
3. Arquivos: de 1 a 10 imagens (no carrossel, na ordem dos slides) ou 1 vídeo.
4. **Valor do trabalho em reais**, obrigatório. Opcionalmente, a pessoa marca "incluída no valor da campanha"; nesse caso não informa valor (veja a Parte 2).

Depois de enviada, a peça segue o mesmo caminho das criadas no Estúdio: **em aprovação → aprovada ou reprovada**, com aviso para os administradores. Se for reprovada, volta com o motivo, e a pessoa pode trocar os arquivos e o valor e reenviar.

### O que muda no banco (migração 125)

| Mudança | Detalhe |
|---|---|
| `marketing_pieces.source` | `estudio` ou `externa`. Peças que já existem ficam como `estudio`. |
| `template_id` | Fica opcional **somente** quando `source='externa'` (vira uma CHECK). |
| `marketing_pieces.price_cents` | Valor em centavos. É obrigatório para enviar à aprovação, exceto quando a peça está marcada como incluída na campanha. |
| `marketing_pieces.in_campaign_fee` | Booleano: "incluída no valor da campanha". Só pode ser marcado se a peça tiver campanha. |
| `format` | Ganha o valor `video`. |
| Trava `marketing_piece_guard` | Valor e arquivos passam a ficar travados em `em_aprovacao` e `aprovada`, como já acontece com os outros campos. Assim ninguém muda o valor depois de aprovado. |
| Bucket `marketing` | Hoje aceita png, jpeg, webp e mp4 até 15 MB. **Isso basta?** Vídeo de reels costuma passar de 15 MB, então a proposta é subir para 50 MB. PDF só entra se for necessário. |

Os arquivos vão para `pieces/{id}/…` e entram em `export_paths`, o mesmo campo que o envio do Estúdio usa. Assim a trava, o download, a aprovação e o vínculo com posts do calendário continuam funcionando sem mudanças.

## Parte 2: Folha de funcionários

### Nome e acesso

- "Folha dos Técnicos" passa a se chamar **"Folha de pagamento"**, com abas ou filtro por área: **Técnicos · Marketing · Atendimento**.
- O acesso continua o mesmo (Administrador e Financeiro).
- Cada profissional de Marketing e de Atendimento ganha uma página **"Meus ganhos"** dentro do próprio perfil. Ela mostra só os lançamentos e a previsão dessa pessoa, como o app dos técnicos já faz.

### Como cada área é paga

| Área | O que gera lançamento | Como entra na folha |
|---|---|---|
| Técnicos | Treinos, diárias, extras, pódio e bônus | Sem mudança. |
| Marketing: peça | Peça aprovada com valor | **Automática**: quando o administrador aprova a peça, nasce um lançamento `piece` já aprovado, com o valor travado e ligado à peça. |
| Marketing: campanha | Valor combinado da campanha | O administrador informa na campanha o responsável e o valor combinado. Ao encerrar a campanha, nasce um lançamento `campaign` pendente de revisão. As peças marcadas como "incluída na campanha" não geram valor próprio, o que evita pagar o mesmo trabalho duas vezes. |
| Atendimento: valor combinado | Valor mensal fixo | **Automático**: o valor mensal cadastrado gera o lançamento `fixed` no mês. |
| Atendimento: horas | Horas trabalhadas × valor/hora | A pessoa lança data, horas e descrição em "Meus ganhos". Esses lançamentos entram pendentes, e o administrador revisa como já faz com os treinos registrados no app. |
| Todas | Extra de valor livre | O administrador lança, como já faz hoje. |

**Mês de competência.** Peça e campanha entram no mês da aprovação ou do encerramento. Se esse mês já estiver pago, o lançamento vai para o mês seguinte. A trava atual proíbe novos lançamentos em mês pago, e essa regra continua.

### O que muda no banco (migração 126)

A ideia é **ampliar as tabelas atuais sem renomeá-las**. Elas já apontam para `profiles`, e quem é de Marketing e de Atendimento já tem perfil. Renomear quebraria o app dos técnicos (`v2_my_month`, `manager_pay_forecast` etc.) e as telas que leem a folha (Financeiro anual, Custos, Avisos).

| Tabela ou função | Mudança |
|---|---|
| `v2_coach_rates` | Ganha `pay_model` (`coach`, `marketing`, `attendance_hours`, `attendance_fixed`) e `monthly_cents`. A chave Pix e o valor/hora são reaproveitados. |
| `v2_coach_items.kind` | Ganha `piece`, `campaign`, `hours` e `fixed`, mais as colunas `piece_id` e `campaign_id`. |
| `marketing_campaigns` | Ganha `assignee_id` e `fee_cents`. |
| `v2_guard_coach_item` | Congela o valor de acordo com o tipo: peça = `price_cents`; horas = horas × valor/hora; fixo = `monthly_cents`. |
| `v2_record_coach_payout` | O bônus só é calculado para `pay_model='coach'`. A categoria no Financeiro passa a ser **Folha técnica**, **Folha marketing** ou **Folha atendimento**, o que deixa Custos e Financeiro anual separados por área. |
| RLS | Nova política para cada pessoa ler os próprios lançamentos e lançar as próprias horas (só `hours`, sempre pendente). |

### O que muda nas telas

- `live-data.js`: a lista de pessoas da folha deixa de filtrar só `role='coach'` e passa a incluir quem tem `pay_model` definido.
- `payroll.js`: agrupa por área. O cadastro de valores passa a mostrar o modelo de pagamento. A revisão mostra a miniatura da peça quando o lançamento for de peça.
- Exportação CSV: entra a coluna **Área**, e o arquivo passa a se chamar `folha-AAAA-MM.csv`.
- `finance-year.js`: quando ainda não há lançamentos, a previsão da folha soma os valores fixos de Atendimento. Marketing entra pelo realizado.
- Estúdio: a peça mostra o valor e o selo "peça pronta"; o painel de aprovação mostra o valor ao lado de Aprovar/Reprovar.

## Entrega em fases

1. **Fase 1: peça pronta com valor** (migração 125 e Estúdio). Já pode ir ao ar sozinha. O valor fica registrado na peça mesmo antes da folha existir.
2. **Fase 2: folha ampliada para Marketing** (migração 126, folha e "Meus ganhos"). Peças aprovadas a partir da Fase 1 entram de forma retroativa no mês em que foram aprovadas.
3. **Fase 3: Atendimento**, com valor fixo e lançamento de horas.

## Decisões (aprovadas em 16/12/2026)

1. **O valor vale também para peças criadas dentro do Estúdio?** Recomendo que sim, para que haja uma única regra de pagamento por peça.
2. **Aprovar a peça aprova o valor junto?** Recomendo que sim, com uma opção: "Reprovar valor" devolve a peça com motivo, sem reprovar o criativo. O administrador não edita o valor de outra pessoa.
3. **O "valor combinado" do Atendimento é mensal fixo ou por tarefa?** Recomendo mensal fixo. Uma tarefa avulsa entra como extra.
4. **Quem lança as horas do Atendimento?** Recomendo que a própria pessoa lance e o administrador revise, como já funciona com os treinos do app.

## Antes de começar

- A cópia local `management_panel_v2` está num branch antigo. A migração `124_plano_2027_ao_concluir.sql` só existe nela e não está no main. É preciso confirmar no Supabase quais migrações foram aplicadas antes de numerar a próxima (a previsão é 125).
- O trabalho deve partir de uma cópia nova do main.
- Mudanças sensíveis, que precisam passar por revisão: a categoria nova no Financeiro e a RLS de lançamento próprio.
