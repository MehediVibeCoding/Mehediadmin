// রিপোর্ট ও বিশ্লেষণের কাজ: সকালের ব্রিফ, সাইটের দারোয়ান, প্রোডাক্ট অডিট, ব্লগ, প্রতিযোগী, SEO, সাপ্তাহিক রিপোর্ট।
import { createServiceRoleClient } from '@/lib/supabase/server';
import { tavilySearch } from '@/lib/aiContent/providers';
import { asStr, asStrArr, auditJson, staffAI } from './llm';
import { bn, dhakaDate } from './config';
import { gscConfigured, gscQuery } from './gsc';
import { listCategoriesWithCounts, siteUrl } from './facts';
import { FACTCHECK_SYSTEM, MANAGER_SYSTEM, writerSystem } from './prompts';
import { POSTS, research } from './posts';
import { APPLY_FIELDS, type AuditProposal, type BlogDraft, type PostRow, type ReportKind, type StaffConfig, type StaffStep } from './types';

const db = () => createServiceRoleClient();
export const REPORTS = 'ai_staff_reports';

export async function saveReport(kind: ReportKind, title: string, body: string, data: Record<string, unknown> = {}, productId: number | null = null): Promise<void> {
  const { error } = await db().from(REPORTS).insert({ kind, title, body, data, product_id: productId });
  if (error) throw new Error('রিপোর্ট সেভ ব্যর্থ: ' + error.message);
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

// ───────── সকালের ব্রিফ (কোড দিয়ে হিসাব, ম্যানেজার শুধু অগ্রাধিকার সাজায়) ─────────
export async function runBrief(): Promise<StaffStep> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const [orders, low, jobs, drafts, due] = await Promise.all([
    db().from('orders').select('status, total').gte('created_at', since).limit(2000),
    db().from('custom_products').select('id, name_bn, name, stock').eq('is_hidden', false).lte('stock', 3).order('stock', { ascending: true }).limit(15),
    db().from('uddoog_ai_jobs').select('status').in('status', ['queued', 'written', 'ready']).limit(500),
    db().from(POSTS).select('status').in('status', ['needs_image', 'review']).limit(200),
    db().from(REPORTS).select('id').eq('kind', 'audit').eq('status', 'new').limit(200),
  ]);
  const byStatus = new Map<string, { n: number; sum: number }>();
  for (const o of orders.data || []) {
    const e = byStatus.get(String(o.status)) || { n: 0, sum: 0 };
    e.n++; e.sum += Number(o.total) || 0;
    byStatus.set(String(o.status), e);
  }
  const lines: string[] = [];
  lines.push(`গত ২৪ ঘণ্টায় অর্ডার: ${bn((orders.data || []).length)}টি`);
  for (const [s, e] of byStatus) lines.push(`  • ${s}: ${bn(e.n)}টি (মোট ৳${bn(e.sum)})`);
  const lowList = (low.data || []).map((p) => `${p.name_bn || p.name} (স্টক ${bn(Number(p.stock))})`);
  lines.push(lowList.length ? `কম স্টকের প্রোডাক্ট:\n${lowList.map((l) => '  • ' + l).join('\n')}` : 'কম স্টকের প্রোডাক্ট নেই');
  const readyJobs = (jobs.data || []).filter((j) => j.status === 'ready').length;
  lines.push(`প্রোডাক্টের AI লেখা: অনুমোদনের অপেক্ষায় ${bn(readyJobs)}টি, লাইনে ${bn((jobs.data || []).length - readyJobs)}টি`);
  const needImg = (drafts.data || []).filter((d) => d.status === 'needs_image').length;
  const review = (drafts.data || []).filter((d) => d.status === 'review').length;
  lines.push(`পোস্ট: ছবির অপেক্ষায় ${bn(needImg)}টি, অনুমোদনের অপেক্ষায় ${bn(review)}টি`);
  lines.push(`প্রোডাক্ট অডিটের নতুন প্রস্তাব: ${bn((due.data || []).length)}টি`);

  let focus = '';
  try {
    const { json } = await staffAI('manager', MANAGER_SYSTEM, `নিচের তথ্য থেকে আজকের সবচেয়ে জরুরি সর্বোচ্চ ৩টা কাজ বাংলায় লেখো (প্রতিটা এক লাইন, তথ্যে যা আছে শুধু তাই)।\n${lines.join('\n')}\nJSON: {"tasks":["..."]}`, { timeoutMs: 45_000 });
    focus = asStrArr(json.tasks, 3, 200).map((t, i) => `${bn(i + 1)}. ${t}`).join('\n');
  } catch {
    // AI না পারলেও ব্রিফ হিসাব-সহ যাবে
  }
  await saveReport('brief', `সকালের ব্রিফ · ${dhakaDate()}`, (focus ? `আজকের জরুরি কাজ:\n${focus}\n\n` : '') + lines.join('\n'));
  return { state: 'worked', message: 'সকালের ব্রিফ তৈরি' };
}

// ───────── সাইটের দারোয়ান (AI ছাড়া) ─────────
export async function runWatch(): Promise<StaffStep> {
  const issues: string[] = [];
  const { data } = await db().from('custom_products').select('id, name_bn, name, price, stock, imgs, meta_title, meta_description').eq('is_hidden', false).limit(1500);
  const rows = data || [];
  for (const p of rows) {
    const nm = String(p.name_bn || p.name);
    const imgs = Array.isArray(p.imgs) ? (p.imgs as unknown[]).filter((u) => typeof u === 'string') : [];
    if (!imgs.length) issues.push(`ছবি নেই: ${nm} (#${p.id})`);
    if (!(Number(p.price) > 0)) issues.push(`দাম ০ বা ফাঁকা: ${nm} (#${p.id})`);
    if (!String(p.meta_description || '').trim()) issues.push(`meta বিবরণ ফাঁকা: ${nm} (#${p.id})`);
    if (!String(p.meta_title || '').trim()) issues.push(`meta শিরোনাম ফাঁকা: ${nm} (#${p.id})`);
  }
  const titles = new Map<string, number>();
  for (const p of rows) { const t = String(p.meta_title || '').trim(); if (t) titles.set(t, (titles.get(t) || 0) + 1); }
  for (const [t, n] of titles) if (n > 1) issues.push(`একই meta শিরোনাম ${bn(n)}টি প্রোডাক্টে: "${t.slice(0, 60)}"`);

  // ছবির লিংক কাজ করছে কিনা (প্রতিবার ২৫টা ঘুরিয়ে)
  const withImg = rows.filter((p) => Array.isArray(p.imgs) && (p.imgs as unknown[]).some((u) => typeof u === 'string'));
  const offset = (new Date().getUTCDate() * 25) % Math.max(1, withImg.length);
  const sample = [...withImg.slice(offset), ...withImg.slice(0, offset)].slice(0, 25);
  const broken = (await Promise.all(sample.map(async (p) => {
    const url = (p.imgs as string[]).find((u) => typeof u === 'string')!;
    try {
      const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(6000) });
      return r.ok ? null : `ছবি খুলছে না (${r.status}): ${p.name_bn || p.name} (#${p.id})`;
    } catch {
      return `ছবি খুলছে না: ${p.name_bn || p.name} (#${p.id})`;
    }
  }))).filter(Boolean) as string[];
  issues.push(...broken);

  let home = '';
  try {
    const r = await fetch(siteUrl(), { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    home = r.ok ? `হোমপেজ ঠিক আছে (${r.status})` : `⚠️ হোমপেজে সমস্যা: ${r.status}`;
  } catch {
    home = '⚠️ হোমপেজ খোলেনি';
  }
  const shown = issues.slice(0, 60);
  await saveReport('watch', `সাইট পাহারা · ${dhakaDate()}`, `${home}\nমোট ${bn(rows.length)}টি লাইভ প্রোডাক্ট দেখা হয়েছে, সমস্যা ${bn(issues.length)}টি।\n\n${shown.join('\n') || 'কোনো সমস্যা পাওয়া যায়নি'}${issues.length > 60 ? `\n… আরও ${bn(issues.length - 60)}টি` : ''}`, { issueCount: issues.length });
  return { state: 'worked', message: `সাইট পাহারা: ${issues.length}টি সমস্যা` };
}

// ───────── প্রোডাক্ট অডিট (একবারে একটা) ─────────
const AUDIT_COLS = 'id, name, name_bn, price, cat, brand, warranty, desc_text, features, specs, faqs, meta_title, meta_description, og_description';

export async function auditsToday(): Promise<number> {
  const start = new Date(`${dhakaDate()}T00:00:00+06:00`).toISOString();
  const { count } = await db().from(REPORTS).select('id', { count: 'exact', head: true }).eq('kind', 'audit').gte('created_at', start);
  return count || 0;
}

export async function runAudit(): Promise<StaffStep | null> {
  const { data: all } = await db().from('custom_products').select(AUDIT_COLS).eq('is_hidden', false).gt('stock', 0).limit(1500);
  if (!all?.length) return null;
  const { data: done } = await db().from(REPORTS).select('product_id, created_at').eq('kind', 'audit').not('product_id', 'is', null).order('created_at', { ascending: false }).limit(3000);
  const last = new Map<number, string>();
  for (const r of done || []) if (!last.has(Number(r.product_id))) last.set(Number(r.product_id), String(r.created_at));
  const p = [...all].sort((a, b) => (last.get(Number(a.id)) || '').localeCompare(last.get(Number(b.id)) || ''))[0];
  if (last.has(Number(p.id)) && Date.now() - Date.parse(last.get(Number(p.id))!) < 30 * 86_400_000) return null; // সবই ৩০ দিনের মধ্যে দেখা

  const nm = String(p.name_bn || p.name);
  const product = JSON.stringify({
    নাম: nm, ক্যাটাগরি: p.cat, ব্র্যান্ড: p.brand, দাম: p.price, ওয়ারেন্টি: p.warranty, বিবরণ: p.desc_text, ফিচার: p.features, স্পেক: p.specs, প্রশ্নোত্তর: p.faqs,
    meta_title: p.meta_title, meta_description: p.meta_description, og_description: p.og_description,
  });
  const { json } = await staffAI('manager', MANAGER_SYSTEM + ' তুমি এখন SEO ও কনটেন্ট অডিটর।', `নিচের প্রোডাক্ট পেজের কনটেন্ট দেখে ভুল, ঘাটতি ও উন্নতির জায়গা খোঁজো।
নিয়ম: দাম, স্পেক, ওয়ারেন্টির সংখ্যা বা তথ্য নিজে থেকে বদলাবে না বা বানাবে না। meta_title সর্বোচ্চ ৬০ অক্ষর, meta_description ১২০-১৬০ অক্ষর, বাংলায় ও আকর্ষণীয়। প্রস্তাব শুধু এই ফিল্ডে দিতে পারবে: ${APPLY_FIELDS.join(', ')}। অন্য উন্নতি (যেমন ফিচার, প্রশ্নোত্তর, ছবি) "advice"-এ লিখবে।
প্রোডাক্ট: ${product}
JSON: {"issues":["বাংলায় সমস্যা"],"proposals":[{"field":"meta_title|meta_description|og_description|desc_text","proposed":"নতুন পুরো লেখা","why":"কেন"}],"advice":["বাংলায় পরামর্শ"]}`, { timeoutMs: 70_000 });

  const proposals: AuditProposal[] = [];
  const rawProps = Array.isArray(json.proposals) ? (json.proposals as Record<string, unknown>[]) : [];
  for (const r of rawProps.slice(0, 4)) {
    const field = asStr(r.field, 30);
    const proposed = asStr(r.proposed, 3000);
    if (!(APPLY_FIELDS as readonly string[]).includes(field) || !proposed) continue;
    const limit = field === 'meta_title' ? 70 : field === 'meta_description' || field === 'og_description' ? 180 : 3000;
    if (proposed.length > limit) continue;
    // দাম/সংখ্যা বদলে যাওয়া আটকাতে: নতুন লেখায় থাকা সব সংখ্যা পুরনো কনটেন্টে থাকতে হবে
    const known = JSON.stringify(p) + ' ' + String(p.price);
    const nums = proposed.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).match(/\d+/g) || [];
    const knownAscii = known.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    const safe = nums.every((n) => knownAscii.includes(n));
    proposals.push({ field, current: String((p as Record<string, unknown>)[field] || ''), proposed, why: asStr(r.why, 240), applicable: safe });
  }
  const issues = asStrArr(json.issues, 8, 240);
  const advice = asStrArr(json.advice, 8, 240);
  await saveReport('audit', `অডিট: ${nm}`, [issues.length ? `সমস্যা:\n${issues.map((i) => '• ' + i).join('\n')}` : 'বড় কোনো সমস্যা পাওয়া যায়নি', advice.length ? `\nপরামর্শ:\n${advice.map((i) => '• ' + i).join('\n')}` : ''].join('\n'), { proposals }, Number(p.id));
  return { state: 'worked', message: `অডিট: ${nm}` };
}

// ───────── ব্লগ ─────────
export async function blogsThisWeek(): Promise<{ week: number; lastAt: string | null }> {
  const { data } = await db().from(POSTS).select('created_at').eq('kind', 'blog').gte('created_at', new Date(Date.now() - 7 * 86_400_000).toISOString()).order('created_at', { ascending: false }).limit(20);
  return { week: data?.length || 0, lastAt: data?.[0]?.created_at ?? null };
}

export async function runBlog(cfg: StaffConfig): Promise<StaffStep> {
  const cats = await listCategoriesWithCounts();
  const { data: past } = await db().from(POSTS).select('topic').eq('kind', 'blog').order('created_at', { ascending: false }).limit(20);
  let gscHint = '';
  if (gscConfigured()) {
    try {
      const q = await gscQuery('query', 28, 25);
      gscHint = `\nসাইটে গুগল থেকে যেসব সার্চে মানুষ আসছে বা ইম্প্রেশন পাচ্ছে: ${q.map((r) => `${r.key} (${bn(Math.round(r.impressions))})`).join('; ')}`;
    } catch {
      // Search Console ছাড়াই চলবে
    }
  }
  const { json: plan } = await staffAI('manager', MANAGER_SYSTEM, `এক সপ্তাহের ব্লগ আর্টিকেলের বিষয় বাছো (বাংলাদেশের ক্রেতার সার্চ-উপযোগী, কেনার আগে মানুষ যা খোঁজে)।
আমাদের ক্যাটাগরি: ${cats.map((c) => c.cat).join(', ')}। আগের ব্লগ (বাদ): ${(past || []).map((r) => r.topic).join('; ') || 'নেই'}।${gscHint}
JSON: {"topic":"বাংলায় শিরোনামের বিষয়","queries":["২-৩টা ওয়েব সার্চ কোয়েরি"],"keywords":["বাংলা/ইংরেজি ৪-৬টা কীওয়ার্ড"]}`, { timeoutMs: 60_000 });
  const topic = asStr(plan.topic, 160);
  if (!topic) throw new Error('ব্লগের বিষয় বাছা যায়নি');
  const sources = await research(asStrArr(plan.queries, 3, 120).length ? asStrArr(plan.queries, 3, 120) : [topic]);
  if (!sources.length) throw new Error('ব্লগের জন্য ওয়েব থেকে তথ্য পাওয়া যায়নি, পরে আবার চেষ্টা হবে');

  const { json } = await staffAI('writer', writerSystem(cfg.brandName, cfg.extraRules), `একটা বিস্তারিত ব্লগ আর্টিকেল লেখো, বিষয়: ${topic}।
কীওয়ার্ড: ${asStrArr(plan.keywords, 6, 60).join(', ')}।
কাঠামো: সংক্ষিপ্ত ভূমিকা, ৪-৬টা সেকশন (প্রতিটায় শিরোনাম ও ২-৩টা অনুচ্ছেদ), ৩-৪টা প্রশ্নোত্তর। মোট ৯০০-১৪০০ শব্দ। মানুষের উপকারী তথ্য আগে, বিক্রির ভাষা নয়। প্রোডাক্টের দাম বা স্পেক সূত্রে না থাকলে লিখবে না।
সূত্র (শুধু এগুলোর তথ্য):
${sources.map((s, i) => `[${i + 1}] ${s.title}\n${s.content}`).join('\n\n')}
JSON: {"title":"","slug":"ইংরেজি-ছোট-হাতের-slug","meta_description":"১২০-১৬০ অক্ষর","keywords":[],"intro":"","sections":[{"heading":"","paragraphs":[""]}],"faqs":[{"q":"","a":""}]}`, { timeoutMs: 100_000 });

  const sections = (Array.isArray(json.sections) ? (json.sections as Record<string, unknown>[]) : [])
    .map((s) => ({ heading: asStr(s.heading, 160), paragraphs: asStrArr(s.paragraphs, 6, 2500) }))
    .filter((s) => s.heading && s.paragraphs.length)
    .slice(0, 8);
  if (sections.length < 3) throw new Error('ব্লগ অসম্পূর্ণ এসেছে');
  const slugRaw = asStr(json.slug, 80).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  const blog: BlogDraft = {
    title: asStr(json.title, 160) || topic,
    slug: slugRaw || `blog-${Date.now().toString(36)}`,
    metaDescription: asStr(json.meta_description, 200),
    keywords: asStrArr(json.keywords, 8, 60),
    intro: asStr(json.intro, 1500),
    sections,
    faqs: (Array.isArray(json.faqs) ? (json.faqs as Record<string, unknown>[]) : []).map((f) => ({ q: asStr(f.q, 200), a: asStr(f.a, 1200) })).filter((f) => f.q && f.a).slice(0, 5),
    sources: sources.slice(0, 5).map((s) => ({ title: s.title, url: s.url })),
  };
  const notes: PostRow['notes'] = [];
  const full = [blog.intro, ...blog.sections.flatMap((s) => [s.heading, ...s.paragraphs])].join('\n').slice(0, 9000);
  const audited = await auditJson(FACTCHECK_SYSTEM, `সূত্র:\n${sources.map((s, i) => `[${i + 1}] ${s.title}: ${s.content}`).join('\n')}\n\nআর্টিকেল:\n${full}`);
  if (!audited) notes.push({ level: 'yellow', text: 'দ্বিতীয় AI যাচাই করতে পারেনি, নিজে পড়ে নিন' });
  else for (const pr of (Array.isArray(audited.json.problems) ? (audited.json.problems as Record<string, unknown>[]) : []).slice(0, 6)) {
    const t = asStr(pr.text, 220);
    if (t) notes.push({ level: pr.severity === 'red' ? 'red' : 'yellow', text: `যাচাই: ${t}` });
  }
  const { error } = await db().from(POSTS).insert({ kind: 'blog', scheduled_for: new Date().toISOString(), status: 'review', topic: blog.title, blog, notes, sources: blog.sources });
  if (error) throw new Error('ব্লগ সেভ ব্যর্থ: ' + error.message);
  return { state: 'worked', message: `ব্লগের খসড়া: ${blog.title}` };
}

// ───────── প্রতিযোগী বিশ্লেষণ ─────────
const stripHtml = (h: string) => h.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export async function runCompetitor(cfg: StaffConfig): Promise<StaffStep> {
  if (!cfg.competitors.length) return { state: 'idle', message: 'প্রতিযোগীর তালিকা ফাঁকা' };
  const [{ data: mine }, ] = await Promise.all([db().from('custom_products').select('name_bn, name, price, cat').eq('is_hidden', false).gt('stock', 0).limit(40)]);
  const pages = await Promise.all(cfg.competitors.map(async (url) => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VangcurBot/1.0)' }, cache: 'no-store' });
      const text = stripHtml(await res.text()).slice(0, 5000);
      let news = '';
      try {
        const host = new URL(url).hostname;
        const hits = await tavilySearch(`${host} new arrival gadget price`, 0);
        news = hits.map((h) => `${h.title}: ${h.content.slice(0, 250)}`).join('\n');
      } catch { /* সার্চ ছাড়াই */ }
      return `সাইট: ${url} (স্ট্যাটাস ${res.status})\nহোমপেজের লেখা: ${text}\n${news}`;
    } catch {
      return `সাইট: ${url}\n(খোলা যায়নি)`;
    }
  }));
  const { json } = await staffAI('manager', MANAGER_SYSTEM, `আমাদের দোকান Vangcur। আমাদের কিছু প্রোডাক্ট ও দাম: ${(mine || []).map((p) => `${p.name_bn || p.name} ৳${p.price}`).join('; ')}।
নিচে প্রতিযোগীদের হোমপেজ থেকে আনা লেখা। শুধু এখানে যা আছে তার ভিত্তিতে বিশ্লেষণ করো, না থাকলে "তথ্য নেই" বলো, দাম বা তথ্য বানাবে না।
${pages.join('\n\n---\n\n')}
JSON: {"summary":"৩-৫ লাইনের সারাংশ বাংলায়","per_site":[{"site":"","notes":["বাংলায় পর্যবেক্ষণ"]}],"opportunities":["আমরা কী করতে পারি"]}`, { timeoutMs: 90_000 });
  const lines = [asStr(json.summary, 1500)];
  for (const s of Array.isArray(json.per_site) ? (json.per_site as Record<string, unknown>[]) : []) lines.push(`\n${asStr(s.site, 100)}:\n${asStrArr(s.notes, 6, 300).map((n) => '• ' + n).join('\n')}`);
  const opp = asStrArr(json.opportunities, 6, 300);
  if (opp.length) lines.push(`\nআমাদের সুযোগ:\n${opp.map((n) => '• ' + n).join('\n')}`);
  await saveReport('competitor', `প্রতিযোগী বিশ্লেষণ · ${dhakaDate()}`, lines.join('\n'));
  return { state: 'worked', message: 'প্রতিযোগী বিশ্লেষণ তৈরি' };
}

// ───────── SEO (Search Console) ─────────
export async function runSeo(): Promise<StaffStep> {
  const [queries, pages] = await Promise.all([gscQuery('query', 28, 60), gscQuery('page', 28, 40)]);
  const fmt = (r: { key: string; clicks: number; impressions: number; ctr: number; position: number }) => `${r.key} | ক্লিক ${r.clicks} | ইম্প্রেশন ${r.impressions} | CTR ${pct(r.ctr)} | অবস্থান ${r.position.toFixed(1)}`;
  const { json } = await staffAI('manager', MANAGER_SYSTEM, `Search Console-এর গত ২৮ দিনের তথ্য (Vangcur)। বিশ্লেষণ করে বলো: কোন সার্চে ইম্প্রেশন আছে কিন্তু ক্লিক কম (শিরোনাম/বিবরণ বদলানো দরকার), কোন সার্চ ১১-২০ অবস্থানে (একটু ঠেলা দিলে প্রথম পাতায় আসবে), কোন বিষয়ে নতুন ব্লগ বা পেজ লাগবে।
সার্চ:\n${queries.map(fmt).join('\n')}\n\nপেজ:\n${pages.map(fmt).join('\n')}
JSON: {"summary":"বাংলায় ৩-৪ লাইন","actions":[{"title":"কাজ","why":"কেন","target":"পেজ বা সার্চ"}]}`, { timeoutMs: 90_000 });
  const acts = (Array.isArray(json.actions) ? (json.actions as Record<string, unknown>[]) : []).slice(0, 10)
    .map((a, i) => `${bn(i + 1)}. ${asStr(a.title, 160)}\n   কেন: ${asStr(a.why, 240)}\n   লক্ষ্য: ${asStr(a.target, 160)}`);
  await saveReport('seo', `SEO রিপোর্ট · ${dhakaDate()}`, `${asStr(json.summary, 1200)}\n\n${acts.join('\n')}`, { top: queries.slice(0, 10) });
  return { state: 'worked', message: 'SEO রিপোর্ট তৈরি' };
}

// ───────── সাপ্তাহিক রিপোর্ট ─────────
export async function runWeekly(): Promise<StaffStep> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data: posts } = await db().from(POSTS).select('kind, status, notes, topic').gte('created_at', since).limit(500);
  const by = new Map<string, { made: number; published: number; rejected: number }>();
  for (const p of posts || []) {
    const e = by.get(String(p.kind)) || { made: 0, published: 0, rejected: 0 };
    e.made++; if (p.status === 'published') e.published++; if (p.status === 'rejected') e.rejected++;
    by.set(String(p.kind), e);
  }
  const reasons = (posts || []).flatMap((p) => ((p.notes as { level: string; text: string }[]) || []).filter((n) => n.level === 'reject').map((n) => n.text)).slice(0, 10);
  const { data: audits } = await db().from(REPORTS).select('status').eq('kind', 'audit').gte('created_at', since).limit(500);
  const stats = `পোস্ট (ধরন অনুযায়ী): ${Array.from(by, ([k, e]) => `${k}: তৈরি ${e.made}, প্রকাশ ${e.published}, বাতিল ${e.rejected}`).join('; ') || 'নেই'}
বাতিলের কারণ: ${reasons.join('; ') || 'নেই'}
অডিট: ${(audits || []).length}টি, প্রয়োগ হয়েছে ${(audits || []).filter((a) => a.status === 'applied').length}টি`;
  const { json } = await staffAI('manager', MANAGER_SYSTEM, `গত সপ্তাহের কাজের হিসাব:\n${stats}\nসংক্ষিপ্ত সাপ্তাহিক রিপোর্ট বাংলায় লেখো: কী হলো, কোন ধরনের পোস্ট বেশি অনুমোদন পেল বা বাতিল হলো, আগামী সপ্তাহে পোস্টের মিশ্রণে কী বদলানো ভালো। শুধু এই তথ্যে যা আছে তা বলবে, ক্লিক বা বিক্রির সংখ্যা জানা নেই।
JSON: {"report":"পুরো রিপোর্ট"}`, { timeoutMs: 60_000 });
  await saveReport('weekly', `সাপ্তাহিক রিপোর্ট · ${dhakaDate()}`, `${asStr(json.report, 3500)}\n\n— হিসাব —\n${stats}`);
  return { state: 'worked', message: 'সাপ্তাহিক রিপোর্ট তৈরি' };
}

export async function isProductQueueBusy(): Promise<boolean> {
  const { count } = await db().from('uddoog_ai_jobs').select('product_id', { count: 'exact', head: true }).in('status', ['queued', 'written']);
  return (count || 0) > 0;
}

