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

  function stars(item) {
    return `<fieldset class="pe-item" data-key="${item.key}"><legend>${esc(item.title)}</legend><p class="pe-ask">${esc(item.ask)}</p>
      <div class="pe-scale" role="radiogroup" aria-label="${esc(item.title)}, de 0 a 5">${[0, 1, 2, 3, 4, 5].map(n =>
        `<label class="pe-n"><input type="radio" name="pe-${item.key}" value="${n}" ${EV.scores[item.key] === n ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>
      <div class="pe-anchor"><small>0 · ${esc(item.low)}</small><small>3 · ${esc(item.mid)}</small><small>5 · ${esc(item.high)}</small></div></fieldset>`;
  }

  function openForm() {
    document.getElementById('evalReminder')?.close();
    const list = pending(), cur = list[0];
    const dlg = portal$('#dlg');
    if (!cur) { dlg.close?.(); return; }
    EV.scores = {};
    const coaches = (cur.coaches || []).join(' e ');
    dlg.innerHTML = `<form id="peForm" novalidate>
      <div class="d-head"><div><h2 id="dlgTitle">Avaliação Mensal</h2><p>${esc(cur.team_name)}${coaches ? ` · ${esc(coaches)}` : ''}${(EV.data.items || []).length > 1 ? ` · avaliando por ${esc(cur.athlete_name.split(' ')[0])}` : ''}</p></div></div>
      <div class="d-body">
        <p class="pe-intro">${esc(left(EV.data.days_left)).replace(/^./, c => c.toUpperCase())} para responder (até ${esc(dayMonth(EV.data.closes_on))}). De 0 a 5, sem identificar o autor para o técnico.</p>
        ${ITEMS.map(stars).join('')}
        <div class="field"><label for="peComment">Quer deixar um comentário? <small>(opcional)</small></label>
          <textarea class="input" id="peComment" rows="3" maxlength="600" placeholder="O que está funcionando e o que pode melhorar"></textarea></div>
        <div class="err" id="peErr" role="alert"></div></div>
      <div class="d-foot"><button class="btn" type="button" data-pe="later-form">Responder depois</button><button class="btn primary" type="submit" id="peSend">Enviar avaliação</button></div></form>`;
    dlg.showModal();
    portal$('#peForm').addEventListener('submit', e => { e.preventDefault(); submit(cur); });
  }

  async function submit(cur) {
    const err = portal$('#peErr'), btn = portal$('#peSend'), val = k => { const r = document.querySelector(`input[name="pe-${k}"]:checked`); return r ? Number(r.value) : null; };
    const [p, q, c] = [val('prof'), val('quality'), val('comm')];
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
    if (a === 'later') return document.getElementById('evalReminder')?.close();
    if (a === 'later-form' || a === 'close') { portal$('#dlg').close(); if (PORTAL.tab === 'home') portalRender(); }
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
