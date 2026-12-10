/* Apollo · Contrato de Prestação de Serviços de Treinamento Desportivo — temporada 2027
   Fonte única do texto: usada pelo formulário de rematrícula (preenchido com os dados do contratante),
   pela página pública contrato-2027.html (modelo em branco) e pelo Huddle (via assinada).
   Mudou o texto? Troque CONTRATO_VERSION aqui e em private.reenroll_contract() (migração nova):
   quem aceitou a versão anterior precisa aceitar de novo.
   v2 (08/12/2026): taxa pelo Pix do Asaas com confirmação automática, débitos de 2026, matrícula de atleta novo (2.7),
   janeiro em atraso igual ao motor, Pix Automático quando disponível, reposição sem abatimento (4.5), isenção (4.11),
   suspensão por atraso como faculdade (5.3) e equipes competitivas indicadas no Anexo I. */
'use strict';

const CONTRATO_VERSION = 'contrato-2027-v2';

const CONTRATADA = {
  nome: 'GAV – Grupo Apollo de Voleibol', fantasia: 'Apollo Voleibol', cnpj: '53.617.328/0001-18',
  endereco: 'Rua Canal Belém, 8027, Uberaba, Curitiba/PR, CEP 81580-190',
  whatsapp: '(41) 999147597', email: 'apollovoleibol@gmail.com', pix: 'apollovoleibol@gmail.com',
};

// Datas e valores da temporada (cláusulas 2 a 6)
const TEMPORADA = {
  rematricula: '03/12/2026 a 10/01/2027', taxa: 4000, encerramento2026: '12/12/2026', retorno: '18/01/2027',
  fim: '31/12/2027', vencimento: 10, aviso: 30, uniforme: '01/03/2027', frequencia: 75, suspensao: 30,
  // Débitos de 2026 na rematrícula (migração 070 e reenroll-debt.mjs): prazo e acréscimo do cartão
  prazoDebitos: '10/01/2027', acrescimoCartaoDebito: 3.5,
  // Janeiro confirmado depois do vencimento: o saldo vence N dias depois da confirmação (januaryDue em billing-reenroll.mjs)
  janeiroTardio: 3, reposicao: 60,
  // Encargos: multa no teto do CDC, juros no teto do Código Civil/Lei de Usura, correção pelo IPCA, sem congelamento.
  // pontualidade: a mensalidade cheia é o valor da tabela (fee_cents) + 5%; quem paga até o vencimento paga fee_cents.
  multa: 2, juros: 1, pontualidade: 5, avisoNegativacao: 10, rescisao: 60, retencao: 3,
  revisao: 10, // teto da revisão excepcional por aumento do custo de quadra (item 4.10), somado na temporada
  // Pacotes pagos antecipadamente (itens 3.4 e 4.7, Anexo II). Precisa bater com a política de pacotes do Huddle
  // (migração 057, billing_package_policy_versions): desconto = início + passo por mês acima do mínimo, até o teto.
  pacote: { inicio: 'fevereiro de 2027', min: 3, max: 11, pix: { start: 7, step: 1.5, cap: 13 }, cartao: { start: 5, step: 1, cap: 9 },
    taxaSaida: 20, arrependimento: 7, devolucao: 30, avisoFim: 30 },
};
// Desconto do pacote (%) para a forma de pagamento e o número de meses
const ctPacoteDesconto = (escala, meses) => Math.round(Math.min(escala.cap, escala.start + escala.step * (meses - TEMPORADA.pacote.min)) * 100) / 100;
const ctPct = n => String(n).replace('.', ',');

// Anexo I (sem preços: este arquivo é público). Precisa bater com public.reenroll_offers (migrações 051 a 055);
// o valor de cada turma vem só do banco (fee_cents) e aparece apenas para a turma escolhida.
const TURMAS_2027 = [
  { key: 'escolinha-b-1x-2027', label: 'Escolinha B', location: 'Núcleo Apollo – Uberaba', days: 'Sábado', time: '13h30–14h30', freq: '1x por semana' },
  { key: 'escolinha-c-1x-2027', label: 'Escolinha C (1x por semana)', location: 'Núcleo Apollo – Uberaba', days: '1 dia à escolha: terça ou sexta', time: '18h–19h', freq: '1x por semana' },
  { key: 'escolinha-c-2x-2027', label: 'Escolinha C (2x por semana)', location: 'Núcleo Apollo – Uberaba', days: 'Terça e sexta', time: '18h–19h', freq: '2x por semana' },
  { key: 'pre-equipe-1x-2027', label: 'Pré-equipe', location: 'Núcleo Apollo – Uberaba', days: 'Sábado', time: '12h30–13h30', freq: '1x por semana' },
  { key: 'sub-17-18-m-2x-2027', label: 'Sub-17/18 masculino', location: 'Núcleo Apollo – Uberaba', days: 'Terça e quinta', time: '16h30–18h', freq: '2x por semana', comp: true },
  { key: 'sub-16-17-f-3x-2027', label: 'Sub-16/17 feminino', location: 'Núcleo Apollo – Uberaba', days: 'Terça, quinta e sexta', time: '15h–16h30', freq: '3x por semana', comp: true },
  { key: 'johnson-1x-2027', label: 'Johnson – adulto feminino', location: 'Núcleo Apollo – Uberaba', days: 'Sábado', time: '10h30–12h30', freq: '1x por semana', comp: true },
  { key: 'pre-equipe-b-2x-2027', label: 'Pré-equipe B', location: 'Núcleo Funcel – São Francisco / Bom Retiro', days: 'Terça e quinta', time: '17h–18h', freq: '2x por semana' },
  { key: 'sub-15-16-f-2x-2027', label: 'Sub-15/16 feminino', location: 'Núcleo Funcel – São Francisco / Bom Retiro', days: 'Segunda e quarta', time: '14h–15h30', freq: '2x por semana' },
  { key: 'sub-15-16-m-2x-2027', label: 'Sub-15/16 masculino', location: 'Núcleo Funcel – São Francisco / Bom Retiro', days: 'Terça e quinta', time: '15h30–17h', freq: '2x por semana' },
  { key: 'adulto-misto-2x-2027', label: 'Adulto misto (segunda e quarta)', location: 'Núcleo Funcel – São Francisco / Bom Retiro', days: 'Segunda e quarta', time: '10h–11h', freq: '2x por semana' },
  { key: 'adulto-misto-1x-2027', label: 'Adulto misto (sexta)', location: 'Núcleo Funcel – São Francisco / Bom Retiro', days: 'Sexta', time: '15h–16h', freq: '1x por semana' },
  { key: 'aldrin-1x-2027', label: 'Aldrin – adulto masculino', location: 'Núcleo PUC – Prado Velho', days: 'Sábado', time: '10h15–12h15', freq: '1x por semana', comp: true },
  { key: 'borman-1x-2027', label: 'Borman – adulto masculino', location: 'Núcleo PUC – Prado Velho', days: 'Sábado', time: '12h15–14h15', freq: '1x por semana', comp: true },
  { key: 'collins-1x-2027', label: 'Collins – adulto masculino', location: 'Núcleo PUC – Prado Velho', days: 'Sexta', time: '20h–22h', freq: '1x por semana', comp: true },
  { key: 'hopper-1x-2027', label: 'Hopper – adulto feminino', location: 'Núcleo PUC – Prado Velho', days: 'Quarta', time: '20h–22h', freq: '1x por semana', comp: true },
  // Adulto iniciante: a mesma turma com 1, 2 ou 3 treinos por semana, cada opção com seu valor
  { key: 'armstrong-1x-2027', label: 'Armstrong – adulto iniciante (1x por semana)', location: 'Núcleo PUC – Prado Velho', days: '1 dia à escolha: segunda, quarta ou sábado', time: '19h–20h (seg. e qua.); 9h–10h15 (sáb.)', freq: '1x por semana' },
  { key: 'armstrong-2x-2027', label: 'Armstrong – adulto iniciante (2x por semana)', location: 'Núcleo PUC – Prado Velho', days: '2 dias à escolha: segunda, quarta ou sábado', time: '19h–20h (seg. e qua.); 9h–10h15 (sáb.)', freq: '2x por semana' },
  { key: 'armstrong-3x-2027', label: 'Armstrong – adulto iniciante (3x por semana)', location: 'Núcleo PUC – Prado Velho', days: 'Segunda, quarta e sábado', time: '19h–20h (seg. e qua.); 9h–10h15 (sáb.)', freq: '3x por semana' },
];

const ctEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ctMoney = cents => (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// Valor da mensalidade (cheia) a partir do valor com desconto de pontualidade da tabela
const ctCheia = cents => Math.round(Number(cents || 0) * (100 + TEMPORADA.pontualidade) / 100);
const ctBlank = (v, w = 'long') => v ? `<b>${ctEsc(v)}</b>` : `<span class="ct-blank ${w}"></span>`;

/* Quadro de identificação. d = { minor, atleta:{name,cpf,rg,birth}, contratante:{name,cpf,rg,email,phone}, endereco, turma:{...}, imagem } */
function contratoPartes(d = {}) {
  const at = d.atleta || {}, ct = d.contratante || {};
  const doc = p => [p.cpf && `CPF ${ctEsc(p.cpf)}`, p.rg && `RG ${ctEsc(p.rg)}`].filter(Boolean).join(', ');
  const contratante = `${ctBlank(ct.name)}, ${doc(ct) || `CPF ${ctBlank('', 'short')}`}, residente em ${ctBlank(d.endereco)}, e-mail ${ctBlank(ct.email, 'mid')}, WhatsApp ${ctBlank(ct.phone, 'mid')}`;
  const atletaDocs = doc(at);
  return `<p><b>CONTRATADA:</b> ${CONTRATADA.nome} (“${CONTRATADA.fantasia}”), inscrita no CNPJ sob o nº ${CONTRATADA.cnpj}, com sede na ${CONTRATADA.endereco}, WhatsApp oficial ${CONTRATADA.whatsapp} e e-mail ${CONTRATADA.email}.</p>
  ${d.minor === false
    ? `<p><b>CONTRATANTE E ATLETA:</b> ${contratante}, nascido(a) em ${ctBlank(at.birth, 'short')}, que contrata os serviços em nome próprio.</p>`
    : d.minor === true
      ? `<p><b>CONTRATANTE (responsável legal):</b> ${contratante}, que contrata os serviços em favor do(a) atleta abaixo e responde por ele(a) nos termos da lei.</p>
         <p><b>ATLETA (beneficiário(a) dos serviços):</b> ${ctBlank(at.name)}, nascido(a) em ${ctBlank(at.birth, 'short')}${atletaDocs ? `, ${atletaDocs}` : ', sem CPF e RG informados (identificado(a) pelos documentos do responsável legal)'}.</p>`
      : `<p><b>CONTRATANTE:</b> o(a) atleta maior de idade ou, se o(a) atleta for menor de 18 anos, seu(sua) responsável legal, identificado(a) no Quadro-Resumo com nome, CPF, RG (quando houver), endereço, e-mail e WhatsApp.</p>
         <p><b>ATLETA:</b> a pessoa que participa das atividades, identificada no Quadro-Resumo. Atleta menor de idade sem CPF ou RG é identificado(a) pela data de nascimento e pelos documentos do responsável legal.</p>`}`;
}

function contratoQuadro(d = {}) {
  const t = d.turma || {};
  const row = (k, v) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`;
  return `<table class="ct-box"><caption>Quadro-Resumo</caption><tbody>
    ${row('Turma ou equipe', ctBlank(t.label))}
    ${row('Núcleo e local', ctBlank(t.location))}
    ${row('Dias e horários', t.days ? `<b>${ctEsc(t.days)}, ${ctEsc(t.time)}</b>` : ctBlank(''))}
    ${row('Frequência semanal', t.freq ? `<b>${ctEsc(t.freq)}</b>` : ctBlank('', 'short'))}
    ${d.isento
      ? row('Mensalidade', `<b>Isento(a)</b>, como integrante da comissão técnica ou da equipe administrativa da CONTRATADA (item 4.11)${t.fee_cents ? `. Valor da turma se a isenção terminar: ${ctMoney(ctCheia(t.fee_cents))}, ou ${ctMoney(t.fee_cents)} até o vencimento` : ''}`)
      : `${row('Mensalidade', t.fee_cents ? `<b>${ctMoney(ctCheia(t.fee_cents))}</b>, com vencimento todo dia ${TEMPORADA.vencimento} (revisão excepcional limitada a ${TEMPORADA.revisao}% na temporada, item 4.10)` : `${ctBlank('', 'short')}, com vencimento todo dia ${TEMPORADA.vencimento} (revisão excepcional limitada a ${TEMPORADA.revisao}% na temporada, item 4.10)`)}
    ${row('Pagamento até o vencimento', t.fee_cents ? `<b>${ctMoney(t.fee_cents)}</b>, com desconto de pontualidade de ${ctMoney(ctCheia(t.fee_cents) - t.fee_cents)} (Cláusula 4.2)` : `${ctBlank('', 'short')}, com desconto de pontualidade (Cláusula 4.2)`)}`}
    ${d.novo ? row('Primeira mensalidade', `a mensalidade de janeiro de 2027 proporcional aos treinos da turma a partir do primeiro treino do ciclo (${t.fee_cents ? `<b>${ctMoney(t.fee_cents)}</b>` : ctBlank('', 'short')} × treinos a partir do primeiro treino ÷ treinos de janeiro), com a conta exibida antes do pagamento, paga na matrícula por Pix gerado no formulário. Não há taxa de matrícula (item 2.7)`)
    : row('Taxa de rematrícula', d.isento ? '<b>Isento(a)</b> (item 4.11)'
      : d.turma ? `<b>${ctMoney(TEMPORADA.taxa)}</b>, por Pix gerado no formulário de rematrícula, antecipação de parte da mensalidade de janeiro de 2027, descontada dela (Cláusula 2.2)`
      : `<b>${ctMoney(TEMPORADA.taxa)}</b> na rematrícula, por Pix gerado no formulário, antecipação de parte da mensalidade de janeiro de 2027, descontada dela (Cláusula 2.2). Não há taxa na matrícula de atleta novo (item 2.7)`)}
    ${row('Vigência', `da confirmação da rematrícula ou da matrícula até <b>${TEMPORADA.fim}</b>, sem renovação automática para 2028`)}
    ${row('Uso de imagem e voz', d.imagem === true ? '<b>Autorizado</b> (Cláusula 13)' : d.imagem === false ? '<b>Não autorizado</b> (Cláusula 13)' : ctBlank('', 'short'))}
  </tbody></table>`;
}

function contratoHtml(d = {}) {
  const T = TEMPORADA;
  const EX = 10000; // valor hipotético dos exemplos do Anexo II (não expõe preço de nenhuma turma)
  const P = T.pacote;
  // Uma linha por mês até o teto; do teto em diante, uma linha só (ex.: 7 a 11 meses)
  const teto = Math.max(...[P.pix, P.cartao].map(e => P.min + Math.ceil((e.cap - e.start) / e.step)));
  const pacotes = Array.from({ length: Math.min(teto, P.max) - P.min + 1 }, (_, i) => P.min + i)
    .map(n => `<tr><td>${n === teto && n < P.max ? `${n} a ${P.max}` : n} meses</td><td class="num">${ctPct(ctPacoteDesconto(P.pix, n))}%</td><td class="num">${ctPct(ctPacoteDesconto(P.cartao, n))}%</td></tr>`).join('');
  // Exemplo hipotético de saída: 5 meses no Pix, saída com 2 meses usados
  const exPac = Math.round(EX * 5 * (1 - ctPacoteDesconto(P.pix, 5) / 100)), exUsado = EX * 2, exSaldo = exPac - exUsado, exTaxa = Math.round(exSaldo * P.taxaSaida / 100);
  const sign = d.assinatura;
  return `<div class="ct">
<h2 class="ct-title">Contrato de Prestação de Serviços de Treinamento Desportivo – Voleibol<br><small>Temporada 2027 · versão ${CONTRATO_VERSION}</small></h2>
${contratoPartes(d)}
${contratoQuadro(d)}
<p class="ct-note">As cláusulas que limitam direitos do CONTRATANTE estão destacadas em negrito, como exige o art. 54, § 4º, do Código de Defesa do Consumidor.</p>

<h3>1. Objeto</h3>
<p>1.1. A CONTRATADA presta ao(à) ATLETA serviços de treinamento desportivo na modalidade voleibol, na turma, nos dias e nos horários do Quadro-Resumo, com orientação de profissionais de Educação Física habilitados.</p>
<p>1.2. A CONTRATADA se obriga a empregar os meios adequados ao treinamento (obrigação de meio). <b>Não há garantia de resultado esportivo, de convocação para competições, de posição em quadra ou de tempo de jogo</b>, que dependem de critérios técnicos da comissão técnica.</p>
<p>1.3. Integram este contrato, como se nele estivessem transcritos: o Quadro-Resumo; o Anexo I (turmas e horários de 2027); o Anexo II (política de cobrança); e o Regulamento do Atleta 2027, disponível em apollovoleibol.github.io/management_panel_v2/regulamento-2027.html. Havendo divergência, prevalece este contrato.</p>

<h3>2. Rematrícula, matrícula, taxa e confirmação</h3>
<p>2.1. A rematrícula é feita de ${T.rematricula} pelo formulário oficial, com revisão do cadastro, preenchimento da anamnese, escolha da turma (e da posição, nas equipes competitivas), aceite deste contrato e pagamento da taxa de rematrícula.</p>
<p>2.2. A taxa de rematrícula é de <b>${ctMoney(T.taxa)}</b>, paga por Pix gerado no próprio formulário pela plataforma de cobrança da CONTRATADA (item 4.8). <b>Ela é uma antecipação de parte da mensalidade de janeiro de 2027</b>, paga como sinal de confirmação da vaga (arts. 417 a 420 do Código Civil), e não uma cobrança adicional: o valor é descontado integralmente da mensalidade de janeiro, que fica reduzida ao saldo. O saldo pago até o vencimento é o valor com desconto de pontualidade menos a taxa; pago depois do vencimento, o saldo é acrescido de ${T.pontualidade}% (perda do desconto de pontualidade, item 4.2) e dos encargos da Cláusula 5, calculados só sobre ele. Se a rematrícula for confirmada depois do vencimento de janeiro, o saldo vence ${T.janeiroTardio} (três) dias depois da confirmação.</p>
<p>2.3. <b>A rematrícula só é confirmada com a taxa paga e sem mensalidade de 2026 em aberto.</b> O pagamento da taxa é confirmado automaticamente pela plataforma de cobrança, e a situação aparece no formulário. <b>Mensalidades de 2026 em aberto precisam ser quitadas antes</b>, no próprio formulário, até ${T.prazoDebitos}, pelo valor-base das mensalidades em atraso, sem multa nem juros, por Pix ou por cartão de crédito (com acréscimo de ${ctPct(T.acrescimoCartaoDebito)}% no cartão). Depois desse prazo, a quitação e a rematrícula são tratadas diretamente com a secretaria da CONTRATADA.</p>
<p>2.4. A rematrícula garante prioridade na formação das turmas, mas não a manutenção do mesmo horário ou da mesma composição de 2026. A troca de turma depende de vaga e de avaliação técnica. Se a turma escolhida não for formada ou não houver vaga, a CONTRATADA oferecerá alternativa; não havendo acordo, a taxa é devolvida integralmente em até 10 (dez) dias.</p>
<p>2.5. Por ser contratado pela internet, o CONTRATANTE pode desistir deste contrato em até 7 (sete) dias da confirmação, com devolução integral da taxa (art. 49 do Código de Defesa do Consumidor). <b>Fora desse prazo e da hipótese do item 2.4, se o CONTRATANTE desistir antes de janeiro de 2027, o valor antecipado não é devolvido</b>, pois funciona como sinal pela vaga reservada e pela organização da temporada (art. 418 do Código Civil). Se a CONTRATADA não prestar os serviços por motivo que lhe seja imputável, devolve o valor integralmente. Mantido o contrato, o valor é sempre aproveitado na mensalidade de janeiro.</p>
<p>2.6. As atividades de 2026 terminam em ${T.encerramento2026}. Há recesso de fim de ano, sem atividades regulares, e o retorno está previsto para ${T.retorno}. Datas e horários definitivos são comunicados pelos canais oficiais.</p>
${d.novo ? `<p>2.7. <b>Matrícula de atleta novo:</b> a matrícula de atleta sem cadastro na temporada 2026, feita pelo formulário oficial antes do início dos treinos de 2027, não tem taxa nem exige treino experimental. A primeira mensalidade é a de janeiro de 2027, proporcional aos treinos da turma a partir do primeiro treino do ciclo 2027 (valor com desconto de pontualidade do Quadro-Resumo × treinos a partir do primeiro treino ÷ treinos previstos no mês, descontados os cancelados; os treinos do recesso entre os ciclos não são cobrados), com a conta exibida antes do pagamento, e é paga na matrícula por Pix gerado no formulário; a vaga é confirmada com a confirmação desse pagamento, e as mensalidades seguintes vencem a partir de fevereiro de 2027. O CONTRATANTE pode desistir em até 7 (sete) dias da confirmação, com devolução integral do valor pago (art. 49 do Código de Defesa do Consumidor). A matrícula feita durante a temporada, depois do treino experimental aprovado, tem a primeira mensalidade proporcional aos treinos restantes do mês, com a conta exibida antes do pagamento. Na matrícula de atleta novo não se aplicam os itens 2.1 a 2.6; as demais cláusulas valem integralmente, contadas da confirmação da matrícula.</p>` : `<p>2.7. <b>Matrícula de atleta novo:</b> a matrícula feita durante a temporada, pelo formulário de matrícula da CONTRATADA, depois do treino experimental aprovado, não tem taxa. A primeira mensalidade é proporcional aos treinos restantes do mês a partir da data de início escolhida (valor com desconto de pontualidade × treinos restantes ÷ treinos previstos no mês, descontados os cancelados), com a conta exibida antes do pagamento, e é paga na matrícula; a vaga é confirmada com a confirmação desse pagamento. O CONTRATANTE pode desistir em até 7 (sete) dias da confirmação, com devolução integral do valor pago (art. 49 do Código de Defesa do Consumidor). Na matrícula de atleta novo não se aplicam os itens 2.1 a 2.6; as demais cláusulas valem integralmente, contadas da confirmação da matrícula.</p>`}

<h3>3. Vigência e cancelamento</h3>
<p>3.1. O contrato vale da confirmação da rematrícula ou da matrícula até ${T.fim}. Termina nessa data, sem renovação automática; a continuidade em 2028 depende de nova rematrícula.</p>
<p>3.2. O CONTRATANTE pode cancelar a qualquer tempo, sem multa (no pacote pago antecipadamente, vale o item 3.4), pelo WhatsApp oficial ${CONTRATADA.whatsapp} ou pelo e-mail ${CONTRATADA.email}. A CONTRATADA confirma o recebimento por escrito, com data, em até 2 (dois) dias úteis; essa confirmação serve de protocolo.</p>
<p>3.3. <b>Para que a mensalidade seguinte não seja cobrada, o pedido deve ser feito com pelo menos ${T.aviso} (trinta) dias de antecedência do próximo vencimento.</b> Pedido feito depois desse prazo encerra o contrato no vencimento subsequente: essa última mensalidade é devida e o(a) ATLETA pode treinar até o fim do período pago.</p>
<p>3.4. <b>Saída de pacote pago antecipadamente (item 4.7 e Anexo II): o CONTRATANTE pode sair do pacote a qualquer tempo. Os meses do pacote já iniciados na data do pedido, incluído o mês em curso, são considerados usados e recalculados pelo valor com desconto de pontualidade, sem o desconto do pacote. Do saldo que sobrar, é retida uma taxa de saída de ${P.taxaSaida}% (vinte por cento), que compensa o desconto concedido pela antecipação e a vaga reservada pelo período do pacote; o restante é devolvido.</b> Não há taxa de saída, e o saldo é devolvido integralmente: (a) nos primeiros ${P.arrependimento} (sete) dias depois da confirmação do pagamento do pacote, quando todo o valor pago é devolvido (art. 49 do Código de Defesa do Consumidor); (b) em lesão ou doença que impeça a prática, comprovada por atestado médico; (c) em mudança de cidade, comprovada; (d) se a turma for extinta (item 3.5, c). O pedido é feito pela Área do Atleta ou pelos canais oficiais; a administração confere o comprovante nas hipóteses (b) e (c) e informa o cálculo antes da devolução, que é feita em até ${P.devolucao} (trinta) dias da aprovação, pelo mesmo meio de pagamento. Sair do pacote não encerra o contrato: a partir do mês seguinte, a mensalidade volta a ser cobrada mês a mês, salvo se o CONTRATANTE também cancelar o contrato (itens 3.2 e 3.3).</p>
<p>3.5. A CONTRATADA pode encerrar o contrato, com aviso por escrito: (a) por falta grave do(a) ATLETA ou do CONTRATANTE prevista no Regulamento do Atleta, após o procedimento da Cláusula 10; (b) por inadimplência superior a ${T.rescisao} (sessenta) dias, com liberação da vaga e sem prejuízo da cobrança do débito; (c) se a turma for extinta, hipótese em que oferece outra turma ou devolve o que tiver sido pago por período não usufruído.</p>

<h3>4. Mensalidades e pagamento</h3>
<p>4.1. O CONTRATANTE paga a mensalidade do Quadro-Resumo, com vencimento todo dia ${T.vencimento}, pelos meios oficiais da CONTRATADA, na plataforma de cobrança: Pix mensal (QR Code ou código copia e cola de cada mensalidade), cartão de crédito com cobrança recorrente e, quando a CONTRATADA o disponibilizar, Pix Automático. A mensalidade é emitida inicialmente no Pix mensal. No Pix Automático, o CONTRATANTE autoriza a recorrência no aplicativo do próprio banco; enquanto a autorização não for confirmada pelo banco, ou se for recusada, a mensalidade é paga por Pix mensal. A forma de pagamento pode ser trocada pelo CONTRATANTE a qualquer tempo, na Área do Atleta ou pelos canais oficiais, para as mensalidades seguintes.</p>
<p>4.2. <b>Desconto de pontualidade:</b> a mensalidade paga integralmente até a data do vencimento tem desconto de pontualidade, no valor indicado no Quadro-Resumo. O desconto é um benefício concedido a quem paga em dia; <b>a mensalidade paga após o vencimento é devida pelo valor integral, sem o desconto</b>, acrescida dos encargos da Cláusula 5, calculados sobre o valor integral. A perda do desconto vale só para a mensalidade paga em atraso. Se o vencimento cair em sábado, domingo ou feriado, o pagamento no primeiro dia útil seguinte conserva o desconto. O desconto de pontualidade não pode ser reduzido nem suprimido durante a vigência deste contrato.</p>
<p>4.3. A cobrança é emitida pelo valor com desconto de pontualidade. Se não for paga até o vencimento, a cobrança em aberto é atualizada para o valor integral com os encargos da Cláusula 5, calculados até a data do pagamento, com o cálculo informado ao CONTRATANTE.</p>
<p>4.4. <b>A mensalidade é um valor fixo mensal, que não depende da quantidade de treinos do mês, e já considera feriados e os recessos do calendário. Faltas do(a) ATLETA, justificadas ou não, não reduzem nem dispensam a mensalidade.</b> A única exceção é a primeira mensalidade da matrícula de atleta novo, proporcional aos treinos restantes do mês (item 2.7).</p>
<p>4.5. Treino cancelado por iniciativa da CONTRATADA (indisponibilidade de quadra ou de professor, por exemplo) é reposto em até ${T.reposicao} (sessenta) dias, em data comunicada com antecedência. <b>A reposição substitui o treino cancelado e não gera crédito nem abatimento na mensalidade.</b> Se a CONTRATADA não oferecer a reposição nesse prazo, o CONTRATANTE pode cancelar o contrato sem a antecedência do item 3.3. Suspensões determinadas por autoridade pública ou por caso fortuito e força maior seguem a Cláusula 15.</p>
<p>4.6. Os valores do Quadro-Resumo valem para toda a temporada 2027. Não há reajuste periódico nem por índice durante a vigência; a única alteração de preço admitida é a revisão excepcional do item 4.10.</p>
<p>4.7. <b>Pacotes:</b> a partir de ${P.inicio}, o CONTRATANTE pode pagar antecipadamente um pacote de ${P.min} (três) a ${P.max} (onze) mensalidades consecutivas, com o desconto do Anexo II, que aumenta com o número de meses. O pacote começa no primeiro mês ainda não pago e termina, no máximo, em dezembro de 2027, sem atravessar para a temporada seguinte; janeiro de 2027 é sempre pago como mensalidade avulsa, com o abatimento da taxa de rematrícula (item 2.2). Só pode contratar pacote quem não tiver mensalidade em atraso, e cada ATLETA tem um pacote em andamento por vez. O pacote é pago em uma única cobrança, por Pix ou cartão de crédito, e só vale depois da confirmação do pagamento; o desconto incide sobre o valor com desconto de pontualidade, já que o pagamento é antecipado. Os meses cobertos pelo pacote não geram mensalidade nem encargos da Cláusula 5. A CONTRATADA avisa com ${P.avisoFim} (trinta) dias de antecedência o fim do pacote; depois do último mês, a mensalidade volta a ser cobrada mês a mês. Se o(a) ATLETA passar para turma de valor maior durante o pacote, o CONTRATANTE paga a diferença dos meses restantes. Os descontos de pacote não se acumulam com outras promoções, salvo aviso em contrário. A saída do pacote segue o item 3.4. Despesas com competições, viagens, uniformes e eventos não estão incluídas na mensalidade (Cláusulas 7 e 8).</p>
<p>4.8. A CONTRATADA pode trocar a plataforma de cobrança (hoje, a Área do Atleta do sistema Huddle, com os pagamentos processados pelo Asaas), inclusive por outro sistema, e os meios de pagamento disponíveis, mediante aviso com pelo menos 30 (trinta) dias de antecedência, com as instruções para a nova forma de pagamento. A troca não altera o valor da mensalidade, não cria custo adicional para o CONTRATANTE e dispensa novo contrato. Se a nova forma de pagamento impedir o CONTRATANTE de pagar, ele pode cancelar sem a antecedência do item 3.3.</p>
<p>4.9. A Política de Cobrança (Anexo II) pode ser atualizada pela CONTRATADA, com aviso pelos canais oficiais, para criar, alterar ou encerrar pacotes e condições de pagamento antecipado, sempre dentro dos limites da Cláusula 5 e sem reduzir o desconto de pontualidade do item 4.2. A taxa de saída do item 3.4 nunca passa de ${P.taxaSaida}% e o prazo de saída sem taxa nunca é menor que ${P.arrependimento} dias. Pacotes já contratados mantêm as condições da data da compra.</p>
<p>4.10. <b>Revisão excepcional por aumento do custo de quadra: se o locador do ginásio ou da quadra usada pela turma aumentar o valor da locação durante a vigência, a CONTRATADA pode revisar a mensalidade dessa turma para recompor o equilíbrio do contrato (art. 317 do Código Civil), observados os limites abaixo. A soma das revisões na temporada não pode passar de ${T.revisao}% (dez por cento) do valor do Quadro-Resumo.</b></p>
<ul>
<li>a revisão nunca é maior que o impacto proporcional do aumento da locação no custo da turma;</li>
<li>é comunicada por escrito, pelos canais oficiais, com pelo menos 30 (trinta) dias de antecedência do vencimento em que passa a valer, informando o local, o percentual de aumento da locação e os novos valores (mensalidade e valor com desconto de pontualidade, que é mantido);</li>
<li>o CONTRATANTE pode pedir o documento do reajuste da locação, que a CONTRATADA apresenta em até 5 (cinco) dias úteis;</li>
<li>vale só para as mensalidades que vencerem depois do prazo do aviso, não alcança mensalidades vencidas nem pacotes já pagos;</li>
<li>o CONTRATANTE que não concordar pode cancelar o contrato sem custo e sem a antecedência do item 3.3, até a data em que a revisão passa a valer, pagando apenas as mensalidades pelo valor anterior até lá.</li>
</ul>
<p>4.11. <b>Isenção:</b> o(a) ATLETA que integra a comissão técnica ou a equipe administrativa da CONTRATADA pode ser isento(a), por decisão da administração, da taxa de rematrícula e das mensalidades, o que fica registrado no Quadro-Resumo. A isenção não alcança despesas de competições, viagens, uniformes e eventos (Cláusulas 7 e 8), salvo aviso em contrário. A CONTRATADA pode encerrar a isenção com aviso de 30 (trinta) dias; a partir daí, a mensalidade da turma passa a ser cobrada mês a mês, pelo valor do Anexo I vigente, e o(a) ATLETA ou o CONTRATANTE que não concordar pode cancelar sem custo.</p>

<h3>5. Atraso e inadimplência</h3>
<p>5.1. <b>A mensalidade não paga até o vencimento fica sujeita, sobre o valor integral (sem o desconto de pontualidade), a:</b></p>
<ul>
<li><b>multa moratória de ${T.multa}% (dois por cento)</b>, cobrada uma única vez (art. 52, § 1º, do Código de Defesa do Consumidor);</li>
<li><b>juros de mora simples de ${T.juros}% (um por cento) ao mês</b>, sem capitalização, calculados dia a dia desde o dia seguinte ao vencimento até o pagamento (arts. 395 e 406 do Código Civil);</li>
<li><b>correção monetária pela variação do IPCA/IBGE</b>, desde o vencimento até o pagamento, ou pelo índice oficial que o substituir. Variação negativa do índice não reduz o valor devido.</li>
</ul>
<p>5.2. Os encargos correm até a quitação. Mudanças da Política de Cobrança não podem aumentar os percentuais do item 5.1 e só valem para mensalidades que vencerem depois do aviso.</p>
<p>5.3. <b>Com ${T.suspensao} (trinta) dias de atraso, contados do vencimento, o(a) ATLETA pode ser suspenso(a) de treinos e atividades e deixar de ser convocado(a) para competições</b> até a quitação, com aviso prévio pelos canais oficiais. Durante a suspensão a vaga fica reservada e o contrato continua em vigor, de modo que as mensalidades seguintes continuam vencendo, salvo cancelamento na forma da Cláusula 3. A participação volta no primeiro treino depois da confirmação do pagamento.</p>
<p>5.4. Débito não pago pode ser cobrado extrajudicial ou judicialmente. <b>Antes, a CONTRATADA envia ao CONTRATANTE aviso por escrito, pelos contatos cadastrados, com o valor atualizado e prazo mínimo de ${T.avisoNegativacao} (dez) dias para pagamento; sem o pagamento, o débito pode ser registrado em cadastros de proteção ao crédito (SPC, Serasa e similares) ou levado a protesto.</b> O registro observa a comunicação prévia do art. 43, § 2º, do Código de Defesa do Consumidor, e o protesto, a Lei nº 9.492/1997. Quitado o débito, a CONTRATADA pede a baixa do registro ou fornece a carta de anuência do protesto em até 5 (cinco) dias úteis.</p>
<p>5.5. A cobrança nunca expõe o(a) ATLETA ou o CONTRATANTE a constrangimento ou ameaça, nem é feita perante colegas ou em treinos e competições (art. 42 do Código de Defesa do Consumidor). Valores cobrados indevidamente são devolvidos na forma da lei.</p>
<p>5.6. Os percentuais desta cláusula são o máximo aplicável. A CONTRATADA pode aplicar valores menores ou conceder tolerância, sem que isso altere o contrato ou se torne obrigatório nos meses seguintes.</p>

<h3>6. Frequência</h3>
<p>6.1. <b>Atletas de equipes competitivas (indicadas no Anexo I) devem ter presença mínima de ${T.frequencia}% (setenta e cinco por cento) nos treinos e atividades programadas de cada mês.</b> Abaixo disso, a comissão técnica pode deixar de convocar o(a) ATLETA para competições, transferi-lo(a) para outra turma do mesmo valor ou inferior, ou, em caso de reincidência, desligá-lo(a) da equipe competitiva, sempre considerando as justificativas apresentadas (saúde, provas escolares, luto e situações semelhantes).</p>
<p>6.2. O desligamento da equipe competitiva não encerra o contrato: o(a) ATLETA pode seguir em outra turma compatível, ou o CONTRATANTE pode cancelar na forma da Cláusula 3.</p>

<h3>7. Uniformes e equipamentos</h3>
<p>7.1. <b>A partir de ${T.uniforme}, o uso do uniforme de treino da Apollo é obrigatório</b>, assim como roupas e acessórios adequados à prática do voleibol (tênis próprio para quadra e, quando indicado pelo técnico, joelheiras e outros itens de proteção).</p>
<p>7.2. <b>O técnico pode impedir a participação no treino do(a) ATLETA que estiver sem uniforme ou sem os acessórios adequados, sem desconto na mensalidade.</b> O(A) ATLETA menor de idade impedido(a) de treinar permanece sob supervisão no local até o fim do horário ou até ser buscado(a).</p>
<p>7.3. Os uniformes são vendidos à parte, sob encomenda, com prazo de entrega informado no pedido. Se a CONTRATADA não tiver uniforme disponível para entrega, a obrigatoriedade fica suspensa para quem fez o pedido até a entrega.</p>

<h3>8. Competições e viagens</h3>
<p>8.1. A convocação e a escalação são de responsabilidade exclusiva da comissão técnica, por critérios técnicos, táticos, físicos e comportamentais e pela adimplência (Cláusula 5.3).</p>
<p>8.2. Inscrições, taxas de federação, transporte, hospedagem, alimentação e outras despesas de competições e viagens não estão incluídas na mensalidade. A CONTRATADA informa por escrito o valor estimado e o prazo de pagamento antes de cada evento; a participação depende da adesão do CONTRATANTE.</p>
<p>8.3. A participação de ATLETA menor de idade em competições e viagens depende de autorização específica por escrito do responsável legal para cada evento, além das autorizações exigidas pelo Estatuto da Criança e do Adolescente.</p>
<p>8.4. <b>Desistência depois da confirmação da participação obriga ao reembolso das despesas já pagas pela CONTRATADA em nome do(a) ATLETA que não possam ser canceladas ou reaproveitadas</b>, mediante apresentação dos comprovantes. Desistências por motivo de saúde comprovado ou outro motivo de força maior são analisadas caso a caso.</p>

<h3>9. Saúde e segurança</h3>
<p>9.1. O CONTRATANTE responde a anamnese no formulário de rematrícula e declara que as informações são verdadeiras, completas e atuais, comprometendo-se a informar qualquer mudança de saúde, lesão, medicação ou restrição do(a) ATLETA antes do treino seguinte.</p>
<p>9.2. Quando a anamnese ou o acompanhamento indicarem risco, a CONTRATADA pode solicitar avaliação médica antes da continuidade e, até apresentá-la, afastar o(a) ATLETA das atividades que representem risco, sem que isso configure descumprimento do contrato.</p>
<p>9.3. Em caso de mal-estar ou lesão, a CONTRATADA presta os primeiros socorros, aciona o serviço de emergência quando necessário e avisa o contato de emergência cadastrado. Despesas médicas, hospitalares e de transporte para atendimento correm por conta do CONTRATANTE ou de seu plano de saúde.</p>
<p>9.4. Este contrato não exclui nem limita as responsabilidades da CONTRATADA previstas em lei pela segurança e pela adequada prestação dos serviços.</p>

<h3>10. Conduta e Regulamento do Atleta</h3>
<p>10.1. O(A) ATLETA e o CONTRATANTE se comprometem a respeitar professores, colegas, adversários, árbitros, funcionários e público; a cumprir horários; a não praticar condutas agressivas, discriminatórias ou de assédio; e a seguir o Regulamento do Atleta 2027.</p>
<p>10.2. O descumprimento sujeita o(a) ATLETA às medidas do Regulamento do Atleta, de forma proporcional à gravidade: advertência verbal, advertência escrita, suspensão de treinos ou competições e desligamento. <b>Suspensão e desligamento só são aplicados depois de ouvir o(a) ATLETA e, se menor de idade, seu responsável legal</b>, salvo afastamento imediato e provisório quando houver risco à integridade de alguém.</p>
<p>10.3. Medidas disciplinares não geram cobrança de multa. Danos materiais causados com dolo ou culpa devem ser ressarcidos pelo valor comprovado.</p>

<h3>11. Atleta menor de idade</h3>
<p>11.1. O responsável legal contrata em nome próprio e responde pelas obrigações deste contrato, inclusive as financeiras.</p>
<p>11.2. A CONTRATADA é responsável pelo(a) ATLETA menor de idade durante o horário da atividade, no local de treino. <b>Antes do início e depois do término, a responsabilidade é do responsável legal</b>, que deve trazer e buscar o(a) ATLETA pontualmente. Se o(a) ATLETA puder chegar ou sair desacompanhado(a), o responsável legal deve autorizar por escrito.</p>
<p>11.3. O responsável legal recebe os comunicados, autoriza competições e viagens, e exerce os direitos do(a) ATLETA previstos neste contrato e na Lei Geral de Proteção de Dados.</p>

<h3>12. Proteção de dados pessoais (LGPD)</h3>
<p>12.1. A CONTRATADA é a controladora dos dados pessoais do(a) ATLETA e do CONTRATANTE, tratados conforme a Lei nº 13.709/2018 (LGPD), para: executar este contrato (cadastro, turmas, frequência, cobrança e comunicação); cumprir obrigações legais e fiscais; inscrever o(a) ATLETA em competições e federações; e zelar pela saúde e segurança na prática esportiva.</p>
<p>12.2. Os dados de saúde (anamnese, estatura e peso) são dados sensíveis, tratados com consentimento específico e destacado, dado no formulário pelo(a) ATLETA ou, se menor de idade, por seu responsável legal (arts. 11 e 14 da LGPD), e para a proteção da vida e da integridade física do(a) ATLETA. O acesso é restrito à comissão técnica e à administração.</p>
<p>12.3. Os dados podem ser compartilhados apenas com organizadores de competições e federações (para inscrições), com a plataforma de cobrança, com os provedores de tecnologia que hospedam os sistemas da CONTRATADA, inclusive com servidores fora do Brasil, observado o art. 33 da LGPD, e com autoridades, quando a lei exigir. A CONTRATADA não vende dados pessoais.</p>
<p>12.4. <b>Os dados são mantidos por ${T.retencao} (três) anos depois do fim do vínculo</b> e, em seguida, eliminados ou anonimizados, exceto os que a lei obriga a guardar por mais tempo (registros fiscais e financeiros, por exemplo), mantidos apenas pelo prazo legal.</p>
<p>12.5. O titular ou seu responsável legal pode pedir confirmação, acesso, correção, portabilidade, eliminação e informação sobre compartilhamento, e revogar consentimentos, pelo e-mail ${CONTRATADA.email}, que é também o canal do encarregado pelo tratamento. A CONTRATADA responde em até 15 (quinze) dias. A revogação do consentimento para dados de saúde impede a participação em atividades físicas, por razão de segurança.</p>
<p>12.6. Em caso de incidente de segurança com risco relevante, a CONTRATADA comunica os titulares afetados e a Autoridade Nacional de Proteção de Dados, na forma da lei.</p>

<h3>13. Uso de imagem e voz</h3>
<p>13.1. A captação e a divulgação da imagem, da voz e do nome do(a) ATLETA dependem de autorização específica, dada ou recusada no formulário e registrada no Quadro-Resumo. A recusa não prejudica a matrícula nem a participação nas atividades.</p>
<p>13.2. Quando autorizado, o uso é gratuito, por prazo indeterminado enquanto não revogado, em território nacional e na internet, exclusivamente para fins institucionais, esportivos e de comunicação da CONTRATADA (redes sociais, site, materiais impressos e vídeos institucionais), vedado uso ofensivo, vexatório ou alheio a essas finalidades. Não autoriza a venda da imagem a terceiros.</p>
<p>13.3. A autorização pode ser revogada a qualquer tempo, por escrito, pelos canais oficiais. A revogação vale para novas publicações; materiais já publicados são retirados dos canais controlados pela CONTRATADA em até 15 (quinze) dias, quando tecnicamente possível, e não se exige a retirada de impressos já distribuídos.</p>
<p>13.4. Sem autorização, a CONTRATADA não publica imagens em que o(a) ATLETA possa ser identificado(a). Em registros coletivos de jogos e eventos abertos ao público, a CONTRATADA evita o destaque do(a) ATLETA e, se solicitado, retira ou desfoca a imagem.</p>

<h3>14. Comunicações</h3>
<p>14.1. As comunicações são feitas pelo WhatsApp oficial e pelo e-mail da CONTRATADA e pelos contatos informados pelo CONTRATANTE, que se obriga a mantê-los atualizados. Mensagens enviadas aos contatos cadastrados são consideradas recebidas.</p>
<p>14.2. Mudanças de dias, horários ou local de treino são comunicadas com pelo menos 15 (quinze) dias de antecedência, salvo emergência. Se a mudança impedir a participação, o CONTRATANTE pode cancelar sem a antecedência do item 3.3 e sem qualquer custo adicional.</p>

<h3>15. Caso fortuito e força maior</h3>
<p>15.1. Eventos alheios ao controle das partes (determinação de autoridade, calamidade, epidemia, interdição do local, eventos climáticos graves) podem suspender as atividades. A CONTRATADA repõe os treinos quando possível ou oferece atividade alternativa. Se a suspensão passar de 30 (trinta) dias, o CONTRATANTE pode suspender os pagamentos do período sem atividade ou cancelar sem custo.</p>

<h3>16. Alterações</h3>
<p>16.1. Alterações deste contrato e dos anexos são comunicadas com pelo menos 30 (trinta) dias de antecedência e não alteram valores durante a temporada, ressalvada a revisão excepcional do item 4.10. O CONTRATANTE que não concordar pode cancelar sem custo antes de a alteração entrar em vigor.</p>

<h3>17. Aceite e assinatura eletrônica</h3>
<p>17.1. O contrato é aceito eletronicamente no formulário de rematrícula, depois da identificação do CONTRATANTE por CPF ou WhatsApp e data de nascimento do(a) ATLETA, ou no formulário de matrícula de atleta novo, pelo WhatsApp usado no agendamento do treino experimental. O aceite registra data e hora, endereço IP, dispositivo, a versão do contrato e um código de integridade (SHA-256) do texto aceito ou, na matrícula de atleta novo, dos dados contratados (atleta, quem paga, plano, data de início e valor).</p>
<p>17.2. As partes reconhecem esse aceite como assinatura eletrônica válida, nos termos do art. 10, § 2º, da Medida Provisória nº 2.200-2/2001 e da Lei nº 14.063/2020. O CONTRATANTE pode baixar uma via em PDF a qualquer momento e, se quiser, assiná-la também com a assinatura gov.br.</p>

<h3>18. Solução de conflitos e foro</h3>
<p>18.1. As partes buscarão resolver divergências primeiro pelos canais oficiais e, se necessário, por mediação, sem prejuízo do direito do CONTRATANTE de recorrer ao Procon, à plataforma consumidor.gov.br ou ao Judiciário.</p>
<p>18.2. Fica eleito o foro do domicílio do CONTRATANTE (art. 101, I, do Código de Defesa do Consumidor).</p>

<h3>Anexo I – Turmas e horários 2027</h3>
<p>A mensalidade de cada turma é informada no formulário de rematrícula ou de matrícula e consta do Quadro-Resumo deste contrato, para a turma contratada. As equipes competitivas (Cláusula 6) estão indicadas.</p>
<div class="ct-turmas">${contratoTurmas(d.turmas || TURMAS_2027)}</div>

<h3>Anexo II – Política de cobrança (vigente no início da temporada)</h3>
<p>Esta política pode ser atualizada na forma do item 4.9, dentro dos limites da Cláusula 5. A versão em vigor fica disponível pelos canais oficiais.</p>
<p><b>Pagamento até o vencimento (dia ${T.vencimento}):</b> valor com desconto de pontualidade (Quadro-Resumo).</p>
${d.novo ? `<p><b>Janeiro de 2027:</b> na matrícula de atleta novo antes do início dos treinos, a mensalidade de janeiro é paga na matrícula, proporcional aos treinos a partir do primeiro treino da turma (item 2.7), e não é cobrada de novo; as mensalidades seguintes vencem a partir de fevereiro.</p>` : ''}<p><b>Janeiro de 2027:</b> os ${ctMoney(T.taxa)} pagos na rematrícula são descontados da mensalidade de janeiro (item 2.2). Exemplo hipotético: mensalidade de ${ctMoney(ctCheia(EX))} (${ctMoney(EX)} até o vencimento); em janeiro, o saldo é de ${ctMoney(EX - T.taxa)} pago até o dia ${T.vencimento}, ou ${ctMoney(ctCheia(EX - T.taxa))} (saldo + ${T.pontualidade}%) mais os encargos sobre esse valor depois dele. Rematrícula confirmada depois do vencimento de janeiro: o saldo vence ${T.janeiroTardio} dias depois da confirmação.</p>
<p><b>Pagamento após o vencimento:</b> valor integral da mensalidade, com multa única de ${T.multa}%, juros simples de ${T.juros}% ao mês calculados dia a dia e correção pelo IPCA, até o pagamento; possível suspensão das atividades e das convocações com ${T.suspensao} dias de atraso; aviso escrito e possível registro em cadastros de proteção ao crédito ou protesto; encerramento do contrato com mais de ${T.rescisao} dias de atraso.</p>
<p>Exemplo hipotético (mensalidade de ${ctMoney(ctCheia(EX))}, com desconto de pontualidade ${ctMoney(EX)}), paga com 30 dias de atraso: ${ctMoney(ctCheia(EX))} + multa de ${ctMoney(Math.round(ctCheia(EX) * T.multa / 100))} + juros de ${ctMoney(Math.round(ctCheia(EX) * T.juros / 100))} = ${ctMoney(ctCheia(EX) + Math.round(ctCheia(EX) * T.multa / 100) + Math.round(ctCheia(EX) * T.juros / 100))}, mais a correção do período.</p>
<p><b>Formas de pagamento da mensalidade:</b> Pix mensal (QR Code ou copia e cola), que é a forma inicial, cartão de crédito recorrente e, quando disponível, Pix Automático, trocados pelo CONTRATANTE na Área do Atleta ou pelos canais oficiais (item 4.1).</p>
<p><b>Pacotes com pagamento antecipado</b> (a partir de ${P.inicio}; de ${P.min} a ${P.max} meses consecutivos, terminando até dezembro de 2027; item 4.7). Desconto sobre a soma das mensalidades do pacote pelo valor com desconto de pontualidade: no Pix, ${ctPct(P.pix.start)}% com ${P.min} meses, mais ${ctPct(P.pix.step)} ponto percentual por mês a mais, até ${ctPct(P.pix.cap)}%; no cartão de crédito, ${ctPct(P.cartao.start)}% com ${P.min} meses, mais ${ctPct(P.cartao.step)} ponto percentual por mês a mais, até ${ctPct(P.cartao.cap)}%:</p>
<table class="ct-grid"><thead><tr><th>Pacote</th><th class="num">Pix</th><th class="num">Cartão de crédito</th></tr></thead><tbody>${pacotes}</tbody></table>
<p><b>Saída do pacote (item 3.4):</b> os meses já iniciados voltam ao valor com desconto de pontualidade e é retida taxa de ${P.taxaSaida}% sobre o saldo que sobrar. Sem taxa: nos primeiros ${P.arrependimento} dias depois do pagamento (devolução integral), em lesão ou doença com atestado médico, em mudança de cidade comprovada ou se a turma for extinta. Exemplo hipotético: mensalidade de ${ctMoney(EX)} até o vencimento, pacote de 5 meses no Pix com ${ctPct(ctPacoteDesconto(P.pix, 5))}% de desconto = ${ctMoney(exPac)}. Saída no segundo mês: 2 meses usados × ${ctMoney(EX)} = ${ctMoney(exUsado)}; saldo de ${ctMoney(exSaldo)}; taxa de saída de ${ctMoney(exTaxa)}; devolução de ${ctMoney(exSaldo - exTaxa)}.</p>

${sign ? `<div class="ct-sign"><p><b>Aceite eletrônico</b></p>
<p>Aceito por ${ctEsc(sign.name)} em ${ctEsc(sign.at)}${sign.ip ? `, IP ${ctEsc(sign.ip)}` : ''}.</p>
<p class="ct-hash">Código de integridade (SHA-256): ${ctEsc(sign.hash || '—')}</p></div>`
    : `<div class="ct-sign"><p>Curitiba/PR, data do aceite eletrônico.</p><p>${CONTRATADA.nome} · CNPJ ${CONTRATADA.cnpj}</p></div>`}
</div>`;
}

function contratoTurmas(turmas) {
  const groups = {};
  turmas.forEach(t => { (groups[t.location] = groups[t.location] || []).push(t); });
  return Object.entries(groups).map(([loc, list]) => `<p class="ct-loc"><b>${ctEsc(loc)}</b></p>
    <table class="ct-grid"><thead><tr><th>Turma ou equipe</th><th>Dias e horário</th><th>Frequência</th></tr></thead><tbody>
    ${list.map(t => `<tr><td>${ctEsc(t.label)}${t.comp ? ' <small>(equipe competitiva)</small>' : ''}</td><td>${ctEsc(t.days)}, ${ctEsc(t.time)}</td><td>${ctEsc(t.freq)}</td></tr>`).join('')}
    </tbody></table>`).join('');
}

// Texto puro e normalizado do contrato: é sobre ele que se calcula o código de integridade
function contratoTexto(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.textContent.replace(/\s+/g, ' ').trim();
}
async function contratoHash(html) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(contratoTexto(html)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

if (typeof module !== 'undefined') module.exports = { CONTRATO_VERSION, TURMAS_2027, TEMPORADA, contratoHtml, ctCheia, ctPacoteDesconto };
if (typeof window !== 'undefined') Object.assign(window, { CONTRATO_VERSION, CONTRATADA, TEMPORADA, TURMAS_2027, contratoHtml, contratoTurmas, contratoTexto, contratoHash, ctMoney, ctCheia });
