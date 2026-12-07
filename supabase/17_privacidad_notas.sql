-- Privacidad de las notas. Cambios sobre los archivos anteriores:
--   · De las tablas decks y matches cada uno solo lee sus filas. Antes los amigos (y el rival de una
--     partida) leían la fila entera: las notas de tus partidas, y las notas y versiones de tus mazos
--     (estas, si el perfil o el mazo eran públicos, cualquiera).
--   · Lo de los demás se lee de dos vistas con todo menos lo privado:
--       shared_decks: los mazos que antes se leían de otros (públicos, de perfiles públicos o de
--         amigos), sin notes ni versions.
--       friend_matches: las partidas de tus amigos y las que te apuntan de rival, sin notes.
--     public_matches (SQL 14) sigue igual para los perfiles públicos.
--   · Las vistas deck_stats, matchup_stats y profile_stats siguen las tablas: desde aquí solo muestran
--     lo tuyo (la app no las usa).
--
-- La app lee de las vistas desde la versión 94 (y de las tablas si las vistas aún no existen). Con una
-- versión anterior, al ejecutar esto dejan de verse los mazos y partidas de otros: publicar antes la app.
--
-- Se puede ejecutar más de una vez. Hace falta haber ejecutado antes del 01 al 16.

-- ---------- Mazos de otros, sin notas ni versiones ----------
create or replace view public.shared_decks with (security_invoker = false) as
select d.user_id, d.id, d.name, d.legend_id, d.champion_id, d.main, d.runes, d.battlefields, d.sideboard,
  d.is_public, d.created_at, d.updated_at, d.deleted_at
from public.decks d
where d.deleted_at is null
  and (
    d.is_public
    or d.user_id in (select p.id from public.profiles p where p.is_public)
    or d.user_id in (select public.my_friends())
  );

revoke all on public.shared_decks from public, anon, authenticated;
grant select on public.shared_decks to anon, authenticated;

-- ---------- Partidas de amigos y contra ti, sin notas ----------
create or replace view public.friend_matches with (security_invoker = false) as
select m.id, m.user_id, m.played_at, m.deck_id, m.my_legend_id, m.opponent_legend_id, m.opponent_name,
  m.opponent_id, m.result, m.games_won, m.games_lost, m.went_first, m.event, m.points, m.battlefields,
  m.opponent_deck_id, m.opponent_deck_name, m.game_starts, m.mirror_of, m.created_at, m.updated_at,
  m.deleted_at
from public.matches m
where m.deleted_at is null
  and (
    m.opponent_id = (select auth.uid())
    or m.user_id in (select public.my_friends())
  );

revoke all on public.friend_matches from public, anon, authenticated;
grant select on public.friend_matches to authenticated;

-- ---------- Las tablas, solo lo tuyo ----------
drop policy if exists "mazos: leer los míos, públicos o de amigos" on public.decks;
drop policy if exists "mazos: leer los míos" on public.decks;
create policy "mazos: leer los míos" on public.decks
  for select using (user_id = (select auth.uid()));

drop policy if exists "partidas: leer" on public.matches;
drop policy if exists "partidas: leer las mías" on public.matches;
create policy "partidas: leer las mías" on public.matches
  for select using (user_id = (select auth.uid()));
