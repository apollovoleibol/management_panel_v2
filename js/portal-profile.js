/* Área do Atleta · Meus dados (migração 078).
   Contato, endereço, emergência e saúde mudam na hora; nome, nascimento e CPFs viram pedido de correção para a secretaria.
   Toda regra vale no servidor (my_profile_save): aqui só se monta o formulário e se mostra o que o servidor respondeu. */
'use strict';
(function () {
  const PP = { data: {}, loading: {}, error: {} };
  const esc = v => portalEsc(v);
  const fmtDate = v => portalDate(v);
  const digits = v => String(v || '').replace(/\D/g, '');
  // O banco guarda telefone só com números (migração 103); a tela mostra formatado
  const tel = v => { const d = digits(v); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : (v || ''); };
  const LABELS = { full_name: 'nome do(a) atleta', birth_date: 'data de nascimento', cpf: 'CPF do(a) atleta', parent_name: 'nome do(a) responsável', parent_cpf: 'CPF do(a) responsável' };
  const SECTIONS = { contato: 'Contato', endereco: 'Endereço', emergencia: 'Contato de emergência', saude: 'Ficha de saúde', identificacao: 'Correção de dados' };
  const STATUS = { aplicado: 'atualizado', pendente: 'aguardando a secretaria', aprovado: 'aprovado', recusado: 'não aprovado' };
  // Mesmas perguntas da rematrícula (js/rematricula.js), na mesma ordem e com as mesmas opções
  const QUESTIONS = [
    { id: 'q1', t: 'Possui alguma restrição à prática de atividade física?', type: 'yn', cond: 'Descreva a restrição' },
    { id: 'q2', t: 'Atualmente sente dor em alguma região do corpo?', type: 'yn', cond: 'Informe o local' },
    { id: 'q3', t: 'Já perdeu a consciência ou teve desequilíbrio por tontura ou desmaio?', type: 'yn0' },
    { id: 'q4', t: 'Possui algum tipo de desvio postural?', type: 'multi', excl: 'Não', opts: ['Não', 'Lordose cervical', 'Escoliose', 'Cifose dorsal', 'Lordose lombar'] },
    { id: 'q5', t: 'Possui alguma lesão óssea, articular ou muscular?', type: 'yn', cond: 'Descreva a lesão' },
    { id: 'q6', t: 'Já fez algum tipo de cirurgia?', type: 'yn', cond: 'Qual e quando?' },
    { id: 'q7', t: 'Possui alguma deficiência ou limitação física?', type: 'yn', cond: 'Descreva' },
    { id: 'q8', t: 'Pratica outra atividade física além dos treinos da Apollo?', type: 'yn', cond: 'Qual ou quais?' },
    { id: 'q9', t: 'Como considera a alimentação?', type: 'one', opts: ['Adequada', 'Regular', 'Inadequada'] },
    { id: 'q9_1', t: 'Quantas refeições faz por dia, em média?', type: 'num' },
    { id: 'q10', t: 'Tem histórico de algum destes quadros?', type: 'multi', excl: 'Não tenho histórico', opts: ['Sedentarismo', 'Doenças cardíacas', 'Não tenho histórico'] },
    { id: 'q11', t: 'Possui alguma doença de tratamento contínuo?', type: 'yn', cond: 'Qual ou quais?' },
    { id: 'q12', t: 'Já foi diagnosticado(a) ou tratado(a) por algum destes problemas?', type: 'multi', excl: 'Nunca tive nenhum desses problemas', opts: ['Doenças cardiovasculares', 'Hipertensão (pressão alta)', 'Colesterol ou triglicerídeos alto', 'Alteração na tireoide', 'Alteração circulatória ou vascular', 'Dores no peito', 'Diabetes', 'Epilepsia', 'Artrite/artrose', 'Hérnia de disco', 'Enfarto', 'Obesidade', 'Depressão', 'Ciatalgia', 'Fibromialgia', 'AVC', 'Câncer', 'Asma', 'Lombalgia', 'Varizes', 'Nunca tive nenhum desses problemas'] },
    { id: 'q13', t: 'Há histórico familiar de doenças coronarianas ou hipertensão?', type: 'multi', excl: 'Não tenho histórico familiar', opts: ['Pai', 'Mãe', 'Avô/avó', 'Irmão/irmã', 'Não tenho histórico familiar'] },
    { id: 'q14', t: 'Faz uso de medicamentos contínuos?', type: 'yn', cond: 'Qual ou quais medicamentos?' },
    { id: 'q15', t: 'Há alguma informação importante que não foi mencionada?', type: 'text', opt: true },
  ];

  // "Maria Lima (avó) - (41) 999990000" → partes (formato gravado pela rematrícula e por Meus dados)
  function parseEmergency(s) {
    const m = /^(.*?)\s*\(([^)]*)\)\s*-\s*(.+)$/.exec(String(s || '').trim());
    return m ? { name: m[1], relation: m[2], phone: m[3] } : { name: '', relation: '', phone: '' };
  }
  // Colunas da anamnese ("Sim: joelho", "Não", "Pai|Mãe") → respostas do formulário
  function parseHealth(an = {}) {
    const out = {};
    QUESTIONS.forEach(x => {
      const v = an[x.id];
      if (v == null || v === '') return;
      if (x.type === 'yn') { const m = /^(Sim|Não)(?::\s*(.*))?$/s.exec(v); if (m) { out[x.id + '_yn'] = m[1]; out[x.id + '_text'] = m[2] || ''; } }
      else if (x.type === 'multi') out[x.id] = String(v).split('|').filter(o => x.opts.includes(o));
      else out[x.id] = String(v);
    });
    return out;
  }

  async function load(id, force = false) {
    if (!id || PP.loading[id] || (PP.data[id] && !force)) return;
    PP.loading[id] = true;
    try {
      const { data, error } = await financeDbClient().rpc('my_profile', { p_athlete: id });
      if (error) throw error;
      PP.data[id] = data; delete PP.error[id];
    } catch (e) { PP.error[id] = /Could not find the function|PGRST202/i.test(e?.message || '') ? 'missing' : (e?.message || 'Falha ao carregar'); }
    finally { PP.loading[id] = false; if (['cad', 'home'].includes(PORTAL.tab) && PORTAL.selected === id) portalRender(); }
  }

  const row = (label, value, icon = '') => `<div class="stat-line${icon ? ' pp-line' : ''}"><span>${icon ? portalIcon(icon, 'pp-li') : ''}${label}</span><b>${value ? esc(value) : '<span class="muted">Não informado</span>'}</b></div>`;
  // Título de cada cartão com ícone (app Atleta Apollo)
  const head = (icon, title) => `<h2><span class="pp-ic" aria-hidden="true">${portalIcon(icon)}</span>${title}</h2>`;
  function historyHTML(p) {
    const list = (p.history || []).slice(0, 6);
    if (!list.length) return '';
    return `<section class="panel panel-pad mt"><div class="pp-head">${head('clock', 'Últimas alterações')}</div>${list.map(h => `<div class="stat-line"><span>${esc(SECTIONS[h.section] || h.section)}<br><small class="muted">${fmtDate(h.at)}${h.by ? ` · ${esc(h.by)}` : ''}${h.note ? ` · ${esc(h.note)}` : ''}</small></span>
      <b class="${h.status === 'recusado' ? 'pp-bad' : h.status === 'pendente' ? 'pp-wait' : ''}">${esc(STATUS[h.status] || h.status)}</b></div>`).join('')}</section>`;
  }

  // Aba Cadastro: os dados do atleta e do responsável, com o que pode mudar na hora
  function section(athlete) {
    const id = athlete.id, p = PP.data[id];
    if (PP.error[id] === 'missing') return '';
    if (PP.error[id]) return `<section class="panel panel-pad"><h2>Meus dados</h2><p class="muted">Não foi possível carregar agora.</p><button class="btn sm" data-pp="retry">Tentar de novo</button></section>`;
    if (!p) { load(id); return '<section class="panel panel-pad" aria-busy="true"><h2>Meus dados</h2><p class="muted">Carregando seus dados…</p></section>'; }
    const lock = p.busy, edit = (act, label) => lock ? '' : `<button class="btn sm" data-pp="${act}">${label}</button>`;
    const hasParent = !!String(p.parent_name || '').trim();
    const pend = p.pending ? `<div class="banner note mt"><span>Correção enviada em ${fmtDate(p.pending.created_at)}: ${esc(p.pending.fields.map(f => LABELS[f] || f).join(', '))}. A secretaria confere e responde aqui.</span></div>` : '';
    const em = parseEmergency(p.emergency_contact);
    return `${lock ? `<div class="banner warn"><span><b>Sua rematrícula 2027 está em andamento.</b> Os dados mudam por ela. Depois de concluir, você atualiza tudo por aqui.</span> <a class="btn sm primary" href="${APOLLO_SITE.panel}rematricula.html">Continuar rematrícula</a></div>` : ''}
      <div class="agrid"><div class="stack">
      <section class="panel panel-pad"><div class="pp-head">${head('id', `Dados ${p.minor ? 'do(a) atleta' : 'pessoais'}`)}${edit('identificacao', 'Pedir correção')}</div>
        ${row('Nome', p.full_name, 'athlete')}${row('Nascimento', p.birth_date ? fmtDate(p.birth_date) : '', 'calendar')}${row('CPF', p.cpf, 'id')}
        ${hasParent || p.minor ? `<h3 class="mt pp-sub">Responsável</h3>${row('Nome', p.parent_name, 'team')}${row('CPF', p.parent_cpf, 'id')}` : ''}
        <p class="hint">Nome, nascimento e CPF mudam com a conferência da secretaria.</p>${pend}</section>
      <section class="panel panel-pad mt"><div class="pp-head">${head('phone', 'Contato')}${edit('contato', 'Editar')}</div>
        ${row(p.minor ? 'WhatsApp do(a) atleta' : 'WhatsApp', tel(p.phone), 'phone')}${row(p.minor ? 'E-mail do(a) atleta' : 'E-mail', p.email, 'mail')}
        ${hasParent ? `${row('WhatsApp do(a) responsável', tel(p.parent_phone), 'phone')}${row('E-mail do(a) responsável', p.parent_email, 'mail')}` : ''}</section>
      <section class="panel panel-pad mt"><div class="pp-head">${head('pin', 'Endereço')}${edit('endereco', 'Atualizar')}</div><p class="pp-addr">${p.address ? esc(p.address) : '<span class="muted">Não informado</span>'}</p></section>
      </div><div class="stack">
      <section class="panel panel-pad"><div class="pp-head">${head('siren', 'Contato de emergência')}${edit('emergencia', 'Editar')}</div>
        ${p.emergency_contact ? `${row('Nome', em.name || p.emergency_contact, 'athlete')}${em.relation ? row('Parentesco', em.relation, 'team') : ''}${em.phone ? row('Telefone', em.phone, 'phone') : ''}` : '<p class="muted">Não informado</p>'}
        <p class="hint">O técnico vê este contato no treino.</p></section>
      <section class="panel panel-pad mt${p.health_due ? ' pp-due' : ''}"><div class="pp-head">${head('heart', 'Ficha de saúde')}${edit('saude', p.health_due ? 'Revisar agora' : 'Revisar')}</div>
        <p class="pp-health"><span class="aa-pill ${p.health_due || !p.health_at ? 'aa-pill-warn' : 'aa-pill-ok'}">${portalIcon(p.health_due || !p.health_at ? 'info' : 'check')}${p.health_due ? 'Revisão vencida' : p.health_at ? 'Em dia' : 'Sem revisão'}</span></p><p>${p.health_at ? `Última revisão em ${fmtDate(p.health_at)}.` : 'Ainda sem revisão por aqui.'}${p.health_due ? ' <b>Passou de 12 meses: revise para manter a ficha em dia.</b>' : ''}</p>
        <p class="hint">As respostas ficam restritas à comissão técnica e à administração.</p></section>
      ${historyHTML(p)}
      </div></div>`;
  }

  // Início: só o que pede ação (ficha vencida ou correção recusada há pouco)
  function attention(athlete) {
    const p = PP.data[athlete.id];
    if (!p) { if (!PP.error[athlete.id]) load(athlete.id); return ''; }
    const refused = !p.pending && (p.history || []).find(h => h.status === 'recusado' && Date.now() - new Date(h.at) < 30 * 864e5);
    const out = [];
    if (p.health_due && !p.busy) out.push(`<section class="panel panel-pad portal-attention is-warn"><h2>Revise a ficha de saúde</h2><p>A última revisão foi em ${fmtDate(p.health_at)}. Leva poucos minutos e mantém o técnico informado.</p><button class="btn sm primary" data-pp="go-saude">Revisar agora</button></section>`);
    if (refused) out.push(`<section class="panel panel-pad portal-attention is-warn"><h2>Correção de dados não aprovada</h2><p>${esc(refused.note || 'A secretaria não aprovou a correção.')}</p><button class="btn sm" data-tab="cad">Ver meus dados</button></section>`);
    return out.join('');
  }

  // ─── Formulários ───
  const fld = (name, label, value = '', extra = '') => `<div class="field"><label for="pp_${name}">${label}</label><input class="input" id="pp_${name}" name="${name}" value="${esc(value)}" ${extra}></div>`;
  function form(title, sub, body, act) {
    const dlg = portal$('#dlg');
    dlg.innerHTML = `<form method="dialog" class="pp-form" data-section="${act}" novalidate><div class="d-head"><div><h2 id="dlgTitle">${esc(title)}</h2><p>${esc(sub)}</p></div></div>
      <div class="d-body">${body}<div class="pp-errors" role="alert" hidden></div></div>
      <div class="d-foot"><button class="btn" type="button" data-pp="close">Cancelar</button><button class="btn primary" type="submit">${act === 'identificacao' ? 'Enviar para a secretaria' : 'Salvar'}</button></div></form>`;
    dlg.showModal();
    dlg.querySelector('form').addEventListener('submit', submit);
    return dlg;
  }
  function open(act) {
    const a = portalCurrent(), p = PP.data[a?.id]; if (!p) return;
    const hasParent = !!String(p.parent_name || '').trim();
    if (act === 'contato') {
      form('Contato', a.full_name, `${fld('phone', p.minor ? 'WhatsApp do(a) atleta (opcional)' : 'WhatsApp', tel(p.phone), 'inputmode="tel" autocomplete="tel" placeholder="(41) 99999-9999"')}
        ${fld('email', p.minor ? 'E-mail do(a) atleta' : 'E-mail', p.email, 'type="email" autocomplete="email"')}
        ${hasParent ? `${fld('parent_phone', 'WhatsApp do(a) responsável', tel(p.parent_phone), 'inputmode="tel" placeholder="(41) 99999-9999"')}${fld('parent_email', 'E-mail do(a) responsável (opcional)', p.parent_email, 'type="email"')}` : ''}
        <p class="hint">É por este WhatsApp que a Apollo avisa sobre treinos e mensalidades${hasParent ? ' (o do responsável)' : ''}.</p>`, 'contato');
    } else if (act === 'endereco') {
      const dlg = form('Endereço', p.address ? `Atual: ${p.address}` : a.full_name, `${fld('cep', 'CEP', '', 'inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" maxlength="9" style="max-width:200px"')}
        <p class="hint" id="pp_cepState" aria-live="polite">Digite o CEP para preencher rua, bairro e cidade.</p>
        ${fld('rua', 'Logradouro (rua, avenida, travessa…)', '', 'autocomplete="address-line1"')}
        <div class="pp-row">${fld('numero', 'Número', '', 'maxlength="7" placeholder="Ex.: 120 ou S/N"')}${fld('complemento', 'Complemento (opcional)', '', 'maxlength="60" placeholder="Apto, bloco, casa"')}</div>
        ${fld('bairro', 'Bairro')}<div class="pp-row">${fld('cidade', 'Cidade', '', 'autocomplete="address-level2"')}${fld('uf', 'UF', '', 'maxlength="2" style="text-transform:uppercase;max-width:90px"')}</div>`, 'endereco');
      const cep = dlg.querySelector('#pp_cep'), state = dlg.querySelector('#pp_cepState'); let last = '';
      cep.addEventListener('input', async () => {
        const d = digits(cep.value); if (d.length !== 8 || d === last) return; last = d; state.textContent = 'Buscando o endereço…';
        try {
          const r = await fetch(`https://viacep.com.br/ws/${d}/json/`).then(x => x.json());
          if (r.erro) { state.textContent = 'CEP não encontrado. Preencha o endereço abaixo.'; return; }
          const set = (k, v) => { const el = dlg.querySelector('#pp_' + k); if (v && !el.value) el.value = v; };
          set('rua', r.logradouro); set('bairro', r.bairro); set('cidade', r.localidade); set('uf', r.uf);
          state.textContent = 'Endereço encontrado. Confira e informe o número.'; dlg.querySelector(r.logradouro ? '#pp_numero' : '#pp_rua').focus();
        } catch { state.textContent = 'Não foi possível buscar o CEP. Preencha o endereço abaixo.'; }
      });
    } else if (act === 'emergencia') {
      const em = parseEmergency(p.emergency_contact);
      form('Contato de emergência', 'Quem a Apollo chama se algo acontecer no treino', `${fld('emergency_name', 'Nome', em.name)}${fld('emergency_relation', 'Parentesco', em.relation, 'placeholder="Ex.: mãe, avó, tio"')}
        ${fld('emergency_phone', 'Telefone (com DDD)', em.phone, 'inputmode="tel" placeholder="(41) 99999-9999"')}`, 'emergencia');
    } else if (act === 'identificacao') {
      form('Pedir correção', 'Preencha só o que estiver errado. A secretaria confere antes de mudar.', `${fld('full_name', 'Nome completo do(a) atleta', '', `placeholder="${esc(p.full_name || '')}" autocomplete="off"`)}
        ${fld('birth_date', 'Data de nascimento', '', 'type="date"')}${fld('cpf', 'CPF do(a) atleta', '', 'inputmode="numeric" placeholder="000.000.000-00" autocomplete="off"')}
        ${p.minor || hasParent ? `<h3 class="mt">Responsável</h3><p class="hint">Para trocar o responsável, informe o nome e o CPF de quem assume.</p>${fld('parent_name', 'Nome completo do(a) responsável', '', `placeholder="${esc(p.parent_name || '')}" autocomplete="off"`)}${fld('parent_cpf', 'CPF do(a) responsável', '', 'inputmode="numeric" placeholder="000.000.000-00" autocomplete="off"')}` : ''}
        ${p.pending ? '<div class="banner warn mt"><span>Já existe uma correção aguardando a secretaria. Enviar esta substitui a anterior.</span></div>' : ''}`, 'identificacao');
    } else if (act === 'saude') {
      const d = { ...parseHealth(p.anamnesis), estatura: p.height || '', peso: String(p.weight || '').replace('.', ',') };
      const q = x => {
        const n = x.id === 'q9_1' ? '9.1' : x.id.slice(1), lbl = `<span class="lbl" id="pp_lbl_${x.id}">${n}. ${esc(x.t)}${x.opt ? ' <span class="muted">(opcional)</span>' : ''}</span>`;
        if (x.type === 'yn' || x.type === 'yn0') {
          const name = x.type === 'yn' ? x.id + '_yn' : x.id;
          return `<div class="field pp-q">${lbl}<div class="pp-seg" role="radiogroup" aria-labelledby="pp_lbl_${x.id}">${['Sim', 'Não'].map(o => `<label><input type="radio" name="${name}" value="${o}" ${d[name] === o ? 'checked' : ''}> ${o}</label>`).join('')}</div>
            ${x.type === 'yn' ? `<input class="input pp-cond" name="${x.id}_text" placeholder="${esc(x.cond)}" aria-label="${esc(x.cond)}" value="${esc(d[x.id + '_text'] || '')}" ${d[name] === 'Sim' ? '' : 'hidden'}>` : ''}</div>`;
        }
        if (x.type === 'one') return `<div class="field pp-q">${lbl}<div class="pp-seg" role="radiogroup" aria-labelledby="pp_lbl_${x.id}">${x.opts.map(o => `<label><input type="radio" name="${x.id}" value="${o}" ${d[x.id] === o ? 'checked' : ''}> ${o}</label>`).join('')}</div></div>`;
        if (x.type === 'multi') return `<div class="field pp-q">${lbl}<div class="pp-chips" role="group" aria-labelledby="pp_lbl_${x.id}" data-excl="${esc(x.excl)}">${x.opts.map(o => `<label><input type="checkbox" name="${x.id}" value="${esc(o)}" ${(d[x.id] || []).includes(o) ? 'checked' : ''}> ${esc(o)}</label>`).join('')}</div></div>`;
        if (x.type === 'num') return `<div class="field pp-q">${lbl}<input class="input" name="${x.id}" inputmode="numeric" placeholder="Ex.: 4" value="${esc(d[x.id] || '')}" aria-labelledby="pp_lbl_${x.id}" style="max-width:160px"></div>`;
        return `<div class="field pp-q">${lbl}<textarea class="input" name="${x.id}" rows="3" aria-labelledby="pp_lbl_${x.id}">${esc(d[x.id] || '')}</textarea></div>`;
      };
      const dlg = form('Ficha de saúde', p.minor ? 'Responda pensando na saúde do(a) atleta.' : 'Responda pensando na sua saúde.', `<div class="pp-row">${fld('estatura', 'Altura (em centímetros)', d.estatura, 'inputmode="decimal" placeholder="Ex.: 165" maxlength="6"')}${fld('peso', 'Peso (kg)', d.peso, 'inputmode="decimal" placeholder="Ex.: 58" maxlength="5"')}</div>
        ${QUESTIONS.map(q).join('')}<p class="hint">Mesmo sem mudanças, salvar conta como revisão e renova o prazo de 12 meses.</p>`, 'saude');
      dlg.querySelectorAll('input[type=radio][name$="_yn"]').forEach(r => r.addEventListener('change', () => {
        const cond = r.closest('.pp-q').querySelector('.pp-cond'); cond.hidden = r.value !== 'Sim'; if (!cond.hidden) cond.focus();
      }));
      dlg.querySelectorAll('.pp-chips[data-excl]').forEach(g => g.addEventListener('change', e => {
        const ex = g.dataset.excl;
        if (e.target.value === ex && e.target.checked) g.querySelectorAll('input').forEach(i => { if (i !== e.target) i.checked = false; });
        else if (e.target.checked) g.querySelectorAll('input').forEach(i => { if (i.value === ex) i.checked = false; });
      }));
    }
  }

  // Coleta o formulário no formato que o servidor espera (o mesmo da rematrícula)
  function collect(formEl) {
    const out = {}, fd = new FormData(formEl);
    for (const [k, v] of fd.entries()) {
      const multi = QUESTIONS.find(x => x.id === k && x.type === 'multi');
      if (multi) (out[k] = out[k] || []).push(v); else out[k] = String(v).trim();
    }
    if (formEl.dataset.section === 'saude') {
      QUESTIONS.filter(x => x.type === 'multi').forEach(x => { out[x.id] = out[x.id] || []; });
      let est = String(out.estatura || '').toLowerCase().replace(/\s*(cm|m)$/, '');
      if (/^[12][.,]\d{1,2}$/.test(est)) est = String(Math.round(parseFloat(est.replace(',', '.')) * 100));
      out.estatura = est;
    }
    return out;
  }
  async function submit(e) {
    e.preventDefault();
    const formEl = e.target, section = formEl.dataset.section, a = portalCurrent(), box = formEl.querySelector('.pp-errors'), btn = formEl.querySelector('[type=submit]');
    box.hidden = true; btn.disabled = true;
    try {
      const { data, error } = await financeDbClient().rpc('my_profile_save', { p_athlete: a.id, p_section: section, p_data: collect(formEl) });
      if (error) throw error;
      portal$('#dlg').close();
      portalToast(section === 'identificacao' ? 'Correção enviada. A secretaria confere e responde aqui.'
        : data?.changed === 0 && section !== 'saude' ? 'Nada mudou: os dados já estavam assim.' : section === 'saude' ? 'Ficha de saúde revisada.' : 'Dados atualizados.');
      await load(a.id, true);
    } catch (err) {
      const lines = String(err?.message || err).split('\n').filter(Boolean);
      box.innerHTML = `<div class="banner warn"><span>${lines.length > 1 ? `<b>Confira:</b><ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : esc(lines[0] || 'Não foi possível salvar.')}</span></div>`;
      box.hidden = false; box.scrollIntoView({ block: 'nearest' });
    } finally { btn.disabled = false; }
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-pp]'); if (!t) return;
    const act = t.dataset.pp;
    if (act === 'close') return portal$('#dlg').close();
    if (act === 'retry') { const id = PORTAL.selected; delete PP.error[id]; return load(id, true); }
    if (act === 'go-saude') { PORTAL.tab = 'cad'; portalRender(); return open('saude'); }
    open(act);
  });

  window.PortalProfile = { section, attention, load, parseEmergency, parseHealth, QUESTIONS };
})();
