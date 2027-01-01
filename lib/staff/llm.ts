// AI কর্মীর মডেল-স্তর: আগের Uddoog লেখকের একই Gemini Key ও একই বিরতির তালিকা ব্যবহার করে,
// তাই কোটা একসাথেই গোনা হয়, আর কোনো Key-র সীমা শেষ হলে দুই দিকেই সেটা বাদ যায়।
import { createServiceRoleClient } from '@/lib/supabase/server';
import { getUddoogSetting } from '@/lib/uddoogSync';
import { getAiConfig } from '@/lib/aiContent/pipeline';
import {
  ProviderError,
  auditorJson,
  geminiJson,
  getAuditors,
  getGeminiKeys,
  listGeminiModels,
  pickModels,
  type GeminiImagePart,
} from '@/lib/aiContent/providers';
import { getStaffConfig } from './config';

type PauseEntry = { until: string; kind: 'minute' | 'day' | 'error'; error?: string };
type PauseMap = Record<string, PauseEntry>;
const KEY_PAUSES = 'ai_key_pauses';
const AUDITOR_PAUSES = 'ai_auditor_pauses';

export class StaffPaused extends Error {
  constructor(message: string, public until: string | null = null, public daily = false) {
    super(message);
    this.name = 'StaffPaused';
  }
}

async function loadPauses(store: string): Promise<PauseMap> {
  const raw = await getUddoogSetting<PauseMap>(store, {});
  const now = Date.now();
  const out: PauseMap = {};
  for (const [id, p] of Object.entries(raw || {})) if (p?.until && Date.parse(p.until) > now) out[id] = p;
  return out;
}

async function pause(store: string, id: string, kind: PauseEntry['kind'], waitMs: number, error?: string): Promise<void> {
  const entry = { until: new Date(Date.now() + waitMs).toISOString(), kind, ...(error ? { error: error.slice(0, 140) } : {}) };
  await createServiceRoleClient().rpc('uddoog_set_pause', { p_store: store, p_id: id, p_entry: entry });
}

/** Google-এর দিনের সীমা রিসেট হয় প্যাসিফিক সময় মাঝরাতে */
function msToPacificMidnight(): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(new Date()).split(':').map(Number);
  return (24 * 60 - ((h % 24) * 60 + m)) * 60_000;
}

export interface AiResult {
  json: Record<string, unknown>;
  model: string;
}

export type Role = 'manager' | 'writer';

async function modelsFor(role: Role, keys: { key: string }[]): Promise<string[]> {
  const [staff, ai] = await Promise.all([getStaffConfig(), getAiConfig()]);
  const preferred = (role === 'manager' ? staff.managerModel : staff.writerModel).trim();
  for (const k of keys) {
    try {
      const list = await listGeminiModels(k.key, true);
      const picked = pickModels(list, preferred || ai.model1, ai.model2);
      if (picked.length) return picked;
    } catch {
      // পরের Key দিয়ে মডেল তালিকা নেওয়া হবে
    }
  }
  return preferred ? [preferred] : [];
}

/**
 * Gemini-কে একটা কাজ দেয়। Key ও মডেল ঘুরিয়ে চেষ্টা করে।
 * সব Key-র সীমা শেষ হলে StaffPaused ছোড়ে (কাজ জমা থাকে, পরে নিজে চলে)।
 */
export async function staffAI(
  role: Role,
  system: string,
  user: string,
  opts: { timeoutMs?: number; images?: GeminiImagePart[] } = {},
): Promise<AiResult> {
  const allKeys = getGeminiKeys();
  if (!allKeys.length) throw new Error('GEMINI_API_KEY সেট করা নেই');
  const pauses = await loadPauses(KEY_PAUSES);
  const free = allKeys.filter((k) => !pauses[k.id]);
  if (!free.length) {
    const earliest = Object.values(pauses).map((p) => p.until).sort()[0] ?? null;
    throw new StaffPaused('সব Gemini Key আপাতত বিরতিতে আছে', earliest, Object.values(pauses).every((p) => p.kind === 'day'));
  }
  const models = await modelsFor(role, free);
  if (!models.length) throw new Error('Gemini মডেল পাওয়া যায়নি');

  const deadline = Date.now() + (opts.timeoutMs ?? 100_000);
  let lastError = '';
  for (const k of free) {
    const limits: ProviderError[] = [];
    let fatal = false;
    for (const model of models) {
      const left = deadline - Date.now();
      if (left < 8000) throw new Error('সময় শেষ: ' + (lastError || 'AI উত্তর দিতে দেরি করছে'));
      try {
        const json = await geminiJson(model, system, user, Math.min(left, 90_000), k.key, opts.images?.length ? opts.images : undefined);
        return { json, model };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        lastError = `[${k.label}] ${msg}`;
        if (e instanceof ProviderError && e.status === 429) limits.push(e);
        else if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) {
          await pause(KEY_PAUSES, k.id, 'error', 15 * 60_000, msg);
          fatal = true;
          break;
        }
      }
    }
    if (!fatal && limits.length === models.length) {
      const daily = limits.every((l) => l.daily);
      const waits = limits.filter((l) => !l.daily).map((l) => l.retryMs || 90_000);
      const wait = daily ? msToPacificMidnight() : Math.min(Math.max(30_000, Math.min(...waits)), 10 * 60_000);
      await pause(KEY_PAUSES, k.id, daily ? 'day' : 'minute', wait, lastError);
    }
  }
  const after = await loadPauses(KEY_PAUSES);
  if (!allKeys.some((k) => !after[k.id])) {
    const earliest = Object.values(after).map((p) => p.until).sort()[0] ?? null;
    throw new StaffPaused('Gemini-র সীমা শেষ', earliest, Object.values(after).every((p) => p.kind === 'day'));
  }
  throw new Error(lastError || 'Gemini উত্তর দেয়নি');
}

/** GPT-OSS অডিটর পুল থেকে একজনকে দিয়ে যাচাই করায়। কেউ না পারলে null (যাচাই হয়নি) */
export async function auditJson(system: string, user: string): Promise<{ json: Record<string, unknown>; by: string } | null> {
  const auditors = getAuditors();
  if (!auditors.length) return null;
  const pauses = await loadPauses(AUDITOR_PAUSES);
  for (const a of auditors) {
    if (pauses[a.id]) continue;
    try {
      const json = await auditorJson(a, system, user, 40_000);
      return { json, by: a.label };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof ProviderError && e.status === 429) {
        await pause(AUDITOR_PAUSES, a.id, e.daily ? 'day' : 'minute', e.daily ? 3 * 3_600_000 : Math.max(30_000, e.retryMs || 60_000), msg);
      } else {
        await pause(AUDITOR_PAUSES, a.id, 'error', 10 * 60_000, msg);
      }
    }
  }
  return null;
}

export const asStr = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const asStrArr = (v: unknown, maxItems = 20, maxLen = 400): string[] =>
  Array.isArray(v) ? v.map((x) => asStr(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];
