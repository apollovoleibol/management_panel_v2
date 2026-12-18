// 103: CPF e telefones do cadastro de atletas só com números (PGlite)
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create schema private;
create function private.reenroll_digits(p text) returns text language sql immutable set search_path = '' as $$ select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') $$;
create function private.reenroll_phone(p text) returns text language plpgsql immutable set search_path = '' as $$
declare d text := private.reenroll_digits(p);
begin
  if length(d) in (12, 13) and left(d, 2) = '55' then d := substr(d, 3); end if;
  if length(d) = 10 and substr(d, 3, 1) in ('6','7','8','9') then d := left(d, 2) || '9' || substr(d, 3); end if;
  return case when length(d) = 11 and substr(d, 3, 1) = '9' then d end;
end $$;
create table public.athletes(id uuid primary key default gen_random_uuid(), full_name text, cpf text, parent_cpf text, phone text, parent_phone text, email text);
insert into public.athletes(id, full_name, cpf, parent_cpf, phone, parent_phone) values
  ('00000000-0000-4000-8000-000000000001', 'Formatado', '109.197.999-57', '529.982.247-25', '(41) 99688-4230', '+55 (41) 99999-0000'),
  ('00000000-0000-4000-8000-000000000002', 'Digitos', '13057159931', null, '41995460648', null),
  ('00000000-0000-4000-8000-000000000003', 'Fixo e antigo', '', null, '(41) 3333-4444', '41 8888-7777');
`);
const q = async s => (await db.query(s)).rows;
const mig = f => db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await mig('103_cadastro_cpf_telefone_digitos.sql');
await mig('103_cadastro_cpf_telefone_digitos.sql'); // aplicar de novo não perde a cópia dos valores antigos

const rows = await q(`select full_name, cpf, parent_cpf, phone, parent_phone from public.athletes order by full_name`);
assert.deepEqual(rows.map(r => [r.full_name, r.cpf, r.parent_cpf, r.phone, r.parent_phone]), [
  ['Digitos', '13057159931', null, '41995460648', null],
  ['Fixo e antigo', null, null, '4133334444', '41988887777'],
  ['Formatado', '10919799957', '52998224725', '41996884230', '41999990000']
]);
assert.equal((await q(`select count(*)::int n from private.athletes_docs_before_103`))[0].n, 2, 'só os que mudaram ficam na cópia');
assert.equal((await q(`select cpf from private.athletes_docs_before_103 where athlete_id = '00000000-0000-4000-8000-000000000001'`))[0].cpf, '109.197.999-57');

// qualquer gravação nova (rematrícula, chat, telas) chega só com números
await db.exec(`insert into public.athletes(full_name, cpf, phone) values ('Novo', '390.533.447-05', '(41) 9 1234-5678');
update public.athletes set parent_phone = '(41) 97777-1111' where full_name = 'Digitos';`);
assert.deepEqual(Object.values((await q(`select cpf, phone from public.athletes where full_name = 'Novo'`))[0]), ['39053344705', '41912345678']);
assert.equal((await q(`select parent_phone from public.athletes where full_name = 'Digitos'`))[0].parent_phone, '41977771111');
assert.equal((await q(`select has_function_privilege('anon', 'private.normalize_athlete_docs()', 'execute') a`))[0].a, false);

// 130: o perfil logado (sem permissão nas funções private) grava direto na tabela e o gatilho ainda converte
await mig('130_cadastro_digitos_permissao.sql');
await db.exec(`grant usage on schema public to authenticated; grant select, insert, update on public.athletes to authenticated`);
await db.exec(`set role authenticated`);
await db.exec(`insert into public.athletes(full_name, cpf, phone) values ('Manual', '123.456.789-09', '(41) 98888-7777')`);
await db.exec(`update public.athletes set parent_phone = '+55 41 97777-6666' where full_name = 'Manual'`);
await db.exec(`reset role`);
assert.deepEqual((await q(`select cpf, phone, parent_phone from public.athletes where full_name = 'Manual'`))[0], { cpf: '12345678909', phone: '41988887777', parent_phone: '41977776666' });
await db.exec(`delete from public.athletes where full_name = 'Manual'`);
await mig('ROLLBACK_103.sql');
assert.equal((await q(`select cpf from public.athletes where full_name = 'Formatado'`))[0].cpf, '109.197.999-57', 'a reversão devolve o formato antigo');
assert.equal((await q(`select count(*)::int n from pg_trigger where tgname = 'a_normalize_docs'`))[0].n, 0);
assert.ok(readFileSync('supabase/VERIFY_103.sql', 'utf8').includes('a_normalize_docs'));
console.log('103: CPF e telefones só com números, para os registros atuais e para qualquer gravação nova; reversão devolve o formato antigo.');

// 104: "Meus dados" monta o telefone só com números (sem acusar troca falsa)
{
  const db2 = new PGlite();
  await db2.exec(`create schema private;
  create function private.reenroll_phone(p text) returns text language sql immutable as $$ select regexp_replace(coalesce(p,''), '[^0-9]', '', 'g') $$;
  create function private.reenroll_fmt_phone(p text) returns text language sql immutable as $$ select '(' || p || ')' $$;
  create function public.my_profile_save(f jsonb) returns jsonb language plpgsql as $f$
  declare k text := 'phone'; v_new jsonb := '{}';
  begin v_new := v_new || jsonb_build_object(k, private.reenroll_fmt_phone(f ->> k)); return v_new; end $f$;`);
  const run = async () => (await db2.query(`select public.my_profile_save('{"phone":"(41) 99999-0000"}') r`)).rows[0].r.phone;
  await db2.exec(readFileSync('supabase/migrations/104_meus_dados_telefone_digitos.sql', 'utf8'));
  await db2.exec(readFileSync('supabase/migrations/104_meus_dados_telefone_digitos.sql', 'utf8'));
  assert.equal(await run(), '41999990000');
  await db2.exec(readFileSync('supabase/migrations/ROLLBACK_104.sql', 'utf8'));
  assert.equal(await run(), '((41) 99999-0000)');
  console.log('104: Meus dados grava o telefone só com números; reversão volta ao formato antigo.');
}
