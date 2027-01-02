export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-[900px] space-y-3">
      <div className="rounded-[24px] border border-white/90 bg-white p-4 shadow-sh1">
        <div className="h-5 w-32 animate-pulse rounded-brand bg-black/[.06]" />
        <div className="mt-2 h-3.5 w-60 animate-pulse rounded-brand bg-black/[.06]" />
        <div className="mt-3 flex gap-2">
          <div className="h-7 w-24 animate-pulse rounded-full bg-black/[.06]" />
          <div className="h-7 w-28 animate-pulse rounded-full bg-black/[.06]" />
          <div className="ml-auto h-9 w-36 animate-pulse rounded-full bg-black/[.06]" />
        </div>
      </div>
      <div className="flex gap-1 rounded-full border border-white/90 bg-white p-1 shadow-sh1">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-10 flex-1 animate-pulse rounded-full bg-black/[.06]" />
        ))}
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-40 animate-pulse rounded-[24px] border border-white/90 bg-white shadow-sh1" />
      ))}
    </div>
  );
}
