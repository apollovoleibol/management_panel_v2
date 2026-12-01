import test from 'node:test';import assert from 'node:assert/strict';
import {buildForecast} from './js/billing-forecast.mjs';
const row={status:'PENDING',quote_state:'current',principal_cents:20000,due_date:'2026-10-20',forecast_terms:{enabled:true,graceDays:0,fine:{type:'PERCENTAGE',value:2},tiers:[{fromDay:1,rate:1,period:'month'},{fromDay:15,rate:2,period:'month'}]}};
test('upcoming forecast uses future dates after due date and explains progressive amounts',()=>{const result=buildForecast(row,'2026-10-12');assert.equal(result.forecast[0].date,'2026-10-21');assert.equal(result.forecast[0].totalCents,20407);assert.equal(result.forecast[2].totalCents,20507);assert.match(result.forecast_description,/do dia 1 ao 14/);assert.match(result.forecast_description,/a partir do dia 15/);});
test('overdue forecast starts after today and respects adjusted principal',()=>{const result=buildForecast({...row,principal_cents:21000,status:'OVERDUE'},'2026-11-04');assert.equal(result.forecast[0].date,'2026-11-05');assert.equal(result.forecast[0].days,16);assert.equal(result.forecast[0].fineCents,420);});
test('disabled charges remain zero; legacy and settled titles have no forecast',()=>{const result=buildForecast({...row,forecast_terms:{...row.forecast_terms,enabled:false}},'2026-10-12');assert.ok(result.forecast.every(q=>q.totalCents===20000));assert.equal(buildForecast({...row,status:'RECEIVED'},'2026-10-12'),null);assert.equal(buildForecast({...row,quote_state:'legacy'},'2026-10-12'),null);});
test('explanation follows the 2027 contract wording (single 2% fine, simple 1% a month from the day after the due date)',()=>{
 const contract={...row,forecast_terms:{enabled:true,graceDays:0,fine:{type:'PERCENTAGE',value:2},tiers:[{fromDay:1,rate:1,period:'month'}]}};
 assert.equal(buildForecast(contract,'2026-10-12').forecast_description,'Paga depois do vencimento, a mensalidade de R$ 200,00 tem multa única de 2% e juros simples de 1% ao mês, calculados dia a dia desde o dia seguinte ao vencimento, sem juros sobre juros.');
 assert.match(buildForecast({...contract,forecast_terms:{...contract.forecast_terms,graceDays:3}},'2026-10-12').forecast_description,/depois de 3 dias de tolerância/);
 assert.doesNotMatch(buildForecast(contract,'2026-10-12').forecast_description,/dia\(s\)|0 dia/);
 assert.match(buildForecast({...contract,forecast_terms:{...contract.forecast_terms,tiers:[{fromDay:1,rate:0,period:'month'}]}},'2026-10-12').forecast_description,/multa única de 2%, sem juros\./);
});
test('bad calendar input fails closed',()=>assert.throws(()=>buildForecast({...row,due_date:'2026-02-30'},'2026-10-12'),/inválida/));
