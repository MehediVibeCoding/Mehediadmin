// পান্ডার ০-AI রিড-অনলি মনিটর: ডাটাবেজ, অর্ডার, বিকাশ হার্টবিট, AI কী ও টোকেন পরীক্ষা।
import { createServiceRoleClient } from '@/lib/supabase/server';
import { getKeyStatuses } from '@/lib/aiContent/pipeline';
import { getTokenHealthList } from '@/lib/staff/tokens';
import { getUpcomingBdEvents } from '@/lib/rules/bdCalendar';
import type { PandaAlert, PandaSnapshot } from './types';

const DHAKA_MS = 6 * 3600_000;

// ফ্রি ডাটাবেজে চাপ কমাতে ৬০ সেকেন্ডের মধ্যে আবার চাইলে আগের হিসাবই দেওয়া হয়
let cache: { at: number; snap: PandaSnapshot } | null = null;

export async function collectPandaSnapshot(): Promise<PandaSnapshot> {
  if (cache && Date.now() - cache.at < 60_000) return cache.snap;
  const snap = await readSnapshot();
  if (snap.dbOk) cache = { at: Date.now(), snap };
  return snap;
}

async function readSnapshot(): Promise<PandaSnapshot> {
  const t0 = Date.now();
  const db = createServiceRoleClient();
  const since7d = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const stuckCut = new Date(Date.now() - 2 * 3600_000).toISOString();

  let dbOk = true;
  const [pendRes, unvRes, bk7Res, bkAllRes, bkLastRes, qRes, revRes, lowRes, outRes, postRes, stuckRes, syncRes, keys, tokens] = await Promise.all([
    db.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    db.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'pending').or('payment_verified.is.null,payment_verified.eq.false'),
    db.from('bkash_inbox').select('id', { count: 'exact', head: true }).eq('is_used', false).gte('created_at', since7d),
    db.from('bkash_inbox').select('id', { count: 'exact', head: true }).eq('is_used', false),
    db.from('bkash_inbox').select('created_at').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('product_questions').select('id').order('created_at', { ascending: false }).limit(200),
    db.from('product_reviews').select('id', { count: 'exact', head: true }).eq('is_approved', false).eq('is_rejected', false),
    db.from('custom_products').select('id', { count: 'exact', head: true }).eq('is_hidden', false).gt('stock', 0).lte('stock', 5),
    db.from('custom_products').select('id', { count: 'exact', head: true }).eq('is_hidden', false).lte('stock', 0),
    db.from('ai_staff_posts').select('status').in('status', ['needs_image', 'review', 'missed', 'needs_attention']).limit(300),
    db.from('uddoog_ai_jobs').select('product_id', { count: 'exact', head: true }).in('status', ['queued', 'written']).lt('updated_at', stuckCut),
    db.from('admin_sync_status').select('key, ok, message').in('key', ['catalog', 'catalog_pending']),
    getKeyStatuses().catch(() => []),
    getTokenHealthList().catch(() => []),
  ]);
  if (pendRes.error) dbOk = false;
  const dbMs = Date.now() - t0;

  const qIds = (qRes.data || []).map((x) => Number(x.id)).filter(Boolean);
  let unansweredQuestions = 0;
  if (qIds.length) {
    const { data: ans } = await db.from('product_question_answers').select('question_id').in('question_id', qIds);
    const set = new Set((ans || []).map((a) => Number(a.question_id)));
    unansweredQuestions = qIds.filter((id) => !set.has(id)).length;
  }

  const posts = postRes.data || [];
  const missedPosts = posts.filter((x) => x.status === 'missed').length;
  const attentionPosts = posts.filter((x) => x.status === 'needs_attention').length;
  const pendingPosts = posts.filter((x) => x.status === 'needs_image' || x.status === 'review').length;

  const bkLastIso = bkLastRes.data?.created_at as string | undefined;
  const bkashQuietHours = bkLastIso ? Math.floor((Date.now() - Date.parse(bkLastIso)) / 3600_000) : null;
  const dhakaHour = new Date(Date.now() + DHAKA_MS).getUTCHours();

  const syncRows = (syncRes.data || []) as { key: string; ok: boolean; message: string | null }[];
  const catSync = syncRows.find((r) => r.key === 'catalog');
  const pendSync = syncRows.find((r) => r.key === 'catalog_pending');
  const pendingCatalogSync = pendSync ? Math.max(0, parseInt(String(pendSync.message || '0'), 10) || 0) : 0;
  const catalogSyncFailed = catSync ? !catSync.ok : false;

  const pausedKeys = keys.filter((k) => k.state !== 'ok').length;
  const warnTok = tokens.find((t) => t.status === 'expired' || t.status === 'expiring');
  const tokenWarn = warnTok ? `${warnTok.provider}: ${warnTok.status === 'expired' ? 'মেয়াদ শেষ' : `${warnTok.daysLeft} দিন বাকি`}` : null;
  const ev = getUpcomingBdEvents(Date.now(), 5)[0];
  const upcomingEvent = ev ? `${ev.event.name} (${ev.daysAway === 0 ? 'আজ' : `${ev.daysAway} দিন পর`})` : null;

  const alerts: PandaAlert[] = [];
  if (!dbOk) alerts.push({ id: 'db', level: 'red', title: 'ডাটাবেজে সমস্যা!', detail: 'অর্ডার টেবিল পড়া যাচ্ছে না', href: '/', cta: 'দেখুন' });
  if (catalogSyncFailed) alerts.push({ id: 'sync', level: 'red', title: 'লাইভ সাইট সিঙ্ক আটকেছে', detail: 'ব্যানার থেকে আবার প্রকাশ করুন', href: '/products', cta: 'প্রকাশ' });
  if (attentionPosts > 0) alerts.push({ id: 'att', level: 'red', title: `${attentionPosts}টা পোস্ট হোল্ডে আছে`, detail: 'স্টক/দাম বদলে গেছে', href: '/ai-staff', cta: 'দেখুন' });
  if (tokenWarn) alerts.push({ id: 'tok', level: 'red', title: 'টোকেন সতর্কতা', detail: tokenWarn, href: '/ai-staff', cta: 'সেটিংস' });
  if (unansweredQuestions > 0) alerts.push({ id: 'qna', level: 'amber', title: `${unansweredQuestions}টা নতুন প্রশ্ন`, detail: 'কাস্টমার উত্তরের অপেক্ষায়', href: '/reviews-qa', cta: 'উত্তর' });
  if ((revRes.count || 0) > 0) alerts.push({ id: 'rev', level: 'amber', title: `${revRes.count}টা রিভিউ বাকি`, detail: 'অনুমোদন বা বাতিল করুন', href: '/reviews-qa', cta: 'দেখুন' });
  if ((pendRes.count || 0) > 0) alerts.push({ id: 'ord', level: 'amber', title: `${pendRes.count}টা পেন্ডিং অর্ডার`, detail: `যাচাই বাকি ${unvRes.count || 0}টা`, href: '/orders?status=pending', cta: 'অর্ডার' });
  if (bkashQuietHours !== null && bkashQuietHours >= 6 && dhakaHour >= 9 && dhakaHour <= 23) {
    alerts.push({ id: 'bk', level: 'amber', title: `${bkashQuietHours} ঘণ্টা বিকাশ SMS আসেনি`, detail: 'SMS ফরোয়ার্ডার ফোন চালু আছে তো?', href: '/bkash-transactions', cta: 'চেক' });
  }
  if (missedPosts > 0) alerts.push({ id: 'miss', level: 'amber', title: `${missedPosts}টা পোস্ট মিস হয়েছে`, detail: 'নতুন সময় সেট করতে পারেন', href: '/ai-staff', cta: 'পোস্ট' });
  if ((stuckRes.count || 0) > 0) alerts.push({ id: 'stk', level: 'amber', title: `${stuckRes.count}টা AI জব আটকে আছে`, detail: '২ ঘণ্টার বেশি ধরে নড়েনি', href: '/uddoog', cta: 'দেখুন' });
  if ((outRes.count || 0) > 0) alerts.push({ id: 'out', level: 'sky', title: `${outRes.count}টা প্রোডাক্ট স্টক শেষ`, detail: `আরও ${lowRes.count || 0}টা কম স্টক`, href: '/products', cta: 'স্টক' });

  return {
    checkedAt: new Date().toISOString(), dbOk, dbMs,
    pendingOrders: pendRes.count || 0, unverifiedAdvance: unvRes.count || 0,
    unusedBkash7d: bk7Res.count || 0, unusedBkashAll: bkAllRes.count || 0, bkashQuietHours,
    unansweredQuestions, pendingReviews: revRes.count || 0,
    lowStock: lowRes.count || 0, outOfStock: outRes.count || 0,
    missedPosts, attentionPosts, pendingPosts, stuckAiJobs: stuckRes.count || 0,
    pendingCatalogSync, catalogSyncFailed,
    pausedKeys, tokenWarn, upcomingEvent, alerts,
  };
}
