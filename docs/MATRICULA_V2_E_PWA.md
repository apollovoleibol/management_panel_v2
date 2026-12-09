# Chatbot v2, matrícula com cobrança no Huddle e aplicativo (PWA)

Proposta de 01/12/2026. Nada aqui foi aplicado no Supabase de produção nem publicado.

## Decisões já tomadas

| Tema | Decisão |
|---|---|
| Login da família | Só Google, como hoje. A matrícula pede o **e-mail Google** do atleta adulto ou do responsável. |
| Primeira mensalidade | **Cobra só o que resta do mês:** mensalidade × treinos restantes ÷ (treinos previstos − treinos cancelados). Arredondamento ao centavo mais próximo. Quem começa no primeiro treino do mês paga a mensalidade inteira. Treinos fora do período de treinos do ciclo (recesso: depois de `trainings_until` ou antes de `trainings_from` em `seasons`) não contam nem nos previstos nem nos restantes (correção de 09/12/2026). A conta aparece completa para o atleta antes de pagar. Código e testes: `supabase/functions/_shared/enrollment-proration.mjs` e `enrollment-proration.test.mjs`. |
| Data de início | A família **escolhe a data**: o próximo treino ou uma data mais adiante (os 3 próximos treinos e o primeiro do mês seguinte), para não haver correria quando a aprovação sai na véspera do treino. Cada opção já mostra o valor da primeira cobrança. |
| Contrato e taxa | Contrato 2027 (`contrato-2027-v1`), aceite com hash, **sem taxa de matrícula**. |
| Segurança | O acesso automático de atletas só liga depois de confirmado o isolamento de `payment_plan` e `payment_bank` (pendência de `IMPLEMENTACAO_REAL.md`, itens 1 e 2). |

## Parte 1: o que a auditoria da Área do atleta encontrou

Corrigido nesta versão (v2.18, `js/athlete-live.js`, `js/portal-billing.js`):

1. **A Início não via a cobrança real.** O cartão "O que precisa da sua atenção" lia só o histórico importado do Tecnofit. Com o Tecnofit saindo, um atleta com mensalidade atrasada no Asaas veria "nenhuma mensalidade vencida". Agora usa `PortalBilling.attention()` (atraso, total e próximo vencimento) e tem estados de carregando, erro e em dia.
2. **Textos do Tecnofit** ("relatório do Tecnofit", "Histórico Tecnofit", "relatórios importados") foram trocados por "Histórico anterior". Para atletas novos o bloco nem aparece.
3. **`prompt()`, `confirm()` e `alert()`** (ausência, competição, imagem) viraram folha de decisão com botões de 48 px e aviso na tela. Antes, responder a uma competição pedia dois "OK/Cancelar" seguidos.
4. **Sem memória do que já foi feito.** O botão "Avisar ausência" e "Responder" continuavam iguais depois do envio. Agora mostram "Ausência avisada ✓" e "Vou participar ✓ / Não vou ✓".
5. **Cabeçalho** dizia "Informações reais do cadastro..." (texto de bastidor); agora mostra o atleta e a equipe, o que importa para quem tem vários filhos.

Ainda aberto (precisa de decisão ou de dados reais):

- `portalRead('attendance', ...)` e as demais leituras trazem **todas as linhas** que a RLS permite, sem limite nem período. Cresce com o tempo; precisa de filtro por atleta e janela.
- "Evolução" só mostra presença; sem avaliações ou scout é a aba mais vazia.
- Contas de responsável com vários filhos: o seletor de atletas fica no cabeçalho; vale testar com 3 ou mais.
- Validar tudo com contas reais de atleta adulto, responsável e responsável com dois filhos (a tela autenticada não foi aberta nesta revisão; só a leitura do código, os 252 testes e a verificação de sintaxe).

## Parte 2: Aplicativo (PWA)

Entregue: `manifest.webmanifest`, `sw.js`, `offline.html`, `js/pwa.js`, convite de instalação dentro da Área do atleta, teste `pwa.test.cjs`.

- **Cache seguro:** o service worker só toca no próprio domínio, só em GET. Nada de Supabase, Asaas ou token entra em cache.
- **Convite:** aparece só depois de a pessoa estar dentro, some por 14 dias se dispensado e nunca aparece dentro do app instalado. No Android usa o botão nativo de instalar; no iPhone mostra o passo a passo.
- **Atenção no iPhone:** o app instalado tem **armazenamento separado do Safari**. Quem instala depois de logar no Safari terá de entrar com o Google **uma vez** ao abrir pelo ícone. O convite já avisa. Precisa de teste em iPhone real (login Google dentro do app instalado), porque se o retorno do OAuth abrir no Safari a sessão se perde.
- **Escopo:** o service worker só controla `area-do-atleta.html`, para nunca interferir no painel, na rematrícula nem no contrato.
- **Ícone:** falta um ícone "maskable" (Android recorta o ícone atual). Pede arte da equipe de marca.

### Notificações (próxima fase)

O app já sabe receber e abrir um aviso (`push` e `notificationclick` no `sw.js`). Falta o envio:

1. Chaves VAPID nos Secrets do Supabase.
2. Tabela `push_subscriptions` (atleta/conta, endpoint, chaves, aparelho) com RLS: a família só grava a própria.
3. Botão "Ativar avisos" na Área do atleta (no iPhone só funciona com o app instalado, iOS 16.4 ou superior; exige gesto do usuário).
4. Edge Function agendada que envia: 3 dias antes do vencimento, no dia, 1 e 5 dias de atraso, treino cancelado. Reaproveita as regras de `billing-notices.js` e a função `call-reminder`.
5. Cobrança de quem não instalou continua por WhatsApp (já existe).

## Parte 3: Chatbot v2 e matrícula

A base está em `chatbot_v2/` (cópia do chatbot atual, sem histórico Git). Crie o repositório `apollovoleibol/chatbot_v2` no GitHub e publique de lá; esta sessão não tem a ferramenta `gh` nem foi autorizada a publicar.

### O que muda em relação ao chatbot atual

| Hoje | v2 |
|---|---|
| Aprovado + formulário concluído → status `TECNOFIT`, e a secretaria "insere manualmente no Tecnofit" (migração 039) | Aprovado → **matrícula completa dentro do chat**, sem trabalho manual |
| `processarCadastro` grava a ficha em `athletes` | Grava a ficha, **aceita o contrato**, **gera a primeira cobrança** e **vincula o acesso** em uma única operação atômica no servidor |
| Pagamento por canais externos | Pix ou cartão da primeira cobrança no próprio fim da matrícula |

### Fluxo da matrícula (quem foi aprovado pelo técnico volta ao chat)

1. **Reconhecimento:** WhatsApp do chat → agendamento aprovado (já existe: `tryouts.athlete_id`, `verificarCadastroAtleta`).
2. **Quem está matriculando:** atleta adulto ou responsável. Menor sempre exige responsável maior de idade (regra já no banco, migrações 040 e 042).
3. **Dados:** atleta (nome, nascimento, CPF se tiver), responsável (nome, CPF, WhatsApp), endereço, anamnese (sempre reescrita, como na rematrícula).
4. **Acesso:** e-mail Google de quem vai entrar no Huddle (confirmado digitando duas vezes e com aviso "precisa ser Gmail/Google").
5. **Plano:** equipe e frequência vindas da avaliação aprovada, com a **mensalidade-base e o proporcional** já calculados no servidor.
6. **Contrato 2027 e regulamento:** leitura e aceite eletrônico com hash SHA-256 (mesmo mecanismo da rematrícula). LGPD, saúde e imagem como na rematrícula.
7. **Pagamento:** Pix (QR e copia-e-cola) ou cartão do **proporcional do mês**.
8. **Boas-vindas** (abaixo) e botão para o Huddle.

Cada passo salva rascunho no servidor, como a anamnese da rematrícula (migração 055); a pessoa pode sair e voltar.

### Tela de boas-vindas

Sugestão de texto (mais curto que o seu exemplo, na ordem em que a pessoa precisa agir):

> **Bem-vindo à Apollo, Ana!** 🏐
> Sua matrícula está feita.
>
> **Seu primeiro treino**
> Quarta, 10/12 · 19h
> Ginásio do Núcleo Centro · Rua X, 123 (abrir no mapa)
>
> **Seu técnico**
> Fulano de Tal
>
> **Seu plano**
> Adulto Feminino · 2x por semana · R$ 189,90 por mês
> Mensalidade deste mês (proporcional): R$ 94,95 — **paga**
>
> **[ Abrir minha área do atleta ]**
> Lá você acompanha treinos, avisa ausências e paga as próximas mensalidades. Entre com o Google do e-mail que você cadastrou.
> *[Instalar o app] [Adicionar ao calendário]*

Escolhas de experiência:

- **Primeiro treino com data e hora reais**, não "você começa no dia X". O dia sai dos horários da equipe e dos cancelamentos.
- **Endereço com botão de mapa** e botão para adicionar ao calendário.
- Mostrar o que foi pago, para a pessoa não duvidar se a cobrança passou.
- Para menor: "Bem-vindo, [Responsável]! [Atleta] agora é atleta Apollo." O acesso é do responsável.
- Um único botão principal. O convite para instalar vem depois, já dentro do Huddle.

### Servidor: o que precisa existir

Modelo: as funções `reenroll_*` (sessão de 2 h, só o hash no banco, limite por identificador e IP, nada devolvido além do necessário).

- **Migração `058_matricula_v2.sql` (a escrever e testar com PGlite, como as outras):**
  - tabela `enrollments` (ficha em rascunho, aceite do contrato com hash e versão, e-mail Google, cobrança gerada, status);
  - funções `enroll_*`: abrir sessão, salvar rascunho, calcular plano e proporcional, concluir;
  - **concluir** é atômica: cria/atualiza `athletes`, grava o aceite, grava o vínculo em `v2_athlete_access` pelo e-mail Google, e registra o pedido de cobrança. Falhou uma etapa, nada fica pela metade.
- **Vínculo de acesso (conferido nas migrações 013 e 015):** `v2_athlete_access(user_id, athlete_id, relation)` aponta para `auth.users(id)`, com `relation` = `self` (atleta adulto) ou `guardian` (responsável de menor), e `v2_portal_link` exige que a relação bata com a idade. Como a linha precisa do `user_id`, e esse só existe depois do primeiro login Google, **a matrícula não pode gravar o acesso direto**: ela guarda o e-mail Google em `enrollments` e um gatilho (ou a própria `v2_my_access`, no primeiro login) cria o vínculo quando a conta com aquele e-mail aparecer. Isso é peça nova da migração 058.
- **Primeira cobrança:** nova ação na função `billing-asaas` (ou função própria) que cria **uma cobrança avulsa** com o valor proporcional. O `billing-guard` hoje recusa sem CPF do pagador e limita pelo pacote do atleta; o proporcional é menor que a mensalidade, então cabe no teto, mas o **CPF do pagador passa a ser obrigatório** na matrícula. O cálculo nunca vem do navegador (mesma regra de `PLANO_PACOTES_2027`).
- **Assinatura mensal:** a partir do mês seguinte, usar a cobrança recorrente já existente (`billing_subscriptions`, escolha da forma em `billing_family_choice`). A matrícula só precisa criar a assinatura com o primeiro vencimento certo.
- **Chatbot (Apps Script):** deixa de montar o cadastro. Ele passa a chamar as funções `enroll_*` pelo mesmo cuidado de segredo que a rematrícula (nada de chave de serviço no navegador).
- **Painel:** o status `TECNOFIT` e a fila "Inserir no Tecnofit" saem; entra "Matrícula concluída / aguardando pagamento".

### Riscos a decidir antes de escrever código

1. **Sigilo financeiro** (acordado como pré-requisito): pelo que o repositório mostra, **a exposição continua**. A migração 018 só copiou `payment_plan` e `payment_bank` para tabelas privadas; nenhuma migração retira o `SELECT` dessas colunas em `athletes`, e `IMPLEMENTACAO_REAL.md` diz que elas permanecem até adaptar a v1 e o Manager App. Falta uma migração que revogue a leitura de coluna (e a adaptação da v1/Manager App) **antes** de qualquer atleta ou responsável receber acesso. Confirmar também em produção, pois políticas foram criadas direto no SQL Editor.
2. **Família sem Gmail:** o login só Google deixa essas pessoas de fora. Aviso claro na matrícula e plano B de atendimento humano; link mágico por e-mail pode vir depois.
3. **Proporcional por treinos:** regra definida (cobra o que resta, sem mínimo). Falta só fixar o arredondamento (hoje: centavo mais próximo).
4. **Pagamento não confirmado:** se a pessoa não paga, a matrícula fica "aguardando pagamento" e o acesso fica em modo restrito (só ver e pagar)? Hoje a restrição por atraso existe (`billing_delinquency`); reaproveitar.
5. **Termos jurídicos:** o contrato 2027 vale para quem entra no meio da temporada? Hoje ele prevê "pacotes até dezembro" e rematrícula; vale uma revisão do advogado para entrada em janeiro a dezembro.

## Ordem sugerida

1. Publicar a v2.18 (Área do atleta + PWA) e testar em um iPhone e um Android reais.
2. Confirmar o isolamento financeiro em produção e decidir os riscos acima.
3. Escrever a migração 058 e as funções `enroll_*`, com testes PGlite.
4. Reescrever o fluxo no `chatbot_v2/index.html` e no `apps-script/`, com a tela de boas-vindas.
5. Notificações (VAPID, `push_subscriptions`, função agendada).

## Regra do proporcional, com o exemplo do produto

Equipe ABCD, mensalidade de R$ 100,00, terça e sábado. Fevereiro de 2027 tem 8 treinos previstos; o dia 23 (terça) é cancelado por um evento, sobram 7. O atleta começa em 20/02 (sábado) e ainda fará 2 treinos (20 e 27).

> R$ 100,00 × 2 ÷ 7 = **R$ 28,57**

Texto mostrado ao atleta antes de pagar (gerado por `explainProration`):

> A mensalidade é R$ 100,00 e, neste mês, a equipe terá 7 treinos (8 previstos, 1 cancelado).
> Você começa em 20/02/2027 e fará 2 treinos neste mês.
> Você paga só o que resta: R$ 100,00 × 2 ÷ 7 = R$ 28,57.
> A partir do mês seguinte, vale a mensalidade inteira.

Pontos de implementação:

- O servidor refaz o cálculo com este mesmo módulo e **recusa** valor vindo do navegador; a data de início precisa ser um dia de treino não cancelado.
- Cancelamento posterior (evento novo depois da matrícula) **não muda** o valor já cobrado; se um treino que o atleta pagou for cancelado, **a resposta é reposição (decidido em 01/12/2026), nunca crédito ou devolução**. Isso já existe: o técnico lança a reposição como treino extra ou horário estendido (migração 048, `makeup_for`), e a Área do atleta mostra "Reposição do treino de dd/mm". Fica valendo o que vale para todos os atletas: o treino cancelado fica pendente até a reposição cobrir os minutos perdidos.
- Mês seguinte: se a data escolhida é o primeiro treino do mês, a cobrança é inteira, e a recorrência começa no mês depois.
- Os dias de treino e cancelamentos vêm de `teams.training_schedule` e `v2_training_cancellations`, os mesmos que a Área do atleta já usa.

## Estado da implementação (01/12/2026)

**Mudança de desenho em relação ao plano inicial:** em vez de várias funções `enroll_*` abertas ao chatbot (que só tem a chave pública), a matrícula é concluída por **uma Edge Function `enroll`** com chave de serviço. Ela valida tudo, calcula o proporcional com `enrollment-proration.mjs`, cria a ficha, o pagador e a primeira cobrança. O navegador e o Apps Script só chamam essa função com o código do agendamento aprovado. Isso reduz a superfície exposta e mantém segredos fora do navegador.

Pronto e testado:
- **Migração 058** (`supabase/migrations/058_matricula_v2.sql`, **não aplicada**): tabela `enrollments` (rascunho, aceite do contrato com hash, data de início, conta do proporcional congelada, e-mail Google), sem escrita para `anon` nem `authenticated`; uma matrícula aberta por agendamento; matrícula paga exige contrato, início, valor, e-mail e ficha.
- **`v2_claim_pending_access()`**: no primeiro login Google, liga a conta ao atleta pelo e-mail da matrícula (`self` para adulto, `guardian` para menor). Só vale para e-mail confirmado e identidade Google; idempotente.
- **`js/auth.js` (v24)**: sem acesso de equipe nem de atleta, chama essa função e recarrega o acesso.
- Testes: `matricula-v2.test.mjs` (PostgreSQL descartável) e `auth.test.cjs`.

Também pronto (segunda rodada):
- **Edge Function `enroll`** (`supabase/functions/enroll/index.ts`, **não publicada**) e o núcleo testado `_shared/enrollment.mjs`. Duas ações:
  - `options`: identifica a família (agendamento aprovado + WhatsApp, 5 erros por agendamento e 30 por IP em 30 min), mostra os planos da equipe (1x/2x por semana, lidos de `v2_team_payment_plans`), os dias de treino quando o plano tem menos dias que a equipe e as datas de início com valor e a conta explicada.
  - `finish`: refaz o cálculo no servidor e **recusa valor ou data que o navegador mande diferente**; valida ficha (adulto ou menor), CPF de quem paga, contrato (`contrato-2027-v1` + hash) e saúde; cria ficha e matrícula numa transação (`enroll_commit`); cria a cobrança avulsa do proporcional no Asaas (Pix ou cartão) com a matrícula como referência; se o Asaas falhar, desfaz tudo (`enroll_rollback`); devolve a tela de boas-vindas (primeiro treino com hora, núcleo, endereço, técnico, plano, valor pago).
- **Acesso só depois de pago:** um gatilho marca a matrícula como `paid` quando o Asaas confirma a cobrança, e só então `v2_claim_pending_access()` liga a conta. Isso fecha a decisão aberta sobre quem ainda não pagou e protege contra matrícula feita com e-mail alheio.
- Mínimo de R$ 5,00 por cobrança (limite do Asaas): datas que dariam menos aparecem como indisponíveis.
- 283 testes passam (inclui `enrollment.test.mjs`, `enroll-static.test.mjs`, `matricula-v2.test.mjs`).

**Não verificado:** a função `enroll/index.ts` (Deno) não foi executada nem checada por tipos nesta máquina (sem Deno), e nada foi testado contra o Asaas sandbox nem contra o banco real.

Riscos e pendências antes de publicar:
1. ~~Cobrança recorrente no mês errado~~ **Resolvido (migração 059, não aplicada).** A assinatura da matrícula nasce sempre, com `not_before` = primeiro dia do mês seguinte ao de entrada. `billing-asaas` calcula o primeiro vencimento com `_shared/billing-due.mjs` (próxima ocorrência do dia, depois de hoje no fuso de Brasília e nunca antes de `not_before`) em Pix, cartão e troca de forma. O Pix Automático fica indisponível até essa data (o débito imediato cobraria o mês já pago) e a área do atleta explica: "Sua primeira mensalidade já foi paga na matrícula. A próxima vence em dd/mm".
2. **Status do agendamento.** Aceito `IN_REGISTRATION` e `APPROVED` como "aprovado pelo técnico" e marco o agendamento como `ENROLLED` depois. Confirmar se esse é o significado real em produção e se não há restrição de valores na coluna `tryouts.status` (não achei nas migrações, mas o banco pode ter).
3. **Gatilho da migração 039** (passagem para `TECNOFIT`) continua existindo; a matrícula v2 evita dispará-lo, mas ele deve ser removido quando o Tecnofit sair.
4. **Identificação fraca por natureza:** WhatsApp + código do agendamento, como o chat atual. O que impede abuso: só agendamento aprovado e sem ficha, limite de tentativas, cobrança em nome de quem informou o CPF e acesso só após pagamento.
5. **Cartão:** a cobrança avulsa por cartão abre o link de pagamento do Asaas (`invoiceUrl`); o fluxo de dados do cartão não passa pelo chatbot.
6. A mensalidade vem do **texto** dos planos da equipe ("2x por semana - R$ 189,90 ..."); plano cadastrado fora desse padrão não aparece e a equipe vê o aviso "planos não cadastrados".

Falta:
1. Fluxo no `chatbot_v2/index.html` e no Apps Script (telas de plano, dias, data, dados, contrato, pagamento e boas-vindas).
2. Resolver o risco 1 (assinatura do mês seguinte).
3. Sigilo de `payment_plan` e `payment_bank` antes de liberar acesso às famílias.
4. Publicar a função e a migração (só com a sua autorização) e testar no sandbox do Asaas.

### Conferido na terceira rodada (revisão)

- **Aviso de pagamento:** o `billing-webhook` agora reconhece a cobrança da matrícula (pela referência salva em `enrollments.asaas_payment_id`): grava o `athlete_id`, não consulta o Pix Automático e, com isso, o gatilho libera o acesso e a mensalidade aparece em Mensalidades. Alterado, **não publicado**.
- **Ficha do atleta:** `enroll_commit` insere colunas explícitas, então `created_at` e demais padrões da tabela continuam valendo (antes, `select *` gravaria NULL).
- **Auditoria:** a restrição de ações de `billing_audit_log` foi estendida (`enroll`, `enroll_subscription_failed`, `enroll_subscription_deferred`); sem isso os registros falhariam em silêncio.
- **Quem fecha o chat antes de pagar** volta ao chat, vê a mesma cobrança (Pix atualizado) e as boas-vindas, sem criar outra. Se já pagou, vê as boas-vindas pagas.
- **Irmãos:** o login chama `v2_claim_pending_access()` em toda carga, antes de ler o acesso; matrícula de um segundo filho liga sem precisar sair e entrar.
- **Gatilhos de `tryouts` (040–042):** mudar só o status para `ENROLLED`, e voltar a `IN_REGISTRATION` no desfazer, retorna cedo nos gatilhos de consentimento (só reagem a `CONFIRMED`).
- **Hash do contrato:** como na rematrícula (migração 051), o servidor guarda o hash enviado pelo navegador e confere só o formato e a versão do contrato; ele não prova o texto exibido. Se quiser prova de verdade, o servidor precisa receber o texto renderizado e calcular o hash.

## Chatbot v2: fluxo da matrícula (feito)

`chatbot_v2/matricula.js` + ganchos em `chatbot_v2/index.html`. Etapas: dados do atleta → responsável (só menor, decidido pela data de nascimento) → plano e dias → **data de início** (cada data com valor e a conta explicada; o quadro "Como é calculada a sua primeira mensalidade" fica sempre acima) → anamnese → declaração → e-mail Google e forma de pagamento → contrato → revisão com o valor no botão ("Confirmar e pagar R$ 28,57") → boas-vindas, Pix (copia e cola) e, após o pagamento confirmado, "Abrir minha área do atleta".

Verificado no navegador (celular 375 px, com respostas simuladas do servidor): telas de plano, data de início e resultado; sem erros no console. **Não verificado:** o fluxo completo contra a função `enroll` real, as demais etapas (dados, anamnese, contrato, revisão) no navegador, e o comportamento em iPhone/Android reais.

Observações:
- O aceite do contrato assina um registro (versão, atleta, pagador, plano, início, valor e hora), não o texto do contrato; o texto está nas páginas `contrato-2027.html` e `regulamento-2027.html` do Huddle.
- A declaração de saúde e uso de imagem continua a mesma do formulário antigo (uma só caixa); `consents.image` vem dela.
- Teste: `node --test chatbot_v2/matricula.test.cjs`.

## Equipes competitivas e agendamento por posição aberta

Regra de 01/12/2026: no chatbot v2, **equipe competitiva** (adulto competitivo e categorias de base) só recebe agendamento quando o técnico **abriu** uma ou mais posições (levantador, oposto, líbero, central, ponteiro); a pessoa é avaliada só para a posição escolhida. Equipes não competitivas seguem como hoje. Decisões: só aberta/fechada (sem número de vagas); fechar impede novos agendamentos e mantém os já marcados.

Feito (não publicado):
- **Migração 060** (`060_equipes_competitivas_posicoes.sql`): `teams.competitive` (só administrador altera, por gatilho), `team_open_positions` (técnico da equipe ou quem edita Equipes abre e fecha; o chatbot lê sem login), `tryouts.position` e um gatilho que **recusa no banco** o agendamento em equipe competitiva sem posição aberta (vale para o chatbot e qualquer cliente anônimo; o atendimento com edição em Agendamentos registra manualmente). Teste: `posicoes-abertas.test.mjs`.
- **Huddle v2.19.0:** no editor da equipe, o administrador marca "Equipe competitiva"; com ela marcada aparecem as posições abertas (quem edita Equipes também abre e fecha); o cartão da equipe mostra "Competitiva · N posições abertas". A leitura não quebra se a migração ainda não foi aplicada. **Não vi esta tela no navegador** (exige login real): só testes e verificação de sintaxe.

Falta:
1. **Chatbot v2 / Apps Script:** o assistente (Gemini) hoje oferece equipes e agenda por conversa. Precisa receber, no quadro oficial, só as equipes competitivas com posição aberta (e quais posições), perguntar a posição, gravar `tryouts.position` e explicar que a avaliação é só para ela. Quando não houver posição aberta, dizer isso e não agendar.
2. **Manager App (técnicos):** tela da equipe com as cinco posições para abrir e fechar (insere/apaga em `team_open_positions`, que a política já permite ao técnico da equipe).
3. **Huddle, Agendamentos:** mostrar a posição de cada agendamento e filtrar por ela.
4. Aplicar a 060 depois de classificar as equipes, senão nenhuma equipe aparece como competitiva.

### Chatbot v2 e a posição aberta (feito)

`chatbot_v2/apps-script/Code.gs` e `BookingConsent.gs` (a implantação do Apps Script **não** é atualizada pelo GitHub; é preciso colar e implantar):
- **Quadro oficial** (o que o assistente sabe): equipe competitiva mostra "EQUIPE COMPETITIVA: SIM" e "POSIÇÕES ABERTAS: ..."; sem posição aberta mostra "AGENDAMENTO: FECHADO" e **nenhuma data**, para o assistente não oferecer. Equipes não competitivas ficam como antes. O cache do quadro caiu de 30 para 2 minutos (chave nova `v5`), porque o técnico abre e fecha posições a qualquer hora.
- **Conversa:** novo passo "2B (posição)": pergunta para qual posição aberta a pessoa quer ser avaliada, deixando claro que a avaliação é só para ela; o resumo de confirmação inclui a posição; a tag `[BOOKING]` ganha o campo `posicao`.
- **Gravação:** antes de gravar, o Apps Script relê as posições abertas **na hora** (sem cache), valida a posição (aceita "libero", "ponteira"...), grava `tryouts.position` e responde com a mensagem certa se ela não estiver aberta; o banco recusa de qualquer forma. O e-mail de aviso traz a "Posição avaliada" e a tela de contagem do chat mostra a posição.
- Testes: `chatbot_v2/posicao-aberta.test.cjs` (31 testes no chatbot).

**Atenção:** a migração 060 vale para o banco compartilhado. Depois de aplicada, o chatbot **v1** (que não envia posição) passa a ter o agendamento recusado nas equipes marcadas como competitivas. Marque as equipes só quando o v2 estiver no ar, ou mantenha o v1 sem equipes competitivas.

### Manager App e as posições abertas (feito)

`apollo-manager-app` v0.15.0: na tela **Equipe**, antes de "Minhas equipes", aparece **"Vagas por posição"** só para equipes marcadas como competitivas. Cada equipe mostra as cinco posições como botões de 44 px (aberta = verde com ✓) e uma frase ("2 posições abertas: Líbero, Ponteiro" ou "Nenhuma posição aberta: o assistente não aceita novos agendamentos"). Tocar abre ou fecha na hora (insere ou apaga em `team_open_positions`), volta ao estado anterior se o banco recusar e avisa sem internet. O técnico só vê as próprias equipes; a política do banco confere o vínculo. Código: `js/positions.js`, `pages/team.js`, `index.html`; `positions.test.mjs` (12 testes do app). **A tela não foi vista no navegador** (precisa de login real); o app só mostra a seção depois que a migração 060 for aplicada e a equipe for marcada como competitiva.

Falta: posição na lista de Agendamentos do Huddle (mostrar e filtrar), aplicar a 060 e classificar as equipes.

### Agendamentos do Huddle e a posição (feito)

Na lista de Agendamentos, a coluna Equipe mostra a posição avaliada (etiqueta verde) ou "Sem posição" em equipe competitiva; há um filtro "Todas as posições" (aparece quando existe algum agendamento com posição). No formulário manual (atendimento), equipe competitiva exige a posição, com as opções marcadas como "(aberta)" ou "(fechada)": o atendimento pode registrar uma posição fechada, porque o banco libera quem edita Agendamentos. A leitura e a gravação só tocam a posição quando há o que mostrar, então a tela continua funcionando antes da migração 060. **Não vi esta tela no navegador** (exige login real).

Com isso, as quatro partes da regra estão escritas: banco, Huddle (equipes e agendamentos), chatbot v2 e Manager App. Falta publicar (com a sua autorização), aplicar as migrações 058, 059 e 060 na ordem, classificar as equipes e testar de ponta a ponta no sandbox.

## Revisão de segurança (01/12/2026)

Revisão manual da superfície pública (função `enroll`, políticas do banco, chat e telas), com correções e testes. Não substitui teste de invasão nem revisão com contas reais.

**Corrigido**
- **Matrícula órfã:** se a função caísse depois de criar a ficha e antes de criar a cobrança, a família ficava presa ("já tem matrícula"). Agora, passados 2 minutos, a matrícula sem cobrança é desfeita e a família recomeça; antes disso, espera.
- **Dados gravados por chamada pública:** consentimentos viram só verdadeiro/falso (antes entrava um objeto livre), textos têm tamanho máximo, o corpo do pedido tem teto de 64 KB.
- **Pagador existente:** a função não sobrescreve mais nome, e-mail e telefone de um pagador já cadastrado (só liga o id do Asaas).
- **Retomada:** quem só sabe o WhatsApp não recebe mais o e-mail Google inteiro (vem mascarado).
- **Leitura de matrículas:** técnico não lê `enrollments` (CPF de quem paga, e-mail, aceite). Só administração, financeiro, coordenação e atendimento.
- **Banco, agendamentos (060):** agendamento sem `team_id` agora vale pela equipe do nome (antes escapava da regra de posição), e cliente anônimo não define `IN_REGISTRATION`, `APPROVED`, `ENROLLED` nem `TECNOFIT` (impede "se aprovar" para a matrícula v2).
- **Chat:** o link de pagamento só aparece se for `https`.

**Verificado sem achado:** nenhum segredo nos arquivos novos (só a chave pública `anon`, como no Huddle); texto vindo do servidor é escapado no chat; o preço, a data e o valor aceito são recalculados no servidor; a ficha só recebe colunas permitidas; funções de matrícula só para a chave de serviço; o gatilho de pagamento e o webhook só confiam no id da cobrança gravado pelo servidor; classificação de equipe competitiva só por administrador no banco.

**Riscos que sobram (decisão ou checagem sua)**
1. **Identificação fraca da matrícula:** quem conhece o WhatsApp de um agendamento aprovado (o chat atual já devolve o agendamento a quem digita o número) pode concluir a matrícula em nome dele, com outro e-mail Google e outro CPF pagador. Não lê dados de terceiros, mas ocupa a vaga e cria uma cobrança. Reforço possível: pedir a data de nascimento do atleta (o agendamento não a guarda hoje) ou um código enviado por WhatsApp.
2. **Limite por IP** depende de cabeçalho que o cliente pode forjar; o limite por agendamento (5 erros em 30 min) protege de qualquer forma.
3. **Que chave o Apps Script usa?** O README diz chave pública; a migração 038 diz chave de serviço. Se for pública, as proteções novas (status e posição) já valem; se for de serviço, a regra de posição vale do mesmo jeito. Confirmar no projeto.
4. **Aceite do contrato** guarda o hash enviado pelo navegador (formato e versão conferidos), como na rematrícula; não prova o texto exibido.
5. **Cartão:** a cobrança por cartão abre o link do Asaas; nenhum dado de cartão passa pelo chat nem pela função.
6. Continuam valendo as pendências de antes: sigilo de `payment_plan`/`payment_bank`, teste no sandbox do Asaas e conferir em produção o status de "aprovado".

**Decisão (01/12/2026):** o risco 1 (identificação da matrícula só por WhatsApp + código do agendamento) foi **aceito** pelo responsável do produto. Reavaliar se houver abuso (matrículas ou cobranças que a família não reconhece); o reforço previsto é a data de nascimento do atleta ou um código por WhatsApp.
