// পোস্টের পরিকল্পনা (ক্যালেন্ডার) ও খসড়া তৈরি।
import { createServiceRoleClient } from '@/lib/supabase/server';
import { tavilySearch } from '@/lib/aiContent/providers';
import type { SearchHit } from '@/lib/aiContent/types';
import { asStr, asStrArr, auditJson, staffAI, StaffPaused } from './llm';
import { bn, dhakaDate, dhakaToIso } from './config';
import { checkSocialCaptionsHard, flagOfNotes } from '@/lib/rules/validators';
import { getCurrentSeasonFocus, getUpcomingBdEvents, isTimeSensitiveEventPost } from '@/lib/rules/bdCalendar';
import { SOCIAL_AUDITOR_SYSTEM } from '@/lib/rules/auditorRules';
import { factsForPrompt, getProductFacts, listCategoriesWithCounts, pickProduct, type ProductFacts } from './facts';
import { managerSystem, socialPostUserPrompt, socialWriterSystem } from '@/lib/rules/writerRules';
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

async function recentOpenings(): Promise<string[]> {
  const { data } = await db().from(POSTS).select('captions').neq('kind', 'blog').order('created_at', { ascending: false }).limit(10);
  return (data || []).map((r) => String((r.captions as Captions)?.facebook || '').split('\n')[0]?.trim()).filter(Boolean);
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
  const upcoming = getUpcomingBdEvents(Date.now(), 7).map((u) => `${u.event.name} (${u.daysAway === 0 ? 'আজ' : `${bn(u.daysAway)} দিন পর`}: ${u.event.promptHint})`).join('; ');
  const season = getCurrentSeasonFocus();
  const user = `আজ ${dhakaDate()} (বাংলাদেশ, মৌসুম: ${season.season})। পোস্টের ধরন: ${k.label} (${k.hint})।
আসন্ন উপলক্ষ: ${upcoming || 'নেই'}। মৌসুমি ক্যাটাগরি: ${season.categories.join(', ')}।
আমাদের ক্যাটাগরি: ${cats.map((c) => `${c.cat} (${c.n})`).join(', ') || 'তথ্য নেই'}।
সাম্প্রতিক বিষয় (এগুলো বাদ): ${recent.join('; ') || 'নেই'}।
বাংলাদেশের ক্রেতার কাজে লাগবে এমন একটি বিষয় বাছো।
JSON: {"topic":"বাংলায় বিষয়","queries":["ওয়েব সার্চের ২-৩টা ছোট কোয়েরি"],"category":"ক্যাটাগরির নাম বা null"}`;
  const { json } = await staffAI('manager', managerSystem(), user, { timeoutMs: 60_000 });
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

export async function claimPostRow(id: string, statuses: string[] = ['planned']): Promise<boolean> {
  const until = new Date(Date.now() + 5 * 60_000).toISOString();
  const { data } = await db()
    .from(POSTS)
    .update({ locked_until: until })
    .eq('id', id)
    .in('status', statuses)
    .or(`locked_until.is.null,locked_until.lt.${new Date().toISOString()}`)
    .select('id');
  return !!data?.length;
}

async function patch(id: string, values: Record<string, unknown>) {
  const { error } = await db().from(POSTS).update({ ...values, updated_at: new Date().toISOString(), locked_until: null }).eq('id', id);
  if (error) throw new Error('পোস্ট সেভ ব্যর্থ: ' + error.message);
}

/** পুরনো অকাজের পোস্টগুলো পরিষ্কার করে (কোটা ও আজকের তালিকা বাঁচাতে) */
export async function expireStalePosts(cfg: StaffConfig): Promise<number> {
  const now = Date.now();
  const plannedCut = new Date(now - cfg.ttl.plannedExpireHours * 3600_000).toISOString();
  const reviewCut = new Date(now - cfg.ttl.reviewExpireHours * 3600_000).toISOString();
  const graceCut = new Date(now - cfg.ttl.publishGraceHours * 3600_000).toISOString();
  const stamp = new Date(now).toISOString();
  const [pRes, rRes, mRes, evRes] = await Promise.all([
    db().from(POSTS).update({ status: 'expired', updated_at: stamp, locked_until: null }).neq('kind', 'blog').eq('status', 'planned').lt('scheduled_for', plannedCut).select('id'),
    db().from(POSTS).update({ status: 'archived', updated_at: stamp, locked_until: null }).neq('kind', 'blog').in('status', ['needs_image', 'review']).lt('scheduled_for', reviewCut).select('id'),
    db().from(POSTS).update({ status: 'missed', updated_at: stamp, locked_until: null }).neq('kind', 'blog').eq('status', 'approved').lt('scheduled_for', graceCut).select('id'),
    db().from(POSTS).select('id, kind, topic, scheduled_for').in('status', ['needs_image', 'review', 'planned']).lt('scheduled_for', stamp).limit(100),
  ]);
  let evExpired = 0;
  for (const row of evRes.data || []) {
    if (isTimeSensitiveEventPost(String(row.kind), row.topic as string | null) && now - Date.parse(String(row.scheduled_for)) > 6 * 3600_000) {
      await db().from(POSTS).update({ status: 'expired', updated_at: stamp, locked_until: null }).eq('id', row.id);
      evExpired++;
    }
  }
  return (pRes.data?.length || 0) + (rRes.data?.length || 0) + (mRes.data?.length || 0) + evExpired;
}

export async function draftNextPost(cfg: StaffConfig): Promise<StaffStep | null> {
  const { count: backlog } = await db().from(POSTS).select('id', { count: 'exact', head: true }).neq('kind', 'blog').in('status', ['needs_image', 'review']);
  if ((backlog || 0) >= cfg.ttl.maxDraftBacklog) {
    return { state: 'idle', message: `অনুমোদনের অপেক্ষায় ${bn(backlog || 0)}টি পোস্ট জমে আছে — নতুন লেখা আপাতত থামানো` };
  }
  const lowerBound = new Date(Date.now() - cfg.ttl.plannedExpireHours * 3600_000).toISOString();
  const { data } = await db()
    .from(POSTS)
    .select('*')
    .eq('status', 'planned')
    .gte('scheduled_for', lowerBound)
    .lte('scheduled_for', new Date(Date.now() + 30 * 3600_000).toISOString())
    .or(`locked_until.is.null,locked_until.lt.${new Date().toISOString()}`)
    .order('scheduled_for', { ascending: true })
    .limit(1);
  const row = (data?.[0] as PostRow | undefined) ?? null;
  if (!row) return null;
  if (!(await claimPostRow(row.id))) return null;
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

  // ৩–৪) ৪-স্তরের লুপ: রাইটার → হার্ড কোড গেট → স্বাধীন ব্লাইন্ড অডিটর (FB+IG+Threads+Scene) → সর্বোচ্চ ১ রিভিশন
  const [learning, topics, openings] = await Promise.all([learningText(row.kind), recentTopics(), recentOpenings()]);
  const dateText = new Date(row.scheduled_for).toLocaleDateString('bn-BD', { timeZone: 'Asia/Dhaka', weekday: 'long', day: 'numeric', month: 'long' });
  const allowed = product ? [product.price, product.old].filter((n) => n > 0) : [];
  const productText = product ? factsForPrompt(product) : '';
  const factText = [productText, sources.length ? sources.map((s, i) => `[${i + 1}] ${s.title}: ${s.content}`).join('\n') : ''].filter(Boolean).join('\n\n');

  let captions: Captions = {};
  let scene = '';
  let topic: string | null = topicPlan?.topic || product?.nameBn || null;
  let notes: PostNote[] = [];
  let revisionFeedback: string | undefined;

  for (let pass = 0; pass < 2; pass++) {
    const user = socialPostUserPrompt({
      kind: row.kind,
      topic: topicPlan?.topic,
      productFacts: productText || undefined,
      link: product?.link,
      sources,
      learning,
      recentTopics: topics,
      recentOpenings: openings,
      hourBn: bnHour(time),
      dateText,
      hasProduct: !!product,
      revisionFeedback,
    });
    const { json } = await staffAI('writer', socialWriterSystem(cfg.brandName, cfg.extraRules), user);
    captions = {
      facebook: cap(asStr(json.facebook, 6000), 6000),
      instagram: cap(asStr(json.instagram, 2200), 2200),
      threads: cap(asStr(json.threads, 500), 480),
    };
    topic = asStr(json.topic, 120) || topic;
    scene = asStr(json.scene, 900) || `${product?.name || 'product'} shown cleanly on a wooden desk`;
    if (product && kindInfo.needsProduct) {
      if (captions.facebook && !captions.facebook.includes(product.link)) captions.facebook += `\n\nঅর্ডার করুন: ${product.link}`;
      if (captions.threads && !captions.threads.includes(product.link)) captions.threads = cap(captions.threads, 460 - product.link.length) + `\n\n${product.link}`;
      if (captions.instagram && !/vangcur\.com/i.test(captions.instagram)) captions.instagram += '\n\nঅর্ডার: vangcur.com';
    }
    if (sources.length && captions.facebook) {
      captions.facebook += `\n\nতথ্যসূত্র:\n${sources.slice(0, 3).map((s) => `• ${s.title.slice(0, 80)} — ${s.url}`).join('\n')}`;
    }
    notes = checkSocialCaptionsHard(captions, { allowedPrices: allowed, hasWarranty: !!product?.warranty, kind: row.kind, ownsProduct: !!product, productText, imagePrompt: scene, recentOpenings: openings });
    const audited = await auditJson(
      SOCIAL_AUDITOR_SYSTEM,
      `<PRODUCT_FACTS>\n${productText || 'নেই'}\n</PRODUCT_FACTS>\n<SOURCES>\n${factText || 'নেই'}\n</SOURCES>\n<DRAFTS>\nfacebook: ${captions.facebook}\n\ninstagram: ${captions.instagram}\n\nthreads: ${captions.threads}\n\nimage_scene: ${scene}\n</DRAFTS>`,
    );
    if (!audited) {
      notes.push({ level: 'yellow', platform: 'system', text: 'স্বাধীন অডিটর এবার যাচাই করতে পারেনি, নিজে একবার দেখে নিন' });
    } else {
      const probs = Array.isArray(audited.json.problems) ? (audited.json.problems as { platform?: unknown; severity?: unknown; text?: unknown }[]) : [];
      for (const p of probs.slice(0, 8)) {
        const text = asStr(p.text, 220);
        const plat = ['facebook', 'instagram', 'threads', 'scene'].includes(String(p.platform)) ? (p.platform as PostNote['platform']) : 'system';
        if (text) notes.push({ level: p.severity === 'red' ? 'red' : 'yellow', platform: plat, text: `অডিট (${plat}): ${text}` });
      }
    }
    const reds = notes.filter((n) => n.level === 'red');
    if (!reds.length || pass === 1) break;
    revisionFeedback = reds.map((n) => `- ${n.text}`).join('\n');
  }
  const flag = flagOfNotes(notes);
  const hasExistingImage = !!(row.final_image_url || row.image_url);

  // ৫) ছবি: মালিক নিজে বানাবেন। আগে আপলোড করা ছবি থাকলে নষ্ট হবে না
  const values: Record<string, unknown> = {
    product_id: product?.id ?? null,
    topic,
    captions,
    sources: sources.slice(0, 5).map((s) => ({ title: s.title, url: s.url })),
    notes,
    error: null,
    image_prompt: imagePrompt(scene, product),
    image_source_url: product?.images[0] ?? row.image_source_url ?? null,
    status: hasExistingImage ? 'review' : 'needs_image',
  };
  await patch(row.id, values);
  return { state: 'worked', message: `${kindInfo.label} পোস্টের খসড়া তৈরি${flag === 'red' ? ' (সমস্যা আছে, দেখুন)' : ''}` };
}
