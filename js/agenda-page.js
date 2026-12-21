/* Agenda do sistema (138): o que cada sistema fez e vai fazer no dia, na semana e no mês, e o que depende da administração.
   Só leitura: a função ops_agenda devolve fatos; as regras estão em agenda-rules.js. Administração e financeiro. */
'use strict';

const AG = { view: 'dia', day: '', data: null, loading: false, error: '', at: 0, sel: null, timer: 0 };
const AGR = () => window.AGENDA_RULES;
const agToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const agNow = () => new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false });
const agDate = (iso, opt) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', opt);
const agCap = s => s.charAt(0).toUpperCase() + s.slice(1);
const AG_H0 = 0, AG_H1 = 24;
const agPct = t => { const [h, m] = String(t).split(':').map(Number); return Math.max(0, Math.min(100, ((h + m / 60) - AG_H0) / (AG_H1 - AG_H0) * 100)); };
const AG_ICO = { done: 'check', next: 'clock', action: 'alert', off: 'ban', idle: 'info', bad: 'alert' };
// "Onde" de cada ação → página do Huddle
const agPageFor = where => [['Mensageria', 'messaging'], ['Mensalidades', 'billing'], ['Agendamentos', 'bookings'], ['Rematrícula', 'rematricula'], ['Saúde', 'overview']]
  .find(([k]) => String(where || '').includes(k))?.[1] || '';

// Janela carregada: a semana anterior e as 5 seguintes ao dia escolhido (a função aceita até 45 dias)
function agRange(day) {
  const A = AGR();
  if (AG.view === 'mes') { const first = day.slice(0, 8) + '01'; return [A.addDays(first, -1), A.addDays(first, 32)]; }
  return [A.addDays(day, -7), A.addDays(day, 35)];
}
function agLoad(force = false) {
  if (AG.loading || typeof financeDbClient !== 'function') return;
  if (!AG.day) AG.day = agToday();
  const [from, to] = agRange(AG.day), d = AG.data;
  const covered = d && d.from <= from && d.to >= (AG.view === 'mes' ? to : AGR().addDays(AG.day, 7));
  if (!force && covered && Date.now() - AG.at < 60000) return;
  if (!force && Date.now() - AG.at < 5000) return; // nunca em laço: no máximo uma consulta a cada 5 s
  AG.loading = true;
  Promise.resolve().then(() => financeDbClient().rpc('ops_agenda', { p_from: from, p_to: to }))
    .then(({ data, error }) => { if (error) { AG.error = error.message || 'Falha ao consultar'; } else { AG.data = data; AG.error = ''; } },
      e => { AG.error = e?.message || 'Falha ao consultar'; })
    .finally(() => { AG.loading = false; AG.at = Date.now(); if (S.page === 'agenda') render(); });
}
// Atualiza sozinha a cada minuto, só com a página aberta e a aba visível
function agTick() {
  clearInterval(AG.timer);
  AG.timer = setInterval(() => { if (S.page !== 'agenda') return clearInterval(AG.timer); if (document.visibilityState === 'visible') agLoad(true); }, 60000);
}

function agData() { return AG.data ? { ...AG.data, now: AG.data.today === agToday() ? agNow() : '00:00' } : null; }

function renderAgenda() {
  if (!seesHealth()) return `<section class="panel">${emptyState('Só para administração e financeiro', 'A agenda do sistema fica visível para a administração e o financeiro.')}</section>`;
  agLoad(); agTick();
  const head = `<div class="page-head"><div><div class="eyebrow">Administração</div><h1>Agenda do sistema</h1>
    <p>O que os sistemas fazem sozinhos, o que já fizeram e o que depende de você.</p></div>
    <div class="head-actions ag-ctrl">
      ${AG.view !== 'mes' ? `<button class="btn sm" data-act="ag-step" data-n="${AG.view === 'semana' ? -7 : -1}" aria-label="Anterior">${icon('left')}</button>` : `<button class="btn sm" data-act="ag-month" data-n="-1" aria-label="Mês anterior">${icon('left')}</button>`}
      <span class="ag-lbl">${esc(agLabel())}</span>
      ${AG.view !== 'mes' ? `<button class="btn sm" data-act="ag-step" data-n="${AG.view === 'semana' ? 7 : 1}" aria-label="Próximo">${icon('right')}</button>` : `<button class="btn sm" data-act="ag-month" data-n="1" aria-label="Próximo mês">${icon('right')}</button>`}
      ${AG.day !== agToday() ? `<button class="btn sm" data-act="ag-today">Hoje</button>` : ''}
      <div class="ag-seg">${[['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês']].map(([v, l]) => `<button class="${AG.view === v ? 'on' : ''}" data-act="ag-view" data-v="${v}">${l}</button>`).join('')}</div>
      <button class="btn sm" data-act="ag-reload" title="Atualizar agora">${icon('refresh')}</button>
    </div></div>`;
  if (!AG.data) return head + (AG.error ? `<section class="panel">${emptyState('Agenda indisponível', esc(AG.error), `<button class="btn sm" data-act="ag-reload">${icon('refresh')} Tentar de novo</button>`)}</section>`
    : `<section class="panel"><div class="empty">${icon('clock')}<h3>Carregando a agenda…</h3></div></section>`);
  const body = AG.view === 'semana' ? agWeek() : AG.view === 'mes' ? agMonth() : agDay();
  return head + body + `<p class="ag-foot muted small">Atualizado ${esc(new Date(AG.data.generated_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))} · atualiza sozinho a cada minuto.
    Não aparecem aqui: o e-mail da convocação e o histórico do chat, que ficam fora do banco.${AG.loading ? ' Atualizando…' : ''}</p>`;
}
function agLabel() {
  if (AG.view === 'mes') return agCap(agDate(AG.day.slice(0, 8) + '15', { month: 'long', year: 'numeric' }));
  if (AG.view === 'semana') { const s = agWeekStart(AG.day), e = AGR().addDays(s, 6); return `${agDate(s, { day: '2-digit', month: '2-digit' })} a ${agDate(e, { day: '2-digit', month: '2-digit' })}`; }
  return agCap(agDate(AG.day, { weekday: 'long', day: 'numeric', month: 'long' })) + (AG.day === agToday() ? ' · hoje' : '');
}
const agWeekStart = iso => { const d = new Date(iso + 'T12:00:00Z').getUTCDay(); return AGR().addDays(iso, -((d + 6) % 7)); };
const agIco = (lane, sz = 30) => { const L = AGR().LANES.find(l => l.id === lane); return `<span class="ag-ico" style="background:${L.bg};width:${sz}px;height:${sz}px">${L.ico}</span>`; };

function agSummary(evts) {
  const n = st => evts.filter(e => e.st === st).length;
  return `<div class="ag-sum">${[['next', 'vão acontecer'], ['done', 'já aconteceram'], ['action', 'precisam de você'], ['off', 'desligados (não vão sair)'], ['bad', 'falharam']]
    .filter(([st]) => st !== 'bad' || n('bad')).map(([st, l]) => `<div class="ag-stat ag-is-${st}"><span class="ag-dot">${icon(AG_ICO[st])}</span><div><b>${n(st)}</b><span>${l}</span></div></div>`).join('')}</div>`;
}
function agNeeds(evts, title = 'O que depende de você') {
  // A mesma pendência em vários dias (semana/mês) vira uma linha só, com o intervalo de dias
  const groups = new Map();
  evts.filter(e => e.action).forEach(e => { const k = e.id + '|' + e.action.text; if (!groups.has(k)) groups.set(k, { ...e, days: [] }); groups.get(k).days.push(e.day); });
  const dm = d => agDate(d, { day: '2-digit', month: '2-digit' });
  const list = [...groups.values()].map(g => { const ds = g.days.filter(Boolean); return { ...g, day: ds[0] || g.day, span: ds.length > 1 ? `${dm(ds[0])} a ${dm(ds[ds.length - 1])}` : '' }; });
  if (!list.length) return '';
  return `<section class="ag-needs"><h2>${icon('alert')} ${title}</h2>${list.map(e => `<button class="ag-need" data-act="ag-open" data-id="${esc(e.id)}" data-day="${esc(e.day || AG.day)}">${agIco(e.lane)}
    <span><b>${esc(e.action.text)}</b><small>${e.span ? `${esc(e.span)} · ` : e.day ? `${esc(agCap(agDate(e.day, { weekday: "short", day: "2-digit", month: "2-digit" })))} · ` : ""}${esc(AGR().LANES.find(l => l.id === e.lane).name)} · ${esc(e.title)} · ${esc(e.action.where)}</small></span><span class="ag-go">Ver detalhes ${icon('right')}</span></button>`).join('')}</section>`;
}
const agLegend = () => `<div class="ag-legend">${Object.entries(AGR().STATUS).map(([k, l]) => `<span><i class="ag-is-${k}"></i>${l}</span>`).join('')}<span class="ag-legend-hint">Passe o mouse num item para ver as ligações · clique para os detalhes</span></div>`;

function agDay() {
  const D = agData(), A = AGR(), evts = A.buildDay(D, AG.day), pulses = A.pulses(D);
  if (!(D.days || []).some(x => x.day === AG.day)) return `<section class="panel">${emptyState('Dia fora do período carregado', 'Carregando…')}</section>`;
  const byLane = {}; evts.forEach(e => (byLane[e.lane] ||= []).push(e));
  const ticks = []; for (let h = AG_H0; h <= AG_H1; h += 3) ticks.push(`<span class="ag-tick" style="left:${agPct(`${h}:00`)}%">${String(h).padStart(2, '0')}h</span>`);
  const lanes = A.LANES.map(l => {
    const ev = byLane[l.id] || [], sts = new Set(ev.map(e => e.st));
    const tag = sts.has('bad') ? ['bad', 'com falha'] : sts.has('action') ? ['action', 'precisa de você'] : sts.has('off') ? ['off', 'desligado'] : ev.some(e => e.st === 'done' || e.st === 'next') ? ['done', 'funcionando'] : ['idle', 'nada no dia'];
    return `<div class="ag-lane"><div class="ag-name">${agIco(l.id)}<div><b>${l.name}</b><small>${l.sub}</small><span class="ag-tag ag-is-${tag[0]}">${tag[1]}</span></div></div>
      <div class="ag-track">${pulses[l.id] ? `<div class="ag-pulse"><span>↻ ${esc(pulses[l.id])}</span></div>` : ''}
        ${ev.map(e => `<button class="ag-ev ag-is-${e.st}" data-act="ag-open" data-id="${esc(e.id)}" data-t="${e.t}"><span class="ag-tm">${icon(AG_ICO[e.st])}${e.t}</span><span class="ag-tt">${esc(e.title)}</span><span class="ag-ww">${esc(e.who)}</span></button>`).join('')}</div></div>`;
  }).join('');
  setTimeout(() => agLayout(evts), 0);
  return agSummary(evts) + agNeeds(evts) + `<section class="ag-board">${agLegend()}<div class="ag-grid" id="agGrid">
    <div class="ag-axis"><div class="ag-axis-note">${D.settings?.season?.trainings_from && AG.day < D.settings.season.trainings_from ? `Recesso: as equipes voltam em ${esc(D.settings.season.trainings_from.split('-').reverse().slice(0, 2).join('/'))}` : ''}</div><div class="ag-ticks">${ticks.join('')}</div></div>
    ${lanes}<svg class="ag-links" id="agLinks"></svg>${AG.day === agToday() ? '<div class="ag-now" id="agNow"></div>' : ''}</div></section>`;
}

// Cada item no seu horário; se encostar no anterior, vai para a direita ou para a fileira de baixo. Depois desenha as ligações.
function agLayout(evts) {
  const grid = $('#agGrid'); if (!grid) return;
  const CW = 178, GAP = 6, ROWH = 56;
  grid.querySelectorAll('.ag-track').forEach(track => {
    const W = track.clientWidth, ends = [];
    [...track.querySelectorAll('.ag-ev')].forEach(el => {
      let x = Math.min(W - CW - 4, Math.max(2, W * agPct(el.dataset.t) / 100 - 10));
      let r = ends.findIndex(end => end <= x);
      if (r < 0 && ends.length < 3) r = ends.length;
      if (r < 0) { r = ends.indexOf(Math.min(...ends)); x = Math.min(W - CW - 4, ends[r]); }
      el.style.left = x + 'px'; el.style.top = (10 + r * ROWH) + 'px'; ends[r] = x + CW + GAP;
    });
    track.parentElement.style.minHeight = (Math.max(1, ends.length) * ROWH + 36) + 'px';
  });
  const g = grid.getBoundingClientRect(), svg = $('#agLinks'), paths = [];
  svg.setAttribute('width', g.width); svg.setAttribute('height', g.height);
  evts.forEach(e => (e.to || []).forEach(tid => {
    const a = grid.querySelector(`.ag-ev[data-id="${e.id}"]`), b = grid.querySelector(`.ag-ev[data-id="${tid}"]`);
    if (!a || !b) return;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(), down = rb.top > ra.top;
    const x1 = ra.left - g.left + 20, y1 = (down ? ra.bottom : ra.top) - g.top, x2 = rb.left - g.left + 20, y2 = (down ? rb.top : rb.bottom) - g.top, my = (y1 + y2) / 2;
    paths.push(`<path marker-end="url(#agArr)" data-a="${e.id}" data-b="${tid}" d="M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}"/>`);
  }));
  svg.innerHTML = `<defs><marker id="agArr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>${paths.join('')}`;
  const now = $('#agNow');
  if (now) { const tr = grid.querySelector('.ag-track').getBoundingClientRect(); now.style.left = (tr.left - g.left + tr.width * agPct(agNow()) / 100) + 'px'; now.style.top = grid.querySelector('.ag-axis').offsetHeight + 'px'; }
  grid.querySelectorAll('.ag-ev').forEach(el => {
    el.onmouseenter = el.onfocus = () => agLight(el.dataset.id, evts);
    el.onmouseleave = el.onblur = () => agLight(null, evts);
  });
}
function agChain(id, evts) {
  const map = Object.fromEntries(evts.map(e => [e.id, e])), seen = new Set([id]);
  const walk = (cur, dir) => (dir === 'to' ? (map[cur]?.to || []) : evts.filter(e => (e.to || []).includes(cur)).map(e => e.id)).forEach(n => { if (!seen.has(n) && map[n]) { seen.add(n); walk(n, dir); } });
  walk(id, 'to'); walk(id, 'from'); return seen;
}
function agLight(id, evts) {
  const grid = $('#agGrid'); if (!grid) return;
  const set = id ? agChain(id, evts) : new Set();
  grid.classList.toggle('dim', set.size > 1);
  grid.querySelectorAll('.ag-ev').forEach(el => el.classList.toggle('lit', set.has(el.dataset.id)));
  grid.querySelectorAll('.ag-links path[data-a]').forEach(p => p.classList.toggle('show', set.has(p.dataset.a) && set.has(p.dataset.b)));
}

function agOpen(id, day = AG.day) {
  const D = agData(), evts = AGR().buildDay(D, day), map = Object.fromEntries(evts.map(e => [e.id, e])), e = map[id];
  if (!e) return;
  const L = AGR().LANES.find(l => l.id === e.lane), st = AGR().STATUS[e.st];
  const steps = [...agChain(id, evts)].map(x => map[x]).sort((a, b) => a.t.localeCompare(b.t));
  const page = e.action ? agPageFor(e.action.where) : '';
  openDialog(`${dHead(esc(L.name), esc(e.title), `<span class="ag-tag ag-is-${e.st}">${st} · ${esc(agDate(day, { day: '2-digit', month: '2-digit' }))} às ${e.t}</span>`)}
    <div class="d-body ag-dlg">
      ${e.action ? `<div class="ag-call ag-is-${e.st}"><b>${e.st === 'off' ? 'Por que não vai sair' : 'O que fazer'}:</b> ${esc(e.action.text)}<small>Onde: ${esc(e.action.where)}</small></div>` : ''}
      <p>${esc(e.what)}</p>
      <dl class="ag-kv"><dt>Para quem</dt><dd>${esc(e.who)}</dd>${e.job ? `<dt>Robô</dt><dd><code>${esc(e.job)}</code></dd>` : ''}<dt>Situação</dt><dd>${st}</dd></dl>
      ${e.list?.length ? `<h3>Quem</h3><ul class="ag-list">${e.list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${steps.length > 1 ? `<h3>Como passa entre os sistemas</h3><ol class="ag-flow">${steps.map(x => `<li>${agIco(x.lane, 26)}<span><b>${x.t} · ${esc(AGR().LANES.find(l => l.id === x.lane).name)}${x.id === id ? ' (este)' : ''}</b><small>${esc(x.title)}: ${esc(x.who)}</small></span></li>`).join('')}</ol>` : ''}
    </div>${page ? `<div class="d-foot"><button class="btn primary" data-act="ag-go" data-pg="${page}">Abrir ${esc(PAGES.find(p => p.id === page)?.label || '')}</button></div>` : ''}`);
}

function agWeek() {
  const D = agData(), A = AGR(), start = agWeekStart(AG.day), days = Array.from({ length: 7 }, (_, i) => A.addDays(start, i));
  const all = days.flatMap(d => A.buildDay(D, d).map(e => ({ ...e, day: d })));
  const shown = all.filter(e => e.st !== 'idle');
  return agSummary(all) + agNeeds(all.filter(e => e.day >= agToday()), 'O que depende de você nesta semana') + `<section class="ag-board">${agLegend()}<div class="ag-wk">
    <div class="ag-wk-hd">Sistema</div>${days.map(d => `<div class="ag-wk-hd${d === agToday() ? ' today' : ''}">${esc(agCap(agDate(d, { weekday: 'short' }).replace('.', '')))} ${d.slice(8)}${d === agToday() ? '<small>hoje</small>' : ''}</div>`).join('')}
    ${A.LANES.map(l => `<div class="ag-name">${agIco(l.id)}<div><b>${l.name}</b></div></div>` + days.map(d => `<div class="ag-wk-c${d === agToday() ? ' today' : ''}">${shown.filter(e => e.lane === l.id && e.day === d)
      .map(e => `<button class="ag-mini ag-is-${e.st}" data-act="ag-open" data-id="${esc(e.id)}" data-day="${d}"><b>${esc(e.title)}</b><span>${esc(e.who)}</span></button>`).join('')}</div>`).join('')).join('')}
  </div></section>`;
}

function agMonth() {
  const D = agData(), A = AGR(), first = AG.day.slice(0, 8) + '01', n = new Date(Date.UTC(+first.slice(0, 4), +first.slice(5, 7), 0)).getUTCDate();
  const days = Array.from({ length: n }, (_, i) => A.addDays(first, i)), wd = d => new Date(d + 'T12:00:00Z').getUTCDay();
  const all = days.flatMap(d => A.buildDay(D, d).map(e => ({ ...e, day: d }))).filter(e => e.st !== 'idle');
  const ms = A.milestones(D).filter(([d]) => d.slice(0, 7) === first.slice(0, 7));
  const L = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
  return agSummary(all) + `<section class="ag-board">${agLegend()}${ms.length ? `<div class="ag-ms">${ms.map(([d, t]) => `<button class="ag-ms-i" data-act="ag-goday" data-day="${d}"><b>${d.slice(8)}/${d.slice(5, 7)}</b>${esc(t)}</button>`).join('')}</div>` : ''}
    <div class="ag-mo-wrap"><div class="ag-mo" style="--n:${n}"><div class="ag-mo-hd ag-mo-name">Sistema</div>
    ${days.map(d => `<button class="ag-mo-hd${wd(d) % 6 === 0 ? ' we' : ''}${d === agToday() ? ' today' : ''}" data-act="ag-goday" data-day="${d}">${L[wd(d)]}<br>${+d.slice(8)}</button>`).join('')}
    ${A.LANES.map(l => `<div class="ag-name ag-mo-name">${agIco(l.id, 24)}<b>${l.name}</b></div>` + days.map(d => {
      const ev = all.filter(e => e.lane === l.id && e.day === d);
      return `<div class="ag-mo-c${wd(d) % 6 === 0 ? ' we' : ''}">${ev.map(e => `<button class="ag-pin ag-is-${e.st}" data-act="ag-open" data-id="${esc(e.id)}" data-day="${d}" title="${esc(`${+d.slice(8)}/${d.slice(5, 7)} · ${e.title}: ${e.who}`)}">${e.st === 'action' || e.st === 'bad' ? '!' : e.st === 'off' ? '×' : '•'}</button>`).join('')}</div>`;
    }).join('')).join('')}
    </div></div></section>`;
}

function agendaAction(a, el) {
  const A = AGR();
  switch (a) {
    case 'ag-view': AG.view = el.dataset.v; agLoad(); return render();
    case 'ag-step': AG.day = A.addDays(AG.day, Number(el.dataset.n)); agLoad(); return render();
    case 'ag-month': { const d = new Date(AG.day.slice(0, 8) + '15T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + Number(el.dataset.n)); AG.day = d.toISOString().slice(0, 8) + '01'; agLoad(); return render(); }
    case 'ag-today': AG.day = agToday(); agLoad(); return render();
    case 'ag-goday': AG.day = el.dataset.day; AG.view = 'dia'; agLoad(); return render();
    case 'ag-reload': agLoad(true); return render();
    case 'ag-open': return agOpen(el.dataset.id, el.dataset.day || AG.day);
    case 'ag-go': closeDialog(); return go(el.dataset.pg);
  }
}
addEventListener('resize', () => { if (S.page === 'agenda' && AG.view === 'dia' && AG.data) agLayout(AGR().buildDay(agData(), AG.day)); });
