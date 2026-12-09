// App Atleta Apollo (antiga Área do Atleta), v2.30: notificações, competições em destaque, preparatórios, evolução, isentos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(f, 'utf8');
const sql = read('supabase/migrations/096_notificacoes_atleta_apollo.sql');
const live = read('js/athlete-live.js');

test('096: avisos com dedupe, só para quem a regra do portal permite, e envio pela Edge Function do app do atleta', () => {
  assert.match(sql, /dedupe_key text not null unique/);
  assert.match(sql, /on conflict \(dedupe_key\) do nothing/);
  assert.match(sql, /relation = 'self'[\s\S]*relation = 'guardian'/, 'mesma regra de v2_portal_link');
  assert.match(sql, /functions\/v1\/portal-push/);
  assert.doesNotMatch(sql, /insert into public\.notifications/, 'não mistura com os avisos do Manager App');
  assert.match(read('supabase/functions/portal-push/index.ts'), /v2_portal_push_subscriptions/);
  assert.match(read('supabase/migrations/ROLLBACK_096.sql'), /drop table if exists public\.v2_portal_notifications/);
});

test('096: competição nova vai para toda a equipe; convocação, véspera, mensalidades e comunicados', () => {
  assert.match(sql, /after insert on public\.competitions/);
  assert.match(sql, /from public\.athletes where team_id = new\.team_id and is_active/);
  assert.match(sql, /after insert on public\.v2_competition_callups/);
  assert.match(sql, /Chegue com 1h de antecedência/);
  assert.match(sql, /'payment_open'[\s\S]*'payment_due'|'payment_late'/);
  assert.match(sql, /after insert or update of status on public\.billing_payments/);
  assert.match(sql, /env = 'production'/);
  assert.match(sql, /private\.portal_exempt\(p\.athlete_id\)/, 'isento não recebe aviso de cobrança');
  assert.match(sql, /after insert on public\.v2_announcement_recipients/);
  // Gatilhos nunca derrubam a gravação de origem
  for (const fn of ['portal_on_competition', 'portal_on_callup', 'portal_on_announcement', 'portal_on_payment'])
    assert.match(sql.slice(sql.indexOf(`function private.${fn}`), sql.indexOf('$$;', sql.indexOf(`function private.${fn}`))), /exception when others then null/, fn);
  assert.match(sql, /cron\.schedule\('portal-eve', '0 21 \* \* \*'/);
});

test('app: nome Atleta Apollo, sino de notificações e aba aberta pelo toque no aviso', () => {
  assert.match(read('app-atleta/index.html'), /<title>Atleta Apollo<\/title>/);
  assert.match(read('app-atleta/index.html'), /js\/portal-notify\.js\?v=\d+/);
  assert.match(JSON.parse(read('app-atleta/manifest.webmanifest')).name, /^Atleta Apollo$/);
  assert.match(live, /<small>Atleta Apollo<\/small>/);
  assert.match(live, /PortalNotify\.button\(\)/);
  assert.match(live, /inicio: 'home', agenda: 'agenda', evolucao: 'evo', mensalidades: 'pay', dados: 'cad'/);
  const pn = read('js/portal-notify.js');
  assert.match(pn, /rpc\('portal_register_push'/);
  assert.match(pn, /rpc\('portal_notifications_read'/);
  assert.match(pn, /Notification\.requestPermission\(\)/);
});

test('app: Início com competição da equipe para todos, Agenda "Próximos treinos" com preparatório, datas de Brasília', () => {
  assert.match(live, /function portalCompHighlight/);
  assert.match(live, /Competição da equipe/);
  assert.match(live, /'Próximos treinos'/);
  assert.doesNotMatch(live, /próximas quatro semanas/);
  assert.match(live, /function portalPrepFor/);
  assert.match(live, /timeZone: 'America\/Sao_Paulo'/);
  assert.match(live, /f\.slice\(1\)\.toLocaleLowerCase\('pt-BR'\)/, 'Cezar, não cezar nem CEZAR');
});

test('mensalidades: isento tem mês a mês marcado; "Você entrou aqui" só a partir de maio de 2026', () => {
  const pb = read('js/portal-billing.js');
  assert.match(pb, /joined>='2026-05'/);
  assert.match(pb, /exempt:\['Isento'/);
  assert.match(pb, /if \(PORTAL\.exempt\?\.has\?\.\(athlete\.id\) && !state\.payments\.some\([^\n]*p\.kind!=='mensalidade'\)\) return exemptView\(athlete\)/, 'outras cobranças seguem visíveis');
  assert.match(sql, /if p\.kind = 'mensalidade' and private\.portal_exempt\(p\.athlete_id\) then continue/);
  assert.match(sql, /private\.portal_business_due\(p\.due_date\)/, 'atraso respeita o dia útil (cláusula 4.2)');
  assert.match(sql, /'comp_eve:' \|\| c\.gkey/, 'um aviso por evento, não por jogo');
  assert.match(live, /Atleta isento\(a\)\.<\/b> Não há mensalidades a pagar/);
  assert.match(sql, /function public\.my_payment_exemptions\(\)[\s\S]*private\.v2_portal_link\(s\.athlete_id\)/);
});

test('comunicados: bloco fixo na Início, mesmo sem comunicado', () => {
  assert.match(read('js/portal-announcements.js'), /Nenhum comunicado da Apollo por enquanto/);
});

test('presença no treino: ✕ e ✓ com confirmação; ausência exige justificativa e vira "Justificado"', () => {
  assert.match(live, /data-absence="\$\{date\}"[\s\S]*data-presence="\$\{date\}"/);
  assert.match(live, /Justificado/);
  assert.match(live, /field: 'Justificativa', required: true/);
  assert.match(live, /value="no" formnovalidate/, 'Voltar fecha sem exigir a justificativa');
  assert.match(live, /portalNotice\('presence', target\.dataset\.presence/);
  assert.doesNotMatch(live, /Ausência avisada<\/span>/);
  assert.match(sql, /'presence'\]\)\)/, 'banco aceita a confirmação de presença');
});

test('competição: "Confirmar disponibilidade"; convocado/convocada pelo gênero da equipe (misto fica neutro)', () => {
  assert.match(live, /Confirmar disponibilidade/);
  assert.doesNotMatch(live, />Confirmar presença<\/button>/);
  assert.match(live, /const portalG = \(athlete, m, f, x\) => \(\{ F: f, M: m \}\)\[portalTeam\(athlete\)\?\.gender\] \?\? x/);
  assert.match(live, /portalG\(athlete, 'convocado', 'convocada', 'convocado\(a\)'\)/);
  assert.match(live, /Levantador: 'Levantadora'/);
  assert.match(sql, /case v_gender when 'F' then 'convocada' when 'M' then 'convocado' else 'convocado\(a\)' end/);
  assert.match(sql, /create or replace function public\.competition_availability\(p_competition uuid\)/);
  assert.match(sql, /grant execute on function public\.competition_availability\(uuid\) to authenticated/);
});
