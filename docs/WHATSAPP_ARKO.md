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
5. Submeter os dois modelos e esperar a aprovação.
6. `update whatsapp_settings set mode = 'test', test_numbers = array['55DDNNNNNNNNN'];` e testar com
   `POST /functions/v1/whatsapp-send` `{ "test": { "to": "55DDNNNNNNNNN" } }` (mesmo token da agenda).
7. Só depois: `mode = 'live'`.

Para desfazer: `ROLLBACK_123.sql`.

## Pendente

- **Coleta do aceite:** ainda não existe tela para o responsável aceitar receber pelo WhatsApp. Até lá, `live` com `require_optin = true` não envia a ninguém.
- **Pix Copia e Cola na mensagem:** fica para depois (exige consultar o Asaas a cada envio); por ora vai o link da fatura.
- **Respostas automáticas (Arko):** as mensagens recebidas só ficam registradas.
