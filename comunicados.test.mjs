// Comunicados (080): ligações das telas e regras que não podem regredir
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(f, 'utf8');

test('Huddle: página Comunicados segue Atletas e carrega antes do main', () => {
  const core = read('js/core.js'), main = read('js/main.js'), idx = read('index.html');
  assert.match(core, /\{ id: 'comunicados', label: 'Comunicados', icon: 'megaphone', group: 'OPERAÇÃO', derived: 'athletes' \}/);
  assert.match(main, /comunicados: renderAnnouncements/);
  assert.ok(idx.indexOf('js/announcements-page.js') > 0 && idx.indexOf('js/announcements-page.js') < idx.indexOf('js/main.js'));
  assert.match(idx, /announcements\.css\?v=\d/);
});

test('Huddle: quem envia vem do servidor; botão não depende da permissão de página', () => {
  const src = read('js/announcements-page.js');
  assert.match(src, /AN\.data\.can_send && !S\.previewRole/, 'formulário pelo papel, nunca na prévia');
  assert.doesNotMatch(src, /data-need=|data-edit/, 'técnico tem só "ver" em Atletas e envia mesmo assim');
  // Tudo que vem do banco passa por esc()
  for (const f of ['x.title', 'x.body', 'x.sender_label', 'r.name']) assert.ok(!new RegExp('\\$\\{' + f.replace('.', '\\.') + '\\}').test(src), 'sem escapar: ' + f);
});

test('Área do Atleta: comunicados na Início, antes do portal carregar', () => {
  const live = read('js/athlete-live.js'), html = read('app-atleta/index.html'), src = read('js/portal-announcements.js');
  assert.match(live, /window\.PortalAnnouncements \? window\.PortalAnnouncements\.section\(\) : ''/);
  assert.ok(html.indexOf('js/portal-announcements.js') < html.indexOf('js/athlete-live.js'));
  assert.doesNotMatch(src, /\$\{x\.(title|body|sender_label)\}/, 'texto do comunicado sempre escapado');
  assert.match(read('portal-announcements.css'), /\.pa-body\{white-space:pre-line/);
});

test('migração 080: regras de envio e leitura', () => {
  const sql = read('supabase/migrations/080_comunicados.sql');
  assert.match(sql, /v_role not in \('admin', 'coordination', 'coach'\)/, 'atendimento e financeiro não enviam');
  assert.match(sql, /v_role = 'coach' and \(p_scope <> 'team' or not exists \(select 1 from public\.team_coaches tc where tc\.coach_id = \(select auth\.uid\(\)\) and tc\.team_id = p_target\)\)/, 'sem o furo do NULL no "not in"');
  assert.match(sql, /private\.v2_portal_link\(r\.athlete_id\)/, 'cada conta lê só os próprios atletas');
  assert.match(sql, /revoke all on public\.v2_announcements, public\.v2_announcement_recipients from public, anon, authenticated/);
});
