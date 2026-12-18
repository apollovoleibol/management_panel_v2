// Ficha do atleta (v2.47.2): Status mostra e grava o cadastro de verdade (is_active), não a situação do ciclo; trava de duplicado
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ops = fs.readFileSync('js/pages-ops.js', 'utf8'), live = fs.readFileSync('js/live-data.js', 'utf8');

test('Status da ficha vem de is_active: salvar uma edição não inativa quem só não fez a rematrícula 2027', () => {
  assert.match(live, /isActive: a\.is_active !== false/);
  assert.match(ops, /<option value="inativo" \$\{a && a\.isActive === false \? 'selected' : ''\}>Inativo<\/option>/);
  assert.doesNotMatch(ops, /<option value="inativo" \$\{a && !a\.active/);
  assert.match(ops, /Sem rematrícula/);
});

test('Novo atleta: acha o cadastro existente por CPF ou nome + nascimento, ignorando CPF de enchimento', () => {
  const src = ops.match(/function athleteTwin[\s\S]*?\n\}/)[0];
  const ctx = { digits: s => String(s || '').replace(/\D/g, ''), ATHLETES: [
    { id: 'a', cpf: '529.982.247-25', name: 'Otávio Exemplo', birth: '2004-06-07' },
    { id: 'b', cpf: '000.000.000-00', name: 'Sem Documento', birth: '2010-01-01' }] };
  vm.runInNewContext(src + '; this.athleteTwin = athleteTwin;', ctx);
  assert.equal(ctx.athleteTwin({ cpf: '52998224725', name: 'Outro', birth: '' })?.id, 'a');
  assert.equal(ctx.athleteTwin({ cpf: '', name: 'otavio  EXEMPLO', birth: '2004-06-07' })?.id, 'a');
  assert.equal(ctx.athleteTwin({ cpf: '00000000000', name: 'Novo Nome', birth: '2011-01-01' }), null);
  assert.equal(ctx.athleteTwin({ cpf: '11144477735', name: 'Otávio Exemplo', birth: '2005-06-07' }), null);
  assert.match(ops, /const twin = !id && athleteTwin\(data\)/);
  assert.match(ops, /Abrir cadastro existente/);
});
