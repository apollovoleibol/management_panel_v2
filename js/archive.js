/* Arquivo de ciclo: consulta somente leitura de um ciclo já encerrado (só administrador).
 * Fica fora do menu principal: o administrador entra pelo rótulo do ciclo na barra superior e, ao sair, volta ao ciclo em andamento.
 * Mostra só números do próprio ciclo, sem comparação com outro ciclo. Nenhuma gravação é permitida enquanto estiver aberto. */
'use strict';

function archiveActive() {
  return !!SEASON.preview && SEASON.year < SEASON.currentYear && typeof APOLLO_AUTH !== 'undefined' && APOLLO_AUTH.access?.role === 'admin';
}

// A Folha deste ciclo ainda está aberta no ciclo em andamento (seasonPayrollWindow)? O Arquivo leva até ela.
function archivePayrollOpen(today) {
  const w = seasonPayrollWindow(seasonNormalize({ year: SEASON.currentYear, current_year: SEASON.currentYear }), today);
  return !!w && w.month.slice(0, 4) === String(SEASON.year) && canView('payments');
}

function archiveHTML() {
  const y = SEASON.year, num = n => n.toLocaleString('pt-BR');
  const presentOf = list => { let p = 0, t = 0; list.forEach(s => Object.values(s.att || {}).forEach(v => { t++; if (v === 'present') p++; })); return t ? Math.round(p / t * 100) + '%' : '—'; };
  const hours = SESSIONS.reduce((n, s) => n + (s.hours || 0), 0);
  const athletes = new Set(SESSIONS.flatMap(s => Object.entries(s.att || {}).filter(([, v]) => v === 'present').map(([id]) => id))).size;
  const byTeam = TEAMS.map(t => { const l = SESSIONS.filter(s => s.teamId === t.id); return { name: t.name, n: l.length, pres: presentOf(l) }; }).filter(r => r.n).sort((a, b) => b.n - a.n);
  const byStatus = Object.entries(BOOKINGS.reduce((a, b) => (a[b.status] = (a[b.status] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1]);
  const comps = [...COMPETITIONS].sort((a, b) => a.date.localeCompare(b.date));
  const kpi = (l, v) => `<div class="kpi"><div class="kpi-label">${l}</div><div class="kpi-value">${v}</div></div>`;
  return `<div class="archive-banner" role="status">${icon('shield')}<div><strong>Arquivo · Ciclo ${y}</strong><span>Consulta somente leitura de um ciclo encerrado. Não é o ciclo em andamento (${SEASON.currentYear}) e nada pode ser alterado aqui.</span></div>${archivePayrollOpen() ? `<button class="btn primary" data-act="archive-payroll">${icon('money')} Abrir a Folha de ${y}</button>` : ''}<button class="btn" data-act="archive-exit">Voltar ao ciclo ${SEASON.currentYear}</button></div>
  <div class="page-head"><div><div class="eyebrow">Arquivo</div><h1>Ciclo ${y}</h1><p>Números do ciclo de 01/01/${y} a 31/12/${y}.</p></div></div>
  <div class="kpis">${kpi('Treinos realizados', num(SESSIONS.length))}${kpi('Horas de treino', num(Math.round(hours)))}${kpi('Presença média', presentOf(SESSIONS))}${kpi('Atletas que treinaram', num(athletes))}${kpi('Testes agendados', num(BOOKINGS.length))}${kpi('Competições', num(COMPETITIONS.length))}</div>
  <div class="split-wide"><section class="panel"><div class="panel-head"><div><h2>Treinos por equipe</h2></div></div><div class="table-wrap"><table><thead><tr><th>Equipe</th><th class="num">Treinos</th><th class="num">Presença</th></tr></thead><tbody>${byTeam.map(r => `<tr><td>${esc(r.name)}</td><td class="num">${r.n}</td><td class="num">${r.pres}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Sem treinos registrados neste ciclo.</td></tr>'}</tbody></table></div></section>
  <section class="panel"><div class="panel-head"><div><h2>Testes agendados</h2><div class="sub">Por situação atual</div></div></div><div class="panel-pad">${byStatus.map(([k, v]) => `<div class="stat-line"><span class="muted">${esc(k)}</span><b>${v}</b></div>`).join('') || '<p class="muted small">Nenhum teste neste ciclo.</p>'}</div></section></div>
  <section class="panel"><div class="panel-head"><div><h2>Competições</h2></div></div><div class="table-wrap"><table><thead><tr><th>Data</th><th>Competição</th><th>Equipe</th><th>Adversário</th></tr></thead><tbody>${comps.map(c => `<tr><td>${c.date.split('-').reverse().join('/')}</td><td>${esc(c.name)}</td><td>${esc(teamOf(c.teamId)?.name || '—')}</td><td>${esc(c.opponent || '—')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Sem competições neste ciclo.</td></tr>'}</tbody></table></div></section>`;
}

function archiveRender() {
  document.body.classList.add('season-archive');
  $('#nav').innerHTML = '';
  $('#crumbGroup').textContent = 'Arquivo';
  $('#crumb').textContent = 'Ciclo ' + SEASON.year;
  document.title = `Arquivo · Ciclo ${SEASON.year} · Huddle`;
  $('#content').innerHTML = archiveHTML() + `<footer class="foot"><span>Apollo · Huddle</span><span>Arquivo do ciclo ${SEASON.year} · somente leitura</span></footer>`;
}

if (typeof module !== 'undefined') module.exports = { archiveActive };
