// Lembretes de rematrícula (077): texto da mensagem, fila por família e registro antes de abrir o WhatsApp
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const js = readFileSync('js/reenroll-page.js', 'utf8').replace(/\r\n/g, '\n');
const html = readFileSync('index.html', 'utf8');
const fnBody = name => { const i = js.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return js.slice(i, js.indexOf('\n}\n', i)); };

// Monta reMessage com o código real da página
const src = js.slice(js.indexOf('const RE_MISS_FAMILY'), js.indexOf('// Registra o lembrete'));
const ctx = { REENROLL_URL: 'https://x/rematricula.html', reMiss: m => m,
  displayName: s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()) };
vm.runInNewContext(src + '\nthis.reMessage = reMessage;', ctx);
const kid = (name, o = {}) => ({ name, minor: true, contact_name: 'PAULA LIMA', status: 'pendente', missing: [], ...o });

test('não iniciada: cumprimenta o responsável, explica a entrada com a data de nascimento do atleta e não cita valor', () => {
  const m = ctx.reMessage([kid('LUCAS LIMA')]);
  assert.match(m, /^Olá, Paula! A rematrícula 2027 de Lucas na Apollo Voleibol já está aberta/);
  assert.match(m, /use o seu CPF ou este WhatsApp e a data de nascimento de Lucas\./);
  assert.match(m, /https:\/\/x\/rematricula\.html/);
  assert.doesNotMatch(m, /R\$/, 'a taxa não aparece no lembrete');
});

test('em andamento: diz o que falta em linguagem da família e que o preenchido ficou salvo', () => {
  const m = ctx.reMessage([kid('LUCAS LIMA', { status: 'em_andamento', missing: ['termos', 'pagamento'] })]);
  assert.match(m, /está quase pronta 🏐 Falta aceitar o contrato e pagar a taxa\. O que já foi preenchido ficou salvo\./);
});

test('irmãos: uma mensagem, situação de cada um e entrada uma vez por atleta', () => {
  const m = ctx.reMessage([kid('BIA LIMA', { status: 'em_andamento', missing: ['saude'] }), kid('LUCAS LIMA')]);
  assert.match(m, /A rematrícula 2027 de Bia e Lucas/);
  assert.match(m, /• Bia: falta preencher a ficha de saúde\n• Lucas: ainda não começou/);
  assert.match(m, /Faça uma rematrícula para cada atleta: entre com o seu CPF ou este WhatsApp e a data de nascimento de cada um\./);
});

test('adulto fala com o próprio atleta; menor sem responsável no cadastro recebe cumprimento neutro', () => {
  assert.match(ctx.reMessage([{ name: 'CARLA DIAS', minor: false, contact_name: 'CARLA DIAS', status: 'pendente', missing: [] }]), /^Olá, Carla! A sua rematrícula 2027/);
  const semResp = ctx.reMessage([kid('JOAO PEDRO', { contact_name: 'Responsável' })]);
  assert.match(semResp, /^Olá! A rematrícula 2027 de Joao/);
  assert.doesNotMatch(semResp, /Olá, Responsável/);
});

test('fila: uma por família, sem quem foi lembrado em 3 dias ou mexeu no formulário em 2; em andamento primeiro', () => {
  assert.match(js, /const RE_REMIND_DAYS = 3, RE_STALL_DAYS = 2;/);
  assert.match(js, /const rePhone = r => \{ const d = digits\(r\.contact_phone \|\| ''\); return d\.length >= 11 \? d\.slice\(-11\) : ''; \};/, 'agrupa pelos dígitos, não pelo texto formatado');
  assert.match(js, /const reDue = r => reIsPending\(r\) && !!rePhone\(r\) && !\(r\.status === 'em_andamento' && reDays\(r\.updated_at\) < RE_STALL_DAYS\);/);
  const queue = fnBody('reQueue');
  assert.match(queue, /if \(seen\.has\(p\)\) return; seen\.add\(p\);/);
  assert.match(queue, /if \(reRecent\(fam\)\) return;/);
  assert.match(queue, /\(going\(a\) \? 0 : 1\) - \(going\(b\) \? 0 : 1\)/);
});

test('envio: janela aberta no clique, registro antes do WhatsApp, aviso se alguém lembrou há pouco', () => {
  const send = fnBody('reWhatsApp');
  assert.ok(send.indexOf("window.open('', '_blank')") < send.indexOf("rpc('reenroll_remind'"), 'abre a janela antes de esperar o banco');
  assert.ok(send.indexOf("rpc('reenroll_remind'") < send.indexOf('win.location = url'), 'registra antes de abrir o WhatsApp');
  assert.match(send, /p_athletes: fam\.map\(x => x\.id\)/);
  assert.match(send, /if \(data && data\.ok === false\) \{\s*if \(win\) win\.close\(\);/);
  assert.match(send, /if \(again\) return reWhatsApp\(r, true\);/);
  assert.match(send, /if \(RE\.remindOk\) \{/, 'sem a migração, abre o WhatsApp como antes');
});

test('carregar lembretes nunca derruba a página, e vale para todos os perfis', () => {
  const load = fnBody('reenrollLoad');
  assert.match(load, /try \{\s*const rem = await financeDbClient\(\)\.rpc\('reenroll_reminder_panel', \{ p_season: 2027 \}\);\s*RE\.remindOk = !rem\.error;/);
  assert.match(load, /\} catch \{ RE\.remindOk = false; \}/);
  assert.ok(load.indexOf('reenroll_reminder_panel') > load.indexOf('if (reCanFee()) {') && !/if \(reCanFee\(\)\) \{[^}]*reenroll_reminder_panel/.test(load), 'fora do bloco do financeiro');
  assert.match(html, /js\/reenroll-page\.js\?v=[5-9]/); assert.match(html, /reenroll\.css\?v=2/);
});
