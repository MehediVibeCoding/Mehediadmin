'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import useSWR, { mutate } from 'swr';
import type { Product } from '@/types';
import type { CategoryOption } from '@/lib/constants/categories';
import { getProductById, type ProductsPageResult, type CategoryCounts } from '@/app/actions/products';
import { PRODUCT_PAGE_SIZE_DEFAULT } from '@/lib/constants/pagination';
import { API } from '@/lib/adminApi';
import ProductsTable from '@/components/products/ProductsTable';
import ProductModal from '@/components/products/ProductModal';
import { ProductsSkeleton } from '@/components/admin/skeletons';
import { useToast } from '@/components/admin/Toast';
import { emptyFormState, productToFormState } from '@/lib/product-form';

interface Props {
  categories: CategoryOption[];
}

type ModalState =
  | { mode: 'add'; initialCat?: string }
  | { mode: 'edit'; id: number; product?: Product };

const EMPTY_COUNTS: CategoryCounts = { all: 0, byCat: {} };

function productsUrl(p: { page: number; pageSize: number; cat: string; search: string }): string {
  const sp = new URLSearchParams({ page: String(p.page), pageSize: String(p.pageSize), cat: p.cat });
  if (p.search) sp.set('search', p.search);
  return `${API.products}?${sp.toString()}`;
}

/** প্রোডাক্ট-তালিকার সব ক্যাশ-কী (সব পেজ/ফিল্টার) + গণনা নীরবে নতুন করে আনে */
function revalidateProducts(): void {
  void mutate((key) => typeof key === 'string' && key.startsWith(API.products + '?'));
  void mutate(API.productCounts);
  void mutate(API.designCategories);
}

// 🚀 পেজ-শেল সাথে সাথে খোলে; তালিকা ও গণনা SWR-এ (/api/admin/products, /product-counts) —
// আগের দেখা পেজ/ফিল্টার সাথে সাথে দেখায়, পেছনে নতুন আনে। লেখার কাজ (Server Action) আগের মতোই।
// (প্রোডাক্ট লিস্ট স্কেল ফিক্স, ২০২৬-১০): শুধু বর্তমান পেজ ব্রাউজারে থাকে; এডিট-মোডাল খোলার
// সময়ই একটা প্রোডাক্টের পুরো ডেটা আসে।
export default function ProductsPageClient({ categories }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PRODUCT_PAGE_SIZE_DEFAULT);
  const [catFilter, setCatFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [modal, setModal] = useState<ModalState | null>(null);

  const key = productsUrl({ page, pageSize, cat: catFilter, search: debouncedQuery });
  const { data, error, isValidating } = useSWR<ProductsPageResult>(key);
  const { data: countsData } = useSWR<CategoryCounts>(API.productCounts);
  const counts = countsData ?? EMPTY_COUNTS;
  const loading = isValidating && !!data;

  // সার্চ টাইপ করার সময় প্রতি অক্ষরে কল না করে ৩০০ms পরে
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  // পেজ শেষ হয়ে গেলে (যেমন শেষ সারি মুছে) সর্বশেষ বৈধ পেজে নামানো
  useEffect(() => {
    if (!data) return;
    const maxPage = Math.max(1, Math.ceil(data.total / pageSize));
    if (page > maxPage) setPage(maxPage);
  }, [data, page, pageSize]);

  useEffect(() => {
    if (error && !data) showToastRef.current('❌ প্রোডাক্ট লোড ব্যর্থ হয়েছে');
  }, [error, data]);

  // ক্যাটাগরি ম্যানেজমেন্ট পেজের "+ প্রোডাক্ট" বাটন থেকে আসলে (?openAdd=<catId>)
  // সেই ক্যাটাগরি প্রি-সিলেক্ট করে অ্যাড-মোডাল খুলে দাও, তারপর URL পরিষ্কার করো
  useEffect(() => {
    const catId = searchParams.get('openAdd');
    if (catId) {
      setModal({ mode: 'add', initialCat: catId });
      router.replace('/products');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function reload() {
    revalidateProducts();
  }

  // মডাল আগেই (লোডিং অবস্থায়) খুলে যায়, তারপর প্রোডাক্টের পুরো ডেটা আসে — নিচের
  // setModal কলব্যাকগুলো cur.id === id চেক করে, তাই মাঝে অন্য প্রোডাক্ট এডিটে গেলে
  // দেরিতে আসা পুরনো রেসপন্স ভুল প্রোডাক্টে বসবে না।
  function handleEdit(id: number) {
    setModal({ mode: 'edit', id, product: undefined });
    getProductById(id)
      .then((product) => {
        setModal((cur) => (cur && cur.mode === 'edit' && cur.id === id ? { ...cur, product: product || undefined } : cur));
      })
      .catch(() => {
        showToastRef.current('❌ প্রোডাক্ট লোড ব্যর্থ হয়েছে');
        setModal((cur) => (cur && cur.mode === 'edit' && cur.id === id ? null : cur));
      });
  }

  if (!data) return <ProductsSkeleton />;

  const editingProduct = modal?.mode === 'edit' ? modal.product : undefined;
  const editingLoading = modal?.mode === 'edit' && !modal.product;

  return (
    <div>
      <ProductsTable
        rows={data.rows}
        total={data.total}
        page={page}
        pageSize={pageSize}
        onPageSizeChange={(n) => {
          setPageSize(n);
          setPage(1);
        }}
        loading={loading}
        query={query}
        catFilter={catFilter}
        counts={counts}
        categories={categories}
        onQueryChange={setQuery}
        onCatChange={(c) => {
          setCatFilter(c);
          setPage(1);
        }}
        onPageChange={setPage}
        onEdit={handleEdit}
        onAdd={() => setModal({ mode: 'add' })}
        onReordered={(rows) => void mutate<ProductsPageResult>(key, (d) => (d ? { ...d, rows } : d), { revalidate: false })}
        onChanged={() => {
          reload();
        }}
      />

      {editingLoading && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-[2px]">
          <div className="flex items-center gap-2.5 rounded-full bg-white px-5 py-3 shadow-sh1">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px] animate-spin text-brand-light">
              <path d="M21 12a9 9 0 1 1-3-6.7" />
              <path d="M21 4v5h-5" />
            </svg>
            <span className="font-body text-[13px] font-extrabold text-ink">লোড হচ্ছে…</span>
          </div>
        </div>
      )}

      {modal && !editingLoading && (
        <ProductModal
          categories={categories}
          editingProduct={editingProduct}
          initialState={
            editingProduct
              ? productToFormState(editingProduct)
              : emptyFormState((modal.mode === 'add' && modal.initialCat) || categories[0]?.id || 'rgb')
          }
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
