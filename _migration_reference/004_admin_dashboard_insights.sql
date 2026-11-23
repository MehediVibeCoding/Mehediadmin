-- ══════════════════════════════════════════════════════════════════════
--  004 — admin_dashboard_insights(): ড্যাশবোর্ড ইনসাইট কার্ডের হিসাব ডাটাবেজেই
-- ══════════════════════════════════════════════════════════════════════
-- আগে: গত ৯০ দিনের অর্ডার (সর্বোচ্চ ৫০০০ সারি, ১০০০টা করে ব্যাচে — items JSON সহ) Vercel ফাংশনে টেনে এনে
-- Node-এ গুনা হতো (lib/dashboardInsights.ts computeInsights)। অর্ডার বাড়লে এটাই ড্যাশবোর্ডের সবচেয়ে ভারী ধাপ।
-- এখন: একই হিসাব একটা SQL কলে, ফলাফল ছোট একটা JSON (একই আকার — DashboardInsights)।
--
-- ▶ কীভাবে বসাবেন: Supabase Dashboard → SQL Editor-এ পুরো ফাইলটা পেস্ট করে Run।
--   (ফাংশন না থাকলেও অ্যাপ ভাঙে না — app/actions/dashboard.ts নিজে পুরনো Node-পথে ফিরে যায়;
--    বসানো মাত্র ≤১ মিনিটে নতুন পথ চালু হয়, কোড ডিপ্লয় লাগে না।)
--
-- নিয়ম হুবহু computeInsights()-এর মতো:
--  • দিন/ঘণ্টা/সপ্তাহের দিন সব ঢাকার সময়ে (UTC+6); বৈধ অর্ডার = status cancelled/rejected ছাড়া (খালি = pending)
--  • ইউনিক কাস্টমার = ফোনের শেষ ১০ ডিজিট; "ফেরত" = ৯০ দিনে ≥২টা বৈধ অর্ডার
--  • টপ প্রোডাক্ট = আইটেমের নাম (ছোট হাতের) অনুযায়ী গ্রুপ; টপ জেলা = ছাঁটা নাম অনুযায়ী; সমান হলে আগে-দেখা (নতুন অর্ডার) আগে
--  • ৯০ দিনে কোনো অর্ডার না থাকলে NULL (অ্যাপ তখন EMPTY_INSIGHTS দেখায়)
-- একমাত্র পার্থক্য: পুরনো পথের ৫০০০ সারির সীমা এখানে নেই — তাই বড় দোকানে ফলাফল আরও নির্ভুল।
--
-- 🔒 সিকিউরিটি: শুধু service_role ডাকতে পারে (সার্ভার অ্যাকশন থেকে, requireAdmin-এর পরে)। SECURITY INVOKER।

-- JS Number(x) || 0-এর মতো: সংখ্যার মতো দেখতে টেক্সট → সংখ্যা, নইলে 0
create or replace function public.admin_insight_num(t text) returns numeric
language sql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select case
    when t ~ '^\s*[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]{1,3})?\s*$' then btrim(t)::numeric
    else 0
  end
$$;

-- items কলামে কখনো JSON-টেক্সট (স্ট্রিং হিসেবে) থাকলে সেটা পার্স করে অ্যারে দেয়; অ্যারে না হলে খালি অ্যারে
create or replace function public.admin_insight_items(x jsonb) returns jsonb
language plpgsql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  if x is null then return '[]'::jsonb; end if;
  if jsonb_typeof(x) = 'string' then
    begin
      x := (x #>> '{}')::jsonb;
    exception when others then
      return '[]'::jsonb;
    end;
  end if;
  if jsonb_typeof(x) = 'array' then return x; end if;
  return '[]'::jsonb;
end;
$$;

create or replace function public.admin_dashboard_insights(p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_today date := (p_now at time zone 'Asia/Dhaka')::date;
  v_cut30 timestamptz := p_now - interval '30 days';
  v_since timestamptz := p_now - interval '90 days';
  v_result jsonb;
begin
  if not exists (select 1 from public.orders where created_at >= v_since) then
    return null;
  end if;

  with base as (
    select
      o.created_at,
      (o.created_at at time zone 'Asia/Dhaka')                       as dts,
      (o.created_at at time zone 'Asia/Dhaka')::date                 as day,
      coalesce(nullif(o.status, ''), 'pending')                      as st,
      coalesce(nullif(o.status, ''), 'pending') not in ('cancelled', 'rejected') as valid,
      coalesce(o.total, 0)::numeric                                  as total,
      case
        when length(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g')) >= 10
          then right(regexp_replace(o.customer_phone, '\D', '', 'g'), 10)
        else nullif(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), '')
      end                                                            as pk,
      nullif(regexp_replace(coalesce(o.customer_district, ''), '^\s+|\s+$', '', 'g'), '') as district,
      (o.coupon_code is not null and o.coupon_code <> '')            as has_coupon,
      coalesce(o.discount_amount, 0)::numeric                        as discount,
      coalesce(o.payment_verified, false)                            as pverified,
      o.items,
      (o.created_at >= v_cut30)                                      as in30,
      row_number() over (order by o.created_at desc)                 as rn
    from public.orders o
    where o.created_at >= v_since
  ),
  d30 as (select * from base where in30),
  v30 as (select * from d30 where valid),
  agg30 as (
    select
      count(*)                                  as total30,
      count(*) filter (where not valid)         as cancelled30,
      count(*) filter (where valid)             as valid30,
      coalesce(sum(total) filter (where valid), 0) as rev30
    from d30
  ),
  hours as (
    select g.h, coalesce(c.cnt, 0) as cnt
    from generate_series(0, 23) as g(h)
    left join (select extract(hour from dts)::int as h, count(*) as cnt from v30 group by 1) c on c.h = g.h
  ),
  peak as (
    select h1.h as start, (h1.cnt + h2.cnt + h3.cnt) as sum
    from hours h1
    join hours h2 on h2.h = (h1.h + 1) % 24
    join hours h3 on h3.h = (h1.h + 2) % 24
    order by (h1.cnt + h2.cnt + h3.cnt) desc, h1.h asc
    limit 1
  ),
  prod as (
    select
      lower(btrim(e.elem ->> 'name'))                                              as k,
      (array_agg(btrim(e.elem ->> 'name') order by v.rn, e.ord))[1]                as name,
      sum(greatest(1, public.admin_insight_num(e.elem ->> 'qty')))                 as qty,
      sum(greatest(1, public.admin_insight_num(e.elem ->> 'qty')) * public.admin_insight_num(e.elem ->> 'price')) as revenue,
      min(v.rn * 1000 + e.ord)                                                     as first_seen
    from v30 v
    cross join lateral jsonb_array_elements(public.admin_insight_items(v.items)) with ordinality as e(elem, ord)
    where coalesce(btrim(e.elem ->> 'name'), '') <> ''
    group by 1
    order by 3 desc, 4 desc, 5 asc
    limit 5
  ),
  dist as (
    select district as name, count(*) as orders, min(rn) as first_seen
    from v30
    where district is not null
    group by district
    order by 2 desc, 3 asc
    limit 5
  ),
  cust as (
    select
      count(*) as total,
      count(*) filter (where (select count(*) from base b2 where b2.valid and b2.pk = p.pk) >= 2) as ret_n
    from (select distinct pk from v30 where pk is not null) p
  )
  select jsonb_build_object(
    'windowDays', 30,
    'today', jsonb_build_object(
      'orders',           (select count(*) from base where valid and day = v_today),
      'revenue',          (select coalesce(sum(total), 0) from base where valid and day = v_today),
      'yesterdayOrders',  (select count(*) from base where valid and day = v_today - 1),
      'yesterdayRevenue', (select coalesce(sum(total), 0) from base where valid and day = v_today - 1)
    ),
    'daily14', (
      select jsonb_agg(
        jsonb_build_object('date', to_char(dd, 'YYYY-MM-DD'), 'orders', coalesce(x.c, 0), 'revenue', coalesce(x.r, 0))
        order by dd
      )
      from (select v_today - (13 - i) as dd from generate_series(0, 13) as i) days
      left join (select day, count(*) as c, sum(total) as r from base where valid group by day) x on x.day = days.dd
    ),
    'week', jsonb_build_object(
      'revenue',     (select coalesce(sum(total), 0) from base where valid and day between v_today - 6 and v_today),
      'orders',      (select count(*) from base where valid and day between v_today - 6 and v_today),
      'prevRevenue', (select coalesce(sum(total), 0) from base where valid and day between v_today - 13 and v_today - 7),
      'prevOrders',  (select count(*) from base where valid and day between v_today - 13 and v_today - 7)
    ),
    'aov',            (select case when valid30 > 0 then round(rev30 / valid30) else 0 end from agg30),
    'cancelRate',     (select case when total30 > 0 then round(cancelled30 * 100.0 / total30) else 0 end from agg30),
    'cancelledCount', (select cancelled30 from agg30),
    'totalCount30',   (select total30 from agg30),
    'coupon', jsonb_build_object(
      'orders',   (select count(*) from v30 where has_coupon),
      'discount', (select round(coalesce(sum(discount) filter (where has_coupon), 0)) from v30)
    ),
    'weekday', (
      select jsonb_agg(coalesce(c.cnt, 0) order by g.i)
      from generate_series(0, 6) as g(i)
      left join (select extract(dow from dts)::int as i, count(*) as cnt from v30 group by 1) c on c.i = g.i
    ),
    'hours', (select jsonb_agg(cnt order by h) from hours),
    'peak',  (select case when sum > 0 then jsonb_build_object('start', start, 'sum', sum) else null end from peak),
    'topProducts', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'revenue', revenue) order by qty desc, revenue desc, first_seen asc)
      from prod
    ), '[]'::jsonb),
    'districts', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'orders', orders) order by orders desc, first_seen asc)
      from dist
    ), '[]'::jsonb),
    'customers', (
      select jsonb_build_object(
        'total',      total,
        'returning',  ret_n,
        'fresh',      greatest(total - ret_n, 0),
        'repeatRate', case when total > 0 then round(ret_n * 100.0 / total) else 0 end
      ) from cust
    ),
    'unverifiedAdvance', (select count(*) from base where st = 'pending' and not pverified)
  )
  into v_result;

  return v_result;
end;
$$;

revoke all on function public.admin_insight_num(text) from public, anon, authenticated;
revoke all on function public.admin_insight_items(jsonb) from public, anon, authenticated;
revoke all on function public.admin_dashboard_insights(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_insight_num(text) to service_role;
grant execute on function public.admin_insight_items(jsonb) to service_role;
grant execute on function public.admin_dashboard_insights(timestamptz) to service_role;
