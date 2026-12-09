const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');
test('Huddle: módulo, folha, ações e estilo ligados; módulo carrega antes da folha',()=>{
 const html=read('index.html');
 assert.ok(html.indexOf('js/payroll-bonus.js')>0&&html.indexOf('js/payroll-bonus.js')<html.indexOf('js/payroll.js'));
 const main=read('js/main.js');
 for(const a of ['pay-bonus-open','pay-bonus-save']) assert.ok(main.includes(`'${a}'`)&&read('js/payroll.js').includes(`case '${a}'`));
 assert.ok(read('payroll.css').includes('.pb-row'));
 assert.ok(read('js/live-data.js').includes('payBonusReset'));
});
test('Área do Atleta: avaliação carregada, com cartão na Início e começo depois do carregamento',()=>{
 const html=read('app-atleta/index.html'), live=read('js/athlete-live.js');
 assert.ok(html.includes('js/portal-eval.js')&&html.includes('portal-eval.css'));
 assert.ok(live.includes('window.PortalEval?.start()')&&live.includes('window.PortalEval.section()'));
 const js=read('js/portal-eval.js');
 assert.ok(!/fam[ií]lia/i.test(js),'sem a palavra família');
 assert.ok(/atletas e responsáveis|atleta ou responsável|Seu retorno/i.test(js));
 assert.ok(js.includes('eval_submit')&&js.includes('my_eval_status'));
});
test('migração 085: tabelas fechadas, funções só para quem deve e sem apagar nada',()=>{
 const sql=read('supabase/migrations/085_bonificacao_tecnicos.sql');
 for(const t of ['v2_bonus_settings','v2_coach_evals','v2_coach_bonus_snapshots']) assert.ok(new RegExp(`alter table public\\.${t} enable row level security`).test(sql)&&new RegExp(`revoke all on public\\.${t} from public, anon, authenticated`).test(sql),t);
 assert.ok(!/drop table|delete from|truncate/i.test(sql));
 assert.ok(/revoke all on function private\.bonus_redact\(jsonb\), private\.bonus_defaults\(\)/.test(sql));
 assert.ok(/grant execute on function public\.v2_record_coach_payout\(uuid, date, integer\) to authenticated/.test(sql));
 assert.ok(/drop function if exists public\.v2_record_coach_payout\(uuid, date\)/.test(sql),'a assinatura antiga sai, senão o pagamento sem conferência de valor continua possível');
 assert.ok(/grant execute on function public\.manager_call_device_time/.test(sql)&&/public\.eval_submit\(uuid, int, int, int, text\)/.test(sql));
});
test('migração 086: avaliação começa em fevereiro de 2027 e a assinatura de pagamento não muda',()=>{
 const sql=read('supabase/migrations/086_avaliacao_mensal_fevereiro.sql');
 assert.ok(/'eval_first_month', '2027-02-01'/.test(sql)&&/v_eval_on/.test(sql)&&/'enabled', v_start >= v_first/.test(sql));
 assert.ok(!/drop table|delete from|truncate|v2_record_coach_payout/i.test(sql));
 assert.ok(read('js/payroll-bonus.js').includes("ev.status === 'off'"));
});
test('migração 093: programa começa em fevereiro de 2027, sem apagar regras',()=>{
 const sql=read('supabase/migrations/093_bonificacao_comeca_fevereiro.sql');
 assert.ok(/'effective_from', '2027-02-01'/.test(sql)&&/settings - 'effective_from'/.test(sql));
 assert.ok(/revoke all on function private\.bonus_defaults\(\) from public, anon, authenticated/.test(sql),'defaults fechados');
 assert.ok(!/drop table|truncate|delete from/i.test(sql));
 assert.ok(/'effective_from', '2027-01-01'/.test(read('supabase/migrations/ROLLBACK_093.sql')));
 assert.ok(read('js/payroll-bonus.js').includes("key < '2027-02'"));
});
test('migração 087: ranking só com pontos e apelidos, tabela fechada, acesso sem brecha de papel nulo',()=>{
 const sql=read('supabase/migrations/087_ranking_tecnicos.sql');
 assert.ok(/alter table public\.v2_coach_aliases enable row level security/.test(sql)&&/revoke all on public\.v2_coach_aliases from public, anon, authenticated/.test(sql));
 const rank=sql.slice(sql.indexOf('create or replace function public.manager_bonus_ranking'),sql.indexOf('create or replace function public.coach_bonus'));
 assert.ok(!/cents|amount/i.test(rank),'ranking sem valores financeiros');
 assert.ok(/coalesce\(v_role, ''\) not in \('coach', 'admin'\)/.test(rank));
 assert.ok(!/drop table|truncate|delete from/i.test(sql));
 assert.ok(!/fam[ií]lia/i.test(sql));
});
test('Avaliação Mensal em etapas: uma pergunta por vez, progresso e envio só com as três notas',()=>{
 const js=read('js/portal-eval.js'), css=read('portal-eval.css');
 assert.ok(js.includes('const TOTAL = ITEMS.length + 1'),'três perguntas e a etapa final');
 assert.ok(/role="progressbar"/.test(js)&&js.includes('Etapa ${step + 1} de ${TOTAL}'),'marcador de progresso');
 assert.ok(js.includes("next.disabled = !last && !answered(key)"),'Avançar só com resposta');
 assert.ok(js.includes('send.disabled = !allAnswered()'),'Enviar só com as três notas');
 assert.ok(/if \(allAnswered\(\)\) submit\(cur\)/.test(js),'envio confere de novo');
 assert.ok(/Quer deixar um comentário\? <small>\(opcional\)<\/small>/.test(js),'comentário segue opcional');
 assert.ok(css.includes('.pe-bar')&&css.includes('prefers-reduced-motion'));
});
