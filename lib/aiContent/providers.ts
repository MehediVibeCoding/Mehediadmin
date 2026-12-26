// তিনটা বাইরের সেবা: Gemini (লেখক), Tavily (ওয়েব সার্চ), Cloudflare Workers AI (অডিটর)।
// ⚠️ শুধু সার্ভারে চলে। চাবি: GEMINI_API_KEY (+ GEMINI_API_KEY_2..6), TAVILY_API_KEY, CF_AI_ACCOUNT_ID, CF_AI_API_TOKEN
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
      const daily = res.status === 429 && /PerDay/i.test(text);
      const delay = res.status === 429 ? Number(text.match(/"retryDelay"\s*:\s*"(\d+)/)?.[1] || 0) * 1000 : 0;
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
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a < 0 || b <= a) throw new ProviderError('উত্তরে JSON নেই');
  try {
    return JSON.parse(text.slice(a, b + 1)) as Record<string, unknown>;
  } catch {
    throw new ProviderError('উত্তরের JSON ভাঙা');
  }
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
        generationConfig: { responseMimeType: 'application/json' },
      }),
    },
    timeoutMs,
    model,
  );
  const cands = (j.candidates || []) as { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  const text = (cands[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  return parseJson(text);
}

export async function tavilySearch(query: string): Promise<SearchHit[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) throw new ProviderError('TAVILY_API_KEY সেট করা নেই');
  const j = await call(
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: query.slice(0, 300), max_results: 4, search_depth: 'basic' }),
    },
    8000,
    'Tavily',
  );
  return ((j.results || []) as SearchHit[]).map((r) => ({
    title: String(r.title || '').slice(0, 160),
    url: String(r.url || ''),
    content: String(r.content || '').slice(0, 1200),
  }));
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
