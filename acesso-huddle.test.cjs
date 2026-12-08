// Huddle · Acesso à Área do Atleta (084): texto do WhatsApp, link no #, quem vê o botão e agrupamento por contato
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const js = fs.readFileSync('js/access-admin.js', 'utf8');
const ctx = { S: { previewRole: '' }, APOLLO_AUTH: { access: { role: 'attendance' } }, document: { addEventListener() {} },
  location: { href: 'https://apollovoleibol.github.io/management_panel_v2/index.html' }, URL,
  digits: s => String(s || '').replace(/\D/g, ''),
  displayName: s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()),
  esc: s => String(s ?? ''), icon: n => `<i>${n}</i>`, fmtPhone: s => s, emptyState: (t, d) => `<p>${t} ${d}</p>` };
vm.runInNewContext(js + '\nthis.acMessage = acMessage; this.acLinkUrl = acLinkUrl; this.acCanManage = acCanManage; this.acGroups = acGroups; this.AC = AC; this.acGroupCard = acGroupCard; this.acRecent = acRecent;', ctx);

test('menor: fala com o responsável, cita os atletas, o CPF do responsável e a validade; sem valores', () => {
  const m = ctx.acMessage({ contact: { name: 'PAULA LIMA' }, minor: true, athletes: ['BIA', 'CAIO', 'DUDA'] }, 'https://x/login.html#acesso=abc');
  assert.match(m, /^Olá, Paula! Este é o link de acesso à Área do Atleta da Apollo Voleibol para acompanhar Bia, Caio e Duda:\nhttps:\/\/x\/login\.html#acesso=abc\n/);
  assert.match(m, /confirme o seu CPF \(o mesmo do cadastro do atleta\)\. O link é pessoal, vale por 7 dias e só pode ser usado por uma conta Google\./);
  assert.match(m, /abra o link no Chrome ou no Safari/);
  assert.doesNotMatch(m, /R\$|fam[ií]lia/i);
});

test('adulto: fala com o próprio atleta; sem nome do contato, cumprimento neutro', () => {
  assert.match(ctx.acMessage({ contact: { name: 'Carla Dias' }, minor: false, athletes: ['Carla'] }, 'u'), /^Olá, Carla! Este é o seu link de acesso/);
  assert.match(ctx.acMessage({ contact: { name: null }, minor: true, athletes: ['Bia'] }, 'u'), /^Olá! Este é o link de acesso .* acompanhar Bia:/);
});

test('o link vai para o login do app do atleta e o token fica depois do # (não chega a servidores nem a logs)', () => {
  assert.equal(ctx.acLinkUrl('TOK'), 'https://apollovoleibol.github.io/area-do-atleta/login.html#acesso=TOK');
});

test('botão só para administração, coordenação e atendimento, e nunca na prévia de perfil', () => {
  for (const [role, ok] of [['admin', true], ['coordination', true], ['attendance', true], ['finance', false], ['coach', false]]) {
    ctx.APOLLO_AUTH.access.role = role; assert.equal(ctx.acCanManage(), ok, role);
  }
  ctx.APOLLO_AUTH.access.role = 'admin'; ctx.S.previewRole = 'Atendimento';
  assert.equal(ctx.acCanManage(), false); ctx.S.previewRole = '';
  assert.match(fs.readFileSync('js/pages-ops.js', 'utf8'), /acCanManage\(\) \? `<button class="btn" data-act="ac-open">/);
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(html.indexOf('js/access-admin.js?v=') > html.indexOf('js/pages-ops.js?v='));
});

test('irmãos no mesmo WhatsApp viram um envio; sem WhatsApp fica por último', () => {
  ctx.AC.q = '';
  ctx.AC.data = { pending: [
    { id: 1, name: 'ZECA', minor: false, cpf_ok: true, contact: { phone: null, name: 'Zeca' } },
    { id: 2, name: 'CAIO LIMA', minor: true, cpf_ok: true, contact: { phone: '41977771111', name: 'Paula' } },
    { id: 3, name: 'BIA LIMA', minor: true, cpf_ok: false, contact: { phone: '41977771111', name: 'Paula' } }] };
  const g = ctx.acGroups();
  assert.equal(JSON.stringify(g.map(x => x.items.map(a => a.id))), "[[2,3],[1]]");
  ctx.AC.q = '9777'; assert.equal(ctx.acGroups().length, 1);
});

test('rematrícula confirmada aparece no cartão e os acessos novos dizem como a pessoa entrou (094)', () => {
  const card = ctx.acGroupCard({ key: 'k', phone: '41977771111', name: 'Paula', minor: true, items: [
    { id: 1, name: 'CAIO LIMA', cpf_ok: true, reenrolled: true, birth_ok: true }, { id: 2, name: 'BIA LIMA', cpf_ok: true, reenrolled: false, birth_ok: true }] });
  assert.match(card, /Caio Lima: rematrícula confirmada/); assert.match(card, /entra sozinho\(a\)/);
  assert.doesNotMatch(card, /falta a data de nascimento/);
  ctx.AC.data = { recent: [{ id: 9, name: 'ANA', method: 'rematricula', at: '2027-01-16T10:00:00Z' }, { id: 8, name: 'BETO', method: 'cpf_nascimento', at: '2027-01-16T10:00:00Z' }] };
  const rec = ctx.acRecent();
  assert.match(rec, /automático: rematrícula confirmada e e-mail do cadastro/);
  assert.match(rec, /rematrícula confirmada, com CPF e data de nascimento/);
});

test('sem a palavra família nas telas novas', () => {
  for (const f of ['js/access-admin.js', 'access.css', 'js/login.js']) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /fam[ií]lia/i, f);
});
