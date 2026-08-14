-- INSERT/UPDATE ... RETURNING avaliam a policy de SELECT sobre a linha nova
-- (WithCheckOptions). No momento do INSERT de trips o criador ainda não tem
-- membership; no accept de invite o usuário ainda não é membro. Ambas as
-- policies de SELECT ganham a visão do "próprio ator".

drop policy trips_select on trips;
create policy trips_select on trips for select
  using (is_trip_member(id) or created_by = app_user_id());

drop policy invites_select on invites;
create policy invites_select on invites for select
  using (is_trip_member(trip_id) or used_by = app_user_id());
