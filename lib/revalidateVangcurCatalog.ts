// ফাইলের পাথ: lib/revalidateVangcurCatalog.ts
// প্রোডাক্ট/ক্যাটাগরি/হিরো কার্ড/অফার সেভ হওয়ার পর revalidateVangcurCatalog() ডাকা হয় — এখন সেটা শুধু
// "পেন্ডিং পরিবর্তন" গণনা বাড়ায়। অ্যাডমিন "এখনই প্রকাশ করুন" চাপলে publishCatalogNow() Vangcur-এর
// /api/revalidate-catalog একবার হিট করে — লাইভ সাইটের ISR ও এজ ক্যাশ মুছে পেজ নতুন হয়।
//
// ডিজাইন নিয়ম (আগের মতোই): এগুলো কখনো throw করে না এবং অ্যাডমিনের সেভ কখনো আটকায় না।
// ⚠️ লাইভ সাইটের পেজ ক্যাশ এখন ~২৪ ঘণ্টা — প্রকাশ না করলে বদল আপনা-আপনি ২৪ ঘণ্টা পর্যন্ত দেখা নাও যেতে পারে।
//
// 🆕 আগে সব ব্যর্থতা (env নেই, 401, 503, রিডাইরেক্ট, নেটওয়ার্ক) নিঃশব্দে গিলে ফেলা হতো, তাই
// "প্রোডাক্ট সাইটে আসছে না" হলে কারণ জানার উপায় ছিল না। এখন প্রতিবার ফলাফল Vercel
// Function Logs-এ `[revalidate-catalog]` প্রিফিক্সে লেখা হয় (Vercel → Mehediadmin প্রজেক্ট → Logs)।
//
// 🆕 ছোট পার্জ: প্রোডাক্ট-সেভগুলো এখন "কোন প্রোডাক্ট, কী বদলাল" (ProductChange) জানিয়ে revalidateVangcurCatalog(change) ডাকে;
// সেগুলো জমে থাকে (admin_sync_status, key='catalog_pending_changes') আর "প্রকাশ করুন"-এ লাইভ সাইটকে একসাথে
// `{ changes: [...] }` পাঠানো হয় — সাইট তখন শুধু যা বদলেছে তাই মোছে (১,০০০ পেজের বদলে ক-টা)।
// আর্গুমেন্ট ছাড়া ডাকলে (ক্যাটাগরি/হিরো/অফার/ক্রম-বদল/কালার-লিংক ইত্যাদি) বা জমানো তথ্য না থাকলে আগের মতোই `{}` — পুরো পার্জ।
//
// প্রয়োজনীয় env (Mehediadmin-এ): VANGCUR_SITE_URL (যেমন https://vangcur.com — যে ঠিকানা
// আসলে সাইট সার্ভ করে, রিডাইরেক্ট হয় এমন ঠিকানা নয়) ও GUIDE_REVALIDATE_SECRET_KEY
// (Vangcur-এর একই নামের env-এর সাথে হুবহু এক হতে হবে)।

import { invalidateProductsData } from '@/lib/adminCache';
import { createServiceRoleClient } from '@/lib/supabase/server';

// 🆕 শেষ রিফ্রেশের ফলাফল admin_sync_status টেবিলে (key='catalog') রাখা হয় — অ্যাডমিনের
// CatalogSyncBanner এটা পড়ে ব্যর্থ হলে সতর্কবার্তা দেখায়। এটাও কখনো throw করে না।
export const CATALOG_SYNC_KEY = 'catalog';

export interface CatalogSyncResult {
  ok: boolean;
  message: string;
}

const TIMEOUT_MS = 4000;

const MAX_REDIRECT_HOPS = 2;

async function attempt(
  url: string,
  secret: string,
  body: string,
  hop = 0,
): Promise<{ ok: boolean; status?: number; note?: string; retry: boolean }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-revalidate-secret': secret },
      body,
      cache: 'no-store',
      // রিডাইরেক্ট নিজে অনুসরণ করা হয় (নিচে) — ব্রাউজার-স্টাইল স্বয়ংক্রিয় অনুসরণে ৩০১/৩০২-এ POST চুপচাপ
      // GET হয়ে যায় ও রিভ্যালিডেশন চলে না; ৩০৭/৩০৮-এ মেথড ঠিক থাকে। তাই আমরা নিজেরাই POST সহ পুনরায় পাঠাই।
      redirect: 'manual',
      signal: controller.signal,
    });
    if (res.ok) return { ok: true, status: res.status, retry: false };

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location') || '';
      // 🛡️ গোপন চাবি শুধু https + একই এন্ডপয়েন্ট পাথে পাঠানো হবে, সর্বোচ্চ ২ হপ — অন্য কোথাও নয়
      let next: URL | null = null;
      try {
        next = new URL(location, url);
      } catch {
        next = null;
      }
      const samePath = next && next.pathname.replace(/\/$/, '') === new URL(url).pathname.replace(/\/$/, '');
      if (next && next.protocol === 'https:' && samePath && hop < MAX_REDIRECT_HOPS) {
        console.warn(`[revalidate-catalog] ↪ রিডাইরেক্ট অনুসরণ: ${url} → ${next.toString()} (VANGCUR_SITE_URL-এ চূড়ান্ত ঠিকানা দিলে এই ধাপ লাগে না)`);
        return attempt(next.toString(), secret, body, hop + 1);
      }
      return {
        ok: false,
        status: res.status,
        note: `রিডাইরেক্ট হচ্ছে → ${location || '?'} — VANGCUR_SITE_URL-এ সরাসরি চূড়ান্ত ঠিকানাটা দিন`,
        retry: false,
      };
    }
    let msg = '';
    try { msg = (await res.text()).slice(0, 120); } catch { /* ignore */ }
    const hint =
      res.status === 401 ? 'সিক্রেট কী দুই প্রজেক্টে মিলছে না' :
      res.status === 503 ? 'Vangcur-এ GUIDE_REVALIDATE_SECRET_KEY সেট করা নেই' :
      res.status === 429 ? 'রেট লিমিট' :
      res.status === 404 ? 'ঠিকানা ভুল, বা Vangcur-এ /api/revalidate-catalog ডিপ্লয় হয়নি' : '';
    // 🔒 A4 ফিক্স: আগে শুধু ৫xx/নেটওয়ার্ক ত্রুটিতে রিট্রাই হতো — ৪২৯ (মূল সাইটের
    // /api/ লিমিটার প্রতি ১০ সেকেন্ডে ৩০-এর বেশি কল এলে দেয়) কখনো রিট্রাই হতো না,
    // ফলে বাল্ক এডিটের সময় ক্যাশ পুরনো থেকে যেত। ৪২৯-ও এখন রিট্রাই-যোগ্য (attempt()
    // কলার সাইডে, নিচে retryDelayMs অনুযায়ী একটু অপেক্ষা করে পাঠানো হয়)। বাকি ৪xx
    // (৪০১/৪০৪ ইত্যাদি) এখনো রিট্রাই হয় না — সেগুলো কনফিগ-ভুল, আবার চেষ্টায় ঠিক হবে না।
    return {
      ok: false,
      status: res.status,
      note: [hint, msg].filter(Boolean).join(' | '),
      retry: res.status >= 500 || res.status === 429,
    };
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    return { ok: false, note: aborted ? `${TIMEOUT_MS}ms-এ সাড়া নেই` : `নেটওয়ার্ক ত্রুটি: ${e instanceof Error ? e.message : String(e)}`, retry: true };
  } finally {
    clearTimeout(timeout);
  }
}

async function recordStatus(ok: boolean, message: string): Promise<void> {
  try {
    const supabase = createServiceRoleClient();
    await supabase
      .from('admin_sync_status')
      .upsert(
        { key: CATALOG_SYNC_KEY, ok, message: message.slice(0, 300), updated_at: new Date().toISOString() },
        { onConflict: 'key' },
      );
  } catch {
    // স্ট্যাটাস লেখা ব্যর্থ হলেও সেভ বা রিভ্যালিডেশন আটকাবে না
  }
}

// ── ছোট পার্জের জন্য পেন্ডিং বদলের তালিকা ──────────────────────────────────────────────
// লাইভ সাইটের /api/revalidate-catalog-এর changeType-এর সাথে হুবহু মিল থাকতে হবে (cloud-vangcur: lib/catalogPurge.ts)।
export type ProductChangeType = 'price' | 'badge' | 'stock' | 'content' | 'display' | 'created' | 'deleted';

export interface ProductChange {
  productId: number | string;
  changeType: ProductChangeType;
  /** নাম বদলালে/ডিলিটে আগের নাম — আগের স্লাগের লাইভ পেজও মুছতে */
  previousName?: string;
}

export const CATALOG_PENDING_CHANGES_KEY = 'catalog_pending_changes';

// লাইভ সাইট এক কলে সর্বোচ্চ ২০০ বদল নেয় (বেশি হলে পুরো-পার্জ) — এর কাছাকাছি গেলে আলাদা না রেখে সরাসরি "পুরো" চিহ্নিত
const MAX_TRACKED_PRODUCTS = 150;
const MAX_CHANGES_PER_CALL = 200;

interface PendingState {
  v: 1;
  /** true = অন্তত একটা বদল আছে যা আলাদা করে বলা যায় না (ক্যাটাগরি, হিরো, ক্রম...) → প্রকাশে পুরো পার্জ */
  full: boolean;
  /** productId → { t: বদলের ধরনগুলো, prev: আগের নাম } */
  items: Record<string, { t: ProductChangeType[]; prev?: string }>;
}

const EMPTY_STATE: PendingState = { v: 1, full: false, items: {} };

function parseState(raw: unknown): PendingState | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<PendingState>;
    if (!j || j.v !== 1 || typeof j.full !== 'boolean' || !j.items || typeof j.items !== 'object') return null;
    return { v: 1, full: j.full, items: j.items as PendingState['items'] };
  } catch {
    return null;
  }
}

async function readPendingState(): Promise<PendingState | null> {
  try {
    const supabase = createServiceRoleClient();
    const { data, error } = await supabase
      .from('admin_sync_status')
      .select('message')
      .eq('key', CATALOG_PENDING_CHANGES_KEY)
      .maybeSingle();
    if (error || !data) return null;
    return parseState(data.message);
  } catch {
    return null;
  }
}

async function writePendingState(state: PendingState): Promise<void> {
  try {
    const supabase = createServiceRoleClient();
    await supabase
      .from('admin_sync_status')
      .upsert(
        { key: CATALOG_PENDING_CHANGES_KEY, ok: true, message: JSON.stringify(state), updated_at: new Date().toISOString() },
        { onConflict: 'key' },
      );
  } catch {
    // লেখা ব্যর্থ হলে পরের প্রকাশে "জমানো তথ্য নেই" ধরে পুরো পার্জ হবে — নিরাপদ দিকেই ব্যর্থ
  }
}

let pendingMutex = Promise.resolve();

/** বদল জমা রাখে। change না দিলে "পুরো পার্জ লাগবে" চিহ্নিত হয় (আগের আচরণ)। কখনো throw করে না। */
async function recordChange(change?: ProductChange | ProductChange[]): Promise<number> {
  const existing = await readPendingState();
  // জমানো-তথ্য নেই অথচ পেন্ডিং গণনা আছে = এই আপডেটের আগের সেভগুলো (কী বদলেছিল জানা নেই) → প্রকাশে পুরো পার্জই নিরাপদ
  const hadUntracked = !existing && (await getPendingCount()) > 0;
  const current = existing ?? { ...EMPTY_STATE, items: {} };
  if (hadUntracked) current.full = true;
  const list = change === undefined ? null : Array.isArray(change) ? change : [change];
  if (!list) {
    current.full = true;
  } else {
    for (const c of list) {
      const id = String(c.productId);
      const item = current.items[id] ?? { t: [] };
      if (!item.t.includes(c.changeType)) item.t.push(c.changeType);
      // প্রথম "আগের নাম"-ই রাখি (একাধিক নাম-বদলে আসল পুরনো নামটাই দরকার)
      if (c.previousName && item.prev === undefined) item.prev = c.previousName;
      current.items[id] = item;
    }
    if (Object.keys(current.items).length > MAX_TRACKED_PRODUCTS) {
      current.full = true;
      current.items = {};
    }
  }
  await writePendingState(current);
  return current.full ? Math.max(Object.keys(current.items).length, 1) : Object.keys(current.items).length;
}

/** জমানো তথ্য → লাইভ সাইটে পাঠানোর বডি। `null` = পুরো পার্জ (`{}` পাঠাও) */
function buildChangesBody(state: PendingState | null, pendingCount: number): { body: string; sent: PendingState | null } {
  // জমানো তথ্য নেই কিন্তু পেন্ডিং গণনা আছে (এই আপডেটের আগের সেভ) বা "পুরো" চিহ্নিত → পুরো পার্জ
  if (!state || state.full || !Object.keys(state.items).length) {
    return { body: '{}', sent: null };
  }
  if (pendingCount > 0 && pendingCount < Object.keys(state.items).length) {
    // গণনা কম, তালিকা বেশি — অসঙ্গতি; সন্দেহে পুরো পার্জ
    return { body: '{}', sent: null };
  }
  const changes: ProductChange[] = [];
  for (const [id, item] of Object.entries(state.items)) {
    for (const t of item.t) changes.push({ productId: id, changeType: t, ...(item.prev !== undefined ? { previousName: item.prev } : {}) });
  }
  if (!changes.length || changes.length > MAX_CHANGES_PER_CALL) return { body: '{}', sent: null };
  return { body: JSON.stringify({ changes }), sent: state };
}

// 🚀 "এখনই প্রকাশ করুন" বাটন এটা ডাকে: লাইভ সাইটের /api/revalidate-catalog একবার হিট করে (ওই এন্ডপয়েন্ট
// ISR ও Cloudflare এজ ক্যাশ দুটোই মোছে)। সফল হলে পেন্ডিং গণনা ০ হয়ে যায়।
export async function publishCatalogNow(): Promise<CatalogSyncResult> {
  const base = process.env.VANGCUR_SITE_URL;
  const secret = process.env.GUIDE_REVALIDATE_SECRET_KEY;

  if (!base || !secret) {
    console.error(
      `[revalidate-catalog] ❌ স্কিপ: ${!base ? 'VANGCUR_SITE_URL' : ''}${!base && !secret ? ' ও ' : ''}${!secret ? 'GUIDE_REVALIDATE_SECRET_KEY' : ''} সেট করা নেই (Mehediadmin-এর Vercel env দেখুন)`,
    );
    const message = `${!base ? 'VANGCUR_SITE_URL' : ''}${!base && !secret ? ' ও ' : ''}${!secret ? 'GUIDE_REVALIDATE_SECRET_KEY' : ''} সেট করা নেই (Mehediadmin-এর Vercel env দেখুন)`;
    await recordStatus(false, message);
    return { ok: false, message };
  }

  const url = `${base.replace(/\/$/, '')}/api/revalidate-catalog`;

  // জমানো বদল থেকে বডি বানাই; পুরো-পার্জ লাগলে বডি `{}` (পুরনো আচরণ)
  const state = await readPendingState();
  const { body, sent } = buildChangesBody(state, await getPendingCount());

  let result = await attempt(url, secret, body);
  if (!result.ok && result.retry) {
    // ৪২৯-এ সাথে সাথে আবার পাঠালে একই উইন্ডোতে আবার রেট-লিমিট ছোঁয়ার সম্ভাবনা বেশি —
    // একটু থেমে পাঠানো (৫xx/নেটওয়ার্ক ত্রুটিতে সাথে সাথেই রিট্রাই, আগের মতোই)
    if (result.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    result = await attempt(url, secret, body); // একবারই রিট্রাই
  }

  if (result.ok) {
    console.log(`[revalidate-catalog] ✅ লাইভ সাইটের ক্যাশ রিফ্রেশ হয়েছে (${url} → ${result.status}, ${sent ? 'ছোট পার্জ' : 'পুরো পার্জ'})`);
    await recordStatus(true, 'ঠিক আছে');
    await clearPublished(sent);
    return { ok: true, message: 'ঠিক আছে' };
  }

  console.error(
    `[revalidate-catalog] ❌ ব্যর্থ (${url})${result.status ? ` → HTTP ${result.status}` : ''}${result.note ? ` — ${result.note}` : ''}. লাইভ সাইট নিজে থেকে কয়েক মিনিটে আপডেট নেবে।`,
  );
  const message = `${result.status ? `HTTP ${result.status}` : 'সংযোগ ব্যর্থ'}${result.note ? ` — ${result.note}` : ''}`;
  await recordStatus(false, message);
  return { ok: false, message };
}

// 📝 পেন্ডিং গণনা admin_sync_status টেবিলেই (key='catalog_pending', গণনা `message` কলামে) থাকে — নতুন টেবিল/মাইগ্রেশন লাগে না।
// একজন অ্যাডমিন ব্যবহার করেন বলে read→write রেসের ঝুঁকি নগণ্য। এগুলো কখনো throw করে না।
export const CATALOG_PENDING_KEY = 'catalog_pending';

export async function getPendingCount(): Promise<number> {
  try {
    const state = await readPendingState();
    if (state) return state.full ? Math.max(Object.keys(state.items).length, 1) : Object.keys(state.items).length;
    const supabase = createServiceRoleClient();
    const { data, error } = await supabase
      .from('admin_sync_status')
      .select('message')
      .eq('key', CATALOG_PENDING_KEY)
      .maybeSingle();
    if (error || !data) return 0;
    const n = parseInt(String(data.message ?? '0'), 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

async function setPendingCount(n: number): Promise<void> {
  try {
    const supabase = createServiceRoleClient();
    await supabase
      .from('admin_sync_status')
      .upsert(
        { key: CATALOG_PENDING_KEY, ok: true, message: String(n), updated_at: new Date().toISOString() },
        { onConflict: 'key' },
      );
  } catch {
    // গণনা লেখা ব্যর্থ হলেও সেভ আটকাবে না
  }
}

// ✏️ প্রতিটা প্রোডাক্ট/ক্যাটাগরি/হিরো/অফার সেভের পর আগের মতোই এটা ডাকা হয় (কলার বদলাইনি)।
// এখন এটা লাইভ সাইট ডাকে না — তাতে প্রতি সেভে পুরো সাইটের ক্যাশ মুছে KV লেখা বাড়ত।
// শুধু অ্যাডমিনের নিজের ক্যাশ মুছে "পেন্ডিং পরিবর্তন" ১ বাড়ায়; লাইভে পাঠায় publishCatalogNow()।
/**
 * প্রকাশ সফল হলে পাঠানো বদলগুলো সরায়। পাঠানোর ফাঁকে নতুন সেভ জমে থাকলে সেগুলো রাখে (পেন্ডিং গণনাও সেই অনুযায়ী) —
 * `sent === null` (পুরো পার্জ গেছে) হলে সবই সরে, শুধু প্রকাশের মধ্যে নতুন-জমা "full" বা আইটেম থাকলে সেটা বাঁচাতে নিচের মিল দেখা হয়।
 */
async function clearPublished(sent: PendingState | null): Promise<void> {
  const now = await readPendingState();
  if (!sent || !now) {
    // পুরো পার্জ গেছে → সব পরিষ্কার (আগের আচরণ)
    await writePendingState({ ...EMPTY_STATE, items: {} });
    await setPendingCount(0);
    return;
  }
  const remaining: PendingState = { v: 1, full: now.full, items: {} };
  for (const [id, item] of Object.entries(now.items)) {
    const sentItem = sent.items[id];
    const leftover = sentItem ? item.t.filter((t) => !sentItem.t.includes(t)) : item.t;
    if (leftover.length) remaining.items[id] = { t: leftover, ...(item.prev !== undefined ? { prev: item.prev } : {}) };
  }
  await writePendingState(remaining);
  await setPendingCount(remaining.full ? 1 : Object.keys(remaining.items).length);
}

export async function revalidateVangcurCatalog(change?: ProductChange | ProductChange[]): Promise<CatalogSyncResult> {
  // প্রোডাক্ট/স্টক/প্রফিট সেভের পর অ্যাডমিনের নিজের ক্যাশও (ড্যাশবোর্ডের কম-স্টক, প্রফিট) মুছে ফেলি —
  // এটা প্রতিটা প্রোডাক্ট-রাইটের পরে ডাকা হয়, তাই এক জায়গাতেই সব কভার হয়
  invalidateProductsData();
  const job = pendingMutex.then(async () => {
    const count = await recordChange(change);
    await setPendingCount(count);
  });
  pendingMutex = job.catch(() => {});
  await job;
  return { ok: true, message: 'পেন্ডিং' };
}
