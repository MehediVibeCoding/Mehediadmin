// এক ধাপে একটা কাজ: queued → (সার্চ + লেখা) → written → (অডিট) → ready। প্রকাশ হয় শুধু অ্যাডমিনের বাটনে।
import { createHash } from 'crypto';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { getUddoogSetting, setUddoogSetting } from '@/lib/uddoogSync';
import { checkDraft, normalizeDraft } from './checks';
import {
  AUDITOR_MODEL, ProviderError, cloudflareJson, geminiJson, listGeminiModels, pickModels, tavilySearch,
} from './providers';
import { AUDITOR_SYSTEM, DEFAULT_RULES, WRITER_SYSTEM } from './rules';
import type { AiConfig, Flag, Note, ProductContent, SearchHit, StepResult } from './types';

export const JOBS = 'uddoog_ai_jobs';
export const CONTENT_COLUMNS = 'name_bn, desc_text, features, specs, quick_specs_text, packaging_content, power_info, info_boxes, faqs, meta_title, meta_description, og_description';

const DEFAULT_CONFIG: AiConfig = { auto: false, search: true, audit: true, autoEnqueue: false, model1: '', model2: '', rules: DEFAULT_RULES };

export async function getAiConfig(): Promise<AiConfig> {
  return { ...DEFAULT_CONFIG, ...(await getUddoogSetting<Partial<AiConfig>>('ai_config', {})) };
}

export function contentHash(p: { desc_text?: unknown; features?: unknown; specs?: unknown }): string {
  return createHash('sha1').update(JSON.stringify([p.desc_text ?? '', p.features ?? [], p.specs ?? {}])).digest('hex');
}

interface Job {
  product_id: number;
  status: 'queued' | 'written';
  research: SearchHit[] | null;
  draft: ProductContent | null;
  notes: Note[];
  feedback: string | null;
  revisions: number;
  attempts: number;
}

async function save(id: number, patch: Record<string, unknown>) {
  const { error } = await createServiceRoleClient()
    .from(JOBS)
    .update({ locked_until: null, updated_at: new Date().toISOString(), ...patch })
    .eq('product_id', id);
  if (error) throw new Error(error.message);
}

/** সাপ্লায়ারের আসল লেখা (আমাদের আগের লেখা নয়), যাতে ভুল বারবার না ঘোরে */
async function loadSource(productId: number) {
  const db = createServiceRoleClient();
  const [{ data: product }, { data: link }] = await Promise.all([
    db.from('custom_products').select(`id, name, brand, cat, warranty, ${CONTENT_COLUMNS}`).eq('id', productId).maybeSingle(),
    db.from('uddoog_product_links').select('uddoog_product_id').eq('local_product_id', productId).maybeSingle(),
  ]);
  if (!product || !link) throw new Error('প্রোডাক্ট বা Uddoog লিংক পাওয়া যায়নি');
  const { data: cat } = await db.from('uddoog_catalog').select('name, brand, description').eq('uddoog_product_id', link.uddoog_product_id).maybeSingle();
  if (!cat) throw new Error('Uddoog ক্যাটালগে প্রোডাক্টটা নেই');
  const supplier = [
    `Name: ${cat.name}`,
    cat.brand ? `Brand: ${cat.brand}` : '',
    `Category: ${product.cat}`,
    String(cat.description || '').replace(/<\/(p|li|h\d|div)>|<br[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').slice(0, 6000),
  ].filter(Boolean).join('\n');
  return { product, supplier };
}

const sourceBlock = (supplier: string, hits: SearchHit[]) =>
  `<SUPPLIER>\n${supplier}\n</SUPPLIER>\n<WEB>\n${hits.map((h) => `[${h.url}] ${h.title}\n${h.content}`).join('\n\n') || 'নেই'}\n</WEB>`;

const flagOf = (notes: Note[]): Flag => (notes.some((n) => n.level === 'red') ? 'red' : notes.length ? 'yellow' : 'green');

/** সমস্যা থাকলে লেখককে একবার শুধরানোর সুযোগ, তারপর অনুমোদনের তালিকায় */
async function finish(job: Job, notes: Note[], extra: Record<string, unknown> = {}) {
  const fixable = notes.filter((n) => !/পাওয়া যায়নি|অডিট হয়নি/.test(n.text));
  if (fixable.length && job.revisions < 1) {
    await save(job.product_id, {
      status: 'queued', revisions: job.revisions + 1, attempts: 0,
      feedback: fixable.map((n) => n.text).join('\n'), ...extra,
    });
    return;
  }
  await save(job.product_id, { status: 'ready', flag: flagOf(notes), notes, feedback: null, error: null, ...extra });
}

async function writeStep(job: Job, cfg: AiConfig, deadline: number): Promise<StepResult> {
  const { product, supplier } = await loadSource(job.product_id);
  let hits = job.research;
  if (!hits) {
    hits = [];
    if (cfg.search) {
      try {
        hits = await tavilySearch(`${product.name} specifications`);
      } catch {
        hits = []; // সার্চ না হলেও সাপ্লায়ারের তথ্য দিয়ে লেখা চলবে
      }
    }
  }

  const models = pickModels(await listGeminiModels(), cfg.model1, cfg.model2);
  if (!models.length) throw new Error('helium বা hydrogen মডেল পাওয়া যায়নি। সেটিংসে মডেলের নাম লিখুন।');

  const user = [
    sourceBlock(supplier, hits),
    `<OWNER_NOTES>\n${cfg.rules}\n</OWNER_NOTES>`,
    job.feedback && job.draft ? `আগের খসড়ার এই সমস্যাগুলো ঠিক করে পুরো JSON আবার দাও:\n${job.feedback}\n<PREVIOUS>${JSON.stringify(job.draft)}</PREVIOUS>` : '',
  ].filter(Boolean).join('\n\n');

  let raw: Record<string, unknown> | null = null;
  let used = '';
  let limited = 0;
  let lastError = '';
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 8000) break;
    try {
      // প্রথম মডেল যেন পুরো সময় খেয়ে না ফেলে, পরেরটার জন্য সময় থাকে
      const isLast = model === models[models.length - 1];
      raw = await geminiJson(model, WRITER_SYSTEM, user, isLast ? left : Math.min(left, 180_000));
      used = model;
      break;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      if (e instanceof ProviderError && e.status === 429) limited++;
    }
  }
  if (!raw) {
    if (limited === models.length) {
      await setUddoogSetting('ai_pause_until', new Date(Date.now() + 60 * 60 * 1000).toISOString());
      await save(job.product_id, {});
      return { state: 'paused', message: 'দুই মডেলেরই সীমা শেষ। ১ ঘণ্টা পর আবার চেষ্টা হবে।' };
    }
    throw new Error(lastError || 'লেখা শেষ হয়নি');
  }

  const draft = normalizeDraft(raw, String(product.warranty || ''));
  if (!draft.desc_text) throw new Error('মডেল বিবরণ দেয়নি');
  const patch = { draft, research: hits, writer_model: used, attempts: 0, error: null, base_hash: contentHash(product) };
  if (cfg.audit) {
    await save(job.product_id, { status: 'written', ...patch });
  } else {
    const notes = checkDraft(draft, `${supplier}\n${hits.map((h) => h.content).join('\n')}`);
    await finish({ ...job, draft }, notes, patch);
  }
  return { state: 'worked', message: `লেখা হয়েছে: ${product.name}` };
}

async function auditStep(job: Job, deadline: number): Promise<StepResult> {
  const { product, supplier } = await loadSource(job.product_id);
  const hits = job.research || [];
  const draft = job.draft as ProductContent;
  const notes = checkDraft(draft, `${supplier}\n${hits.map((h) => h.content).join('\n')}`);
  let auditor: string | null = AUDITOR_MODEL;
  try {
    const r = await cloudflareJson(AUDITOR_SYSTEM, `${sourceBlock(supplier, hits)}\n<DRAFT>${JSON.stringify(draft)}</DRAFT>`, deadline - Date.now());
    const items = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).slice(0, 240)).filter(Boolean).slice(0, 5) : []);
    items(r.contradictions).forEach((t) => notes.push({ level: 'red', text: `উল্টো তথ্য: ${t}` }));
    items(r.unsupported).forEach((t) => notes.push({ level: 'red', text: `সোর্সে নেই: ${t}` }));
    items(r.language).forEach((t) => notes.push({ level: 'yellow', text: t }));
  } catch (e) {
    if (job.attempts < 1) throw e;
    auditor = null;
    notes.push({ level: 'yellow', text: `অডিট হয়নি: ${e instanceof Error ? e.message.slice(0, 120) : ''}` });
  }
  await finish(job, notes, { auditor_model: auditor, attempts: 0 });
  return { state: 'worked', message: `অডিট হয়েছে: ${product.name}` };
}

export async function processNextStep(): Promise<StepResult> {
  // Vercel Hobby সর্বোচ্চ ৩০০ সেকেন্ড; বড় মডেল (Helium) লিখতে কয়েক মিনিট নিতে পারে
  const deadline = Date.now() + 285_000;
  const pause = await getUddoogSetting<string | null>('ai_pause_until', null);
  if (pause && Date.parse(pause) > Date.now()) return { state: 'paused', message: 'মডেলের সীমা শেষ, একটু পরে আবার চলবে।' };

  const { data, error } = await createServiceRoleClient().rpc('claim_uddoog_ai_job');
  if (error) return { state: 'error', message: error.message };
  const job = (data as Job[] | null)?.[0];
  if (!job) return { state: 'idle', message: 'লাইনে আর কিছু নেই।' };

  try {
    return job.status === 'written' ? await auditStep(job, deadline) : await writeStep(job, await getAiConfig(), deadline);
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    const attempts = job.attempts + 1;
    await save(job.product_id, { attempts, error: message, ...(attempts >= 3 ? { status: 'failed' } : {}) });
    return { state: 'error', message };
  }
}
