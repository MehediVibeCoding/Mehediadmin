// Google Search Console (শুধু পড়া)। GA4-এর একই সার্ভিস অ্যাকাউন্ট; সেটাকে Search Console-এ ব্যবহারকারী হিসেবে যোগ করতে হয়।
import { createSign } from 'node:crypto';

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
let cached: { token: string; exp: number } | null = null;

function loadCreds(): { email: string; key: string } | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.trim();
  if (raw) {
    try {
      const j = JSON.parse(raw) as { client_email?: string; private_key?: string };
      if (j.client_email && j.private_key) return { email: j.client_email, key: normalizeKey(j.private_key) };
    } catch { /* fallback to separate env vars */ }
  }
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const key = process.env.GOOGLE_PRIVATE_KEY;
  return email && key ? { email, key: normalizeKey(key) } : null;
}
export const gscConfigured = () => !!(process.env.GSC_SITE_URL && loadCreds());

function normalizeKey(k: string): string {
  let s = k.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  return s.replace(/\\n/g, '\n');
}

async function token(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp - 60 > now) return cached.token;
  const creds = loadCreds();
  if (!creds) throw new Error('Google সার্ভিস অ্যাকাউন্ট env সেট করা নেই');
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: creds.email,
    scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const sig = b64url(createSign('RSA-SHA256').update(`${header}.${claim}`).sign(creds.key));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claim}.${sig}` }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error('Google লগইন ব্যর্থ: ' + (j.error_description || res.status));
  cached = { token: j.access_token, exp: now + (j.expires_in || 3600) };
  return j.access_token;
}

export interface GscRow { key: string; clicks: number; impressions: number; ctr: number; position: number }

export async function gscQuery(dimension: 'query' | 'page', days = 28, limit = 60): Promise<GscRow[]> {
  const end = new Date(Date.now() - 3 * 86_400_000);
  const start = new Date(end.getTime() - days * 86_400_000);
  const f = (d: Date) => d.toISOString().slice(0, 10);
  const site = encodeURIComponent(process.env.GSC_SITE_URL!);
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${site}/searchAnalytics/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ startDate: f(start), endDate: f(end), dimensions: [dimension], rowLimit: limit }),
    signal: AbortSignal.timeout(20_000),
    cache: 'no-store',
  });
  const j = (await res.json().catch(() => ({}))) as { rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(j.error?.message || `Search Console ত্রুটি (${res.status})`);
  return (j.rows || []).map((r) => ({ key: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
}
