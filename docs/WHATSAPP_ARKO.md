# WhatsApp pela API oficial (app "Arko")

Lembretes de mensalidade e alertas de atraso enviados sozinhos pelo WhatsApp. Migração 123, funções `whatsapp-send` e `whatsapp-webhook`.

## Como funciona

- A cada 10 minutos, das 08h às 20h, o `whatsapp-send` procura cobranças em aberto (`billing_payments`, só `kind = mensalidade` por padrão).
- Cada cobrança recebe no máximo uma mensagem por etapa: **3 dias antes**, **no dia**, **1 dia depois** e **7 dias depois**.
- Quem recebe segue a mesma ordem do Huddle: telefone do cliente no Asaas, depois o do responsável (atleta menor), depois o do atleta.
- Antes de enviar, a cobrança é conferida de novo; se já foi paga, a mensagem é cancelada.
- Cartão recorrente e Pix Automático não recebem lembrete (são cobrados sozinhos).
- Respondendo **SAIR**, o número para de receber; **VOLTAR** desfaz.
- O `whatsapp-webhook` grava entregue/lida/falhou em `whatsapp_outbox` e as mensagens recebidas em `whatsapp_inbound`.

## Interruptor (`whatsapp_settings`)

| mode | O que faz |
|---|---|
| `off` (padrão) | Nada é enfileirado nem enviado. |
| `test` | Só envia para os números de `test_numbers`. |
| `live` | Envia para quem aceitou (`whatsapp_optins.status = 'in'`); com `require_optin = false`, para todos que não recusaram. |

## Modelos para submeter na Meta

Categoria **Utilidade**, idioma **Português (BR)**, nomes exatamente como abaixo.

**apollo_lembrete_mensalidade** (3 dias antes e no dia)

> Olá, {{1}}! A mensalidade de {{2}} vence em {{3}}. O valor é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. Administração | Apollo Voleibol
>
> Rodapé: Responda SAIR para não receber estes avisos.

Exemplo: Carla · Ana Souza · 10/02 · R$ 250,00 · https://www.asaas.com/i/exemplo

**apollo_mensalidade_atraso** (1 e 7 dias depois)

> Olá, {{1}}. A mensalidade de {{2}} venceu em {{3}} e ainda está em aberto. O valor atualizado é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. Administração | Apollo Voleibol
>
> Rodapé: Responda SAIR para não receber estes avisos.

Exemplo: Carla · Ana Souza · 10/02 · R$ 262,50 · https://www.asaas.com/i/exemplo

O valor ({{4}}) e o link ({{5}}) são lidos da cobrança na hora do envio. O alerta de atraso só sai depois que o
`billing-reprice` recalculou a cobrança no dia (multa, juros e perda do desconto de pontualidade).

## Disparos da administração (Mensageria → Disparos)

Cada um tem modelo próprio. Começam desligados (`whatsapp_campaigns.enabled = false`); "Disparar agora" no Huddle grava `run_requested_at` e o `whatsapp-send` envia na rodada seguinte, dentro do horário. Cada número recebe uma vez por rodada. Técnicos e administradores não dependem de aceite; responsáveis seguem a mesma regra das cobranças.

**apollo_uniformes_abertos** · categoria **Marketing** · Abertura do pedido de uniformes (quando um período de uniformes é aberto em cadastros → uniformes)

> Olá, {{1}}! A Apollo abriu os pedidos de {{2}}, que vão até {{3}}. Para escolher os itens e os tamanhos, acesse {{4}} e, se tiver dúvidas, fale com a secretaria. Administração | Apollo Voleibol

**apollo_uniformes_fechando** · categoria **Utilidade** · Último aviso do pedido de uniformes (alguns dias antes de o período de uniformes fechar)

> Olá, {{1}}. Último aviso: os pedidos de {{2}} fecham em {{3}}. Se ainda quiser pedir, acesse {{4}} e conclua o pedido até lá. Administração | Apollo Voleibol

**apollo_fechamento_horas** · categoria **Utilidade** · Fechamento das horas dos técnicos (todo mês, no dia escolhido, sobre as horas do mês anterior)

> Olá, {{1}}! Estamos fechando as horas de treino de {{2}} para o pagamento. Confira as chamadas e os treinos no Manager App até {{3}}, quando a folha do mês é fechada. Administração | Apollo Voleibol

**apollo_resumo_mensal** · categoria **Utilidade** · Resumo mensal para a administração (todo mês, no dia escolhido, com os números do mês anterior)

> Resumo de {{1}} da Apollo. Financeiro: recebido {{2}}; em atraso {{3}}, de {{4}} atleta(s); a receber neste mês {{5}}. Equipes: {{6}} atletas ativos em {{7}} equipes, com {{8}} entrada(s) e {{9}} saída(s). Folha dos técnicos: {{10}}. Detalhes no Huddle.

O modelo de abertura dos uniformes é **Marketing** (a Meta classifica divulgação assim): custa mais por mensagem e exige o aceite do responsável. O resumo mensal usa os números do mês anterior (recebido, em atraso, a receber, atletas, equipes, entradas, saídas e folha dos técnicos).

## Publicação (nesta ordem)

1. **Segredos** (Supabase → Edge Functions → Secrets), digitados pela administração:
   `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`.
   O `BILLING_JOB_TOKEN` e o segredo `billing_job_token` do Vault já existem (migração 074).
2. Publicar as funções (antes da migração, para a agenda não chamar um endereço que ainda não existe):
   `supabase functions deploy whatsapp-webhook --no-verify-jwt --project-ref hrakdydodcmllwnkmrkg`
   `supabase functions deploy whatsapp-send --no-verify-jwt --project-ref hrakdydodcmllwnkmrkg`
3. Aplicar `123_whatsapp_arko.sql` e rodar `VERIFY_123.sql`.
4. Meta → app Arko → WhatsApp → Webhooks: URL `https://hrakdydodcmllwnkmrkg.supabase.co/functions/v1/whatsapp-webhook`,
   o mesmo `WHATSAPP_VERIFY_TOKEN`; assinar o campo **messages**.
5. Submeter os modelos (os dois de cobrança e os quatro de disparos que forem usados) e esperar a aprovação.
6. Huddle → Finanças → Mensageria → Configurações: modo **Teste** com o número de teste; ou testar direto com
   `POST /functions/v1/whatsapp-send` `{ "test": { "to": "55DDNNNNNNNNN" } }` (mesmo token da agenda).
7. Só depois: modo **Ligado** na Mensageria.

Para desfazer: `ROLLBACK_123.sql`.

## Pendente

- **Aceite pelo contrato (decidido em 16/12/2026):** o contrato 2027 aceito conta como aceite do WhatsApp, pela cláusula 14.1 (comunicações pelo WhatsApp informado por quem contrata). Vale para a rematrícula, a matrícula do zero e a matrícula pelo chat, e para o WhatsApp do contrato e o de quem paga no cadastro. Não há registro em lote: a regra é calculada a cada rodada (`contractConsentKeys` e `consentOf` em `whatsapp.mjs`), então quem aceitar depois já entra. A recusa registrada (SAIR ou pela administração) sempre vence. Desliga em Mensageria → Configurações → "Contrato 2027 aceito conta como aceite" (`whatsapp_settings.contract_optin`). Quem não tem contrato 2027 aceito continua precisando de aceite registrado em Mensageria → Aceites.
- **Pendente:** o telefone do cliente no Asaas tem prioridade sobre o do cadastro. Se ele for diferente do WhatsApp do contrato e do cadastro, esse número não ganha aceite pelo contrato.
- **Pix Copia e Cola na mensagem:** fica para depois (exige consultar o Asaas a cada envio); por ora vai o link da fatura.
- **Respostas automáticas (Arko):** as mensagens recebidas só ficam registradas.
