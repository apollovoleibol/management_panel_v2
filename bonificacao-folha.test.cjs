const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
// Painel da bonificação na Folha (js/payroll-bonus.js): regras explícitas, provisório x congelado, base só de treinos
function scope(){
 const ctx=vm.createContext({Date,Map,Set,Math,Number,String,Object,Array,console});
 vm.runInContext(`const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const money=c=>'R$ '+(c/100).toFixed(2).replace('.',','); const S={page:'payments',pay:{month:'2027-01'}};
  var COACHES=[{id:'c1',name:'Um'},{id:'c2',name:'Dois'}]; const canEdit=()=>true; var renders=0; const render=()=>{renders++;}; var rpcCalls=0, rpcMode='ok';
  const document={getElementById:()=>null,querySelector:()=>null};
  const financeDbClient=()=>({rpc:async(n,a)=>{rpcCalls++; return rpcMode==='ok'?{data:{month:'2027-01',applies:true,closed:true,final_pct:5,bonus_cents:1,rules:{}}}:{error:{message:'function not found'}};}});`,ctx);
 vm.runInContext(fs.readFileSync('js/payroll-bonus.js','utf8'),ctx);
ctx.PAY_BONUS=vm.runInContext('PAY_BONUS',ctx);
 return ctx;
}
const rules={calls_pct:5,call_grace_min:30,presence_threshold:75,presence_pct_1:5,presence_pct_2:7,presence_pct_3:10,eval_low_from:70,eval_high_above:80,eval_low_pct:2,eval_high_pct:5,eval_min_responses:5,eval_open_day:20,subs_limit:2};
const bonus=o=>({month:'2027-01',applies:true,closed:true,frozen:false,effective_from:'2027-01-01',rules,
 calls:{expected:12,on_time:12,late:0,missing:0,unverified:0,pending:0,met:true,pct:5,items:[]},
 presence:{percent:81.2,present:80,absent:18,teams:2,tier_pct:7,met:true,pct:7,per_team:[{team:'Aldrin',percent:80},{team:'Collins',percent:82}]},
 evaluation:{score:84.1,responses:14,status:'ok',met:true,pct:5,per_team:[],comments:[{team:'Aldrin',text:'Ótimo <b>treino</b>'}]},
 substitutions:{count:0,limit:2,penalty:false,warning:false,items:[]},earned_pct:17,final_pct:17,lost_pct:0,base_cents:100000,bonus_cents:17000,...o});
const rowOf=(c,sum=100000,paid=null)=>({c:{id:'c1',name:'Um'},key:'2027-01',paid,sum:()=>sum,trainings:[]});

test('o bônus é uma porcentagem sobre as horas de treino aprovadas e só existe com o mês fechado',()=>{const c=scope();
 c.PAY_BONUS['c1|2027-01']=bonus();
 assert.equal(c.payBonusOf('c1','2027-01',100000,null).cents,17000);
 c.PAY_BONUS['c1|2027-01']=bonus({closed:false});
 assert.equal(c.payBonusOf('c1','2027-01',100000,null).cents,0);
 c.PAY_BONUS['c1|2027-01']=bonus({applies:false});
 assert.equal(c.payBonusOf('c1','2027-01',100000,null).cents,0);
 assert.equal(c.payBonusOf('c1','2027-02',100000,null),null);
});
test('mês pago mostra o valor congelado, mesmo que a base da tela mude',()=>{const c=scope();
 c.PAY_BONUS['c1|2027-01']=bonus({frozen:true,bonus_cents:12345});
 assert.equal(c.payBonusOf('c1','2027-01',999,{amount:1}).cents,12345);
});
test('o painel explica cada regra, o resultado e o total, e escapa os comentários',()=>{const c=scope();
 c.PAY_BONUS['c1|2027-01']=bonus();
 const h=c.payBonusPanel(rowOf());
 for(const t of ['Chamadas no prazo','até 30 min depois do fim','Presença da equipe','acima de 75%','+5% com 1 equipe','+7% com 2','10% com 3 ou mais','falta justificada e lesão ficam fora',
   'Avaliação Mensal','De 70 a 80: +2%','Acima de 80: +5%','Mínimo de 5 respostas','Substituições pedidas','2 ou mais substituições','12 de 12 no prazo','Nota 84,1 · 14 respostas','Percentual final','17%','R$ 170,00','Provisório até registrar o pagamento'])
   assert.ok(h.includes(t),'falta: '+t);
 assert.ok(!h.includes('<b>treino</b>')&&h.includes('&lt;b&gt;treino'));
});
test('substituições: aviso em 1 e perda mostrada com o percentual perdido',()=>{const c=scope();
 c.PAY_BONUS['c1|2027-01']=bonus({substitutions:{count:1,limit:2,penalty:false,warning:true,items:[]}});
 assert.ok(c.payBonusPanel(rowOf()).includes('1 de 2 · atenção'));
 c.PAY_BONUS['c1|2027-01']=bonus({substitutions:{count:2,limit:2,penalty:true,warning:false,items:[{date:'2027-01-12',team:'Aldrin',substitute:'Caio'}]},final_pct:0,lost_pct:17,bonus_cents:0});
 const h=c.payBonusPanel(rowOf());
 assert.ok(h.includes('2 de 2 · perdeu')&&h.includes('−17%')&&h.includes('Perdido pelas substituições')&&h.includes('R$ 0,00'));
});
test('antes de 2027 o painel diz que a regra ainda não vale; congelado aparece como tal',()=>{const c=scope();
 c.PAY_BONUS['c1|2027-01']=bonus({applies:false,effective_from:'2027-01-01'});
 assert.ok(c.payBonusPanel(rowOf()).includes('a partir de 01/01/2027'));
 c.PAY_BONUS['c1|2027-01']=bonus({frozen:true});
 assert.ok(c.payBonusPanel(rowOf({},100000,{amount:117000})).includes('Congelado no pagamento'));
});
test('mês em andamento avisa que pagar antes do fim não paga bonificação',()=>{const c=scope();
 c.PAY_BONUS['c1|2027-01']=bonus({closed:false,bonus_cents:0});
 const h=c.payBonusPanel(rowOf());
 assert.ok(h.includes('Provisório: o mês ainda não terminou')&&h.includes('só é calculada depois do último dia do mês'));
});

test('se coach_bonus falhar (migração ainda não aplicada), a folha não entra em laço: uma tentativa e nenhum render',async()=>{const c=scope();
 vm.runInContext("rpcMode='fail'",c);
 await c.payBonusEnsure('2027-01'); await c.payBonusEnsure('2027-01'); await c.payBonusEnsure('2027-01');
 assert.equal(vm.runInContext('rpcCalls',c),2,'uma chamada por técnico, sem repetir');
 assert.equal(vm.runInContext('renders',c),0);
 const h=c.payBonusPanel({c:{id:'c1',name:'Um'},key:'2027-01',paid:null,sum:()=>0,trainings:[]});
 assert.ok(h.includes('Bonificação indisponível')&&!h.includes('Carregando'));
});
test('com sucesso repinta uma vez; Bonificação salva ou recarregar libera nova tentativa',async()=>{const c=scope();
 await c.payBonusEnsure('2027-01'); await c.payBonusEnsure('2027-01');
 assert.equal(vm.runInContext('renders',c),1); assert.equal(vm.runInContext('rpcCalls',c),2);
 vm.runInContext('payBonusReset()',c); await c.payBonusEnsure('2027-01');
 assert.equal(vm.runInContext('rpcCalls',c),4);
});
test('antes de pagar: leitura que falha bloqueia de fevereiro de 2027 em diante e libera até janeiro (sem a migração)',async()=>{const c=scope();
 vm.runInContext("rpcMode='fail'",c);
 assert.deepEqual(JSON.parse(JSON.stringify(await c.payBonusFresh('c1','2027-02'))),{ok:false,known:false});
 assert.deepEqual(JSON.parse(JSON.stringify(await c.payBonusFresh('c1','2027-01'))),{ok:true,known:false});
 assert.deepEqual(JSON.parse(JSON.stringify(await c.payBonusFresh('c1','2026-12'))),{ok:true,known:false});
 vm.runInContext("rpcMode='ok'",c);
 assert.deepEqual(JSON.parse(JSON.stringify(await c.payBonusFresh('c1','2027-01'))),{ok:true,known:true});
});
