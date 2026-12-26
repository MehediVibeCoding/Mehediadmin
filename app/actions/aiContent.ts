'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { requireAdmin } from '@/lib/auth-guard';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { invalidateProductsData } from '@/lib/adminCache';
import { revalidateVangcurCatalog } from '@/lib/revalidateVangcurCatalog';
import { getUddoogSetting, setUddoogSetting } from '@/lib/uddoogSync';
import { ensureProductImages } from '@/lib/uddoogImages';
import { resolveUddoogAssetUrl } from '@/lib/uddoog';
import { getCategories } from '@/app/actions/categories';
import { CONTENT_COLUMNS, JOBS, contentHash, getAiConfig, getKeyStatuses, processBatchSteps } from '@/lib/aiContent/pipeline';
import { normalizeDraft } from '@/lib/aiContent/checks';
import { auditorJson, geminiJson, getAuditors, getGeminiKeys, getTavilyKeys, listGeminiModels, pickModels, tavilySearch } from '@/lib/aiContent/providers';
import { REVISE_SYSTEM } from '@/lib/aiContent/rules';
import type { AiConfig, AiKeyStatus, AiPause, Flag, Note, ProductContent, SearchHit, StepResult } from '@/lib/aiContent/types';

type Result = { ok: boolean; message: string };
const fail = (e: unknown): Result => ({ ok: false, message: e instanceof Error ? e.message : String(e) });

export interface AiRow {
  productId: number;
  name: string;
  image: string | null;
  status: 'new' | 'queued' | 'written' | 'ready' | 'published' | 'failed';
  hidden: boolean;
  price: number;
  flag: Flag | null;
  error: string | null;
  stage: 'writing' | 'auditing' | 'waiting' | null;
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
  const [config, links, products, jobs, catalog] = await Promise.all([
    getAiConfig(),
    fetchAllRows<{ local_product_id: number; origin: string; uddoog_product_id: string }>(db, 'uddoog_product_links', 'local_product_id, origin, uddoog_product_id', 'created_at', true),
    fetchAllRows<{ id: number; name: string; imgs: string[] | null; is_hidden: boolean; price: number }>(db, 'custom_products', 'id, name, imgs, is_hidden, price', 'id', true),
    fetchAllRows<{ product_id: number; status: AiRow['status']; flag: Flag | null; error: string | null; locked_until: string | null }>(db, JOBS, 'product_id, status, flag, error, locked_until', 'product_id', true),
    fetchAllRows<{ uddoog_product_id: string; thumbnail: string | null }>(db, 'uddoog_catalog', 'uddoog_product_id, thumbnail', 'uddoog_product_id', true),
  ]);
  const thumbs = new Map(catalog.map((c) => [c.uddoog_product_id, resolveUddoogAssetUrl(c.thumbnail)]));
  const byId = new Map(products.map((p) => [Number(p.id), p]));
  const jobById = new Map(jobs.map((j) => [Number(j.product_id), j]));
  const rows = links
    .filter((l) => l.origin === 'imported' && byId.has(Number(l.local_product_id)))
    .map((l) => {
      const id = Number(l.local_product_id);
      const p = byId.get(id)!;
      const j = jobById.get(id);
      const img = p.imgs?.[0] || '';
      const busy = !!j?.locked_until && Date.parse(j.locked_until) > Date.now() && ['queued', 'written'].includes(j.status);
      const stage = !busy ? null : j.error ? 'waiting' : j.status === 'written' ? 'auditing' : 'writing';
      return { productId: id, name: p.name, image: img.startsWith('http') ? img : thumbs.get(l.uddoog_product_id) ?? null, hidden: p.is_hidden, price: Number(p.price) || 0, status: j?.status ?? 'new', flag: j?.flag ?? null, error: j?.error ?? null, stage } as AiRow;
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

/** আবার লেখানো। আগের ব্যাকআপ থেকে যায়। */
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
  const db = createServiceRoleClient();
  const [{ data: job }, { data: product }] = await Promise.all([
    db.from(JOBS).select('backup').eq('product_id', id).maybeSingle(),
    db.from('custom_products').select('is_hidden').eq('id', id).maybeSingle(),
  ]);
  // কখনো প্রকাশ না হওয়া (লুকানো) প্রোডাক্ট পুরোটাই মুছে যায়, আবার Uddoog তালিকায় ফিরে আসে
  if (product?.is_hidden && !job?.backup) {
    await db.from(JOBS).delete().eq('product_id', id);
    await db.from('uddoog_product_links').delete().eq('local_product_id', id);
    await db.from('product_costs').delete().eq('product_id', id);
    const { error: delErr } = await db.from('custom_products').delete().eq('id', id).eq('is_hidden', true);
    if (delErr) return { ok: false, message: delErr.message };
    invalidateProductsData();
    return { ok: true, message: 'লাইন থেকে সরানো হলো, Uddoog তালিকায় ফিরে গেছে' };
  }
  // আগে প্রকাশ হয়ে থাকলে সারি মোছা যাবে না, নইলে আগের লেখার ব্যাকআপ হারায়
  const { error } = job?.backup
    ? await db.from(JOBS).update({ status: 'published', feedback: null, error: null, locked_until: null }).eq('product_id', id)
    : await db.from(JOBS).delete().eq('product_id', id).in('status', ['queued', 'written', 'failed']);
  return error ? { ok: false, message: error.message } : { ok: true, message: 'লাইন থেকে সরানো হলো' };
}

export async function runAiStep(): Promise<StepResult> {
  await requireAdmin();
  return processBatchSteps(3);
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

/** অনুমোদন পেজের AI চ্যাট/নির্দেশনা — বিদ্যমান research বজায় রেখে নির্দিষ্ট ফিল্ড রিভাইজ করে */
export async function reviseAiWithNote(productId: number, instruction: string): Promise<Result & { draft?: ProductContent }> {
  await requireAdmin();
  const note = String(instruction || '').trim();
  if (!note) return { ok: false, message: 'নির্দেশনা লিখুন' };
  const db = createServiceRoleClient();
  const [{ data: job }, { data: product }] = await Promise.all([
    db.from(JOBS).select('draft, research').eq('product_id', productId).maybeSingle(),
    db.from('custom_products').select('warranty').eq('id', productId).maybeSingle(),
  ]);
  if (!job?.draft) return { ok: false, message: 'আগের কোনো খসড়া পাওয়া যায়নি' };
  const keys = getGeminiKeys();
  if (!keys.length) return { ok: false, message: 'GEMINI_API_KEY সেট করা নেই' };
  const cfg = await getAiConfig();
  const availableCats = await getCategories();
  const validCatIds = availableCats.filter((c) => c.id !== 'all').map((c) => c.id);
  const models = pickModels(await listGeminiModels(keys[0].key, true).catch(() => []), cfg.model1, cfg.model2);
  const model = models[0] || 'gemini-2.5-flash';

  const userPrompt = [
    `<PREVIOUS_DRAFT>\n${JSON.stringify(job.draft)}\n</PREVIOUS_DRAFT>`,
    `<INSTRUCTION>\n${note}\n</INSTRUCTION>`,
  ].join('\n\n');

  let raw: Record<string, unknown> | null = null;
  for (const k of keys) {
    try {
      raw = await geminiJson(model, REVISE_SYSTEM, userPrompt, 60_000, k.key);
      if (raw) break;
    } catch {
      // পরের কী দিয়ে চেষ্টা
    }
  }
  if (!raw) return { ok: false, message: 'AI দিয়ে রিভিশন সম্পন্ন করা যায়নি' };
  const nextDraft = normalizeDraft({ ...job.draft, ...raw }, String(product?.warranty || ''), validCatIds);
  if (raw.name) nextDraft.name = String(raw.name);
  if (Array.isArray(raw.cats) && raw.cats.length) nextDraft.cats = raw.cats.map(String);
  const { error } = await db.from(JOBS).update({
    draft: nextDraft,
    status: 'ready',
    error: null,
    updated_at: new Date().toISOString(),
  }).eq('product_id', productId);
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: 'নির্দেশনা অনুযায়ী রিভাইজ হয়েছে', draft: nextDraft };
}

function afterWrite(id?: number) {
  revalidatePath('/products');
  invalidateProductsData();
  after(async () => {
    await revalidateVangcurCatalog(id ? { productId: id, changeType: 'content' } : undefined);
  });
}

/** খসড়া → আসল প্রোডাক্ট। খালি ঘর দিয়ে আগের লেখা মোছা হয় না। needsForce = এর মধ্যে কেউ হাতে বদলেছে। */
async function applyDraft(id: number, force: boolean): Promise<Result & { needsForce?: boolean }> {
  try {
    const db = createServiceRoleClient();
    const [{ data: job }, { data: product }] = await Promise.all([
      db.from(JOBS).select('status, draft, base_hash').eq('product_id', id).maybeSingle(),
      db.from('custom_products').select(`${CONTENT_COLUMNS}, name, cats, color_name, color_swatch, price, is_hidden`).eq('id', id).maybeSingle(),
    ]);
    if (!job?.draft || job.status !== 'ready' || !product) return { ok: false, message: 'প্রকাশ করার মতো খসড়া নেই' };
    const { price, is_hidden: hidden, ...current } = product as unknown as Record<string, unknown>;
    if (!force && job.base_hash && job.base_hash !== contentHash(current)) {
      return { ok: false, needsForce: true, message: 'খসড়া লেখার পর এই প্রোডাক্ট হাতে বদলানো হয়েছে' };
    }
    const update: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(job.draft as ProductContent)) {
      const empty = !v || (Array.isArray(v) && !v.length);
      // পাওয়ার কানেকশন ফাঁকা হলে পুরনো লেখাটাও মুছবে
      if ((empty && k !== 'power_info') || (k === 'name_bn' && current.name_bn)) continue;
      // হাতে বসানো ব্যাজ, ব্র্যান্ড বা পুরনো দাম থাকলে সেটাই থাকবে
      if ((k === 'badge' || k === 'brand') && current[k]) continue;
      if (k === 'old' && Number(current.old) > Number(price)) continue;
      update[k] = v;
    }
    const d = job.draft as ProductContent;
    if (d.name && d.name !== current.name) update.name = d.name;
    if (d.cats && Array.isArray(d.cats) && d.cats.length) {
      update.cats = d.cats;
      update.cat = d.cats[0];
    }
    if (d.color_name && !current.color_name) update.color_name = d.color_name;
    if (d.color_swatch && !current.color_swatch) update.color_swatch = d.color_swatch;
    if (hidden) {
      // ছবি ছাড়া কোনো প্রোডাক্ট সাইটে যাবে না
      if (!(await ensureProductImages(id))) return { ok: false, message: 'ছবি আনা যায়নি, একটু পরে আবার চেষ্টা করুন' };
      update.is_hidden = false;
    }
    const { error } = await db.from('custom_products').update({ ...update, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) return { ok: false, message: error.message };
    await db.from(JOBS).update({ status: 'published', backup: current, base_hash: contentHash({ ...current, ...update }), updated_at: new Date().toISOString() }).eq('product_id', id);
    return { ok: true, message: 'প্রোডাক্টে বসেছে' };
  } catch (e) {
    return fail(e);
  }
}

export async function publishAi(id: number, force = false): Promise<Result & { needsForce?: boolean }> {
  await requireAdmin();
  const r = await applyDraft(id, force);
  if (r.ok) afterWrite(id);
  return r;
}

/** সবুজ চিহ্নের সব খসড়া। হাতে বদলানো প্রোডাক্ট বাদ যায়; লাইভ সাইটের জন্য একবারই জানানো হয় */
export async function publishAllGreen(): Promise<Result> {
  await requireAdmin();
  const { data, error } = await createServiceRoleClient().from(JOBS).select('product_id').eq('status', 'ready').eq('flag', 'green').limit(10);
  if (error) return { ok: false, message: error.message };
  let done = 0;
  for (const j of data || []) if ((await applyDraft(Number(j.product_id), false)).ok) done++;
  if (done) afterWrite();
  const skipped = (data?.length || 0) - done;
  return { ok: done > 0, message: `${done}টা বসেছে${skipped ? `, ${skipped}টা হাতে দেখে নিন` : ''}। লাইভ করতে “প্রকাশ করুন” চাপুন` };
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
  const keys = getGeminiKeys();
  const geminiTests = keys.length
    ? keys.map((k) =>
        run(`Gemini (${k.label})`, async () => {
          const m = pickModels(await listGeminiModels(k.key, false), cfg.model1, cfg.model2);
          if (!m.length) throw new Error('চাবি ঠিক আছে, কিন্তু helium/hydrogen তালিকায় নেই');
          return `লিখবে: ${m.join(' → ')}`;
        }),
      )
    : [run('Gemini', async () => { throw new Error('GEMINI_API_KEY সেট করা নেই'); })];
  return Promise.all([
    ...geminiTests,
    ...(getTavilyKeys().length
      ? getTavilyKeys().map((k, i) => run(`সার্চ (${k.label})`, async () => `${(await tavilySearch('Baseus power bank', i, true)).length}টা ফল এসেছে`))
      : [run('Tavily সার্চ', async () => { throw new Error('TAVILY_API_KEY সেট করা নেই'); })]),
    ...(getAuditors().length
      ? getAuditors().map((a) => run(`অডিটর (${a.label})`, async () => {
          await auditorJson(a, 'Reply with JSON only.', 'Return {"ok":true}', 20000);
          return `${a.model} চলছে`;
        }))
      : [run('অডিটর', async () => { throw new Error('GROQ_API_KEY (বা CF_AI_*) সেট করা নেই'); })]),
  ]);
}

export interface UddoogPulse { pause: AiPause | null; paused: boolean; keys: AiKeyStatus[]; auto: boolean; ready: number; waiting: number; failed: number }

/** পেজের ওপরের "এক নজরে" অংশের হালকা সারাংশ */
export async function getUddoogPulse(): Promise<UddoogPulse> {
  await requireAdmin();
  const [config, keys, { data }] = await Promise.all([getAiConfig(), getKeyStatuses(), createServiceRoleClient().from(JOBS).select('status')]);
  const [until, info] = await Promise.all([getUddoogSetting<string | null>('ai_pause_until', null), getUddoogSetting<AiPause | null>('ai_pause', null)]);
  const allKeysPaused = keys.length > 0 && keys.every((k) => k.state !== 'ok');
  const paused = allKeysPaused && !!until && Date.parse(until) > Date.now();
  const n = (...s: string[]) => (data || []).filter((r) => s.includes(r.status)).length;
  return { pause: paused && until ? { until, kind: info?.kind === 'day' ? 'day' : 'minute' } : null, paused, keys, auto: config.auto, ready: n('ready'), waiting: n('queued', 'written'), failed: n('failed') };
}
