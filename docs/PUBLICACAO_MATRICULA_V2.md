# Roteiro de publicação: matrícula v2, posições abertas e app

Ordem para colocar tudo no ar sem quebrar a v1. Cada passo que toca produção precisa da autorização de quem responde pelo sistema.

## Estado em 02/12/2026

**Concluído desde 01/12:**
- PR do Huddle (`feat/matricula-v2-posicoes`) mesclado na `main` (v2.19.0) e Manager App publicado com "Vagas por posição".
- `chatbot_v2` **público** por decisão do responsável ("Mantenho público"), com GitHub Pages em `apollovoleibol.github.io/chatbot_v2/`. O repositório não guarda segredos: a chave pública do Supabase (anon) é a única presente, e `matricula.js` é testado para não conter `service_role`, Asaas, `sk_live` ou `access_token`.
- Apps Script movido para a **versão 126**, mesma URL.
- Teste de ponta a ponta no **sandbox** do Asaas: `options`, `finish` com Pix, pagamento no sandbox, matrícula `paid`.
- Interface do chat v2 refeita (commit `ed71876`): logo assinatura, contraste nos temas claro e escuro, header sempre visível (inclusive ao voltar para conferir a aprovação), "Quando você começa" em cartões de data com a regra recolhida, texto de identificação reescrito, `matricula.js?v=3`.

**02/12, mais tarde:**
- Chatbot v1 fora do ar: `apollovoleibol.github.io/chatbot/` redireciona para o v2 (commit `006c864`, repositório `chatbot`).
- Equipes classificadas como competitivas: Aldrin, Borman, Collins, Hopper, Johnson, Equipe Masculino e Equipe Feminino (Armstrong ficou de fora). Posições ainda precisam ser abertas pelo técnico no Manager App.
- **Sigilo financeiro aplicado (migração 061):** `authenticated` não lê nem grava `athletes.payment_plan` e `athletes.payment_bank`; os valores vivem em `v2_athlete_payment_settings`. Verificação `VERIFY_061.sql` com tudo `true`; testado como administrador, técnico e família. Huddle `2.20.2`, Manager App (`d813e92`) e `billing-asaas` (implantada, hash igual ao repositório) leem a tabela privada. Painel v1 deixa de funcionar nas telas de atletas (decisão do responsável). Coluna nova em `athletes` precisa de `grant select/insert/update` ao `authenticated`. Desfazer: `ROLLBACK_061.sql`. Os campos legados continuam preenchidos (limpá-los é um passo posterior).
- Corrigido o login do Huddle (`auth.js`: `rpc().catch` não existe no supabase-js), que travava em "Não foi possível verificar o acesso" desde a v2.19.0.

**Continua pendente:**
- Produção do Asaas: configurar `ASAAS_BASE_URL` e a chave de produção (tarefa do responsável). **Não divulgar o link do chat v2 às famílias antes disso.**
- Abrir as posições das equipes competitivas no Manager App; remover do legado (`private.v2_legacy_customers`) a conta do v1, se o v1 foi aposentado; limpar os campos legados de `athletes` (passo 3 de `ISOLAMENTO_FINANCEIRO_LEGADO.md`).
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

## Quadro de turmas 2027, grade por ciclo e virada (migrações 066, 067 e 068) — APLICADAS em 02/12/2026 (`enroll` e Apps Script v127 também publicados)

Ordem, sempre com a sua autorização e uma etapa por vez:
1. `supabase/PREFLIGHT_066_068.sql` (só leitura): equipes esperadas existem, nomes novos livres, local do Funcel, colunas obrigatórias de `teams`, rematrículas já feitas nas turmas que mudaram, **corpo das 3 funções igual ao do repositório** e equipes ativas sem oferta.
2. Confirmar os **valores** das turmas novas (Sub-15/16 masculino R$ 100,00; Adulto misto seg./qua. R$ 159,90 e sexta R$ 109,90, copiados de turmas parecidas) (a janela da rematrícula no contrato já está em 03/12/2026 a 05/01/2027).
3. Aplicar 066, depois 067, depois 068; rodar `VERIFY_066_068.sql` (tudo `true`). Desfazer: `ROLLBACK_067_068.sql` e depois `ROLLBACK_066.sql`.
4. **Só depois da 067** publicar a função `enroll` (ela lê `team_season_schedules` e as datas de treino de `seasons`; sem a migração ela cai para o comportamento antigo).
5. Colar `chatbot_v2/apps-script/Code.gs` no Apps Script e criar nova implantação (lê a grade por ciclo; sem a migração, usa `teams.training_schedule`).
6. Publicar o Huddle (`HEAD:main`). Equipes novas nascem fora do agendamento; liberar quando o ciclo começar.
7. **Em 01/01/2027, e antes de 18/01/2027:** `select public.season_rollover(2027);` (ensaio) e, conferido, `select public.season_rollover(2027, true);`. Antes de 01/01 o gatilho recusa editar `teams.training_schedule` fora da linha do ciclo, com mensagem clara; use o editor da equipe no Huddle.

## Rematrícula: taxa por Pix do Asaas e pendências de 2026 (migração 069 e função `reenroll-pay`) — NÃO publicadas

Ordem, sempre com a sua autorização e uma etapa por vez (a função e o formulário dependem da migração):
1. Aplicar `supabase/migrations/069_rematricula_taxa_asaas.sql` no SQL Editor e rodar `supabase/VERIFY_069.sql` (tudo `true`). Desfazer: `ROLLBACK_069.sql`. Hoje há 1 rematrícula em andamento (Aldrin, sem comprovante): nada dela se perde.
2. Criar a função `reenroll-pay` (Edge Functions > Deploy a new function), com `verify_jwt` ligado (padrão) e os arquivos `index.ts`, `../_shared/billing-guard.mjs`, `../_shared/billing-runtime.ts` e `../_shared/reenroll-pay.mjs`. Usa os mesmos segredos da `enroll` (`ASAAS_API_KEY`, `ASAAS_BASE_URL`, origem permitida).
3. Publicar o Huddle (`HEAD:main`): formulário e painel novos.
4. **Antes de abrir para as famílias: Asaas em produção.** Hoje `ASAAS_BASE_URL` aponta para o sandbox, onde ninguém consegue pagar de verdade. Trocar `ASAAS_API_KEY` e `ASAAS_BASE_URL` nos segredos das funções (isso vale também para `enroll`) e fazer um Pix real de R$ 40,00 acompanhado.
5. Teste no sandbox (antes da troca): fazer a rematrícula de um atleta de teste até a etapa do Pix e pagar pela tela de simulação do Asaas; a tela deve confirmar sozinha. No painel, "Sem pendências de 2026" muda a situação para *Confirmada*.
