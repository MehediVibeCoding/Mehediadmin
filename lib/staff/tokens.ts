// Meta ও Threads টোকেন ব্যবস্থাপনা (Threads-এর ৬০ দিনের টোকেন অটো-রিফ্রেশ + ৭ দিন আগাম সতর্কতা)।
// ai_staff_tokens টেবিল এখনো তৈরি না হলেও process.env ফলব্যাকে নিরাপদে চলে।
import { createServiceRoleClient } from '@/lib/supabase/server';
import type { TokenHealth } from './types';

const TABLE = 'ai_staff_tokens';
const REFRESH_BEFORE_DAYS = 14;
const WARN_BEFORE_DAYS = 7;

interface TokenRow {
  provider: string;
  access_token: string;
  expires_at: string | null;
  last_error: string | null;
}

async function readDbToken(provider: 'threads'): Promise<{ row: TokenRow | null; tableMissing: boolean }> {
  try {
    const { data, error } = await createServiceRoleClient().from(TABLE).select('provider, access_token, expires_at, last_error').eq('provider', provider).maybeSingle();
    if (error) return { row: null, tableMissing: error.code === '42P01' || error.code === 'PGRST205' };
    return { row: (data as TokenRow | null) ?? null, tableMissing: false };
  } catch {
    return { row: null, tableMissing: true };
  }
}

export async function getActiveThreadsToken(): Promise<string | null> {
  const { row } = await readDbToken('threads');
  if (row?.access_token) return row.access_token;
  return process.env.THREADS_ACCESS_TOKEN?.trim() || null;
}

/** মেয়াদ শেষ হতে ১৪ দিনের কম বাকি থাকলে Threads long-lived token রিফ্রেশ করে */
export async function refreshThreadsTokenIfNeeded(force = false): Promise<{ ok: boolean; message: string }> {
  const { row, tableMissing } = await readDbToken('threads');
  const current = row?.access_token || process.env.THREADS_ACCESS_TOKEN?.trim() || '';
  if (!current) return { ok: false, message: 'THREADS_ACCESS_TOKEN সেট করা নেই' };
  if (tableMissing) return { ok: false, message: 'ai_staff_tokens টেবিল তৈরি হয়নি (env টোকেন ব্যবহার হচ্ছে)' };
  const daysLeft = row?.expires_at ? (Date.parse(row.expires_at) - Date.now()) / 86_400_000 : null;
  if (!force && daysLeft !== null && daysLeft > REFRESH_BEFORE_DAYS) {
    return { ok: true, message: `Threads টোকেন ঠিক আছে (${Math.floor(daysLeft)} দিন বাকি)` };
  }
  try {
    const url = `https://graph.threads.net/refresh_access_token?${new URLSearchParams({ grant_type: 'th_refresh_token', access_token: current })}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
    const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: { message?: string } };
    if (!res.ok || !json.access_token) {
      const msg = json.error?.message || `HTTP ${res.status}`;
      await createServiceRoleClient().from(TABLE).upsert({ provider: 'threads', access_token: current, expires_at: row?.expires_at ?? null, last_error: msg.slice(0, 200), updated_at: new Date().toISOString() }, { onConflict: 'provider' });
      return { ok: false, message: `Threads টোকেন রিফ্রেশ ব্যর্থ: ${msg}` };
    }
    const expiresAt = new Date(Date.now() + (Number(json.expires_in) || 60 * 86400) * 1000).toISOString();
    await createServiceRoleClient().from(TABLE).upsert({ provider: 'threads', access_token: json.access_token, expires_at: expiresAt, last_error: null, updated_at: new Date().toISOString() }, { onConflict: 'provider' });
    return { ok: true, message: 'Threads টোকেন নতুন ৬০ দিনের জন্য নবায়ন হয়েছে' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'রিফ্রেশ সংযোগ ব্যর্থ' };
  }
}

export async function getTokenHealthList(): Promise<TokenHealth[]> {
  const e = process.env;
  const { row } = await readDbToken('threads');
  const thToken = row?.access_token || e.THREADS_ACCESS_TOKEN?.trim() || '';
  const thDays = row?.expires_at ? Math.floor((Date.parse(row.expires_at) - Date.now()) / 86_400_000) : null;
  const thStatus: TokenHealth['status'] = !thToken ? 'missing' : thDays !== null && thDays <= 0 ? 'expired' : thDays !== null && thDays <= WARN_BEFORE_DAYS ? 'expiring' : 'ok';
  const fbOk = !!(e.META_PAGE_ID && e.META_PAGE_ACCESS_TOKEN);
  const igOk = !!(e.META_IG_USER_ID && e.META_PAGE_ACCESS_TOKEN);
  return [
    { provider: 'facebook', configured: fbOk, source: fbOk ? 'env' : 'none', expiresAt: null, daysLeft: null, status: fbOk ? 'ok' : 'missing' },
    { provider: 'instagram', configured: igOk, source: igOk ? 'env' : 'none', expiresAt: null, daysLeft: null, status: igOk ? 'ok' : 'missing' },
    { provider: 'threads', configured: !!(thToken && e.THREADS_USER_ID), source: row?.access_token ? 'db' : e.THREADS_ACCESS_TOKEN ? 'env' : 'none', expiresAt: row?.expires_at ?? null, daysLeft: thDays, status: thStatus, lastError: row?.last_error ?? null },
  ];
}
