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
for(const n of ['031_billing_policy_portal.sql','056_billing_security_hardening.sql','057_billing_packages.sql'])await db.exec(readFileSync(`supabase/migrations/${n}`,'utf8'));
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const [a1,a2,user,cust]=[id(1),id(2),id(3),id(4)];
await db.query('insert into athletes values($1),($2)',[a1,a2]);await db.query('insert into auth.users values($1)',[user]);
await db.query("insert into billing_customers(id,env,name,cpf_cnpj) values($1,'sandbox','Maria','1')",[cust]);

// Política: nasce desligada, com a escala decidida; limites impedem valores absurdos.
const seed=(await db.query('select policy from billing_package_policies')).rows[0].policy;
assert.equal(seed.enabled,false);assert.equal(seed.exitFeePercent,20);assert.deepEqual(seed.pix,{start:7,step:1.5,cap:13});assert.deepEqual(seed.card,{start:5,step:1,cap:9});
await db.exec("set test.staff='true'");
const save=p=>db.query('select billing_package_save_policy($1::jsonb)',[JSON.stringify(p)]);
await save({...seed,exitFeePercent:15});
for(const [change,msg] of [[{exitFeePercent:31},/Taxa de saída/],[{regretDays:6},/Arrependimento/],[{minMonths:1},/Mínimo/],[{minMonths:6,maxMonths:4},/máximo/],[{pix:{start:7,step:9,cap:13}},/Escala/],[{card:{start:20,step:1,cap:9}},/Escala/],[{pix:{start:7}},/Escala de desconto inválida/]])
  await assert.rejects(save({...seed,...change}),msg);
assert.equal((await db.query('select billing_package_get_policy() as p')).rows[0].p.version,2);
await db.exec("set test.staff='false'");
await assert.rejects(save(seed),/Acesso negado/);

// Pacote: o banco confere total x desconto e impede dois vigentes por atleta.
const pkg=(athlete,over={})=>{const r={athlete,status:'awaiting_payment',months:6,monthly:15000,disc:11.5,total:79650,...over};
 return db.query(`insert into billing_packages(id,env,athlete_id,customer_id,status,method,start_month,months,monthly_cents,discount_percent,total_cents,policy_version,policy_snapshot,terms_version,terms_accepted_at,terms_accepted_by)
  values(gen_random_uuid(),'sandbox',$1,$2,$3,'PIX','2027-02-01',$4,$5,$6,$7,1,$8,'v1',now(),$9) returning id`,[r.athlete,cust,r.status,r.months,r.monthly,r.disc,r.total,JSON.stringify(seed),user]);};
const first=(await pkg(a1)).rows[0].id;
await assert.rejects(pkg(a1),/duplicate key/);                       // um vigente por atleta
await assert.rejects(pkg(a2,{total:70000}),/check constraint/);      // total não bate com o desconto
await assert.rejects(pkg(a2,{months:13}),/check constraint/);
await pkg(a2);
await db.query("update billing_packages set status='completed' where id=$1",[first]);
await pkg(a1);                                                       // depois de encerrado, pode comprar outro

// Saída: reembolso = saldo - taxa; um pedido aberto por pacote.
const exit=(over={})=>db.query(`insert into billing_package_exits(package_id,env,months_used,used_cents,balance_cents,fee_percent,fee_cents,refund_cents) values($1,'sandbox',1,15000,64650,20,12930,$2)`,[first,over.refund??51720]);
await exit();
await assert.rejects(exit(),/duplicate key/);
await db.query("delete from billing_package_exits");
await assert.rejects(exit({refund:50000}),/check constraint/);

// Auditoria aceita as novas ações; ação desconhecida continua barrada.
await db.query("insert into billing_audit_log(env,action,package_id) values('sandbox','package_purchase',$1)",[first]);
await assert.rejects(db.query("insert into billing_audit_log(env,action) values('sandbox','outra')"),/check constraint/);

// Família lê só os pacotes do seu atleta, sem ids do provedor nem pagador; navegador não escreve.
await db.query("insert into billing_package_months values($1,'2027-02-01','covered')",[first]);
await db.exec('set role authenticated');await db.exec(`set test.athlete='${a2}'`);
let portal=(await db.query('select billing_portal_packages() as p')).rows[0].p;
assert.equal(portal.packages.length,1);assert.equal(portal.packages[0].athlete_id,a2);assert.equal(portal.policy.exitFeePercent,15);
assert.ok(!/asaas|customer|terms_accepted_by/.test(JSON.stringify(portal.packages)));
assert.equal((await db.query('select billing_portal_can_use_athlete($1) as ok',[a1])).rows[0].ok,false);
assert.equal((await db.query('select billing_portal_can_use_athlete($1) as ok',[a2])).rows[0].ok,true);
await db.exec(`set test.athlete='${a1}'`);
portal=(await db.query('select billing_portal_packages() as p')).rows[0].p;
assert.equal(portal.packages.length,2);assert.ok(portal.packages.every(p=>p.athlete_id===a1));
assert.equal(portal.packages.find(p=>p.id===first).covered_months.length,1);
assert.equal((await db.query('select * from billing_packages')).rows.length,0); // leitura direta: o filtro de acesso esconde tudo de quem não é equipe
for(const sql of ["insert into billing_packages(env) values('sandbox')",'update billing_package_policies set policy=policy','delete from billing_package_exits'])
  await assert.rejects(db.query(sql),/permission denied|row-level security/);
await db.exec('reset role');await db.close();
console.log('SQL057 passed: disabled seed policy, policy limits, total/discount check, one open package and exit, refund arithmetic, audit actions, family scope and browser write denial.');
