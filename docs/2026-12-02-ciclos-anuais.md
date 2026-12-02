# Ciclos anuais (2026 → 2027) — o que foi pedido e como foi resolvido

Sessão de 02/12/2026. Vale para o **Manager App** (repositório `Apollo Manager App`, Vercel) e para o **Huddle / Painel de Gestão v2** (este repositório, GitHub Pages). O banco é um só (Supabase `hrakdydodcmllwnkmrkg`), por isso as migrações ficam aqui. Uma cópia deste documento está em `docs/2026-12-02-ciclos-anuais.md` do Manager App.

## 1. Pedido

> Todo o desenvolvimento passa a mirar o calendário de 2027. Os dados de 2026 **não** podem ser apagados: ficam associados a um ciclo. Em 01/01/2027, Manager App e Huddle mostram **somente** dados de 2027, e **nada** é comparado com o ciclo anterior. Métricas, atletas, equipes, tarefas, leads, atendimento e conversão, chamadas, atividades recentes e competições entram no recorte.

Decisões do usuário (todas aprovadas):

| # | Tema | Regra adotada |
|---|------|---------------|
| a | Atletas sem rematrícula em 01/01 | Tolerância até **31/01/2027** como "rematrícula pendente"; depois deixam de ser ativos. O prazo é configurável (`seasons.grace_until`). |
| b | Tarefas | Pendentes atravessam a virada; concluídas ficam no ciclo em que foram concluídas. |
| c | Leads na virada | Funil de 2027 conta o **agendamento**; o de 2026 conta o **primeiro contato**. Cada evento vale no ciclo da sua própria data. |
| d | Arquivo 2026 no Huddle | Só leitura, só administradores, área separada fora do menu, banner e tom distintos, sem comparação, volta ao ciclo atual ao sair, indicador de ciclo sempre visível. **Nunca** no Manager App. |
| e | Inadimplência | Passa de um ciclo para outro como saldo de abertura (recebíveis em aberto em 2027 ligados ao título original). **Ainda não implementado**: o usuário vai detalhar por causa da saída do Tecnofit e do Huddle virar o gestor de pagamentos. |
| f | Onde configurar | Principalmente no Huddle. O Manager App só mostra o ciclo e dá ao administrador um seletor de pré-visualização. |

## 2. Modelo

- **Ciclo = ano civil no fuso de Brasília** (offset fixo -03:00, sem horário de verão). Muda sozinho à 0h de 01/01, sem ninguém apertar nada.
- **Evento com data própria** (treino, presença, tarefa, agendamento, competição, notificação…) pertence ao ciclo do ano da **própria data**. Por isso **não há coluna de ciclo** nas tabelas de eventos: o recorte é por consulta (`>= início` e `< fim` do ciclo).
- **Entidade persistente** (atleta, equipe, técnico, local) segue como está; a situação do atleta no ciclo é **calculada**, não gravada.
- Nenhum dado de 2026 foi alterado ou apagado.

## 3. Banco (Supabase) — migrações aplicadas em produção

Arquivos em `supabase/migrations/`, rollback em `supabase/`.

- **064_ciclos_anuais.sql** (`ROLLBACK_064.sql`): tabela `public.seasons(year, starts_on, ends_on, grace_until)` com 2026 e 2027 (2027 com `grace_until = 2027-01-31`); `private.current_season_year()`; `public.season_info(p_preview smallint default null)`. Só `private.v2_role() = 'admin'` pode pedir outro ciclo (pré-visualização). RLS: `authenticated` só lê; `anon` nada.
- **065_rematricula_status_manager.sql** (`ROLLBACK_065.sql`): `public.manager_reenrollment_status(p_season)` devolve, só leitura, quais atletas concluíram (`concluida`) ou recusaram (`declinada`) a rematrícula do ciclo. Necessária porque `reenrollments` não é legível pelo app (RLS sem políticas). Respeita `v2_can('athletes','view')` e o escopo de equipes do usuário.

Não foram criadas `athlete_seasons` nem `team_seasons`: a rematrícula já existia em `reenrollments` (migrações 049–063).

### Regra do atleta no ciclo (igual nos dois apps)

`athleteState(ciclo, atleta, rematrículas, hoje)` → `active` | `pending` | `out`:
1. `is_active = false` → `out`.
2. Ciclo sem `grace_until` (2026) → `active`.
3. Atleta **cadastrado dentro do ciclo** → `active`.
4. Rematrícula `concluida` → `active`; `declinada` → `out`.
5. Sem rematrícula: até `grace_until` (inclusive) → `pending` ("Rematrícula pendente"); depois → `out`.

Nada é gravado: é só exibição.

## 4. Manager App (`Apollo Manager App`)

Núcleo: `js/season.js` (funções puras: `brazilYear`, `seasonWindow`, `normalizeSeason`, `inSeason`, `applySeason`, `rollingSince`, `taskInSeason`, `clampFrom`, `athleteState`) e a loja Alpine `season` em `js/app.js` (`load()`, `setPreview(ano)`, `has()`, `athleteState()`, `reenroll`). Prévia só do administrador, em `sessionStorage` (`apollo.season.preview`), nunca gravada. Testes: `season.test.mjs`.

| Versão | O que entrou |
|--------|--------------|
| 0.22–0.23 | Base do ciclo, rótulo no cabeçalho, seletor de prévia para administradores, tarefas filtradas. Cabeçalho: em 2026 só "Ciclo 2026"; a partir de 2027 só "Administração"/"Técnico" (pedido do usuário para evitar quebra de linha). |
| 0.24.0 | Treinos, chamadas e tela Hoje pelo ciclo (calendário preso ao ano, estatísticas, sequência que recomeça a cada ciclo, janelas móveis recortadas, "Total geral" removido). |
| 0.24.1 | Corrige a volta à página ao trocar de ciclo: `refreshCurrentPage` zerava `currentPage` e a restauração por `Alpine.nextTick` nunca rodava; agora usa `setTimeout`. |
| 0.25.0 | Painel do admin: treinos/presença/cadastros/tarefas do ciclo; funil de leads pelo ciclo (primeiro contato **ou** agendamento); filtros de período sem "Mês anterior" quando seria do ciclo anterior; opção "Ciclo". |
| 0.26.0 | Atletas: "Rematrícula pendente" (filtro e etiqueta âmbar), saída das listas após a tolerância; convocação, MVP, scout e tela Hoje ignoram quem saiu. |
| 0.27.0 | Competições (pela data da competição) e notificações (por `sent_at`) pelo ciclo. |

Limitações conhecidas no Manager App:
- Indicadores do assistente (`v2_service_metrics`: tempo até agendar, retorno humano, satisfação) continuam em "últimos 30 dias": a função do banco ainda não recorta por ciclo.
- Composição das equipes competitivas por ciclo não foi recortada (já cobre 2027 via migração 063).

## 5. Huddle (`management_panel_v2`)

Núcleo: `js/season.js` (mesmas funções, mais `seasonAthleteState`, `seasonLoad`, `seasonSwitch`), chip do ciclo na barra lateral e `js/archive.js`. Testes: `ciclos-anuais.test.mjs` (pglite, migração 064), `ciclos-anuais-ui.test.cjs`.

| Versão | O que entrou |
|--------|--------------|
| v2.20.0 | Base (migração 064, chip do ciclo). |
| v2.21.0 | `liveLoadPanel` filtra pelo ciclo: treinos e presenças, agendamentos de teste (contato **ou** agendamento), competições, cancelamentos, treinos extras, substitutos, indisponibilidades, lançamentos e pagamentos de técnicos. Atletas pela regra acima (`active`, `reenrollPending`). |
| v2.21.1 | Seletor de ciclo para o administrador (prévia, só nesta aba). |
| v2.21.2 | **Arquivo do ciclo** (`js/archive.js`) e gráfico de atletas sem meses do ciclo anterior nem projeção para o seguinte. |
| v2.21.3 | Seletor de ciclo movido para o menu lateral, logo abaixo de "PAINEL DE GESTÃO" (pedido do usuário). |

### Arquivo do ciclo (proteções)

Ativo quando `SEASON.preview` e `SEASON.year < SEASON.currentYear` e o perfil é administrador. Fora do menu principal (o menu some); banner tracejado cinza-azulado e barra superior em outro tom; rótulo "Arquivo · Ciclo 2026"; só números do próprio ciclo, sem comparação; qualquer ação de gravação é recusada (clique e `liveRequireSession`); "Voltar ao ciclo 2027" restaura o ciclo atual. A prévia vive só em `sessionStorage`, então uma nova sessão abre sempre no ciclo em andamento. Enquanto 2026 é o ciclo atual (até 31/12/2026) o Arquivo **não pode ser exercitado de verdade**; só testado simulando `SEASON.currentYear`.

## 6. Outros pedidos atendidos na mesma sessão (Manager App)

- Telas que abriam janela central voltam a abrir **de baixo para cima** (folha), em qualquer largura, exceto confirmações curtas; 26 modais usam `modal-backdrop modal-sheet`.
- Arrastar a alça da folha no celular não aciona mais o "puxar para atualizar" (`touchmove` não passivo + `overscroll-behavior`).
- Gestão > Equipes vazia: a contagem usava `athletes(count)`, que a migração 061 (permissão por coluna) bloqueia; passou a usar `athletes(id)`.
- Admin edita no app a faixa etária, descrição para o assistente, pacotes oferecidos, liberação para agendamento e se a equipe é competitiva. Para "Adulto" os campos de faixa etária somem; descrição cresce com o texto (altura inclui a borda); mensagem de pacotes explicada.
- Tela Equipe com a mesma linguagem visual das demais.

## 7. Como verificar e armadilhas

- **Prévia**: no Manager App, rótulo do cabeçalho (admin); no Huddle, chip no menu lateral. Em 2027 em prévia o app mostra zero treinos e todos os atletas como "rematrícula pendente" (só existe 1 rematrícula em andamento em 02/12/2026).
- **Deploy**: Manager App = push em `main` (Vercel; conferir `/js/version.js`; o service worker tem lista de pré-cache em `sw.js`). Huddle = enviar **só `HEAD:main`** (push com duas refs não dispara o Pages); versões pinadas em `index.html` (`?v=`) e em testes (`pwa.test.cjs`, `enroll-static.test.mjs`).
- **SQL no editor do Supabase**: executar em transação única; "rollback de teste" no fim desfaz gravações, então gravar e verificar em execuções separadas. Funções/policies novas disparam o aviso "destructive operation": confirmar.
- **Migração 061**: `athletes` tem permissão por coluna; não usar `select('*')` nem `athletes(count)`.
- Ao testar no navegador, limpar service worker e caches antes de recarregar.
- Lista de arquivos do Manager App que **não** devem entrar em commits desta frente: `.gitignore` e `supabase/migrations/012_tecnofit_finance_imports.sql` (alterações antigas, não relacionadas).

## 8. Pendências

1. **Inadimplência como saldo de abertura** (decisão e), aguardando detalhamento do usuário (descontinuação do Tecnofit, Huddle como gestor de mensalidades). As telas de finanças do Huddle **não** foram recortadas por ciclo.
2. Ferramenta de **virada de ano** (checagens e rotinas de 01/01/2027) e conferir o fuso à 0h.
3. Recorte do `v2_service_metrics` por ciclo (função do banco).
4. Revisar relatórios e telas financeiras do Huddle que usam `lastMonths(...)` (cruzam ciclos).
5. Itens externos do usuário: configuração de produção do Asaas, testes em aparelho real, origem das posições abertas do Aldrin.
