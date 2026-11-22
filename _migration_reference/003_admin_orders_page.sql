-- ══════════════════════════════════════════════════════════════════════
--  003 — admin_orders_page(): অর্ডার তালিকার সবকিছু একটা DB কলে
-- ══════════════════════════════════════════════════════════════════════
-- আগে /orders পেজ প্রতিবার ১০টা আলাদা HTTPS রিকোয়েস্ট করত, তিন ধাপে:
--   ধাপ ১ (একসাথে ৮টা): পেজের সারি + মোট + ৬টা স্ট্যাটাস-কাউন্ট (প্রতিটা আলাদা head-count)
--   ধাপ ২: ডায়মন্ড ট্যাগের জন্য delivered-কাউন্ট কুয়েরি
--   ধাপ ৩: order_risk কুয়েরি
-- সার্ভার (Vercel) আর ডাটাবেজ (Supabase) মহাদেশ আলাদা হলে প্রতিটা ধাপ আলাদা নেটওয়ার্ক ট্রিপ।
-- এই ফাংশন একই ফলাফল একটা কলেই দেয়।
--
-- ▶ কীভাবে বসাবেন: Supabase Dashboard → SQL Editor-এ পুরো ফাইলটা পেস্ট করে Run।
--   (ফাংশন না থাকলেও অ্যাপ ভাঙে না — app/actions/orders.ts নিজে পুরনো ধাপওয়ালা পথে ফিরে যায়;
--    বসানো মাত্র নতুন পথ চালু হয়, কোড ডিপ্লয় লাগে না।)
--
-- 🔒 সিকিউরিটি: ফাংশনটা শুধু service_role ডাকতে পারে (সার্ভার অ্যাকশন থেকে, requireAdmin-এর পরে)।
--   SECURITY INVOKER — তাই কোনোভাবে অন্য রোল ডাকলেও RLS প্রযোজ্য থাকত; তার উপর EXECUTE-ও কেড়ে নেওয়া।

create or replace function public.admin_orders_page(
  p_page      integer     default 1,
  p_page_size integer     default 14,
  p_status    text        default 'all',
  p_search    text        default '',
  p_from      timestamptz default null,
  p_to        timestamptz default null
) returns jsonb
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_size      integer := least(greatest(coalesce(p_page_size, 14), 1), 100);
  v_page      integer := greatest(coalesce(p_page, 1), 1);
  v_offset    integer;
  -- PostgREST .or()-এর জন্য আগে JS-এ যেসব অক্ষর বাদ দেওয়া হতো, এখানেও একই (আচরণ অপরিবর্তিত);
  -- ফলে term-এ % বা _ থাকে না — LIKE ওয়াইল্ডকার্ড ইনজেকশন সম্ভব নয়
  v_term      text    := nullif(btrim(regexp_replace(coalesce(p_search, ''), '[%_*\\,()"]', '', 'g')), '');
  v_digits    text    := nullif(regexp_replace(coalesce(p_search, ''), '\D', '', 'g'), '');
  v_status    text    := nullif(p_status, 'all');
  v_rows      jsonb;
  v_ids       uuid[];
  v_users     uuid[];
  v_total     bigint;
  v_grand     bigint;
  v_counts    jsonb;
  v_delivered jsonb;
  v_risk      jsonb;
begin
  v_offset := (v_page - 1) * v_size;

  -- ── পেজের সারি (select * এর সমতুল্য — to_jsonb) ──
  select
    coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id desc), '[]'::jsonb),
    coalesce(array_agg(t.id), '{}'::uuid[]),
    coalesce(array_agg(distinct t.user_id) filter (where t.user_id is not null), '{}'::uuid[])
  into v_rows, v_ids, v_users
  from (
    select o.*
    from public.orders o
    where (v_status is null or o.status = v_status)
      and (p_from is null or o.created_at >= p_from)
      and (p_to   is null or o.created_at <= p_to)
      and (
        v_term is null
        or o.order_num     ilike '%' || v_term   || '%'
        or o.customer_name ilike '%' || v_term   || '%'
        or (v_digits is not null and o.customer_phone ilike '%' || v_digits || '%')
      )
    order by o.created_at desc, o.id desc
    limit v_size offset v_offset
  ) t;

  -- ── ফিল্টার অনুযায়ী মোট (পেজিনেশনের জন্য) ──
  select count(*) into v_total
  from public.orders o
  where (v_status is null or o.status = v_status)
    and (p_from is null or o.created_at >= p_from)
    and (p_to   is null or o.created_at <= p_to)
    and (
      v_term is null
      or o.order_num     ilike '%' || v_term   || '%'
      or o.customer_name ilike '%' || v_term   || '%'
      or (v_digits is not null and o.customer_phone ilike '%' || v_digits || '%')
    );

  -- ── সব অর্ডারের মোট + স্ট্যাটাস-কাউন্ট (এক স্ক্যানে) ──
  with s as (
    select status, count(*) as c from public.orders group by status
  )
  select
    coalesce(sum(c), 0),
    coalesce(jsonb_object_agg(status, c) filter (where status is not null), '{}'::jsonb)
  into v_grand, v_counts
  from s;

  -- ── ডায়মন্ড ট্যাগ: ওই পেজের ইউজারদের মোট delivered অর্ডার (পুরো ডাটার উপর) ──
  select coalesce(jsonb_object_agg(user_id::text, c), '{}'::jsonb)
  into v_delivered
  from (
    select user_id, count(*) as c
    from public.orders
    where status = 'delivered' and user_id = any(v_users)
    group by user_id
  ) d;

  -- ── ট্রাস্ট স্কোর (order_risk) ──
  select coalesce(jsonb_object_agg(
           r.order_id::text,
           jsonb_build_object(
             'order_id',   r.order_id,
             'score',      r.score,
             'level',      r.level,
             'hard_limit', r.hard_limit,
             'reasons',    r.reasons,
             'breakdown',  r.breakdown,
             'ip_city',    r.ip_city,
             'scored_at',  r.scored_at
           )
         ), '{}'::jsonb)
  into v_risk
  from public.order_risk r
  where r.order_id = any(v_ids);

  return jsonb_build_object(
    'rows',            v_rows,
    'total',           v_total,
    'grandTotal',      v_grand,
    'statusCounts',    v_counts,
    'deliveredByUser', v_delivered,
    'risk',            v_risk
  );
end;
$$;

revoke all on function public.admin_orders_page(integer, integer, text, text, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.admin_orders_page(integer, integer, text, text, timestamptz, timestamptz)
  to service_role;
