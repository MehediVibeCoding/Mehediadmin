-- ডাটাবেজে চালানো হয়েছে (২৭ ডিসেম্বর ২০২৬)। রেফারেন্সের জন্য রাখা।
create or replace function public.uddoog_set_pause(p_store text, p_id text, p_entry jsonb)
returns void language sql set search_path = public, pg_temp as $f$
  insert into public.uddoog_settings(key, value, updated_at) values (p_store, jsonb_build_object(p_id, p_entry), now())
  on conflict (key) do update set value = coalesce(uddoog_settings.value, '{}'::jsonb) || jsonb_build_object(p_id, p_entry), updated_at = now();
$f$;
create or replace function public.uddoog_remove_hidden_product(p_id bigint)
returns void language plpgsql set search_path = public, pg_temp as $f$
begin
  perform 1 from public.custom_products where id = p_id and is_hidden for update;
  if not found then raise exception 'প্রোডাক্টটা লুকানো অবস্থায় নেই'; end if;
  delete from public.uddoog_ai_jobs where product_id = p_id;
  delete from public.uddoog_product_links where local_product_id = p_id;
  delete from public.product_costs where product_id = p_id;
  delete from public.custom_products where id = p_id;
end $f$;
revoke all on function public.uddoog_set_pause(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.uddoog_remove_hidden_product(bigint) from public, anon, authenticated;
grant execute on function public.uddoog_set_pause(text, text, jsonb) to service_role;
grant execute on function public.uddoog_remove_hidden_product(bigint) to service_role;
