// Ajustes de lançamento do formulário de rematrícula (05/12/2026)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Quebras de linha do Windows (checkout com autocrlf) não podem mudar onde uma função termina
const js = readFileSync('js/rematricula.js', 'utf8').replace(/\r\n/g, '\n');
const html = readFileSync('rematricula.html', 'utf8');
const fnBody = name => { const i = js.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return js.slice(i, js.indexOf('\n}\n', i)); };

test('taxa paga e nada faltando: a rematrícula é concluída sozinha, uma vez por atleta', () => {
  const auto = fnBody('autoFinish');
  assert.match(js, /const AUTO_FINISH = new Set\(\)/);
  assert.match(auto, /AUTO_FINISH\.has\(a\.id\)/);
  assert.match(auto, /AUTO_FINISH\.add\(a\.id\)/);                       // marca antes de chamar o servidor (consultas simultâneas)
  assert.match(auto, /feeOf\(a\)\.status !== 'aprovado'/);
  assert.match(auto, /missingOf\(a\)\.length/);
  assert.match(auto, /\['concluida', 'declinada'\]\.includes\(r\.status\)/);
  assert.match(auto, /a\.debt\?\.blocked/);
  assert.match(auto, /rpc\('reenroll_finish'/);
  assert.match(auto, /if \(e\.handled\) throw e; return false;/);          // falha comum: a pessoa conclui na Revisão
});

test('a conclusão automática roda ao confirmar o Pix, ao abrir a etapa já paga e ao voltar ao formulário', () => {
  assert.match(fnBody('refreshPay'), /await afterPaid\(a\)/);
  // pago: conclui sem pedir nada (o servidor costuma ter concluído antes) e abre a tela final
  const conc = fnBody('concludeAfterPay');
  assert.match(conc, /if \(reen\(x\)\.status === 'concluida'\) return 'done';/);
  assert.match(conc, /rpc\('reenroll_finish'/);
  assert.match(fnBody('afterPaid'), /if \(res === 'done'\) \{\s*if \(onPayStep\(\) && ST\.athleteId === a\.id\) renderDone\(\);/);
  assert.match(fnBody('renderDone'), /Pagamento da taxa confirmado/);
  assert.match(fnBody('renderDone'), /Matrícula 2027 confirmada/);
  assert.match(fnBody('bindPagamento'), /autoFinish\(a\)\.then/);
  const enter = fnBody('enter');
  assert.match(enter, /for \(const x of ST\.data\.athletes\) await autoFinish\(x\)/);
  assert.match(enter, /if \(e\.handled\) return;/);                       // sessão expirada não desenha o início por cima
  assert.ok(enter.indexOf('debt?.blocked') < enter.indexOf('autoFinish'), 'débito de 2026 continua bloqueando antes');
});

test('identificação: CPF fora do cadastro aponta para o WhatsApp, e a lista pede o CPF do responsável', () => {
  assert.match(js, /Se o CPF não for encontrado, tente pelo WhatsApp\./);
  assert.match(fnBody('submitIdent'), /\/\^Não encontramos\/\.test/);
  assert.match(js, /<b>CPF do\(a\) responsável<\/b>, se o\(a\) atleta for menor de idade/);
});

test('textos sem "a administração confere": a confirmação é automática', () => {
  assert.doesNotMatch(js, /A administração confere/);
  assert.doesNotMatch(js, /conferidas pela administração/);
  assert.match(js, /<b>Confirmação automática\.<\/b>/);
});

test('PDF do contrato usa a mesma folha de estilo da página, e o script novo é publicado com versão nova', () => {
  assert.doesNotMatch(js, /rematricula\.css\?v=3/);
  assert.match(fnBody('printContract'), /link\[href\*="rematricula\.css"\]/);
  assert.ok(html.includes('js/rematricula.js?v=36'));
});

test('Pix no celular: "Copiar código Pix" vem antes do QR, que fica recolhido na tela estreita', () => {
  const pay = fnBody('payBoxHtml');
  assert.ok(pay.indexOf('data-copy=') < pay.indexOf('${qr}'), 'copiar antes do QR');
  assert.match(pay, /matchMedia\('\(min-width: 720px\)'\)\.matches \? img/);
  assert.match(pay, /<details class="pix-qr"><summary>Vai pagar por outro aparelho\? Mostrar QR Code<\/summary>/);
  assert.match(html, /rematricula\.css\?v=21/);
});

test('identificação: o formulário vem antes da lista "Tenha em mãos"', () => {
  const ident = fnBody('renderIdent');
  assert.ok(ident.indexOf('id="identForm"') < ident.indexOf('tenha em mãos'));
  assert.doesNotMatch(ident, /Pix de R\$ 40,00/);                          // saiu da lista a pedido (07/12/2026)
});

test('cadastro: "todos corretos" por bloco e CPF/telefone formatados na tela', () => {
  assert.match(js, /const okAllBtn = fields => fields\.filter\(f => f\.v\)\.length > 1/);
  assert.match(fnBody('stepCadastro'), /okAllBtn\(atleta\)/);
  assert.match(fnBody('stepCadastro'), /okAllBtn\(resp\)/);
  const bind = fnBody('bindCadastro');
  assert.match(bind, /if \(pf\.classList\.contains\('is-changed'\) \|\| box\.checked\) return;/);   // não confirma campo alterado
  assert.match(bind, /dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\)/);
  assert.match(fnBody('fieldHtml'), /data-orig="\$\{esc\(orig\)\}"/);
  assert.match(js, /kind === 'cpf' && digits\(v\)\.length === 11 \? fmtCpf\(v\)/);
});

test('quadro de débitos: dezembro só é "mês atual" durante dezembro de 2026', () => {
  assert.match(js, /const decNow = \(\) => \{ const d = new Date\(\); return d\.getFullYear\(\) === 2026 && d\.getMonth\(\) === 11; \}/);
  assert.doesNotMatch(fnBody('debtGrid'), /aria-label="Dezembro: mês atual, fora desta cobrança"/);
});

test('matrícula em andamento pelo chat (102): a identificação leva ao chat, com o WhatsApp pela sessão e nunca pela URL', () => {
  assert.match(js, /const CHAT_URL = 'https:\/\/apollovoleibol\.github\.io\/chatbot_v2\/';/);
  assert.match(js, /sessionStorage\.setItem\('apollo_wa', r\.whatsapp\)/);
  assert.match(js, /location\.assign\(CHAT_URL\)/);
  assert.doesNotMatch(js, /CHAT_URL\s*\+/, 'nada é acrescentado ao endereço do chat');
  assert.match(js, /if \(!r\.ok && r\.chat\) return toChat\(r\);/, 'identificação por CPF ou WhatsApp');
  assert.match(js, /if \(!r\.ok\) return r\.chat \? toChat\(r\) : showAlert\(r\.error\);/, 'matrícula do zero');
});
