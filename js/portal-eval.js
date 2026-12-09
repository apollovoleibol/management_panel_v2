/* Área do Atleta · Avaliação Mensal da equipe (migração 085).
   Abre no dia configurado no Huddle (padrão: 20) e fecha ao fim do último dia do mês, no servidor.
   Enquanto houver avaliação sem resposta, cada acesso mostra um aviso flutuante com os dias que faltam.
   Três itens de 0 a 5 e um comentário opcional; um envio por atleta e por mês. Texto sempre escapado. */
(function () {
  'use strict';
  const EV = { data: null, loading: false, failed: false, reminded: false, step: 0, scores: {} };
  const esc = v => portalEsc(v);
  const ITEMS = [
    { key: 'prof', title: 'Profissionalismo', ask: 'O técnico chega no horário, vem preparado e trata todos com respeito?',
      low: 'Quase nunca', mid: 'Na maioria das vezes', high: 'Sempre' },
    { key: 'quality', title: 'Qualidade do treino', ask: 'Os treinos são organizados, têm objetivo claro e fazem o atleta evoluir?',
      low: 'Sem organização', mid: 'Bons, com pontos a melhorar', high: 'Excelentes' },
    { key: 'comm', title: 'Comunicação e relacionamento', ask: 'O técnico explica com clareza, ouve o atleta e responde dúvidas e recados?',
      low: 'Comunica mal', mid: 'Comunica bem, às vezes demora', high: 'Claro, próximo e disponível' }
  ];
  const left = d => d <= 0 ? 'hoje é o último dia' : d === 1 ? 'falta 1 dia' : `faltam ${d} dias`;
  const dayMonth = iso => { const [y, m, d] = String(iso).split('-'); return `${d}/${m}`; };
  const pending = () => (EV.data?.open ? (EV.data.items || []).filter(i => !i.done) : []);

  async function load() {
    if (EV.loading || typeof financeDbClient !== 'function') return;
    EV.loading = true;
    try {
      const { data, error } = await financeDbClient().rpc('my_eval_status');
      if (error) throw error;
      EV.data = data; EV.failed = false;
    } catch (e) { EV.failed = true; console.warn('Avaliação Mensal indisponível', e?.message || e); }
    finally { EV.loading = false; }
  }

  // Cartão na Início, enquanto houver o que avaliar
  function section() {
    const list = pending();
    if (!list.length) return '';
    return `<section class="panel panel-pad portal-attention is-warn pe-card" aria-live="polite"><h2>Avaliação Mensal aberta</h2>
      <p>${esc(left(EV.data.days_left))[0].toUpperCase() + esc(left(EV.data.days_left)).slice(1)} para avaliar ${list.length === 1 ? 'a equipe' : 'as equipes'}. Leva 1 minuto.</p>
      <button class="btn primary" type="button" data-pe="start">Avaliar agora</button></section>`;
  }

  // Aviso flutuante: a cada acesso, até responder
  function remind() {
    const list = pending();
    if (!list.length || EV.reminded) return;
    EV.reminded = true;
    const dlg = document.createElement('dialog');
    dlg.id = 'evalReminder'; dlg.className = 'sm pe-remind'; dlg.setAttribute('aria-labelledby', 'peRemindTitle');
    const teams = [...new Set(list.map(i => i.team_name))];
    dlg.innerHTML = `<div class="d-body pe-remind-body">
      <div class="pe-clock" aria-hidden="true"><b>${EV.data.days_left <= 0 ? '!' : EV.data.days_left}</b><span>${EV.data.days_left === 1 ? 'dia' : EV.data.days_left <= 0 ? 'hoje' : 'dias'}</span></div>
      <h2 id="peRemindTitle">Avalie ${teams.length === 1 ? 'a equipe ' + esc(teams[0]) : 'as equipes'} agora</h2>
      <p>A Avaliação Mensal fecha no dia ${esc(dayMonth(EV.data.closes_on))} (${esc(left(EV.data.days_left))}). Seu retorno ajuda a Apollo a reconhecer os técnicos que fazem a diferença.</p>
      <div class="pe-remind-act"><button class="btn primary" type="button" data-pe="start">Avaliar agora</button><button class="btn ghost" type="button" data-pe="later">Depois</button></div></div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }

  function stars(item, i) {
    return `<fieldset class="pe-item pe-step" data-step="${i}" data-key="${item.key}"${i ? ' hidden' : ''}><legend tabindex="-1">${esc(item.title)}</legend><p class="pe-ask">${esc(item.ask)}</p>
      <div class="pe-scale" role="radiogroup" aria-label="${esc(item.title)}, de 0 a 5">${[0, 1, 2, 3, 4, 5].map(n =>
        `<label class="pe-n"><input type="radio" name="pe-${item.key}" value="${n}" ${EV.scores[item.key] === n ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>
      <div class="pe-anchor"><small>0 · ${esc(item.low)}</small><small>3 · ${esc(item.mid)}</small><small>5 · ${esc(item.high)}</small></div></fieldset>`;
  }

  // Avaliação em etapas: uma pergunta por vez, com marcador de progresso. As três notas são obrigatórias
  // (Avançar e Enviar só liberam com resposta); o comentário, na última etapa, é opcional.
  const TOTAL = ITEMS.length + 1;
  const answered = key => EV.scores[key] !== undefined;
  const allAnswered = () => ITEMS.every(i => answered(i.key));
  function summary() {
    return ITEMS.map((it, i) => `<button type="button" class="pe-sum-row" data-pe-go="${i}"><span>${esc(it.title)}</span><b>${answered(it.key) ? EV.scores[it.key] : '—'}</b><small>Alterar</small></button>`).join('');
  }
  function paint(focus = true) {
    const form = portal$('#peForm'); if (!form) return;
    const step = EV.step, last = step === TOTAL - 1, key = ITEMS[step]?.key;
    form.querySelectorAll('.pe-step').forEach(el => {
      const on = Number(el.dataset.step) === step;
      if (on && el.hidden) { el.hidden = false; el.classList.remove('pe-in-back', 'pe-in'); void el.offsetWidth; el.classList.add(EV.dir < 0 ? 'pe-in-back' : 'pe-in'); }
      else if (!on) el.hidden = true;
    });
    form.querySelectorAll('.pe-bar i').forEach((el, i) => { el.classList.toggle('on', i <= step); el.classList.toggle('done', i < ITEMS.length && answered(ITEMS[i].key)); });
    portal$('#peCount').textContent = `Etapa ${step + 1} de ${TOTAL}`;
    portal$('#peBar').setAttribute('aria-valuenow', String(step + 1));
    if (last) portal$('#peSummary').innerHTML = summary();
    const back = portal$('#peBack'), next = portal$('#peNext'), send = portal$('#peSend');
    back.textContent = step ? 'Voltar' : 'Responder depois';
    back.dataset.pe = step ? 'back' : 'later-form';
    next.hidden = last; send.hidden = !last;
    next.disabled = !last && !answered(key);
    send.disabled = !allAnswered();
    portal$('#peHint').textContent = last ? (allAnswered() ? '' : 'Dê uma nota nos três itens para enviar.') : (answered(key) ? '' : 'Escolha uma nota de 0 a 5 para avançar.');
    if (focus) form.querySelector(`.pe-step[data-step="${step}"] legend, .pe-step[data-step="${step}"] h3`)?.focus({ preventScroll: true });
  }
  function go(step) { EV.dir = step < EV.step ? -1 : 1; EV.step = Math.max(0, Math.min(TOTAL - 1, step)); portal$('#peErr').textContent = ''; paint(); portal$('#dlg .d-body')?.scrollTo?.(0, 0); }

  function openForm() {
    document.getElementById('evalReminder')?.close();
    const list = pending(), cur = list[0];
    const dlg = portal$('#dlg');
    if (!cur) { dlg.close?.(); return; }
    EV.scores = {}; EV.step = 0; EV.dir = 1;
    const coaches = (cur.coaches || []).join(' e ');
    dlg.innerHTML = `<form id="peForm" class="pe-form" novalidate>
      <div class="d-head"><div><h2 id="dlgTitle">Avaliação Mensal</h2><p>${esc(cur.team_name)}${coaches ? ` · ${esc(coaches)}` : ''}${(EV.data.items || []).length > 1 ? ` · avaliando por ${esc(cur.athlete_name.split(' ')[0])}` : ''}</p></div></div>
      <div class="pe-progress"><div class="pe-bar" id="peBar" role="progressbar" aria-label="Progresso da avaliação" aria-valuemin="1" aria-valuemax="${TOTAL}" aria-valuenow="1">${Array.from({ length: TOTAL }, () => '<i></i>').join('')}</div>
        <p><span id="peCount" aria-live="polite"></span><span>${esc(left(EV.data.days_left)).replace(/^./, c => c.toUpperCase())} · até ${esc(dayMonth(EV.data.closes_on))}</span></p></div>
      <div class="d-body">
        ${ITEMS.map(stars).join('')}
        <section class="pe-step pe-final" data-step="${ITEMS.length}" hidden><h3 tabindex="-1">Quase lá</h3><p class="pe-ask">Confira suas notas. De 0 a 5, sem identificar o autor para o técnico.</p>
          <div class="pe-summary" id="peSummary"></div>
          <div class="field"><label for="peComment">Quer deixar um comentário? <small>(opcional)</small></label>
          <textarea class="input" id="peComment" rows="3" maxlength="600" placeholder="O que está funcionando e o que pode melhorar"></textarea></div></section>
        <p class="pe-hint" id="peHint" aria-live="polite"></p>
        <div class="err" id="peErr" role="alert"></div></div>
      <div class="d-foot pe-foot"><button class="btn" type="button" id="peBack" data-pe="later-form">Responder depois</button><button class="btn primary" type="button" id="peNext" data-pe="next" disabled>Avançar</button><button class="btn primary" type="submit" id="peSend" hidden disabled>Enviar avaliação</button></div></form>`;
    dlg.showModal();
    const form = portal$('#peForm');
    form.addEventListener('submit', e => { e.preventDefault(); if (allAnswered()) submit(cur); });
    form.addEventListener('change', e => {
      const m = /^pe-(\w+)$/.exec(e.target.name || ''); if (!m) return;
      const first = !answered(m[1]); EV.scores[m[1]] = Number(e.target.value); paint(false);
      // Primeira resposta da etapa: avança sozinho depois de mostrar a escolha
      if (first && EV.step < ITEMS.length) { const target = () => allAnswered() ? TOTAL - 1 : EV.step + 1; clearTimeout(go.t); const at = EV.step; go.t = setTimeout(() => { if (EV.step === at && portal$('#peForm')) go(target()); }, 420); }
    });
    form.addEventListener('click', e => {
      const t = e.target.closest('[data-pe-go]'); if (t) go(Number(t.dataset.peGo));
    });
    paint(false);
  }

  async function submit(cur) {
    const err = portal$('#peErr'), btn = portal$('#peSend');
    const [p, q, c] = ITEMS.map(i => EV.scores[i.key] ?? null);
    if (p === null || q === null || c === null) { err.textContent = 'Dê uma nota de 0 a 5 nos três itens.'; return; }
    btn.disabled = true; btn.textContent = 'Enviando…'; err.textContent = '';
    try {
      const { error } = await financeDbClient().rpc('eval_submit', { p_athlete: cur.athlete_id, p_prof: p, p_quality: q, p_comm: c, p_comment: portal$('#peComment').value.trim() || null });
      if (error) throw error;
    } catch (e) { btn.disabled = false; btn.textContent = 'Enviar avaliação'; err.textContent = e?.message || 'Não foi possível enviar. Tente de novo.'; return; }
    cur.done = true;
    if (pending().length) return openForm();
    portal$('#dlg').innerHTML = `<div class="d-body pe-thanks"><div class="pe-ok" aria-hidden="true">✓</div><h2 id="dlgTitle">Obrigado!</h2><p>Sua avaliação foi enviada. Ela ajuda a Apollo a melhorar a cada mês.</p></div>
      <div class="d-foot"><button class="btn primary" type="button" data-pe="close">Fechar</button></div>`;
    if (PORTAL.tab === 'home') portalRender();
  }

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-pe]');
    if (!el) return;
    const a = el.dataset.pe;
    if (a === 'start') return openForm();
    if (a === 'next') { if (answered(ITEMS[EV.step]?.key)) go(allAnswered() ? TOTAL - 1 : EV.step + 1); return; }
    if (a === 'back') { clearTimeout(go.t); return go(EV.step - 1); }
    if (a === 'later') return document.getElementById('evalReminder')?.close();
    if (a === 'later-form' || a === 'close') { clearTimeout(go.t); portal$('#dlg').close(); if (PORTAL.tab === 'home') portalRender(); }
  });

  // Chamado depois de o portal carregar: busca o estado e avisa
  async function start() { await load(); if (PORTAL.tab === 'home' || !PORTAL.tab) portalRender(); remind(); }

  // App aberto em segundo plano e retomado depois de um tempo: conta como novo acesso
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!hiddenAt || Date.now() - hiddenAt < 15 * 60 * 1000 || !EV.data) return;
    hiddenAt = 0; EV.reminded = false; await load(); if (PORTAL.tab === 'home') portalRender(); remind();
  });

  window.PortalEval = { section, start, load, _state: EV, _items: ITEMS };
})();
