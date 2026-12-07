// Comunicados — migração 080 em PostgreSQL descartável (PGlite em .verification).
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth;
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table auth.users(id uuid primary key);
create table public.training_locations(id uuid primary key, name text);
create table public.teams(id uuid primary key, name text, location_id uuid, is_active boolean default true);
create table public.team_coaches(team_id uuid, coach_id uuid);
create table public.profiles(id uuid primary key, full_name text);
create table public.athletes(id uuid primary key, team_id uuid, full_name text not null, is_active boolean default true);
create table public.v2_staff_stub(uid uuid primary key, role text);
create function private.v2_role() returns text language sql stable as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
create table public.link_stub(uid uuid, athlete uuid);
create table public.v2_athlete_access(user_id uuid, athlete_id uuid, relation text);
create function private.v2_portal_link(p_athlete uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.link_stub l where l.uid = auth.uid() and l.athlete = p_athlete) $$;
`);
await db.exec(readFileSync('supabase/migrations/080_comunicados.sql', 'utf8'));

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [FUNCEL, PUC, VAZIO] = [id(1), id(2), id(3)];
const [SUB16, ADULTO, ESCOLINHA, PARADA] = [id(11), id(12), id(13), id(14)];
const [ADMIN, COORD, ATEND, FIN, TEC, TEC2, MAE, PAI, OUTRA] = [id(21), id(22), id(23), id(24), id(25), id(26), id(31), id(32), id(33)];
const [ANA, BIA, CAIO, DUDA, SEM, SAIU] = [id(41), id(42), id(43), id(44), id(45), id(46)];
await db.exec(`
insert into auth.users select unnest(array['${ADMIN}','${COORD}','${ATEND}','${FIN}','${TEC}','${TEC2}','${MAE}','${PAI}','${OUTRA}']::uuid[]);
insert into public.training_locations values ('${FUNCEL}', 'Núcleo Funcel'), ('${PUC}', 'Núcleo PUC'), ('${VAZIO}', 'Núcleo Alphaville');
insert into public.teams values ('${SUB16}', 'Sub-16 Funcel', '${FUNCEL}', true), ('${ADULTO}', 'Adulto PUC', '${PUC}', true),
  ('${ESCOLINHA}', 'Escolinha Funcel', '${FUNCEL}', true), ('${PARADA}', 'Equipe parada', '${VAZIO}', true);
insert into public.team_coaches values ('${SUB16}', '${TEC}'), ('${ADULTO}', '${TEC2}');
insert into public.profiles values ('${TEC}', 'MARCOS SOUZA'), ('${COORD}', 'Carla Dias');
insert into public.v2_staff_stub values ('${ADMIN}', 'admin'), ('${COORD}', 'coordination'), ('${ATEND}', 'attendance'), ('${FIN}', 'finance'),
  ('${TEC}', 'coach'), ('${TEC2}', 'coach');
insert into public.athletes values ('${ANA}', '${SUB16}', 'Ana Lima', true), ('${BIA}', '${SUB16}', 'Bia Lima', true),
  ('${CAIO}', '${ADULTO}', 'Caio Rocha', true), ('${DUDA}', '${ESCOLINHA}', 'Duda Alves', true),
  ('${SEM}', null, 'Sem Equipe', true), ('${SAIU}', '${SUB16}', 'Saiu Antes', false);
-- Mãe e pai das irmãs Ana e Bia; Outra é de Caio
insert into public.link_stub values ('${MAE}', '${ANA}'), ('${MAE}', '${BIA}'), ('${PAI}', '${ANA}'), ('${PAI}', '${BIA}'), ('${OUTRA}', '${CAIO}');
insert into public.v2_athlete_access select uid, athlete, 'guardian' from public.link_stub;
-- Linha de técnico sem equipe: "not in" com NULL deixaria passar qualquer equipe
insert into public.team_coaches values (null, '${TEC}');
`);

const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => (await q(sql + ' r', args))[0].r;
const fails = async (p, re) => { try { await p; } catch (e) { assert.match(e.message, re); return; } assert.fail('deveria falhar: ' + re); };
const send = (title, body, scope, target = null) => one('select public.announcement_send($1, $2, $3, $4)', [title, body, scope, target]);

// Quem envia: administração e coordenação para qualquer público; técnico só para equipe dele; atendimento e financeiro não
await as(ATEND); await fails(send('Aviso geral', 'Texto', 'all'), /não envia comunicados/);
await as(FIN); await fails(send('Aviso geral', 'Texto', 'all'), /não envia comunicados/);
await as(TEC);
await fails(send('Aviso geral', 'Texto', 'all'), /só para as próprias equipes/);
await fails(send('Aviso núcleo', 'Texto', 'location', FUNCEL), /só para as próprias equipes/);
await fails(send('Outra equipe', 'Texto', 'team', ADULTO), /só para as próprias equipes/);
let r = await send('  Treino de sábado  ', 'Amanhã o treino começa às 9h.\nTragam garrafa.', 'team', SUB16);
assert.equal(r.recipients, 2, 'Ana e Bia; quem saiu não recebe');
const tecAnn = r.id;

await as(COORD);
await fails(send('Oi', 'Texto', 'all'), /Título: de 3 a 120/);
await fails(send('Aviso', ' ', 'all'), /Texto: até 2.000/);
await fails(send('Aviso', 'x'.repeat(2001), 'all'), /Texto: até 2.000/);
await fails(send('Aviso', 'Texto', 'team'), /Escolha o núcleo ou a equipe/);
await fails(send('Aviso', 'Texto', 'location', VAZIO), /Nenhum atleta ativo/);
assert.equal((await q('select count(*)::int n from public.v2_announcements'))[0].n, 1, 'envio recusado não deixa rastro');
r = await send('Recesso de fim de ano', 'Sem treinos de 22/12 a 05/01.', 'all');
assert.equal(r.recipients, 5, 'todos os ativos, inclusive sem equipe');
assert.equal(r.reachable, 3, 'Duda e Sem Equipe não têm conta ligada');
const allAnn = r.id;
r = await send('Quadra da Funcel', 'A quadra estará em reforma.', 'location', FUNCEL);
assert.equal(r.recipients, 3, 'Sub-16 e Escolinha da Funcel');
const funcelAnn = r.id;
const label = (await q('select sender_label, title from public.v2_announcements where id = $1', [tecAnn]))[0];
assert.deepEqual(label, { sender_label: 'Técnico(a) Marcos', title: 'Treino de sábado' });

// Área do Atleta: vê só o que chegou aos próprios atletas; dois filhos = um comunicado só
await as(MAE);
let mine = await one('select public.my_announcements()');
assert.deepEqual(mine.map(x => x.id).sort(), [tecAnn, allAnn, funcelAnn].map(String).map(Number).sort());
assert.equal(mine.find(x => x.id === tecAnn).athletes.length, 2);
assert.ok(mine.every(x => !x.read));
assert.match(mine.find(x => x.id === tecAnn).body, /\nTragam garrafa/, 'quebra de linha preservada');
await as(OUTRA);
assert.deepEqual((await one('select public.my_announcements()')).map(x => x.id), [allAnn], 'Caio: só o geral');

// Abrir marca lido para o atleta; o pai, com outra conta, já vê lido
await as(MAE);
assert.equal((await one('select public.announcement_read($1)', [tecAnn])).marked, 2);
assert.equal((await one('select public.announcement_read($1)', [tecAnn])).marked, 0, 'segunda vez não muda nada');
await as(PAI);
assert.equal((await one('select public.my_announcements()')).find(x => x.id === tecAnn).read, true);
await as(OUTRA);
assert.equal((await one('select public.announcement_read($1)', [tecAnn])).marked, 0, 'quem não recebeu não marca');

// Huddle: técnico vê só leitura das equipes dele, inclusive no comunicado geral
await as(TEC);
let panel = await one('select public.announcements_panel()');
assert.equal(panel.can_send_all, false); assert.deepEqual(panel.locations, []);
assert.deepEqual(panel.teams.map(t => t.name), ['Sub-16 Funcel']);
const geral = panel.items.find(x => x.id === allAnn);
assert.deepEqual([geral.total, geral.read], [2, 0], 'no geral, só Ana e Bia contam');
assert.deepEqual([panel.items.find(x => x.id === tecAnn).total, panel.items.find(x => x.id === tecAnn).read], [2, 2]);
let detail = await one('select public.announcement_detail($1)', [allAnn]);
assert.deepEqual(detail.map(d => d.name).sort(), ['Ana Lima', 'Bia Lima']);
await as(TEC2);
assert.deepEqual((await one('select public.announcements_panel()')).items.map(x => x.id), [allAnn], 'outro técnico não vê o da Sub-16');
await fails(q('select public.announcement_detail($1)', [tecAnn]), /não encontrado/);

// Atendimento e financeiro leem tudo; quem não leu vem primeiro
await as(MAE); await one('select public.announcement_read($1)', [allAnn]);
await as(ATEND);
panel = await one('select public.announcements_panel()');
assert.equal(panel.can_send, false);
assert.deepEqual(['total', 'reachable', 'read'].map(k => panel.items.find(x => x.id === allAnn)[k]), [5, 3, 2]);
detail = await one('select public.announcement_detail($1)', [allAnn]);
assert.equal(detail[0].read_at, null); assert.ok(detail.at(-1).read_at, 'lidos no fim');
assert.deepEqual(detail.filter(d => !d.access).map(d => d.name).sort(), ['Duda Alves', 'Sem Equipe'], 'sem acesso aparece à parte');
await as(FIN); assert.equal((await one('select public.announcements_panel()')).items.length, 3);
await as(OUTRA); await fails(q('select public.announcements_panel()'), /não vê comunicados/);

// Tirar do ar: quem enviou, administração ou coordenação; some da Área do Atleta
await as(TEC2); await fails(q('select public.announcement_archive($1)', [allAnn]), /Só quem enviou/);
await as(TEC); await fails(q('select public.announcement_archive($1)', [allAnn]), /Só quem enviou/);
await one('select public.announcement_archive($1)', [tecAnn]);
await as(ADMIN); await one('select public.announcement_archive($1)', [funcelAnn]);
assert.equal((await one('select public.announcements_panel()')).items.find(x => x.id === funcelAnn).archived, true, 'registro fica');
await as(MAE);
assert.deepEqual((await one('select public.my_announcements()')).map(x => x.id), [allAnn]);
assert.equal((await one('select public.announcement_read($1)', [funcelAnn])).marked, 0, 'tirado do ar não marca leitura');

// Permissões
const priv = (await q(`select has_table_privilege('authenticated', 'public.v2_announcement_recipients', 'select') t,
  has_function_privilege('anon', 'public.my_announcements()', 'execute') a,
  has_function_privilege('authenticated', 'public.announcement_send(text, text, text, uuid)', 'execute') u,
  has_function_privilege('authenticated', 'private.ann_coach_teams()', 'execute') p`))[0];
assert.deepEqual(priv, { t: false, a: false, u: true, p: false });

console.log('080: comunicados por público, leitura por atleta, técnico restrito às próprias equipes.');
