# Histórico de versões

## v2.49.3 · Atalho para a Folha no Arquivo 2026 (21/12/2026)

- **Arquivo · Ciclo 2026:** enquanto a Folha de 2026 estiver aberta (até 31/01/2027), o botão "Abrir a Folha de 2026" volta ao ciclo em andamento e abre a Folha de pagamento.

## v2.49.2 · Folha de 2026 reaberta para conferência (21/12/2026)

- **Folha de pagamento:** temporariamente, até 31/01/2027, o seletor de mês mostra os lançamentos, os treinos do app e os pagamentos de 2026 inteiro (antes, só dezembro). Depois dessa data fecha sozinha. O resto do Huddle continua só com o ciclo 2027.
- **Revisar lançamentos:** os treinos de 2026 mostram quantos atletas estavam presentes na chamada.

## v2.49.1 · Agenda: isentos separados (21/12/2026)

- **Agenda do sistema:** os atletas com plano isento (técnico ou equipe administrativa) aparecem como "Isentos: sem mensalidade", sem pedir ação. "Mensalidade lançada à mão" fica só para quem paga por fora (migração 139).

## v2.49.0 · Agenda do sistema (21/12/2026)

- **Huddle → Agenda do sistema** (administração e financeiro): uma faixa por sistema (robôs do banco, Asaas, Huddle, Atleta Apollo, Manager App, Arko, Chatbot, E-mail) com o que já aconteceu e o que vai acontecer no dia, em horário, e as ligações entre eles. Clique num item para ver para quem, qual robô faz e o que fazer.
- **O que depende de você** no topo: lembrete manual dos agendamentos de amanhã, pagadores que não recebem aviso de cobrança, prazo da rematrícula, Arko desligado e robôs com falha.
- Visões **Dia**, **Semana** e **Mês** com os marcos do mês (prazo da rematrícula, volta dos treinos, vencimentos). Atualiza sozinha a cada minuto, só com a página aberta.
- Só leitura: a função `ops_agenda` (migração 138) não dispara nenhum aviso.

## v2.48.5 · Central de avisos sem os avisos de teste (19/12/2026)

- O grupo "Avisos de teste (sandbox)" saiu da Central de avisos: o sandbox não é mais usado.

## v2.48.4 · Seletiva: base pode ficar desligada (19/12/2026)

- **Huddle → Peneira 2027 → Base → Editar:** o interruptor liga e desliga a seletiva da base. Desligada, a página só mostra o adulto: sem cartão, sem pergunta de qual seletiva, sem grade e sem textos da base. Ligada de novo, as duas voltam no mesmo link, mesmo com o adulto em andamento.

## v2.48.3 · Seletiva: horário diferente para feminino e masculino (19/12/2026)

- **Huddle → Peneira 2027:** cada dia (adulto e base) passa a ter "Horário feminino" e "Horário masculino". O "Horário único" continua e vale para o naipe que ficar sem horário próprio.
- **Página e e-mail:** quem se inscreve vê só o horário do seu naipe, na escolha da categoria, na inscrição confirmada e no e-mail.
- **Banco:** migração 133 (colunas time_text_f e time_text_m em peneira_days).

## v2.48.2 · Seletiva adulta: grupo de WhatsApp e boas-vindas (19/12/2026)

- **Página (peneira.html):** boas-vindas curtas na abertura. Depois do Pix pago, a inscrição confirmada da seletiva adulta mostra o botão "Entrar no grupo da seletiva" (WhatsApp, onde saem todas as informações e atualizações do dia 16). A base não vê o botão.
- **E-mail de confirmação:** a seletiva adulta recebe o mesmo bloco com o link do grupo (também na versão em texto).
- **O que levar:** documento com foto (físico ou digital), garrafa de água só sua e chegar 15 minutos antes (antes eram 20), na página e no e-mail.

## v2.48.1 · Seletiva: primeiro a seletiva, depois quem preenche (19/12/2026)

- **Página pública (peneira.html):** a primeira pergunta é "Para qual seletiva é a inscrição?" (Adulto competitivo ou Categorias de base). No adulto, o próprio atleta preenche; se ele ainda não fez 18 anos, a página pede também o nome do responsável, e o CPF, o WhatsApp e o e-mail passam a ser dele.
- **Categorias de base:** a página pergunta se quem preenche é o atleta ou o pai, a mãe ou o responsável. Se for o atleta, explica que menores de 18 anos só se inscrevem com o consentimento do responsável e pede que ele preencha. O aceite dos termos passa a dizer "Sou o responsável legal pelo atleta e autorizo a participação dele na seletiva".
- **Trava:** data de nascimento que não bate com a seletiva escolhida é recusada na página e no servidor (função peneira).

## v2.48.0 · Seletiva Aberta 2027: categoria no lugar da equipe (19/12/2026)

- **Página pública (peneira.html):** cabeçalho "Seletiva Aberta | 2027" e, abaixo, só "Sua inscrição demorará cerca de 2 minutos". Tocar em cada data (Adulto 16/01, Categorias de base 18/01) abre a grade 2027 daquele dia, com equipes, dias, horários e locais. No adulto aparecem só as equipes, sem as turmas mistas.
- **Categoria em vez de equipe:** no adulto, o atleta escolhe o nível do seu naipe (Feminino ou Masculino, Bronze, Prata ou Ouro). Na base, a categoria sai sozinha pelo ano de nascimento, como nas federações (nascido em 2011 = Sub-17 em 2027). Menor de idade nunca vê opções do adulto; quem faz menos de 13 anos em 2027 é levado à aula experimental da escolinha pelo chatbot.
- **Correção:** com algumas equipes (as de código antigo, como Johnson e Aldrin), a página dizia "Escolha a equipe da peneira" mesmo com a equipe marcada.
- **Campos com máscara:** WhatsApp (41) 99999-9999, CPF 000.000.000-00 e e-mail sem espaços e em minúsculas, com o erro aparecendo ao sair do campo.
- **Preenchimento guardado:** quem sai no meio volta de onde parou (neste aparelho, por 7 dias), com a opção de recomeçar do zero. O rascunho some quando a inscrição é concluída.
- **Escolinha:** o aviso diz que a entrada é por aula experimental agendada pelo chatbot (antes dizia WhatsApp).
- **Cobrança no Asaas:** a descrição diz o dia e a categoria, ex.: "Inscrição na Peneira Apollo 2027 - Adulto Feminino Prata - Nome" ou "... - Categorias de base Sub-16 Masculino - Nome".
- **Huddle → Peneira 2027:** a lista, o e-mail de confirmação e o CSV mostram a categoria. Banco: migração 132 (categoria, naipe e nível na inscrição).

## v2.47.2 · Sem cadastro duplicado de quem já foi atleta (18/12/2026)

- **Atletas → Novo atleta:** se o CPF do atleta, ou o nome com a data de nascimento, já está em outro cadastro (ativo ou inativo), a tela não salva. Ela mostra a equipe e a data de entrada do cadastro existente e oferece o botão "Abrir cadastro existente": basta mudar o Status para Ativo, salvar e enviar o link da rematrícula. Antes, um atleta inativado não era achado pelo filtro padrão e acabava cadastrado de novo, sem o histórico.
- **Banco (migração 131):** qualquer cadastro novo com o CPF do atleta, ou o nome e a data de nascimento, de outro cadastro é recusado, venha do Huddle ou da matrícula depois da aula experimental. Na matrícula do zero, quem já foi atleta é orientado a falar com a secretaria para reativar o cadastro. Reativar um cadastro continua livre.
- **Status da ficha no ciclo 2027:** desde a virada (17/12), a ficha marcava "Inativo" para quem ainda não concluiu a rematrícula 2027, e salvar qualquer edição gravava o atleta como inativo de verdade. Agora o Status mostra o cadastro (ativo ou inativo) e só muda se alguém mudar. Na lista, quem tem cadastro ativo e ainda não concluiu a rematrícula aparece como "Sem rematrícula", não como "Inativo". Ninguém tinha sido inativado por isso até a correção.
- **Cadastro manual pelo atendimento (migração 130, 17/12):** salvar um atleta novo ou editar CPF e telefone dava "permission denied for function athlete_doc_digits" para os perfis que não são administradores. Corrigido.

## v2.47.1 · Planos: uma opção ligada por frequência (17/12/2026)

- **Mensalidades → Planos:** quando uma equipe tem mais de uma opção ligada com a mesma quantidade de treinos por semana (ex.: três de 1x), a tela avisa em cada linha e não deixa salvar: "3 opções ligadas de 1x por semana. Deixe só uma ligada: para o atleta escolher o dia, marque os dias numa opção só." Antes o aviso só vinha do banco, depois de clicar em Salvar, com uma mensagem difícil de entender.

## v2.47.0 · Virada para o ciclo 2027 (17/12/2026)

- **Ciclo 2027 em andamento desde 17/12/2026:** o Huddle e o Manager App passam a abrir no ciclo 2027 para todos. Os dados de 2026 continuam no banco e no arquivo do ciclo 2026 (menu do ciclo, só administração). Aulas experimentais agendadas para datas de 2027 continuam aparecendo.
- **Recesso até a volta de cada equipe:** fora do período de treinos (Equipes → Horários → Ciclos de treino; sem data própria, 16/01/2027) não há treino da grade na agenda, na chamada, na folha, na bonificação nem no aviso "Amanhã tem treino". Treino extra lançado à mão continua aparecendo.
- **Treinos de 2026 terminam em 16/12/2026.** A migração cancela (não conclui) as tarefas ainda abertas, que eram 8 "Chamada pendente" de 21/11 a 16/12 em 17/12. As chamadas liberadas do Manager só mostram treinos a partir de 17/12.
- **Folha de dezembro/2026:** até 31/01/2027 a Folha de pagamento do ciclo 2027 ainda mostra, fecha e paga dezembro/2026 (lançamentos, pagamentos e treinos registrados no app). Em dezembro ela abre direto em dezembro.
- **Área do Atleta e agendamento manual:** os próximos treinos e o calendário do teste também respeitam o recesso.
- **Manager App 0.40.0:** atletas do ciclo 2027 só com rematrícula paga ou matrícula nova com a 1ª mensalidade paga (mesma regra do Huddle); tarefa cancelada some das listas; painel e "Hoje" respeitam o recesso.
- Banco: migração 129.

## v2.46.0 · Peneira 2027 (17/12/2026)

- **Página pública da peneira** (`peneira.html`), no visual da rematrícula: a pessoa diz se é o atleta (18+) ou o responsável e preenche nome completo, data de nascimento do atleta, WhatsApp, CPF e e-mail (digitado duas vezes). Atleta menor de 18 anos só se inscreve pelo responsável.
- **Equipe de interesse:** aparecem só as equipes ativas da idade do atleta em 2027, sem as escolinhas (que não têm seletiva). Equipe Adulto vai para a peneira de **16/01** e as demais (categorias de base) para a de **18/01**. Posição é opcional.
- **Pix de R$ 12** pelo Asaas (somente Pix). A tela confirma sozinha quando o banco avisa; o aviso do Asaas também confirma com a tela fechada. Repetir a inscrição do mesmo atleta reaproveita a inscrição e o Pix. Pix vencido: botão para gerar outro enquanto as inscrições do dia estiverem abertas.
- **E-mail de confirmação** enviado de apollovoleibol@gmail.com (Apps Script "Apollo Peneira", protegido por segredo), uma vez só, com equipe, data, local, horário, número da inscrição e o que levar.
- **Huddle → Peneira 2027** (mesma permissão de Atletas): data, prazo, local, horário, vagas e abrir/fechar as inscrições de cada dia; lista de inscritos com situação do Pix e do e-mail (reenviar), presença no dia e exportação em CSV.
- **Financeiro:** a taxa aparece como "Inscrições na peneira". Essas cobranças não aparecem em Mensalidades. Banco: migração 128.

## v2.45.0 · Arquivos leves no Estúdio (16/12/2026)

- **Imagens até 5 MB:** ao enviar uma peça pronta (ou mandar uma peça do Estúdio para aprovação), o Huddle reduz e comprime no próprio navegador as imagens acima de 5 MB, antes de subir. Aceita imagens de até 60 MB na entrada. Transparência vira fundo branco.
- **Vídeo até 20 MB**, sem compressão. O bucket do Supabase passa a recusar qualquer arquivo acima de 20 MB.
- **Prévia de até 500 KB:** ao aprovar, a administração gera uma prévia leve de cada arquivo (no vídeo, um quadro do vídeo). As miniaturas usam a prévia.
- **Original apagado 30 dias depois de publicado:** quando o post ligado à peça fica "Publicado", o original passa a ter prazo e a peça avisa a data. Vencido o prazo, o original é apagado na próxima vez que a administração abrir o Estúdio, e fica só a prévia. Peça nunca publicada mantém o original.
- Excluir uma peça apaga também a prévia. Banco: migração 127.

## v2.44.0 · Folha de pagamento com o Marketing (16/12/2026)

- **Folha dos técnicos vira Folha de pagamento**, com Técnicos e Marketing em quadros separados. O fechamento continua em 3 passos (revisar, pagar, pago).
- **Peça aprovada com valor entra sozinha** na folha de quem a fez, já aprovada, no mês da aprovação. Se esse mês já foi pago, ela vai para o mês seguinte. Peças aprovadas antes desta versão também entram.
- **Campanha com valor combinado:** no Planejamento, a administração escolhe o responsável e o valor combinado. Quando a campanha é encerrada, o valor entra na folha para revisão. Peças marcadas como "incluída na campanha" não têm valor próprio.
- **Pagamento:** a bonificação continua só para os técnicos. A saída no Financeiro vai como "Folha marketing" ou "Folha técnica". Em **Valores e PIX**, a administração cadastra a chave PIX e adiciona pessoas do Marketing. O CSV ganhou a coluna Área.
- **Meus ganhos:** página nova para quem tem perfil Marketing, com o que já foi aprovado e pago no mês, o que está em revisão e as peças que ainda aguardam aprovação.
- Banco: migração 126.

## v2.43.0 · Peça pronta e valor do trabalho no Estúdio (16/12/2026)

- **Enviar peça pronta:** novo botão no Estúdio para artes feitas em outra ferramenta. Imagens PNG, JPG ou WEBP (até 10 no carrossel) ou um vídeo MP4/MOV, com até 50 MB cada. A peça passa pela mesma aprovação das criadas no editor e aparece na lista com o selo "Peça pronta".
- **Valor do trabalho:** quem envia a peça, pronta ou criada no editor, informa o valor em reais (0 = sem cobrança) ou marca que ela está incluída no valor combinado da campanha. O valor aparece no cartão, no editor e na aprovação. Depois do envio, fica travado no banco.
- **Aprovação:** aprovar a peça aprova o valor junto. Ao reprovar, a administração diz o que precisa mudar (a arte, o valor ou os dois) e escreve o motivo. Quem enviou corrige e reenvia a mesma peça.
- Banco: migração 125 (origem da peça, valor, formato vídeo e bucket de 50 MB). A folha de pagamento passa a usar o valor na fase 2.

## v2.42.0 · Mensageria redesenhada (16/12/2026)

- **Página nova do zero**, pensada para quem usa todo dia: cabeçalho do Arko com o modo atual em destaque, troca de modo em um clique (leva a Ajustes para confirmar) e quatro números que abrem a aba certa: cobranças do mês, contatos que podem receber, avisos enviados e o próximo envio.
- **Visão geral:** jornada do aviso do vencimento principal com o marcador "Hoje", funil do cadastro ao pagamento (onde as cobranças param e por quê) e "Precisa de atenção" com os nomes e o atalho para resolver.
- **Cobranças:** troca de mês em setas (inclui o mês atual), busca, filtros com contagem e uma linha por atleta com as quatro etapas em bolinhas (passe o mouse para ver data e situação) e o resultado do Arko. Clique abre o detalhe da cobrança com a linha do tempo dos avisos.
- **Disparos:** cartões com interruptor "Automático", agenda em frase, público com quem recebe e quem fica de fora e prévia da mensagem no formato do WhatsApp. "Salvar" só aparece quando algo mudou; "Disparar agora" diz por que não pode, quando não pode.
- **Contatos** (antes Aceites): cobertura em barra, filtros por situação e registro de aceite ou recusa na própria linha. **Respostas** agrupadas por número, em balões, com "Responder" que abre a conversa no WhatsApp.
- **Ajustes** (antes Configurações): modo em cartões com o efeito antes de salvar, números de teste como etiquetas, horário com régua de 24 h, etapas clicáveis, tipos de cobrança em pílulas e prévia dos modelos. Barra "Salvar / Desfazer" aparece só com alterações.
- Microinterações: indicador deslizante nas abas, números que contam ao entrar, entradas suaves (desligadas para quem prefere menos movimento), modo escuro e celular. Correção: a última execução de cada disparo agora aparece.

## v2.41.0 · Mensageria: lembretes e avisos pelo WhatsApp (16/12/2026)

- Novo item **Finanças → Mensageria**, com a mesma permissão de Mensalidades. Reúne tudo o que sai pelo WhatsApp: os avisos automáticos do Arko (API oficial da Meta) e as mensagens do botão WhatsApp em Cobranças, que saíram de Mensalidades → Configurações.
- **Cobranças:** situação de cada atleta e responsável no mês, com as quatro etapas do aviso (3 dias antes, no vencimento, 1 e 7 dias depois): enviada, entregue, lida, falhou, prevista ou por que não vai. As etapas contam do vencimento efetivo: vencimento em fim de semana ou feriado passa para o dia útil seguinte, como no contrato. O alerta de atraso leva o valor do dia (multa, juros e perda do desconto), o mesmo da fatura.
- **Disparos:** avisos escolhidos pela administração, cada um com modelo próprio na Meta, automático ou com "Disparar agora": abertura e último aviso do pedido de uniformes, fechamento das horas dos técnicos e resumo mensal (financeiro e equipes) para os administradores.
- **Conferência:** o que as Mensalidades e a mensageria precisam acertar, como atleta sem celular, telefone fixo, sem aceite, cobrança sem link, tolerância que conflita com o alerta de 1 dia e atrasados que não receberam aviso.
- **Aceite pelo contrato:** o contrato 2027 aceito conta como aceite do WhatsApp (cláusula 14.1), sem registro um a um; quem respondeu SAIR continua sem receber. Dá para desligar em Configurações.
- **Aceites**, **Respostas** e **Configurações:** modo (desligado, teste ou ligado), números de teste, horário, etapas e tipos de cobrança. O detalhe da cobrança em Mensalidades mostra os avisos automáticos já enviados.
- Migração 123 (`whatsapp_settings`, `whatsapp_outbox`, `whatsapp_optins`, `whatsapp_inbound`, `whatsapp_campaigns`) e funções `whatsapp-send` e `whatsapp-webhook`. Tudo começa **desligado**. Publicar as funções antes de aplicar a 123 (docs/WHATSAPP_ARKO.md).

## v2.40.0 · Último acesso e aviso de versão nova (15/12/2026)

- **Último acesso:** Huddle, Manager App e App Atleta Apollo registram quando cada pessoa abriu o aplicativo (no máximo a cada 5 minutos). Em Configurações → Usuários, a coluna "Último acesso" mostra o dado real, com o app usado. Migração 122 (`v2_last_seen`, `touch_last_seen`, `admin_last_seen`).
- **Versão nova:** o Huddle e o App Atleta Apollo passam a perceber que foram atualizados. Quem acabou de abrir (até 8 s) e não digitou nada recebe a versão nova sozinho; os demais veem a faixa "Nova versão disponível" e atualizam ao voltar para o app. Nada recarrega com dados digitados e não salvos.

## v2.39.0 · Bonificação: prêmio de pódio nas competições (11/12/2026)

- Nova regra da bonificação dos técnicos: equipe que termina um torneio ou campeonato em **1º, 2º ou 3º lugar** na classificação geral dá a **cada técnico da equipe** R$ 150, R$ 100 ou R$ 50. Vale para cada competição separadamente, a partir das competições encerradas em 02/2027.
- A competição precisa estar registrada no Manager App (Competições). O técnico registra a colocação final depois do último jogo; o prêmio entra na Folha como lançamento **Pódio**, aguardando revisão, no mês em que a competição se encerrou. Pendente bloqueia o pagamento do mês, como os outros lançamentos.
- O pódio não depende dos critérios em % nem das substituições. Se a folha do mês de encerramento já tiver sido paga, o prêmio entra na folha do mês corrente, com o mês original na descrição.
- Folha: seção "Pódio em competições" na revisão, linha própria no resumo, no pagamento e no CSV, e critério 4 no quadro da bonificação.
- Migração 118 (`v2_competition_podiums`, `v2_coach_items.podium_id`, `manager_register_podium`, `manager_undo_podium`, `manager_podiums`, `manager_my_podiums`). Aplicar **antes** de publicar esta versão: a Folha passa a ler `podium_id`.

## v2.38.4 · Agendamentos 2027: cabeçalho enxuto (11/12/2026)

- Ciclo 2027: o drawer não repete mais o status, os reagendamentos e o responsável legal acima da linha do tempo. Os reagendamentos viram uma tag vermelha ao lado do nome ("2x reagendamento"). Avisos de dados do responsável continuam.

## v2.38.3 · Agendamentos: linha do tempo, sem Tecnofit em 2027 (11/12/2026)

- No ciclo 2027, o painel do agendamento troca "Resultado do teste" por uma **linha do tempo**: agendou > teste (compareceu, faltou ou cancelou) > aprovação (aprovado ou reprovado) > matrícula (em cadastro, abandonou ou matriculado) > pagamento (aguardando, vencido ou pago). Verde = como esperado, amarelo = em andamento, vermelho = deu errado. Anel girando onde a espera é de quem está se matriculando ou pagando.
- Passar o mouse mostra o detalhe; na matrícula, a página do cadastro do chat em que a pessoa está e a data e hora da última edição. Clicar em "Agendou" abre a conversa com o assistente; em "Teste" e "Aprovação", o registro do resultado. Novo status **Reprovado**.
- Cadastro parado há mais de 7 dias, ou aprovado que nunca abriu o cadastro, aparece como abandono.
- Pagamento e matrícula vêm do Asaas (cobrança da 1ª mensalidade). Sem Tecnofit em 2027: some o status "inserir no Tecnofit", o cartão de pendência, o código do cliente no atleta e a conta da conversão passa a contar matrículas pagas.
- Migração 115 (`enroll_progress`, `manager_booking_journey`) e ação `progress` da função `enroll`; o chatbot avisa a página aberta (`matricula.js`). Sem a migração, a linha do tempo usa só o status.

## v2.38.2 · Ciclo 2027 só com quem pagou (11/12/2026)

- A lista de atletas (e tudo que usa "ativos") no ciclo 2027 mostra só quem concluiu a rematrícula com pagamento e quem agendou, foi aprovado e pagou a 1ª mensalidade proporcional. Antes, atletas de 2026 sem rematrícula apareciam como ativos até 31/01, e cadastros novos contavam sem pagamento.
- Migração 114: `manager_reenrollment_status` passa a devolver também as matrículas pagas pelo chat. O ciclo 2026 não muda.

## v2.38.1 · Financeiro: matrículas de dezembro contam em 2027 (10/12/2026)

- Quem se matricula a partir de 1º/12 não treina mais em 2026 e entra direto em 2027: a matrícula paga entra na receita prevista do ciclo, e o valor pago é o primeiro mês de treino (janeiro), no previsto e no recebido (migração 113).
- Rematrícula: quando a leitura falha (sessão caída ou sem permissão), o painel espera 1 minuto antes de tentar de novo. Antes, a caixa de avisos repetia o pedido sem pausa, várias vezes por segundo.

## v2.38.0 · Financeiro anual e página Custos (10/12/2026)

- Financeiro abre na visão **Anual**: 12 cards, um por mês (fechado, em andamento ou previsto), com resultado, receita, custos e atraso; clicar abre o mês. Abaixo, o ciclo: receita recebida e prevista, custos, resultado, inadimplência, caixa e ponto de equilíbrio, gráfico de receita e custos com o resultado acumulado, avisos do que decidir agora, para onde vai a receita e a tabela mês a mês.
- **Mensal**: o seletor de mês sai de trás do seletor Anual/Mensal, com setas para passar o mês. As abas Recebimentos, Extrato, Fluxo e Lançamentos seguem o período escolhido (ano ou mês).
- Receita prevista conta só rematrículas concluídas e atletas novos que já pagaram a 1ª mensalidade proporcional, com o primeiro treino no ciclo (migração 112, `finance_year_plan`). Meses de início e fim do ciclo de cada equipe são proporcionais aos treinos.
- Nova página **Finanças → Custos**: custos fixos mensais e compras do ciclo (tabela `finance_costs`), mais a folha dos técnicos espelhada, só para leitura (paga, ou prevista pela grade e pelo valor da hora).
- **Planos** saiu de Cadastros; o ícone foi para a aba Planos de Mensalidades.

## v2.37.2 · Planos: o horário do dia abre com animação (10/12/2026)

- Ao marcar um dia de treino, o botão dá um leve toque, o contorno pulsa, o retângulo do horário desce e início e término entram em sequência. Ao desmarcar, o retângulo se recolhe antes de sumir.
- A animação roda só no dia clicado, uma vez; editar outro campo não faz os dias abertos animarem de novo. Quem pediu menos movimento no sistema não vê a animação.

## v2.37.1 · Planos: tudo na mesma linha (10/12/2026)

- Os dias da semana têm a mesma altura da frequência e da mensalidade (40px).
- O botão de ativo e a lixeira ficam centralizados nessa mesma faixa, e não mais no meio da linha quando um dia está aberto com o horário.

## v2.37.0 · Planos: dias que se abrem com o horário e vagas à vista (10/12/2026)

- **Horário dentro do dia:** o dia marcado se expande num retângulo logo abaixo dele, com início e término (digitar ou escolher no relógio). Dia desmarcado volta a ser só o botão.
- **Atletas ativos à esquerda do cartão:** cada equipe mostra, num marcador, quantos atletas ativos tem hoje.
- **Vagas por dia à vista com o cartão fechado:** no canto direito, uma pílula por dia de treino que se enche com a ocupação ("Sáb 23/25"). Verde com folga, amarela com 5 vagas ou menos e vermelha com 2 ou menos, para avisar antes de fechar.

## v2.36.0 · Horário de cada dia no seletor de dias dos Planos (10/12/2026)

- **Sem campo de texto para o horário:** em Mensalidades → Planos, cada dia marcado ganha início e término logo abaixo dos dias da semana. Ao marcar um dia novo, o horário vem da grade da equipe. Término antes do início ou dia sem horário não deixa salvar.
- O texto que a rematrícula e o contrato mostram ("19h–20h (seg. e qua.); 9h–10h15 (sáb.)") passa a ser montado a partir desses horários. Os 17 horários de 2027 já salvos voltam idênticos: salvar sem mexer não muda nada.
- A lixeira fica na mesma altura do botão de ativo.

## v2.35.0 · Vagas por treino e atletas previstos nos Planos (10/12/2026)

- **Por equipe:** em Mensalidades → Planos, cada equipe mostra quantos atletas estão previstos no ciclo (confirmados e reservados) e as vagas por treino. Aberta, mostra a ocupação de cada dia ("Sáb 19 de 25") e deixa mudar as vagas por treino (25 de partida). Baixar as vagas não tira ninguém: só deixa de entrar gente nova no treino lotado.
- **Por plano:** cada plano mostra quantos atletas estão previstos nele. Antes só contava rematrículas concluídas; agora conta também as reservas e a matrícula pelo chat, a mesma conta que decide se ainda há vaga.
- Plano novo nasce com as vagas que a equipe já tem.

## v2.34.0 · Planos com dias à escolha e 25 vagas por treino (10/12/2026)

- **Tela de Planos sem alerta falso:** os dias marcados são os dias em que o plano pode treinar. Com tantos dias quanto a frequência, os dias são fixos; com mais dias, o atleta escolhe quais (ex.: Armstrong 1x escolhe 1 entre segunda, quarta e sábado). A linha de ajuda de cada plano diz qual é o caso.
- **25 atletas por treino, de verdade:** a vaga conta quando o atleta escolhe o dia (rematrícula concluída ou em andamento, matrícula do zero dos últimos 7 dias, matrícula pelo chat paga ou aguardando há até 3 dias) e volta quando ele desiste ou troca de dia.
- **Só se oferece o que cabe:** na rematrícula e na matrícula pelo chat, dia lotado aparece desabilitado e plano de dias fixos com um dia lotado fica "sem vagas". O banco recusa dia lotado mesmo se duas pessoas tentarem a última vaga ao mesmo tempo; quem já tem a vaga pode salvar de novo.
- **Chat segue os dias de cada plano:** o Adulto Misto 1x treina só na sexta, e o 2x na segunda e na quarta, sem pedir para escolher entre os três dias da equipe.

## v2.33.0 · Listas carregam sozinhas ao rolar (10/12/2026)

- **Sem clicar em "Mostrar mais":** Agendamentos, Atletas, Rematrículas e a grade de Mensalidades mostram 25 itens por vez e, ao rolar até o fim, trazem os próximos 25 sozinhas. O botão continua no fim da lista para quem navega pelo teclado.
- Mensalidades passa de 120 para 25 por vez, como as outras listas. Ao mudar busca, filtro ou ordem, a lista volta aos primeiros 25.

## v2.32.0 · Menu reorganizado e com animações (10/12/2026)

- **Nova organização:** Visão geral sozinha no topo; **Operação** com o dia a dia (Agendamentos, Atletas, Rematrículas, Comunicados); **Cadastros** com o que se ajusta de vez em quando (Equipes e núcleos, Planos, Uniformes e o assistente); **Finanças** na ordem de uso (Financeiro, Mensalidades, Folha dos técnicos); Marketing sem mudança.
- **"Chatbot Feeder" passa a se chamar "Assistente (chatbot)"** no menu.
- **Permissões dos perfis guardadas pelo nome da página**, não mais pela posição: mudar a ordem do menu não troca o acesso de ninguém (conferido perfil a perfil: nada mudou).
- **Animações:** o menu abre com desaceleração suave e os nomes entram em cascata, de cima para baixo; fecha mais rápido e sem cascata. A marca troca com um leve zoom, os grupos viram fio, os números saltam para o ícone, a página escurece de leve atrás do menu aberto. O ícone cresce um pouco ao passar o mouse, o botão afunda ao clicar e a marca vermelha do item aberto entra de cima para baixo. Quem pede menos movimento no sistema não vê animação.
- **Etiqueta do ciclo em prévia do tamanho certo:** com o ciclo 2027 em prévia, a etiqueta herdava o estilo das caixas de valor ("Atual / Nova") e ficava muito maior. Agora tem o mesmo tamanho em qualquer ciclo.

## v2.31.0 · Menu lateral compacto (10/12/2026)

- **Menu que abre ao passar o mouse:** no computador, o menu fica fechado só com os ícones e o "A" da Apollo no topo. Ao passar o mouse, ele abre por cima da página (a página não se mexe); ao escolher um item ou tirar o mouse, volta a fechar. Pelo teclado (Tab), abre também. Fechado, o ciclo aparece só com o ano e as pendências viram um selo sobre o ícone. No celular e em telas de toque, nada muda.
- **Ícones novos:** Comunicados com megafone (o sino fica só para a Central de avisos), Planos com cartão com estrela e cifrão, Uniformes com camiseta.
- **Uniformes passa para Operação**, logo depois de Planos.
- **Números do menu em vermelho:** as contagens (como os testes das próximas 48 horas em Agendamentos) usam sempre o vermelho dos botões do Huddle.

## v2.30.0 · Financeiro do ciclo 2027 direto do Asaas (10/12/2026)

- **Sem importar relatórios no ciclo 2027 (migração 108):** Resumo, Recebimentos, Extrato, Fluxo de caixa e Alertas leem o Asaas. As cobranças chegam na hora, pelo aviso do Asaas; o extrato e o saldo são copiados de hora em hora (antes, uma vez por dia) e também ao abrir o Financeiro, se a última cópia tiver mais de 15 minutos. Botão "Atualizar agora" para pedir a cópia na hora (só leitura).
- **Mais dados que o Tecnofit:** cada pagamento já vem ligado ao atleta e à equipe, com forma, bruto, taxa do Asaas, líquido, data de crédito, situação e link da fatura; estornos aparecem separados; o extrato mostra o saldo após cada movimento; o Resumo mostra o saldo da conta agora.
- **Alertas sem vínculo manual:** mensalidades vencidas já apontam o atleta e o WhatsApp de quem paga; não é mais preciso vincular cliente do Tecnofit.
- **A aba Asaas vira "Conciliação"**, no ciclo 2027. Início, sino e contador do menu também passam a usar o Asaas no ciclo 2027.
- **Ciclo 2026 sem mudança:** continua com os relatórios do Tecnofit, como histórico.

## v2.29.0 · Matrícula do zero com janeiro proporcional (10/12/2026)

- **Mesma regra da matrícula pelo chat (migração 107):** na matrícula de atleta novo pelo formulário, a primeira mensalidade deixa de ser janeiro inteiro. É proporcional aos treinos que o atleta fará em janeiro a partir do primeiro treino da turma, sobre os treinos de um mês completo da grade; os treinos do recesso entre os ciclos não são cobrados. Turmas com escolha de dias contam só os dias escolhidos.
- **A tela mostra a conta** (mensalidade, treinos de janeiro, recesso, primeiro treino) e o Pix sai com esse valor. Um Pix antigo com valor diferente não é reaproveitado.
- **Janeiro não é cobrado de novo:** a cobrança de 2027 de quem fez a matrícula do zero começa em fevereiro.
- **Contrato (versão inalterada):** os textos da matrícula de atleta novo (Quadro-Resumo, item 2.7 e Anexo) descrevem a primeira mensalidade proporcional.
- **Entrada do atleta:** passa a ser o primeiro treino dele na turma, e não mais a data geral do ciclo.
- **Descrição da 1ª cobrança de recém-matriculado (chat e matrícula do zero), em qualquer mês:** "1ª MENSALIDADE PROPORCIONAL · nome · mês/ano: cobra só os treinos a partir da entrada em dd/mm (x de y treinos previstos na grade do mês, sem os cancelados)". Se a entrada for no 1º treino do mês: "1ª MENSALIDADE INTEGRAL · nome · mês/ano: entrada no 1º treino do mês".
- **Equipe que começa depois de janeiro:** na matrícula do zero, a mensalidade integral começa no mês seguinte ao da entrada.

## v2.28.0 · Ciclo de treinos por equipe e matrícula pelo chat para 2027 (10/12/2026)

- **Primeiro e último treino de cada equipe (migração 106):** em Equipes e núcleos → equipe → Horários, o bloco "Ciclos de treino" guarda o primeiro e o último treino da equipe em cada ciclo. Em branco, vale a data geral do ciclo (2026 até 12/12; 2027 a partir de 16/01). Entre o último treino de um ciclo e o primeiro do seguinte é recesso: não conta para a mensalidade e o assistente não oferece agendamento.
- **"Sem novos testes" não é recesso:** a aba deixa claro que o treino continua acontecendo, e o calendário mostra o recesso da equipe em cinza.
- **Matrícula pelo chat sempre para o ciclo 2027:** nada de começar em dezembro. A primeira mensalidade é proporcional aos treinos que o atleta fará no mês de início, sobre os treinos de um mês completo da grade (ex.: equipe de sábado que começa em 16/01: 3 de 5 sábados), e vence em 10/01/2027.
- **Ciclo 2027 começa em 16/01/2027** (antes estava 18/01).

## v2.27.0 · Conciliação com o Asaas, telas mais limpas (10/12/2026)

- **Conciliação diária com o Asaas (migração 105, função asaas-reconcile):** todo dia às 06:00 o Huddle copia do Asaas, só lendo, o extrato completo (entradas, taxas, estornos, transferências, saques), todas as cobranças de qualquer origem, o saldo e o estado dos avisos (webhook). Depois compara com o que o Huddle sabe e aponta: cobrança que o Huddle não conhece, cobrança apagada no Asaas, situação ou valor diferente, mensalidade em dobro, cobrança sem atleta, movimento do extrato sem cobrança, saldo que não bate e fila de avisos pausada.
- **Financeiro → Asaas:** mostra se está tudo certo, o que precisa de atenção (com "Conferido" e uma nota para explicar o movimento) e o extrato do mês. O botão "Conferir agora" roda a conferência na hora.
- **Sino e celular:** divergências entram na Saúde do sistema: aparecem no sino do Huddle e as graves viram alerta no celular da administração. A conferência parada por mais de 36 horas também avisa.
- **Títulos das páginas saíram da tela:** o caminho no topo agora segue o menu (ex.: "Finanças / Mensalidades") e já diz onde se está. No celular, o topo mostra o nome da página.
- **Nome da página em destaque no topo e na aba do navegador** ("Mensalidades · Huddle"), também para leitores de tela.
- **Explicações no botão "?":** as frases que ficavam embaixo dos títulos viraram o primeiro passo da ajuda de cada página.
- **Carregamento sem título fantasma:** a tela de carregamento não desenha mais o título que não existe.
- **Barra do topo padrão:** o que muda o que se vê (mês) à esquerda e as ações à direita, como em Financeiro e Folha dos técnicos.
- **Mensalidades mais direta:** abas no alto, com as ações na mesma linha; os cartões de números ficam só na Visão geral; na grade aparecem só busca, mês e situação, e o resto abre em "Mais filtros" (com a contagem do que está em uso); a legenda abre pelo botão "Legenda".
- **Textos de apoio também saíram:** as frases explicativas embaixo dos títulos não aparecem mais. Fica só a saudação da Visão geral, que traz as pendências e o estado do sistema.
- **Mensalidades → Relatórios refeito:** os relatórios aparecem agrupados pela pergunta que respondem (quem está devendo, quanto entrou, controle), cada um com o número principal. Aberto, o relatório ocupa a largura toda, com os destaques no topo, filtros recolhidos e exportação em Excel ou CSV.

## Cadastro em um padrão só: chat e rematrícula (09/12/2026)

- **CPF e telefones só com números (migração 103):** o cadastro de atletas guarda CPF, CPF do responsável, WhatsApp e WhatsApp do responsável só com dígitos (celular com DDD, 11 dígitos). Um gatilho garante isso para qualquer origem (rematrícula, chat, Huddle, Manager, Meus dados). Os 64 registros que estavam formatados foram convertidos; os valores antigos ficam em `private.athletes_docs_before_103` para a reversão.
- **Meus dados (migração 104):** o telefone novo é montado só com números, para não acusar troca de WhatsApp quando nada mudou.
- **Telas formatam na exibição:** Meus dados (Atleta Apollo), ficha do atleta, cobrança, mensalidades e a exportação de cobranças mostram CPF e telefone formatados.
- **Matrícula pelo chat no padrão da rematrícula (enroll v12):** nome e sobrenome com iniciais maiúsculas e só letras, e-mail em minúsculas, RG sem espaços, endereço com bairro, cidade e UF, número só com dígitos ou S/N, contato de emergência em nome, parentesco e telefone, estatura e peso nas mesmas faixas, opção "Não tenho histórico" na pergunta 10 e a posição avaliada no agendamento copiada para a ficha. A tela antiga do chat continua aceita durante a troca.

## Cobrança da matrícula pelo chat e rematrícula (09/12/2026)

- **Recesso fora da conta:** a primeira mensalidade da matrícula pelo chat não conta mais os treinos depois do fim dos treinos do ciclo (12/12/2026) nem os de janeiro antes do retorno (18/01/2027). Antes, quem começava em 12/12 pagava 3 de 4 treinos (R$ 89,93 no plano de R$ 119,90); agora paga 1 de 2 (R$ 59,95). Quem começa no retorno paga janeiro inteiro.
- **Rematrícula travada para quem se matriculou pelo chat (migração 101):** com matrícula pelo chat aguardando pagamento ou paga, a rematrícula 2027 não salva etapas, não gera a taxa e não conclui, e mostra que a matrícula 2027 já foi feita.
- **Rematrícula leva ao chat quem está se matriculando por lá (migração 102):** na identificação ou na matrícula do zero, quem tem agendamento aprovado no chat (mesmo WhatsApp; na matrícula do zero, também o primeiro nome) ou matrícula pelo chat aguardando pagamento vai direto para o chat, com o WhatsApp já preenchido. Matrícula pelo chat já paga: a rematrícula avisa que a matrícula 2027 já foi feita.
- **Chat não cobra de novo quem já é atleta:** na conclusão da matrícula pelo chat, se o CPF do atleta (ou o do responsável com a mesma data de nascimento) já é de atleta ativo, ou tem cobrança da rematrícula ou da matrícula do zero gerada, a matrícula é recusada antes de criar cadastro e cobrança.

## Huddle: datas sem novos testes em qualquer ciclo (09/12/2026)

- **Sem trocar de ciclo:** a aba "Sem novos testes" da equipe mostra e altera as datas de todos os ciclos. No Ciclo 2027 dá para bloquear ou liberar dezembro de 2026, e no Ciclo 2026 as datas de janeiro de 2027. A mudança vale nos dois ciclos e no chatbot, porque a data é uma só no banco.
- Sai o aviso "Aqui aparecem só as datas do ciclo…", publicado antes no mesmo dia (PR #54).

## Atleta Apollo: entrada com código por e-mail (09/12/2026)

- **Sem senha e sem conta Google:** na tela de login, "Entrar com código por e-mail". O responsável digita o e-mail, recebe um código de 6 números e entra. O vínculo com o atleta é o mesmo do Google (e-mail do cadastro, depois CPF no primeiro acesso).
- **Só no app do atleta:** o painel da equipe (Huddle) segue exigindo Google. Quem entra só com o código nunca recebe acesso de equipe, mesmo que o e-mail esteja cadastrado lá.
- **Entra direto:** depois de CPF e data de nascimento, o app abre a área logada na hora (sem perguntar por outro atleta).
- **Migração 099:** as funções de acesso passam a aceitar conta só com código de e-mail (e-mail confirmado), além do Google. Rollback: `ROLLBACK_099.sql`.
- **Irmãos juntos (migração 100):** quando o CPF e a data de nascimento de um atleta conferem, os outros atletas ativos com rematrícula confirmada do mesmo responsável entram na mesma conta, sem digitar de novo. Rollback: `ROLLBACK_100.sql`.
- **Depende de configuração no Supabase:** provedor de e-mail ativo, SMTP próprio (Gmail) e o texto do e-mail com o código ({{ .Token }}).

## Atleta Apollo: notificações, competições para toda a equipe e telas mais completas (08/12/2026)

- **Novo nome:** a Área do Atleta passa a se chamar **Atleta Apollo** (título, ícone instalado, login e cabeçalho). O endereço continua o mesmo.
- **Notificações (migração 096 + Edge Function `portal-push`):** sino no topo com os avisos e a opção de receber no celular. Avisos: treino amanhã (18h da véspera), competição nova da equipe (todos os atletas da equipe), convocação, véspera de competição (chegar 1h antes), mensalidade disponível, vencimento em 3 dias, atraso, pagamento confirmado e comunicados do Huddle. Atleta maior recebe na própria conta; menor, na conta do responsável. Isento não recebe aviso de cobrança.
- **Convocações gravadas:** o Manager App (0.34.0) grava a lista ao enviar a convocação; o app mostra "foi convocado(a)" na competição.
- **Início:** competições da equipe em destaque para todos os atletas (data e hora de Brasília, adversário, local, horário de chegada e confirmação de presença); uniformes em destaque quando as encomendas abrem (saíram de Mensalidades); bloco de comunicados sempre visível; nome com inicial maiúscula.
- **Agenda:** "Próximos treinos"; o último treino antes de cada competição ganha um destaque discreto de preparatório.
- **Evolução:** sequência atual e melhor sequência de presenças, últimos 30 dias comparados aos 30 anteriores, tempo de Apollo, presença mês a mês (6 meses) e números de competições, convocações e ausências avisadas.
- **Meus dados:** cartão do atleta (iniciais, equipe, posição, número), ícones em cada bloco e em cada dado, situação da ficha de saúde em selo.
- **Mensalidades:** "Você entrou aqui!" só para quem entrou a partir de maio de 2026; atleta isento vê o mês a mês marcado como isento e o histórico avisa a isenção.

## Área do Atleta com o visual do Manager App (08/12/2026)

- **Mesma linguagem do Manager:** fundo azul Apollo com brilhos, cabeçalho de vidro com a foto (ou inicial) e o primeiro nome, cartões escuros de cantos arredondados, botões vermelhos em degradê e fonte Inter.
- **Menu inferior igual ao do Manager:** Início, Agenda, Evolução, Mensalidades e Meus dados com ícones; o item aberto fica preenchido em vermelho e Mensalidades ganha um ponto quando há atraso. No computador, o menu flutua como uma pílula centralizada.
- **Telas refeitas:** Início com saudação e o próximo treino em destaque (data em bloco, "Hoje/Amanhã/Em N dias", local e "Avisar ausência"); Agenda e competições em lista com a data em bloco; Evolução com o anel de presença; uso de imagem como escolha em dois botões, com a resposta marcada. Troca de atleta em cartões no topo.
- **Microinterações:** cartões entram em cascata ao abrir, trocar de aba ou de atleta (não a cada atualização de dados); botões afundam ao toque; folhas sobem de baixo no celular; o anel de presença se desenha. Tudo desligado para quem pede menos movimento no celular.
- **Para responsáveis:** textos mais claros, botões de pelo menos 40–44 px, campos com 16 px (o iPhone não aproxima a tela), zoom liberado, foco no conteúdo e volta ao topo ao trocar de aba. O QR do Pix segue em fundo branco.
- **Avaliação Mensal em etapas:** uma pergunta por vez, com barra de progresso ("Etapa 1 de 4"). Ao escolher a nota, avança sozinho; Avançar só libera com resposta. Na última etapa, resumo das notas (cada uma com "Alterar") e o comentário opcional; Enviar só libera com as três notas.
- Tema em `atleta-app.css`, carregado só pela Área do Atleta: login do Huddle e prévias de mensalidades não mudam. Lógica de cobrança, pacotes, uniformes e Meus dados sem alteração.

## Login sem sobreposição e com uma transição só (08/12/2026)

- **Escolha de área** (conta com acesso às duas): vira um painel único no centro, igual ao do primeiro acesso; o título "Área do Atleta"/"Huddle" recolhe antes, sem nada por trás. Cumprimenta pelo primeiro nome ("Olá, Cezar"), mostra a área deste endereço primeiro e em destaque, e a troca de conta fica no rodapé.
- **Volta do Google:** sem repetir a abertura longa do logo e sem mostrar "Entrar com Google" de novo; o botão segue em "Validando acesso..." no centro até a rota sair (app, painel, escolha ou primeiro acesso). Se a sessão não valer, título e botão voltam juntos.
- **Trocas de etapa:** o que está na tela desvanece e o novo sobe, sem saltos de posição; painéis longos rolam por dentro, sem refazer o céu de estrelas. As estrelas deixam de se apagar onde o título já saiu.
- Estilos do painel do login passam para `atleta.css` (antes repetidos nas duas páginas de login).

## Área do Atleta no próprio endereço (08/12/2026)

- O app do atleta passa a morar em **https://apollovoleibol.github.io/area-do-atleta/** (repositório `area-do-atleta`, GitHub Pages), com login próprio "Apollo · Área do Atleta", sem Huddle nem "Sistema Integrado de Gestão". Mesmo domínio do Huddle: a sessão do Google vale nos dois e as funções do Supabase seguem iguais.
- A fonte continua aqui: `app-atleta/` (páginas e manifesto) e os arquivos compartilhados. Publicar: `node scripts/publicar-area-do-atleta.mjs ../area-do-atleta`, depois commit e push no repositório `area-do-atleta`.
- Endereço antigo (`area-do-atleta.html`) só encaminha, com `?pagamento=ok` do Asaas, `?origem=matricula` do chatbot e o `#`, e tira o app antigo do aparelho. Link de acesso do WhatsApp aberto no login do Huddle segue para o login do app.
- Huddle: link de acesso do WhatsApp, atalho do menu e mensagens de cobrança apontam para o endereço novo; o login do Huddle não oferece mais instalar o app. Supabase: retorno do Google autorizado em `/area-do-atleta/login.html`.
## Matrícula do zero no formulário da rematrícula (08/12/2026)

- **Botão logo abaixo da identificação:** "Não treinou na Apollo em 2026? Fazer a matrícula do zero". Quando o CPF ou o WhatsApp não é encontrado, o cartão ganha destaque e a mensagem aponta para ele.
- **Início com o mínimo:** nome completo, nascimento, CPF e WhatsApp (do(a) responsável, se menor). Se já existir atleta ativo(a) com esse CPF e nascimento, segue pela rematrícula normal; se já houver uma matrícula do zero começada, ela é retomada.
- **Mesmas etapas, em branco:** cadastro (sem "Está correto", já com o que foi digitado), endereço, saúde, turma (competitivas com posição), contrato e pagamento.
- **Sem taxa:** paga-se a primeira mensalidade, a de janeiro de 2027 inteira (valor do plano com desconto de pontualidade), por Pix. Pago, a matrícula é concluída e confirmada sozinha, e o(a) atleta entra ativo(a) na equipe da turma, com entrada em 18/01/2027. Janeiro não é cobrado de novo; a mensalidade recorrente começa em fevereiro.
- **Contrato:** mesma versão `contrato-2027-v2` (quem já aceitou não aceita de novo); para atleta novo, o Quadro-Resumo mostra "Primeira mensalidade" no lugar da taxa, e o item 2.7 e o Anexo II descrevem a matrícula antes do início dos treinos. Texto ainda sem validação do advogado.
- **Segurança e limpeza:** até o pagamento o cadastro é um rascunho inativo numa equipe interna, escondida do Huddle; limite de tentativas por CPF e por endereço; rascunhos sem pagamento parados há 30 dias são apagados; depois do início dos treinos (18/01/2027) a matrícula do zero fecha.
- Migração **095** (`ROLLBACK_095.sql`, `VERIFY_095.sql`); funções `reenroll-pay` (descrição do Pix) e `billing-reenroll` (janeiro já pago) atualizadas. Ainda não aplicado nem publicado.

## Rematrícula confirmada libera a Área do Atleta sozinha (08/12/2026)

- Quem tem a **rematrícula 2027 confirmada** (taxa paga e sem débito de 2026) já está liberado na Área do Atleta, sem link da secretaria. O vínculo nasce no primeiro login com Google:
  - **Com o e-mail Google do cadastro** (do atleta adulto; do responsável, se menor): entra direto, sem CPF.
  - **Com outra conta Google:** CPF e data de nascimento do atleta (menor: CPF do responsável). Irmãos, um de cada vez. Nada aparece antes de conferir; 5 erros em 30 minutos travam a conta.
- Fora da rematrícula confirmada nada muda: link do WhatsApp e e-mail do cadastro continuam pedindo o CPF.
- Huddle, Atletas → Acesso à Área do Atleta: cada cartão mostra "Rematrícula confirmada" (entra sozinho) e os acessos novos dizem como a pessoa entrou. "Desfazer" bloqueia também os caminhos novos.
- Migração **094** (`ROLLBACK_094.sql`). Ainda não aplicada em produção.

## Rematrícula 2027: Pix confirmado na tela sem recarregar (08/12/2026)

- **Pago = concluído, sem tocar em nada:** quando o Pix da taxa é confirmado, a tela mostra "Pagamento confirmado! Concluindo a rematrícula…" e abre sozinha a tela final. Antes, quando o servidor já tinha concluído a rematrícula ao receber o aviso do banco, a tela parava em "Pode continuar" e pedia um toque a mais.
- **Tela final mais clara:** selo animado e duas confirmações, "Pagamento da taxa confirmado" e "Matrícula 2027 confirmada" (ou, havendo conferência de pendências de 2026, "Rematrícula concluída · confirmação depois da conferência").
- Se faltar alguma etapa (por exemplo, aceitar a nova versão do contrato) ou houver mensalidade de 2026 em aberto, a tela diz o que falta e leva direto para lá.
- **Causa:** o servidor já confirmava o Pix em segundos, mas a tela parava de conferir na primeira falha de rede (comum ao voltar do app do banco) e voltava para "Gerar Pix". Quem tinha pago só via a confirmação recarregando a página.
- **Conferência que não desiste:** com um Pix gerado, a tela confere a cada 4 segundos; uma falha de rede mantém o Pix na tela e a conferência continua, sem mensagem de erro.
- **Conferência ao voltar:** ao voltar para a aba ou para o navegador, ao recuperar a internet ou ao reabrir a página, a tela confere na hora.
- **"Continuar" pergunta ao servidor:** se o pagamento já caiu, segue em frente; se não, avisa "Ainda não recebemos a confirmação do Pix. Se já pagou, aguarde alguns segundos nesta tela".
- **Pix ou cartão dos débitos de 2026:** a conferência também resiste a falhas de rede e confere na hora quando a pessoa volta para a página.
- Com a aba esquecida aberta, a conferência automática para depois de 30 minutos e recomeça quando a pessoa volta. Só a página da rematrícula muda (`rematricula.js?v=30`, `rematricula.css?v=19`); nenhuma função do servidor foi alterada.

## Bonificação dos técnicos começa em fevereiro de 2027 (08/12/2026)

- O calendário da Apollo volta em 16/01/2027 e janeiro não fecharia um mês completo: o programa passa a valer **a partir de fevereiro de 2027**. Janeiro fica sem bônus, sem liga e sem pontos; o pagamento de janeiro segue como em 2026.
- Migração **093** (`ROLLBACK_093.sql`): `effective_from` = 2027-02-01 e retirada do início antigo das regras já salvas. Folha dos técnicos e Manager App acompanham.
- Ainda não aplicado em produção.

## Contrato 2027 v2: texto igual ao que o sistema pratica (08/12/2026)

- **Taxa de rematrícula:** paga pelo Pix gerado no formulário (Asaas), com confirmação automática; sai a chave Pix com comprovante e conferência manual (itens 2.2 e 2.3 e Quadro-Resumo).
- **Débitos de 2026:** o contrato passa a dizer que a rematrícula só é confirmada sem mensalidade de 2026 em aberto, quitada no formulário até 10/01/2027 pelo valor-base (cartão + 3,5%).
- **Prazo da rematrícula e dos débitos de 2026: de 05/01 para 10/01/2027** (contrato, formulário, função `reenroll-pay` e `reenroll_debt_view` na 092).
- **Janeiro em atraso:** saldo (plano − R$ 40) + 5%, como o motor já cobra; saldo vence 3 dias depois da confirmação tardia (Anexo II).
- **Matrícula de atleta novo (item 2.7):** sem taxa, primeira mensalidade proporcional, arrependimento de 7 dias; aceite registra os dados contratados (17.1).
- **Isenção (item 4.11):** o Quadro-Resumo do atleta isento mostra "Isento(a)" no lugar da mensalidade e da taxa.
- **Pix Automático** só "quando disponível"; **reposição** de treino cancelado sem abatimento (4.5); **suspensão** por atraso como faculdade (5.3); **equipes competitivas** indicadas no Anexo I.
- Regulamento: resumo financeiro (art. 5º) alinhado; versão `regulamento-atleta-2027-v2`.
- Migração **092** (`ROLLBACK_092.sql`, `VERIFY_092.sql`): servidor passa a exigir `contrato-2027-v2`; quem aceitou a v1 aceita de novo. Função `enroll` e chatbot (que agora usa a versão informada pelo servidor) acompanham.
- Publicado em 08/12/2026: 092 aplicada em produção (`VERIFY_092` 6/6), funções `reenroll-pay` e `enroll` publicadas.

## Central de avisos redesenhada (08/12/2026)

- **Resumo no topo:** uma frase com o estado geral e por onde começar ("2 avisos urgentes · comece por Saúde do sistema"), ou "Tudo em dia".
- **Abas em controle segmentado**, navegáveis pelas setas do teclado; em Pendências e Adiadas, **filtro por área** (Atendimento, Financeiro, Coordenação…) quando a aba mistura duas ou mais. Urgente nunca é filtrado.
- **Cartões que abrem e fecham** sem redesenhar o painel: ícone por tipo de aviso, contagem, área e, fechados, as primeiras pessoas empilhadas. Urgentes vêm abertos; nas outras abas, só o primeiro. O que estava aberto, o "Mostrar mais" e o menu Adiar continuam como estavam quando a central se atualiza sozinha.
- **Adiar** virou menu (Por 1 dia / Por 7 dias, "volta antes se o número aumentar"); em Adiadas, cada aviso mostra quando volta.
- **Tendências** em cartões de indicador, as que pioram primeiro, com seta, gráfico com área e o número separado da unidade.
- Rodapé com a hora da última atualização; o sino balança uma vez quando surge um urgente novo (respeita "reduzir movimento"). Prévia local com dados fictícios: `preview-avisos.html`.
- **Manager App 0.32.0 — Notificações:** lista agrupada por dia no horário de Brasília (Hoje, Ontem, Últimos 7 dias, Anteriores), ícone e cor por tipo, filtro Todas / Não lidas e "Ler todas". Tocar no aviso marca como lido **e leva ao lugar certo** (treinos, dia, tarefas ou delegação; aviso do sistema abre o Huddle). Avisos iguais e seguidos viram uma pilha ("+2 semelhantes"). O ponto vermelho marca como lida sem abrir. Contador do sino para em 9+.

## Rematrícula 2027: contato de emergência com nome completo (08/12/2026)

- O **contato de emergência** agora exige nome e sobrenome, como o atleta e o responsável. "Maria" ou "Maria S." não passam: no formulário aparece a orientação e o servidor também recusa (migração **091**, `ROLLBACK_091.sql`).
- Já funcionavam, e seguem: nome completo do atleta e do responsável, máscara e conferência dos dígitos do CPF e do celular com DDD (formato `(41) 999999999`).
- Migração 091 ainda não aplicada em produção.

## Aviso "Rematrícula paga sem conclusão" não conta mais atleta isento (08/12/2026)

- O atleta isento tem a taxa marcada como aprovada sem ter pago nada; o aviso dizia que ele pagou e não concluiu. Agora o aviso só vale para taxa paga de verdade. Quem gerou o Pix e não pagou nunca entrou nele (a taxa segue pendente).
- Migração **090** (desfazer: `ROLLBACK_090.sql`).

## Plano Isento para técnicos e equipe administrativa (08/12/2026)

- No cadastro do atleta, o plano ganhou o grupo **Isento**: *técnico da Apollo* ou *equipe administrativa da Apollo*. O atleta isento não paga mensalidade, pacote nem a taxa de rematrícula; a frequência e os dias de treino continuam como estão.
- A isenção é um campo do atleta (não um plano com preço), então "Salvar equipe" e "Sincronizar" em Planos não a desfazem. Fica no registro de auditoria.
- O banco recusa mensalidade recorrente e pacote para atleta isento; na rematrícula a taxa entra como aprovada ("Isento") e a mensalidade automática é dispensada.
- Ligar a isenção **não cancela** mensalidade ou pacote que o atleta já tenha: o painel avisa quantos há e a administração cancela em Mensalidades.
- Na rematrícula (Área do Atleta), o atleta isento vê "membro isento, sem taxa" no lugar do Pix de R$ 40,00 e conclui normalmente (migração **089**, desfazer: `ROLLBACK_089.sql`).
- Migração **088** (aplicada em produção em 08/12/2026; desfazer: `ROLLBACK_088.sql`), testes `plano-isento.test.mjs` e `plano-isento-db.test.mjs`.

## Ranking dos técnicos em pontos (07/12/2026)

- **Manager App 0.31.0:** a página Bonificação ganha o **Ranking do mês**: pódio e lista em **pontos**, com **apelidos do voleibol** no lugar dos nomes. Nenhum valor financeiro e nenhum nome real aparece para os técnicos; a administração vê o nome ao lado do apelido. Pontos de 0 a 100 por critério (chamadas no prazo ÷ vencidas, presença média, nota da Avaliação Mensal com o mínimo de respostas); 2 ou mais substituições pedidas zeram os pontos. Provisório no mês corrente, final com o mês encerrado.
- Migração **087**: apelidos sorteados uma vez e mantidos (46 disponíveis), `manager_bonus_ranking`. Corrige também a checagem de acesso de `coach_bonus` e `manager_my_bonus` (perfil sem papel passava).

## Tendência financeira na Central de avisos (08/12/2026)

- Administração e financeiro ganham duas tendências no sino: **Mensalidades em atraso (valor)** e **Recebido por semana**, com a última semana comparada à média das 4 anteriores e gráfico das 8 semanas.
- O banco passa a guardar uma foto por dia do atraso (mensalidades e pacotes em produção; o Asaas de teste não entra), todo dia às 09:30 de Brasília. Os 70 dias anteriores são estimados a partir de vencimento e data de pagamento e ficam marcados como estimados.
- Migração 087 (`ROLLBACK_087.sql`, teste `tendencia-financeira-db.test.mjs`). Sem a migração a tendência simplesmente não aparece.
## v2.26.0 · Bonificação dos técnicos e Avaliação Mensal (07/12/2026)

- **Bonificação a partir de 2027**, em % sobre as horas de treino aprovadas: chamadas no prazo (+5%), presença da equipe acima de 75% (+5% / +7% / +10% com 1 / 2 / 3+ equipes) e Avaliação Mensal (70 a 80: +2%; acima de 80: +5%). Duas ou mais substituições pedidas pelo próprio técnico no mês zeram o bônus.
- **Folha dos técnicos:** o fechamento mostra cada critério com a regra, o resultado e o percentual, as substituições, as regras em vigor e o valor. O pagamento soma o bônus e congela o resultado; mês pago não muda. Botão **Bonificação** para ajustar percentuais, limites e o dia em que a Avaliação Mensal abre (padrão: dia 20).
- **Área do Atleta:** Avaliação Mensal da equipe (profissionalismo, qualidade do treino, comunicação, de 0 a 5, e comentário). Abre no dia configurado e fecha no último dia do mês. Enquanto não responder, cada acesso mostra um aviso com os dias que faltam.
- **Manager App 0.30.0:** página Bonificação com missões, nível, escudo das substituições e sequência de meses; chamada feita sem internet informa o horário do aparelho.
- Migração **085** (não aplicada). Regras e decisões em `docs/2026-12-07-bonificacao-tecnicos.md`.
- **Avaliação Mensal só a partir de fevereiro de 2027** (os treinos de janeiro começam no dia 16): migração **086**, parâmetro `eval_first_month`. Em janeiro a avaliação não abre na Área do Atleta e o bônus considera só chamadas e presença. Manager App 0.30.1.

## Central de avisos (07/12/2026)

- O sino da barra superior virou a **Central de avisos**, para toda a equipe: três abas e um contador (vermelho quando há algo urgente).
  - **Urgente**: exige ação imediata e não pode ser adiado (presença restrita por mensalidade, falhas do servidor, folha atrasada, reposição antiga).
  - **Pendências**: o que depende de você, com **Adiar** por 1 ou 7 dias; volta sozinha no prazo ou se o número de casos aumentar.
  - **Tendências** (só leitura): presença nos treinos, treinos cancelados, atletas em risco de evasão e novos agendamentos, última semana contra a média das 4 anteriores, com gráfico das 8 semanas.
- **Ações sem sair do painel**: marcar aviso de mensalidade como lido, dar baixa em falha do servidor, dispensar reposição, registrar se o atleta compareceu ou faltou no teste, abrir o WhatsApp (atletas em risco e aprovados sem cadastro).
- **Rematrículas 2027** (administração, financeiro, coordenação e atendimento): comprovantes de taxa para validar, taxa paga com pendência de 2026 por liberar (botão **Liberar** no próprio painel), pedidos de exclusão de dados e contatos para lembrar (botão **WhatsApp**), mais a tendência de conclusões por semana.
- Fonte única: a Visão geral ("O que fazer agora") e o sino leem a mesma lista (`js/inbox.js`), então não discordam.
- Migração 083 (opcional): guarda o adiamento por pessoa no servidor. Sem ela, o adiamento fica no navegador. Não aplicada ainda.

## Acesso à Área do Atleta com CPF (07/12/2026)

- **Dois caminhos, os dois com CPF no primeiro acesso:**
  - quem entra com a conta Google do e-mail do cadastro (atleta maior de idade: e-mail do atleta; menor: e-mail do responsável);
  - link pessoal enviado pela secretaria no WhatsApp (vale 7 dias e só para uma conta Google).
  - CPF que libera: atleta maior de idade, o próprio; menor (ou sem data de nascimento), o do responsável. CPF ausente no cadastro nunca confere. Nada do cadastro aparece antes de o CPF conferir.
  - Limites: 5 erros em 30 minutos travam a conta; 5 erros no mesmo link tiram o link do ar.
- **Login:** pede o CPF quando há o que liberar e explica quando não dá (link usado, expirado ou fora do ar). Sem a migração, o login segue como antes.
- **Huddle → Atletas → "Acesso à Área do Atleta"** (administração, coordenação e atendimento): atletas sem acesso agrupados por WhatsApp (irmãos recebem um link só), aviso de CPF faltando, situação do último link e "Acessos novos" dos últimos 30 dias com **Desfazer** (tira o acesso e impede a mesma conta de voltar para aquele atleta).
- A matrícula v2 continua ligando pelo e-mail digitado na matrícula paga (058), sem CPF.
- Banco: migração 084 (`VERIFY_084.sql`, `ROLLBACK_084.sql`). Testes: `acesso-db.test.mjs`, `login-acesso.test.cjs`, `acesso-huddle.test.cjs`.

## Uniformes: nome automático do período (07/12/2026)

- **Nome do período** deixa de ser digitado: é sempre "Uniformes Apollo | MÊS ANO" (ex.: "Uniformes Apollo | JAN 2027"), pelo mês de Brasília em que as encomendas abrem. Um rascunho criado num mês e aberto no outro ganha o nome do mês da abertura; um segundo período no mesmo mês ganha "(2)".
- **"Prazo de produção" (dias) vira "Previsão de entrega" (data):** a administração informa a data prevista de entrega do período, que não pode ser antes do encerramento. A Área do Atleta mostra essa data no cartão, na compra e no pedido pago. Migração 082 (coluna `delivery_on`; `production_days` fica sem uso).
- **Equipes que podem comprar:** a lista não tem mais rolagem própria; aparece inteira no painel, que rola como um todo.
- A cobrança no Asaas usa o nome do período sem repetir "Uniformes Apollo" (função `uniform-order`).

## Sem "família" nas telas (07/12/2026)

- Huddle, Área do Atleta e mensagens do servidor falam de atleta, responsável, contato ou Área do Atleta. Quem acessa é o atleta (adulto) ou o responsável.
- Migração 081 troca só o texto das mensagens do servidor (aprovação de dados, lembretes e recusa do Pix da taxa).

## Pedido de uniformes (07/12/2026)

- **Huddle → Uniformes** (Finanças; mesma permissão de Mensalidades, o técnico não vê):
  - período de encomenda com peças (treino ou jogo, foto, tamanhos, preço e tabela de medidas), data de encerramento, equipes que podem comprar, fornecedor, prazo de produção e local de retirada;
  - pedidos com situação: aguardando pagamento, pago, em produção, pronto para retirada e entregue, com mudança em lote;
  - exportações para o fornecedor: grade de tamanhos por peça e lista de quem pagou (nome, equipe, peça, tamanho e quantidade, sem documento nem contato).
- **Área do Atleta → aba de pagamentos**: cartão Uniformes. Fechado, mostra "Aguarde a abertura das encomendas pela administração para fazer a compra do seu uniforme". Aberto, o atleta ou responsável escolhe peça, tamanho e quantidade, vê a tabela de medidas e paga por Pix ou cartão; depois acompanha o pedido.
- O pagamento é uma cobrança avulsa no Asaas (`uniforme:<pedido>`), com o preço refeito no servidor. O aviso do Asaas marca o pedido como pago sem consultar o Pix Automático.
- Banco: migração 079 (tabelas com RLS, funções da Área do Atleta e do servidor). Função nova: `uniform-order`.

## Comunicados para atletas e responsáveis (07/12/2026)

- **Huddle → Comunicados** (menu Operação): aviso escrito para todos os atletas ativos, um núcleo ou uma equipe, com quantos já leram e a lista de quem ainda não leu.
  - Administração e coordenação enviam para qualquer público; o técnico só para as próprias equipes e vê a leitura só dos atletas delas. Atendimento e financeiro acompanham.
  - Depois de enviado o texto não muda; "Tirar do ar" esconde da Área do Atleta e mantém o registro.
- **Área do Atleta → Início**: comunicados novos aparecem no topo, juntando todos os atletas da conta; abrir marca como lido para o atleta.
- Regras no servidor (migração 080), texto simples sempre escapado. Aviso no celular fica para a próxima etapa.

## Meus dados na Área do Atleta (07/12/2026)

- **Aba "Meus dados"** (antes "Cadastro"): atleta ou responsável atualiza sozinho, com registro de quem mudou, o quê e quando:
  - na hora: WhatsApp e e-mail, endereço (com busca do CEP), contato de emergência e ficha de saúde;
  - com aprovação da secretaria: nome, data de nascimento, CPF do atleta e troca de responsável (nome e CPF).
- Mesmas regras e formatos da rematrícula, validados no servidor (migração 078): CPF válido, menor sempre com responsável, telefone com DDD.
- Enquanto a rematrícula 2027 está em andamento, o cadastro muda só por ela (a conclusão gravaria por cima). A aba mostra o atalho para continuar a rematrícula.
- **Ficha de saúde com validade**: 12 meses depois da última revisão (por aqui ou pela rematrícula), a Início pede para revisar.
- **Huddle → Visão geral → "Dados para aprovar"**: administração, coordenação e atendimento conferem o pedido (de → para) e aprovam ou recusam com uma resposta que aparece na Área do Atleta. O técnico não vê o histórico (CPF e saúde).
- **Pagador acompanha**: mudou o contato ou o nome de quem paga, o cadastro de cobrança é atualizado e o Asaas recebe os dados novos (billing-reenroll, a cada 5 minutos, mesmo com a geração desligada). CPF de quem paga trocado com mensalidade ativa vira falha registrada para o financeiro trocar o pagador.

## Marca Huddle no menu lateral (07/12/2026)

- Topo do menu: logo da Apollo à esquerda, fio vertical e **HUDDLE** em letras espaçadas, no lugar de "PAINEL DE GESTÃO" centralizado.
- O seletor de ciclo fica logo abaixo, alinhado à esquerda; a lista de ciclos abre a partir dele, dentro do menu.
- Aba do navegador e rodapé passam a dizer "Apollo · Huddle". A tela de carregamento acompanha o novo formato.
- A marca ficou mais baixa, então sobra mais altura para os itens do menu.

## Lembretes de rematrícula (07/12/2026)

- **Fila "A lembrar"** em Rematrículas 2027:
  - uma linha por família, porque irmãos com o mesmo WhatsApp recebem uma mensagem só;
  - quem começou e parou vem primeiro, do parado há mais tempo para o mais recente;
  - não entra quem foi lembrado nos últimos 3 dias nem quem mexeu no formulário nos últimos 2 dias.
- **Faixa no topo da página:** famílias para lembrar, lembradas hoje e pendentes sem WhatsApp (abre a lista para o atendimento corrigir o cadastro).
- **Mensagem nova:**
  - diz o que falta em linguagem da família ("aceitar o contrato", "pagar a taxa");
  - para irmãos, mostra a situação de cada atleta e explica que a entrada é uma vez para cada um;
  - menor sem responsável no cadastro recebe cumprimento neutro;
  - não cita valores.
- **Registro (migração 077):** cada lembrete é gravado antes de o WhatsApp abrir, com quem mandou e quando.
  - Se outra pessoa lembrou a família nos últimos 3 dias, o Huddle avisa e pergunta antes de mandar de novo.
  - O último lembrete aparece na linha do atleta, no detalhe e na exportação.
  - O técnico só vê e registra lembretes da própria equipe.
- Sem a migração aplicada, o botão continua abrindo o WhatsApp como antes.
- Testes novos:
  - `lembretes-db.test.mjs`: PostgreSQL descartável;
  - `lembretes.test.mjs`: textos gerados pelo código real da página.

## v2.28.1 · Menu lateral cabe na tela (07/12/2026)

- Com 12 páginas, a lista do menu passava por baixo da pessoa e dos botões Configurações e Sair (em 1366 × 768, 28 px a mais).
- Itens e espaços mais compactos: o menu inteiro cabe sem rolagem de 520 px a 900 px de altura de tela.
- Se ainda faltar altura (tela baixa, zoom do navegador ou páginas novas), só a lista do meio rola. A marca e o rodapé com a pessoa ficam fixos, a borda esmaece onde há mais itens e a página aberta fica à vista.
- Teste novo: `menu-lateral.test.mjs`.

## v2.28.0 · Fase 1 "não falhar" (07/12/2026)

- **A taxa paga conclui a rematrícula no servidor (migração 076).**
  - Antes, o aviso de pagamento do Asaas era gravado, mas a taxa só virava "paga" com a tela da família aberta. Quem pagava no app do banco e não voltava ficava com a rematrícula em andamento, sem a ficha atualizada e sem a mensalidade de 2027.
  - Agora um gatilho no pagamento gravado dá a baixa da taxa e conclui a rematrícula quando nenhuma etapa falta.
  - Se falta etapa, o pagamento fica registrado e a rematrícula vira exceção na Visão geral.
  - A família e o servidor usam o mesmo código de conclusão, que trava a rematrícula: se os dois concluírem ao mesmo tempo, a ficha anterior guardada não é sobrescrita.
  - Ao aplicar, a migração também dá baixa em quem já pagou.
- **Saúde do sistema na Visão geral (só administração e financeiro):**
  - mostra os processos automáticos com falha, os avisos do Asaas parados e os avisos perdidos (cobrança de produção ainda pendente 2 dias depois de vencer; dia sem pagamento não é falha, e sandbox não conta);
  - lista as exceções com dono: rematrícula paga sem conclusão, taxa paga sem baixa, mensalidade de 2027 com erro, rematrícula concluída sem CPF de quem paga, e falhas registradas pelo servidor;
  - sem problemas, a saudação mostra "Sistema funcionando" e a hora do último aviso do Asaas.
- **Alertas no celular:** a cada 15 minutos, um problema novo, ou que cresceu, gera aviso para os administradores, com no máximo uma repetição a cada 12 horas.
- **Pix sem QR Code:** a função `billing-asaas` registra a falha em vez de devolver o Pix vazio em silêncio.
- **Tecnofit:** a partir de 01/01/2027, saem da Visão geral as tarefas "Inserir no Tecnofit" e "Importar relatórios do Tecnofit".
- Testes novos:
  - `nao-falhar-db.test.mjs`: PostgreSQL descartável;
  - `nao-falhar.test.mjs`.
- O teste da tela inicial da rematrícula passou a ignorar a diferença de quebras de linha do Windows.

## Rematrícula 2027: tela inicial sem o item do Pix (07/12/2026)

- A lista "Para a rematrícula, tenha em mãos" não mostra mais o item "Pix de R$ 40,00 da taxa de rematrícula". A etapa de pagamento continua igual. `rematricula.js?v=26`.

## Rematrícula 2027: ajustes para o celular (05/12/2026)

- **Pix:** o botão "Copiar código Pix" fica no topo da caixa de pagamento, largo. Antes ele ficava escondido atrás da barra fixa de baixo, depois do QR Code. No celular, o QR Code fica recolhido em "Vai pagar por outro aparelho? Mostrar QR Code"; no computador, continua aberto.
- **Identificação:** os campos de CPF ou WhatsApp e de data de nascimento aparecem na primeira tela. A lista "Tenha em mãos" foi para baixo do formulário.
- **Dados cadastrais:** os blocos Atleta e Responsável ganham o botão "Confirmar todos os dados". Ele marca "Está correto" nos campos que não foram alterados, some quando não há mais nada a confirmar e volta se algum campo for desmarcado. CPF e telefone aparecem formatados, como 000.000.000-00 e (41) 999999999.

## Rematrícula 2027: ajustes de lançamento (05/12/2026)

- **Conclusão automática depois da taxa:** com a taxa paga e todas as outras etapas feitas, a rematrícula é concluída sozinha. Isso vale quando o Pix é confirmado na tela, quando a família abre a etapa já paga e quando volta ao formulário depois. Antes, quem pagava no app do banco e não tocava em "Concluir" ficava com a rematrícula em andamento, sem atualizar o cadastro e sem gerar a mensalidade de 2027. É uma tentativa por atleta; se falhar, a família conclui na Revisão, como antes.
- **Identificação:** quando um CPF não é encontrado, o aviso sugere entrar pelo WhatsApp cadastrado (caso dos cadastros sem o CPF do responsável). A lista "Tenha em mãos" passa a pedir o CPF do responsável para menores.
- **Textos:** a confirmação é automática quando não há débito de 2026. Saiu "a administração confere".
- **PDF do contrato:** usa a mesma folha de estilo da página (antes, uma versão antiga do cache).
- **Quadro de débitos de 2026:** a partir de janeiro, dezembro deixa de aparecer como "mês atual".

## v2.27.0 · Mensalidades v3: o Huddle no lugar do Tecnofit — (proposta, ainda não publicada)

- Página **Mensalidades** refeita em seis abas, com o resumo financeiro no topo: previsto no mês, recebido no mês e no ano, a receber, inadimplência e taxa de pagamento em dia.
- **Visão geral:** todos os atletas ativos, com 12 quadradinhos por ano nas mesmas cores e ícones da Área do atleta. A regra do status do mês é a mesma: `mens-core.test.cjs` extrai `monthStatus` de `portal-billing.js` e compara 20 mil casos. Menores mostram o responsável. Filtros por mês, situação, plano, equipe, técnico, núcleo e forma de pagamento, e agrupamento com subtotais. Exportação em CSV.
- **Cobranças:** mês a mês, começando pelo mês vigente, mais o filtro "Inadimplentes · todos os meses". Mostra dias desde o vencimento, valor devido, detalhe ao clicar e botão de WhatsApp. Para inadimplentes, o botão leva o Pix Copia e Cola gerado pelo servidor com o valor do dia. O botão **Nova cobrança** lança cobranças avulsas no Asaas, e uma cobrança avulsa em aberto pode ser cancelada.
- **Pacotes:** a aba de pacotes e pedidos de saída da versão anterior foi mantida.
- **Configurações:** vencimento padrão, desconto de pontualidade do contrato 2027 (só leitura), modelos editáveis das mensagens de WhatsApp e resumo de multa, juros e ajuste por forma. Essas três regras continuam no editor versionado já existente.
- **Desconto de pontualidade (contrato 2027, cláusulas 4.2 e 5.1):** o valor do plano já é o valor com desconto. Pago em atraso, vale o integral (plano + 5%), e multa e juros incidem sobre o integral. Ex.: plano R$ 159,90 → integral R$ 167,90; com 30 dias de atraso, R$ 172,93 (a multa de 2% arredonda para baixo, no teto do CDC). Vencimento em sábado, domingo ou feriado: pagar no primeiro dia útil seguinte ainda é em dia. A regra entra no motor de cálculo (`calculateQuote`, campo `punctuality` da política versionada), usado pelo servidor, pelo portal e pelo Huddle; políticas antigas, sem o campo, não mudam. A migração 073 publica a nova versão da política, já com os encargos do contrato ligados (multa única de 2% e juros simples de 1% ao mês; em produção estavam zerados e desligados), e aplica essas regras às mensalidades de 2027 ainda em aberto. A aba Planos mostra o valor em atraso ao lado de cada plano. A "bonificação" editável saiu de Configurações.
- **Vencimento em fim de semana ou feriado:** o Huddle e a Área do Atleta passam a ler "em atraso" do mesmo jeito que o servidor. Uma mensalidade com desconto de pontualidade que vence no sábado e é paga na segunda não aparece mais como atrasada, nem entra na mensagem de inadimplência. Há um teste de paridade entre os dois lados e os feriados do servidor.
- **Diferença a cobrar (cláusula 4.3):** quando uma mensalidade é paga depois do vencimento por menos que o devido (por exemplo, com um Pix gerado antes do vencimento), o webhook grava a diferença: valor integral + multa e juros − valor pago. Se a família pagou um valor já recalculado com atraso, os juros dos dias seguintes não viram diferença. Em Cobranças, o filtro "Diferenças a cobrar" lista esses casos; dá para cobrar à parte (cobrança avulsa com o valor vindo do servidor e o cálculo na descrição) ou dispensar com motivo. Tudo fica registrado.
- **Planos:** botão "Novo plano" no topo, e "Adicionar opção" em cada equipe também durante a rematrícula. Nesse período o plano novo nasce desativado, e a administração liga o toggle quando ele puder aparecer para as famílias.
- **Planos:** por equipe e ciclo, cada opção de frequência com os dias da semana, o horário e a mensalidade. Grava em `reenroll_offers`, a mesma tabela da rematrícula e do contrato 2027.
- **Planos com uma fonte só:** salvar um plano do ciclo da matrícula (o ano seguinte em dezembro e no recesso depois dos treinos) atualiza na hora `teams.available_payment_plans`, que o Manager App, o chatbot, a matrícula depois da aprovação e o cadastro de atletas leem. O plano de cada atleta, que dá o valor da mensalidade recorrente, segue a escolha feita na rematrícula do ciclo (equipe e frequência, mesmo quando muda de equipe). Sem rematrícula concluída, o atleta da equipe passa ao rótulo novo da mesma frequência. Duas opções ativas com a mesma frequência na mesma equipe são recusadas, porque a matrícula escolhe pelo número de treinos. O botão **Sincronizar** reaplica tudo (usar em 1º de dezembro, na virada de preços). A migração 073 faz a primeira sincronização. O editor de equipe do Huddle e a página antiga de pacotes passam a só mostrar os planos, com um atalho para Mensalidades → Planos. O Manager App (0.29.0) também deixa de editá-los.
- **Mensalidade gerada pela rematrícula (migração 075, função `billing-reenroll`):** ao confirmar a rematrícula (taxa paga e pendência de 2026 liberada), o sistema cria a mensalidade no Pix mensal a partir de fevereiro, pelo plano escolhido, e a cobrança de janeiro = plano − R$ 40,00 (contrato, item 2.2). Janeiro é uma cobrança própria no Asaas (não some com troca de forma de pagamento nem com pacote) e usa o mesmo cálculo de pontualidade, multa e juros. Se a confirmação chegar depois do dia 10/01, janeiro vence em 3 dias. Liga e desliga em Configurações (nasce desligado); a lista mostra geradas, aguardando, com erro (corrigir e tentar de novo) e incertas (conferir no Asaas). **Nova mensalidade** nasce no Pix mensal por padrão, e uma mensalidade criada em dezembro só cobra a partir de janeiro.
- **WhatsApp:** o botão copia a mensagem pronta para a área de transferência e abre um quadro com o texto e o botão "Abrir conversa"; basta colar e enviar. A mensagem de uma mensalidade em dia paga por Pix leva o Pix Copia e Cola da própria cobrança, o mesmo gerado pelo Asaas na criação. O modelo desse lembrete é editável em Configurações. Uma cobrança vencida no fim de semana, mas ainda em dia, sai como "vence hoje", sem falar em atraso.
- **Relatórios:** mapa anual, inadimplência, envelhecimento da dívida, previsto × recebido (bruto, taxa e líquido), recebimentos, receita por grupo, cobranças avulsas e atletas sem mensalidade. Exportação em CSV ou Excel (.xlsx), por relatório ou no pacote completo.
- **Data e hora de cada pagamento** (`billing_payments.paid_at_ts`):
  - **Origem:** o Asaas só informa a data na cobrança, então o instante vem do aviso de pago do webhook (`dateCreated`, horário de Brasília). Sem esse campo, vale a hora em que o aviso chegou.
  - **Regra:** vale o primeiro aviso de pago. No cartão, é a hora da confirmação, não a do repasse.
  - **Pagamentos antigos:** a migração 073 recupera a hora a partir dos avisos já guardados em `billing_events`.
  - **Onde aparece:** no detalhe da cobrança, na exportação e no relatório de Recebimentos (com hora, dia da semana e antecedência em relação ao vencimento).
  - **Relatório novo:** "Horário dos pagamentos", com um mapa de faixa de horário × dia da semana.
- Removido o aviso "Ambiente de testes do Asaas", que ainda aparecia em produção.
- Servidor (aplicar junto): migração 073 e as ações `pix`, `debt_pix`, `charge` e `charge_cancel` em `billing-asaas`. O webhook passa a tratar `avulsa:` como cobrança própria.
- Prévia local com dados fictícios em `preview-mensalidades-huddle.html`, que não grava nada.

## v2.26.5 · Ofertas de rematrícula 2027 com chaves explícitas (equipe-Nx-2027) — 2026-12-04

- Migração 071 (**já aplicada em produção em 04/12/2026**): as 20 chaves de `reenroll_offers` passam a `{equipe}-{N}x-2027` (ex.: `armstrong` → `armstrong-3x-2027`, `escolinha-c` → `escolinha-c-2x-2027`, `adulto-misto-sex` → `adulto-misto-1x-2027`) e o `slot_group` ganha `-2027`. `reenrollments.offer_key` acompanha (FK com `ON UPDATE CASCADE`). Nada de 2026 muda. Nenhuma função do banco citava as chaves por nome.
- `js/contrato-2027.js` (Anexo I) usa as chaves novas e é carregado com `?v=10`; **precisa ser publicado junto** com a 071, pois o Anexo I casa com o banco pela chave. Rollback: `ROLLBACK_071.sql` + arquivo antigo.
- Migração 072 registra o que foi feito direto em produção: mensalidades da Armstrong 2027 (1x R$ 119,90 · 2x R$ 169,90 · 3x R$ 199,90), Borman no Núcleo PUC e Jean como técnico principal do Sub-15/16 Masculino.
- `rematricula.test.mjs` aplica a 071 (duas vezes, para provar que reaplicar não muda nada).

## v2.26.4 · Webhook do Asaas: nenhum Pix avulso consulta a API de transações Pix sem Pix Automático ativo — 2026-12-04

- A correção da v2.26.3 cobria só as cobranças da rematrícula. Qualquer outro Pix avulso (por exemplo, uma cobrança criada à mão no painel do Asaas) ainda consultava `/pix/transactions` e, em produção, recebia 403 e derrubava o webhook com 500.
- `firstPaymentContext` só faz essa consulta quando existe alguma autorização de Pix Automático no ambiente, que é o único caso em que um Pix pode ser o primeiro pagamento de uma. Hoje o Pix Automático está desligado nos dois ambientes (`billing_pix_automatic_config.enabled = false`, nenhuma autorização), então o webhook nunca mais depende dessa API.
- Teste novo em `billing-webhook.test.cjs`: Pix avulso sem autorização é gravado (200) sem consultar a API; autorização de outro ambiente não conta.

## v2.26.3 · Webhook do Asaas: cobranças avulsas da rematrícula não consultam o Pix Automático — 2026-12-04

- O primeiro pagamento real de débito (Pix) fez o `billing-webhook` responder **500** ("Pix Automatic lookup failed (403)"): a chave de produção não tem acesso à API do Pix Automático, e o webhook consultava essa API para todo Pix sem assinatura. O Asaas avisou por e-mail e penalizou o webhook (a fila é pausada após 15 tentativas).
- As cobranças avulsas da rematrícula (`reenroll:` da taxa e `reenroll-debt:` do débito) passam a ser reconhecidas pela referência externa e não consultam aquela API. O pagamento do débito continua sendo baixado pela tela e, agora, também pelo webhook.
- Para as mensalidades por Pix Automático, o acesso da chave a essa API precisa ser resolvido à parte antes de usá-las em produção.

## v2.26.2 · Asaas: sem notificações de e-mail e SMS — 2026-12-04

- Todo cliente criado no Asaas pelo sistema (mensalidades, matrícula, pacotes e débito da rematrícula) nasce com `notificationDisabled: true`. O Asaas cobra um **pacote de notificações (e-mail + SMS) por cobrança paga**: R$ 0,99 em promoção até 28/02/2027 e, pela etiqueta da tela de taxas, R$ 1,99 depois. Conferido no extrato de produção: 5 avisos (2 SMS e 3 e-mails) geraram uma única "Taxa de mensageria" de R$ 0,99.
- A família deixa de receber o aviso do Asaas; o aviso de cobrança passa a depender do próprio sistema. Clientes já existentes no Asaas não mudam sozinhos (em produção só existia o de teste).
- Teste novo `asaas-sem-mensageria.test.mjs` impede qualquer criação de cliente sem esse campo.

## v2.26.1 · Rematrícula: liberação automática e 070 em produção — 2026-12-03

- Atletas **fora da lista de inadimplentes** são liberados automaticamente (`debt_status = 'liberado'` por padrão): confirmam a rematrícula só com a taxa paga. Quem está na lista segue pendente até quitar ou até a equipe liberar.
- Migração 070 **aplicada em produção** em 03/12/2026 (VERIFY_070: 7 de 7) e função `reenroll-pay` republicada com as ações `debt_state` e `debt_create`. Sete nomes da planilha tinham grafia diferente no cadastro e entram por alias fixo (Luana Corbani Pracz está inativa; Giovanna Gabrielli Alberguini, duplicada no cadastro, ficou com a Escolinha B).
- Conferido com um inadimplente real no formulário publicado: alerta, mês a mês e valor corretos. A cobrança (Pix/cartão) não foi gerada no teste.

## v2.26.0 · Rematrícula: débitos de 2026 pagos no próprio formulário — 2026-12-03

- **Quem tem mensalidade de 2026 em atraso não rematricula até pagar.** Logo depois da identificação, a primeira tela é um aviso: a rematrícula (e a prioridade na vaga de 2027) só é liberada se o débito for quitado **até 05/01/2027**. A tela mostra o **mês a mês de 2026** com o valor em aberto de cada mês, o total e a oferta **"Só agora, durante a rematrícula: multa e juros suspensos"**: paga-se **somente o valor da mensalidade-base**. Dezembro (ainda em aberto) fica fora da cobrança.
- **Pix ou cartão de crédito pelo Asaas.** Pix = valor-base; cartão = valor-base **+ 3,5%** (o valor é calculado no servidor, nunca pelo navegador). O cartão é pago no ambiente seguro do Asaas (a página não recebe dados de cartão). Trocar de forma cancela a cobrança anterior. A rematrícula só abre depois do pagamento **confirmado** no Asaas, com valor igual ou maior que o cobrado. Sem CPF do pagador no cadastro, a tela pede o CPF.
- **Bloqueio também no banco** (migração 070, não aplicada): com débito aberto nenhuma etapa grava, a rematrícula não conclui e a taxa de R$ 40 não pode ser cobrada. Quitar no Asaas ou "Sem pendências de 2026" pela administração/financeiro libera. Atleta sem débito não muda em nada.
- Dados: 25 atletas, R$ 6.105,90, de julho a novembro de 2026, vindos da planilha "Inadimplentes Tecnofit - atualizada 03/12 às 13:10". Quem só devia dezembro (Alicia Bueno Marinho e Emanuele Brum Fontoura Mordini) não entra. **A migração para com erro se algum nome não bater com um único atleta ativo** (um inadimplente sem vínculo escaparia do bloqueio): rode `PREFLIGHT_070.sql` antes.
- Operação: `PREFLIGHT_070.sql`, `VERIFY_070.sql`, `ROLLBACK_070.sql`. Testes: `reenroll-debt.test.mjs`, `rematricula-debitos-db.test.mjs`. Função `reenroll-pay` ganhou as ações `debt_state` e `debt_create` (publicar de novo). O Asaas continua em **sandbox**.

## v2.25.0 · Rematrícula: taxa por Pix do Asaas e controle de pendências de 2026 — 2026-12-02

- Formulário de rematrícula: a taxa de R$ 40,00 deixa de ser Pix para a chave com envio de comprovante e passa a ser uma **cobrança Pix do Asaas** gerada na hora (QR Code e copia e cola). A tela confere o pagamento sozinha a cada poucos segundos; sem pagar, não avança. Função nova `reenroll-pay`; migração 069 (não aplicada).
- **Só confirma quem não tem débito de 2026**: a rematrícula fica *confirmada* com a taxa paga **e** a pendência de 2026 liberada. Administração e financeiro controlam isso no Huddle (Rematrícula > atleta: "Sem pendências de 2026" ou "Registrar pendência", com o motivo que a família lê na tela final). Filtros novos: "Taxa paga · conferir pendência de 2026", "Falta pagar a taxa".
- A virada de ciclo (`season_rollover`) passa a mover só atletas com rematrícula confirmada.
- O envio de comprovante foi desligado no banco. Comprovantes antigos continuam consultáveis (nenhum existe hoje).
- Operação: `VERIFY_069.sql`, `ROLLBACK_069.sql`. Testes: `reenroll-pay.test.mjs`, `rematricula-asaas-db.test.mjs`. Hoje o Asaas está em **sandbox** (`ASAAS_BASE_URL`): trocar a chave e a URL para produção antes de cobrar famílias de verdade.

## v2.24.0 (complemento) · Composição de planos por equipe — 2026-12-02

- Editor da equipe, aba **Composição de planos** (antes "Pacotes"): o administrador define quantas vezes por semana o atleta da equipe pode treinar (1x a 7x) e a mensalidade-base de cada opção, para qualquer equipe (ex.: Armstrong 1x, 2x e 3x, cada uma com seu preço). Grava em `teams.available_payment_plans` no formato de sempre; plano que não mudou mantém o rótulo; plano com atleta ativo fica travado (reajuste na página Planos). Mesma tela no Manager App (v0.28.0, Gestão > Equipe > Editar equipe).
- Vocabulário: **plano** = opção de frequência e mensalidade da equipe; **pacote** = a junção de 3 ou mais mensalidades em um único pagamento, escolhida pelo atleta ou responsável na Área do atleta. As telas do catálogo ("Pacotes" no menu) passam a se chamar **Planos**.

## v2.24.0 · Quadro de turmas 2027 conforme o Comunicado 15/2026 — 2026-12-02

- Anexo I do contrato e ofertas da rematrícula (migração 066, não aplicada) acompanham o comunicado de 01/12/2026 e o consolidado adulto: Escolinha D sai do quadro (desativada); Pré-equipe B passa para terça e quinta, 17h–18h; Sub-16/17 feminino ganha a sexta (3x por semana, mesma mensalidade); Aldrin 10h15–12h15 e Borman 12h15–14h15.
- Turmas novas no Funcel: Sub-15/16 masculino (terça e quinta, 15h30–17h) e Adulto misto (segunda e quarta, 10h–11h; sexta, 15h–16h). A migração cria as equipes (sem classificação competitiva). Mensalidades copiadas de turmas parecidas, a confirmar.
- **Grade 2027 por ciclo** (migração 067, não aplicada): `team_season_schedules` guarda os horários de cada equipe por ciclo; a grade de 2026 em `teams.training_schedule` não é tocada e o arquivo de 2026 não muda. Treinos, minutos da grade e previsão de pagamento do técnico (`v2_trainings`, `v2_grade_minutes`, `manager_pay_forecast`) leem a grade pela data. Semeada com as 15 equipes do Comunicado 15 e do Consolidado Adulto; Escolinha D sem treinos em 2027. Um gatilho mantém `teams.training_schedule` igual à grade do ciclo atual e guarda a antiga como grade do ciclo anterior.
- Huddle: o editor da equipe grava a grade no ciclo que está em tela (prévia de 2027 não altera 2026); Início e Área do atleta leem a grade do ciclo de cada data.
- Matrícula (função `enroll`) e chatbot: a primeira data de treino depois do recesso é o retorno de 2027 (`seasons.trainings_from`, 18/01/2027) e usa a grade 2027. Equipe sem treinos no ciclo sai do quadro do assistente.
- **Rotina da virada** (migração 068, não aplicada): `season_rollover(2027)` faz o ensaio e `season_rollover(2027, true)` aplica em 01/01/2027: grade do ciclo em `teams`, equipes sem treinos inativas e atletas com rematrícula concluída movidos para a equipe escolhida. Lista as equipes novas ainda fora do agendamento.
- Contrato (item 2.1): rematrícula de 03/12/2026 a 05/01/2027.
- Operação: `PREFLIGHT_066_068.sql`, `VERIFY_066_068.sql`, `ROLLBACK_066.sql`, `ROLLBACK_067_068.sql`. Testes: `grade-ciclo.test.mjs`, `enrollment.test.mjs`, `rematricula.test.mjs`.

## v2.23.3 · Datas em forma de calendário — 2026-12-02

- "Em breve": a data de cada teste e competição aparece como uma folha de calendário (dia da semana, número do dia e mês), com Hoje e Amanhã em destaque; o horário vira uma etiqueta com relógio ao lado do tipo e da equipe.

## v2.23.2 · Visão geral no celular — 2026-12-02

- No celular os três números da Visão geral continuam lado a lado, em cartões compactos, em vez de empilhados.

## v2.23.1 · Visão geral alinhada — 2026-12-02

- "O que fazer agora" e "Hoje" ficam lado a lado com a mesma altura; "Próximos testes" e "Competições" passam para uma faixa única de largura total ("Em breve"), sem blocos desalinhados.

## v2.23.0 · Visão geral em foco — 2026-12-02

- A Visão geral deixa de listar seis pendências iguais: um **destaque** ("Comece por aqui") com a tarefa mais urgente, **três números** das seguintes e o resto recolhido em "Mais N pendências". A descrição longa de cada item passou para a dica ao passar o mouse ou tocar.
- A coluna lateral ficou só com **Hoje**; "Próximos testes" e "Competições" viram blocos recolhíveis. Saudação mais curta. No celular os três números empilham em uma coluna.

## v2.22.0 · Financeiro pelo ciclo — 2026-12-02

- Todo o Financeiro lê só o ciclo exibido: Contas a Receber, Extrato e Fluxo de Caixa pela data de cada linha; lançamentos manuais; cobranças (mensalidades) pelo vencimento; folha dos técnicos. Seletores de mês e gráficos não mostram meses de outro ciclo e a visão geral não compara com o mês do ciclo anterior.
- **Inadimplência atravessa a virada**: parcela em aberto vencida antes do ciclo continua aparecendo (saldo de abertura, com o título original). Parcelas que vencem depois do fim do ciclo ficam de fora. O detalhamento do saldo de abertura ainda será definido.
- Nada é gravado nem alterado no banco; a importação de relatórios continua guardando tudo.

## v2.21.3 · Seletor de ciclo no menu lateral — 2026-12-02

- O seletor de ciclo passou para o menu lateral, logo abaixo de "PAINEL DE GESTÃO".

## v2.21.2 · Arquivo de ciclo — 2026-12-02

- Novo **Arquivo do ciclo** (só administrador), fora do menu principal: ao escolher um ciclo já encerrado no rótulo da barra superior, o painel mostra um resumo somente leitura (treinos, presença, atletas que treinaram, testes agendados, competições), com banner e tom distintos e sem comparação com outro ciclo. Nenhuma gravação é permitida enquanto estiver aberto; o botão "Voltar ao ciclo" restaura o ciclo em andamento.
- Visão geral: o gráfico de atletas e projeção não mostra meses do ciclo anterior nem projeta para o seguinte.

## v2.21.1 · Seletor de ciclo (administrador) — 2026-12-02

- O administrador troca o ciclo exibido pelo rótulo da barra superior (pré-visualização, só nesta aba). Faixa âmbar na barra indica que não é o ciclo em andamento. Nada é gravado.

## v2.21.0 · Painel pelo ciclo — 2026-12-02

- O painel lê só o ciclo exibido: treinos e presenças, agendamentos de teste, competições, cancelamentos, treinos extras, substitutos, indisponibilidades e lançamentos dos técnicos. Cada evento vale no ciclo da sua data; agendamento de teste vale no ciclo do primeiro contato e no do agendamento.
- Atletas: em 2027, quem não concluiu a rematrícula fica como "rematrícula pendente" até 31/01/2027; depois sai dos ativos. Quem recusou sai na hora; quem foi cadastrado no ciclo conta como matriculado. Nada é apagado nem alterado no banco.
- Mensalidades e inadimplência não mudaram: o saldo que passa de 2026 para 2027 será definido à parte.

## v2.20.0 · Ciclos anuais (base) — 2026-12-02

- A partir de 01/01/2027 o painel e o Manager App trabalham com um ciclo por vez (2027). Os dados de 2026 não são apagados: ficam associados ao ciclo 2026. Eventos com data própria pertencem ao ciclo do ano da sua data, no fuso de Brasília.
- Banco (migração 064): tabela `seasons` (janela do ciclo e prazo de tolerância da rematrícula, até 31/01/2027), `private.current_season_year()` (muda sozinho à 0h de 01/01) e `public.season_info()` (só administrador pode pré-visualizar outro ciclo). Nenhum dado existente é alterado.
- Barra superior mostra o ciclo em andamento. Esta versão é só a base: as telas passam a filtrar pelo ciclo módulo a módulo nas próximas versões.

## v2.19.0 · Equipes competitivas e posições abertas; base da matrícula v2 — 2026-12-01

- Quadro de turmas: administradores marcam a equipe como **competitiva** (adulto competitivo e categorias de base). A equipe competitiva só recebe agendamento do chatbot para uma **posição aberta** (levantador, oposto, líbero, central ou ponteiro); quem agenda é avaliado só para ela. O editor da equipe mostra a classificação e as posições abertas, e o cartão da equipe mostra "Competitiva · N posições abertas". Fechar uma posição só impede novos agendamentos.
- Agendamentos: a lista mostra a posição de cada teste (ou "Sem posição" em equipe competitiva), tem filtro por posição e o formulário manual exige a posição quando a equipe é competitiva (marcando quais estão abertas ou fechadas).
- Banco (migração 060, não aplicada): `teams.competitive` (só admin altera), `team_open_positions`, `tryouts.position` e uma regra que recusa o agendamento sem posição aberta, inclusive de clientes anônimos. O atendimento do Huddle registra manualmente.
- Matrícula v2 sem Tecnofit (migrações 058 e 059, não aplicadas; função `enroll`; ver `docs/MATRICULA_V2_E_PWA.md`): ficha, contrato, primeira mensalidade proporcional aos treinos restantes, acesso à área do atleta após o pagamento e assinatura mensal que só começa no mês seguinte (`billing-due.mjs`).
- Área do atleta: aviso "primeira mensalidade já foi paga na matrícula" e Pix Automático liberado a partir do mês seguinte.

## v2.18.0 · Área do atleta como aplicativo (PWA) e Início com a cobrança real — 2026-12-01

- Aplicativo instalável (`manifest.webmanifest`, `sw.js`, `offline.html`, `js/pwa.js`): convite de instalação dentro da Área do atleta (Android e iPhone), tela "sem conexão" e tratadores prontos para avisos. O service worker só guarda arquivos do próprio site; nada de API, token ou cobrança.
- Início: o cartão de atenção agora lê as mensalidades reais (atraso, total, próxima a vencer), com estados de carregando e de erro. Antes lia só o histórico importado do Tecnofit.
- Textos do Tecnofit removidos da Área do atleta ("Histórico anterior").
- Ausência, competição e imagem usam folha de decisão e aviso na tela em vez dos diálogos nativos; os botões lembram o que já foi respondido.
- Proposta de matrícula v2 sem Tecnofit e de notificações: `docs/MATRICULA_V2_E_PWA.md`. Teste novo: `pwa.test.cjs`.

## v2.17.0 · Contrato 2027 igual à cobrança praticada — 2026-12-01

- Contrato (ainda não lançado, segue como `contrato-2027-v1`): pacotes de 3 a 11 meses a partir de fevereiro, sem passar de dezembro, só para quem está em dia, um por atleta, pagos de uma vez por Pix ou cartão. Desconto pela escala do Huddle (Pix 7% + 1,5 ponto por mês até 13%; cartão 5% + 1 ponto até 9%), em tabela no Anexo II.
- Saída do pacote (item 3.4): meses iniciados voltam ao valor de pontualidade e é retida taxa de 20% sobre o saldo. Sem taxa nos 7 primeiros dias (devolução integral), com atestado, mudança de cidade ou turma extinta. A taxa nunca passa de 20% (item 4.9). Exemplo de cálculo no Anexo II.
- Formas de pagamento (item 4.1): Pix mensal, Pix Automático e cartão recorrente. Plataforma (item 4.8): Área do Atleta do Huddle com Asaas. Regulamento (art. 5º) resumido igual.
- Teste novo: o contrato precisa bater com a política de pacotes da migração 057 (meses, escala, taxa, arrependimento e o exemplo de saída).
- Área do atleta: o texto "Como o valor é calculado" usa a linguagem do contrato ("multa única de 2% e juros simples de 1% ao mês, calculados dia a dia desde o dia seguinte ao vencimento"); a prévia usa a mesma regra do contrato.

## v2.16.0 · Área do atleta: nova tela de Mensalidades — 2026-12-01

- Resumo da situação no topo (total em atraso, próxima mensalidade ou "tudo em dia") com a faixa "Mês a mês" do ano: cada mês mostra se está pago (verde), atrasado, em aberto, coberto por pacote (roxo), aguardando o pacote, estornado, cancelado ou futuro. Tocar num mês leva à mensalidade dele.
- "Você entrou aqui!": para quem entrou na Apollo no ano exibido (`athletes.joined_at`), o mês de entrada ganha uma bandeira e os meses anteriores ficam marcados como "antes da sua entrada", para não parecerem pendências.
- Um cartão grande por mensalidade em atraso, da mais antiga para a mais nova ("Pague primeiro"), com o título "Mensalidade | MÊS" e "Vence em: dd/mm/aaaa - há X dias / em X dias / hoje". Sem atraso, o cartão é a próxima mensalidade em aberto.
- Detalhes do valor e histórico em formato de recibo (dados em grade, nota fiscal como documento com PDF/XML). A previsão de atraso virou uma lista de datas com total, multa e juros; a regra completa fica em "Como o valor é calculado".
- Cartão de pagamento automático com o ícone centralizado e o botão "Trocar forma de pagamento" com contraste adequado.
- Microinterações: entrada em sequência, contagem do valor, visto desenhado nos meses pagos, brilho nos atrasados, dica ao passar o mouse, legenda que destaca os meses do status, onda e vibração curta ao tocar, abertura suave dos detalhes. Tudo desligado com "reduzir movimento".
- `PortalPackages.monthsOf()` informa à faixa quais meses o pacote cobre, aguarda, usou ou estornou. Funciona no tema escuro.

## v2.15.0 · Pacotes de mensalidade adiantada — 2026-12-02

- Área do atleta: nova seção "Pague adiantado e economize" (3 a 11 meses, Pix ou cartão), com prévia de preço, termo com a taxa de saída e pagamento por Pix ou cartão. O pacote ativo mostra os meses cobertos e permite pedir a saída com o cálculo real do que volta.
- O botão "Antecipar" deixou de existir: só se paga a mensalidade do mês (ou em atraso) ou um pacote. Meses futuros ficam informativos.
- Servidor: função `billing-package` (cotação, compra, saída, aprovação pela equipe com segundo fator, encerramento) e ativação do pacote pelo webhook. Migração 057. O preço é sempre calculado no servidor.
- Painel da equipe: nova aba "Pacotes" em Mensalidades, com os pedidos de saída para decidir (valores reais, conferência do comprovante antes de isentar a taxa, aprovar com devolução pelo Asaas ou recusar, tudo com segundo fator) e a lista de todos os pacotes.
- Pacote nunca atravessa o ano: sem 3 meses livres até dezembro, a oferta some e o servidor recusa; só resta a mensalidade avulsa.
- Estorno de saída só vira "devolvido" quando o Asaas avisa (a equipe vê "Devoluções aguardando o Asaas"); quem pediu a saída não a aprova; Asaas sem resposta nunca reabre o pedido (evita devolver duas vezes).
- Pagamento de pacote que chega depois de a tentativa ser descartada, ou mensalidade avulsa paga no meio do período, ficam registrados na auditoria para a equipe decidir. Aviso na área do atleta 30 dias antes do fim do pacote.
- A política de pacotes nasce desligada (`enabled=false`): nada aparece para as famílias até ser ligada.

## v2.14.0 · Cobrança: revisão de segurança — 2026-11-30

- Mensalidades: teto de R$ 1.000 por mensalidade e no máximo o dobro do pacote do atleta; o pagador precisa ser o atleta ou o responsável cadastrado (outro CPF exige motivo, que fica registrado; atleta sem CPF no cadastro não pode ter mensalidade criada); limite diário de criações.
- Segundo fator: em produção, criar, cancelar e sincronizar mensalidades exigem um código do aplicativo autenticador (`js/mfa.js`). O login continua sendo o Google.
- Webhook: cada pagamento é conferido no Asaas antes de gravar; o valor e o status vêm da consulta, e um aviso forjado ou de pagamento inexistente é recusado.
- Encargos: juros de até 1% ao mês por faixa e ajuste por modalidade de -20% a +10%, no banco (migração 056) e no motor.
- Auditoria (`billing_audit_log`) de criação, cancelamento, sincronização, criações bloqueadas e saques recusados; `billing_audit_summary` resume as últimas horas.
- Saques: nova função `billing-withdraw-guard` para a validação de saque do Asaas; recusa e registra tudo o que for pedido por API.
- Erros internos deixam de ser mostrados ao navegador; os segredos passam a ser comparados com tempo constante.
- Testes novos de segurança: tetos, pagador, volume, segundo fator, webhook, saque e guardas estáticas (nenhum segredo no site, toda função aberta se autentica no código). Guia em `docs/SEGURANCA_COBRANCA.md`.

## v2.13.0 · Rematrícula: vagas, dias de treino e anamnese que não se perde — 2026-11-29

- Contrato (item 3.3): o pedido de cancelamento precisa de pelo menos 30 (trinta) dias de antecedência do próximo vencimento (antes, 11).
- Lista de turmas mostra as vagas ainda disponíveis: 25 por dia de treino, ocupadas por quem já concluiu a rematrícula. O contador é informativo; turma sem vaga continua podendo ser escolhida e a coordenação avalia caso a caso.
- Armstrong 1x e 2x: a pessoa escolhe em quais dias vai treinar (segunda, quarta ou sábado), vendo as vagas de cada dia. Os dias escolhidos entram no contrato, na revisão e no Huddle (tabela, detalhe e planilha).
- Escolinha C passa a ter 1x por semana (R$ 110,90, com escolha entre terça e sexta) e 2x por semana (R$ 179,90).
- Mensalidades de R$ 103,90 (Johnson, Aldrin, Borman, Collins e Hopper) passam a R$ 104,90.
- Anamnese: o que é digitado fica salvo como rascunho no servidor e volta se a pessoa sair e retornar; depois de salva, as respostas aparecem de novo para conferir e corrigir. O rascunho é apagado ao salvar, concluir ou recusar a rematrícula (migração 055).

## v2.12.3 · Cabeçalho da rematrícula mais limpo — 2026-11-27

- Formulário de rematrícula: o cabeçalho mostra só o logo à esquerda e "Rematrícula 2027" à direita (sem o subtítulo "Grupo Apollo de Voleibol"), e a tela inicial perde o texto de abertura, indo direto para "Tenha em mãos".

## v2.12.2 · Contrato: revisão por custo de quadra e Anexo I sem preços — 2026-11-26

- Nova cláusula 4.10: se o aluguel do ginásio ou da quadra aumentar, a mensalidade da turma pode ser revisada, somando no máximo 10% na temporada, limitada ao impacto proporcional do aumento, com aviso de 30 dias, comprovante disponível e direito de cancelar sem custo. Fora isso, não há reajuste na temporada.
- Anexo I passa a listar só turmas, dias, horários e frequência; a mensalidade aparece apenas no Quadro-Resumo, para a turma contratada. Os exemplos do Anexo II usam um valor hipotético.
- Formulário de rematrícula: a lista de turmas não mostra mais preços; o valor aparece só abaixo da lista, para a turma escolhida, e muda conforme a escolha. O arquivo público do contrato (`js/contrato-2027.js`) deixa de conter os preços; eles vêm só do banco.
- Adulto iniciante (Armstrong) com três opções de frequência e valor: 1x por semana (R$ 109,90), 2x (R$ 159,90) ou 3x (R$ 190,00), valores com desconto de pontualidade. Quem já é da turma vê as três como "Turma atual" e escolhe uma, sem opção pré-marcada (migração 053).

## v2.12.1 · Turma Armstrong renomeada — 2026-11-26

- A turma "Armstrong – Adulto Start" passa a se chamar **Armstrong – adulto iniciante** no formulário, no contrato (Anexo I) e no Huddle (migração 052).

## v2.12.0 · Rematrícula com contrato 2027 e taxa via Pix — 2026-11-26

- Contrato de Prestação de Serviços 2027 (`contrato-2027.html`, versão `contrato-2027-v1`): 18 cláusulas e anexos de turmas e política de cobrança. Prevê a migração da cobrança da Tecnofit para plataforma própria e pacotes com desconto sem exigir novo contrato; desconto de pontualidade (a mensalidade cheia é o valor da tabela + 5%; quem paga até o dia 10 paga o valor da tabela); depois do vencimento, valor cheio com multa de 2%, juros simples de 1% ao mês dia a dia e correção pelo IPCA até o pagamento; suspensão com 30 dias de atraso; registro no SPC/Serasa ou protesto após aviso escrito com 10 dias de prazo; encerramento com mais de 60 dias; frequência mínima de 75%; mensalidade devida mesmo com faltas; uniforme obrigatório a partir de 01/03/2027; retenção de dados por 3 anos; uso de imagem opcional.
- Formulário de rematrícula: o contrato aparece preenchido com os dados do contratante (atleta adulto, ou responsável e atleta menor, que pode não ter CPF/RG), a turma e o valor; o aceite grava versão, data, IP e código de integridade (SHA-256); download em PDF, que pode ser assinado também no gov.br. Nova etapa **Taxa de rematrícula**: Pix de R$ 40,00 (antecipação de parte da mensalidade de janeiro, descontada dela; funciona como sinal e não é devolvida em desistência após os 7 dias do direito de arrependimento) para apollovoleibol@gmail.com (chave e copia-e-cola) e envio do comprovante. A rematrícula só fica confirmada depois que a administração valida o comprovante; se for recusado, a família vê o motivo e envia outro.
- Turmas 2027 (Núcleo Apollo, Funcel e PUC) com dias, horários e mensalidades. Formatos padronizados: nomes completos em "Nome Sobrenome", telefone "(XX) XXXXXXXXX", altura em centímetros, endereço com número ou S/N, contato de emergência em nome, parentesco e telefone.
- Regulamento do Atleta 2027 passa a `regulamento-atleta-2027-v1`, alinhado ao contrato (medidas disciplinares sem multa).
- Huddle → Rematrículas 2027: situação do Pix (aguardando validação, confirmada, recusado), aviso de comprovantes a validar, abrir comprovante, **Validar Pix** / **Recusar** com motivo (administração e financeiro), abrir o contrato aceito com conferência do código de integridade, turma 2027 e uso de imagem no detalhe e na exportação.
- Banco (migração 051): tabela `reenroll_offers`, colunas de contrato e de taxa em `reenrollments`, funções `reenroll_contract_preview`, `reenroll_attach_fee`, `reenroll_staff_contract` e `reenroll_staff_fee`; envio anônimo ao bucket só para o comprovante.

## v2.11.1 · Editar e inativar atleta com cadastro incompleto — 2026-11-26

- Cadastro do atleta no Huddle: ao clicar em Salvar, o aviso de campo faltando (ex.: CPF) ficava no fim do formulário, fora da tela, e parecia que o botão não fazia nada. O formulário agora usa a altura toda da janela, o aviso rola até aparecer e também surge como mensagem.
- Editar um atleta já cadastrado (inclusive inativar) deixa de exigir CPF, WhatsApp, responsável e plano completos: quem já está no sistema com dados faltando não fica mais travado. Só um CPF preenchido pela metade é recusado. Novos cadastros continuam exigindo tudo.

## v2.11.0 · Rematrícula sem atestado — 2026-11-24

- O atestado de aptidão física saiu da rematrícula: o formulário tem 5 etapas e a revisão; a conclusão não exige mais o documento. Tela inicial, lembrete do WhatsApp e painel do Huddle já não citam o atestado.
- Regulamento do Atleta 2027 passa à versão preliminar-2: o Art. 1º não exige mais o atestado. Quem aceitar a partir de agora fica registrado com a nova versão.
- Banco (migração 050): envio de arquivos fechado (regra de upload removida e funções de upload sem permissão). Colunas e bucket do atestado ficam sem uso.

## v2.10.1 · Rematrícula: voltar depois para o atestado — 2026-11-24

- Na etapa do atestado, aviso para quem ainda não tem o documento: pode sair e voltar depois pelo mesmo link, identificando-se de novo; o que já foi preenchido fica salvo.

## v2.10.0 · Rematrícula 2027 — 2026-11-24

- Novo formulário público `rematricula.html`, pensado para o celular: identificação por CPF ou WhatsApp + data de nascimento; revisão dos dados com confirmação campo a campo; endereço e anamnese reescritos; equipe 2027 (pedido de troca vai para a coordenação); aceite do Regulamento do Atleta 2027, LGPD, declaração de saúde e uso de imagem; envio do atestado de aptidão física (foto ou PDF); irmãos na mesma sessão. Opção direta "Não vamos continuar em 2027", com motivo e pedido de exclusão dos dados.
- Regulamento do Atleta 2027 (versão preliminar) em `regulamento-2027.html`.
- Huddle: página **Rematrículas 2027** com indicadores, progresso por equipe, o que falta para quem começou, lembrete por WhatsApp, atestado, detalhe por atleta, registro de "não vai continuar"/reabertura pela equipe e exportação CSV.
- Banco (migração 049): tabela `reenrollments`, funções `reenroll_*`, bucket privado `rematricula`.

## Status do teste não é mais sobrescrito — 2026-11-13

- Corrigido: "Editar dados e data" em Agendamentos regravava o status que estava na tela ao abrir o formulário. Se o técnico decidisse o teste (Ausente, Em cadastro…) no Manager App nesse intervalo, o painel devolvia "Agendado". Agora o status só é gravado se for alterado no formulário.
- O painel recarrega os dados ao voltar à aba depois de 2 minutos, para mostrar resultados lançados pelos técnicos.

## Menu lateral sem rolagem — 2026-11-10

- O menu lateral cabe inteiro na tela, sem barra de rolagem: espaços e alturas acompanham a altura da janela; em telas baixas a marca sai e, nas muito baixas, os títulos dos grupos viram linhas.
- Chatbot Feeder entrou em Operação (o grupo "Assistente" tinha um item só).
- Configurações virou o ícone de engrenagem no rodapé do menu, ao lado de Sair.

## Sessão encerrada com o painel aberto — 2026-11-10

- Corrigido: ao sair no Manager App com a mesma conta, o Supabase encerra todas as sessões dela. O Huddle continuava aberto sem sessão e as gravações iam como anônimas e eram descartadas ("Não foi possível salvar todas as alterações: Nenhum registro foi gravado").
- "Sair" no Huddle e no Manager App passa a encerrar só o aparelho em uso; antes derrubava a conta em todos os aparelhos (celulares dos técnicos e painéis abertos).
- Agora o painel e a Área do atleta percebem a sessão encerrada (ao voltar para a aba e antes de cada gravação) e levam ao login com o aviso "Sua sessão terminou".

## Exceções de treino — 2026-11-09

- Agenda mostra o treino efetivo de cada dia: horário alterado, reposição ("reposição de 06/11"), treino extra e o substituto que conduz. Cancelado aparece com o motivo.
- "Sinalizar sem treino" pede o motivo (quadra indisponível, clima, feriado ou evento, outro) e vale até 7 dias depois da data. Cancelamento em cima da hora deixa a reposição pendente até o técnico remarcar ou estender os próximos treinos pelo Manager App.
- Visão geral: nova tarefa "Reposições pendentes", com a lista e o botão "Dispensar" (administração e coordenação).
- Folha dos técnicos: treinos vindos do app mostram "substituto (titular: …)", "reposição de dd/mm", "+N min" ou "horário alterado". As horas do substituto vão para ele; o treino cancelado não é pago e a reposição é.
- Área do atleta: próximos treinos com horário alterado e reposições; cancelados aparecem riscados, com o motivo.
- Banco (migração 048): grade + exceções por data numa regra única para app, Huddle, lembretes de chamada e Área do atleta; chamada única por equipe e dia, editável pelo titular e pelo substituto.

## Barra superior mais limpa — 2026-11-09

- Busca em destaque no centro ("Buscar atleta, responsável ou equipe", Ctrl K). À direita, três controles do mesmo tamanho: avisos (sino com o número de pendências), ajuda da página e o avatar da conta.
- O menu do avatar reúne o que é raro: "Visualizar como" (só administradores), tema escuro (interruptor) e Sair.
- No celular, a busca vira ícone e os quatro controles ficam iguais.

## Huddle mais fácil de usar — 2026-11-09

- Visão geral focada em ação: "O que fazer agora" reúne numa lista só, do mais urgente ao menos urgente, testes sem resultado, atletas em risco de evasão, relatórios do Tecnofit atrasados, aprovados sem cadastro, inserções no Tecnofit, fechamento da folha e pendências de cadastro. Cada tarefa abre a lista já filtrada.
- Ao lado: treinos de hoje, próximos testes e competições dos próximos 30 dias. Agenda da semana, atendimento e conversão, projeção de atletas e financeiro ficam em abas, um de cada vez (a página tinha mais de 4.000 px de rolagem).
- Busca global (Ctrl K ou /) em qualquer tela: atletas, responsáveis, telefones, agendamentos, equipes, páginas e atalhos ("Novo agendamento", "Novo atleta").
- Atletas e Agendamentos abrem em "Ativos", mostram 50 por vez com "Mostrar mais" e ordenam pelas colunas. Em Atletas, os indicadores Cadastrados, Ativos e Inativos filtram a lista. O título da página passou a ser "Atletas", como no menu.
- Gráficos dos indicadores somem quando não houve movimento no período (o vermelho de "Cancelados: 0" parecia alerta).
- Financeiro avisa no topo quando a última importação do Tecnofit tem mais de 10 dias, com o botão para importar.
- Celular: a barra superior mostra só ícones (busca, avisos, ajuda e tema) e as tarefas da Visão geral viram cartões.

## Varredura técnica — 2026-11-09

- Mensalidades voltou ao menu (administração e financeiro). A migração 043 (Marketing) tinha recriado as permissões sem a página, e o banco negava mensalidades, cobranças e regras de cobrança a todos. Migração 047.
- Área do atleta: a lista de atletas da conta volta a seguir a regra de vínculo (adulto com a própria conta, menor pelo responsável).
- Nomes com espaços sobrando (" Giovanna…", "Amanda Pereira ") eram listados fora da ordem e atrapalhavam a comparação de nomes. Novos cadastros e agendamentos chegam normalizados e os atletas atuais foram corrigidos.
- Leitura dos dados com ordem fixa: a paginação de 500 em 500 podia repetir ou pular linhas (presenças passam de 4 mil).
- Biblioteca do Supabase em versão fixa (2.119.0) no painel, no login e na Área do atleta.
- Chatbot Feeder: saiu o botão "Atualizar quadro agora" e o indicador fixo "Sincronização: Pendente", que não faziam nada. As instruções do assistente ficam só para consulta (são alteradas no Apps Script).
- Celular: em Agendamentos, equipe e núcleo deixam de aparecer colados ("Equipe ArmstrongNúcleo PUC").

## Folha dos técnicos: fechamento guiado — 2026-11-09

- A página abre no mês a fechar (o anterior, enquanto houver técnico sem pagamento) e mostra a situação do mês: total, quanto já foi pago, quanto falta e os 3 passos (revisar, pagar, pago) com contagens.
- Lista de técnicos na ordem do próximo passo, com um único botão por técnico: "Revisar lançamentos", "Pagar R$ X" ou "Ver detalhes". Técnicos sem treinos no mês ficam recolhidos.
- Treinos com chamada ou confirmados no Manager App entram sozinhos na revisão (acabou o botão "Lançar X treinos").
- Revisão em lote: tudo vem marcado para aprovar; desmarcar reprova. Um botão grava tudo ("Aprovar 29 e reprovar 1"). Cada treino mostra se teve chamada e quantos presentes. Diárias sem valor definido ficam aguardando, com atalho para definir.
- Pagamento em tela própria: valor, chave PIX com botão de copiar (ou campo para cadastrar) e "Já fiz o PIX · registrar". A saída "Folha técnica" continua indo para o Financeiro.
- "Valores e PIX": hora-aula, diária e chave PIX de todos os técnicos numa tela só (antes não havia onde cadastrar a chave PIX).
- "Lançar diária ou extra" lançado pela administração já entra aprovado.
- Migração 046: lançamento reprovado não bloqueia mais o pagamento; diária de competição só é aprovada com valor definido; mensagens de erro em português; "Meu mês" do técnico no Manager App não soma reprovados.

## Competições na agenda — 2026-11-03

- Visão geral: competições previstas (cadastradas no Manager App) aparecem no topo de cada dia da agenda da semana, com a caixa "Competições" para mostrar ou esconder. Clique abre equipe, data e hora, adversário, fase e local.
- Nova seção **Próximos eventos** na Visão geral: as próximas competições com data em destaque, tipo e contagem regressiva.
- Planejamento (marketing): competições no calendário mensal, com caixa para mostrar ou esconder. Da competição dá para planejar o post de divulgação (3 dias antes), o post de resultado (dia seguinte) ou criar a peça "Dia de jogo" já preenchida.
- Métricas de atendimento: ícones centralizados e títulos sem sobreposição do (i).
- Migração 045: função `v2_marketing_competitions` (só leitura: competição, equipe, data, local e adversário) para o perfil Marketing, que não lê equipes nem competições diretamente.

## Marketing · Estúdio v2 — 2026-11-02

- Logos oficiais do kit nas peças: assinatura azul, branca, vermelha e cinza, selo azul, selo contorno e selo contorno com foguete. Por padrão a assinatura é escolhida pelo fundo (branca em fundo escuro, azul em fundo claro).
- Editor refeito em tela cheia: biblioteca à esquerda (Layouts, Texto, Fotos, Marca, Elementos, Pincel, IA, Camadas), arte no centro, propriedades do que está selecionado à direita e lâminas no rodapé.
- Edição direta na arte: clicar seleciona, arrastar move com encaixe nas margens, no centro e nos outros elementos, alças redimensionam (no texto, o canto muda o tamanho da letra), alça de baixo gira e dois cliques escrevem no texto. Barra rápida sobre a seleção (duplicar, frente, trás, travar, excluir).
- Desfazer e refazer em tudo (Ctrl+Z / Ctrl+Shift+Z), copiar e colar entre lâminas, duplicar (Ctrl+D), setas para ajuste fino, Ctrl+roda para zoom e Ctrl+S para salvar.
- Fotos: arraste do computador direto em cima da arte ou de um espaço de foto; as fotos da peça ficam numa galeria para reaproveitar. Espaço de foto vazio aparece só no editor, nunca no PNG.
- Camadas com reordenação por arrastar, travar e ocultar; elementos renomeáveis. Biblioteca com textos prontos no estilo da marca (título, subtítulo, etiqueta, número gigante, texto vazado), formas (faixa, degradê sobre foto, moldura, foto redonda) e pinceladas.
- Nova peça: galeria com formato, busca e filtro por tipo de post; um clique abre o editor. Atalhos "Comece rápido" na tela do Estúdio e calculadora de custo recolhível.
- Layouts redesenhados: tipografia grande, degradê azul sobre a foto, pinceladas sangrando para fora, palavra vazada de fundo e hierarquia mais clara. Trocar de layout guarda a foto e os textos mesmo quando o novo layout não tem o campo.
- Carrossel com fundo contínuo (pincelada, foto, linha, respingos ou granulado atravessando as lâminas), que pode ficar atrás ou na frente dos elementos; lâminas reordenáveis por arrastar.
- Tratamento de foto com duotone usando só as cores da paleta (azul, vermelho, branco, cinza), além de contraste, brilho, escurecimento e enquadramento.
- Pincéis do Apollo Brushes.abr: pincelada seca, riscado, hachura, respingo e granulado. A pressão controla opacidade e tamanho de cada toque, então a textura aparece com toque leve. Pincel livre lê a pressão real da mesa digitalizadora (Wacom); com mouse a pressão é simulada.
- Portfólio de 34 layouts em 6 grupos (chamadas e anúncios, jogos, pessoas, comunidade e institucional, carrossel, stories), mais "Em branco".
- Migração 044: `marketing_layouts` (layouts próprios) e `marketing_pieces.meta` (fundo contínuo do carrossel e galeria de fotos da peça), com a mesma trava de edição da peça em aprovação.

## Marketing — 2026-11-01

- Novo perfil **Marketing** (só vê Planejamento e Estúdio de peças) e as páginas **Planejamento** (calendário mensal de posts e campanhas com orçamento de IA) e **Estúdio de peças**.
- Estúdio: templates HTML com a marca da Apollo (Infield Block nos títulos, Gridnik nos textos; azul #0f1332, vermelho #ee4036), formatos feed 4:5, stories/reels 9:16, quadrado 1:1 e carrossel; edição por elemento (texto, cor, tamanho, mostrar/ocultar, foto) e exportação em PNG sem Photoshop/Illustrator.
- IA (Gemini, pela Edge Function `marketing-ai`): textos, imagens, revisão da arte e vídeo curto. A IA nunca desenha texto, logo ou layout.
- Calculadora de custo: estimativa antes de gerar (tokens, imagem, vídeo) e custo real registrado por peça e campanha; preços editáveis pela administração.
- Aprovação: peça finalizada fica bloqueada e os administradores são avisados; só o administrador aprova ou reprova (regra no banco).
- Migração 043; Edge Function `v2-invite-user` aceita o perfil Marketing.

## v2.9.7 — 2026-10-06

- Pagamentos: horas atribuídas a quem conduziu o treino (substituto informado no Manager App); diárias de competição lançadas pelo técnico aparecem como "Lançado pelo técnico no app" e podem ser aprovadas ou reprovadas. Reprovados ficam fora dos totais.
- Migração 026: training_logs.conducted_by, hora-aula base de R$ 30, status 'rejected', funções manager_coach_directory, manager_add_competition_day e manager_pay_forecast.

## v2.9.6 — 2026-10-06

- Novo favicon e ícone (Apollo Huddle): A da Apollo em selo sobre gradiente azul-marinho, em SVG, PNG 32 px e apple-touch-icon.

## Supabase — 2026-10-05

- Migração 024 e função call-reminder: treino sem chamada 24 h depois do fim vira tarefa de prioridade alta, atribuída pela administração a cada técnico da equipe, com notificação. A tarefa é concluída automaticamente quando a chamada é salva. Só considera treinos que terminaram entre 24 h e 48 h atrás; cancelados no Huddle não geram tarefa.

## v2.9.5 — 2026-10-05

- Botões e links de WhatsApp no verde oficial (#25D366) e símbolo do WhatsApp preenchido.

## v2.9.4 — 2026-10-05

- Área do atleta: o aviso de ausência pede o motivo (opcional); o técnico vê a falta já justificada na chamada do Manager App.
- Migração 023: função v2_my_month ("Meu mês" do técnico no Manager App), registro de lembretes de chamada e agendamento (pg_cron + pg_net) da Edge Function call-reminder, que avisa os técnicos 30 minutos após o treino sem chamada.

## v2.9.3 — 2026-10-05

- Pagamentos de técnicos: treinos registrados no Manager App (chamada ou "confirmar treino") e ainda sem lançamento aparecem num aviso com o botão "Lançar N treino(s)". Um lançamento por técnico, equipe e dia; sem duração gravada, usa a grade da equipe. Entram pendentes de aprovação.

## v2.9.2 — 2026-10-05 (publicado)

- "Convidar usuário" e o convite da Área do atleta voltam a funcionar: a função v2-invite-user foi publicada e passa a criar o acesso já confirmado (sem depender de e-mail). A pessoa entra com Google usando o e-mail cadastrado.
- Contas existentes são reaproveitadas sem sobrescrever o perfil; mensagens de erro em português.

## v2.9.1 — 2026-10-01

- Corrige o resumo financeiro: o fundo escuro do destaque cobria a página inteira e escondia o valor "A vencer".
- Ícones dos indicadores à esquerda do texto.
- Agenda de domingo a sábado.
- Pacotes mostram em gráfico quem está fora dos pacotes: sem plano registrado, pacote de outra equipe ou nome fora do catálogo, com os planos mais comuns.
- Fluxo de caixa visual: total com variação sobre o mês anterior, composição por forma de pagamento e gráfico de barras mensal.

## v2.9 — 2026-09-30

- Visão geral começa por um bloco de **Pendências** (testes sem resultado, responsável a confirmar, atrasos sem vínculo, planos fora do catálogo, atletas sem contato, equipes sem técnico), cada uma levando à lista já filtrada.
- Resumo financeiro da visão geral simplificado: recebido líquido em destaque, atrasos e valores a vencer, mês de referência e data da importação. Perfis sem acesso financeiro veem indicadores operacionais.
- Núcleos com cores próprias e consistentes em etiquetas, agenda e cartões, nos temas claro e escuro.
- Agenda com horário ajustado aos treinos da semana, no máximo três colunas por horário com "+N", resumo do dia e lista no celular ou em semanas com poucos treinos.
- Agendamentos: resultado do teste em um clique (Compareceu, Faltou, Aprovado, Matriculado, Cancelado), seleção em lote para mudar status ou arquivar, aviso de filtro ativo e WhatsApp discreto.
- Agendamentos e atletas viram cartões no celular; nomes em caixa alta ou minúscula são exibidos corretamente.
- Alertas de mensalidade: filtros Sem vínculo/Com contato, sugestões de atleta por nome e vínculo em lote dos nomes idênticos. Itens do Tecnofit aparecem resumidos.
- Financeiro: composição bruto/taxas sem repetir o total, gráfico com uma série por vez, menos jargão.
- Contadores do menu neutros, vermelhos apenas com atraso acima de 60 dias.
- Núcleos vazios oferecem "Criar equipe aqui"; pacotes explicam atletas fora do catálogo; fluxo do Chatbot Feeder recolhível; pagamentos sem lançamentos indicam o próximo passo; configurações destacam "Você" e resumem permissões em texto.
- Contraste do botão principal e do WhatsApp ajustado para leitura (WCAG AA).

## v2.8 — 2026-09-30

- Coleta de primeira resposta do assistente, tempo até gravar novo agendamento, encaminhamento humano e satisfação opcional no chatbot.
- Visão geral exibe médias, CSAT e tamanhos de amostra reais dos últimos 30 dias; sem reconstruir horários do histórico antigo.
- Fila de atendimento humano permite abrir WhatsApp e registrar explicitamente a primeira resposta enviada.
- Migração 022 isola telemetria, usa horários do servidor e restringe gravação automática ao Apps Script.

## v2.7 — 2026-09-30

- Ícones dos indicadores alinhados à esquerda e coloridos por significado; cartões de equipes com acento lateral e sem linha inferior.
- Agenda distingue dias fechados para novos testes de treinos realmente cancelados. Técnicos de equipes vinculadas podem sinalizar e restaurar treinos.
- Alertas de mensalidades oferecem WhatsApp quando o código Tecnofit está vinculado ao atleta. Para menores, é obrigatório o contato do responsável. Atendimento recebe uma lista restrita sem valores.
- Cobertura dos relatórios separa meses completos (verde), parciais (amarelo) e não importados. O período de exportação deve ser informado explicitamente.

## v2.6.1 — 2026-09-30

- Corrige o carregamento de arquivos antigos no navegador após a publicação da v2.6.

## v2.6 — 2026-09-30

- Interface mais leve nas páginas operacionais, indicadores com ícones à esquerda e explicações acessíveis pelo botão de informação.
- Resumo financeiro visual com composição bruto/taxas/líquido, evolução mensal sem preencher meses não importados, faixas de atraso e detalhes de conciliação sob demanda.
- Cobertura das importações apresentada por mês; instruções de exportação recolhíveis.
- Orientação contextual por página no cabeçalho e prévia dos perfis de acesso para administradores, em modo somente leitura.
- Indicadores de atendimento calculáveis substituem cartões sem eventos disponíveis; métricas que dependem de instrumentação são identificadas.
- Agendamentos de menores com nomes duplicados são sinalizados; novos salvamentos exigem responsável diferente do atleta.

## v2.5 — 2026-09-30

- Skeletons responsivos no carregamento inicial do Painel de Gestão e da Área do Atleta, sem exibir dados antes da autorização.
- O Painel de Gestão aguarda também os dados financeiros antes de mostrar o conteúdo para perfis com permissão.
- Botão Google passa a informar “Validando acesso...” durante o início do login.

## v2.4 — 2026-09-30

- Transição de acesso autorizado: estrelas saem da tela com aceleração suave; brilho vermelho e conteúdo se dissipam antes da navegação.
- Contas sem permissão recebem um fundo vermelho mais intenso, mantendo a orientação para solicitar acesso.
- Movimento reduzido respeitado com navegação imediata.

## v2.3 — 2026-09-30

- Área de menor brilho estelar atrás da marca, do título e do botão de acesso.
- Ícone Google oficial e feedback de carregamento com prevenção de cliques repetidos.
- Layout com rolagem em telas baixas e orientação mais clara para contas sem acesso.

## v2.2.2 — 2026-09-30

- Divisória horizontal reduzida à metade e subtítulo Sistema Integrado de Gestão ampliado.

## v2.2.1 — 2026-09-30

- Logo Apollo centralizada no topo e identidade Huddle centralizada na tela.
- Divisória horizontal entre Huddle e Sistema Integrado de Gestão; botão Google próximo de dois terços da altura.

## v2.2 — 2026-09-30

- Fonte Chakra Petch com peso mais leve na identidade Huddle e subtítulo em uma linha fora de celulares.
- Fundo espacial em toda a tela, com camadas de estrelas em órbita do centro inferior.
- Estrelas atraídas pelo mouse, diminuindo até desaparecerem ao se aproximar do cursor.

## v2.1 — 2026-09-30

- Identidade Huddle no centro do login e logo Apollo menor no topo.
- Nebulosa vermelha animada e estrelas interativas com resposta suave ao mouse.
- Animações pausadas em abas ocultas e apresentação estática com movimento reduzido.

O número da versão exibido na tela de login é definido em `js/version.js`. A cada mudança relevante publicada, atualize esse arquivo e registre aqui a data e as alterações. Use o próximo número menor para novas funcionalidades e o terceiro número para correções após uma versão publicada.

## v2.0.2 — 2026-09-30

- Remoção da moldura externa do botão Google e redução da largura do botão.
- Brilho vermelho de fundo maior e deslocado para a direita.

## v2.0.1 — 2026-09-30

- Alinhamento da marca Apollo + SIG à esquerda, com maior espaçamento entre as letras.
- Fundo azul com brilho vermelho difuso na base e área de login branca.

## v2.0 — 2026-09-30

- Login Google para contas autorizadas no Supabase, com encaminhamento conforme o perfil.
- Tela de login com identidade “Sistema Integrado de Gestão”, marca Apollo + SIG e versão no rodapé.
- Painel de Gestão e Área do atleta publicados em endereço separado da v1.
