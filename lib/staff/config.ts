import { getUddoogSetting, setUddoogSetting } from '@/lib/uddoogSync';
import { DEFAULT_CONFIG, type Slot, type StaffConfig, type StaffState } from './types';

const CONFIG_KEY = 'staff_config';
const STATE_KEY = 'staff_state';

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
    ? raw!.competitors!.map((u) => String(u).trim()).filter((u) => /^https?:\/\/[^\s]+$/i.test(u)).slice(0, 10)
    : [];
  c.blogPerWeek = clampInt(c.blogPerWeek, 0, 7, 2);
  c.auditPerDay = clampInt(c.auditPerDay, 0, 30, 6);
  c.extraRules = String(c.extraRules || '').slice(0, 1500);
  c.brandName = String(c.brandName || DEFAULT_CONFIG.brandName).slice(0, 30);
  c.managerModel = String(c.managerModel || '').trim().slice(0, 80);
  c.writerModel = String(c.writerModel || '').trim().slice(0, 80);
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
  const merged = normalizeConfig({ ...(await getStaffConfig()), ...next });
  await setUddoogSetting(CONFIG_KEY, merged);
  return merged;
}

export async function getStaffState(): Promise<StaffState> {
  const s = await getUddoogSetting<Partial<StaffState>>(STATE_KEY, {});
  return { lastRun: s.lastRun || {}, lastPaused: s.lastPaused ?? null, lastTick: s.lastTick ?? null };
}

export async function patchStaffState(patch: Partial<Omit<StaffState, 'lastRun'>> & { lastRun?: StaffState['lastRun'] }): Promise<void> {
  const cur = await getStaffState();
  await setUddoogSetting(STATE_KEY, { ...cur, ...patch, lastRun: { ...cur.lastRun, ...(patch.lastRun || {}) } });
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
