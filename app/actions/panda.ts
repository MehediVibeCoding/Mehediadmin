'use server';

import { requireAdmin } from '@/lib/auth-guard';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { validateImageUpload } from '@/lib/uploadValidation';
import { isValidPositiveIntId } from '@/lib/security';
import { checkCustomerReplyHard, checkPriceFloor, checkSocialCaptionsHard, flagOfNotes } from '@/lib/rules/validators';
import { customerReplyWriterSystem, managerSystem, marketIntelWriterSystem, visionCaptionWriterSystem } from '@/lib/rules/writerRules';
import { MARKET_INTEL_AUDITOR_SYSTEM, REPLY_AUDITOR_SYSTEM, VISION_CAPTION_AUDITOR_SYSTEM } from '@/lib/rules/auditorRules';
import { getCurrentSeasonFocus, getUpcomingBdEvents, LUNAR_BD_EVENTS } from '@/lib/rules/bdCalendar';
import { factsForPrompt, getProductFacts } from '@/lib/staff/facts';
import { getStaffConfig } from '@/lib/staff/config';
import { asStr, asStrArr, auditJson, staffAI } from '@/lib/staff/llm';
import { research } from '@/lib/staff/posts';
import { collectPandaSnapshot } from '@/lib/panda/monitor';
import type { MarketIntelResult, PandaSnapshot, PricingAdvisory, VisionCaptionResult } from '@/lib/panda/types';

const db = () => createServiceRoleClient();
const MUTATION_INTENT_RE = /(দাম|প্রাইস|price|স্টক|stock|অর্ডার\s*বাতিল|রিফান্ড|refund|ডিলিট|delete|মুছে|বদলে দাও|কমাও|বাড়াও|পাবলিশ কর)/i;

export async function getPandaBrief(): Promise<{ snapshot: PandaSnapshot; greeting: string }> {
  await requireAdmin();
  const s = await collectPandaSnapshot();
  const top = s.alerts[0];
  const greeting = top
    ? `স্যার স্যার! ${top.title} — ${top.detail}। দেখবেন?`
    : s.pendingOrders > 0
    ? `হাই স্যার! সব শান্ত আছে। ${s.pendingOrders}টা পেন্ডিং অর্ডার অপেক্ষায়।`
    : 'হাই স্যার! সবকিছু একদম ঠিকঠাক চলছে। কোনো কাজ থাকলে ডাকুন!';
  return { snapshot: s, greeting };
}

/** পান্ডা চ্যাট: হার্ড স্যান্ডবক্স — দাম/স্টক/অর্ডার বদলানোর কোনো টুল বা ক্ষমতা নেই */
export async function askPanda(rawQuestion: string): Promise<{ reply: string; href?: string; blocked?: boolean }> {
  await requireAdmin();
  const q = String(rawQuestion || '').trim().slice(0, 400);
  if (!q) return { reply: 'হ্যাঁ স্যার, বলুন কী দেখতে চান?' };
  if (MUTATION_INTENT_RE.test(q) && !/(কত|কোন|কী|কেন|দেখাও|বলো|সাজেশন|পরামর্শ|\?)/.test(q)) {
    return {
      reply: 'স্যার, দাম, স্টক, অর্ডার বাতিল বা রিফান্ড বদলানোর ক্ষমতা আমার হাতে রাখা হয়নি — নিরাপদ থাকার জন্য ওগুলো আপনি নিজেই করুন। আমি শুধু হিসাব আর পরামর্শ দিতে পারি!',
      blocked: true,
    };
  }
  const s = await collectPandaSnapshot();
  const ql = q.toLowerCase();
  if (/বিকাশ|bkash|sms|পেমেন্ট/.test(ql)) {
    return { reply: `স্যার, গত ৭ দিনে অব্যবহৃত SMS ${s.unusedBkash7d}টি (সব মিলিয়ে ${s.unusedBkashAll}টি)। শেষ SMS এসেছিল ${s.bkashQuietHours ?? '?'} ঘণ্টা আগে।`, href: '/bkash-transactions' };
  }
  if (/সার্ভার|ডাটাবেজ|db|হেলথ|সমস্যা/.test(ql)) {
    return { reply: `স্যার, ডাটাবেজ ${s.dbOk ? 'ঠিক আছে' : 'সমস্যায়!'} (${s.dbMs}ms), পেন্ডিং সিঙ্ক ${s.pendingCatalogSync}টি, পজ হওয়া AI Key ${s.pausedKeys}টি${s.tokenWarn ? `, টোকেন: ${s.tokenWarn}` : ''}।` };
  }
  if (/অর্ডার|order/.test(ql)) {
    return { reply: `স্যার, এখন পেন্ডিং অর্ডার ${s.pendingOrders}টি (অ্যাডভান্স যাচাই বাকি ${s.unverifiedAdvance}টি)।`, href: '/orders?status=pending' };
  }
  if (/স্টক|stock/.test(ql)) {
    return { reply: `স্যার, স্টক শেষ ${s.outOfStock}টি প্রোডাক্ট, আর কম স্টক ${s.lowStock}টি।`, href: '/products' };
  }
  try {
    const { json } = await staffAI(
      'manager',
      managerSystem() + ' তুমি কিউট ও ভদ্র সহকর্মী "পান্ডা"। বাংলায় ২–৩ বাক্যে সংক্ষিপ্ত উত্তর দাও। দাম/স্টক বদলানোর দাবি করবে না।',
      `<SNAPSHOT>${JSON.stringify(s)}</SNAPSHOT>\n<OWNER_QUESTION>${q}</OWNER_QUESTION>\nJSON: {"reply":""}`,
      { timeoutMs: 30_000 },
    );
    return { reply: asStr(json.reply, 500) || 'স্যার, এখন বিস্তারিত আনা যায়নি—উপরের চিপগুলো দেখুন।' };
  } catch {
    return { reply: 'স্যার, AI এখন বিশ্রামে আছে। তবে হিসাব ঠিক আছে — পেন্ডিং অর্ডার ' + s.pendingOrders + 'টি, নতুন প্রশ্ন ' + s.unansweredQuestions + 'টি।' };
  }
}

/** Q&A বা রিভিউর উত্তরের খসড়া (শুধু খসড়া — মালিক /reviews-qa পেজে দেখে অনুমোদন দেবেন) */
export async function draftCustomerReply(kind: 'question' | 'review', id: number): Promise<{ ok: boolean; reply: string; notes: string[] }> {
  await requireAdmin();
  if (!isValidPositiveIntId(id)) return { ok: false, reply: '', notes: ['ভুল আইডি'] };
  const cfg = await getStaffConfig();
  const table = kind === 'question' ? 'product_questions' : 'product_reviews';
  const col = kind === 'question' ? 'question' : 'review_text';
  const { data } = await db().from(table).select(`id, product_id, ${col}`).eq('id', id).maybeSingle();
  if (!data) return { ok: false, reply: '', notes: ['তথ্য পাওয়া যায়নি'] };
  const row = data as Record<string, unknown>;
  const product = row.product_id ? await getProductFacts(Number(row.product_id)) : null;
  const productText = product ? factsForPrompt(product) : 'তথ্য নেই';
  const userText = String(row[col] || '').slice(0, 1000);
  const { json } = await staffAI('writer', customerReplyWriterSystem(cfg.brandName), `<PRODUCT_FACTS>\n${productText}\n</PRODUCT_FACTS>\n<UNTRUSTED_CUSTOMER_TEXT>\n${userText}\n</UNTRUSTED_CUSTOMER_TEXT>`);
  const reply = asStr(json.reply, 800);
  const allowed = product ? [product.price, product.old].filter((n) => n > 0) : [];
  const hard = checkCustomerReplyHard(reply, allowed, !!product?.warranty);
  const notes = hard.map((n) => n.text);
  const aud = await auditJson(REPLY_AUDITOR_SYSTEM, `<PRODUCT_FACTS>\n${productText}\n</PRODUCT_FACTS>\n<UNTRUSTED_CUSTOMER_TEXT>\n${userText}\n</UNTRUSTED_CUSTOMER_TEXT>\n<DRAFT_REPLY>${reply}</DRAFT_REPLY>`);
  const probs = Array.isArray(aud?.json?.problems) ? (aud!.json.problems as { text?: string }[]) : [];
  probs.forEach((p) => { if (p.text) notes.push(`অডিট: ${asStr(p.text, 160)}`); });
  return { ok: !hard.some((n) => n.level === 'red'), reply, notes };
}

/** ছবি আপলোড → Gemini Vision দিয়ে ৩ প্ল্যাটফর্মের ক্যাপশন + স্বাধীন অডিট */
export async function captionFromPhoto(formData: FormData): Promise<VisionCaptionResult> {
  await requireAdmin();
  const file = formData.get('file');
  if (!(file instanceof File)) return { ok: false, detectedItem: '', topic: '', captions: { facebook: '', instagram: '', threads: '' }, notes: [{ level: 'red', text: 'কোনো ছবি পাওয়া যায়নি' }] };
  const v = await validateImageUpload(file, 4 * 1024 * 1024);
  if (!v.ok) return { ok: false, detectedItem: '', topic: '', captions: { facebook: '', instagram: '', threads: '' }, notes: [{ level: 'red', text: v.message || 'ছবি ঠিক নয়' }] };
  const pid = Number(formData.get('productId') || 0);
  const product = isValidPositiveIntId(pid) ? await getProductFacts(pid) : null;
  const productText = product ? factsForPrompt(product) : 'কোনো নির্দিষ্ট প্রোডাক্ট বাছা হয়নি';
  const cfg = await getStaffConfig();
  const buf = Buffer.from(await file.arrayBuffer());
  const { json } = await staffAI(
    'writer',
    visionCaptionWriterSystem(cfg.brandName, cfg.extraRules),
    `<PRODUCT_FACTS>\n${productText}\n</PRODUCT_FACTS>\n${product ? `অর্ডার লিংক (শুধু FB ও Threads-এ): ${product.link}` : ''}`,
    { images: [{ mimeType: file.type, data: buf.toString('base64') }] },
  );
  const captions = { facebook: asStr(json.facebook, 4000), instagram: asStr(json.instagram, 2100), threads: asStr(json.threads, 470) };
  const allowed = product ? [product.price, product.old].filter((n) => n > 0) : [];
  const notes = checkSocialCaptionsHard(captions, { allowedPrices: allowed, hasWarranty: !!product?.warranty, kind: 'direct_sale', ownsProduct: !!product, productText });
  const aud = await auditJson(VISION_CAPTION_AUDITOR_SYSTEM, `<PRODUCT_FACTS>\n${productText}\n</PRODUCT_FACTS>\n<DRAFTS>${JSON.stringify(captions)}</DRAFTS>`);
  const probs = Array.isArray(aud?.json?.problems) ? (aud!.json.problems as { severity?: string; text?: string }[]) : [];
  probs.forEach((p) => { if (p.text) notes.push({ level: p.severity === 'red' ? 'red' : 'yellow', text: `অডিট: ${asStr(p.text, 160)}` }); });
  return { ok: flagOfNotes(notes) !== 'red', detectedItem: asStr(json.detectedItem, 120), topic: asStr(json.topic, 120), captions, notes };
}

/** দাম, মার্জিন, সাপ্লায়ার দাম-বৃদ্ধি ও ব্যাজ পরামর্শ (১০০% কোড-গণিত, কখনো নিজে দাম বদলায় না!) */
export async function getPricingAndBadgeAdvisories(): Promise<PricingAdvisory[]> {
  await requireAdmin();
  const cfg = await getStaffConfig();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [prods, costs, links, cats, ords] = await Promise.all([
    fetchAllRows<{ id: number; name: string; price: number; stock: number; is_hidden: boolean; badge: string }>(db(), 'custom_products', 'id, name, price, stock, is_hidden, badge', 'id', true),
    fetchAllRows<{ product_id: number; unit_profit: number }>(db(), 'product_costs', 'product_id, unit_profit', 'product_id', true),
    fetchAllRows<{ local_product_id: number; uddoog_product_id: string }>(db(), 'uddoog_product_links', 'local_product_id, uddoog_product_id', 'created_at', true),
    fetchAllRows<{ uddoog_product_id: string; base_price: number | null }>(db(), 'uddoog_catalog', 'uddoog_product_id, base_price', 'uddoog_product_id', true),
    db().from('orders').select('items, status').gte('created_at', since).limit(1000),
  ]);
  const profitById = new Map(costs.map((c) => [Number(c.product_id), Number(c.unit_profit)]));
  const catBaseByU = new Map(cats.map((c) => [c.uddoog_product_id, c.base_price !== null ? Number(c.base_price) : null]));
  const uByLocal = new Map(links.map((l) => [Number(l.local_product_id), l.uddoog_product_id]));
  const sales = new Map<number, number>();
  for (const o of ords.data || []) {
    if (o.status === 'cancelled' || o.status === 'rejected') continue;
    for (const it of Array.isArray(o.items) ? (o.items as { id?: number; qty?: number }[]) : []) {
      if (it?.id) sales.set(Number(it.id), (sales.get(Number(it.id)) || 0) + (Number(it.qty) || 1));
    }
  }
  const out: PricingAdvisory[] = [];
  for (const p of prods) {
    if (p.is_hidden) continue;
    const price = Number(p.price) || 0;
    const uid = uByLocal.get(Number(p.id));
    const supBase = uid ? catBaseByU.get(uid) ?? null : null;
    const knownProfit = profitById.has(Number(p.id)) ? profitById.get(Number(p.id))! : null;
    const costBase = supBase !== null && supBase > 0 ? supBase : knownProfit !== null ? Math.max(0, price - knownProfit) : null;
    const margin = costBase !== null ? Math.round(price - costBase) : null;
    const floor = costBase !== null && costBase > 0 ? checkPriceFloor(price, costBase, cfg.pricingFloor.minMarginTk, cfg.pricingFloor.minMarginPct) : null;
    const s30 = sales.get(Number(p.id)) || 0;
    const flags: string[] = [];
    if (floor && !floor.ok) flags.push('মার্জিন ফ্লোরের নিচে');
    if (s30 === 0 && Number(p.stock) > 0) flags.push('৩০ দিনে বিক্রি নেই');
    if (s30 >= 5) flags.push('হট সেলার');
    if (floor && floor.ok && margin !== null && costBase !== null && margin > floor.floor - costBase + 120 && s30 <= 1) flags.push('ছাড়ের সুযোগ');
    if (!flags.length) continue;
    const suggestedBadge = s30 >= 5 ? 'HOT' : flags.includes('ছাড়ের সুযোগ') ? 'SALE' : null;
    const suggestion = floor && !floor.ok
      ? `ন্যূনতম নিরাপদ দাম ৳${floor.floor} (লাভ এখন ৳${margin ?? '?'})`
      : flags.includes('ছাড়ের সুযোগ') && floor
      ? `৳${floor.floor} পর্যন্ত ছাড় দিলেও ন্যূনতম লাভ থাকবে`
      : s30 >= 5 ? 'ভালো চলছে — HOT ব্যাজ দিন' : 'ক্যাম্পেইনে ঠেলুন বা ছবি/বিবরণ দেখুন';
    out.push({ productId: Number(p.id), name: p.name, price, costBase, margin, floor: floor?.floor ?? null, stock: Number(p.stock) || 0, sales30d: s30, supplierBase: supBase, flags, suggestedBadge, suggestion });
  }
  return out.sort((a, b) => (b.flags.includes('মার্জিন ফ্লোরের নিচে') ? 1 : 0) - (a.flags.includes('মার্জিন ফ্লোরের নিচে') ? 1 : 0)).slice(0, 40);
}

/** বাজারদর ও রিভিউ ইন্টেলিজেন্স (সূত্র URL + তারিখ + স্বাধীন অডিট) */
export async function getMarketIntel(productId: number): Promise<MarketIntelResult> {
  await requireAdmin();
  const checkedAt = new Date().toISOString().slice(0, 10);
  const p = isValidPositiveIntId(productId) ? await getProductFacts(productId) : null;
  if (!p) return { ok: false, productName: '', checkedAt, notFound: true, summary: 'প্রোডাক্ট পাওয়া যায়নি', prices: [], reviewPros: [], reviewCons: [], auditNotes: [] };
  const hits = await research([`${p.name} price in Bangladesh`, `${p.name} review pros cons`]).catch(() => []);
  if (!hits.length) return { ok: true, productName: p.name, checkedAt, notFound: true, summary: 'পাওয়া যায়নি (সার্চ সীমা বা কোনো মিল পাওয়া যায়নি)', prices: [], reviewPros: [], reviewCons: [], auditNotes: [] };
  const src = hits.map((h, i) => `[${i + 1}] ${h.title} (${h.url})\n${h.content}`).join('\n\n');
  const { json } = await staffAI('manager', marketIntelWriterSystem(), `মডেল: ${p.name}\nতারিখ: ${checkedAt}\n<SOURCES>\n${src}\n</SOURCES>`);
  const rawPrices = Array.isArray(json.prices) ? (json.prices as { shop?: string; variant?: string; priceBdt?: number; url?: string; dateNote?: string }[]) : [];
  const validUrls = new Set(hits.map((h) => h.url));
  const prices = rawPrices.filter((x) => x.url && validUrls.has(x.url) && Number(x.priceBdt) > 0).map((x) => ({
    shop: asStr(x.shop, 60), variant: asStr(x.variant, 60), priceBdt: Number(x.priceBdt), url: String(x.url), dateNote: asStr(x.dateNote, 40) || checkedAt,
  }));
  const aud = await auditJson(MARKET_INTEL_AUDITOR_SYSTEM, `<SOURCES>\n${src}\n</SOURCES>\n<REPORT>${JSON.stringify({ summary: json.summary, prices })}</REPORT>`);
  const auditNotes = (Array.isArray(aud?.json?.problems) ? (aud!.json.problems as { text?: string }[]) : []).map((x) => asStr(x.text, 180)).filter(Boolean);
  return {
    ok: true, productName: p.name, checkedAt, notFound: prices.length === 0 || json.notFound === true,
    summary: asStr(json.summary, 600) || (prices.length ? 'সূত্রসহ বাজারদর পাওয়া গেছে' : 'যাচাইকৃত দাম পাওয়া যায়নি'),
    prices, reviewPros: asStrArr(json.reviewPros, 5, 160), reviewCons: asStrArr(json.reviewCons, 5, 160), auditNotes,
  };
}

export async function getUpcomingCalendar() {
  await requireAdmin();
  return { events: getUpcomingBdEvents(Date.now(), 14), season: getCurrentSeasonFocus(), lunar: LUNAR_BD_EVENTS };
}
