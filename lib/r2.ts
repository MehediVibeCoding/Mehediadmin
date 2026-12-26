// R2 (Cloudflare) আপলোড হেল্পার — আগের Supabase Storage আপলোডের রিপ্লেসমেন্ট।
// R2 S3-compatible API ব্যবহার করে, তাই @aws-sdk/client-s3 দিয়েই কাজ হয়,
// আলাদা কোনো Cloudflare-নির্দিষ্ট SDK লাগে না।
//
// প্রয়োজনীয় env vars (Vercel Dashboard → Settings → Environment Variables):
//   R2_ACCOUNT_ID        — Cloudflare ড্যাশবোর্ডের ডান দিকে অ্যাকাউন্ট আইডি
//   R2_ACCESS_KEY_ID      — R2 API Token তৈরির সময় পাওয়া Access Key ID
//   R2_SECRET_ACCESS_KEY  — R2 API Token তৈরির সময় পাওয়া Secret Access Key
//   R2_BUCKET_NAME        — bucket-এর নাম (এখন: vangcur-img)
//   R2_PUBLIC_BASE_URL    — bucket-এ কানেক্ট করা কাস্টম ডোমেইন, যেমন https://img.vangcur.com

import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

let cachedClient: S3Client | null = null;

function getR2Client() {
  if (cachedClient) return cachedClient;
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error('R2 env vars সেট করা নেই (R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY)');
  }
  cachedClient = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
  return cachedClient;
}

export interface R2UploadResult {
  ok: boolean;
  url?: string;
  message?: string;
}

// 🆕 alt text (SEO) থেকে URL-এর জন্য একটা পরিষ্কার স্লাগ বানায়। শুধু ইংরেজি/সংখ্যা
// রাখা হয় — বাংলা বা অন্য কোনো non-ASCII অক্ষর থাকলে সেগুলো বাদ যায় (URL-এ ভাঙা
// এনকোডিং এড়াতে)। alt খালি বা পুরোটাই non-ASCII হলে খালি স্ট্রিং ফেরত দেয়, তখন
// আগের মতোই শুধু র‍্যান্ডম নাম বসে — কিছু ভাঙে না।
function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/**
 * ফাইল R2-তে আপলোড করে পাবলিক URL ফেরত দেয়।
 * prefix: path-এর ফোল্ডার অংশ (যেমন 'products', 'reviews', 'hero-cards', 'home-showcase')
 * — আগের Supabase Storage কাঠামোর সাথে মিল রেখে একই convention রাখা হলো।
 */
export async function uploadToR2(
  file: File,
  prefix: string,
  ext: string,
  altHint?: string
): Promise<R2UploadResult> {
  const bucket = process.env.R2_BUCKET_NAME;
  const publicBase = process.env.R2_PUBLIC_BASE_URL;
  if (!bucket || !publicBase) {
    return { ok: false, message: 'R2 bucket/public URL env var সেট করা নেই' };
  }
  try {
    const client = getR2Client();
    const slug = altHint ? slugify(altHint) : '';
    const randomSuffix = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const path = `${prefix}/${slug ? slug + '-' : ''}${randomSuffix}.${ext}`;
    const buffer = Buffer.from(await file.arrayBuffer());

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: path,
        Body: buffer,
        ContentType: file.type,
        CacheControl: 'public, max-age=31536000, immutable',
      })
    );

    const base = publicBase.endsWith('/') ? publicBase.slice(0, -1) : publicBase;
    return { ok: true, url: `${base}/${path}` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'R2 আপলোড ব্যর্থ' };
  }
}

/** R2_PUBLIC_BASE_URL প্রিফিক্সের ছবিগুলো R2 থেকে মুছে ফেলে (best-effort) */
export async function deleteFromR2ByUrls(urls: string[]): Promise<void> {
  const bucket = process.env.R2_BUCKET_NAME;
  const publicBase = process.env.R2_PUBLIC_BASE_URL;
  if (!bucket || !publicBase || !urls.length) return;
  const base = (publicBase.endsWith('/') ? publicBase.slice(0, -1) : publicBase) + '/';
  const keys = Array.from(
    new Set(
      urls
        .filter((u): u is string => typeof u === 'string' && u.startsWith(base))
        .map((u) => u.slice(base.length).split(/[?#]/)[0])
        .filter(Boolean)
    )
  );
  if (!keys.length) return;
  try {
    const client = getR2Client();
    await Promise.allSettled(
      keys.map((Key) => client.send(new DeleteObjectCommand({ Bucket: bucket, Key })))
    );
  } catch {
    // best-effort cleanup
  }
}
