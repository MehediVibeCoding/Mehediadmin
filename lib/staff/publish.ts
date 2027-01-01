// অনুমোদিত পোস্ট Facebook, Instagram ও Threads-এ পাঠানো। অনুমোদন ছাড়া কিছুই যায় না।
import { createServiceRoleClient } from '@/lib/supabase/server';
import { POSTS } from './posts';
import type { PostRow, StaffConfig, StaffStep } from './types';

const V = () => process.env.META_GRAPH_VERSION?.trim() || 'v25.0';
const FB = () => `https://graph.facebook.com/${V()}`;
const TH = 'https://graph.threads.net/v1.0';

export interface PlatformStatus {
  facebook: boolean;
  instagram: boolean;
  threads: boolean;
}

export function platformsConfigured(): PlatformStatus {
  const e = process.env;
  return {
    facebook: !!(e.META_PAGE_ID && e.META_PAGE_ACCESS_TOKEN),
    instagram: !!(e.META_IG_USER_ID && e.META_PAGE_ACCESS_TOKEN),
    threads: !!(e.THREADS_USER_ID && e.THREADS_ACCESS_TOKEN),
  };
}

async function api(url: string, body?: Record<string, string>, method: 'POST' | 'GET' = 'POST'): Promise<Record<string, unknown>> {
  const res = await fetch(method === 'GET' && body ? `${url}?${new URLSearchParams(body)}` : url, {
    method,
    headers: method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined,
    body: method === 'POST' && body ? new URLSearchParams(body) : undefined,
    signal: AbortSignal.timeout(25_000),
    cache: 'no-store',
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } };
  if (!res.ok || j.error) throw new Error(j.error?.message || `HTTP ${res.status}`);
  return j;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitReady(statusUrl: string, params: Record<string, string>, tries = 8): Promise<void> {
  for (let i = 0; i < tries; i++) {
    const j = await api(statusUrl, { ...params, fields: 'status_code,status' }, 'GET');
    const s = String(j.status_code ?? j.status ?? '');
    if (s === 'FINISHED' || s === 'PUBLISHED') return;
    if (s === 'ERROR' || s === 'EXPIRED') throw new Error('মিডিয়া প্রস্তুত হয়নি: ' + s);
    await sleep(2500);
  }
  throw new Error('মিডিয়া প্রস্তুত হতে দেরি হচ্ছে');
}

async function postFacebook(text: string, image: string | null): Promise<string> {
  const page = process.env.META_PAGE_ID!;
  const token = process.env.META_PAGE_ACCESS_TOKEN!;
  const j = image
    ? await api(`${FB()}/${page}/photos`, { url: image, caption: text, access_token: token })
    : await api(`${FB()}/${page}/feed`, { message: text, access_token: token });
  return String(j.post_id || j.id || '');
}

async function postInstagram(text: string, image: string): Promise<string> {
  const ig = process.env.META_IG_USER_ID!;
  const token = process.env.META_PAGE_ACCESS_TOKEN!;
  const c = await api(`${FB()}/${ig}/media`, { image_url: image, caption: text, access_token: token });
  const id = String(c.id);
  await waitReady(`${FB()}/${id}`, { access_token: token });
  const p = await api(`${FB()}/${ig}/media_publish`, { creation_id: id, access_token: token });
  return String(p.id || '');
}

async function postThreads(text: string, image: string | null): Promise<string> {
  const uid = process.env.THREADS_USER_ID!;
  const token = process.env.THREADS_ACCESS_TOKEN!;
  const c = await api(`${TH}/${uid}/threads`, {
    media_type: image ? 'IMAGE' : 'TEXT',
    text,
    ...(image ? { image_url: image } : {}),
    access_token: token,
  });
  const id = String(c.id);
  await waitReady(`${TH}/${id}`, { access_token: token }).catch(() => sleep(4000));
  const p = await api(`${TH}/${uid}/threads_publish`, { creation_id: id, access_token: token });
  return String(p.id || '');
}

/** টোকেন ঠিক আছে কিনা পরীক্ষা (সেটিংস পেজের "পরীক্ষা" বাটন) */
export async function testPlatform(p: keyof PlatformStatus): Promise<string> {
  const have = platformsConfigured();
  if (!have[p]) throw new Error('এই প্ল্যাটফর্মের env সেট করা নেই');
  if (p === 'threads') {
    const j = await api(`${TH}/me`, { fields: 'username', access_token: process.env.THREADS_ACCESS_TOKEN! }, 'GET');
    return `Threads যুক্ত: @${String(j.username || '')}`;
  }
  if (p === 'instagram') {
    const j = await api(`${FB()}/${process.env.META_IG_USER_ID}`, { fields: 'username', access_token: process.env.META_PAGE_ACCESS_TOKEN! }, 'GET');
    return `Instagram যুক্ত: @${String(j.username || '')}`;
  }
  const j = await api(`${FB()}/${process.env.META_PAGE_ID}`, { fields: 'name', access_token: process.env.META_PAGE_ACCESS_TOKEN! }, 'GET');
  return `Facebook পেজ যুক্ত: ${String(j.name || '')}`;
}

export async function publishPost(row: PostRow, cfg: StaffConfig): Promise<{ ok: boolean; results: PostRow['results']; error: string | null }> {
  const have = platformsConfigured();
  const image = row.final_image_url || row.image_url || null;
  const results: PostRow['results'] = { ...(row.results || {}) };
  const errors: string[] = [];
  const todo: ['facebook' | 'instagram' | 'threads', () => Promise<string>][] = [];

  if (cfg.platforms.facebook && have.facebook && row.captions.facebook && !results.facebook?.ok) {
    todo.push(['facebook', () => postFacebook(row.captions.facebook!, image)]);
  }
  if (cfg.platforms.instagram && have.instagram && row.captions.instagram && image && !results.instagram?.ok) {
    todo.push(['instagram', () => postInstagram(row.captions.instagram!, image)]);
  }
  if (cfg.platforms.threads && have.threads && row.captions.threads && !results.threads?.ok) {
    todo.push(['threads', () => postThreads(row.captions.threads!, image)]);
  }
  if (!todo.length && !Object.values(results).some((r) => r.ok)) {
    return { ok: false, results, error: 'কোনো প্ল্যাটফর্ম যুক্ত বা চালু নেই (সেটিংস দেখুন)' };
  }
  for (const [name, fn] of todo) {
    try {
      results[name] = { ok: true, id: await fn(), at: new Date().toISOString() };
    } catch (e) {
      const msg = e instanceof Error ? e.message.slice(0, 200) : 'ব্যর্থ';
      results[name] = { ok: false, error: msg, at: new Date().toISOString() };
      errors.push(`${name}: ${msg}`);
    }
  }
  return { ok: errors.length === 0, results, error: errors.length ? errors.join(' | ') : null };
}

/** সময় হয়ে যাওয়া অনুমোদিত পোস্ট থেকে একটা প্রকাশ করে */
export async function publishNextDue(cfg: StaffConfig): Promise<StaffStep | null> {
  const db = createServiceRoleClient();
  const nowIso = new Date().toISOString();
  const { data } = await db
    .from(POSTS)
    .select('*')
    .in('status', ['approved', 'failed'])
    .neq('kind', 'blog')
    .lte('scheduled_for', nowIso)
    .gte('scheduled_for', new Date(Date.now() - 36 * 3600_000).toISOString())
    .lt('attempts', 3)
    .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
    .order('scheduled_for', { ascending: true })
    .limit(1);
  const row = (data?.[0] as PostRow | undefined) ?? null;
  // 'failed' সারি শুধু তখনই আবার চেষ্টা হয় যখন কিছু প্ল্যাটফর্ম আগে সফল হয়েছিল (বাকিগুলো ফেরত আনতে)
  if (!row) return null;
  if (row.status === 'failed' && !Object.values(row.results || {}).some((r) => r.ok === false)) return null;

  const claimed = await db
    .from(POSTS)
    .update({ status: 'publishing', locked_until: new Date(Date.now() + 4 * 60_000).toISOString() })
    .eq('id', row.id)
    .eq('status', row.status)
    .select('id');
  if (!claimed.data?.length) return null;

  const out = await publishPost(row, cfg);
  const attempts = row.attempts + 1;
  await db
    .from(POSTS)
    .update({
      results: out.results,
      attempts,
      error: out.error,
      status: out.ok ? 'published' : attempts >= 3 ? 'failed' : 'approved',
      published_at: out.ok ? new Date().toISOString() : null,
      locked_until: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', row.id);
  return out.ok
    ? { state: 'worked', message: 'একটা পোস্ট প্রকাশ হয়েছে' }
    : { state: 'error', message: `পোস্ট প্রকাশে সমস্যা: ${out.error}` };
}
