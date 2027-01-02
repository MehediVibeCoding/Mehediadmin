// পান্ডা (Panda) পার্সোনাল এজেন্ট ও বিজনেস ইন্টেলিজেন্সের শেয়ার্ড টাইপ।

export interface PandaAlert {
  id: string;
  level: 'red' | 'amber' | 'sky';
  title: string;
  detail: string;
  href: string;
  cta: string;
}

export interface PandaSnapshot {
  checkedAt: string;
  dbOk: boolean;
  dbMs: number;
  pendingOrders: number;
  unverifiedAdvance: number;
  unusedBkash7d: number;
  unusedBkashAll: number;
  bkashQuietHours: number | null;
  unansweredQuestions: number;
  pendingReviews: number;
  lowStock: number;
  outOfStock: number;
  missedPosts: number;
  attentionPosts: number;
  pendingPosts: number;
  stuckAiJobs: number;
  pendingCatalogSync: number;
  catalogSyncFailed: boolean;
  pausedKeys: number;
  tokenWarn: string | null;
  upcomingEvent: string | null;
  alerts: PandaAlert[];
}

export interface PricingAdvisory {
  productId: number;
  name: string;
  price: number;
  costBase: number | null;
  margin: number | null;
  floor: number | null;
  stock: number;
  sales30d: number;
  supplierBase: number | null;
  flags: string[];
  suggestedBadge: string | null;
  suggestion: string;
}

export interface MarketIntelResult {
  ok: boolean;
  productName: string;
  checkedAt: string;
  notFound: boolean;
  summary: string;
  prices: { shop: string; variant: string; priceBdt: number; url: string; dateNote: string }[];
  reviewPros: string[];
  reviewCons: string[];
  auditNotes: string[];
}

export interface VisionCaptionResult {
  ok: boolean;
  detectedItem: string;
  topic: string;
  captions: { facebook: string; instagram: string; threads: string };
  notes: { level: string; text: string }[];
}
