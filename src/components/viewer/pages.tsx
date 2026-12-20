import { useEffect, useRef, useState, type ReactNode } from 'react';
import { renderPage, type PDFDocumentProxy } from '../../lib/pdf';
import { getBlob } from '../../lib/sync/sync';
import type { FileRef } from '../../lib/types';
import { reduced } from '../../lib/motion';
import { StaffSkeleton } from './Skeleton';

// ---- PDF render cache -----------------------------------------------------------
//
// Rendered pages are kept as canvases (a few at a time) so turning back and
// forth is instant, and the next page is rendered ahead of time.

type Cache = { done: Map<string, HTMLCanvasElement>; inflight: Map<string, Promise<HTMLCanvasElement>>; aspects: Map<number, number> };
const caches = new WeakMap<PDFDocumentProxy, Cache>();
const MAX_CACHED = 8;

function cacheFor(doc: PDFDocumentProxy): Cache {
  let c = caches.get(doc);
  if (!c) {
    c = { done: new Map(), inflight: new Map(), aspects: new Map() };
    caches.set(doc, c);
  }
  return c;
}

export function renderCached(doc: PDFDocumentProxy, n: number, w: number, h: number): Promise<HTMLCanvasElement> {
  const c = cacheFor(doc);
  const key = `${n}:${Math.round(w)}x${Math.round(h)}`;
  const hit = c.done.get(key);
  if (hit) {
    c.done.delete(key);
    c.done.set(key, hit);
    return Promise.resolve(hit);
  }
  const running = c.inflight.get(key);
  if (running) return running;
  const p = renderPage(doc, n, w, h).then((canvas) => {
    c.inflight.delete(key);
    c.done.set(key, canvas);
    while (c.done.size > MAX_CACHED) c.done.delete(c.done.keys().next().value!);
    return canvas;
  });
  p.catch(() => c.inflight.delete(key));
  c.inflight.set(key, p);
  return p;
}

export function prefetch(doc: PDFDocumentProxy, pages: number[], w: number, h: number) {
  const t = setTimeout(() => {
    for (const n of pages) {
      if (n >= 1 && n <= doc.numPages) {
        void pdfAspect(doc, n).then((a) => {
          const size = fit(w, h, a);
          return renderCached(doc, n, size.w, size.h);
        });
      }
    }
  }, 200);
  return () => clearTimeout(t);
}

export async function pdfAspect(doc: PDFDocumentProxy, n: number): Promise<number> {
  const c = cacheFor(doc);
  const known = c.aspects.get(n);
  if (known) return known;
  const page = await doc.getPage(n);
  const v = page.getViewport({ scale: 1 });
  const a = v.width / v.height;
  c.aspects.set(n, a);
  return a;
}

export function fit(boxW: number, boxH: number, aspect: number) {
  let w = boxW;
  let h = w / aspect;
  if (h > boxH) {
    h = boxH;
    w = h * aspect;
  }
  return { w: Math.max(1, Math.floor(w)), h: Math.max(1, Math.floor(h)) };
}

// ---- page components ---------------------------------------------------------------

export type PageSource = { kind: 'pdf'; doc: PDFDocumentProxy } | { kind: 'images'; files: FileRef[]; ownerId: string };

type PageProps = {
  src: PageSource;
  n: number;
  /** Box to fit into. With fitWidth the height follows the page. */
  boxW: number;
  boxH: number;
  fitWidth?: boolean;
  /** Render only when true (lazy pages in scroll mode). */
  active?: boolean;
  showNumber?: boolean;
  /** Drawn on top of the page (annotations), sized to the page. */
  overlay?: (s: { w: number; h: number; aspect: number }) => ReactNode;
  /** Extra class on the paper (vt-paper: the page that opens out of its thumbnail). */
  paperClass?: string;
};

export function SheetPage(props: PageProps) {
  return props.src.kind === 'pdf' ? <PdfPage {...props} doc={props.src.doc} /> : <ImagePage {...props} src={props.src} />;
}

function usePdfAspect(doc: PDFDocumentProxy, n: number) {
  const [a, setA] = useState<number | null>(() => cacheFor(doc).aspects.get(n) ?? cacheFor(doc).aspects.get(1) ?? null);
  useEffect(() => {
    let alive = true;
    void pdfAspect(doc, n).then((x) => alive && setA(x));
    return () => {
      alive = false;
    };
  }, [doc, n]);
  return a ?? 0.7071;
}

function PdfPage({ doc, n, boxW, boxH, fitWidth, active = true, showNumber, overlay, paperClass }: PageProps & { doc: PDFDocumentProxy }) {
  const aspect = usePdfAspect(doc, n);
  const size = fitWidth ? { w: Math.floor(boxW), h: Math.floor(boxW / aspect) } : fit(boxW, boxH, aspect);
  const holder = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    setFailed(false);
    renderCached(doc, n, size.w, size.h)
      .then((canvas) => {
        if (!alive || !holder.current) return;
        const fresh = holder.current.firstChild !== canvas && !holder.current.firstChild;
        holder.current.replaceChildren(canvas);
        // Drawn for the first time here: fade in over the blank page.
        if (fresh && !reduced()) canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
        setReady(true);
      })
      .catch((e) => {
        console.error(e);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [doc, n, size.w, size.h, active]);

  return (
    <div className={`sheet-page${paperClass ? ` ${paperClass}` : ''}`} style={{ width: size.w, height: size.h }} data-page={n}>
      <div ref={holder} className="sheet-page__img" style={{ width: '100%', height: '100%' }} />
      {!ready && <div className="sheet-page__loading">{failed ? '這一頁顯示不出來' : <StaffSkeleton />}</div>}
      {showNumber && <span className="sheet-page__num">— {n} —</span>}
      {overlay && ready && overlay({ ...size, aspect })}
    </div>
  );
}

function ImagePage({ src, n, boxW, boxH, fitWidth, active = true, showNumber, overlay, paperClass }: PageProps & { src: Extract<PageSource, { kind: 'images' }> }) {
  const ref = src.files[n - 1];
  const [url, setUrl] = useState<string | null>(null);
  const [aspect, setAspect] = useState(0.7071);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active || !ref) return;
    let alive = true;
    let u: string | null = null;
    getBlob(ref, src.ownerId)
      .then((b) => {
        if (!alive) return;
        u = URL.createObjectURL(b);
        setUrl(u);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [ref, src.ownerId, active]);

  const size = fitWidth ? { w: Math.floor(boxW), h: Math.floor(boxW / aspect) } : fit(boxW, boxH, aspect);
  return (
    <div className={`sheet-page${paperClass ? ` ${paperClass}` : ''}`} style={{ width: size.w, height: size.h }} data-page={n}>
      {url && (
        <img
          src={url}
          alt={`第 ${n} 頁`}
          draggable={false}
          className={loaded ? undefined : 'is-loading'}
          onLoad={(e) => {
            const i = e.currentTarget;
            if (i.naturalWidth && i.naturalHeight) setAspect(i.naturalWidth / i.naturalHeight);
            setLoaded(true);
          }}
        />
      )}
      {!loaded && <div className="sheet-page__loading">{error ?? <StaffSkeleton />}</div>}
      {showNumber && <span className="sheet-page__num">— {n} —</span>}
      {overlay && url && loaded && overlay({ ...size, aspect })}
    </div>
  );
}
