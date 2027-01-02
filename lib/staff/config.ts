import { createHash } from 'crypto';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { isSafeExternalUrl } from '@/lib/rules/validators';
import { getUddoogSetting, setUddoogSetting } from '@/lib/uddoogSync';
import { DEFAULT_CONFIG, type Slot, type StaffConfig, type StaffState } from './types';

const CONFIG_KEY = 'staff_config';
const STATE_KEY = 'staff_state';
const LOCK_TABLE = 'ai_staff_locks';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** DB-র মান যেমনই থাকুক, ব্যবহারযোগ্য আকারে আনে */
export function normalizeConfig(raw: Partial<StaffConfig> | null | undefined): StaffConfig {
  const c = { ...DEFAULT_CONFIG, ...(raw || {}) } as StaffConfig;
  const slots: Slot[] = Array.isArray(raw?.slots) && raw!.slots!.length ? raw!.slots! : DEFAULT_CONFIG.slots;
  c.slots = slots
    .filter((s) => s && TIME_RE.test(String(s.time)))
    .slice(0, 8)
    .map((s, i) => ({
      id: String(s.id || `s${i + 1}`).slice(0, 12),
      time: s.time,
      kind: s.kind,
      on: s.on !== false,
    }));
  c.platforms = { ...DEFAULT_CONFIG.platforms, ...(raw?.platforms || {}) };
  c.competitors = Array.isArray(raw?.competitors)
    ? Array.from(new Set(raw!.competitors!.map((u) => String(u).trim()).filter((u) => isSafeExternalUrl(u)))).slice(0, 10)
    : [];
  c.blogPerWeek = clampInt(raw?.blogPerWeek, 0, 7, 2);
  c.defaultBlogTemplateKey = String(raw?.defaultBlogTemplateKey ?? DEFAULT_CONFIG.defaultBlogTemplateKey).trim().slice(0, 60);
  c.auditPerDay = clampInt(raw?.auditPerDay, 0, 30, 6);
  c.extraRules = String(raw?.extraRules || '').slice(0, 1500);
  c.brandName = String(raw?.brandName || DEFAULT_CONFIG.brandName).trim().slice(0, 30) || DEFAULT_CONFIG.brandName;
  c.managerModel = String(raw?.managerModel || '').trim().slice(0, 80);
  c.writerModel = String(raw?.writerModel || '').trim().slice(0, 80);
  c.tasks = { ...DEFAULT_CONFIG.tasks, ...(raw?.tasks || {}) };
  c.ttl = {
    plannedExpireHours: clampInt(raw?.ttl?.plannedExpireHours, 1, 24, DEFAULT_CONFIG.ttl.plannedExpireHours),
    reviewExpireHours: clampInt(raw?.ttl?.reviewExpireHours, 6, 168, DEFAULT_CONFIG.ttl.reviewExpireHours),
    publishGraceHours: clampInt(raw?.ttl?.publishGraceHours, 1, 12, DEFAULT_CONFIG.ttl.publishGraceHours),
    minSpacingMinutes: clampInt(raw?.ttl?.minSpacingMinutes, 15, 720, DEFAULT_CONFIG.ttl.minSpacingMinutes),
    maxDraftBacklog: clampInt(raw?.ttl?.maxDraftBacklog, 1, 20, DEFAULT_CONFIG.ttl.maxDraftBacklog),
  };
  c.pricingFloor = {
    minMarginTk: clampInt(raw?.pricingFloor?.minMarginTk, 0, 50000, DEFAULT_CONFIG.pricingFloor.minMarginTk),
    minMarginPct: clampInt(raw?.pricingFloor?.minMarginPct, 0, 80, DEFAULT_CONFIG.pricingFloor.minMarginPct),
  };
  return c;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export async function getStaffConfig(): Promise<StaffConfig> {
  return normalizeConfig(await getUddoogSetting<Partial<StaffConfig>>(CONFIG_KEY, {}));
}

export async function saveStaffConfig(next: Partial<StaffConfig>): Promise<StaffConfig> {
  const cur = await getStaffConfig();
  const merged = normalizeConfig({
    ...cur,
    ...next,
    platforms: { ...cur.platforms, ...(next.platforms || {}) },
    tasks: { ...cur.tasks, ...(next.tasks || {}) },
    ttl: { ...cur.ttl, ...(next.ttl || {}) },
    pricingFloor: { ...cur.pricingFloor, ...(next.pricingFloor || {}) },
  });
  await setUddoogSetting(CONFIG_KEY, merged);
  return merged;
}

export async function getStaffState(): Promise<StaffState> {
  const s = await getUddoogSetting<Partial<StaffState>>(STATE_KEY, {});
  return { lastRun: s.lastRun || {}, retryAfter: s.retryAfter || {}, lastPaused: s.lastPaused ?? null, lastTick: s.lastTick ?? null };
}

export async function patchStaffState(
  patch: Partial<Omit<StaffState, 'lastRun' | 'retryAfter'>> & { lastRun?: StaffState['lastRun']; retryAfter?: StaffState['retryAfter'] },
): Promise<void> {
  const cur = await getStaffState();
  await setUddoogSetting(STATE_KEY, {
    ...cur,
    ...patch,
    lastRun: { ...cur.lastRun, ...(patch.lastRun || {}) },
    retryAfter: patch.retryAfter !== undefined ? { ...(cur.retryAfter || {}), ...patch.retryAfter } : cur.retryAfter || {},
  });
}

export const computeFieldHash = (val: string): string =>
  createHash('sha1').update(String(val ?? '')).digest('hex').slice(0, 16);

export interface LockHandle { acquired: boolean; degraded: boolean; key: string; owner: string }
const missingLockTable = (err: { code?: string; message?: string } | null) =>
  !!err && (err.code === '42P01' || err.code === 'PGRST205' || /does not exist|schema cache/i.test(err.message || ''));

export async function acquireStaffLock(key: string, ttlSec = 240): Promise<LockHandle> {
  const owner = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const nowIso = new Date().toISOString();
  const until = new Date(Date.now() + ttlSec * 1000).toISOString();
  try {
    const db = createServiceRoleClient();
    const ins = await db.from(LOCK_TABLE).insert({ key, owner, locked_until: until });
    if (!ins.error) return { acquired: true, degraded: false, key, owner };
    if (missingLockTable(ins.error)) return { acquired: true, degraded: true, key, owner };
    const take = await db.from(LOCK_TABLE).update({ owner, locked_until: until }).eq('key', key).lt('locked_until', nowIso).select('key');
    if (take.error) return { acquired: missingLockTable(take.error), degraded: missingLockTable(take.error), key, owner };
    return { acquired: (take.data?.length || 0) > 0, degraded: false, key, owner };
  } catch {
    return { acquired: true, degraded: true, key, owner };
  }
}

export async function releaseStaffLock(h: LockHandle): Promise<void> {
  if (!h.acquired || h.degraded) return;
  try { await createServiceRoleClient().from(LOCK_TABLE).delete().eq('key', h.key).eq('owner', h.owner); } catch { /* expires automatically */ }
}

// ───────── ঢাকার সময় (UTC+6, ডে-লাইট সেভিং নেই) ─────────
const DHAKA_MS = 6 * 3600_000;

/** ঢাকায় আজকের তারিখ 'YYYY-MM-DD' (offsetDays দিন পরের) */
export function dhakaDate(offsetDays = 0, now = Date.now()): string {
  return new Date(now + DHAKA_MS + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/** ঢাকার তারিখ+সময় থেকে সঠিক UTC ISO */
export function dhakaToIso(date: string, time: string): string {
  return new Date(`${date}T${time}:00+06:00`).toISOString();
}

export function dhakaHour(now = Date.now()): number {
  return new Date(now + DHAKA_MS).getUTCHours();
}

export function dhakaWeekday(now = Date.now()): number {
  return new Date(now + DHAKA_MS).getUTCDay(); // 0 = রবিবার
}

export const daysAgo = (iso: string | undefined | null): number =>
  iso ? (Date.now() - Date.parse(iso)) / 86_400_000 : Infinity;

export const bn = (n: number) => n.toLocaleString('bn-BD');
