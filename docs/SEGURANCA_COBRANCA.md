# Segurança da cobrança (Huddle + Asaas)

Revisão de 30/11/2026. Este guia lista o que o código já impõe e o que precisa ser configurado nos painéis do Supabase, do Asaas e do GitHub **antes de ligar a produção**.

## O que o código impõe

| Proteção | Onde | Teste |
|---|---|---|
| A chave do Asaas, o token do webhook e a chave de serviço só existem no backend; o site só publica chaves `anon` | `billing-security-static.test.mjs` | sim |
| Criar, cancelar ou sincronizar exige login válido e permissão de edição em Mensalidades | `billing-asaas` | `billing-asaas-guard.test.cjs` |
| Em produção, essas ações exigem segundo fator (token `aal2`) | `billing-asaas` + `js/mfa.js` | `billing-asaas-guard.test.cjs`, `mfa.test.cjs` |
| Teto por mensalidade (R$ 1.000) e no máximo o dobro do pacote do atleta | `_shared/billing-guard.mjs` | `billing-guard.test.mjs` |
| O pagador precisa ser o atleta ou o responsável cadastrado; outro CPF exige um motivo, que fica registrado; atleta sem nenhum CPF no cadastro **não pode ter mensalidade criada** até o CPF ser cadastrado | `billing-asaas` | sim |
| No máximo 300 criações por usuário e 400 por dia; a tentativa bloqueada é registrada | `billing-asaas` | sim |
| Juros de até 1% ao mês por faixa, multa de até 2% e ajuste por modalidade de -20% a +10%, no banco e no motor | migração 056 | `billing-security-migration.test.mjs` |
| Auditoria: quem criou, cancelou, sincronizou ou teve saque recusado | `billing_audit_log` | sim |
| O webhook reconsulta o pagamento no Asaas e grava o valor e o status reais, não os do aviso | `billing-webhook` | `billing-webhook.test.cjs` |
| Erros internos (banco, rede, provedor) não chegam ao navegador | `billing-guard.mjs` | sim |
| Comparação de segredos sem atalho de tamanho | `safeEqual` | sim |
| Saques pedidos por API são recusados e registrados | `billing-withdraw-guard` | `billing-withdraw-guard.test.cjs` |
| Funções com `verify_jwt = false` provam a autenticação no próprio código | `billing-security-static.test.mjs` | sim |

## Variáveis de ambiente (Supabase → Edge Functions → Secrets)

| Nome | Para quê | Padrão |
|---|---|---|
| `ASAAS_API_KEY` | Chave da API. Em produção, gere uma chave nova **com data de expiração** e remova a de teste | obrigatória |
| `ASAAS_BASE_URL` | `https://api.asaas.com/v3` liga a produção. Sem ela, o ambiente é o sandbox | sandbox |
| `ASAAS_WEBHOOK_TOKEN` | Token do webhook de cobranças | obrigatória |
| `ASAAS_WITHDRAW_TOKEN` | Token do webhook de validação de saque | obrigatória se ligar a validação |
| `BILLING_JOB_TOKEN` | Token do processo diário de reprecificação | obrigatória |
| `BILLING_REQUIRE_MFA` | `true` exige 2º fator em qualquer ambiente; `false` desliga | exige só em produção |
| `BILLING_MAX_MONTHLY_CENTS` | Teto de uma mensalidade, em centavos | 100000 |
| `BILLING_MAX_PACKAGE_FACTOR` | Quantas vezes o pacote do atleta pode ser ultrapassado | 2 |
| `BILLING_MAX_CREATES_PER_USER_DAY` | Criações por usuário em 24 h | 300 |
| `BILLING_MAX_CREATES_PER_DAY` | Criações no total em 24 h | 400 |

## Lista de configuração antes da produção

**Supabase**
1. Aplicar as migrações até a `056`.
2. Autenticação → Multi-Factor: manter o TOTP habilitado.
3. Publicar as funções, incluindo `billing-withdraw-guard`.
4. Conferir que só 2 ou 3 pessoas têm permissão de edição em Mensalidades.

**Asaas (conta de produção)**
1. Ligar a **Validação de saque via Webhook** (Integrações → Segurança), com a URL da função `billing-withdraw-guard` e o token `ASAAS_WITHDRAW_TOKEN`. Marcar também a opção de validar saques feitos pelo site, se não quiser depender só do token por SMS ou app.
2. Manter o **Split de pagamento** desabilitado.
3. Gerar a chave da API com **data de expiração** e anotar a data para renovar.
4. Webhook de cobranças apontando para `billing-webhook`, com o token.
5. Ativar a verificação em duas etapas da conta e do usuário que acessa o painel.

**GitHub**
1. Ativar secret scanning e push protection no repositório.
2. Conferir o histórico por chaves antigas e trocar qualquer uma encontrada.
3. Exigir revisão antes de unir alterações em `supabase/` e `js/billing-*`.

## Como acompanhar

- `select billing_audit_summary(24)` (perfil de cobrança) resume, por usuário, as ações das últimas 24 h, com contagem, total e maior valor.
- Qualquer `create_blocked` ou `withdraw_refused` merece olhar no mesmo dia.

## O que esta revisão não cobre

Não é um teste de invasão e não confirma a configuração real do Supabase e do Asaas, apenas o código e as migrações. Faça os testes de abuso no sandbox antes de ligar a produção: uma família tentando mexer na mensalidade de outra, chamada sem login, chamada de outra origem e webhook repetido.
