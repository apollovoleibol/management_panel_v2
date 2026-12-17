/* Orientação contextual, sem alterar dados nem permissões. */
'use strict';
const GUIDE_PAGES = {
  overview: [
    ['O que fazer agora', 'Tudo o que pede ação, do mais urgente ao menos urgente. Clique numa tarefa para abrir a lista já filtrada.', '.ov-tasks'],
    ['Hoje', 'Treinos do dia, próximos testes e competições. Clique em um item para ver os detalhes.', '.ov-side'],
    ['Agenda e indicadores', 'Agenda da semana, atendimento e conversão, projeção de atletas e financeiro, um de cada vez. O ícone “i” explica cada número.', '.ov-insights-head'],
    ['Busca', 'Use Ctrl K (ou /) em qualquer tela para achar atleta, responsável, telefone, agendamento ou equipe.', '.cmdk-trigger']
  ],
  bookings: [
    ['Agendamentos', 'A lista reúne os testes das equipes permitidas ao seu perfil. Os próximos dois dias aparecem em destaque.', '.page-head'],
    ['Filtros', 'Pesquise por nome ou WhatsApp, filtre equipe e status e consulte os arquivados sem perder o histórico.', '.toolbar'],
    ['Detalhes', 'Abra uma linha para ver o teste. Quem tem permissão de edição pode corrigir dados e reagendar.', '#bkTable']
  ],
  athletes: [
    ['Atletas', 'Consulte os atletas e use busca e filtros para encontrar a equipe ou o cadastro desejado.', '.page-head'],
    ['Cadastro', 'Abra um atleta para ver os dados. O perfil com edição pode atualizar o cadastro; menores exigem responsável.', '.table-wrap']
  ],
  rematricula: [
    ['Rematrículas 2027', 'Acompanhe quem já renovou, quem está no meio do caminho e quem não vai continuar. Os indicadores filtram a lista.', '.page-head'],
    ['O que falta', 'A barra mostra o andamento geral. Abra o progresso por equipe ou toque em um item de “O que mais falta” para ver só quem precisa dele.', '.re-progress'],
    ['Lembrete e atestado', 'Use o WhatsApp para mandar o link do formulário com o que falta. O ícone de arquivo abre o atestado enviado. Abra a linha para ver detalhes ou registrar que o atleta não vai continuar.', '#reTable']
  ],
  teams: [
    ['Núcleos', 'Núcleos são locais de treino. Os números mostram equipes, atletas ativos e horários semanais.', '.ngrid'],
    ['Equipes', 'Filtre por núcleo ou nome. Abra uma equipe para revisar técnicos, horários, disponibilidade e dados usados pelo assistente.', '#teamGrid']
  ],
  packages: [
    ['Planos', 'Consulte as modalidades e condições associadas às equipes. Valores são visíveis apenas a perfis financeiros.', '.page-head'],
    ['Detalhes', 'Abra um plano para ver vínculos e condições. Ações de edição dependem da permissão da sua conta.', '.table-wrap, .grid']
  ],
  feeder: [
    ['Assistente (chatbot)', 'Veja quais dados de equipes e horários alimentam o assistente. A página distingue dados sincronizados de configurações ainda pendentes.', '.page-head'],
    ['Origem dos dados', 'Abra uma equipe para conferir o dado, sua origem e onde corrigi-lo.', '.fd-team, .tabs']
  ],
  payments: [
    ['Folha de pagamento', 'Feche o mês de cada pessoa (técnicos e Marketing) em 3 passos: revise os lançamentos, faça o PIX e registre o pagamento.', '.page-head'],
    ['Conferência', 'Confira o lançamento antes de aprovar. Marcar como pago registra um lançamento financeiro após a transferência externa.', '.table-wrap, .grid']
  ],
  finance: [
    ['Financeiro', 'Os números usam relatórios importados manualmente do Tecnofit. A data de cada importação informa até quando os dados estão atualizados.', '.page-head'],
    ['Resumo visual', 'Compare recebido bruto, taxas e líquido. O fluxo de caixa e o extrato podem ter escopos diferentes; diferenças pedem conferência.', '.fin-hero'],
    ['Tendência e atrasos', 'O gráfico compara meses importados; as barras de atraso agrupam mensalidades vencidas por tempo de atraso.', '.fin-visuals'],
    ['Relatórios', 'Use as abas para explorar recebimentos, alertas e movimentações. Em Importações, confira a cobertura antes de carregar outro período.', '.fin-tabs']
  ],
  settings: [
    ['Configurações', 'Administradores podem convidar usuários, definir perfis e escolher visualização ou edição em cada página.', '.page-head'],
    ['Permissões', 'Visualizar permite consultar; Editar inclui alteração. Páginas financeiras só podem ser concedidas a Administrador ou Financeiro.', '.tabs'],
    ['Área do atleta', 'Convide ou vincule responsáveis a atletas menores. Atletas adultos usam o próprio acesso.', '.tabs']
  ]
};
// O que cada página faz (antes, a frase embaixo do título). Vira o primeiro passo da ajuda, apontando o nome da página no topo.
const GUIDE_INTRO = {
  comunicados: 'Avisos escritos para atletas e responsáveis, com confirmação de leitura. Administração e coordenação enviam para todos, um núcleo ou uma equipe; o técnico, para as próprias equipes.',
  teams: 'Os núcleos são os locais de treino; cada equipe pertence a um núcleo. Estas informações alimentam a agenda, o cadastro de atletas e o assistente.',
  billing: 'Você cria a mensalidade; quem paga escolhe cartão, Pix Automático ou Pix mensal na Área do atleta.',
  uniformes: 'Abra um período de encomenda, acompanhe os pedidos e envie ao fornecedor a grade de tamanhos e a lista de quem pagou.',
  marketing: 'Calendário de posts e campanhas. Cada post pode ter uma peça criada no Estúdio; só peças aprovadas ficam prontas para publicar.',
  studio: 'Crie artes a partir de layouts editáveis com a marca da Apollo. A IA ajuda nos textos, nas imagens e na revisão; o custo aparece antes de cada geração.'
};
let guideIndex = 0, guidePage = '';
const guidePanel = document.getElementById('guidePanel');
const guideVisible = selector => [...document.querySelectorAll(selector)].some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
function guideSteps() {
  const all = GUIDE_PAGES[S.page] || [], head = all.find(([, , sel]) => sel === '.page-head');
  const intro = GUIDE_INTRO[S.page] || head?.[1];
  const label = PAGES.find(p => p.id === S.page)?.label || '';
  return [...(intro ? [[label, intro, '.topbar .crumbs']] : []), ...all.filter(([, , sel]) => sel !== '.page-head' && guideVisible(sel))];
}
function guideSync() {
  document.querySelectorAll('.guide-target').forEach(el => el.classList.remove('guide-target'));
  if (guidePanel.hidden) return;
  if (guidePage !== S.page) { guidePage = S.page; guideIndex = 0; }
  const steps = guideSteps();
  if (!steps.length) return guideClose();
  guideIndex = Math.min(guideIndex, steps.length - 1);
  const [title, description, selector] = steps[guideIndex];
  const target = [...document.querySelectorAll(selector)].find(el => el.getClientRects().length) || document.querySelector(selector);
  target.classList.add('guide-target');
  guidePanel.innerHTML = `<div class="guide-count">PASSO ${guideIndex + 1} DE ${steps.length} · ${esc(PAGES.find(p => p.id === S.page)?.label || '')}</div><h2>${esc(title)}</h2><p>${esc(description)}</p><div class="guide-actions"><button class="btn sm" data-guide="close">Fechar</button><button class="btn sm" data-guide="back" ${guideIndex ? '' : 'disabled'}>Anterior</button><button class="btn sm primary" data-guide="next">${guideIndex === steps.length - 1 ? 'Concluir' : 'Próximo'}</button></div>`;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function guideClose() {
  guidePanel.hidden = true;
  document.getElementById('guideBtn').setAttribute('aria-expanded', 'false');
  document.querySelectorAll('.guide-target').forEach(el => el.classList.remove('guide-target'));
  document.getElementById('guideBtn').focus();
}
document.getElementById('guideBtn').addEventListener('click', () => {
  if (!guidePanel.hidden) return guideClose();
  guideIndex = 0; guidePage = S.page; guidePanel.hidden = false;
  document.getElementById('guideBtn').setAttribute('aria-expanded', 'true');
  guideSync();
});
guidePanel.addEventListener('click', event => {
  const action = event.target.closest('[data-guide]')?.dataset.guide;
  if (action === 'close') return guideClose();
  if (action === 'back') guideIndex--;
  if (action === 'next') guideIndex++;
  if (guideIndex >= guideSteps().length) return guideClose();
  guideSync();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !guidePanel.hidden) guideClose(); });
