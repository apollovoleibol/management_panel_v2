# Roteiro de publicação: matrícula v2, posições abertas e app

Ordem para colocar tudo no ar sem quebrar a v1. Cada passo que toca produção precisa da autorização de quem responde pelo sistema.

## Estado em 02/12/2026

**Concluído desde 01/12:**
- PR do Huddle (`feat/matricula-v2-posicoes`) mesclado na `main` (v2.19.0) e Manager App publicado com "Vagas por posição".
- `chatbot_v2` **público** por decisão do responsável ("Mantenho público"), com GitHub Pages em `apollovoleibol.github.io/chatbot_v2/`. O repositório não guarda segredos: a chave pública do Supabase (anon) é a única presente, e `matricula.js` é testado para não conter `service_role`, Asaas, `sk_live` ou `access_token`.
- Apps Script movido para a **versão 126**, mesma URL.
- Teste de ponta a ponta no **sandbox** do Asaas: `options`, `finish` com Pix, pagamento no sandbox, matrícula `paid`.
- Interface do chat v2 refeita (commit `ed71876`): logo assinatura, contraste nos temas claro e escuro, header sempre visível (inclusive ao voltar para conferir a aprovação), "Quando você começa" em cartões de data com a regra recolhida, texto de identificação reescrito, `matricula.js?v=3`.

**Continua pendente:**
- Produção do Asaas: configurar `ASAAS_BASE_URL` e a chave de produção (tarefa do responsável). **Não divulgar o link do chat v2 às famílias antes disso.**
- Sigilo de `payment_plan` e `payment_bank` (o papel `authenticated` ainda lê essas colunas).
- Classificar as equipes competitivas (Johnson, Aldrin, Collins, Borman, Equipe Masculino sub, Equipe Feminino sub) só depois do chat v2 realmente no ar.
- Revalidar que o assistente não inventa posições em equipes não competitivas.
- Não testado: primeiro login Google ligando o atleta, escolha de forma de pagamento com `not_before`, PWA em aparelhos reais, arte do ícone maskable, e o chat v2 em celular real.

## Estado em 01/12/2026 (fim do dia)

**Feito em produção (com a sua autorização):**
- Pré-verificação só de leitura: todos os pré-requisitos existiam; nada aplicado antes; `tryouts.status` sem restrição de valores; 66 agendamentos em `IN_REGISTRATION` (aprovados) e 59 em `TECNOFIT`.
- Migrações **058, 059 e 060** aplicadas no Supabase `hrakdydodcmllwnkmrkg` (SQL Editor). `VERIFY_058_060.sql`: 12 de 12 verificações verdadeiras. Nenhuma equipe é competitiva ainda.
- Edge Functions: `enroll` (nova, com verificação de JWT), `billing-webhook`, `billing-asaas` (+ `_shared/billing-due.mjs`) e `billing-pix-automatic` atualizadas. Cada alteração foi aplicada sobre o código que já estava publicado (conferido por hash) e o resultado bate com o repositório. Teste de fumaça: `enroll` responde 403 para origem errada, 401 sem JWT e 409 com mensagem para agendamento inexistente; as outras três sobem e recusam chamada sem sessão como antes.
- Apps Script "Assistente de IA - Apollo": o código publicado era idêntico ao do repositório v1; `Code.gs` e `BookingConsent.gs` foram atualizados (hash conferido) e a implantação existente foi movida para a **versão 125**, mantendo a mesma URL do chat.
- Repositório privado `apollovoleibol/chatbot_v2` criado e enviado.
- Branch `feat/matricula-v2-posicoes` do Huddle enviada ao GitHub (não está na `main`).

**Ainda não feito:**
- Abrir/mesclar o PR do Huddle (`feat/matricula-v2-posicoes`) e publicar o Manager App (`apollo-manager-app`, alterações só locais na branch `feat/posicoes-abertas`).
- Tornar `chatbot_v2` público e ligar o Pages (ou publicar onde preferir).
- Sigilo de `payment_plan` e `payment_bank` (hoje o papel `authenticated` ainda lê essas colunas).
- Classificar as equipes competitivas, só depois do chatbot v2 no ar.
- Conferir `ASAAS_BASE_URL` (sandbox ou produção) antes da primeira matrícula real: a função `enroll` cria cobrança de verdade no ambiente configurado.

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
