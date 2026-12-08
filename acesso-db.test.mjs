// Acesso à Área do Atleta com CPF — migração 084 em PostgreSQL descartável (PGlite em .verification).
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const m049 = readFileSync('supabase/migrations/049_rematricula_2027.sql', 'utf8');
const piece = (src, start) => { const i = src.indexOf(start); const j = src.indexOf('$$;', i); assert.ok(i >= 0 && j > i, start); return src.slice(i, j + 3); };
const m015 = readFileSync('supabase/migrations/015_v2_athlete_portal.sql', 'utf8');
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth; create schema extensions;
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz default now());
create table auth.identities(user_id uuid, provider text);
create function extensions.digest(p text, alg text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function extensions.gen_random_bytes(n int) returns bytea language sql volatile as $$
  select substring(decode(md5(random()::text) || md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;
create table public.teams(id uuid primary key, name text);
create table public.profiles(id uuid primary key, full_name text);
create table public.athletes(id uuid primary key, team_id uuid, full_name text not null, birth_date date, is_active boolean default true,
  cpf text, email text, phone text, parent_name text, parent_cpf text, parent_email text, parent_phone text);
create table public.v2_athlete_access(user_id uuid not null references auth.users(id) on delete cascade,
  athlete_id uuid not null references public.athletes(id) on delete cascade, relation text not null check (relation in ('self','guardian')),
  created_at timestamptz not null default now(), primary key (user_id, athlete_id));
create table public.v2_staff_stub(uid uuid primary key, role text);
create function private.v2_role() returns text language sql stable as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
${piece(m049, 'create or replace function private.reenroll_digits')}
${piece(m049, 'create or replace function private.reenroll_phone')}
${piece(m015, 'create or replace function private.v2_portal_link')}
`);
const mig = () => db.exec(readFileSync('supabase/migrations/084_acesso_com_cpf.sql', 'utf8'));
await mig(); await mig(); // pode rodar de novo

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = id(1);
const [ADMIN, COORD, ATEND, FIN, TEC] = [id(21), id(22), id(23), id(24), id(25)];
const [MAE, CARLA, OUTRA, SEMGOOGLE, PAI] = [id(31), id(32), id(33), id(34), id(35)];
const [BIA, CAIO, CARLA_A, SEMCPF, DUDA, SAIU] = [id(41), id(42), id(43), id(44), id(45), id(46)];
// CPFs de teste (dígitos verificadores válidos, sem relação com pessoas)
const CPF_MAE = '52998224725', CPF_CARLA = '39053344705', CPF_BIA = '11144477735', CPF_PAI = '15350946056';
const kidBirth = new Date().getFullYear() - 12 + '-05-10';
await db.exec(`
insert into auth.users(id, email) values ('${ADMIN}','admin@x'), ('${COORD}','coord@x'), ('${ATEND}','atend@x'), ('${FIN}','fin@x'), ('${TEC}','tec@x'),
  ('${MAE}','paula@x'), ('${CARLA}','carla@x'), ('${OUTRA}','outra@x'), ('${SEMGOOGLE}','paula2@x'), ('${PAI}','pai@x');
insert into auth.identities select id, 'google' from auth.users where id <> '${SEMGOOGLE}';
insert into auth.identities values ('${SEMGOOGLE}', 'email');
insert into public.teams values ('${T}', 'Sub-13');
insert into public.profiles values ('${ATEND}', 'Ana Atendimento'), ('${COORD}', 'Carla Coord');
insert into public.v2_staff_stub values ('${ADMIN}','admin'), ('${COORD}','coordination'), ('${ATEND}','attendance'), ('${FIN}','finance'), ('${TEC}','coach');
insert into public.athletes(id, team_id, full_name, birth_date, cpf, email, phone, parent_name, parent_cpf, parent_email, parent_phone) values
  ('${BIA}', '${T}', 'Bia Lima', '${kidBirth}', '${CPF_BIA}', 'bia@x', null, 'Paula Lima', '${CPF_MAE}', 'Paula@X ', '(41) 97777-1111'),
  ('${CAIO}', '${T}', 'Caio Lima', null, null, null, null, 'Paula Lima', '${CPF_MAE}', 'paula@x', '41977771111'),
  ('${CARLA_A}', '${T}', 'Carla Dias', '1990-01-01', '${CPF_CARLA}', 'carla@x', '41955550000', null, null, null, null),
  ('${SEMCPF}', '${T}', 'Duda Sem', '${kidBirth}', null, null, null, 'Pai Sem', null, 'pai@x', '41966660000'),
  ('${DUDA}', '${T}', 'Duda Rocha', '${kidBirth}', null, null, null, 'Rui Rocha', '${CPF_PAI}', null, '41933330000');
insert into public.athletes(id, team_id, full_name, birth_date, cpf, email, is_active) values ('${SAIU}', '${T}', 'Ex Atleta', '1990-01-01', '${CPF_CARLA}', 'carla@x', false);
`);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const status = async (link = null) => (await q('select public.access_status($1) r', [link]))[0].r;
const confirm = async (cpf, link = null) => (await q('select public.access_confirm($1, $2) r', [cpf, link]))[0].r;
const create = async ids => (await q('select public.access_link_create($1::uuid[]) r', [ids]))[0].r;
const panel = async () => (await q('select public.access_panel() r'))[0].r;
const undo = async logId => (await q('select public.access_undo($1) r', [logId]))[0].r;
const fails = (p, re, msg) => assert.rejects(p, e => re.test(e.message), msg);
const links = async uid => (await q('select athlete_id, relation from public.v2_athlete_access where user_id = $1 order by athlete_id', [uid]));
const portal = async (uid, a) => { await as(uid); return (await q('select private.v2_portal_link($1) r', [a]))[0].r; };
const clearAttempts = () => db.exec('delete from private.access_attempts');

// Sem conta: nada
await as(null);
await fails(status(), /Entre com sua conta Google/);
await fails(confirm(CPF_MAE), /Entre com sua conta Google/);

// Equipe: só admin, coordenação e atendimento
for (const uid of [FIN, TEC, MAE]) {
  await as(uid);
  await fails(panel(), /não vê os acessos/, 'perfil ' + uid);
  await fails(create([BIA]), /não envia links/);
  await fails(undo(1), /não desfaz/);
}

// ─── Caminho do e-mail ───
// Responsável com o e-mail do cadastro (maiúsculas e espaços não importam): pode confirmar, mas nada sem CPF
await as(MAE);
let s = await status();
assert.deepEqual(s, { link: null, can_confirm: true, locked: false, linked: 0 });
let r = await confirm('');
assert.deepEqual(r, { ok: false, error: 'O CPF não confere com o cadastro. Confira e tente de novo.' }, 'CPF vazio nunca confere');
r = await confirm(CPF_BIA);
assert.equal(r.ok, false, 'menor: o CPF do próprio atleta não serve, só o do responsável');
assert.ok(!JSON.stringify(r).includes('Bia'), 'erro não revela nomes');
r = await confirm('529.982.247-25');
assert.deepEqual(r, { ok: true, linked: 2, names: ['Bia', 'Caio'], pending: 0 }, 'irmãos do mesmo e-mail, inclusive sem data de nascimento');
assert.deepEqual(await links(MAE), [{ athlete_id: BIA, relation: 'guardian' }, { athlete_id: CAIO, relation: 'guardian' }]);
assert.equal(await portal(MAE, BIA), true); assert.equal(await portal(MAE, CAIO), true);
await as(MAE);
assert.deepEqual(await status(), { link: null, can_confirm: false, locked: false, linked: 2 });
r = await confirm(CPF_MAE);
assert.equal(r.ok, false, 'nada mais a liberar');
assert.match(r.error, /Peça o link de acesso/);

// Adulto: só o próprio CPF; atleta inativo com o mesmo e-mail fica de fora
await as(CARLA);
assert.equal((await confirm(CPF_MAE)).ok, false);
r = await confirm(CPF_CARLA);
assert.deepEqual(r, { ok: true, linked: 1, names: ['Carla'], pending: 0 });
assert.deepEqual(await links(CARLA), [{ athlete_id: CARLA_A, relation: 'self' }]);
assert.equal(await portal(CARLA, CARLA_A), true);

// Conta que não é Google não usa o caminho do e-mail
await as(SEMGOOGLE);
await db.exec(`update auth.users set email = 'pai@x' where id = '${SEMGOOGLE}'`);
assert.equal((await status()).can_confirm, false);

// Menor sem CPF do responsável no cadastro: e-mail confere, mas nenhum CPF libera
await as(PAI);
assert.equal((await status()).can_confirm, true);
assert.equal((await confirm(CPF_PAI)).ok, false);
assert.equal((await confirm('00000000000')).ok, false);

// Limite por conta: 5 erros em 30 minutos travam, mesmo com o CPF certo
await clearAttempts();
await as(OUTRA);
assert.match((await confirm('11111111111')).error, /Peça o link/, 'sem cadastro para liberar: não há o que adivinhar');
await as(PAI);
for (let i = 0; i < 5; i++) await confirm('11111111111');
assert.equal((await status()).locked, true);
assert.match((await confirm(CPF_PAI)).error, /Muitas tentativas/);
await clearAttempts();

// ─── Caminho do link ───
await as(ATEND);
const L1 = await create([DUDA]);
assert.equal(L1.ok, true); assert.equal(typeof L1.token, 'string'); assert.ok(L1.token.length >= 40);
assert.deepEqual(L1.contact, { phone: '41933330000', name: 'Rui Rocha' }, 'menor: WhatsApp do responsável');
assert.deepEqual(L1.athletes, ['Duda']); assert.equal(L1.cpf_missing, false); assert.equal(L1.minor, true);
assert.equal((await q('select count(*)::int n from private.access_links where token_hash = extensions.digest($1, \'sha256\')', [L1.token]))[0].n, 1, 'só o hash fica guardado');
assert.equal((await q("select count(*)::int n from private.access_links where encode(token_hash, 'escape') like '%' || $1 || '%'", [L1.token.slice(0, 12)]))[0].n, 0);
assert.equal((await create([SEMCPF])).cpf_missing, true, 'avisa quando o cadastro não tem o CPF que libera');
await fails(create([SAIU]), /1 a 10 atletas ativos/);
await fails(create([]), /1 a 10 atletas ativos/);

// Link desconhecido não revela nada; o link certo pede o CPF sem mostrar nomes
await as(OUTRA);
assert.deepEqual(await status('nao-existe'), { link: 'invalido', can_confirm: false, locked: false, linked: 0 });
s = await status(L1.token);
assert.deepEqual(s, { link: 'ok', can_confirm: true, locked: false, linked: 0 });
assert.ok(!JSON.stringify(s).includes('Duda'));
// CPF errado conta no link; 5 erros tiram o link do ar
for (let i = 0; i < 4; i++) { await clearAttempts(); assert.equal((await confirm('11111111111', L1.token)).ok, false); }
assert.equal((await q('select failures, revoked_at is null ativo from private.access_links where token_hash = extensions.digest($1, \'sha256\')', [L1.token]))[0].failures, 4);
await clearAttempts();
await confirm('11111111111', L1.token);
assert.equal((await status(L1.token)).link, 'invalido', 'link bloqueado depois de 5 erros');
assert.match((await confirm(CPF_PAI, L1.token)).error, /Peça o link de acesso/, 'nem o CPF certo usa um link bloqueado');
await clearAttempts();
await as(ATEND);
let pn = await panel();
assert.equal(pn.pending.find(x => x.id === DUDA).last_link.state, 'bloqueado');

// Novo link: o anterior (não usado) sai do ar
const L2 = await create([DUDA]);
const L3 = await create([DUDA]);
await as(OUTRA);
assert.equal((await status(L2.token)).link, 'invalido', 'link antigo substituído');
// Primeira conta que confirma fica com o link; outra conta não usa mais
r = await confirm(CPF_PAI, L3.token);
assert.deepEqual(r, { ok: true, linked: 1, names: ['Duda'], pending: 0 });
assert.deepEqual(await links(OUTRA), [{ athlete_id: DUDA, relation: 'guardian' }]);
assert.equal(await portal(OUTRA, DUDA), true);
await as(OUTRA);
assert.equal((await status(L3.token)).link, 'concluido');
await as(CARLA);
assert.equal((await status(L3.token)).link, 'usado');
assert.equal((await confirm(CPF_PAI, L3.token)).ok, false);
assert.deepEqual(await links(CARLA), [{ athlete_id: CARLA_A, relation: 'self' }], 'segunda conta não ganha nada');

// Link para irmãos: a conta dona confirma um de cada vez se os CPFs forem diferentes; expira em 7 dias
await as(COORD);
const L4 = await create([BIA, SEMCPF]);
assert.equal(L4.cpf_missing, true);
await db.exec(`update private.access_links set expires_at = now() - interval '1 minute' where token_hash = extensions.digest('${L4.token}', 'sha256')`);
await as(CARLA);
assert.equal((await status(L4.token)).link, 'expirado');
assert.equal((await confirm(CPF_MAE, L4.token)).ok, false, 'link expirado não libera');

// ─── Huddle: acessos novos e desfazer ───
await as(ATEND);
pn = await panel();
assert.ok(!pn.pending.some(x => [BIA, CAIO, CARLA_A, DUDA].includes(x.id)), 'quem já tem acesso sai da lista');
assert.ok(!pn.pending.some(x => x.id === SAIU), 'inativo fora');
const semcpf = pn.pending.find(x => x.id === SEMCPF);
assert.equal(semcpf.cpf_ok, false); assert.equal(semcpf.minor, true); assert.deepEqual(semcpf.contact, { phone: '41966660000', name: 'Pai Sem' });
assert.equal(pn.recent.length, 4);
const viaLink = pn.recent.find(x => x.name === 'Duda Rocha');
assert.equal(viaLink.method, 'link'); assert.equal(viaLink.sent_by, 'Ana Atendimento'); assert.equal(viaLink.email, 'outra@x');
assert.equal(pn.recent.find(x => x.name === 'Bia Lima').method, 'email');

// Desfazer: tira o acesso, bloqueia a conta para o atleta nos dois caminhos e tira o link do ar
r = await undo(viaLink.id);
assert.deepEqual(r, { ok: true });
await fails(undo(viaLink.id), /já foi desfeito/);
assert.deepEqual(await links(OUTRA), []);
await as(OUTRA);
assert.equal((await status(L3.token)).link, 'invalido');
await as(ATEND);
const L5 = await create([DUDA]);
await as(OUTRA);
assert.equal((await status(L5.token)).can_confirm, false, 'conta desfeita não volta nem com link novo');
assert.equal((await confirm(CPF_PAI, L5.token)).ok, false);
// Outra conta pode usar o link novo
await as(PAI);
await clearAttempts();
assert.equal((await confirm(CPF_PAI, L5.token)).linked, 1);
// Desfazer pelo e-mail também bloqueia o e-mail
await as(ATEND);
const bia = (await panel()).recent.find(x => x.name === 'Bia Lima' && !x.undone);
await undo(bia.id);
await as(MAE);
assert.deepEqual(await links(MAE), [{ athlete_id: CAIO, relation: 'guardian' }]);
assert.equal((await status()).can_confirm, false, 'Bia não volta pelo e-mail');
await as(ATEND);
pn = await panel();
assert.equal(pn.recent.find(x => x.id === bia.id).undone, true);

// Sem acesso direto às tabelas
for (const t of ['public.v2_access_log', 'private.access_links', 'private.access_attempts', 'private.access_blocks']) {
  const g = (await q(`select has_table_privilege('authenticated', '${t}', 'select') a, has_table_privilege('anon', '${t}', 'select') b`))[0];
  assert.deepEqual(g, { a: false, b: false }, t);
}
for (const f of ['public.access_status(text)', 'public.access_confirm(text,text)', 'public.access_link_create(uuid[])', 'public.access_panel()', 'public.access_undo(bigint)']) {
  const g = (await q(`select has_function_privilege('anon', '${f}', 'execute') a, has_function_privilege('authenticated', '${f}', 'execute') b`))[0];
  assert.deepEqual(g, { a: false, b: true }, f);
}
for (const f of ['private.access_google_email()', 'private.access_locked()', 'private.access_staff()']) {
  assert.equal((await q(`select has_function_privilege('authenticated', '${f}', 'execute') a`))[0].a, false, f);
}
console.log('acesso-db: ok');
