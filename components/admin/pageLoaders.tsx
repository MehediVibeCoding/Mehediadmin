'use client';

import type { Coupon, CouponStats, Review, ProductReview, ProductQuestionWithAnswers, OfferConfig } from '@/types';
import type { GuidePageTemplate } from '@/types/guides';
import type { CategoryOption } from '@/lib/constants/categories';
import type { ShowcaseConfig } from '@/lib/constants/homeShowcase';
import type { ProductPickerRow } from '@/app/actions/products';
import type { ProfitData } from '@/app/actions/profit';
import type { HeroCard, HeroProductOption } from '@/lib/constants/heroCards';
import dynamic from 'next/dynamic';
import { API } from '@/lib/adminApi';
import SwrPage from '@/components/admin/SwrPage';
import {
  ProductsSkeleton,
  ParserSkeleton,
  TrafficSkeleton,
  CouponsSkeleton,
  ProfitSkeleton,
  OffersSkeleton,
  ReviewsQnASkeleton,
  ReviewGallerySkeleton,
  CategoriesSkeleton,
  GuideTemplatesSkeleton,
  HeroCardsSkeleton,
  HomeShowcaseSkeleton,
} from '@/components/admin/skeletons';
const ParserPageClient = dynamic(() => import('@/app/(admin)/products/parser/ParserPageClient'));
const ProductsPageClient = dynamic(() => import('@/app/(admin)/products/ProductsPageClient'));
const CustomersPageClient = dynamic(() => import('@/app/(admin)/customers/CustomersPageClient'));
const BkashPageClient = dynamic(() => import('@/app/(admin)/bkash-transactions/BkashPageClient'));
const TrafficPageClient = dynamic(() => import('@/app/(admin)/traffic/TrafficPageClient'));
import type { TrafficData } from '@/lib/analytics/types';
const ProfitPageClient = dynamic(() => import('@/app/(admin)/profit/ProfitPageClient'));
const CouponsPageClient = dynamic(() => import('@/app/(admin)/coupons/CouponsPageClient'));
const OffersPageClient = dynamic(() => import('@/components/offers/OffersPageClient'));
const ProductReviewsQnAPageClient = dynamic(() => import('@/components/reviews/ProductReviewsQnAPageClient'));
const ReviewGalleryPageClient = dynamic(() => import('@/components/reviews/ReviewGalleryPageClient'));
const CategoriesPageClient = dynamic(() => import('@/components/design/CategoriesPageClient'));
const GuideTemplatesPageClient = dynamic(() => import('@/components/design/GuideTemplatesPageClient'));
const HeroCardsPageClient = dynamic(() => import('@/components/design/HeroCardsPageClient'));
const HomeShowcasePageClient = dynamic(() => import('@/components/design/HomeShowcasePageClient'));

// প্রতিটা পেজের "শেল": পেজ সাথে সাথে খোলে, ডাটা /api/admin/* থেকে SWR-এ আসে।
// (আগে পেজ সার্ভারে ডাটা শেষ না হওয়া পর্যন্ত ফাঁকা/স্কেলেটনে আটকে থাকত, আর ক্লিক Server Action-এর লাইনে দাঁড়াত।)

const ENV_HINT =
  'সাধারণত এর কারণ: অ্যাডমিন লগইন সেশন শেষ হয়ে যাওয়া বা Vercel-এ SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_URL ভুল বা missing।';

export function ProductsLoader() {
  return (
    <SwrPage<CategoryOption[]>
      url={API.categories}
      skeleton={<ProductsSkeleton />}
      errorTitle="প্রোডাক্ট লোড করতে সমস্যা হয়েছে"
      errorHint="সাধারণত এর কারণ: Vercel-এ SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_URL ভুল বা missing, অথবা Supabase-এ custom_products / store_settings টেবিল এখনো তৈরি হয়নি।"
    >
      {(categories) => <ProductsPageClient categories={categories} />}
    </SwrPage>
  );
}

export function ParserLoader() {
  return (
    <SwrPage<CategoryOption[]> url={API.categories} skeleton={<ParserSkeleton />} errorTitle="প্রোডাক্ট পার্সার লোড করতে সমস্যা হয়েছে" errorHint={ENV_HINT}>
      {(categories) => <ParserPageClient categories={categories} />}
    </SwrPage>
  );
}

export function CustomersLoader() {
  return <CustomersPageClient />;
}

export function BkashLoader() {
  return <BkashPageClient />;
}

export function TrafficLoader() {
  return (
    <SwrPage<TrafficData>
      url={API.traffic}
      skeleton={<TrafficSkeleton />}
      errorTitle="ট্রাফিক ডাটা লোড করতে সমস্যা হয়েছে"
      errorHint="সাধারণত এর কারণ: অ্যাডমিন লগইন সেশন শেষ হয়ে যাওয়া বা Vercel-এ ADMIN_EMAIL / Supabase এনভায়রনমেন্ট ভেরিয়েবল ভুল বা missing।"
    >
      {(d) => <TrafficPageClient initialData={d} />}
    </SwrPage>
  );
}

export function ProfitLoader() {
  return (
    <SwrPage<ProfitData> url={API.profit} skeleton={<ProfitSkeleton />} errorTitle="প্রফিট ডাটা লোড করতে সমস্যা হয়েছে" errorHint={ENV_HINT}>
      {(d) => <ProfitPageClient initialData={d} />}
    </SwrPage>
  );
}

export function CouponsLoader() {
  return (
    <SwrPage<{ coupons: Coupon[]; stats: CouponStats }> url={API.coupons} skeleton={<CouponsSkeleton />} errorTitle="কুপন লোড করতে সমস্যা হয়েছে" errorHint={ENV_HINT}>
      {(d) => <CouponsPageClient initialCoupons={d.coupons} initialStats={d.stats} />}
    </SwrPage>
  );
}

export function OffersLoader() {
  return (
    <SwrPage<{ config: OfferConfig; products: ProductPickerRow[] }> url={API.offers} skeleton={<OffersSkeleton />} errorTitle="অফার লোড করতে সমস্যা হয়েছে" errorHint={ENV_HINT}>
      {(d) => (
        <div className="mx-auto w-full max-w-5xl">
          <OffersPageClient config={d.config} products={d.products} />
        </div>
      )}
    </SwrPage>
  );
}

export function ReviewsQnALoader() {
  return (
    <SwrPage<{ reviews: ProductReview[]; questions: ProductQuestionWithAnswers[] }>
      url={API.reviewsQa}
      skeleton={<ReviewsQnASkeleton />}
      errorTitle="রিভিউ / প্রশ্নোত্তর লোড করতে সমস্যা হয়েছে"
      errorHint="সাধারণত এর কারণ: Vercel-এ SUPABASE_SERVICE_ROLE_KEY / NEXT_PUBLIC_SUPABASE_URL ভুল বা missing, অথবা Supabase-এ product_reviews / product_questions / product_question_answers টেবিল এখনো তৈরি হয়নি।"
    >
      {(d) => <ProductReviewsQnAPageClient initialReviews={d.reviews} initialQuestions={d.questions} />}
    </SwrPage>
  );
}

export function ReviewGalleryLoader() {
  return (
    <SwrPage<Review[]> url={API.reviewGallery} skeleton={<ReviewGallerySkeleton />} errorTitle="রিভিউ গ্যালারি লোড করতে সমস্যা হয়েছে" errorHint={ENV_HINT}>
      {(d) => (
        <div className="mx-auto w-full max-w-5xl">
          <ReviewGalleryPageClient reviews={d} />
        </div>
      )}
    </SwrPage>
  );
}

export function DesignCategoriesLoader() {
  return (
    <SwrPage<{ categories: CategoryOption[]; productCounts: Record<string, number> }>
      url={API.designCategories}
      skeleton={<CategoriesSkeleton />}
      errorTitle="ক্যাটাগরি লোড করতে সমস্যা হয়েছে"
      errorHint={ENV_HINT}
    >
      {(d) => (
        <div className="mx-auto max-w-3xl">
          <CategoriesPageClient categories={d.categories} productCounts={d.productCounts} />
        </div>
      )}
    </SwrPage>
  );
}

export function GuideTemplatesLoader() {
  return (
    <SwrPage<GuidePageTemplate[]> url={API.guideTemplates} skeleton={<GuideTemplatesSkeleton />} errorTitle="গাইড টেমপ্লেট লোড করতে সমস্যা হয়েছে" errorHint={ENV_HINT}>
      {(d) => (
        <div className="mx-auto max-w-3xl">
          <GuideTemplatesPageClient initialTemplates={d} />
        </div>
      )}
    </SwrPage>
  );
}

export function HeroCardsLoader() {
  return (
    <SwrPage<{ cards: HeroCard[]; categories: CategoryOption[]; products: HeroProductOption[] }>
      url={API.heroCards}
      skeleton={<HeroCardsSkeleton />}
      errorTitle="হিরো কার্ড লোড করতে সমস্যা হয়েছে"
      errorHint={ENV_HINT}
    >
      {(d) => (
        <div className="mx-auto max-w-5xl">
          <HeroCardsPageClient cards={d.cards} categories={d.categories} products={d.products} />
        </div>
      )}
    </SwrPage>
  );
}

export function HomeShowcaseLoader() {
  return (
    <SwrPage<{ config: ShowcaseConfig; categories: CategoryOption[]; collectionCounts: { counts: Record<string, number>; ready: boolean } }>
      url={API.homeShowcase}
      skeleton={<HomeShowcaseSkeleton />}
      errorTitle="হোম শোকেস লোড করতে সমস্যা হয়েছে"
      errorHint={ENV_HINT}
    >
      {(d) => (
        <div className="mx-auto max-w-5xl">
          <HomeShowcasePageClient config={d.config} categories={d.categories} collectionCounts={d.collectionCounts} />
        </div>
      )}
    </SwrPage>
  );
}
