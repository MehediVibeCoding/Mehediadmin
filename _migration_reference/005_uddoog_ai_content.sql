-- Uddoog AI লেখক: কাজের লাইন, খসড়া ও ব্যাকআপ। শুধু সার্ভার (service role) পড়ে-লেখে।
create table if not exists public.uddoog_ai_jobs (
  product_id bigint primary key references public.custom_products(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','written','ready','published','failed')),
  flag text check (flag in ('green','yellow','red')),
  notes jsonb not null default '[]'::jsonb,
  research jsonb,
  draft jsonb,
  backup jsonb,
  base_hash text,
  feedback text,
  revisions int not null default 0,
  attempts int not null default 0,
  writer_model text,
  auditor_model text,
  error text,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.uddoog_ai_jobs enable row level security;
revoke all on public.uddoog_ai_jobs from anon, authenticated;

-- পেছনে চালানোর (pg_cron → অ্যাডমিন) গোপন চাবি; নিজে থেকে তৈরি হয়, কোথাও বসাতে হয় না
create table if not exists public.uddoog_ai_secret (
  id int primary key default 1 check (id = 1),
  value text not null
);
alter table public.uddoog_ai_secret enable row level security;
revoke all on public.uddoog_ai_secret from anon, authenticated;
insert into public.uddoog_ai_secret (id, value)
values (1, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (id) do nothing;

-- একই কাজ যেন দুইবার একসাথে না চলে
create or replace function public.claim_uddoog_ai_job()
returns setof public.uddoog_ai_jobs
language sql
set search_path = public
as $$
  update public.uddoog_ai_jobs j
     set locked_until = now() + interval '90 seconds'
   where j.product_id = (
     select product_id from public.uddoog_ai_jobs
      where status in ('queued','written') and (locked_until is null or locked_until < now())
      order by (status = 'written') desc, created_at, product_id
      limit 1
      for update skip locked
   )
  returning j.*;
$$;
revoke execute on function public.claim_uddoog_ai_job() from public, anon, authenticated;
grant execute on function public.claim_uddoog_ai_job() to service_role;

-- প্রতি ২ মিনিটে: অটো চালু ও কাজ বাকি থাকলেই অ্যাডমিনকে এক ধাপ চালাতে বলে
select cron.schedule('vangcur-uddoog-ai', '*/2 * * * *', $job$
  select net.http_post(
    url := 'https://mehediadmin.vercel.app/api/cron/uddoog-ai',
    headers := jsonb_build_object('Authorization', 'Bearer ' || s.value, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  from public.uddoog_ai_secret s
  where exists (select 1 from public.uddoog_settings where key = 'ai_config' and value->>'auto' = 'true')
    and exists (select 1 from public.uddoog_ai_jobs where status in ('queued','written'))
$job$);
