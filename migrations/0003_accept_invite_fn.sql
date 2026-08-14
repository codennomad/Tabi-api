-- UPDATE com WHERE aplica também a policy de SELECT à linha existente —
-- e quem aceita o convite ainda não é membro do trip. O accept vira uma
-- função SECURITY DEFINER: única porta de entrada num trip, validação e
-- membership na mesma operação atômica.

create or replace function accept_invite(p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trip uuid;
  v_user uuid;
begin
  v_user := app_user_id();
  if v_user is null then
    raise exception 'no authenticated user';
  end if;

  update invites
  set used_by = v_user, used_at = now()
  where token_hash = p_token_hash
    and used_by is null
    and expires_at > now()
  returning trip_id into v_trip;

  if v_trip is null then
    return null;
  end if;

  insert into memberships (trip_id, user_id, role)
  values (v_trip, v_user, 'member')
  on conflict do nothing;

  return v_trip;
end;
$$;

revoke all on function accept_invite(text) from public;
grant execute on function accept_invite(text) to tabi_app;
