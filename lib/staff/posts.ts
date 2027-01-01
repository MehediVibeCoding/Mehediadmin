// পোস্টের পরিকল্পনা (ক্যালেন্ডার) ও খসড়া তৈরি।
import { createServiceRoleClient } from '@/lib/supabase/server';
import { tavilySearch } from '@/lib/aiContent/providers';
import type { SearchHit } from '@/lib/aiContent/types';
import { asStr, asStrArr, auditJson, staffAI, StaffPaused } from './llm';
import { bn, dhakaDate, dhakaToIso } from './config';
import { checkCaptions, flagOf } from './checks';
import { factsForPrompt, getProductFacts, listCategoriesWithCounts, pickProduct, type ProductFacts } from './facts';
import { FACTCHECK_SYSTEM, MANAGER_SYSTEM, postUserPrompt, writerSystem } from './prompts';
import { POST_KINDS, type Captions, type PostKind, type PostNote, type PostRow, type Slot, type StaffConfig, type StaffStep } from './types';

export const POSTS = 'ai_staff_posts';

const db = () => createServiceRoleClient();

// ───────── ক্যালেন্ডার ─────────

/** আজ (বাকি স্লট) ও আগামীকালের স্লটগুলোর জন্য 'planned' সারি বানায়, আগে থেকে থাকলে ছোঁয় না */
export async function planDays(cfg: StaffConfig): Promise<number> {
  const slots = cfg.slots.filter((s) => s.on);
  if (!slots.length) return 0;
  const now = Date.now();
  const wanted: { slot: Slot; at: string }[] = [];
  for (const off of [0, 1]) {
    const date = dhakaDate(off);
    for (const s of slots) {
      const at = dhakaToIso(date, s.time);
      if (Date.parse(at) < now - 30 * 60_000) continue;
      wanted.push({ slot: s, at });
    }
  }
  if (!wanted.length) return 0;
  const times = wanted.map((w) => w.at);
  const { data: existing } = await db().from(POSTS).select('slot, scheduled_for').in('scheduled_for', times).limit(200);
  const have = new Set((existing || []).map((r) => `${r.slot}|${new Date(r.scheduled_for as string).toISOString()}`));
  const rows = wanted
    .filter((w) => !have.has(`${w.slot.id}|${w.at}`))
    .map((w) => ({ kind: w.slot.kind, slot: w.slot.id, scheduled_for: w.at, status: 'planned' }));
  if (!rows.length) return 0;
  const { error } = await db().from(POSTS).insert(rows);
  if (error) throw new Error('ক্যালেন্ডার তৈরি ব্যর্থ: ' + error.message);
  return rows.length;
}

// ───────── শেখা: অনুমোদিত নমুনা ও বাতিলের কারণ ─────────

async function learningText(kind: PostKind): Promise<string> {
  const [{ data: good }, { data: bad }] = await Promise.all([
    db().from(POSTS).select('captions').eq('kind', kind).in('status', ['approved', 'published']).order('updated_at', { ascending: false }).limit(3),
    db().from(POSTS).select('notes').eq('status', 'rejected').order('updated_at', { ascending: false }).limit(8),
  ]);
  const out: string[] = [];
  const samples = (good || []).map((r) => asStr((r.captions as Captions)?.facebook, 500)).filter(Boolean);
  if (samples.length) out.push(`মালিকের অনুমোদন পাওয়া আগের লেখার নমুনা (সুর ও দৈর্ঘ্যের ধারণার জন্য, হুবহু নকল নয়):\n${samples.map((s, i) => `(${i + 1}) ${s}`).join('\n')}`);
  const reasons = (bad || [])
    .flatMap((r) => ((r.notes as PostNote[]) || []).filter((n) => n.level === 'reject').map((n) => n.text))
    .filter(Boolean)
    .slice(0, 6);
  if (reasons.length) out.push(`মালিক আগে যে কারণে পোস্ট বাতিল করেছেন (এগুলো এড়াবে):\n- ${reasons.join('\n- ')}`);
  return out.join('\n\n');
}

async function recentTopics(): Promise<string[]> {
  const { data } = await db().from(POSTS).select('topic').not('topic', 'is', null).order('created_at', { ascending: false }).limit(15);
  return (data || []).map((r) => String(r.topic)).filter(Boolean);
}

// ───────── বিষয় বাছা (ম্যানেজার) ও গবেষণা ─────────

interface TopicPlan {
  topic: string;
  queries: string[];
  category: string | null;
}

async function pickTopic(kind: PostKind): Promise<TopicPlan> {
  const k = POST_KINDS.find((x) => x.id === kind)!;
  const cats = await listCategoriesWithCounts();
  const recent = await recentTopics();
  const user = `আজ ${dhakaDate()} (বাংলাদেশ)। পোস্টের ধরন: ${k.label} (${k.hint})।
আমাদের দোকানের ক্যাটাগরি (স্টকে থাকা প্রোডাক্ট সংখ্যাসহ): ${cats.map((c) => `${c.cat} (${c.n})`).join(', ') || 'তথ্য নেই'}।
সাম্প্রতিক বিষয় (এগুলো বাদ): ${recent.join('; ') || 'নেই'}।
একটা বিষয় বাছো যা বাংলাদেশের ক্রেতার কাজে লাগবে ও সময়ের সাথে মানানসই, এবং সম্ভব হলে আমাদের কোনো ক্যাটাগরির সাথে মেলে।
JSON: {"topic":"বাংলায় বিষয়","queries":["ওয়েব সার্চের ২-৩টা ছোট কোয়েরি (ইংরেজি বা বাংলা)"],"category":"ক্যাটাগরির নাম বা null"}`;
  const { json } = await staffAI('manager', MANAGER_SYSTEM, user, { timeoutMs: 60_000 });
  const topic = asStr(json.topic, 140);
  if (!topic) throw new Error('বিষয় বাছা যায়নি');
  const cat = asStr(json.category, 80);
  return { topic, queries: asStrArr(json.queries, 3, 120), category: cat && cats.some((c) => c.cat === cat) ? cat : null };
}

export async function research(queries: string[]): Promise<SearchHit[]> {
  const settled = await Promise.allSettled(queries.slice(0, 3).map((q, i) => tavilySearch(q, i)));
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const h of r.value) {
      if (!h.url || seen.has(h.url)) continue;
      seen.add(h.url);
      out.push(h);
    }
  }
  return out.slice(0, 8);
}

// ───────── খসড়া ─────────

function imagePrompt(scene: string, p: ProductFacts | null): string {
  const ref = p
    ? `Use the attached product photo as the exact product reference ("${p.name}"). Keep the product's shape, colour, buttons, ports, logo and proportions exactly unchanged. Do not redesign it or invent extra parts.`
    : 'Create a realistic lifestyle photo.';
  return `${ref}\nScene: ${scene}\nStyle: natural photorealistic lifestyle photograph, realistic hands and fingers, believable lighting and shadows, product clearly visible and sharp, square 1:1 composition. No text, no captions, no watermark, no extra logos.`;
}

function bnHour(time: string): string {
  const h = Number(time.slice(0, 2));
  const part = h < 5 ? 'রাতে' : h < 12 ? 'সকালে' : h < 16 ? 'দুপুরে' : h < 19 ? 'বিকালে' : 'রাতে';
  return `${part} (${bn(h)}টায়)`;
}

const cap = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

async function claim(row: PostRow): Promise<boolean> {
  const until = new Date(Date.now() + 5 * 60_000).toISOString();
  const { data } = await db()
    .from(POSTS)
    .update({ locked_until: until })
    .eq('id', row.id)
    .eq('status', 'planned')
    .or(`locked_until.is.null,locked_until.lt.${new Date().toISOString()}`)
    .select('id');
  return !!data?.length;
}

async function patch(id: string, values: Record<string, unknown>) {
  const { error } = await db().from(POSTS).update({ ...values, updated_at: new Date().toISOString(), locked_until: null }).eq('id', id);
  if (error) throw new Error('পোস্ট সেভ ব্যর্থ: ' + error.message);
}

export async function draftNextPost(cfg: StaffConfig): Promise<StaffStep | null> {
  const { data } = await db()
    .from(POSTS)
    .select('*')
    .eq('status', 'planned')
    .lte('scheduled_for', new Date(Date.now() + 30 * 3600_000).toISOString())
    .or(`locked_until.is.null,locked_until.lt.${new Date().toISOString()}`)
    .order('scheduled_for', { ascending: true })
    .limit(1);
  const row = (data?.[0] as PostRow | undefined) ?? null;
  if (!row) return null;
  if (!(await claim(row))) return null;
  try {
    return await draftPost(row, cfg);
  } catch (e) {
    if (e instanceof StaffPaused) {
      await patch(row.id, {});
      throw e;
    }
    const msg = e instanceof Error ? e.message : String(e);
    const attempts = row.attempts + 1;
    await patch(row.id, attempts >= 3 ? { status: 'failed', attempts, error: msg.slice(0, 300) } : { attempts, error: msg.slice(0, 300) });
    return { state: 'error', message: `পোস্ট লেখা যায়নি: ${msg.slice(0, 120)}` };
  }
}

export async function draftPost(row: PostRow, cfg: StaffConfig): Promise<StaffStep> {
  const kindInfo = POST_KINDS.find((k) => k.id === row.kind);
  if (!kindInfo) throw new Error('অজানা পোস্ট ধরন');
  const slot = cfg.slots.find((s) => s.id === row.slot);
  const time = slot?.time ?? new Date(new Date(row.scheduled_for).getTime() + 6 * 3600_000).toISOString().slice(11, 16);

  // ১) প্রোডাক্ট ও বিষয়
  let product: ProductFacts | null = null;
  let topicPlan: TopicPlan | null = null;
  if (row.product_id) product = await getProductFacts(row.product_id);
  if (kindInfo.needsProduct) {
    if (!product || product.stock <= 0) product = await pickProduct();
    if (!product) throw new Error('পোস্টের জন্য স্টকে থাকা প্রোডাক্ট পাওয়া যায়নি');
  } else {
    topicPlan = await pickTopic(row.kind);
    if (!product && topicPlan.category) product = await pickProduct({ category: topicPlan.category });
  }

  // ২) গবেষণা (যে ধরনে দরকার)
  let sources: { title: string; url: string; content: string }[] = [];
  if (kindInfo.research) {
    const queries = topicPlan?.queries.length ? topicPlan.queries : [`${topicPlan?.topic || ''} Bangladesh`];
    sources = await research(queries);
    if (!sources.length) throw new Error('ওয়েব থেকে তথ্য পাওয়া যায়নি (সার্চ সীমা বা সংযোগ), পরে আবার চেষ্টা হবে');
  }

  // ৩) লেখা
  const user = postUserPrompt({
    kind: row.kind,
    topic: topicPlan?.topic,
    productFacts: product ? factsForPrompt(product) : undefined,
    link: product?.link,
    sources,
    learning: await learningText(row.kind),
    recentTopics: await recentTopics(),
    hourBn: bnHour(time),
    dateText: new Date(row.scheduled_for).toLocaleDateString('bn-BD', { timeZone: 'Asia/Dhaka', weekday: 'long', day: 'numeric', month: 'long' }),
    needsScene: true,
    hasProduct: !!product,
  });
  const { json } = await staffAI('writer', writerSystem(cfg.brandName, cfg.extraRules), user);

  const captions: Captions = {
    facebook: cap(asStr(json.facebook, 6000), 6000),
    instagram: cap(asStr(json.instagram, 2200), 2200),
    threads: cap(asStr(json.threads, 500), 480),
  };
  const topic = asStr(json.topic, 120) || topicPlan?.topic || product?.nameBn || null;

  // লিংক: প্রোডাক্ট থাকলে Facebook ও Threads-এ অবশ্যই থাকবে (কোড বসায়, AI-র ওপর ছেড়ে নয়)
  if (product && kindInfo.needsProduct) {
    if (captions.facebook && !captions.facebook.includes(product.link)) captions.facebook += `\n\n🛒 অর্ডার করুন: ${product.link}`;
    if (captions.threads && !captions.threads.includes(product.link)) captions.threads = cap(captions.threads, 480 - product.link.length - 12) + `\n\n🛒 ${product.link}`;
    if (captions.instagram && !/vangcur\.com/i.test(captions.instagram)) captions.instagram += '\n\n🛒 অর্ডার: vangcur.com';
  }
  // তথ্যসূত্র: যা সত্যিই আনা হয়েছে তা কোড বসায়
  if (sources.length && captions.facebook) {
    captions.facebook += `\n\nতথ্যসূত্র:\n${sources.slice(0, 3).map((s) => `• ${s.title.slice(0, 80)} — ${s.url}`).join('\n')}`;
  }

  // ৪) যাচাই: কোড + দ্বিতীয় AI
  const allowed = product ? [product.price, product.old].filter((n) => n > 0) : [];
  const notes: PostNote[] = checkCaptions(captions, {
    allowedPrices: allowed,
    hasWarranty: !!product?.warranty,
    kind: row.kind,
    ownsProduct: !!product,
  });
  const factText = [product ? factsForPrompt(product) : '', sources.length ? sources.map((s, i) => `[${i + 1}] ${s.title}: ${s.content}`).join('\n') : ''].filter(Boolean).join('\n\n');
  const audited = await auditJson(FACTCHECK_SYSTEM, `তথ্য ও সূত্র:\n${factText || '(কোনো নির্ভরযোগ্য তথ্য দেওয়া হয়নি)'}\n\nপোস্ট (Facebook):\n${captions.facebook}`);
  if (!audited) notes.push({ level: 'yellow', text: 'দ্বিতীয় AI (যাচাইকারী) এবার যাচাই করতে পারেনি, নিজে একবার পড়ে নিন' });
  else {
    const probs = Array.isArray(audited.json.problems) ? (audited.json.problems as { text?: unknown; severity?: unknown }[]) : [];
    for (const p of probs.slice(0, 5)) {
      const text = asStr(p.text, 220);
      if (text) notes.push({ level: p.severity === 'red' ? 'red' : 'yellow', text: `যাচাই: ${text}` });
    }
  }
  const flag = flagOf(notes);

  // ৫) ছবি: মালিক নিজে বানাবেন। সিস্টেম শুধু প্রম্পট ও রেফারেন্স ছবি দেয়
  const values: Record<string, unknown> = {
    product_id: product?.id ?? null,
    topic,
    captions,
    sources: sources.slice(0, 5).map((s) => ({ title: s.title, url: s.url })),
    notes,
    error: null,
    image_prompt: imagePrompt(asStr(json.scene, 900) || `${product?.name || 'product'} shown in everyday use`, product),
    image_source_url: product?.images[0] ?? null,
    status: 'needs_image',
  };
  await patch(row.id, values);
  return { state: 'worked', message: `${kindInfo.label} পোস্টের খসড়া তৈরি${flag === 'red' ? ' (সমস্যা আছে, দেখুন)' : ''}` };
}
