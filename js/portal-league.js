/* Liga da Equipe no app Atleta Apollo (migração 097). Lê public.my_league(atleta), que já devolve só o top 5 e a linha
   do próprio atleta: nada da lista inteira passa pelo aparelho. A liga vale a partir de 01/02/2027; antes disso a tela
   mostra uma prévia rotulada. Medalhas novas soltam confete (lembradas no aparelho em localStorage). */
'use strict';
window.PortalLeague = (() => {
  const cache = new Map();
  const esc = v => portalEsc(v);
  const ic = n => portalIcon(n);
  const fmt = n => Number(n || 0).toLocaleString('pt-BR');
  const mult = m => '×' + String(Number(m || 1)).replace('.', ',');
  const SRC = {
    treino: ['Treinos', 'calendar'], extra: ['Treinos extras', 'flame'], palavra: ['Palavra cumprida', 'check'],
    palavra_quebrada: ['Confirmou e faltou', 'x'], falta: ['Faltas sem aviso', 'x'], semana_cheia: ['Semana cheia', 'calendar'],
    mes_perfeito: ['Mês perfeito', 'star'], mes_forte: ['Mês forte', 'star'], virada: ['Virada', 'trend'],
    convocado: ['Convocações', 'flag'], disponibilidade: ['Disponibilidade respondida', 'check'], vitoria: ['Vitórias', 'trophy'],
    mvp: ['MVP', 'star'], avaliacao: ['Avaliação Mensal', 'mail'], saude: ['Ficha de saúde', 'heart'],
    avisos: ['Avisos no celular', 'bell'], cadastro: ['Cadastro completo', 'id'] };
  const MEDAL_ICON = { atleta_mes: 'trophy', imparavel: 'flame', mil_minutos: 'clock', cem_horas: 'hourglass', mvp: 'star',
    voz: 'megaphone', palavra: 'check', virada: 'trend', saldo: 'target', ace: 'zap' };
  const NEXT = [[3, 1.1], [6, 1.25], [10, 1.5]];
  const month = iso => new Date(`${String(iso).slice(0, 7)}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long' });

  function load(athlete) {
    if (!athlete || cache.has(athlete.id)) return;
    cache.set(athlete.id, { loading: true });
    financeDbClient().rpc('my_league', { p_athlete: athlete.id })
      .then(({ data, error }) => cache.set(athlete.id, error || !data ? { error: true } : { data }))
      .catch(() => cache.set(athlete.id, { error: true }))
      .finally(() => { if (PORTAL.selected === athlete.id && ['home', 'evo'].includes(PORTAL.tab)) { portalRender(); celebrate(athlete); } });
  }
  const get = athlete => { load(athlete); return cache.get(athlete.id) || { loading: true }; };
  const posLabel = p => p ? `${p}º` : '—';

  // ─── Cartão na Início ───
  function home(athlete) {
    const s = get(athlete);
    if (!s.data) return '';
    const d = s.data, me = d.month_rank?.me || {}, of = d.month_rank?.of || 0;
    return `<section class="panel panel-pad lg-home" aria-label="Liga da Equipe">
      ${portalSec('trophy', 'Liga da Equipe', d.preview ? '<span class="lg-tag">Prévia</span>' : '')}
      <button class="lg-home-row" data-tab="evo">
        <span class="lg-home-pos">${me.points > 0 && me.pos <= 3 ? medalIcon(me.pos, 'lg-home-mdl') : `<b>${posLabel(me.points > 0 ? me.pos : null)}</b>`}</span>
        <span class="lg-home-pts"><b>${fmt(me.points)}</b><small>pontos em ${month(d.month)}</small></span>
        <span class="lg-home-fire${d.streak >= 3 ? ' on' : ''}">${ic('flame')}<b>${d.streak}</b><small>${d.mult > 1 ? mult(d.mult) : 'seguidos'}</small></span>
      </button>
      ${d.preview ? `<p class="hint">A liga começa em ${portalDate(d.start)}. Até lá, os pontos são só uma prévia.</p>` : ''}</section>`;
  }

  // ─── Aba Evolução › Liga ───
  function view(athlete) {
    const s = get(athlete);
    if (s.loading) return '<section class="panel panel-pad lg-wait"><span class="aa-skel"></span><span class="aa-skel"></span><span class="aa-skel"></span></section>';
    if (s.error) return `<section class="panel panel-pad">${portalSec('trophy', 'Liga da Equipe')}<p class="muted">A liga ainda não está disponível. Tente novamente mais tarde.</p></section>`;
    const d = s.data, me = d.month_rank?.me || { pos: null, points: 0 }, of = d.month_rank?.of || 0;
    return [hero(athlete, d, me, of), ranking(d.month_rank, `Ranking de ${month(d.month)}`, me), boosts(d), presence(d),
      parts(d), recent(d), medals(d), lastMonth(d), season(d), rules()].join('');
  }

  // Troféu em estilo levemente 3D (gradientes suaves, luz no alto à direita), na cor do lugar
  const TONES = {
    1: { hi: '#fff6a8', mid: '#fbbf24', lo: '#f59e0b', edge: '#ea6f5a', b1: '#a8647f', b2: '#6f3f5f', plate: '#ffd36a', num: '#9a4a0b' },
    2: { hi: '#ffffff', mid: '#dfe6ef', lo: '#a9b6c8', edge: '#7d8aa3', b1: '#6b7a93', b2: '#414c62', plate: '#eef2f7', num: '#4b5568' },
    3: { hi: '#ffe0bf', mid: '#f3a463', lo: '#d07638', edge: '#a24c2e', b1: '#8a5545', b2: '#56322a', plate: '#f7bb88', num: '#7a3416' } };
  function medalIcon(pos, cls = '') {
    const t = TONES[pos];
    if (!t) return `<span class="lg-num${cls ? ' ' + cls : ''}">${pos}º</span>`;
    const k = `lgt${pos}`;
    return `<svg class="lg-mdl lg-mdl-${pos}${cls ? ' ' + cls : ''}" viewBox="0 0 64 64" role="img" aria-label="${pos}º lugar">
      <defs>
        <radialGradient id="${k}c" cx=".72" cy=".08" r="1.05"><stop offset="0" stop-color="${t.hi}"/><stop offset=".38" stop-color="${t.mid}"/><stop offset=".78" stop-color="${t.lo}"/><stop offset="1" stop-color="${t.edge}"/></radialGradient>
        <linearGradient id="${k}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.mid}"/><stop offset="1" stop-color="${t.lo}"/></linearGradient>
        <linearGradient id="${k}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.mid}"/><stop offset="1" stop-color="${t.lo}"/></linearGradient>
        <linearGradient id="${k}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.b1}"/><stop offset="1" stop-color="${t.b2}"/></linearGradient>
        <radialGradient id="${k}g" cx=".3" cy=".25" r=".6"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      </defs>
      <path d="M15.5 12.5c-6 0-8.6 3.4-7.4 8.2 1.1 4.5 6 7.6 11.6 8.8" fill="none" stroke="url(#${k}h)" stroke-width="5.2" stroke-linecap="round"/>
      <path d="M48.5 12.5c6 0 8.6 3.4 7.4 8.2-1.1 4.5-6 7.6-11.6 8.8" fill="none" stroke="url(#${k}h)" stroke-width="5.2" stroke-linecap="round"/>
      <path d="M28.6 37.5h6.8c.2 4.6 2.2 7.6 6.2 9.6H22.4c4-2 6-5 6.2-9.6Z" fill="url(#${k}s)"/>
      <path d="M16.4 6.5h31.2a1.6 1.6 0 0 1 1.6 1.6v12.4c0 10.2-7.4 18.6-17.2 18.6S14.8 30.7 14.8 20.5V8.1a1.6 1.6 0 0 1 1.6-1.6Z" fill="url(#${k}c)"/>
      <ellipse cx="24" cy="16" rx="6.5" ry="9" fill="url(#${k}g)"/>
      <text x="32" y="29.6" text-anchor="middle" font-size="19" font-weight="800" fill="#fff" fill-opacity=".55">${pos}</text>
      <text x="32" y="29" text-anchor="middle" font-size="19" font-weight="800" fill="${t.num}" fill-opacity=".85">${pos}</text>
      <path d="M18.6 45.5h26.8c1.4 0 2.6.9 3 2.3l2.7 10.4c.5 1.9-.9 3.8-2.9 3.8H15.8c-2 0-3.4-1.9-2.9-3.8l2.7-10.4c.4-1.4 1.6-2.3 3-2.3Z" fill="url(#${k}b)"/>

    </svg>`;
  }

  // Contagem animada dos pontos (uma vez por atleta a cada abertura do app)
  const counted = new Set();
  function animateCount(athleteId) {
    setTimeout(() => {
      const el = document.querySelector('[data-lg-count]');
      if (!el) return;
      const to = Number(el.dataset.lgCount) || 0;
      if (counted.has(athleteId) || matchMedia('(prefers-reduced-motion: reduce)').matches || !to) { el.textContent = fmt(to); return; }
      counted.add(athleteId);
      const t0 = performance.now(), dur = 1100;
      const step = now => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(Math.round(to * e)); if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }, 30);
  }

  function hero(athlete, d, me, of) {
    const nx = NEXT.find(([n]) => d.streak < n);
    const top = d.month_rank?.top || [], has = me.points > 0;
    const above = has && me.pos > 1 ? [...top].reverse().find(r => r.pos < me.pos && r.points > me.points) : null;
    const lead = top[0]?.points || 0, ratio = has && lead ? Math.min(1, me.points / lead) : 0;
    const today = (d.recent || []).filter(x => x.day === portalLocalDate(new Date().toISOString())).reduce((t, x) => t + x.points, 0);
    const C = 2 * Math.PI * 46;
    const goal = has ? (me.pos === 1 ? 'Você lidera a equipe neste mês!' : above ? `Faltam <b>${fmt(above.points - me.points + 1)}</b> pontos para passar&nbsp;${esc(above.name).replace(/ /g, "&nbsp;")}` : 'Continue somando para subir no ranking') : 'Venha ao próximo treino para entrar no ranking';
    const dots = Array.from({ length: 10 }, (_, i) => `<i class="${i < Math.min(d.streak, 10) ? 'on' : ''}${[2, 5, 9].includes(i) ? ' is-step' : ''}" style="--i:${i}"></i>`).join('');
    animateCount(athlete.id);
    return `<section class="panel lg-hero${me.pos <= 3 && has ? ` is-p${me.pos}` : ''}">
      ${d.preview ? `<p class="lg-preview">${ic('info')}<span><b>Prévia.</b> A Liga da Equipe começa em ${portalDate(d.start)}. Os pontos de agora mostram como seria, mas não contam.</span></p>` : ''}
      <p class="lg-eyebrow">${esc(d.team || '')} · ${month(d.month)}</p>
      <div class="lg-hero-main">
        <div class="lg-orb">
          <svg class="lg-orb-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" class="lg-orb-track"/><circle cx="50" cy="50" r="46" class="lg-orb-fill" style="--c:${C.toFixed(1)};--off:${(C * (1 - ratio)).toFixed(1)}"/></svg>
          <div class="lg-orb-in${has && me.pos <= 3 ? ' is-podium' : ''}" aria-label="${has ? me.pos + 'º lugar' : 'Sem pontos ainda'}">${has && me.pos <= 3 ? medalIcon(me.pos, 'lg-orb-mdl') : `<b>${has ? me.pos + 'º' : '—'}</b>`}</div>
        </div>
        <div class="lg-hero-pts">
          <b data-lg-count="${me.points}">${counted.has(athlete.id) ? fmt(me.points) : '0'}</b><span>pontos no mês</span>
          ${today > 0 ? `<em class="lg-today">+${today} hoje</em>` : ''}
        </div>
      </div>
      <p class="lg-goal">${ic(me.pos === 1 && has ? 'trophy' : 'target')}<span>${goal}</span></p>
      <div class="lg-fire${d.streak >= 3 ? ' on' : ''}">
        <div class="lg-fire-h">${ic('flame')}<span><b>${d.streak} ${d.streak === 1 ? 'treino seguido' : 'treinos seguidos'}</b>
          ${d.mult > 1 ? `<small>Seus treinos valem&nbsp;${mult(d.mult)}.</small>` : ''}<small>${nx ? `Faltam ${nx[0] - d.streak} para&nbsp;${mult(nx[1])}.` : 'Multiplicador máximo!'}</small></span></div>
        <div class="lg-dots" role="img" aria-label="${Math.min(d.streak, 10)} de 10 treinos para o multiplicador máximo">${dots}</div>
      </div>
    </section>`;
  }

  function ranking(rank, title, me) {
    const top = rank?.top || [];
    if (!top.length) return `<section class="panel panel-pad">${portalSec('trophy', title)}<p class="muted">Ninguém pontuou ainda neste mês. Os pontos aparecem a partir da primeira chamada.</p></section>`;
    const inTop = top.some(r => r.me), lead = Math.max(...top.map(r => r.points), 1);
    const row = (r, i) => `<li class="lg-row${r.me ? ' is-me' : ''}${r.pos <= 3 ? ` is-p${r.pos}` : ''}" style="--i:${i};--w:${Math.round(100 * r.points / lead)}%">
      <span class="lg-pos">${medalIcon(r.pos)}</span><span class="lg-name">${esc(r.name)}${r.me && r.name !== 'Você' ? ' <em>você</em>' : ''}</span><b>${fmt(r.points)}<small>pts</small></b><i class="lg-row-bar" aria-hidden="true"></i></li>`;
    return `<section class="panel panel-pad lg-rank">${portalSec('trophy', title)}<ol class="lg-list">${top.map(row).join('')}
      ${!inTop && me?.points > 0 ? `<li class="lg-gap" aria-hidden="true">···</li>${row({ ...me, name: 'Você', me: true }, top.length)}` : ''}</ol>
      <p class="hint">Todos veem só os 5 primeiros. A sua posição só você vê.</p></section>`;
  }

  function boosts(d) {
    const voice = d.voice_until;
    return `<section class="panel panel-pad">${portalSec('zap', 'Multiplicadores')}
      <div class="lg-boosts">
        <div class="lg-boost${d.mult > 1 ? ' on' : ''}">${ic('flame')}<b>${mult(d.mult)}</b><small>Sequência de treinos</small></div>
        <div class="lg-boost${voice ? ' on' : ''}">${ic('megaphone')}<b>${voice ? '×1,2' : '—'}</b><small>${voice ? `Voz da equipe até&nbsp;${portalDate(voice)}` : 'Comente na Avaliação Mensal e ganhe ×1,2 por 14 dias'}</small></div>
      </div><p class="hint">Os multiplicadores valem sobre os pontos de treino e somados chegam no máximo a ×2.</p></section>`;
  }

  function presence(d) {
    const { trainings: n = 0, present: p = 0 } = d.presence || {};
    if (!n) return '';
    const pc = Math.round(100 * p / n), perfect = p === n;
    return `<section class="panel panel-pad">${portalSec('target', 'Rumo ao mês perfeito')}
      <div class="lg-prog" role="img" aria-label="${p} de ${n} treinos no mês"><i style="width:${pc}%"></i></div>
      <p class="lg-prog-t"><b>${p} de ${n}</b> treinos da equipe em ${month(d.month)} · ${pc}%</p>
      <p class="hint">${perfect ? 'Até aqui, presença total: no fim do mês vale +40 pontos.' : pc >= 90 ? 'Acima de 90%: no fim do mês vale +20 pontos.' : 'Com 90% de presença o mês vale +20; com 100%, +40.'}</p></section>`;
  }

  function parts(d) {
    const list = d.parts || [];
    if (!list.length) return '';
    const max = Math.max(...list.map(x => Math.abs(x.points)), 1);
    return `<section class="panel panel-pad">${portalSec('chart', 'Como ganhei meus pontos')}<ul class="lg-parts">${list.map(x => {
      const [label, icon] = SRC[x.source] || [x.source, 'star'];
      return `<li class="${x.points < 0 ? 'is-neg' : ''}">${ic(icon)}<span>${esc(label)}<small>${x.count}×</small></span><i style="--w:${Math.round(100 * Math.abs(x.points) / max)}%"></i><b>${x.points > 0 ? '+' : ''}${fmt(x.points)}</b></li>`;
    }).join('')}</ul></section>`;
  }

  function recent(d) {
    const list = d.recent || [];
    if (!list.length) return '';
    return `<section class="panel panel-pad">${portalSec('clock', 'Últimos pontos')}<ul class="lg-feed">${list.map(x =>
      `<li class="${x.points < 0 ? 'is-neg' : ''}"><span class="lg-feed-d">${portalDM(x.day)}</span><span class="lg-feed-l">${esc(x.label)}</span><b>${x.points > 0 ? '+' : ''}${x.points}</b></li>`).join('')}</ul></section>`;
  }

  function medals(d) {
    const list = d.medals || [];
    const got = list.filter(m => m.got).length;
    return `<section class="panel panel-pad">${portalSec('star', 'Medalhas', `<span class="lg-tag">${got} de ${list.length}</span>`)}<div class="lg-medals">${list.map(m =>
      `<div class="lg-badge${m.got ? ' got' : ''}" data-medal="${esc(m.code)}"><span class="lg-badge-ic">${ic(MEDAL_ICON[m.code] || 'star')}${m.got && m.count > 1 ? `<em>${m.count}×</em>` : ''}</span><b>${esc(m.title)}</b><small>${esc(m.got ? m.desc : m.progress ? `${m.progress} · ${m.desc}` : m.desc)}</small></div>`).join('')}</div></section>`;
  }

  function lastMonth(d) {
    const pod = d.last_month?.podium || [];
    if (!pod.length) return '';
    const order = [pod.find(x => x.pos === 2), pod.find(x => x.pos === 1), pod.find(x => x.pos === 3)].filter(Boolean);
    return `<section class="panel panel-pad">${portalSec('trophy', `Pódio de ${month(d.last_month.month)}`, d.last_month.counts ? '' : '<span class="lg-tag">Prévia</span>')}
      <div class="lg-podium">${order.map(x => `<div class="lg-step is-p${x.pos}${x.me ? ' is-me' : ''}"><span class="lg-step-n">${esc(x.name)}</span><b>${fmt(x.points)}</b><span class="lg-step-b">${medalIcon(x.pos)}</span></div>`).join('')}</div>
      ${pod[0]?.pos === 1 && d.last_month.counts ? `<p class="hint">${esc(pod.filter(x => x.pos === 1).map(x => x.name).join(' e '))}: Atleta do Mês.</p>` : ''}</section>`;
  }

  function season(d) {
    if (!d.season) return '';
    return ranking(d.season, 'Temporada', d.season.me);
  }

  function rules() {
    const li = (t, v) => `<li><span>${t}</span><b>${v}</b></li>`;
    return `<section class="panel panel-pad"><details class="lg-rules"><summary>${ic('info')}<span>Como funciona a pontuação</span></summary>
      <ul>${li('Treino (a cada 10 minutos)', '+1')}${li('Treino extra', '×1,5')}${li('3, 6 e 10 treinos seguidos', '×1,1 · ×1,25 · ×1,5')}
      ${li('Comentário na Avaliação Mensal (14 dias)', '×1,2')}${li('Confirmou ✓ e veio', '+2')}${li('Falta sem aviso', '−3')}${li('Confirmou ✓ e faltou sem avisar', '−5')}
      ${li('Semana cheia', '+10')}${li('Mês com 90% / 100% de presença', '+20 / +40')}${li('Virada (+15 pontos de presença)', '+15')}
      ${li('Convocação', '+15')}${li('Disponibilidade respondida até 48 h antes', '+5')}${li('Vitória da equipe (por jogo)', '+5')}${li('MVP', '+30')}
      ${li('Avaliação Mensal respondida', '+20')}${li('Ficha de saúde (por semestre)', '+10')}${li('Avisos no celular / cadastro completo (uma vez)', '+10')}</ul>
      <p class="hint">Ausência justificada não tira pontos e não quebra a sequência. O ranking zera todo mês e soma na temporada. O total do mês nunca fica negativo.</p></details></section>`;
  }

  // Confete quando aparece uma medalha nova neste aparelho
  function celebrate(athlete) {
    const d = cache.get(athlete.id)?.data;
    if (!d?.medals) return;
    const key = `aa-medals-${athlete.id}`, got = d.medals.filter(m => m.got).map(m => m.code);
    let seen = null; try { seen = JSON.parse(localStorage.getItem(key) || 'null'); } catch { /* sem armazenamento */ }
    try { localStorage.setItem(key, JSON.stringify(got)); } catch { /* sem armazenamento */ }
    if (!seen) return;
    const fresh = d.medals.filter(m => m.got && !seen.includes(m.code));
    if (!fresh.length) return;
    portalToast(`Nova medalha: ${fresh.map(m => m.title).join(', ')}!`);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const box = document.createElement('div');
    box.className = 'lg-confetti'; box.setAttribute('aria-hidden', 'true');
    box.innerHTML = Array.from({ length: 36 }, (_, i) => `<i style="--x:${Math.round(Math.random() * 100)}vw;--d:${(Math.random() * .6).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg;--c:${['#fbbf5a', '#f87171', '#34d399', '#60a5fa', '#fde68a'][i % 5]}"></i>`).join('');
    document.body.append(box); setTimeout(() => box.remove(), 2600);
  }

  const reset = () => cache.clear();
  return { home, view, load, reset };
})();
