// এক ধাপে একটা কাজ: queued → (সার্চ + লেখা) → written → (অডিট) → ready। প্রকাশ হয় শুধু অ্যাডমিনের বাটনে।
import { createHash } from 'crypto';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { getUddoogSetting, setUddoogSetting } from '@/lib/uddoogSync';
import { ensureProductImages } from '@/lib/uddoogImages';
import { checkDraft, normalizeDraft, oldPrice } from './checks';
import {
  AUDITOR_MODEL, ProviderError, cloudflareJson, geminiJson, listGeminiModels, pickModels, tavilySearch,
} from './providers';
import { AUDITOR_SYSTEM, DEFAULT_RULES, WRITER_SYSTEM } from './rules';
import type { AiConfig, AiPause, Flag, Note, ProductContent, SearchHit, StepResult } from './types';

export const JOBS = 'uddoog_ai_jobs';
export const CONTENT_COLUMNS = 'name_bn, desc_text, features, specs, quick_specs_text, packaging_content, power_info, info_boxes, faqs, meta_title, meta_description, og_description, brand, badge, old';

const DEFAULT_CONFIG: AiConfig = { auto: false, search: true, audit: true, model1: '', model2: '', rules: DEFAULT_RULES };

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
    db.from('custom_products').select(`id, name, cat, warranty, price, ${CONTENT_COLUMNS}`).eq('id', productId).maybeSingle(),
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

const flagOf = (notes: Note[]): Flag => (notes.some((n) => n.level === 'red') ? 'red' : notes.some((n) => !/বক্সের তথ্য|দুই রকম/.test(n.text)) ? 'yellow' : 'green');

/** একটা প্রোডাক্টে সর্বোচ্চ কতবার চেষ্টা; এরপর থামিয়ে পরেরটায় যাওয়া হয় */
const MAX_ATTEMPTS = 3;

/** Google-এর দিনের সীমা রিসেট হয় প্যাসিফিক সময় মাঝরাতে (বাংলাদেশে দুপুর ১টা বা ২টা) */
function msToPacificMidnight(): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(new Date()).split(':').map(Number);
  return (24 * 60 - ((h % 24) * 60 + m)) * 60_000;
}

/** সমস্যা থাকলে লেখককে একবার শুধরানোর সুযোগ, তারপর অনুমোদনের তালিকায় */
async function finish(job: Job, notes: Note[], extra: Record<string, unknown> = {}) {
  const fixable = notes.filter((n) => n.level === 'red');
  if (fixable.length && job.revisions < 1) {
    await save(job.product_id, {
      status: 'queued', revisions: job.revisions + 1, attempts: 0,
      feedback: fixable.map((n) => n.text).join('\n'), notes, ...extra,
    });
    return;
  }
  await save(job.product_id, { status: 'ready', flag: flagOf(notes), notes, feedback: null, error: null, ...extra, attempts: 0 });
}

const NO_POWER = /power\s*bank|পাওয়ার ব্যাংক/i;
const RAW_KEYS: Record<string, keyof ProductContent> = {
  nameBn: 'name_bn', hero: 'desc_text', features: 'features', specs: 'specs', quickSpecs: 'quick_specs_text', packaging: 'packaging_content',
  powerInfo: 'power_info', infoBoxes: 'info_boxes', faqs: 'faqs', metaTitle: 'meta_title', metaDescription: 'meta_description', ogDescription: 'og_description',
  brand: 'brand', badge: 'badge',
};
const opening = (s: string) => s.trim().split(/\s+/).slice(0, 4).join(' ');

/** একই ক্যাটাগরির অন্য খসড়ার হিরোর প্রথম বাক্য, যাতে শুরুটা আলাদা হয় */
async function otherOpenings(productId: number, cat: string): Promise<string[]> {
  const db = createServiceRoleClient();
  const { data: jobs } = await db.from(JOBS).select('product_id, draft').not('draft', 'is', null).neq('product_id', productId).order('updated_at', { ascending: false }).limit(40);
  if (!jobs?.length) return [];
  const { data: same } = await db.from('custom_products').select('id').eq('cat', cat).in('id', jobs.map((j) => j.product_id));
  const ids = new Set((same || []).map((p) => Number(p.id)));
  return jobs.filter((j) => ids.has(Number(j.product_id)))
    .map((j) => String((j.draft as ProductContent).desc_text || '').split(/[।?!\n]/)[0].trim()).filter(Boolean).slice(0, 8);
}

async function writeStep(job: Job, cfg: AiConfig, deadline: number): Promise<StepResult> {
  const { product, supplier } = await loadSource(job.product_id);
  // বাছাইয়ের সময় ছবি আনা হয় না; লেখার আগে এখানে আসে (না পারলে প্রকাশের সময় আবার চেষ্টা হয়)
  await ensureProductImages(job.product_id).catch(() => false);
  let hits = job.research;
  if (!hits) {
    hits = [];
    if (cfg.search) {
      try {
        hits = await tavilySearch(`${product.name} specifications price in Bangladesh`);
      } catch {
        hits = []; // সার্চ না হলেও সাপ্লায়ারের তথ্য দিয়ে লেখা চলবে
      }
    }
  }

  const models = pickModels(await listGeminiModels(), cfg.model1, cfg.model2);
  if (!models.length) throw new Error('helium বা hydrogen মডেল পাওয়া যায়নি। সেটিংসে মডেলের নাম লিখুন।');

  const avoid = await otherOpenings(job.product_id, String(product.cat || ''));
  const user = [
    avoid.length ? `<AVOID_OPENINGS>\n${avoid.join('\n')}\n</AVOID_OPENINGS>` : '',
    sourceBlock(supplier, hits),
    `<OWNER_NOTES>\n${cfg.rules}\n</OWNER_NOTES>`,
    job.feedback && job.draft ? `আগের খসড়ার শুধু নিচের সমস্যাগুলো ঠিক করো। JSON-এ কেবল যে অংশ বদলেছ সেই key দাও, বাকিগুলো বাদ দাও:\n${job.feedback}\n<PREVIOUS>${JSON.stringify(job.draft)}</PREVIOUS>` : '',
  ].filter(Boolean).join('\n\n');

  let raw: Record<string, unknown> | null = null;
  let used = '';
  const limits: ProviderError[] = [];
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
      if (e instanceof ProviderError && e.status === 429) limits.push(e);
    }
  }
  if (!raw) {
    if (limits.length === models.length) {
      // সব মডেলের দিনের সীমা শেষ হলেই লম্বা বিরতি; নইলে Google যতক্ষণ বলেছে ততক্ষণ (সাধারণত ১ থেকে ২ মিনিট)
      const daily = limits.every((l) => l.daily);
      const waits = limits.filter((l) => !l.daily).map((l) => l.retryMs || 90_000);
      const wait = daily ? msToPacificMidnight() : Math.min(Math.max(30_000, Math.min(...waits)), 10 * 60_000);
      const pause: AiPause = { until: new Date(Date.now() + wait).toISOString(), kind: daily ? 'day' : 'minute' };
      await setUddoogSetting('ai_pause_until', pause.until);
      await setUddoogSetting('ai_pause', pause);
      // সীমার কারণে থামা ব্যর্থতা হিসেবে গোনা হয় না
      await save(job.product_id, { attempts: job.attempts });
      return { state: 'paused', message: daily ? 'আজকের AI সীমা শেষ।' : 'AI-এর মিনিটের সীমা শেষ, একটু পরেই আবার চলবে।' };
    }
    throw new Error(lastError || 'লেখা শেষ হয়নি');
  }

  const draft = normalizeDraft(raw, String(product.warranty || ''));
  // শুধরানোর সময় কেবল যে অংশে ভুল ধরা হয়েছে সেটাই বদলায়, বাকিটা আগের খসড়া থেকেই থাকে
  if (job.feedback && job.draft) {
    const flagged = new Set(Array.from(job.feedback.matchAll(/^\[([a-z_]+)\]/gim), (m) => m[1]));
    for (const [rawKey, key] of Object.entries(RAW_KEYS)) {
      if (!(rawKey in raw) || (flagged.size && !flagged.has(key) && !flagged.has(rawKey))) Object.assign(draft, { [key]: job.draft[key] });
    }
  }
  const market = Number(raw.marketPrice) || job.draft?.old || 0;
  draft.old = oldPrice(Number(product.price) || 0, market, job.product_id);
  if (NO_POWER.test(String(product.name))) draft.power_info = '';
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
  if (opening(draft.desc_text) && (await otherOpenings(job.product_id, String(product.cat || ''))).some((o) => opening(o) === opening(draft.desc_text))) {
    notes.push({ level: 'yellow', text: 'হিরোর শুরুটা অন্য একটা প্রোডাক্টের মতো' });
  }
  let auditor: string | null = AUDITOR_MODEL;
  try {
    const r = await cloudflareJson(AUDITOR_SYSTEM, `${sourceBlock(supplier, hits)}\n<DRAFT>${JSON.stringify({ ...draft, specs: Object.fromEntries(Object.entries(draft.specs).filter(([k]) => k !== 'Warranty')) })}</DRAFT>`, deadline - Date.now());
    const items = (v: unknown) => (Array.isArray(v) ? v.map((x) => {
      if (!x || typeof x !== 'object') return String(x ?? '').slice(0, 240);
      const o = x as { field?: string; issue?: string };
      return o.issue ? `${o.field ? `[${o.field}] ` : ''}${o.issue}`.slice(0, 240) : '';
    }).filter(Boolean).slice(0, 5) : []);
    items(r.contradictions).forEach((t) => notes.push({ level: 'red', text: `${t} (সাপ্লায়ারের সাথে অমিল)` }));
    items(r.unsupported).forEach((t) => notes.push({ level: 'red', text: `${t} (সোর্সে নেই)` }));
    // ওয়েব আর সাপ্লায়ারের অমিল শুধু আপনাকে জানানো হয়; লেখায় সাপ্লায়ারেরটাই থাকে, নতুন করে লেখা হয় না
    items(r.conflicts).forEach((t) => notes.push({ level: 'yellow', text: `দুই রকম তথ্য: ${t}` }));
    items(r.language).forEach((t) => notes.push({ level: 'yellow', text: t }));
  } catch (e) {
    if (job.attempts < 1) throw e;
    auditor = null;
    notes.push({ level: 'yellow', text: `অডিট হয়নি: ${e instanceof Error ? e.message.slice(0, 120) : ''}` });
  }
  await finish(job, notes, { auditor_model: auditor, attempts: 0 });
  return { state: 'worked', message: `অডিট হয়েছে: ${product.name}` };
}

function giveUpPatch(job: Job, reason: string): Record<string, unknown> {
  return job.draft
    ? { status: 'ready', flag: 'red', feedback: null, error: reason, notes: [...(job.notes || []), { level: 'red', text: `শুধরানো শেষ হয়নি, আগের খসড়াটা দেখে নিন। ${job.feedback || ''}` }] }
    : { status: 'failed', error: reason };
}

export async function processNextStep(): Promise<StepResult> {
  // Vercel Hobby সর্বোচ্চ ৩০০ সেকেন্ড; বড় মডেল (Helium) লিখতে কয়েক মিনিট নিতে পারে
  const deadline = Date.now() + 285_000;
  const pause = await getUddoogSetting<string | null>('ai_pause_until', null);
  if (pause && Date.parse(pause) > Date.now()) return { state: 'paused', message: 'মডেলের সীমা শেষ, একটু পরে আবার চলবে।' };

  const db = createServiceRoleClient();
  // একবারে একটাই কাজ, নইলে অটো ও হাতে চালানো একসাথে মডেলের সীমা খেয়ে ফেলে
  const { data: active } = await db.from(JOBS).select('product_id').in('status', ['queued', 'written']).is('error', null).gt('locked_until', new Date().toISOString()).limit(1);
  if (active?.length) return { state: 'idle', message: 'পেছনে একটা লেখা এখন চলছে।' };

  const { data, error } = await db.rpc('claim_uddoog_ai_job');
  if (error) return { state: 'error', message: error.message };
  const job = (data as Job[] | null)?.[0];
  if (!job) {
    const { count } = await db.from(JOBS).select('product_id', { count: 'exact', head: true }).in('status', ['queued', 'written']);
    return { state: 'idle', message: count ? 'বাকিগুলো একটু পরে আবার চেষ্টা হবে।' : 'লাইনে আর কিছু নেই।' };
  }
  // কাজ শুরুর আগেই চেষ্টা গোনা হয়: সার্ভারের সময় শেষ হয়ে মাঝপথে কেটে গেলেও অনন্তবার চলবে না
  if (job.attempts >= MAX_ATTEMPTS) {
    await save(job.product_id, giveUpPatch(job, 'বারবার সময় শেষ হয়ে কাজ কেটে গেছে'));
    return { state: 'error', message: `${MAX_ATTEMPTS} বার চেষ্টা করেও হয়নি, পরেরটায় যাচ্ছে।` };
  }
  await db.from(JOBS).update({ error: null, attempts: job.attempts + 1 }).eq('product_id', job.product_id);

  try {
    return job.status === 'written' ? await auditStep(job, deadline) : await writeStep(job, await getAiConfig(), deadline);
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    const attempts = job.attempts + 1;
    // Google ব্যস্ত বা সময় শেষ হলে ৫ মিনিট পরে আবার; সব মিলিয়ে সর্বোচ্চ ৩ বার
    const busy = /HTTP (429|500|502|503|504)|সময় শেষ|সংযোগ ব্যর্থ/.test(message);
    const keep: Record<string, unknown> = attempts < MAX_ATTEMPTS
      ? { locked_until: busy ? new Date(Date.now() + 5 * 60_000).toISOString() : null }
      : giveUpPatch(job, message);
    await save(job.product_id, { attempts, error: message, ...keep });
    return { state: 'error', message };
  }
}
