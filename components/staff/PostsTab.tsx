'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { addPost, approvePost, listPosts, redraftNow, redraftPost, rejectPost, savePostCaptions, uploadPostImage, type PostView } from '@/app/actions/staff';
import { useToast } from '@/components/admin/Toast';
import { BTN, BTN_DANGER, BTN_LIGHT, BTN_SKY, Chips, Empty, ErrorNote, INPUT, Loading, MICRO, PANEL, Pill, Thumb } from '@/components/uddoog/ui';
import { POST_KINDS, type Captions, type PostKind, type PostRow } from '@/lib/staff/types';

const STATUS: Record<string, { label: string; tone: 'gray' | 'sky' | 'green' | 'amber' | 'red' }> = {
  planned: { label: 'লেখা হবে', tone: 'gray' },
  needs_image: { label: 'আপনার ছবি দরকার', tone: 'amber' },
  review: { label: 'অনুমোদনের অপেক্ষায়', tone: 'sky' },
  approved: { label: 'অনুমোদিত', tone: 'green' },
  publishing: { label: 'প্রকাশ হচ্ছে', tone: 'sky' },
  published: { label: 'প্রকাশিত', tone: 'green' },
  failed: { label: 'ব্যর্থ', tone: 'red' },
  rejected: { label: 'বাতিল', tone: 'gray' },
  expired: { label: 'মেয়াদ শেষ', tone: 'gray' },
  archived: { label: 'সংরক্ষিত', tone: 'gray' },
  missed: { label: 'মিসড', tone: 'amber' },
  needs_attention: { label: 'হোল্ড (দেখুন)', tone: 'red' },
};

const when = (iso: string) => new Date(iso).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const kindLabel = (k: string) => POST_KINDS.find((x) => x.id === k)?.label ?? k;
const toLocalInput = (iso: string) => new Date(new Date(iso).getTime() + 6 * 3600_000).toISOString().slice(0, 16);
const fromLocalInput = (v: string) => new Date(`${v}:00+06:00`).toISOString();

function PostCard({ post, onChanged }: { post: PostRow; onChanged: () => void }) {
  const { showToast } = useToast();
  const [caps, setCaps] = useState<Captions>(post.captions || {});
  const [tab, setTab] = useState<'facebook' | 'instagram' | 'threads'>('facebook');
  const [busy, setBusy] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [at, setAt] = useState(toLocalInput(post.scheduled_for));
  const fileRef = useRef<HTMLInputElement>(null);
  const editable = ['planned', 'needs_image', 'review', 'approved'].includes(post.status);
  const st = STATUS[post.status] ?? STATUS.planned;
  const image = post.final_image_url || post.image_url;

  const run = async (name: string, fn: () => Promise<{ ok: boolean; message: string }>, refresh = true) => {
    setBusy(name);
    try {
      const r = await fn();
      showToast(r.message);
      if (r.ok && refresh) onChanged();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'ব্যর্থ');
    } finally {
      setBusy('');
    }
  };

  const copy = async (text: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(msg);
    } catch {
      showToast('কপি করা যায়নি, নিজে নির্বাচন করে কপি করুন');
    }
  };

  const upload = (f: File | undefined) => {
    if (!f) return;
    const fd = new FormData();
    fd.set('id', post.id);
    fd.set('file', f);
    void run('upload', () => uploadPostImage(fd));
  };

  return (
    <div className={PANEL}>
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={st.tone}>{st.label}</Pill>
        <Pill>{kindLabel(post.kind)}</Pill>
        <span className="font-body text-[12px] font-semibold text-muted">{when(post.scheduled_for)}</span>
      </div>
      {post.topic && <p className="mt-2 font-body text-[14px] font-extrabold text-ink">{post.topic}</p>}

      {post.notes.length > 0 && (
        <ul className="mt-2 space-y-1">
          {post.notes.filter((n) => n.level !== 'reject').map((n, i) => (
            <li key={i} className={`rounded-xl px-3 py-1.5 font-body text-[12px] font-semibold ${n.level === 'red' ? 'bg-red-50 text-danger' : 'bg-amber-50 text-[#92400E]'}`}>{n.text}</li>
          ))}
        </ul>
      )}

      {post.status === 'planned' ? (
        <p className="mt-3 font-body text-[12.5px] font-medium text-muted">কর্মী এটা লেখার লাইনে আছে। {post.error ? `শেষ সমস্যা: ${post.error}` : ''}</p>
      ) : (
        <>
          {post.kind !== 'blog' && (
            <div className="mt-3">
              <Chips items={[{ id: 'facebook', label: 'Facebook' }, { id: 'instagram', label: 'Instagram' }, { id: 'threads', label: 'Threads' }]} value={tab} onChange={setTab} />
              <textarea
                value={caps[tab] || ''}
                disabled={!editable}
                onChange={(e) => setCaps({ ...caps, [tab]: e.target.value })}
                rows={tab === 'facebook' ? 9 : 5}
                className="mt-2 w-full rounded-[18px] border border-border-base/80 bg-surface-muted/50 p-3.5 font-body text-[13px] font-medium leading-relaxed text-ink focus:bg-white"
              />
              <p className="mt-1 font-body text-[11px] font-semibold text-muted">{(caps[tab] || '').length} অক্ষর</p>
            </div>
          )}

          {post.status === 'needs_image' && post.image_prompt && (
            <div className="mt-3 rounded-[20px] border border-amber-200 bg-amber-50/60 p-3.5">
              <p className={MICRO}>ছবির জন্য (Gemini অ্যাপে)</p>
              <div className="mt-2 flex items-start gap-3">
                {post.image_source_url && <Thumb src={post.image_source_url} />}
                <p className="min-w-0 flex-1 whitespace-pre-wrap break-words font-body text-[12px] font-medium text-ink">{post.image_prompt}</p>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={BTN_SKY} onClick={() => copy(post.image_prompt!, 'প্রম্পট কপি হয়েছে')}>প্রম্পট কপি</button>
                {post.image_source_url && <a className={BTN_LIGHT} href={post.image_source_url} target="_blank" rel="noopener noreferrer" download>প্রোডাক্টের ছবি খুলুন</a>}
                <button type="button" className={BTN} disabled={busy === 'upload'} onClick={() => fileRef.current?.click()}>{busy === 'upload' ? 'আপলোড হচ্ছে…' : 'বানানো ছবি আপলোড'}</button>
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
              </div>
            </div>
          )}

          {image && (
            <div className="mt-3 flex items-start gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image} alt="" className="h-40 w-40 rounded-[18px] border border-border-base/70 bg-white object-cover" />
              {editable && post.status !== 'approved' && post.image_prompt && (
                <button type="button" className={BTN_LIGHT} onClick={() => fileRef.current?.click()}>ছবি বদলান</button>
              )}
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
          )}

          {post.sources.length > 0 && (
            <details className="mt-3 font-body text-[12px] text-muted">
              <summary className="cursor-pointer font-extrabold">তথ্যসূত্র ({post.sources.length})</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">{post.sources.map((s) => <li key={s.url}><a className="text-[#0F6FC6] underline" href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></li>)}</ul>
            </details>
          )}

          {Object.keys(post.results || {}).length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {Object.entries(post.results).map(([k, r]) => <Pill key={k} tone={r.skipped ? 'amber' : r.ok ? 'green' : 'red'}>{k}{r.skipped ? ` (বাদ: ${r.reason || 'ছবি নেই'})` : r.ok ? ' ✓' : ` ✗ ${r.error?.slice(0, 50) || ''}`}</Pill>)}
            </div>
          )}
          {post.error && <p className="mt-2 font-body text-[12px] font-semibold text-danger">{post.error}</p>}
        </>
      )}

      {editable && (
        <div className="mt-3 space-y-2.5 border-t border-border-base/60 pt-3">
          <label className="flex flex-wrap items-center gap-2 font-body text-[12px] font-extrabold text-ink">
            প্রকাশের সময় (ঢাকা)
            <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={`${INPUT} !h-10 !w-auto`} disabled={post.status === 'approved'} />
          </label>
          {rejecting ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="কেন বাতিল? (পরের পোস্টে এটা মাথায় রাখা হবে)" className={INPUT} />
              <button type="button" className={BTN_DANGER} disabled={!!busy} onClick={() => run('reject', () => rejectPost(post.id, reason))}>বাতিল নিশ্চিত</button>
              <button type="button" className={BTN_LIGHT} onClick={() => setRejecting(false)}>থাক</button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {post.status !== 'approved' && (
                <button type="button" className={BTN} disabled={!!busy} onClick={() => run('approve', async () => {
                  const s = await savePostCaptions(post.id, caps);
                  if (!s.ok) return s;
                  return approvePost(post.id, fromLocalInput(at));
                })}>{busy === 'approve' ? '…' : post.status === 'needs_image' ? 'ছবি ছাড়াই অনুমোদন' : 'অনুমোদন দিন'}</button>
              )}
              <button type="button" className={BTN_SKY} disabled={!!busy} onClick={() => run('save', () => savePostCaptions(post.id, caps))}>সেভ</button>
              <button type="button" className={BTN_LIGHT} disabled={!!busy} onClick={() => run('redraft', () => redraftNow(post.id))}>{busy === 'redraft' ? 'লেখা হচ্ছে…' : 'আবার লিখুন'}</button>
              <button type="button" className={BTN_DANGER} onClick={() => setRejecting(true)}>বাতিল</button>
            </div>
          )}
        </div>
      )}
      {post.status === 'failed' && (
        <div className="mt-3 flex gap-2">
          <button type="button" className={BTN} disabled={!!busy} onClick={() => run('retry', () => approvePost(post.id))}>আবার প্রকাশের চেষ্টা</button>
          <button type="button" className={BTN_LIGHT} disabled={!!busy} onClick={() => run('re', () => redraftPost(post.id))}>নতুন করে লেখান</button>
        </div>
      )}
    </div>
  );
}

export default function PostsTab({ onChanged }: { onChanged: () => void }) {
  const [view, setView] = useState<PostView>('today');
  const [posts, setPosts] = useState<PostRow[] | null>(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<PostKind>('tips');
  const [when2, setWhen2] = useState('');
  const { showToast } = useToast();

  const load = useCallback(() => {
    listPosts(view).then((p) => { setPosts(p); setError(''); }).catch((e) => setError(e instanceof Error ? e.message : 'লোড হয়নি'));
  }, [view]);

  useEffect(() => { setPosts(null); load(); }, [load]);
  const changed = () => { load(); onChanged(); };

  return (
    <div className="space-y-3">
      <Chips items={[{ id: 'today', label: 'আজকের' }, { id: 'upcoming', label: 'আসছে' }, { id: 'history', label: 'ইতিহাস' }]} value={view as 'today' | 'upcoming' | 'history'} onChange={(v) => setView(v)} />
      {error && <ErrorNote>{error}</ErrorNote>}
      {!posts && !error && <Loading />}
      {posts && posts.length === 0 && <Empty title="এখানে কোনো পোস্ট নেই" hint={view === 'today' ? 'AI কর্মী চালু থাকলে সকালে নিজে খসড়া বানাবে।' : undefined} />}
      {posts?.map((p) => <PostCard key={p.id + p.updated_at} post={p} onChanged={changed} />)}

      <details className={PANEL}>
        <summary className="cursor-pointer font-body text-[13px] font-extrabold text-ink">+ আলাদা একটা পোস্ট যোগ করুন</summary>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <select value={kind} onChange={(e) => setKind(e.target.value as PostKind)} className={`${INPUT} select-chevron`}>
            {POST_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
          <input type="datetime-local" value={when2} onChange={(e) => setWhen2(e.target.value)} className={INPUT} />
          <button type="button" className={BTN} onClick={async () => {
            if (!when2) return showToast('সময় বাছুন');
            const r = await addPost(kind, fromLocalInput(when2));
            showToast(r.message);
            if (r.ok) changed();
          }}>যোগ</button>
        </div>
      </details>
    </div>
  );
}
