-- ডাটাবেজে আগেই চালানো হয়েছে (২৫ ডিসেম্বর ২০২৬)। রেফারেন্সের জন্য রাখা।
-- ১) custom_products.is_hidden + পাবলিক SELECT পলিসি থেকে লুকানো প্রোডাক্ট বাদ
alter table public.custom_products add column if not exists is_hidden boolean not null default false;
alter policy custom_products_select_public on public.custom_products using ((not is_hidden) or (select public.is_admin_user()));
-- ২) admin_products_page ও admin_category_counts-এ `not is_hidden` যোগ হয়েছে
-- ৩) ট্রিগার: Uddoog থেকে নতুন আনা প্রোডাক্ট লুকানো থাকে, প্রকাশ হলে দেখা যায়
create or replace function public.uddoog_hide_imported() returns trigger language plpgsql set search_path = public, pg_temp as $f$
begin
  if new.origin = 'imported' then
    update public.custom_products set is_hidden = true where id = new.local_product_id and not is_hidden;
  end if;
  return new;
end $f$;
drop trigger if exists trg_uddoog_hide_imported on public.uddoog_product_links;
create trigger trg_uddoog_hide_imported after insert on public.uddoog_product_links for each row execute function public.uddoog_hide_imported();
create or replace function public.uddoog_unhide_published() returns trigger language plpgsql set search_path = public, pg_temp as $f$
begin
  if new.status = 'published' and old.status is distinct from 'published' then
    update public.custom_products set is_hidden = false where id = new.product_id and is_hidden;
  end if;
  return new;
end $f$;
drop trigger if exists trg_uddoog_unhide_published on public.uddoog_ai_jobs;
create trigger trg_uddoog_unhide_published after update of status on public.uddoog_ai_jobs for each row execute function public.uddoog_unhide_published();
