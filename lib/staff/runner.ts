// AI কর্মীর ধাপ-চালক। প্রতি ৫ মিনিটে একবার ডাকা হয়, প্রতিবার একটামাত্র কাজ করে।
// অগ্রাধিকার: ১) অনুমোদিত পোস্ট প্রকাশ  ২) প্রোডাক্টের কাজ লাইনে থাকলে থামা  ৩) বাকি কাজ।
import { StaffPaused } from './llm';
import { daysAgo, dhakaHour, dhakaWeekday, getStaffConfig, getStaffState, patchStaffState } from './config';
import { gscConfigured } from './gsc';
import { draftNextPost, planDays } from './posts';
import { publishNextDue } from './publish';
import { auditsToday, blogsThisWeek, isProductQueueBusy, runAudit, runBlog, runBrief, runCompetitor, runSeo, runWatch, runWeekly } from './reports';
import type { StaffStep } from './types';

async function record(step: StaffStep): Promise<StaffStep> {
  await patchStaffState({ lastTick: { at: new Date().toISOString(), state: step.state, message: step.message } });
  return step;
}

export async function runStaffStep(opts: { force?: boolean } = {}): Promise<StaffStep> {
  const cfg = await getStaffConfig();
  if (!cfg.enabled && !opts.force) return { state: 'off', message: 'AI কর্মী বন্ধ আছে' };

  try {
    // ১) অনুমোদিত পোস্টের সময় হলে প্রকাশ (এটা ভারী AI কাজ নয়, তাই প্রোডাক্টের কাজের সময়ও চলে)
    const pub = await publishNextDue(cfg);
    if (pub) return record(pub);

    // ২) প্রোডাক্টের কাজ আগে
    if (cfg.yieldToProducts && (await isProductQueueBusy())) {
      return record({ state: 'busy', message: 'প্রোডাক্টের কাজ চলছে, তাই AI কর্মী অপেক্ষায়' });
    }

    const state = await getStaffState();
    const run = state.lastRun;
    const mark = (k: keyof typeof run) => patchStaffState({ lastRun: { [k]: new Date().toISOString() } });

    // ৩) ক্যালেন্ডার (দিনে কয়েকবার দেখলেই হয়)
    if (daysAgo(run.plan) > 0.1) {
      await planDays(cfg);
      await mark('plan');
    }

    // ৪) পোস্টের খসড়া (সবচেয়ে জরুরি, প্রকাশের সময়ের কাছাকাছিগুলো আগে)
    const draft = await draftNextPost(cfg);
    if (draft) return record(draft);

    const hour = dhakaHour();

    // ৫) দৈনিক কাজ
    if (hour >= 6 && daysAgo(run.brief) > 0.8) {
      const r = await runBrief();
      await mark('brief');
      return record(r);
    }
    if (hour >= 3 && daysAgo(run.watch) > 0.95) {
      const r = await runWatch();
      await mark('watch');
      return record(r);
    }
    if (cfg.auditPerDay > 0 && (await auditsToday()) < cfg.auditPerDay) {
      const r = await runAudit();
      if (r) return record(r);
    }

    // ৬) ব্লগ (সপ্তাহে ঠিক করা সংখ্যা, দুই ব্লগের মাঝে অন্তত ১ দিন)
    if (cfg.blogPerWeek > 0) {
      const { week, lastAt } = await blogsThisWeek();
      if (week < cfg.blogPerWeek && daysAgo(lastAt) >= 1 && daysAgo(run.blog) > 0.2) {
        await mark('blog'); // ব্যর্থ হলেও ঘনঘন চেষ্টা নয়
        return record(await runBlog(cfg));
      }
    }

    // ৭) সাপ্তাহিক কাজ
    if (cfg.competitors.length && daysAgo(run.competitor) >= 7) {
      await mark('competitor');
      return record(await runCompetitor(cfg));
    }
    if (gscConfigured() && daysAgo(run.seo) >= 7) {
      await mark('seo');
      return record(await runSeo());
    }
    if (daysAgo(run.weekly) >= 7 && dhakaWeekday() === 5) {
      await mark('weekly');
      return record(await runWeekly());
    }
    return record({ state: 'idle', message: 'আপাতত কোনো কাজ বাকি নেই' });
  } catch (e) {
    if (e instanceof StaffPaused) {
      await patchStaffState({ lastPaused: e.until });
      return record({ state: 'paused', message: e.daily ? 'আজকের AI সীমা শেষ, পরে নিজে চলবে' : 'AI-র মিনিটের সীমা, একটু পরে চলবে' });
    }
    return record({ state: 'error', message: e instanceof Error ? e.message.slice(0, 200) : 'অজানা ত্রুটি' });
  }
}
