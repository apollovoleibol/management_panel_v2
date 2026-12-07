// Pedido de uniformes — migração 079 em PostgreSQL descartável (PGlite em .verification). Uso: node uniformes-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth; create schema storage;
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create table public.teams(id uuid primary key default gen_random_uuid(), name text, is_active boolean default true);
create table public.athletes(id uuid primary key default gen_random_uuid(), team_id uuid, full_name text not null, birth_date date,
  is_active boolean default true, cpf text, parent_cpf text, parent_name text, phone text, parent_phone text);
create table public.v2_athlete_access(user_id uuid, athlete_id uuid);
create table public.v2_staff_stub(uid uuid primary key, role text);
create function private.v2_role() returns text language sql stable as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
-- Regra real da 047 para Mensalidades: só administração e financeiro (o técnico nunca)
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable as $$
  select coalesce(p_page = 'billing' and private.v2_role() in ('admin', 'finance'), false) $$;
create function private.v2_portal_link(p_athlete uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.v2_athlete_access x where x.user_id = auth.uid() and x.athlete_id = p_athlete) $$;
create table public.billing_audit_log(id bigserial primary key, env text, actor uuid, action text not null
  check (action in ('create','charge','charge_cancel')), athlete_id uuid, value_cents int, detail jsonb, at timestamptz default now());
`);
await db.exec(readFileSync('supabase/migrations/079_uniformes.sql', 'utf8'));
const M082 = readFileSync('supabase/migrations/082_uniformes_previsao_entrega.sql', 'utf8');
await db.exec(M082);
await db.exec(M082); // pode rodar de novo
await db.exec(`grant usage on schema private, auth to authenticated; grant select on public.app_user, public.v2_staff_stub, public.v2_athlete_access to authenticated;`);

const ADMIN = 'bbbbbbbb-0000-4000-8000-000000000001', FIN = 'bbbbbbbb-0000-4000-8000-000000000002', COACH = 'bbbbbbbb-0000-4000-8000-000000000003';
const FAMILY = 'cccccccc-0000-4000-8000-000000000001', OTHER = 'cccccccc-0000-4000-8000-000000000002';
const T1 = '11111111-1111-4111-8111-111111111111', T2 = '22222222-2222-4222-8222-222222222222';
const K1 = 'aaaaaaaa-0000-4000-8000-000000000001', K2 = 'aaaaaaaa-0000-4000-8000-000000000002', K3 = 'aaaaaaaa-0000-4000-8000-000000000003';
await db.exec(`
insert into public.v2_staff_stub values ('${ADMIN}', 'admin'), ('${FIN}', 'finance'), ('${COACH}', 'coach');
insert into public.teams(id, name) values ('${T1}', 'Equipe Collins'), ('${T2}', 'Escolinha B');
insert into public.athletes(id, team_id, full_name, birth_date) values ('${K1}', '${T1}', 'Lucas Lima', '2012-05-10'), ('${K2}', '${T2}', 'Bia Lima', '2016-03-02'),
  ('${K3}', '${T1}', 'Outro Atleta', '2011-01-01');
insert into public.v2_athlete_access values ('${FAMILY}', '${K1}'), ('${FAMILY}', '${K2}'), ('${OTHER}', '${K3}');
`);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
// Pessoa logada = papel authenticated (RLS vale); null = chave de serviço (superusuário, como as funções do servidor)
const as = async uid => { await db.exec('reset role'); await db.query('update public.app_user set uid = $1', [uid]); if (uid) await db.exec('set role authenticated'); };
const fails = (p, re, msg) => assert.rejects(p, e => re.test(e.message), msg);
const portal = async () => (await q('select public.uniform_portal() as r'))[0].r;
const today = (await q(`select private.uniform_today()::text as d`))[0].d;
const plus = (n) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// ─── Administração cadastra o período (rascunho) e as peças ───
await as(ADMIN);
const [{ id: P }] = await q(`insert into public.uniform_periods(title, closes_on, team_ids, supplier, delivery_on, pickup_note)
  values ('Uniformes Apollo | JAN 2027', $1, $2, 'Fornecedor X', $3, 'Retirada na secretaria do núcleo') returning id`, [plus(10), `{${T1}}`, plus(40)]);
await fails(q(`update public.uniform_periods set delivery_on = $2 where id = $1`, [P, plus(9)]), /delivery_after_close/, 'entrega antes do encerramento é recusada');
await fails(q(`update public.uniform_periods set status = 'aberto' where id = $1`, [P]), /pelo menos uma peça/, 'não abre sem peça');
const [{ id: CAM }] = await q(`insert into public.uniform_items(period_id, kind, name, sizes, price_cents, size_chart, position)
  values ($1, 'treino', 'Camiseta de treino', '{PP,P,M,G,GG}', 8900, '{"columns":["Tamanho","Largura (cm)"],"rows":[["P","48"],["M","51"]]}', 1) returning id`, [P]);
const [{ id: JOGO }] = await q(`insert into public.uniform_items(period_id, kind, name, sizes, price_cents, position)
  values ($1, 'jogo', 'Camisa de jogo', '{P,M,G}', 15000, 2) returning id`, [P]);
const [{ id: OFF }] = await q(`insert into public.uniform_items(period_id, kind, name, sizes, price_cents, active) values ($1, 'treino', 'Fora de linha', '{U}', 1000, false) returning id`, [P]);

// Fechado (rascunho): a Área do Atleta não mostra nada para comprar
await as(FAMILY);
assert.deepEqual((await portal()).periods, [], 'rascunho não aparece');
await as(ADMIN);
await fails(q(`update public.uniform_periods set closes_on = $2, status = 'aberto' where id = $1`, [P, plus(-1)]), /encerramento já passou/);
await q(`update public.uniform_periods set status = 'aberto' where id = $1`, [P]);
assert.ok((await q(`select opened_at from public.uniform_periods where id = $1`, [P]))[0].opened_at, 'abertura registrada');

// ─── Área do Atleta: só vê o período das equipes liberadas, só os próprios atletas e sem fornecedor ───
await as(FAMILY);
let r = await portal();
assert.equal(r.periods.length, 1);
assert.deepEqual(r.periods[0].athlete_ids, [K1], 'Escolinha B fora da lista de equipes');
assert.deepEqual(r.periods[0].items.map(i => i.name), ['Camiseta de treino', 'Camisa de jogo'], 'peça inativa não aparece');
assert.equal(r.periods[0].items[0].size_chart.rows[1][0], 'M');
assert.ok(!('supplier' in r.periods[0]), 'fornecedor não vai para a Área do Atleta');
assert.equal(r.periods[0].delivery_on, plus(40), 'previsão de entrega é a data');
assert.ok(!('production_days' in r.periods[0]), 'dias de produção não vão mais para a Área do Atleta');
// O responsável não lê as tabelas diretamente nem cria pedido sozinha
assert.equal((await q('select count(*)::int n from public.uniform_items'))[0].n, 0, 'RLS: responsável não lê peças direto');
const priv = async (fn, role) => (await q(`select has_function_privilege($1, $2, 'execute') as ok`, [role, fn]))[0].ok;
assert.equal(await priv('public.uniform_order_prepare(uuid,uuid,jsonb,text,uuid,text)', 'authenticated'), false);
assert.equal(await priv('public.uniform_order_sync(text,text,integer)', 'authenticated'), false);
assert.equal(await priv('public.uniform_order_prepare(uuid,uuid,jsonb,text,uuid,text)', 'service_role'), true);
assert.equal(await priv('public.uniform_portal()', 'anon'), false);
// Outro responsável não vê o período nem os pedidos desta
await as(OTHER);
assert.deepEqual((await portal()).periods[0].athlete_ids, [K3]);

// ─── Servidor cria o pedido com o preço do banco ───
await as(null);
const prepare = (athlete, items, method = 'PIX') => q(`select public.uniform_order_prepare($1, $2, $3::jsonb, $4, $5, 'sandbox') as r`,
  [athlete, P, JSON.stringify(items), method, FAMILY]).then(x => x[0].r);
await fails(prepare(K2, [{ itemId: CAM, size: 'M', quantity: 1 }]), /não está aberta para a equipe/, 'equipe fora da lista');
await fails(prepare(K1, [{ itemId: CAM, size: 'XG', quantity: 1 }]), /Escolha um tamanho de Camiseta/, 'tamanho inexistente');
await fails(prepare(K1, [{ itemId: OFF, size: 'U', quantity: 1 }]), /não está mais disponível/, 'peça inativa');
await fails(prepare(K1, [{ itemId: CAM, size: 'M', quantity: 11 }]), /Quantidade inválida/);
await fails(prepare(K1, [{ itemId: CAM, size: 'M' }, { itemId: CAM, size: 'M' }]), /duas vezes/);
await fails(prepare(K1, []), /pelo menos uma peça/);
await fails(prepare(K1, [{ itemId: CAM, size: 'M', quantity: 1 }], 'BOLETO'), /Pix ou cartão/);
assert.equal((await q('select count(*)::int n from public.uniform_orders'))[0].n, 0, 'recusas não deixam pedido para trás');
const o1 = await prepare(K1, [{ itemId: CAM, size: 'M', quantity: 2, price_cents: 1 }, { itemId: JOGO, size: 'G', quantity: 1 }]);
assert.equal(o1.totalCents, 2 * 8900 + 15000, 'preço do banco; o preço enviado é ignorado');
assert.equal(o1.dueDate, plus(3));
await fails(prepare(K1, [{ itemId: CAM, size: 'P', quantity: 1 }]), /aguardando pagamento/, 'um pedido em aberto por vez');
await q(`update public.uniform_orders set asaas_payment_id = 'pay_1' where id = $1`, [o1.orderId]);

// Mudar o preço depois não mexe no pedido feito
await as(ADMIN);
await q(`update public.uniform_items set price_cents = 9900 where id = $1`, [CAM]);
assert.equal((await q(`select sum(unit_cents * quantity)::int s from public.uniform_order_items where order_id = $1`, [o1.orderId]))[0].s, 32800);

// ─── O responsável vê o pedido; outro responsável não ───
await as(FAMILY);
r = await portal();
assert.equal(r.orders.length, 1);
assert.equal(r.orders[0].status, 'pedido');
assert.equal(r.orders[0].items.length, 2);
assert.equal(r.orders[0].delivery_on, plus(40), 'o pedido mostra a previsão de entrega do período');
await as(OTHER);
assert.equal((await portal()).orders.length, 0);

// ─── Equipe: técnico não vê pedidos nem valores; financeiro vê; só a administração (edição) muda situação ───
await as(COACH);
assert.equal((await q('select count(*)::int n from public.uniform_orders'))[0].n, 0, 'técnico não lê pedidos');
assert.equal((await q('select count(*)::int n from public.uniform_items'))[0].n, 0, 'técnico não lê preços');
await fails(q('select public.uniform_panel($1)', [P]), /Acesso negado/);
await fails(q('select * from public.uniform_size_grid($1)', [P]), /Acesso negado/);
await fails(q(`update public.uniform_items set price_cents = 1 where id = $1 returning id`, [CAM]).then(x => { if (!x.length) throw new Error('Acesso negado (RLS)'); }), /Acesso negado/);
await as(FIN);
assert.equal((await q('select public.uniform_panel($1) as r', [P]))[0].r.length, 1, 'financeiro vê');
assert.equal((await q('select public.uniform_order_set_status($1, $2) as n', [[o1.orderId], 'em_producao']))[0].n, 0, 'financeiro edita, mas pedido não pago não anda');
await as(ADMIN);
let panel = (await q('select public.uniform_panel($1) as r', [P]))[0].r;
assert.equal(panel[0].athlete_name, 'Lucas Lima'); assert.equal(panel[0].team_name, 'Equipe Collins');
assert.ok(!JSON.stringify(panel).includes('cpf'), 'painel sem CPF');
// Pedido não pago não anda
assert.equal((await q('select public.uniform_order_set_status($1, $2) as n', [[o1.orderId], 'entregue']))[0].n, 0, 'sem pagamento, não entrega');
assert.deepEqual((await q('select * from public.uniform_size_grid($1)', [P])), [], 'grade só conta pagos');

// ─── Aviso do Asaas: pago (idempotente) ───
await as(null);
const sync = (pay, st, v) => q('select public.uniform_order_sync($1, $2, $3) as r', [pay, st, v]).then(x => x[0].r);
assert.equal(await sync('pay_x', 'RECEIVED', 100), 'unknown');
assert.equal(await sync('pay_1', 'PENDING', 32800), 'ignored');
assert.equal(await sync('pay_1', 'RECEIVED', 32800), 'paid');
assert.equal(await sync('pay_1', 'CONFIRMED', 32800), 'already');
const row = async id => (await q('select * from public.uniform_orders where id = $1', [id]))[0];
assert.equal((await row(o1.orderId)).status, 'pago'); assert.equal((await row(o1.orderId)).paid_cents, 32800);
assert.equal(await sync('pay_1', 'DELETED', null), 'ignored', 'pago não volta a cancelado por remoção');

// Segundo pedido (outro responsável) e um pedido removido no Asaas
const o2 = await q(`select public.uniform_order_prepare($1, $2, $3::jsonb, 'CREDIT_CARD', $4, 'sandbox') as r`,
  [K3, P, JSON.stringify([{ itemId: CAM, size: 'M', quantity: 1 }, { itemId: CAM, size: 'PP', quantity: 3 }]), OTHER]).then(x => x[0].r);
assert.equal(o2.totalCents, 4 * 9900, 'preço novo para pedido novo');
await q(`update public.uniform_orders set asaas_payment_id = 'pay_2' where id = $1`, [o2.orderId]);
assert.equal(await sync('pay_2', 'RECEIVED', 39600), 'paid');
const o3 = await prepare(K1, [{ itemId: JOGO, size: 'P', quantity: 1 }]);
await q(`update public.uniform_orders set asaas_payment_id = 'pay_3' where id = $1`, [o3.orderId]);
assert.equal(await sync('pay_3', 'DELETED', null), 'canceled');
assert.equal((await row(o3.orderId)).status, 'cancelado');
await as(FAMILY);
assert.equal((await portal()).orders.length, 1, 'cancelado some da Área do Atleta');

// ─── Grade de tamanhos: por peça, na ordem dos tamanhos cadastrados ───
await as(ADMIN);
const grid = await q('select item_name, size, quantity::int from public.uniform_size_grid($1)', [P]);
assert.deepEqual(grid.map(g => [g.item_name, g.size, g.quantity]), [
  ['Camiseta de treino', 'PP', 3], ['Camiseta de treino', 'M', 3], ['Camisa de jogo', 'G', 1]]);

// ─── Acompanhamento: em produção → pronto → entregue (e voltar um passo) ───
assert.equal((await q('select public.uniform_order_set_status($1, $2) as n', [[o1.orderId, o2.orderId, o3.orderId], 'em_producao']))[0].n, 2, 'cancelado não anda');
assert.ok((await row(o1.orderId)).production_at);
await q('select public.uniform_order_set_status($1, $2)', [[o1.orderId], 'pronto']);
await q('select public.uniform_order_set_status($1, $2)', [[o1.orderId], 'entregue']);
assert.ok((await row(o1.orderId)).delivered_at);
await q('select public.uniform_order_set_status($1, $2)', [[o1.orderId], 'pronto']);
assert.equal((await row(o1.orderId)).delivered_at, null, 'voltar de entregue limpa a data');
await fails(q('select public.uniform_order_set_status($1, $2)', [[o1.orderId], 'cancelado']), /Situação inválida/);
// Estorno de pedido pago cancela
await as(null);
assert.equal(await sync('pay_2', 'REFUNDED', null), 'canceled');

// ─── Encerramento: a Área do Atleta volta a mostrar "aguarde"; servidor recusa pedido ───
await as(ADMIN);
await q(`update public.uniform_periods set status = 'encerrado' where id = $1`, [P]);
assert.ok((await q(`select closed_at from public.uniform_periods where id = $1`, [P]))[0].closed_at);
await as(FAMILY);
assert.deepEqual((await portal()).periods, []);
assert.equal((await portal()).orders[0].status, 'pronto', 'pedidos continuam visíveis depois do encerramento');
await as(null);
await fails(prepare(K1, [{ itemId: CAM, size: 'P', quantity: 1 }]), /encomendas deste período estão fechadas/);
// Aberto mas com a data passada também fecha
await as(null);
await db.exec(`alter table public.uniform_periods disable trigger uniform_periods_touch`);
await q(`update public.uniform_periods set status = 'aberto', closes_on = $2 where id = $1`, [P, plus(-1)]);
await db.exec(`alter table public.uniform_periods enable trigger uniform_periods_touch`);
await as(FAMILY);
assert.deepEqual((await portal()).periods, [], 'encerramento vencido = fechado');

// Auditoria aceita as novas ações sem perder as antigas
await as(null);
await db.exec(`insert into public.billing_audit_log(action) values ('uniform_order'), ('uniform_cancel'), ('charge')`);
await fails(db.exec(`insert into public.billing_audit_log(action) values ('qualquer')`), /check constraint/);

console.log('uniformes-db: ok');
