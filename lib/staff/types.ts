// AI কর্মী: শেয়ার্ড টাইপ ও ধ্রুবক।

export type PostKind =
  | 'direct_sale'
  | 'problem_solution'
  | 'guide'
  | 'tips'
  | 'gift'
  | 'compare'
  | 'fake_vs_real'
  | 'festival'
  | 'blog';

export const POST_KINDS: { id: PostKind; label: string; hint: string; needsProduct: boolean; research: boolean }[] = [
  { id: 'direct_sale', label: 'সরাসরি বিক্রি', hint: 'ছোট ক্যাপশন, সরাসরি অর্ডারের আহ্বান', needsProduct: true, research: false },
  { id: 'problem_solution', label: 'সমস্যা ও সমাধান', hint: 'কাস্টমারের সমস্যা, তার সমাধান এই প্রোডাক্ট', needsProduct: true, research: false },
  { id: 'guide', label: 'গাইড / সেরা তালিকা', hint: 'বড় পোস্ট, ওয়েব থেকে তথ্য, সূত্রসহ', needsProduct: false, research: true },
  { id: 'tips', label: 'ব্যবহার ও যত্নের টিপস', hint: 'কাজের টিপস', needsProduct: false, research: false },
  { id: 'gift', label: 'উপহারের আইডিয়া', hint: 'বাজেট অনুযায়ী উপহার', needsProduct: false, research: false },
  { id: 'compare', label: 'A না B?', hint: 'দুই ধরনের তুলনা', needsProduct: false, research: true },
  { id: 'fake_vs_real', label: 'আসল-নকল চেনা', hint: 'কীভাবে আসল চিনবেন', needsProduct: false, research: true },
  { id: 'festival', label: 'উৎসব / মৌসুম', hint: 'সময়ের সাথে মিল রেখে', needsProduct: false, research: false },
];

export interface Slot {
  id: string;
  time: string; // 'HH:MM', ঢাকার সময়
  kind: PostKind;
  on: boolean;
}

export interface StaffConfig {
  enabled: boolean;
  /** প্রোডাক্টের কাজ লাইনে থাকলে নতুন AI কাজ ধরবে না */
  yieldToProducts: boolean;
  managerModel: string;
  writerModel: string;
  slots: Slot[];
  blogPerWeek: number;
  auditPerDay: number;
  competitors: string[];
  platforms: { facebook: boolean; instagram: boolean; threads: boolean };
  brandName: string;
  /** ক্যাপশনে অতিরিক্ত নিয়ম (আপনার নিজের কথায়) */
  extraRules: string;
}

export const DEFAULT_CONFIG: StaffConfig = {
  enabled: false,
  yieldToProducts: true,
  managerModel: '',
  writerModel: '',
  slots: [
    { id: 's1', time: '09:00', kind: 'problem_solution', on: true },
    { id: 's2', time: '13:00', kind: 'direct_sale', on: true },
    { id: 's3', time: '17:00', kind: 'guide', on: true },
    { id: 's4', time: '21:00', kind: 'direct_sale', on: true },
  ],
  blogPerWeek: 2,
  auditPerDay: 6,
  competitors: [],
  platforms: { facebook: true, instagram: true, threads: true },
  brandName: 'ভাঙচুর',
  extraRules: '',
};

export interface PostNote {
  level: 'red' | 'yellow' | 'info' | 'reject';
  text: string;
}

export interface Captions {
  facebook?: string;
  instagram?: string;
  threads?: string;
}

export type PostStatus = 'planned' | 'needs_image' | 'review' | 'approved' | 'publishing' | 'published' | 'failed' | 'rejected';

export interface PostRow {
  id: string;
  kind: PostKind;
  slot: string | null;
  scheduled_for: string;
  status: PostStatus;
  product_id: number | null;
  topic: string | null;
  captions: Captions;
  image_prompt: string | null;
  image_source_url: string | null;
  image_url: string | null;
  final_image_url: string | null;
  sources: { title: string; url: string }[];
  notes: PostNote[];
  results: Record<string, { ok: boolean; id?: string; at?: string; error?: string }>;
  blog: BlogDraft | null;
  error: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

export interface BlogDraft {
  title: string;
  slug: string;
  metaDescription: string;
  keywords: string[];
  intro: string;
  sections: { heading: string; paragraphs: string[] }[];
  faqs: { q: string; a: string }[];
  sources: { title: string; url: string }[];
  pageId?: string;
  pageUrl?: string;
}

export type ReportKind = 'brief' | 'watch' | 'audit' | 'competitor' | 'seo' | 'weekly';

export interface ReportRow {
  id: string;
  kind: ReportKind;
  title: string;
  body: string;
  data: Record<string, unknown>;
  product_id: number | null;
  status: 'new' | 'applied' | 'dismissed';
  created_at: string;
}

/** অডিটে যে ফিল্ডগুলো এক ক্লিকে প্রয়োগ করা যায় (শুধু টেক্সট, দাম/স্টক কখনো না) */
export const APPLY_FIELDS = ['meta_title', 'meta_description', 'og_description', 'desc_text'] as const;
export type ApplyField = (typeof APPLY_FIELDS)[number];

export interface AuditProposal {
  field: string;
  current: string;
  proposed: string;
  why: string;
  applicable: boolean;
}

export interface StaffState {
  lastRun: Partial<Record<'brief' | 'watch' | 'competitor' | 'seo' | 'weekly' | 'blog' | 'plan', string>>;
  lastPaused?: string | null;
  lastTick?: { at: string; state: string; message: string } | null;
}

export type StepState = 'worked' | 'idle' | 'paused' | 'busy' | 'off' | 'error';
export interface StaffStep {
  state: StepState;
  message: string;
}
