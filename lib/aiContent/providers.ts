// বাইরের সেবা: Gemini (লেখক), Tavily (ওয়েব সার্চ, একাধিক চাবি), অডিটর পুল: Groq (একাধিক চাবি) + Cerebras (ঐচ্ছিক) + Cloudflare Workers AI।
// ⚠️ শুধু সার্ভারে চলে। চাবি:
//   GEMINI_API_KEY (+ _2.._6) · TAVILY_API_KEY (+ _2.._6) · GROQ_API_KEY (+ _2.._6)
//   CEREBRAS_API_KEY (+ _2.._6, ঐচ্ছিক) · CF_AI_ACCOUNT_ID + CF_AI_API_TOKEN (ঐচ্ছিক)
//   ঐচ্ছিক মডেল বদল: GROQ_AUDIT_MODEL, CEREBRAS_AUDIT_MODEL
import { createServiceRoleClient } from '@/lib/supabase/server';
import { getUddoogSetting } from '@/lib/uddoogSync';
import type { SearchHit } from './types';

export const AUDITOR_MODEL = '@cf/openai/gpt-oss-120b';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';

export class ProviderError extends Error {
  constructor(message: string, public status: number | null = null, public retryMs = 0, public daily = false) {
    super(message);
  }
}

async function call(url: string, init: RequestInit, timeoutMs: number, who: string): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, timeoutMs));
  try {
    const res = await fetch(url, { ...init, cache: 'no-store', signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) {
      // সীমা শেষ হলে Google জানায় এটা মিনিটের নাকি সারা দিনের, আর কতক্ষণ পরে আবার চেষ্টা করা যাবে
      const daily = res.status === 429 && /PerDay|requests per day|tokens per day|\(RPD\)|\(TPD\)/i.test(text);
      let delay = res.status === 429 ? Number(text.match(/"retryDelay"\s*:\s*"(\d+)/)?.[1] || 0) * 1000 : 0;
      if (res.status === 429 && !delay) {
        // Groq/Cerebras: "Please try again in 1h2m3.5s" বা retry-after হেডার (সেকেন্ড)
        const m = text.match(/try again in\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:([\d.]+)s)?/i);
        if (m && (m[1] || m[2] || m[3])) delay = ((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0)) * 1000;
        else delay = (Number(res.headers.get('retry-after')) || 0) * 1000;
      }
      throw new ProviderError(`${who} HTTP ${res.status}: ${text.slice(0, 160)}`, res.status, delay, daily);
    }
    return JSON.parse(text) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    const aborted = e instanceof Error && e.name === 'AbortError';
    throw new ProviderError(aborted ? `${who}: সময় শেষ` : `${who}: সংযোগ ব্যর্থ`);
  } finally {
    clearTimeout(timer);
  }
}

/** মডেলের উত্তর থেকে প্রথম JSON অবজেক্ট বের করা */
export function parseJson(text: string): Record<string, unknown> {
  const s = text.replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  if (a < 0) throw new ProviderError('উত্তরে JSON নেই');
  // প্রথম পূর্ণ অবজেক্টটা খোঁজা, যাতে পেছনের ব্যাখ্যায় থাকা {} JSON ভাঙতে না পারে
  let depth = 0;
  let inString = false;
  for (let i = a; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(s.slice(a, i + 1)) as Record<string, unknown>;
      } catch {
        break;
      }
    }
  }
  throw new ProviderError('উত্তরের JSON ভাঙা');
}

export interface GeminiKeyEntry { id: string; label: string; key: string }

const GEMINI_SLOTS: [string, string, string[]][] = [
  ['k1', 'Key 1', ['GEMINI_API_KEY', 'GEMINI_API_KEY_1']],
  ['k2', 'Key 2', ['GEMINI_API_KEY_2']],
  ['k3', 'Key 3', ['GEMINI_API_KEY_3']],
  ['k4', 'Key 4', ['GEMINI_API_KEY_4']],
  ['k5', 'Key 5', ['GEMINI_API_KEY_5']],
  ['k6', 'Key 6', ['GEMINI_API_KEY_6']],
];

export function getGeminiKeys(): GeminiKeyEntry[] {
  const out: GeminiKeyEntry[] = [];
  const seen = new Set<string>();
  for (const [id, label, envs] of GEMINI_SLOTS) {
    const val = envs.map((e) => process.env[e]?.trim()).find(Boolean);
    if (val && !seen.has(val)) {
      seen.add(val);
      out.push({ id, label, key: val });
    }
  }
  return out;
}

let modelCache: { at: number; list: string[] } | null = null;

export async function listGeminiModels(apiKey?: string, useCache = true): Promise<string[]> {
  if (useCache && modelCache && Date.now() - modelCache.at < 600_000) return modelCache.list;
  const key = apiKey || getGeminiKeys()[0]?.key;
  if (!key) throw new ProviderError('GEMINI_API_KEY সেট করা নেই');
  const j = await call(`${GEMINI}/models?pageSize=1000`, { headers: { 'x-goog-api-key': key } }, 8000, 'Gemini');
  const models = (j.models || []) as { name: string; supportedGenerationMethods?: string[] }[];
  const list = models
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''));
  if (list.length) modelCache = { at: Date.now(), list };
  return list;
}

/** সেটিংসে নাম না দিলে তালিকা থেকে helium / hydrogen নিজে বেছে নেয় */
export function pickModels(all: string[], model1: string, model2: string): string[] {
  const best = (word: string) =>
    all.filter((m) => m.includes(word) && !/image|tts|audio|live|embed/.test(m)).sort((a, b) => a.length - b.length)[0];
  const m1 = model1.trim() || best('helium') || best('gemini-2.5-flash') || best('flash') || 'gemini-2.5-flash';
  const m2 = model2.trim() || best('hydrogen') || best('gemini-2.0-flash');
  return Array.from(new Set([m1, m2].filter(Boolean) as string[]));
}

export interface GeminiImagePart {
  mimeType: string;
  data: string;
}

export async function geminiJson(
  model: string,
  system: string,
  user: string,
  timeoutMs: number,
  apiKey?: string,
  images?: GeminiImagePart[],
) {
  const key = apiKey || getGeminiKeys()[0]?.key;
  if (!key) throw new ProviderError('GEMINI_API_KEY সেট করা নেই');
  const parts = [...(images || []).map((img) => ({ inlineData: img })), { text: user }];
  const j = await call(
    `${GEMINI}/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.35 },
      }),
    },
    timeoutMs,
    model,
  );
  const cands = (j.candidates || []) as { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  const text = (cands[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  return parseJson(text);
}

// ───────── Tavily: একাধিক চাবি, একাধিক অ্যাঙ্গেলে সার্চ ─────────

/** SERVER_KEY, SERVER_KEY_1, SERVER_KEY_2 … SERVER_KEY_6 নামের সব চাবি (ফাঁকা ও ডুপ্লিকেট বাদ) */
function envKeys(prefix: string, max = 6): string[] {
  const names = [prefix, `${prefix}_1`, ...Array.from({ length: max - 1 }, (_, i) => `${prefix}_${i + 2}`)];
  const out: string[] = [];
  for (const n of names) {
    const v = process.env[n]?.trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

export interface TavilyKeyEntry { id: string; label: string; key: string }

export function getTavilyKeys(): TavilyKeyEntry[] {
  return envKeys('TAVILY_API_KEY').map((key, i) => ({ id: `t${i + 1}`, label: `Tavily ${i + 1}`, key }));
}

/** সীমা শেষ বা চাবি নষ্ট হলে সেই চাবি কিছুক্ষণ বাদ (সার্ভার চালু থাকা পর্যন্ত মনে রাখে) */
// বিরতি DB-তে থাকে, যাতে নতুন সার্ভার চালু হলেও মনে থাকে
const TAVILY_PAUSES = 'ai_tavily_pauses';

/** strict = true হলে শুধু preferred নম্বরের চাবি চেষ্টা হয় (সংযোগ পরীক্ষার জন্য) */
export async function tavilySearch(query: string, preferred = 0, strict = false): Promise<SearchHit[]> {
  const keys = getTavilyKeys();
  if (!keys.length) throw new ProviderError('TAVILY_API_KEY সেট করা নেই');
  let last: ProviderError | null = null;
  const pauses = await getUddoogSetting<Record<string, { until?: string }>>(TAVILY_PAUSES, {});
  for (let i = 0; i < (strict ? 1 : keys.length); i++) {
    const k = keys[(preferred + i) % keys.length];
    if (!strict && Date.parse(pauses[k.id]?.until || '') > Date.now()) continue;
    try {
      const j = await call(
        'https://api.tavily.com/search',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${k.key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: query.slice(0, 300), max_results: 3, search_depth: 'basic' }),
        },
        8000,
        k.label,
      );
      return ((j.results || []) as SearchHit[]).map((r) => ({
        title: String(r.title || '').slice(0, 160),
        url: String(r.url || ''),
        content: String(r.content || '').slice(0, 1000),
      }));
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      last = e;
      if (e.status && [401, 403, 429, 432, 433].includes(e.status)) {
        await createServiceRoleClient().rpc('uddoog_set_pause', { p_store: TAVILY_PAUSES, p_id: k.id, p_entry: { until: new Date(Date.now() + (e.status === 429 ? 60_000 : 30 * 60_000)).toISOString() } });
      }
    }
  }
  throw last || new ProviderError('সব Tavily চাবির সীমা আপাতত শেষ');
}

/** একই প্রোডাক্ট ৪টা আলাদা অ্যাঙ্গেল থেকে খোঁজা: তথ্য, বাংলাদেশের দাম, রিভিউ/সমস্যা, বক্সে কী থাকে */
const searchName = (name: string) =>
  name.replace(/\bOriginal\b/gi, '').replace(/\s+-\s+[A-Za-z ]+$/, '').replace(/^([^(]*)\)+/, '$1').replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim();

export const SEARCH_ANGLES = (raw: string, name = searchName(raw)) => [
  `${name} specifications features`,
  `${name} price in Bangladesh`,
  `${name} review problems complaints`,
  `${name} package contents warranty`,
];

export async function tavilyResearch(name: string, preferred = 0): Promise<SearchHit[]> {
  const queries = SEARCH_ANGLES(name);
  // চারটা সার্চ একসাথে, প্রতিটা আলাদা চাবিতে শুরু করে, যাতে ক্রেডিট সমানভাবে খরচ হয়
  const settled = await Promise.allSettled(queries.map((q, i) => tavilySearch(q, preferred + i)));
  const lists = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  if (!lists.length) {
    const first = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    throw first?.reason instanceof Error ? first.reason : new ProviderError('সার্চ হয়নি');
  }
  // অ্যাঙ্গেলগুলো পালা করে সাজানো (প্রতিটা অ্যাঙ্গেলের সেরা ফল আগে), একই লিংক একবারই
  const out: SearchHit[] = [];
  const seen = new Set<string>();
  for (let rank = 0; out.length < 10; rank++) {
    let any = false;
    for (const list of lists) {
      const h = list[rank];
      if (!h) continue;
      any = true;
      const id = h.url || h.title;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(h);
      if (out.length >= 10) break;
    }
    if (!any) break;
  }
  return out;
}

// ───────── অডিটর পুল: Groq (একাধিক) + Cerebras (ঐচ্ছিক) + Cloudflare ─────────

export interface AuditorEntry {
  id: string;
  label: string;
  model: string;
  kind: 'openai' | 'cloudflare';
  baseUrl?: string;
  key?: string;
  extra?: Record<string, unknown>;
}

export function getAuditors(): AuditorEntry[] {
  const out: AuditorEntry[] = [];
  const groqModel = process.env.GROQ_AUDIT_MODEL?.trim() || 'openai/gpt-oss-120b';
  envKeys('GROQ_API_KEY').forEach((key, i) =>
    out.push({ id: `groq${i + 1}`, label: `Groq ${i + 1}`, model: groqModel, kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', key, extra: { reasoning_effort: 'low' } }),
  );
  const cerebrasModel = process.env.CEREBRAS_AUDIT_MODEL?.trim() || 'gpt-oss-120b';
  envKeys('CEREBRAS_API_KEY').forEach((key, i) =>
    out.push({ id: `cerebras${i + 1}`, label: `Cerebras ${i + 1}`, model: cerebrasModel, kind: 'openai', baseUrl: 'https://api.cerebras.ai/v1', key, extra: { reasoning_effort: 'low' } }),
  );
  if ((process.env.CF_AI_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID) && process.env.CF_AI_API_TOKEN) {
    out.push({ id: 'cf', label: 'Cloudflare', model: AUDITOR_MODEL, kind: 'cloudflare' });
  }
  return out;
}

/** OpenAI-ফরম্যাটের যেকোনো সেবা (Groq, Cerebras …) */
async function openaiJson(a: AuditorEntry, system: string, user: string, timeoutMs: number) {
  const j = await call(
    `${a.baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${a.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: a.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        temperature: 0,
        response_format: { type: 'json_object' },
        ...(a.extra || {}),
      }),
    },
    timeoutMs,
    a.label,
  );
  const text = (j.choices as { message?: { content?: string } }[] | undefined)?.[0]?.message?.content || '';
  return parseJson(text);
}

export async function auditorJson(a: AuditorEntry, system: string, user: string, timeoutMs: number) {
  return a.kind === 'cloudflare' ? cloudflareJson(system, user, timeoutMs) : openaiJson(a, system, user, timeoutMs);
}

export async function cloudflareJson(system: string, user: string, timeoutMs: number) {
  const account = process.env.CF_AI_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CF_AI_API_TOKEN;
  if (!account || !token) throw new ProviderError('CF_AI_ACCOUNT_ID / CF_AI_API_TOKEN সেট করা নেই');
  const j = await call(
    `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${AUDITOR_MODEL}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: [{ role: 'system', content: system }, { role: 'user', content: user }],
        reasoning: { effort: 'low' },
      }),
    },
    timeoutMs,
    'Cloudflare AI',
  );
  const out = ((j.result as { output?: { type: string; content?: { text?: string }[] }[] })?.output || [])
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content || [])
    .map((c) => c.text || '')
    .join('');
  return parseJson(out);
}
