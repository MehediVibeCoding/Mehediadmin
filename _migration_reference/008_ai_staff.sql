-- AI কর্মী: পোস্ট ও রিপোর্ট। শুধু সার্ভার (service role) পড়ে-লেখে।
create table if not exists public.ai_staff_posts (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  slot text,
  scheduled_for timestamptz not null,
  status text not null default 'planned'
    check (status in ('planned','needs_image','review','approved','publishing','published','failed','rejected')),
  product_id bigint,
  topic text,
  captions jsonb not null default '{}'::jsonb,
  image_prompt text,
  image_source_url text,
  image_url text,
  final_image_url text,
  overlay jsonb not null default '{}'::jsonb,
  sources jsonb not null default '[]'::jsonb,
  notes jsonb not null default '[]'::jsonb,
  results jsonb not null default '{}'::jsonb,
  blog jsonb,
  error text,
  attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);
create index if not exists ai_staff_posts_status_time on public.ai_staff_posts (status, scheduled_for);
alter table public.ai_staff_posts enable row level security;
revoke all on public.ai_staff_posts from anon, authenticated;

create table if not exists public.ai_staff_reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  title text not null,
  body text not null default '',
  data jsonb not null default '{}'::jsonb,
  product_id bigint,
  status text not null default 'new' check (status in ('new','applied','dismissed')),
  created_at timestamptz not null default now()
);
create index if not exists ai_staff_reports_kind_time on public.ai_staff_reports (kind, created_at desc);
alter table public.ai_staff_reports enable row level security;
revoke all on public.ai_staff_reports from anon, authenticated;

-- প্রতি ৫ মিনিটে: AI কর্মী চালু থাকলেই অ্যাডমিনকে এক ধাপ চালাতে বলে (চাবি আগের uddoog_ai_secret-ই)
select cron.schedule('vangcur-ai-staff', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://mehediadmin.vercel.app/api/cron/staff',
    headers := jsonb_build_object('Authorization', 'Bearer ' || s.value, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  from public.uddoog_ai_secret s
  where exists (select 1 from public.uddoog_settings where key = 'staff_config' and value->>'enabled' = 'true')
$job$);
