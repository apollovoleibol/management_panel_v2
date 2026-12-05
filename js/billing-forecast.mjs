import {calculateQuote} from './billing-rules.mjs?v=2';
const DAY=86400000;
const periods={day:'dia',week:'semana',month:'mês'};
const pct=n=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:4}).format(n);
const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
// Read-only estimate. Payment always uses a fresh provider-confirmed server quote.
export function buildForecast(row,today) {
 const terms=row.forecast_terms;
 if(!terms || !Number.isSafeInteger(row.principal_cents) || row.principal_cents<=0 || !['PENDING','OVERDUE'].includes(row.status) || !['current'].includes(row.quote_state))return null;
 const parse=date=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))throw new Error('Data inválida');const time=Date.parse(date+'T00:00:00Z');if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==date)throw new Error('Data inválida');return time;};
 const due=parse(row.due_date),now=parse(today),elapsed=Math.max(0,Math.floor((now-due)/DAY));
 // Com desconto de pontualidade, parte da base (valor do plano) para aplicar o integral + encargos; o ajuste da forma vem do snapshot.
 const punct=Number(terms.punctuality)>0 && Number.isSafeInteger(row.base_cents) && row.base_cents>0;
 const adj=Number(row.method_adjustment_percent)||0;
 const policy={...terms,methods:punct?{PIX:adj,CREDIT_CARD:adj}:{PIX:0,CREDIT_CARD:0}};
 const forecast=[1,7,15,30].map(offset=>{const days=elapsed+offset;const quote=calculateQuote(punct?row.base_cents:row.principal_cents,'PIX',policy,days);return {date:new Date(due+days*DAY).toISOString().slice(0,10),days,totalCents:quote.totalCents,fineCents:quote.fineCents,interestCents:quote.interestCents};});
 const fine=terms.fine.type==='FIXED' ? 'até '+money(terms.fine.value) : pct(terms.fine.value)+'%';
 // Texto na linguagem do contrato (cláusula 5.1): "multa única de 2% e juros simples de 1% ao mês, calculados dia a dia desde o dia seguinte ao vencimento"
 const unit={day:'ao dia',week:'por semana',month:'ao mês'};
 const fineOn=Number(terms.fine.value)>0, interestOn=terms.tiers.some(t=>Number(t.rate)>0);
 const fineText=!fineOn ? 'sem multa' : terms.fine.type==='FIXED' ? `multa única de ${money(terms.fine.value)} (no máximo 2% da mensalidade)` : `multa única de ${pct(terms.fine.value)}%`;
 const begin=terms.graceDays>0 ? `depois de ${terms.graceDays} ${terms.graceDays===1 ? 'dia' : 'dias'} de tolerância` : 'desde o dia seguinte ao vencimento';
 const rate=t=>`${pct(t.rate)}% ${unit[t.period]}`;
 const interestText=!interestOn ? 'sem juros' : terms.tiers.length===1 ? `juros simples de ${rate(terms.tiers[0])}, calculados dia a dia ${begin}`
  : `juros simples de ${terms.tiers.map((t,i)=>`${rate(t)} ${i+1<terms.tiers.length ? `do dia ${t.fromDay} ao ${terms.tiers[i+1].fromDay-1}` : `a partir do dia ${t.fromDay}`}`).join(', ')} de atraso${terms.graceDays>0 ? ' (contados após a tolerância)' : ''}, calculados dia a dia ${begin}`;
 const lost=punct ? `Paga depois do vencimento, perde o desconto de pontualidade: vale o valor integral (${money(calculateQuote(row.base_cents,'PIX',policy,1).principalCents)})` : '';
 const description=!terms.enabled || (!fineOn && !interestOn) ? (lost ? `${lost}, sem multa ou juros.` : 'Esta mensalidade não tem multa ou juros por atraso.')
  : lost ? `${lost}, com ${fineOn && interestOn ? `${fineText} e ${interestText}, sem juros sobre juros` : fineOn ? `${fineText}, sem juros` : `${interestText}, sem multa`} sobre o integral.`
  : `Paga depois do vencimento, a mensalidade de ${money(row.principal_cents)} tem ${fineOn && interestOn ? `${fineText} e ${interestText}, sem juros sobre juros` : fineOn ? `${fineText}, sem juros` : `${interestText}, sem juros sobre juros e sem multa`}.`;
 return {forecast,forecast_description:description};
}
