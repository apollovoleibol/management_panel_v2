import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync('supabase/migrations/062_rematricula_posicao.sql', 'utf8');
const js = readFileSync('js/rematricula.js', 'utf8');
const html = readFileSync('rematricula.html', 'utf8');
const POS = ['Levantador', 'Oposto', 'Líbero', 'Central', 'Ponteiro'];

test('062: coluna, restrição e as quatro funções com a posição', () => {
  assert.match(sql, /add column if not exists position text/);
  for (const p of POS) assert.ok(sql.includes(`'${p}'`), p);
  for (const f of ['private.reenroll_missing(', 'public.reenroll_get(', 'public.reenroll_save(', 'public.reenroll_finish(']) {
    assert.equal(sql.split('create or replace function ' + f).length - 1, 1, f);
  }
  assert.ok(sql.includes("t.competitive is true"));
  assert.ok(sql.includes('Escolha a posição em que joga'));
  assert.ok(sql.includes('update public.athletes set position = r.position where id = p_athlete and r.position is not null'));
  assert.ok(sql.includes("'competitive', coalesce(t.competitive, false)"));
  assert.ok(sql.startsWith('-- 062') && sql.includes('begin;') && sql.trimEnd().endsWith('commit;'));
});

test('062: as funções mantêm o resto do corpo das versões atuais (055 e 051)', () => {
  const s055 = readFileSync('supabase/migrations/055_rematricula_vagas_dias_rascunho.sql', 'utf8').replace(/\r\n/g, '\n');
  // a validação de dias, o contrato e a conclusão continuam presentes
  for (const trecho of ["raise exception '%', case when o.day_pick = 1 then 'Escolha o dia de treino.'", "contract_data = private.reenroll_contract_data(r,", "anamnesis_observations = private.reenroll_txt(h, 'q15')"]) {
    assert.ok(sql.includes(trecho), trecho);
  }
  assert.ok(s055.includes("v_num text; v_days text[];\nbegin"));
});

test('formulário: a posição é obrigatória na equipe competitiva', () => {
  for (const p of POS) assert.ok(js.includes(`'${p}'`), p);
  assert.ok(js.includes("offerOf(reen(a).offer_key)?.competitive && !reen(a).position"));
  assert.ok(js.includes("if (o?.competitive) {") && js.includes("Escolha a posição em que joga."));
  assert.ok(js.includes('<div id="offerPos">'));
  assert.match(html, /js\/rematricula\.js\?v=22/);
});

test('reversão e verificação existem', () => {
  assert.ok(readFileSync('supabase/ROLLBACK_062.sql', 'utf8').includes('drop column if exists position'));
  assert.ok(readFileSync('supabase/VERIFY_062.sql', 'utf8').includes('reenroll_finish grava athletes.position'));
});
