import test from 'node:test';
import assert from 'node:assert/strict';
import * as guard from './supabase/functions/_shared/billing-guard.mjs';
import {validatePolicy,DEFAULT_POLICY} from './supabase/functions/_shared/billing-rules.mjs';

const token=claims=>`h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

test('only deliberate user errors reach the browser; provider and database errors are generic',()=>{
 assert.equal(guard.publicMessage(new guard.UserError('Confirme o cancelamento.')),'Confirme o cancelamento.');
 for(const e of [new Error('duplicate key value violates unique constraint "billing_customers_doc_env"'),{message:'JWT expired',code:'PGRST301'},new TypeError('fetch failed'),'string',null,undefined])
  assert.equal(guard.publicMessage(e),guard.GENERIC_ERROR);
 assert.doesNotMatch(guard.GENERIC_ERROR,/duplicate|JWT|constraint|fetch/i);
});

test('secret comparison has no length shortcut and rejects empty values',()=>{
 assert.equal(guard.safeEqual('segredo-123','segredo-123'),true);
 for(const [a,b] of [['segredo-123','segredo-124'],['segredo','segredo-123'],['','segredo'],['segredo',''],['',''],[undefined,'x'],['x',null]])
  assert.equal(guard.safeEqual(a,b),false);
});

test('monthly value has an absolute cap and a cap relative to the athlete package',()=>{
 const ok=args=>guard.assertValueWithinLimits(args);
 ok({valueCents:19000,baseCents:19000});ok({valueCents:500,baseCents:0});ok({valueCents:100000,baseCents:0});
 assert.throws(()=>ok({valueCents:100001,baseCents:0}),/limite de R\$ 1000,00/);
 assert.throws(()=>ok({valueCents:2147483647,baseCents:19000}),/limite/);
 assert.throws(()=>ok({valueCents:38001,baseCents:19000}),/dobro do pacote/);ok({valueCents:38000,baseCents:19000});
 for(const valueCents of [499,0,-1,10.5,NaN,'19000'])assert.throws(()=>ok({valueCents,baseCents:0}),/mínimo/);
 const custom=guard.limitsFrom({BILLING_MAX_MONTHLY_CENTS:'30000',BILLING_MAX_PACKAGE_FACTOR:'1.5'});
 assert.throws(()=>guard.assertValueWithinLimits({valueCents:30001,baseCents:0,limits:custom}),/limite de R\$ 300,00/);
 assert.throws(()=>guard.assertValueWithinLimits({valueCents:15001,baseCents:10000,limits:custom}),/dobro/);
 assert.deepEqual(guard.limitsFrom({BILLING_MAX_MONTHLY_CENTS:'abc',BILLING_MAX_PACKAGE_FACTOR:'0'}),guard.DEFAULT_LIMITS);
 assert.deepEqual(guard.limitsFrom({BILLING_MAX_MONTHLY_CENTS:'100'}).maxMonthlyCents,guard.DEFAULT_LIMITS.maxMonthlyCents);
});

test('payer must be the athlete or the registered guardian unless a reason is given',()=>{
 const minor={cpf:'111.222.333-44',parent_cpf:'529.982.247-25'};
 assert.equal(guard.payerCheck({payerDoc:'52998224725',athlete:minor}),'match');
 assert.equal(guard.payerCheck({payerDoc:'111.222.333-44',athlete:minor}),'match');
 assert.equal(guard.payerCheck({payerDoc:'99999999999',athlete:minor}),'mismatch');
 assert.equal(guard.payerCheck({payerDoc:'12345678000199',athlete:minor}),'mismatch');
 assert.equal(guard.payerCheck({payerDoc:'99999999999',athlete:{cpf:null,parent_cpf:''}}),'unverified');
 assert.equal(guard.payerCheck({payerDoc:'99999999999',athlete:{cpf:'123',parent_cpf:null}}),'unverified');
 assert.equal(guard.assertPayer({payerDoc:'52998224725',athlete:minor}),'match');
 assert.throws(()=>guard.assertPayer({payerDoc:'99999999999',athlete:minor}),/Informe o motivo/);
 assert.throws(()=>guard.assertPayer({payerDoc:'99999999999',athlete:minor,overrideReason:'   '}),/Informe o motivo/);
 assert.equal(guard.assertPayer({payerDoc:'99999999999',athlete:minor,overrideReason:'Avó paga'}),'mismatch');
 // Cadastro sem CPF nenhum: bloqueia, mesmo com motivo, até o CPF ser cadastrado.
 for(const overrideReason of [undefined,'Avó paga'])
  assert.throws(()=>guard.assertPayer({payerDoc:'99999999999',athlete:{cpf:null,parent_cpf:''},overrideReason}),/Cadastre o CPF no atleta/);
});

test('policy limits keep interest at 1% a month and method adjustment in a safe range',()=>{
 const policy=extra=>validatePolicy({...DEFAULT_POLICY,...extra});
 guard.assertPolicyWithinLimits(policy({tiers:[{fromDay:1,rate:0.2,period:'month'},{fromDay:15,rate:1,period:'month'}]}));
 guard.assertPolicyWithinLimits(policy({tiers:[{fromDay:1,rate:0.03,period:'day'}]}));
 guard.assertPolicyWithinLimits(policy({methods:{PIX:-20,CREDIT_CARD:10}}));
 for(const tiers of [[{fromDay:1,rate:2,period:'month'}],[{fromDay:1,rate:0.05,period:'day'}],[{fromDay:1,rate:0.3,period:'week'}],[{fromDay:1,rate:100,period:'day'}]])
  assert.throws(()=>guard.assertPolicyWithinLimits(policy({tiers})),/ao mês/);
 for(const methods of [{PIX:0,CREDIT_CARD:11},{PIX:-21,CREDIT_CARD:0},{PIX:0,CREDIT_CARD:100}])
  assert.throws(()=>guard.assertPolicyWithinLimits(policy({methods})),/entre -20% e 10%/);
});

test('second factor is read from the aal claim and enforced only in production unless forced',()=>{
 assert.equal(guard.hasSecondFactor(token({aal:'aal2'})),true);
 for(const t of [token({aal:'aal1'}),token({}),'lixo','',undefined,null,token({aal:'AAL2'})])assert.equal(guard.hasSecondFactor(t),false);
 assert.equal(guard.mfaRequired({},'production'),true);assert.equal(guard.mfaRequired({},'sandbox'),false);
 assert.equal(guard.mfaRequired({BILLING_REQUIRE_MFA:'true'},'sandbox'),true);
 assert.equal(guard.mfaRequired({BILLING_REQUIRE_MFA:'false'},'production'),false);
 assert.equal(guard.mfaRequired({BILLING_REQUIRE_MFA:'TRUE'},'sandbox'),true);
});

test('creation volume is limited per user and per day',()=>{
 const rate=guard.rateFrom({});assert.deepEqual(rate,guard.DEFAULT_RATE);
 guard.assertUnderRate({userCount:299,dayCount:399,rate});
 assert.throws(()=>guard.assertUnderRate({userCount:300,dayCount:0,rate}),/demais hoje/);
 assert.throws(()=>guard.assertUnderRate({userCount:0,dayCount:400,rate}),/demais hoje/);
 const small=guard.rateFrom({BILLING_MAX_CREATES_PER_USER_DAY:'10',BILLING_MAX_CREATES_PER_DAY:'25'});
 assert.deepEqual(small,{perUserPerDay:10,perDay:25});
 assert.deepEqual(guard.rateFrom({BILLING_MAX_CREATES_PER_USER_DAY:'-3',BILLING_MAX_CREATES_PER_DAY:'x'}),guard.DEFAULT_RATE);
});
