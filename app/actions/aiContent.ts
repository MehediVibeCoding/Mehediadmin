'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { requireAdmin } from '@/lib/auth-guard';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { invalidateProductsData } from '@/lib/adminCache';
import { revalidateVangcurCatalog } from '@/lib/revalidateVangcurCatalog';
import { setUddoogSetting } from '@/lib/uddoogSync';
import { CONTENT_COLUMNS, JOBS, contentHash, getAiConfig, processNextStep } from '@/lib/aiContent/pipeline';
import { cloudflareJson, listGeminiModels, pickModels, tavilySearch } from '@/lib/aiContent/providers';
import type { AiConfig, Flag, Note, ProductContent, SearchHit, StepResult } from '@/lib/aiContent/types';

type Result = { ok: boolean; message: string };
const fail = (e: unknown): Result => ({ ok: false, message: e instanceof Error ? e.message : String(e) });

export interface AiRow {
  productId: number;
  name: string;
  image: string | null;
  status: 'new' | 'queued' | 'written' | 'ready' | 'published' | 'failed';
  flag: Flag | null;
  error: string | null;
}

export interface AiDetail {
  draft: ProductContent | null;
  notes: Note[];
  sources: string[];
  writer: string | null;
  auditor: string | null;
  canRevert: boolean;
}

export async function getAiState(): Promise<{ config: AiConfig; rows: AiRow[] }> {
  await requireAdmin();
  const db = createServiceRoleClient();
  const [config, links, products, jobs] = await Promise.all([
    getAiConfig(),
    fetchAllRows<{ local_product_id: number; origin: string }>(db, 'uddoog_product_links', 'local_product_id, origin', 'created_at', true),
    fetchAllRows<{ id: number; name: string; imgs: string[] | null }>(db, 'custom_products', 'id, name, imgs', 'id', true),
    fetchAllRows<{ product_id: number; status: AiRow['status']; flag: Flag | null; error: string | null }>(db, JOBS, 'product_id, status, flag, error', 'product_id', true),
  ]);
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  const jobById = new Map(jobs.map((j) => [Number(j.product_id), j]));
  const rows = links
    .filter((l) => l.origin === 'imported' && byId.has(Number(l.local_product_id)))
    .map((l) => {
      const id = Number(l.local_product_id);
      const p = byId.get(id)!;
      const j = jobById.get(id);
      const img = p.imgs?.[0] || '';
      return { productId: id, name: p.name, image: img.startsWith('http') ? img : null, status: j?.status ?? 'new', flag: j?.flag ?? null, error: j?.error ?? null } as AiRow;
    })
    .sort((a, b) => b.productId - a.productId);
  return { config, rows };
}

export async function saveAiConfig(patch: Partial<AiConfig>): Promise<Result> {
  await requireAdmin();
  try {
    const cur = await getAiConfig();
    const next: AiConfig = {
      auto: Boolean(patch.auto ?? cur.auto),
      search: Boolean(patch.search ?? cur.search),
      audit: Boolean(patch.audit ?? cur.audit),
      autoEnqueue: Boolean(patch.autoEnqueue ?? cur.autoEnqueue),
      model1: String(patch.model1 ?? cur.model1).trim().slice(0, 80),
      model2: String(patch.model2 ?? cur.model2).trim().slice(0, 80),
      rules: String(patch.rules ?? cur.rules).slice(0, 6000),
    };
    await setUddoogSetting('ai_config', next);
    return { ok: true, message: 'সেভ হয়েছে' };
  } catch (e) {
    return fail(e);
  }
}

/** লাইনে যোগ বা আবার লেখানো। আগের ব্যাকআপ থেকে যায়। */
export async function enqueueAi(ids: number[]): Promise<Result> {
  await requireAdmin();
  const list = ids.filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000);
  if (!list.length) return { ok: false, message: 'কিছু বাছাই করা হয়নি' };
  const now = new Date().toISOString();
  const { error } = await createServiceRoleClient().from(JOBS).upsert(
    list.map((id) => ({
      product_id: id, status: 'queued', flag: null, notes: [], research: null, draft: null, feedback: null,
      revisions: 0, attempts: 0, error: null, locked_until: null, updated_at: now,
    })),
    { onConflict: 'product_id' },
  );
  return error ? { ok: false, message: error.message } : { ok: true, message: `${list.length}টা লাইনে গেল` };
}

export async function removeAiJob(id: number): Promise<Result> {
  await requireAdmin();
  const { error } = await createServiceRoleClient().from(JOBS).delete().eq('product_id', id).in('status', ['queued', 'written', 'failed']);
  return error ? { ok: false, message: error.message } : { ok: true, message: 'লাইন থেকে সরানো হলো' };
}

export async function runAiStep(): Promise<StepResult> {
  await requireAdmin();
  return processNextStep();
}

export async function getAiDetail(id: number): Promise<AiDetail | null> {
  await requireAdmin();
  const { data } = await createServiceRoleClient().from(JOBS).select('draft, notes, research, writer_model, auditor_model, backup').eq('product_id', id).maybeSingle();
  if (!data) return null;
  return {
    draft: data.draft as ProductContent | null,
    notes: (data.notes || []) as Note[],
    sources: ((data.research || []) as SearchHit[]).map((h) => h.url).filter((u) => /^https?:\/\//.test(u)),
    writer: data.writer_model,
    auditor: data.auditor_model,
    canRevert: Boolean(data.backup),
  };
}

export async function saveAiDraft(id: number, draft: ProductContent): Promise<Result> {
  await requireAdmin();
  const { error } = await createServiceRoleClient().from(JOBS)
    .update({ draft, status: 'ready', updated_at: new Date().toISOString() })
    .eq('product_id', id).in('status', ['ready', 'published']);
  return error ? { ok: false, message: error.message } : { ok: true, message: 'খসড়া সেভ হয়েছে' };
}

function afterWrite(id: number) {
  revalidatePath('/products');
  invalidateProductsData();
  after(async () => {
    await revalidateVangcurCatalog({ productId: id, changeType: 'content' });
  });
}

/** খসড়া → আসল প্রোডাক্ট। খালি ঘর দিয়ে আগের লেখা মোছা হয় না। needsForce = এর মধ্যে কেউ হাতে বদলেছে। */
export async function publishAi(id: number, force = false): Promise<Result & { needsForce?: boolean }> {
  await requireAdmin();
  try {
    const db = createServiceRoleClient();
    const [{ data: job }, { data: product }] = await Promise.all([
      db.from(JOBS).select('status, draft, base_hash').eq('product_id', id).maybeSingle(),
      db.from('custom_products').select(CONTENT_COLUMNS).eq('id', id).maybeSingle(),
    ]);
    if (!job?.draft || job.status !== 'ready' || !product) return { ok: false, message: 'প্রকাশ করার মতো খসড়া নেই' };
    const current = product as unknown as Record<string, unknown>;
    if (!force && job.base_hash && job.base_hash !== contentHash(current)) {
      return { ok: false, needsForce: true, message: 'খসড়া লেখার পর এই প্রোডাক্ট হাতে বদলানো হয়েছে' };
    }
    const update: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(job.draft as ProductContent)) {
      const empty = !v || (Array.isArray(v) && !v.length);
      if (empty || (k === 'name_bn' && current.name_bn)) continue;
      update[k] = v;
    }
    const { error } = await db.from('custom_products').update({ ...update, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) return { ok: false, message: error.message };
    await db.from(JOBS).update({ status: 'published', backup: current, base_hash: contentHash({ ...current, ...update }), updated_at: new Date().toISOString() }).eq('product_id', id);
    afterWrite(id);
    return { ok: true, message: 'প্রোডাক্টে বসেছে' };
  } catch (e) {
    return fail(e);
  }
}

export async function revertAi(id: number): Promise<Result> {
  await requireAdmin();
  const db = createServiceRoleClient();
  const { data: job } = await db.from(JOBS).select('backup').eq('product_id', id).maybeSingle();
  if (!job?.backup) return { ok: false, message: 'আগের লেখা রাখা নেই' };
  const { error } = await db.from('custom_products').update({ ...(job.backup as object), updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return { ok: false, message: error.message };
  await db.from(JOBS).update({ status: 'ready', backup: null, base_hash: contentHash(job.backup as Record<string, unknown>) }).eq('product_id', id);
  afterWrite(id);
  return { ok: true, message: 'আগের লেখা ফিরে এসেছে' };
}

export async function testAiConnections(): Promise<{ name: string; ok: boolean; detail: string }[]> {
  await requireAdmin();
  const cfg = await getAiConfig();
  const run = async (name: string, fn: () => Promise<string>) => {
    try {
      return { name, ok: true, detail: await fn() };
    } catch (e) {
      return { name, ok: false, detail: e instanceof Error ? e.message.slice(0, 200) : String(e) };
    }
  };
  return Promise.all([
    run('Gemini', async () => {
      const m = pickModels(await listGeminiModels(), cfg.model1, cfg.model2);
      if (!m.length) throw new Error('চাবি ঠিক আছে, কিন্তু helium/hydrogen তালিকায় নেই');
      return `লিখবে: ${m.join(' → ')}`;
    }),
    run('Tavily সার্চ', async () => `${(await tavilySearch('Baseus power bank')).length}টা ফল এসেছে`),
    run('Cloudflare অডিটর', async () => {
      await cloudflareJson('Reply with JSON only.', 'Return {"ok":true}', 20000);
      return 'GPT-OSS 120B চলছে';
    }),
  ]);
}
