# Roteiro de publicação: matrícula v2, posições abertas e app

Ordem para colocar tudo no ar sem quebrar a v1. Cada passo que toca produção precisa da autorização de quem responde pelo sistema.

## Estado em 01/12/2026

- Pronto e **não** publicado: migrações 058, 059 e 060; funções `enroll` e `billing-webhook` (alterada); `billing-asaas` e `billing-pix-automatic` (alteradas); Huddle v2.19.0; Manager App v0.15.0; Apps Script do chatbot v2.
- Feito: repositório privado `apollovoleibol/chatbot_v2` criado e com o commit inicial (`main`). Privado de propósito; para servir pelo GitHub Pages ele precisa ficar público (Settings → General → Danger Zone → Change visibility), depois Pages → Deploy from branch `main`.
- Alterações do Huddle (`management_panel_v2`) e do Manager App (`apollo-manager-app`) estão só na pasta local, sem commit.

## 0. Antes de tudo

1. Backup (Supabase → Database → Backups).
2. Rodar `supabase/PREFLIGHT_058_060.sql` (só leitura) e conferir: valores de `status` dos agendamentos, restrição de `tryouts.status`, gatilhos, o que o papel anônimo pode, formato dos planos. Se `tryouts.status` tiver restrição de valores, incluir `ENROLLED` nela antes da 058.
3. Resolver o sigilo de `payment_plan` e `payment_bank` (pendência do `IMPLEMENTACAO_REAL.md`) **antes** de ligar a matrícula para famílias.

## 1. Banco

Aplicar no SQL Editor, uma por vez, nesta ordem, parando se houver erro: `058_matricula_v2.sql`, `059_subscription_not_before.sql`, `060_equipes_competitivas_posicoes.sql`. Depois rodar `supabase/VERIFY_058_060.sql` (esperado: tudo `true`). Desfazer: `supabase/ROLLBACK_058_060.sql`.

Efeito imediato: nenhuma equipe é competitiva (`competitive = false`), então nada muda para o chatbot v1 até alguém classificar equipes.

## 2. Funções (Supabase → Edge Functions)

- Publicar: `enroll` (com verificação de JWT ligada, o padrão), `billing-webhook`, `billing-asaas`, `billing-pix-automatic`.
- Secrets novos: `ENROLL_DUE_DAY` (opcional, padrão 10). Os de cobrança já existem (`docs/SEGURANCA_COBRANCA.md`).
- Testar `enroll` no **sandbox** do Asaas (`ASAAS_BASE_URL` de sandbox): `options` com um agendamento de teste, `finish` com Pix, pagar no sandbox, conferir que a matrícula vira `paid` e que o primeiro login Google liga o atleta.

## 3. Sites

- Huddle: publicar `management_panel_v2` (GitHub Pages da v2). Cache: os arquivos já têm `?v=` novo.
- Manager App: publicar `apollo-manager-app` (a seção "Vagas por posição" só aparece com equipes competitivas).
- Chatbot v2: tornar o repositório público e ligar o Pages (ou publicar onde preferir). O Apps Script **não** atualiza sozinho: colar `apps-script/Code.gs` e `BookingConsent.gs` no projeto e criar nova implantação.

## 4. Só depois

1. Classificar as equipes competitivas no Huddle (editor da equipe → "Equipe competitiva") **somente quando o chatbot v2 estiver no ar**; o v1 seria recusado nelas.
2. O técnico abre as posições no Manager App.
3. Primeira matrícula real acompanhada: conferir a cobrança no Asaas, o status `paid`, o acesso na Área do atleta e o aviso de "primeira mensalidade já foi paga".

## Testes que dependem de pessoas e aparelhos

Login Google dentro do app instalado no iPhone; instalação no Android; telas do Huddle e do Manager App com contas reais de administrador, atendimento e técnico; ícone "maskable" (arte da marca).
