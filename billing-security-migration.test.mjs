import {PGlite} from './.verification/node_modules/@electric-sql/pglite/dist/index.js';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema private;
create table auth.users(id uuid primary key);create table public.athletes(id uuid primary key);
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create function private.v2_can(text,text) returns boolean language sql as $$select coalesce(current_setting('test.staff',true),'false')='true'$$;
create function private.v2_portal_link(uuid) returns boolean language sql as $$select $1::text=current_setting('test.athlete',true)$$;
grant usage on schema public,private,auth to anon,authenticated,service_role;`);
let baseline=readFileSync('supabase/migrations/030_billing_asaas.sql','utf8');baseline=baseline.slice(0,baseline.indexOf('-- Página'))+'commit;';await db.exec(baseline);
await db.exec(readFileSync('supabase/migrations/031_billing_policy_portal.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/056_billing_security_hardening.sql','utf8'));
await db.exec("set test.staff='true'");

const base={enabled:false,methods:{PIX:0,CREDIT_CARD:5},graceDays:0,fine:{type:'PERCENTAGE',value:2},tiers:[{fromDay:1,rate:1,period:'month'}]};
const save=policy=>db.query('select billing_save_policy($1::jsonb)',[JSON.stringify(policy)]);

// Juros: até 1% ao mês em cada faixa, qualquer que seja o período da faixa.
await save(base);
await save({...base,tiers:[{fromDay:1,rate:0.2,period:'month'},{fromDay:15,rate:0.5,period:'month'},{fromDay:30,rate:1,period:'month'}]});
await save({...base,tiers:[{fromDay:1,rate:0.03,period:'day'}]});
await save({...base,tiers:[{fromDay:1,rate:0.2,period:'week'}]});
for(const tiers of [[{fromDay:1,rate:2,period:'month'}],[{fromDay:1,rate:0.05,period:'day'}],[{fromDay:1,rate:0.3,period:'week'}],[{fromDay:1,rate:1,period:'month'},{fromDay:10,rate:100,period:'day'}]])
  await assert.rejects(save({...base,tiers}),/Juros da faixa/);

// Ajuste por modalidade: de -20% a +10%.
await save({...base,methods:{PIX:-20,CREDIT_CARD:10}});
for(const methods of [{PIX:0,CREDIT_CARD:10.5},{PIX:-21,CREDIT_CARD:0},{PIX:0,CREDIT_CARD:100}])
  await assert.rejects(save({...base,methods}),/Percentual da modalidade/);
// O limite da multa continua em 2%.
await assert.rejects(save({...base,fine:{type:'PERCENTAGE',value:3}}),/Multa/);

// Auditoria: o navegador não escreve, a equipe de cobrança lê, outros perfis não.
const athlete='11111111-1111-1111-1111-111111111111',actor='99999999-9999-9999-9999-999999999999';
await db.query('insert into auth.users values($1)',[actor]);await db.query('insert into athletes values($1)',[athlete]);
await db.query("insert into billing_audit_log(env,actor,action,athlete_id,value_cents,detail) values('sandbox',$1,'create',$2,19000,'{\"payer_check\":\"match\"}'),('sandbox',$1,'cancel',$2,null,'{}')",[actor,athlete]);
await db.exec('set role authenticated');
await assert.rejects(db.query("insert into billing_audit_log(env,action) values('sandbox','create')"),/permission denied/);
await assert.rejects(db.query("update billing_audit_log set value_cents=1"),/permission denied/);
assert.equal((await db.query('select count(*)::int as n from billing_audit_log')).rows[0].n,2);
const summary=(await db.query('select billing_audit_summary(24) as s')).rows[0].s;
assert.equal(summary.rows.find(r=>r.action==='create').actions,1);assert.equal(summary.rows.find(r=>r.action==='create').max_value_cents,19000);
await assert.rejects(db.query('select billing_audit_summary(0)'),/Período inválido/);
await db.exec("set test.staff='false'");
assert.equal((await db.query('select count(*)::int as n from billing_audit_log')).rows[0].n,0);
await assert.rejects(db.query('select billing_audit_summary(24)'),/Acesso negado/);
await db.exec('reset role');
await db.exec('set role anon');await assert.rejects(db.query('select count(*) from billing_audit_log'),/permission denied/);await db.exec('reset role');

// Conferência de quem paga registrada na mensalidade.
const customer='33333333-3333-3333-3333-333333333333';await db.query("insert into billing_customers(id,name,cpf_cnpj) values($1,'Demo','000')",[customer]);
await db.query("insert into billing_subscriptions(athlete_id,customer_id,method,value_cents,due_day,description,payer_check,payer_override_reason) values($1,$2,'PIX',19000,10,'Demo','mismatch','tio paga')",[athlete,customer]);
await db.query("update billing_subscriptions set payer_check='match'");
await assert.rejects(db.query("update billing_subscriptions set payer_check='qualquer'"),/payer_check/);
await db.close();console.log('Migration 056 executed in PostgreSQL: interest/method limits, 2% fine kept, audit log scope, summary and payer check passed.');
