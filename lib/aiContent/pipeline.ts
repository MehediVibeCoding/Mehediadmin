// এক ধাপে একটা কাজ: queued → (সার্চ + লেখা) → written → (অডিট) → ready। প্রকাশ হয় শুধু অ্যাডমিনের বাটনে।
import { createHash } from 'crypto';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { getUddoogSetting, setUddoogSetting } from '@/lib/uddoogSync';
import { ensureProductImages } from '@/lib/uddoogImages';
import { loadCategories } from '@/lib/categoriesData';
import { checkDraft, normalizeDraft, oldPrice } from './checks';
import {
  ProviderError, auditorJson, geminiJson, getAuditors, getGeminiKeys, listGeminiModels, pickModels, tavilyResearch, type AuditorEntry, type GeminiImagePart, type GeminiKeyEntry,
} from './providers';
import { flaggedKeys, mergeRevisedDraft } from './checks';
import { AUDITOR_SYSTEM, DEFAULT_RULES, WRITER_SYSTEM } from './rules';
import type { AiConfig, AiKeyStatus, AiPause, Flag, Note, ProductContent, SearchHit, StepResult } from './types';

export const JOBS = 'uddoog_ai_jobs';
export const CONTENT_COLUMNS = 'name_bn, desc_text, features, specs, quick_specs_text, packaging_content, power_info, info_boxes, faqs, meta_title, meta_description, og_description, brand, badge, old';

const DEFAULT_CONFIG: AiConfig = { auto: false, search: true, audit: true, model1: '', model2: '', rules: DEFAULT_RULES };

export async function getAiConfig(): Promise<AiConfig> {
  return { ...DEFAULT_CONFIG, ...(await getUddoogSetting<Partial<AiConfig>>('ai_config', {})) };
}

const HASH_V1 = ['name', 'name_bn', 'desc_text', 'features', 'specs', 'quick_specs_text', 'packaging_content', 'power_info', 'info_boxes', 'faqs', 'meta_title', 'meta_description', 'og_description', 'brand', 'badge'];
const HASH_V2 = [...HASH_V1, 'cats', 'color_name', 'color_swatch', 'img_alts', 'warranty'];
const hashOf = (p: Record<string, unknown>, keys: string[]) => createHash('sha1').update(JSON.stringify(keys.map((k) => p[k] ?? ''))).digest('hex');

export function contentHash(p: Record<string, unknown>): string {
  return `v2:${hashOf(p, HASH_V2)}`;
}

/** পুরনো (v1) ছাপ পুরনো ঘরগুলো দিয়েই মেলানো হয়, তাই আগের খসড়ায় ভুল সতর্কতা আসে না */
export function hashMatches(stored: string, p: Record<string, unknown>): boolean {
  return stored.startsWith('v2:') ? stored === contentHash(p) : stored === hashOf(p, HASH_V1);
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
    db.from('custom_products').select(`id, name, cat, cats, imgs, img_alts, color_name, color_swatch, warranty, price, ${CONTENT_COLUMNS}`).eq('id', productId).maybeSingle(),
    db.from('uddoog_product_links').select('uddoog_product_id').eq('local_product_id', productId).maybeSingle(),
  ]);
  if (!product || !link) throw new Error('প্রোডাক্ট বা Uddoog লিংক পাওয়া যায়নি');
  const { data: cat } = await db.from('uddoog_catalog').select('name, brand, description').eq('uddoog_product_id', link.uddoog_product_id).maybeSingle();
  if (!cat) throw new Error('Uddoog ক্যাটালগে প্রোডাক্টটা নেই');
  const supplier = [
    `Name: ${cat.name}`,
    cat.brand ? `Brand: ${cat.brand}` : '',
    `Category: ${product.cat}`,
    String(cat.description || '').replace(/<\/(p|li|h\d|div)>|<br[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').slice(0, 9000),
  ].filter(Boolean).join('\n');
  return { product, supplier };
}

const sourceBlock = (supplier: string, hits: SearchHit[]) =>
  `<SUPPLIER>\n${supplier}\n</SUPPLIER>\n<WEB>\n${hits.map((h) => `[${h.url}] ${h.title}\n${h.content}`).join('\n\n') || 'নেই'}\n</WEB>`;

/** অডিটরের সোর্স: সংখ্যা ও স্পেক-ওয়ালা লাইন আগে, যাতে আসল তথ্য কাটা না পড়ে। Groq ফ্রি-র টোকেন সীমা ছোট, তাই ওর বাজেট আলাদা */
const SMALL = { supplier: 5000, web: 3500, per: 700 };
const LARGE = { supplier: 7000, web: 11000, per: 1800 };
const specFirst = (s: string) => {
  const parts = s.split(/\n+|(?<=[.!?।])\s+/).filter(Boolean);
  const hasSpec = (x: string) => /\d|:|package|box|material|colou?r/i.test(x);
  return [...parts.filter(hasSpec), ...parts.filter((x) => !hasSpec(x))].join('\n');
};
const auditSourceBlock = (supplier: string, hits: SearchHit[], budget: typeof SMALL) => {
  let left = budget.web;
  const kept: SearchHit[] = [];
  for (const h of hits) {
    if (left < 200) break;
    const content = specFirst(h.content).slice(0, Math.min(budget.per, left));
    left -= content.length;
    kept.push({ ...h, content });
  }
  return sourceBlock(supplier.slice(0, budget.supplier), kept);
};

const productBlock = (p: Record<string, unknown>) =>
  `<PRODUCT>\nprice: ${p.price}\ncategory: ${p.cat}\nwarranty: ${p.warranty || ''}\nimages: ${imageUrls(p).length}\n</PRODUCT>`;
export const imageUrls = (p: Record<string, unknown>) => (Array.isArray(p.imgs) ? (p.imgs as unknown[]).filter((u): u is string => typeof u === 'string' && u.startsWith('http')) : []);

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
  const fixable = notes.filter((n) => n.level === 'red' || n.fix);
  if (fixable.length && job.revisions < 1) {
    await save(job.product_id, {
      status: 'queued', revisions: job.revisions + 1, attempts: 0,
      feedback: fixable.map((n) => n.text).join('\n'), notes, ...extra,
    });
    return;
  }
  await save(job.product_id, { status: 'ready', flag: flagOf(notes), notes, feedback: null, error: null, ...extra, attempts: 0 });
}

// শুধু যেগুলোতে আলাদা পাওয়ার সংযোগের কথা বলার কিছু নেই
const NO_POWER = /power\s*bank|পাওয়ার ব্যাংক|\bcharger\b|\bcable\b|\badapter\b|earbuds?|\btws\b|headphone|headset|\bmouse\b|keyboard|\bbottle\b|tripod|gimbal|\bmic(rophone)?\b|\bwatch\b|showpiece/i;
const opening = (s: string) => s.trim().split(/\s+/).slice(0, 4).join(' ');

/** একই ক্যাটাগরির অন্য খসড়া ও লাইভ প্রোডাক্টের হিরোর প্রথম বাক্য, সাথে ব্যবহৃত meta title */
async function otherProducts(productId: number, cat: string): Promise<{ openings: string[]; titles: Set<string> }> {
  const db = createServiceRoleClient();
  const [{ data: jobs }, { data: live }] = await Promise.all([
    db.from(JOBS).select('product_id, first_desc:draft->>desc_text, title:draft->>meta_title').not('draft', 'is', null).neq('product_id', productId).order('updated_at', { ascending: false }).limit(200),
    db.from('custom_products').select('id, cat, desc_text, meta_title').eq('is_hidden', false).neq('id', productId).order('updated_at', { ascending: false }).limit(600),
  ]);
  const catOf = new Map((live || []).map((p) => [Number(p.id), p.cat]));
  const all = [
    ...(jobs || []).map((j) => ({ cat: catOf.get(Number(j.product_id)) ?? null, desc: (j as { first_desc?: string | null }).first_desc, title: (j as { title?: string | null }).title })),
    ...(live || []).map((p) => ({ cat: p.cat, desc: p.desc_text as string | null, title: p.meta_title as string | null })),
  ];
  return {
    openings: Array.from(new Set(all.filter((x) => x.cat === cat).map((x) => String(x.desc || '').split(/[।?!\n]/)[0].trim()).filter(Boolean))).slice(0, 8),
    titles: new Set(all.map((x) => String(x.title || '').trim().toLowerCase()).filter(Boolean)),
  };
}

type PauseEntry = { until: string; kind: 'minute' | 'day' | 'error'; error?: string };
type PauseMap = Record<string, PauseEntry>;
const KEY_PAUSES = 'ai_key_pauses';

const AUDITOR_PAUSES = 'ai_auditor_pauses';

async function loadKeyPauses(store = KEY_PAUSES): Promise<PauseMap> {
  const raw = await getUddoogSetting<PauseMap>(store, {});
  const now = Date.now();
  const out: PauseMap = {};
  for (const [id, p] of Object.entries(raw || {})) {
    if (p?.until && Date.parse(p.until) > now) out[id] = p;
  }
  return out;
}

/** DB-তেই এক ধাপে জোড়া লাগে, তাই একাধিক সার্ভার একে অন্যের বিরতি মুছে দেয় না */
async function markKeyPaused(id: string, kind: PauseEntry['kind'], waitMs: number, error?: string, store = KEY_PAUSES): Promise<void> {
  const entry = { until: new Date(Date.now() + waitMs).toISOString(), kind, ...(error ? { error: error.slice(0, 140) } : {}) };
  await createServiceRoleClient().rpc('uddoog_set_pause', { p_store: store, p_id: id, p_entry: entry });
}

export async function getKeyStatuses(): Promise<AiKeyStatus[]> {
  const [keys, pauses] = await Promise.all([Promise.resolve(getGeminiKeys()), loadKeyPauses()]);
  return keys.map((k) => {
    const p = pauses[k.id];
    return p ? { id: k.id, label: k.label, state: p.kind, until: p.until, error: p.error } : { id: k.id, label: k.label, state: 'ok' };
  });
}

const SLOT_HINTS = [
  'এই প্রোডাক্টের হিরোর প্রথম বাক্য শুরু করো এর আসল ব্যবহার বা মূল সংখ্যা দিয়ে।',
  'এই প্রোডাক্টের হিরোর প্রথম বাক্য শুরু করো এর ডিজাইন বা দৈনন্দিন সুবিধার মুহূর্ত দিয়ে।',
  'এই প্রোডাক্টের হিরোর প্রথম বাক্য শুরু করো ক্রেতার একটা সাধারণ প্রয়োজন বা পার্থক্য দিয়ে।',
];

async function writeStep(
  job: Job,
  cfg: AiConfig,
  deadline: number,
  preferredKeyIdx: number,
  models: string[],
  slotHint?: string,
): Promise<StepResult> {
  // বাছাইয়ের সময় ছবি আনা হয় না; পড়ার আগে এখানে আসে (না পারলে প্রকাশের সময় আবার চেষ্টা হয়)
  await ensureProductImages(job.product_id).catch(() => false);
  const { product, supplier } = await loadSource(job.product_id);

  const availableCats = await loadCategories();
  const validCatIds = availableCats.filter((c) => c.id !== 'all').map((c) => c.id);
  const catListPrompt = availableCats
    .filter((c) => c.id !== 'all')
    .map((c) => `- ${c.id}: ${c.name}`)
    .join('\n');

  // Gemini Vision: প্রোডাক্টের সর্বোচ্চ ৩টি ছবি base64 হিসেবে পাঠানো
  const imageParts: GeminiImagePart[] = [];
  const rawImgs = Array.isArray(product.imgs) ? (product.imgs as string[]) : [];
  for (const imgUrl of rawImgs.slice(0, 3)) {
    if (typeof imgUrl === 'string' && imgUrl.startsWith('http')) {
      try {
        const res = await fetch(imgUrl, { signal: AbortSignal.timeout(6000), cache: 'no-store' });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          const mime = res.headers.get('content-type') || 'image/jpeg';
          imageParts.push({ mimeType: mime, data: buf.toString('base64') });
        }
      } catch {
        // ছবি লোড ব্যর্থ হলে টেক্সট-অনলি চলবে
      }
    }
  }

  let hits = job.research;
  let searched = Boolean(hits);
  if (!hits) {
    hits = [];
    if (cfg.search) {
      try {
        hits = await tavilyResearch(String(product.name), preferredKeyIdx);
        searched = true;
      } catch {
        hits = []; // সার্চ না হলেও সাপ্লায়ারের তথ্য দিয়ে লেখা চলবে
      }
    }
  }

  if (!models.length) throw new Error('helium বা hydrogen মডেল পাওয়া যায়নি। সেটিংসে মডেলের নাম লিখুন।');

  const avoid = (await otherProducts(job.product_id, String(product.cat || ''))).openings;
  const user = [
    avoid.length ? `<AVOID_OPENINGS>\n${avoid.join('\n')}\n</AVOID_OPENINGS>` : '',
    slotHint ? `<STYLE_HINT>${slotHint}</STYLE_HINT>` : '',
    sourceBlock(supplier, hits),
    productBlock(product),
    `<CATEGORIES>\n${catListPrompt}\n</CATEGORIES>`,
    `<OWNER_NOTES>\n${cfg.rules}\n</OWNER_NOTES>`,
    job.feedback && job.draft ? `আগের খসড়ার শুধু নিচের সমস্যাগুলো ঠিক করো। JSON-এ কেবল যে অংশ বদলেছ সেই key দাও, বাকিগুলো বাদ দাও:\n${job.feedback}\n<PREVIOUS>${JSON.stringify(job.draft)}</PREVIOUS>` : '',
  ].filter(Boolean).join('\n\n');

  const allKeys = getGeminiKeys();
  const rotated: GeminiKeyEntry[] = allKeys.map((_, i) => allKeys[(preferredKeyIdx + i) % allKeys.length]);

  let raw: Record<string, unknown> | null = null;
  let used = '';
  let usedKeyLabel = '';
  let lastError = '';

  for (const keyEntry of rotated) {
    const pauses = await loadKeyPauses();
    if (pauses[keyEntry.id]) continue;
    if (deadline - Date.now() < 8000) break;

    const limits: ProviderError[] = [];
    let fatalKeyError = false;
    for (const model of models) {
      const left = deadline - Date.now();
      if (left < 8000) break;
      try {
        raw = await geminiJson(model, WRITER_SYSTEM, user, Math.min(left, 110_000), keyEntry.key, imageParts.length ? imageParts : undefined);
        used = model;
        usedKeyLabel = keyEntry.label;
        break;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        lastError = `[${keyEntry.label}] ${msg}`;
        if (e instanceof ProviderError && e.status === 429) {
          limits.push(e);
        } else if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) {
          await markKeyPaused(keyEntry.id, 'error', 15 * 60_000, msg);
          fatalKeyError = true;
          break;
        }
      }
    }
    if (raw) break;
    if (!fatalKeyError && limits.length === models.length) {
      const daily = limits.every((l) => l.daily);
      const waits = limits.filter((l) => !l.daily).map((l) => l.retryMs || 90_000);
      const wait = daily ? msToPacificMidnight() : Math.min(Math.max(30_000, Math.min(...waits)), 10 * 60_000);
      await markKeyPaused(keyEntry.id, daily ? 'day' : 'minute', wait, lastError);
    }
  }

  if (!raw) {
    const pauses = await loadKeyPauses();
    const freeNow = allKeys.filter((k) => !pauses[k.id]);
    if (!freeNow.length && allKeys.length > 0) {
      const entries = Object.values(pauses);
      const earliest = entries.reduce((min, e) => (Date.parse(e.until) < Date.parse(min.until) ? e : min), entries[0]);
      const allDaily = entries.every((e) => e.kind === 'day');
      const pause: AiPause = { until: earliest.until, kind: allDaily ? 'day' : 'minute' };
      await setUddoogSetting('ai_pause_until', pause.until);
      await setUddoogSetting('ai_pause', pause);
      await save(job.product_id, { attempts: job.attempts });
      return { state: 'paused', message: allDaily ? 'সব Key-র আজকের সীমা শেষ।' : 'সব Key-র মিনিটের সীমা শেষ, একটু পরেই আবার চলবে।' };
    }
    throw new Error(lastError || 'লেখা শেষ হয়নি');
  }

  // শুধরানোর সময় কেবল যে অংশে ভুল ধরা হয়েছে সেটাই বদলায়, বাকিটা আগের খসড়া থেকেই থাকে
  const draft = job.feedback && job.draft
    ? mergeRevisedDraft(job.draft, raw, String(product.warranty || ''), validCatIds, flaggedKeys(job.feedback))
    : normalizeDraft(raw, String(product.warranty || ''), validCatIds);
  const market = Number(raw.marketPrice) || job.draft?.old || 0;
  draft.old = oldPrice(Number(product.price) || 0, market, job.product_id);
  if (NO_POWER.test(String(product.name))) draft.power_info = '';
  if (!draft.desc_text) throw new Error('মডেল বিবরণ দেয়নি');
  const writerTag = usedKeyLabel ? `${used} (${usedKeyLabel})` : used;
  const patch = { draft, research: searched ? hits : null, writer_model: writerTag, attempts: 0, error: null, base_hash: contentHash(product) };
  if (cfg.audit) {
    await save(job.product_id, { status: 'written', ...patch });
  } else {
    const notes = checkDraft(draft, `${supplier}\n${hits.map((h) => h.content).join('\n')}`, { price: Number(product.price), imgCount: imageUrls(product).length });
    await finish({ ...job, draft }, notes, patch);
  }
  return { state: 'worked', message: `লেখা হয়েছে (${usedKeyLabel}): ${product.name}` };
}

/** অডিটর পুল থেকে পালা করে একজনকে দিয়ে অডিট; সীমা শেষ বা সমস্যা হলে পরের জন */
async function runAudit(productId: number, system: string, userFor: (a: AuditorEntry) => string, deadline: number): Promise<{ result: Record<string, unknown>; tag: string }> {
  const auditors = getAuditors();
  if (!auditors.length) throw new ProviderError('কোনো অডিটর চাবি সেট করা নেই (GROQ_API_KEY বা CF_AI_*)');
  const start = productId % auditors.length;
  const order: AuditorEntry[] = auditors.map((_, i) => auditors[(start + i) % auditors.length]);
  const pauses = await loadKeyPauses(AUDITOR_PAUSES);
  let lastError = '';
  let tried = 0;
  for (const a of order) {
    if (pauses[a.id]) continue;
    const left = deadline - Date.now();
    if (left < 8000) break;
    tried++;
    try {
      const result = await auditorJson(a, system, userFor(a), Math.min(left, 90_000));
      return { result, tag: `${a.model} (${a.label})` };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      lastError = `[${a.label}] ${msg}`;
      if (!(e instanceof ProviderError)) continue;
      if (e.status === 429) {
        const wait = e.daily ? Math.min(Math.max(e.retryMs || 3_600_000, 60_000), 24 * 3_600_000) : Math.min(Math.max(e.retryMs || 60_000, 20_000), 10 * 60_000);
        await markKeyPaused(a.id, e.daily ? 'day' : 'minute', wait, msg, AUDITOR_PAUSES);
      } else if (e.status === 401 || e.status === 403) {
        await markKeyPaused(a.id, 'error', 15 * 60_000, msg, AUDITOR_PAUSES);
      } else if (e.status === 404) {
        await markKeyPaused(a.id, 'error', 6 * 3_600_000, msg, AUDITOR_PAUSES); // ভুল মডেলের নাম
      } else if (e.status === 400) {
        await markKeyPaused(a.id, 'error', 15 * 60_000, msg, AUDITOR_PAUSES);
      } else if (e.status === null || e.status >= 500) {
        await markKeyPaused(a.id, 'minute', 2 * 60_000, msg, AUDITOR_PAUSES);
      }
      // 413 (অনুরোধ এই মডেলের জন্য বড়): পজ ছাড়াই পরের অডিটরে
    }
  }
  // "HTTP 429" লেখা থাকলে লাইন নিজে ৫ মিনিট পরে আবার চেষ্টা করে
  throw new ProviderError(tried ? `সব অডিটর ব্যর্থ। ${lastError}` : 'সব অডিটর এখন বিরতিতে (HTTP 429), একটু পরে আবার চেষ্টা হবে', tried ? null : 429);
}

async function auditStep(job: Job, deadline: number): Promise<StepResult> {
  const { product, supplier } = await loadSource(job.product_id);
  const hits = job.research || [];
  const draft = job.draft as ProductContent;
  const notes = checkDraft(draft, `${supplier}\n${hits.map((h) => h.content).join('\n')}`, { price: Number(product.price), imgCount: imageUrls(product).length });
  const others = await otherProducts(job.product_id, String(product.cat || ''));
  if (opening(draft.desc_text) && others.openings.some((o) => opening(o) === opening(draft.desc_text))) {
    notes.push({ level: 'yellow', text: '[desc_text] হিরোর শুরুটা অন্য একটা প্রোডাক্টের মতো', fix: true });
  }
  if (others.titles.has(draft.meta_title.trim().toLowerCase())) notes.push({ level: 'yellow', text: '[meta_title] একই Meta title অন্য প্রোডাক্টে আছে', fix: true });
  let auditor: string | null = null;
  try {
    const userFor = (a: AuditorEntry) => `${auditSourceBlock(supplier, hits, a.id.startsWith('groq') ? SMALL : LARGE)}\n${productBlock(product)}\n<DRAFT>${JSON.stringify({ ...draft, specs: Object.fromEntries(Object.entries(draft.specs).filter(([k]) => k !== 'Warranty')) })}</DRAFT>`;
    const { result: r, tag } = await runAudit(job.product_id, AUDITOR_SYSTEM, userFor, deadline);
    auditor = tag;
    const items = (v: unknown) => (Array.isArray(v) ? v.map((x) => {
      if (!x || typeof x !== 'object') return String(x ?? '').slice(0, 240);
      const o = x as { field?: string; issue?: string };
      return o.issue ? `${o.field ? `[${o.field}] ` : ''}${o.issue}`.slice(0, 240) : '';
    }).filter(Boolean).slice(0, 5) : []);
    // দাম ও ওয়ারেন্টি দোকানের মালিক ঠিক করেন, সোর্সের সাথে মিলিয়ে সতর্কতা দেওয়া হয় না
    // (বিবরণে ভুল দাম লেখা থাকলে checkDraft আলাদাভাবে ধরে)
    const ownerField = (t: string) => /^\[(price|old|warranty|specs\.warranty)\b/i.test(t);
    const ownerTopic = (t: string) => ownerField(t) || /রেন্টি|রান্টি|warranty|দাম|মূল্য|price/i.test(t);
    items(r.contradictions).filter((t) => !ownerField(t)).forEach((t) => notes.push({ level: 'red', text: `${t} (সাপ্লায়ারের সাথে অমিল)` }));
    items(r.unsupported).filter((t) => !ownerField(t)).forEach((t) => notes.push({ level: 'red', text: `${t} (সোর্সে নেই)` }));
    // ওয়েব আর সাপ্লায়ারের অমিল শুধু আপনাকে জানানো হয়; লেখায় সাপ্লায়ারেরটাই থাকে, নতুন করে লেখা হয় না
    items(r.conflicts).filter((t) => !ownerTopic(t)).forEach((t) => notes.push({ level: 'yellow', text: `দুই রকম তথ্য: ${t}` }));
    items(r.language).forEach((t) => notes.push({ level: 'yellow', text: t, fix: true }));
  } catch (e) {
    if (job.attempts < 1) throw e;
    auditor = null;
    notes.push({ level: 'yellow', text: `অডিট হয়নি: ${e instanceof Error ? e.message.slice(0, 120) : ''}` });
  }
  await finish(job, notes, { auditor_model: auditor, attempts: 0 });
  return { state: 'worked', message: `অডিট হয়েছে${auditor ? ` (${auditor})` : ''}: ${product.name}` };
}

function giveUpPatch(job: Job, reason: string): Record<string, unknown> {
  return job.draft
    ? { status: 'ready', flag: 'red', feedback: null, error: reason, notes: [...(job.notes || []), { level: 'red', text: `শুধরানো শেষ হয়নি, আগের খসড়াটা দেখে নিন। ${job.feedback || ''}` }] }
    : { status: 'failed', error: reason };
}

async function claimJobs(db: ReturnType<typeof createServiceRoleClient>, limit: number): Promise<{ jobs: Job[]; error?: string }> {
  const { data, error } = await db.rpc('claim_uddoog_ai_jobs', { p_limit: limit });
  if (!error) return { jobs: (data as Job[] | null) || [] };
  // claim_uddoog_ai_jobs SQL এখনো না চালানো হলে পুরনো একক RPC দিয়ে ফলব্যাক
  const jobs: Job[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < limit; i++) {
    const r = await db.rpc('claim_uddoog_ai_job');
    if (r.error) return i === 0 ? { jobs: [], error: r.error.message } : { jobs };
    const row = (r.data as Job[] | null)?.[0];
    if (!row || seen.has(row.product_id)) break;
    seen.add(row.product_id);
    jobs.push(row);
  }
  return { jobs };
}

async function resolveModels(keys: GeminiKeyEntry[], cfg: AiConfig): Promise<string[]> {
  for (const k of keys) {
    try {
      const list = await listGeminiModels(k.key, true);
      const picked = pickModels(list, cfg.model1, cfg.model2);
      if (picked.length) return picked;
    } catch {
      // পরের Key দিয়ে মডেল তালিকা নেওয়া হবে
    }
  }
  return [];
}

export async function processBatchSteps(maxConcurrent = 3): Promise<StepResult> {
  const deadline = Date.now() + 275_000;
  const allKeys = getGeminiKeys();
  if (!allKeys.length) return { state: 'error', message: 'GEMINI_API_KEY সেট করা নেই' };

  const [pauses, cfg] = await Promise.all([loadKeyPauses(), getAiConfig()]);
  const freeKeys = allKeys.filter((k) => !pauses[k.id]);
  // কোনো Key ফ্রি হয়ে থাকলে পুরনো গ্লোবাল পজ পরিষ্কার রাখা
  if (freeKeys.length) {
    const prevGlobal = await getUddoogSetting<string | null>('ai_pause_until', null);
    if (prevGlobal && Date.parse(prevGlobal) > Date.now()) await setUddoogSetting('ai_pause_until', null);
  }

  const db = createServiceRoleClient();
  const { data: active } = await db.from(JOBS).select('product_id').in('status', ['queued', 'written']).is('error', null).gt('locked_until', new Date().toISOString()).limit(maxConcurrent);
  const slots = Math.max(0, maxConcurrent - (active?.length || 0));
  if (slots <= 0) return { state: 'idle', message: `পেছনে ${active?.length || maxConcurrent}টি কাজ এখন চলছে।` };

  const { jobs: claimed, error: claimErr } = await claimJobs(db, slots);
  if (claimErr) return { state: 'error', message: claimErr };
  if (!claimed.length) {
    const { count } = await db.from(JOBS).select('product_id', { count: 'exact', head: true }).in('status', ['queued', 'written']);
    return { state: 'idle', message: count ? 'বাকিগুলো একটু পরে আবার চেষ্টা হবে।' : 'লাইনে আর কিছু নেই।' };
  }

  // ফ্রি Gemini Key যতগুলো আছে তার বেশি queued কাজ এখনই চালানো যাবে না — বাড়তিগুলোর লক ছেড়ে দিই
  const runnable: { job: Job; keyIdx: number; slot: number }[] = [];
  const releaseIds: number[] = [];
  let qCursor = 0;
  for (const job of claimed) {
    if (job.status === 'queued') {
      if (qCursor >= freeKeys.length) {
        releaseIds.push(job.product_id);
      } else {
        const keyPos = allKeys.findIndex((k) => k.id === freeKeys[qCursor].id);
        runnable.push({ job, keyIdx: Math.max(0, keyPos), slot: qCursor });
        qCursor++;
      }
    } else {
      runnable.push({ job, keyIdx: 0, slot: 0 });
    }
  }
  if (releaseIds.length) {
    await db.from(JOBS).update({ locked_until: null }).in('product_id', releaseIds);
  }
  if (!runnable.length) {
    return { state: 'paused', message: 'সব Gemini Key আপাতত বিরতিতে আছে, একটু পরে আবার চলবে।' };
  }

  const hasQueued = runnable.some((r) => r.job.status === 'queued');
  const models = hasQueued ? await resolveModels(freeKeys, cfg) : [];
  const multiQueued = runnable.filter((r) => r.job.status === 'queued').length > 1;

  const outcomes = await Promise.allSettled(
    runnable.map(async ({ job, keyIdx, slot }): Promise<StepResult> => {
      if (job.attempts >= MAX_ATTEMPTS) {
        await save(job.product_id, giveUpPatch(job, 'বারবার সময় শেষ হয়ে কাজ কেটে গেছে'));
        return { state: 'error', message: `${MAX_ATTEMPTS} বার চেষ্টা করেও হয়নি, পরেরটায় যাচ্ছে।` };
      }
      await db.from(JOBS).update({ error: null, attempts: job.attempts + 1 }).eq('product_id', job.product_id);
      try {
        if (job.status === 'written') return await auditStep(job, deadline);
        return await writeStep(job, cfg, deadline, keyIdx, models, multiQueued ? SLOT_HINTS[slot % SLOT_HINTS.length] : undefined);
      } catch (e) {
        const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
        const attempts = job.attempts + 1;
        const busy = /HTTP (429|500|502|503|504)|সময় শেষ|সংযোগ ব্যর্থ/.test(message);
        const keep: Record<string, unknown> = attempts < MAX_ATTEMPTS
          ? { locked_until: busy ? new Date(Date.now() + 5 * 60_000).toISOString() : null }
          : giveUpPatch(job, message);
        await save(job.product_id, { attempts, error: message, ...keep });
        return { state: 'error', message };
      }
    }),
  );

  const results: StepResult[] = outcomes.map((o) =>
    o.status === 'fulfilled' ? o.value : { state: 'error', message: o.reason instanceof Error ? o.reason.message : 'ব্যর্থ' },
  );
  const worked = results.filter((r) => r.state === 'worked');
  const paused = results.filter((r) => r.state === 'paused');
  const state: StepResult['state'] = worked.length ? 'worked' : paused.length === results.length ? 'paused' : results.some((r) => r.state === 'error') ? 'error' : 'idle';
  return { state, message: results.map((r) => r.message).join(' | ').slice(0, 320) };
}

export async function processNextStep(): Promise<StepResult> {
  return processBatchSteps(1);
}
