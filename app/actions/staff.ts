'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { requireAdmin } from '@/lib/auth-guard';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { isValidUuid, sanitizeInput, isValidPositiveIntId } from '@/lib/security';
import { validateImageUpload } from '@/lib/uploadValidation';
import { uploadToR2 } from '@/lib/r2';
import { revalidateVangcurCatalog } from '@/lib/revalidateVangcurCatalog';
import { invalidateProductsData } from '@/lib/adminCache';
import { getKeyStatuses } from '@/lib/aiContent/pipeline';
import { getTavilyKeys } from '@/lib/aiContent/providers';
import { createGuidePage, setGuidePagePublished, updateGuidePage } from '@/app/actions/guidePages';
import { listGuideTemplates } from '@/app/actions/guideTemplates';
import { computeFieldHash, getStaffConfig, getStaffState, saveStaffConfig } from '@/lib/staff/config';
import { checkSocialCaptionsHard, cutAtWordBoundary } from '@/lib/rules/validators';
import { getProductFacts } from '@/lib/staff/facts';
import { gscConfigured } from '@/lib/staff/gsc';
import { toInstagramJpeg } from '@/lib/staff/image';
import { POSTS, claimPostRow, draftPost } from '@/lib/staff/posts';
import { platformsConfigured, testPlatform, type PlatformStatus } from '@/lib/staff/publish';
import { isProductQueueBusy, REPORTS } from '@/lib/staff/reports';
import { runStaffStep } from '@/lib/staff/runner';
import { getTokenHealthList, refreshThreadsTokenIfNeeded } from '@/lib/staff/tokens';
import { siteUrl } from '@/lib/staff/facts';
import {
  APPLY_FIELDS,
  POST_KINDS,
  type AuditProposal,
  type BlogDraft,
  type Captions,
  type PostKind,
  type PostRow,
  type ReportRow,
  type StaffConfig,
  type StaffState,
  type TokenHealth,
} from '@/lib/staff/types';
import type { AiKeyStatus } from '@/lib/aiContent/types';
import { guidePageUrlPath, type GuideBlock } from '@/types/guides';

type Result = { ok: boolean; message: string };
const fail = (e: unknown): Result => ({ ok: false, message: e instanceof Error ? e.message : String(e) });
const db = () => createServiceRoleClient();

export interface StaffOverview {
  config: StaffConfig;
  state: StaffState;
  platforms: PlatformStatus;
  gsc: boolean;
  tavilyKeys: number;
  keys: AiKeyStatus[];
  productBusy: boolean;
  tokenHealth?: TokenHealth[];
  counts: { needsImage: number; review: number; approved: number; blogs: number; newReports: number; attention?: number; missed?: number };
}

export async function getStaffOverview(): Promise<StaffOverview> {
  await requireAdmin();
  const [config, state, keys, productBusy, tokenHealth, posts, reports] = await Promise.all([
    getStaffConfig(),
    getStaffState(),
    getKeyStatuses().catch(() => [] as AiKeyStatus[]),
    isProductQueueBusy().catch(() => false),
    getTokenHealthList().catch(() => [] as TokenHealth[]),
    db().from(POSTS).select('status, kind').in('status', ['needs_image', 'review', 'approved', 'needs_attention', 'missed']).limit(500),
    db().from(REPORTS).select('id', { count: 'exact', head: true }).eq('status', 'new').in('kind', ['audit', 'brief', 'watch', 'competitor', 'seo', 'weekly']),
  ]);
  const p = posts.data || [];
  return {
    config,
    state,
    platforms: platformsConfigured(),
    gsc: gscConfigured(),
    tavilyKeys: getTavilyKeys().length,
    keys,
    productBusy,
    tokenHealth,
    counts: {
      needsImage: p.filter((x) => x.status === 'needs_image').length,
      review: p.filter((x) => x.status === 'review' && x.kind !== 'blog').length,
      approved: p.filter((x) => x.status === 'approved').length,
      blogs: p.filter((x) => x.status === 'review' && x.kind === 'blog').length,
      newReports: reports.count || 0,
      attention: p.filter((x) => x.status === 'needs_attention').length,
      missed: p.filter((x) => x.status === 'missed').length,
    },
  };
}

// ───────── পোস্ট ─────────
export type PostView = 'today' | 'upcoming' | 'history' | 'blogs';

export async function listPosts(view: PostView): Promise<PostRow[]> {
  await requireAdmin();
  let q = db().from(POSTS).select('*');
  const now = new Date();
  if (view === 'blogs') q = q.eq('kind', 'blog').order('created_at', { ascending: false }).limit(30);
  else if (view === 'history') q = q.neq('kind', 'blog').in('status', ['published', 'failed', 'rejected', 'expired', 'archived']).order('scheduled_for', { ascending: false }).limit(60);
  else if (view === 'today') {
    // আজ ও আগের যেসব পোস্ট এখনো দেখা দরকার (expired/archived এখানে ভিড় করবে না)
    q = q.neq('kind', 'blog').in('status', ['planned', 'needs_image', 'review', 'approved', 'publishing', 'needs_attention', 'missed']).lte('scheduled_for', new Date(now.getTime() + 20 * 3600_000).toISOString()).order('scheduled_for', { ascending: true }).limit(40);
  } else q = q.neq('kind', 'blog').in('status', ['planned', 'needs_image', 'review', 'approved']).gt('scheduled_for', new Date(now.getTime() + 20 * 3600_000).toISOString()).order('scheduled_for', { ascending: true }).limit(60);
  const { data, error } = await q;
  if (error) throw new Error('পোস্ট লোড ব্যর্থ: ' + error.message);
  return (data || []) as PostRow[];
}

export async function savePostCaptions(id: string, captions: Captions): Promise<Result> {
  await requireAdmin();
  if (!isValidUuid(id)) return { ok: false, message: 'আইডি সঠিক নয়' };
  const clean: Captions = {
    facebook: sanitizeInput(captions.facebook).slice(0, 6000),
    instagram: sanitizeInput(captions.instagram).slice(0, 2200),
    threads: sanitizeInput(captions.threads).slice(0, 500),
  };
  const { error } = await db().from(POSTS).update({ captions: clean, updated_at: new Date().toISOString() }).eq('id', id).in('status', ['planned', 'needs_image', 'review', 'approved']);
  return error ? { ok: false, message: error.message } : { ok: true, message: 'সেভ হয়েছে' };
}

export async function uploadPostImage(formData: FormData): Promise<Result> {
  await requireAdmin();
  try {
    const id = String(formData.get('id') || '');
    if (!isValidUuid(id)) return { ok: false, message: 'আইডি সঠিক নয়' };
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) return { ok: false, message: 'কোনো ফাইল পাওয়া যায়নি' };
    const v = await validateImageUpload(file, 4 * 1024 * 1024);
    if (!v.ok) return { ok: false, message: v.message || 'ছবি ঠিক নয়' };
    const jpeg = await toInstagramJpeg(file);
    const up = await uploadToR2(jpeg, 'staff', jpeg.type === 'image/jpeg' ? 'jpg' : v.ext!);
    if (!up.ok || !up.url) return { ok: false, message: up.message || 'আপলোড ব্যর্থ' };
    const { error } = await db().from(POSTS).update({ image_url: up.url, final_image_url: up.url, status: 'review', updated_at: new Date().toISOString() }).eq('id', id).in('status', ['needs_image', 'review', 'planned']);
    if (error) return { ok: false, message: error.message };
    return { ok: true, message: 'ছবি বসেছে, এবার অনুমোদন দিন' };
  } catch (e) {
    return fail(e);
  }
}

export async function approvePost(id: string, scheduledFor?: string, allowPast = false): Promise<Result> {
  await requireAdmin();
  if (!isValidUuid(id)) return { ok: false, message: 'আইডি সঠিক নয়' };
  const { data: row } = await db().from(POSTS).select('*').eq('id', id).maybeSingle();
  if (!row) return { ok: false, message: 'পোস্ট পাওয়া যায়নি' };
  const r = row as PostRow;
  const product = r.product_id ? await getProductFacts(r.product_id) : null;
  const hard = checkSocialCaptionsHard(r.captions || {}, {
    allowedPrices: product ? [product.price, product.old].filter((n) => n > 0) : [],
    hasWarranty: !!product?.warranty, kind: r.kind, ownsProduct: !!product,
  });
  const red = hard.find((n) => n.level === 'red');
  if (red) return { ok: false, message: `অনুমোদন আটকানো হয়েছে: ${red.text}` };
  const patch: Record<string, unknown> = { status: 'approved', error: null, attempts: 0, updated_at: new Date().toISOString() };
  const targetIso = scheduledFor || r.scheduled_for;
  const t = Date.parse(targetIso);
  if (!Number.isFinite(t)) return { ok: false, message: 'সময় সঠিক নয়' };
  if (!allowPast && t < Date.now() - 10 * 60_000) {
    return { ok: false, message: 'প্রকাশের সময়টি পার হয়ে গেছে — নতুন ভবিষ্যতের সময় বেছে অনুমোদন দিন' };
  }
  if (scheduledFor) patch.scheduled_for = new Date(t).toISOString();
  const { data, error } = await db().from(POSTS).update(patch).eq('id', id).in('status', ['review', 'needs_image', 'failed', 'missed', 'needs_attention']).select('id');
  if (error) return { ok: false, message: error.message };
  return data?.length ? { ok: true, message: 'অনুমোদিত। নির্ধারিত সময়ে নিজে প্রকাশ হবে' } : { ok: false, message: 'এই পোস্ট এখন অনুমোদনযোগ্য নয়' };
}

export async function rejectPost(id: string, reason: string): Promise<Result> {
  await requireAdmin();
  if (!isValidUuid(id)) return { ok: false, message: 'আইডি সঠিক নয়' };
  const { data: cur } = await db().from(POSTS).select('notes').eq('id', id).maybeSingle();
  const notes = [...(((cur?.notes as unknown[]) || []) as object[]), { level: 'reject', text: sanitizeInput(reason).slice(0, 240) || 'কারণ দেওয়া হয়নি' }];
  const { error } = await db().from(POSTS).update({ status: 'rejected', notes, updated_at: new Date().toISOString() }).eq('id', id);
  return error ? { ok: false, message: error.message } : { ok: true, message: 'বাতিল হয়েছে, পরের পোস্টে এই কারণটা মাথায় রাখা হবে' };
}

/** আবার লিখতে দেওয়া: keepImage=true হলে আপলোড করা ছবি ও বাতিলের নোট অক্ষত থাকে */
export async function redraftPost(id: string, keepImage = true): Promise<Result> {
  await requireAdmin();
  if (!isValidUuid(id)) return { ok: false, message: 'আইডি সঠিক নয়' };
  const patch: Record<string, unknown> = { status: 'planned', attempts: 0, error: null, locked_until: null, updated_at: new Date().toISOString() };
  if (!keepImage) { patch.image_url = null; patch.final_image_url = null; }
  const { error } = await db().from(POSTS).update(patch).eq('id', id).in('status', ['review', 'needs_image', 'failed', 'needs_attention', 'missed']);
  return error ? { ok: false, message: error.message } : { ok: true, message: 'আবার লেখার লাইনে দেওয়া হয়েছে' };
}

/** এখনই লেখা (লকসহ, যাতে ক্রনের সাথে ধাক্কা না লাগে) */
export async function redraftNow(id: string, keepImage = true): Promise<Result> {
  const r = await redraftPost(id, keepImage);
  if (!r.ok) return r;
  if (!(await claimPostRow(id, ['planned']))) return { ok: false, message: 'এই পোস্টটি এখন অন্য ধাপে লেখা হচ্ছে' };
  try {
    const { data } = await db().from(POSTS).select('*').eq('id', id).maybeSingle();
    if (!data) return { ok: false, message: 'পোস্ট পাওয়া যায়নি' };
    const step = await draftPost(data as PostRow, await getStaffConfig());
    return { ok: true, message: step.message };
  } catch (e) {
    await db().from(POSTS).update({ locked_until: null }).eq('id', id);
    return fail(e);
  }
}

export async function addPost(kind: PostKind, whenIso: string): Promise<Result> {
  await requireAdmin();
  if (!POST_KINDS.some((k) => k.id === kind)) return { ok: false, message: 'ধরন সঠিক নয়' };
  const t = Date.parse(whenIso);
  if (!Number.isFinite(t)) return { ok: false, message: 'সময় সঠিক নয়' };
  const { error } = await db().from(POSTS).insert({ kind, slot: null, scheduled_for: new Date(t).toISOString(), status: 'planned' });
  return error ? { ok: false, message: error.message } : { ok: true, message: 'নতুন পোস্ট লাইনে দেওয়া হয়েছে' };
}

// ───────── ব্লগ: অনুমোদন মানে ওয়েবসাইটে প্রকাশ ─────────
function blogBlocks(b: BlogDraft): GuideBlock[] {
  const L = (t: string) => ({ bn: t, en: t });
  const blocks: GuideBlock[] = [
    { id: 'hero-1', type: 'hero', title: L(b.title), subtitle: L(b.metaDescription || '') } as GuideBlock,
    { id: 'richtext-intro', type: 'richText', paragraphs: [L(b.intro)] } as GuideBlock,
    ...b.sections.map((s, i) => ({ id: `richtext-${i + 1}`, type: 'richText', heading: L(s.heading), paragraphs: s.paragraphs.map(L) }) as GuideBlock),
  ];
  if (b.faqs.length) blocks.push({ id: 'faq-1', type: 'faq', heading: L('সচরাচর প্রশ্ন'), items: b.faqs.map((f) => ({ question: L(f.q), answer: L(f.a) })) } as GuideBlock);
  if (b.sources.length) blocks.push({ id: 'richtext-sources', type: 'richText', heading: L('তথ্যসূত্র'), paragraphs: b.sources.map((s) => L(`${s.title} — ${s.url}`)) } as GuideBlock);
  return blocks;
}

export async function approveBlog(id: string, publish: boolean): Promise<Result & { url?: string }> {
  await requireAdmin();
  if (!isValidUuid(id)) return { ok: false, message: 'আইডি সঠিক নয়' };
  try {
    const { data } = await db().from(POSTS).select('*').eq('id', id).eq('kind', 'blog').maybeSingle();
    const row = data as PostRow | null;
    if (!row?.blog) return { ok: false, message: 'ব্লগ পাওয়া যায়নি' };
    const blog = row.blog;
    const [cfg, templates] = await Promise.all([getStaffConfig(), listGuideTemplates()]);
    const wantedKey = blog.templateKey || cfg.defaultBlogTemplateKey || 'pillar';
    const tpl = templates.find((t) => t.key === wantedKey && t.is_active) || templates.find((t) => t.scope === 'category' && t.is_active);
    const pageType = tpl?.key || 'pillar';
    const urlPrefix = tpl?.url_prefix ?? '';

    let pageId = blog.pageId;
    let pageSlug = blog.slug;
    if (!pageId) {
      let created = null as Awaited<ReturnType<typeof createGuidePage>> | null;
      for (let i = 0; i < 3 && !created?.ok; i++) {
        created = await createGuidePage({ page_type: pageType, slug: i ? `${blog.slug}-${i + 1}` : blog.slug, h1_bn: blog.title, h1_en: blog.title });
        if (!created.ok && !/স্লাগ/.test(created.message || '')) break;
      }
      if (!created?.ok || !created.page) return { ok: false, message: created?.message || 'গাইড পেজ তৈরি হয়নি' };
      pageId = created.page.id;
      pageSlug = created.page.slug;
    }
    const cleanMetaTitle = cutAtWordBoundary(blog.title, 60);
    const upd = await updateGuidePage({
      id: pageId,
      slug: pageSlug,
      meta_title_bn: cleanMetaTitle,
      meta_title_en: cleanMetaTitle,
      meta_description_bn: blog.metaDescription,
      meta_description_en: blog.metaDescription,
      h1_bn: blog.title,
      h1_en: blog.title,
      target_keywords: blog.keywords,
      blocks: blogBlocks(blog),
    });
    if (!upd.ok) return { ok: false, message: upd.message || 'পেজে লেখা বসেনি' };
    let live = false;
    if (publish) {
      const pub = await setGuidePagePublished(pageId, true);
      if (!pub.ok) return { ok: false, message: pub.message || 'প্রকাশ হয়নি, খসড়া হিসেবে সেভ আছে' };
      live = true;
    }
    const url = `${siteUrl()}${guidePageUrlPath(pageSlug, urlPrefix)}`;
    await db().from(POSTS).update({ status: live ? 'published' : 'approved', published_at: live ? new Date().toISOString() : null, blog: { ...blog, pageId, pageUrl: url, templateKey: pageType }, updated_at: new Date().toISOString() }).eq('id', id);
    revalidatePath('/ai-staff');
    return { ok: true, message: live ? 'ব্লগ ওয়েবসাইটে প্রকাশ হয়েছে' : 'গাইড পেজে খসড়া হিসেবে রাখা হয়েছে', url };
  } catch (e) {
    return fail(e);
  }
}

export async function rejectBlog(id: string, reason: string): Promise<Result> {
  await requireAdmin();
  if (!isValidUuid(id)) return { ok: false, message: 'আইডি সঠিক নয়' };
  const { data: cur } = await db().from(POSTS).select('notes').eq('id', id).eq('kind', 'blog').maybeSingle();
  const notes = [...(((cur?.notes as unknown[]) || []) as object[]), { level: 'reject', text: sanitizeInput(reason).slice(0, 240) || 'কারণ দেওয়া হয়নি' }];
  const { error } = await db().from(POSTS).update({ status: 'rejected', notes, updated_at: new Date().toISOString() }).eq('id', id).eq('kind', 'blog');
  return error ? { ok: false, message: error.message } : { ok: true, message: 'ব্লগ খসড়া বাতিল করা হয়েছে' };
}

// ───────── রিপোর্ট ও অডিট ─────────
export async function listReports(kind: string): Promise<ReportRow[]> {
  await requireAdmin();
  let q = db().from(REPORTS).select('*').order('created_at', { ascending: false }).limit(40);
  if (kind !== 'all') q = q.eq('kind', kind);
  const { data, error } = await q;
  if (error) throw new Error('রিপোর্ট লোড ব্যর্থ: ' + error.message);
  return (data || []) as ReportRow[];
}

export async function applyProposal(reportId: string, index: number): Promise<Result> {
  await requireAdmin();
  if (!isValidUuid(reportId)) return { ok: false, message: 'আইডি সঠিক নয়' };
  try {
    const { data } = await db().from(REPORTS).select('*').eq('id', reportId).eq('kind', 'audit').maybeSingle();
    const proposals = ((data?.data as { proposals?: AuditProposal[] })?.proposals || []) as AuditProposal[];
    const p = proposals[index];
    if (!data || !p) return { ok: false, message: 'প্রস্তাব পাওয়া যায়নি' };
    if (!p.applicable || !(APPLY_FIELDS as readonly string[]).includes(p.field)) return { ok: false, message: p.auditorNote || 'এটা নিজে এডিট করুন' };
    if (p.expiresAt && Date.parse(p.expiresAt) < Date.now()) return { ok: false, message: 'প্রস্তাবটির মেয়াদ (৭ দিন) শেষ — নতুন অডিটের অপেক্ষা করুন' };
    const pid = Number(data.product_id);
    if (!isValidPositiveIntId(pid)) return { ok: false, message: 'প্রোডাক্ট আইডি সঠিক নয়' };
    const { data: live } = await db().from('custom_products').select(p.field).eq('id', pid).maybeSingle();
    const currentVal = String((live as Record<string, unknown> | null)?.[p.field] ?? '');
    if (p.baseHash && computeFieldHash(currentVal) !== p.baseHash) {
      return { ok: false, message: 'এই প্রোডাক্টের লেখা এর মধ্যে হাতে বদলানো হয়েছে — ওভাররাইট করা হয়নি' };
    }
    const { error } = await db().from('custom_products').update({ [p.field]: sanitizeInput(p.proposed) }).eq('id', pid);
    if (error) return { ok: false, message: error.message };
    proposals[index] = { ...p, applicable: false, backup: currentVal, appliedAt: new Date().toISOString() };
    const allDone = proposals.every((x) => !x.applicable);
    await db().from(REPORTS).update({ data: { proposals }, status: allDone ? 'applied' : 'new' }).eq('id', reportId);
    invalidateProductsData();
    after(async () => { await revalidateVangcurCatalog({ productId: pid, changeType: 'content' }); });
    return { ok: true, message: 'বসেছে। লাইভ সাইটে দেখাতে "প্রকাশ করুন" চাপুন' };
  } catch (e) {
    return fail(e);
  }
}

export async function revertProposal(reportId: string, index: number): Promise<Result> {
  await requireAdmin();
  if (!isValidUuid(reportId)) return { ok: false, message: 'আইডি সঠিক নয়' };
  try {
    const { data } = await db().from(REPORTS).select('*').eq('id', reportId).eq('kind', 'audit').maybeSingle();
    const proposals = ((data?.data as { proposals?: AuditProposal[] })?.proposals || []) as AuditProposal[];
    const p = proposals[index];
    if (!data || !p || !p.appliedAt || p.backup === undefined) return { ok: false, message: 'ফেরত নেওয়ার মতো ব্যাকআপ নেই' };
    const pid = Number(data.product_id);
    if (!isValidPositiveIntId(pid)) return { ok: false, message: 'প্রোডাক্ট আইডি সঠিক নয়' };
    const { error } = await db().from('custom_products').update({ [p.field]: p.backup }).eq('id', pid);
    if (error) return { ok: false, message: error.message };
    proposals[index] = { ...p, applicable: true, appliedAt: null, baseHash: computeFieldHash(String(p.backup ?? '')) };
    await db().from(REPORTS).update({ data: { proposals }, status: 'new' }).eq('id', reportId);
    invalidateProductsData();
    after(async () => { await revalidateVangcurCatalog({ productId: pid, changeType: 'content' }); });
    return { ok: true, message: 'আগের লেখা ফিরে এসেছে' };
  } catch (e) {
    return fail(e);
  }
}

export async function refreshThreadsTokenNow(): Promise<Result> {
  await requireAdmin();
  return refreshThreadsTokenIfNeeded(true);
}

export async function setReportStatus(id: string, status: 'new' | 'dismissed'): Promise<Result> {
  await requireAdmin();
  if (!isValidUuid(id)) return { ok: false, message: 'আইডি সঠিক নয়' };
  const { error } = await db().from(REPORTS).update({ status }).eq('id', id);
  return error ? { ok: false, message: error.message } : { ok: true, message: 'ঠিক আছে' };
}

// ───────── সেটিংস ও চালানো ─────────
export async function saveConfig(patch: Partial<StaffConfig>): Promise<Result & { config?: StaffConfig }> {
  await requireAdmin();
  try {
    const config = await saveStaffConfig(patch);
    return { ok: true, message: 'সেভ হয়েছে', config };
  } catch (e) {
    return fail(e);
  }
}

export async function runStaffNow(): Promise<Result> {
  await requireAdmin();
  try {
    const step = await runStaffStep({ force: true });
    return { ok: step.state !== 'error', message: step.message };
  } catch (e) {
    return fail(e);
  }
}

export async function checkPlatform(p: keyof PlatformStatus): Promise<Result> {
  await requireAdmin();
  try {
    return { ok: true, message: await testPlatform(p) };
  } catch (e) {
    return fail(e);
  }
}
