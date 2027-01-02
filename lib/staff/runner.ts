// AI কর্মীর ধাপ-চালক। প্রতি ৫ মিনিটে একবার ডাকা হয়, প্রতিবার একটামাত্র কাজ করে।
// অগ্রাধিকার: ১) লক ও মেয়াদোত্তীর্ণ পরিষ্কার  ২) অনুমোদিত পোস্ট প্রকাশ  ৩) প্রোডাক্টের কাজ লাইনে থাকলে থামা  ৪) বাকি কাজ।
import { StaffPaused } from './llm';
import { acquireStaffLock, daysAgo, dhakaHour, dhakaWeekday, getStaffConfig, getStaffState, patchStaffState, releaseStaffLock } from './config';
import { gscConfigured } from './gsc';
import { draftNextPost, expireStalePosts, planDays } from './posts';
import { publishNextDue } from './publish';
import { auditsToday, blogsThisWeek, isProductQueueBusy, runAudit, runBlog, runBrief, runCompetitor, runSeo, runWatch, runWeekly } from './reports';
import { refreshThreadsTokenIfNeeded } from './tokens';
import type { StaffState, StaffStep } from './types';

type RetryTask = keyof NonNullable<StaffState['retryAfter']>;

async function record(step: StaffStep): Promise<StaffStep> {
  await patchStaffState({ lastTick: { at: new Date().toISOString(), state: step.state, message: step.message } });
  return step;
}

function canRetry(state: StaffState, key: RetryTask): boolean {
  const r = state.retryAfter?.[key];
  if (!r) return true;
  return Date.now() >= Date.parse(r.at);
}

async function runScheduled(state: StaffState, key: RetryTask, fn: () => Promise<StaffStep>): Promise<StaffStep> {
  try {
    const step = await fn();
    if (step.state === 'worked' || step.state === 'idle') {
      await patchStaffState({ lastRun: { [key]: new Date().toISOString() }, retryAfter: { [key]: undefined } });
    }
    return step;
  } catch (e) {
    if (e instanceof StaffPaused) throw e;
    const prev = state.retryAfter?.[key];
    const count = (prev?.count || 0) + 1;
    const waitMin = Math.min(20 * count, 180);
    const msg = e instanceof Error ? e.message.slice(0, 160) : 'ত্রুটি';
    await patchStaffState({ retryAfter: { [key]: { at: new Date(Date.now() + waitMin * 60_000).toISOString(), count, error: msg } } });
    return { state: 'error', message: `${key}: ${msg} (${waitMin} মি. পর আবার চেষ্টা)` };
  }
}

export async function runStaffStep(opts: { force?: boolean } = {}): Promise<StaffStep> {
  const cfg = await getStaffConfig();
  if (!cfg.enabled && !opts.force) return { state: 'off', message: 'AI কর্মী বন্ধ আছে' };
  const lock = await acquireStaffLock('staff_runner', 240);
  if (!lock.acquired) return { state: 'busy', message: 'AI কর্মীর আরেকটি ধাপ এখন চলছে' };

  try {
    const state = await getStaffState();
    const run = state.lastRun;
    if (daysAgo(run.expire) > 0.04) {
      await expireStalePosts(cfg).catch(() => 0);
      await patchStaffState({ lastRun: { expire: new Date().toISOString() } });
    }
    if (daysAgo(run.tokenRefresh) > 0.95) {
      await refreshThreadsTokenIfNeeded().catch(() => null);
      await patchStaffState({ lastRun: { tokenRefresh: new Date().toISOString() } });
    }

    // ১) অনুমোদিত পোস্টের সময় হলে প্রকাশ (এটা ভারী AI কাজ নয়, প্রোডাক্টের কাজের সময়ও চলে)
    const pub = await publishNextDue(cfg);
    if (pub) return record(pub);

    // ২) প্রোডাক্টের কাজ আগে
    if (cfg.yieldToProducts && (await isProductQueueBusy())) {
      return record({ state: 'busy', message: 'প্রোডাক্টের কাজ চলছে, তাই AI কর্মী অপেক্ষায়' });
    }

    // ৩) ক্যালেন্ডার ও পোস্টের খসড়া
    if (cfg.tasks.posts && daysAgo(run.plan) > 0.1) {
      await planDays(cfg);
      await patchStaffState({ lastRun: { plan: new Date().toISOString() } });
    }
    if (cfg.tasks.posts) {
      const draft = await draftNextPost(cfg);
      if (draft && draft.state !== 'idle') return record(draft);
    }

    const hour = dhakaHour();

    // ৪) দৈনিক কাজ (সফল হলেই lastRun বসে; ব্যর্থ হলে ব্যাকঅফ রিট্রাই)
    if (cfg.tasks.brief && hour >= 6 && daysAgo(run.brief) > 0.8 && canRetry(state, 'brief')) {
      return record(await runScheduled(state, 'brief', runBrief));
    }
    if (cfg.tasks.watch && hour >= 3 && daysAgo(run.watch) > 0.95 && canRetry(state, 'watch')) {
      return record(await runScheduled(state, 'watch', runWatch));
    }
    if (cfg.tasks.audit && cfg.auditPerDay > 0 && (await auditsToday()) < cfg.auditPerDay) {
      const r = await runAudit();
      if (r) return record(r);
    }

    // ৫) ব্লগ (সপ্তাহে ঠিক করা সংখ্যা, দুই ব্লগের মাঝে অন্তত ১ দিন)
    if (cfg.tasks.blog && cfg.blogPerWeek > 0 && canRetry(state, 'blog')) {
      const { week, lastAt } = await blogsThisWeek();
      if (week < cfg.blogPerWeek && daysAgo(lastAt) >= 1) {
        return record(await runScheduled(state, 'blog', () => runBlog(cfg)));
      }
    }

    // ৬) সাপ্তাহিক কাজ
    if (cfg.tasks.competitor && cfg.competitors.length && daysAgo(run.competitor) >= 7 && canRetry(state, 'competitor')) {
      return record(await runScheduled(state, 'competitor', () => runCompetitor(cfg)));
    }
    if (cfg.tasks.seo && gscConfigured() && daysAgo(run.seo) >= 7 && canRetry(state, 'seo')) {
      return record(await runScheduled(state, 'seo', runSeo));
    }
    if (cfg.tasks.weekly && daysAgo(run.weekly) >= 7 && dhakaWeekday() === 5 && canRetry(state, 'weekly')) {
      return record(await runScheduled(state, 'weekly', runWeekly));
    }
    return record({ state: 'idle', message: 'আপাতত কোনো কাজ বাকি নেই' });
  } catch (e) {
    if (e instanceof StaffPaused) {
      await patchStaffState({ lastPaused: e.until });
      return record({ state: 'paused', message: e.daily ? 'আজকের AI সীমা শেষ, পরে নিজে চলবে' : 'AI-র মিনিটের সীমা, একটু পরে চলবে' });
    }
    return record({ state: 'error', message: e instanceof Error ? e.message.slice(0, 200) : 'অজানা ত্রুটি' });
  } finally {
    await releaseStaffLock(lock);
  }
}
