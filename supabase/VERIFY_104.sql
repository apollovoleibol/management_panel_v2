-- Conferência da 104: my_profile_save monta o telefone só com números
select position('/* 104 */' in pg_get_functiondef('public.my_profile_save'::regproc)) > 0 as corrigido,                   -- esperado: true
       (select count(*) from public.v2_profile_changes where created_at >= now() - interval '1 day' and changes ? 'phone'
          and private.reenroll_digits(changes -> 'phone' ->> 'de') = private.reenroll_digits(changes -> 'phone' ->> 'para')) as trocas_falsas; -- esperado: 0
