import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  areaW,
  BANNER_RATIO,
  clampView,
  COVER_RATIO,
  fitView,
  isSoft,
  mixView,
  placeIn,
  rubberView,
  zMax,
  zoomAbout,
  type CropView,
  type Pic,
} from '../lib/coverCrop';
import { hold } from '../lib/busy';
import { EASE, EASE_SHEET, exitGhost, reduced, spring, type Spring } from '../lib/motion';
import { IconClose, IconMinus, IconPlus } from './Icons';

// 調整封面: after choosing a picture (or 調整範圍 on 編輯分類), choose which 16:9 part
// of it the category's cover shows. One finger drags, two fingers zoom, a double tap
// goes 1× ↔ 2×; past the edges it gives a little and springs back, so the frame is
// never left blank. Previews show the library tile and the category banner as they
// will look; dragging the banner preview up and down picks the banner's band.
//
// Phones: a full screen that slides up. Phone on its side: stage left, controls on a
// rail on the right. Tablets and computers: a dialog with the previews on the right,
// mouse wheel / trackpad pinch to zoom at the pointer, and keys.

type Variant = 'phone' | 'land' | 'desk';
const DESK = '(min-width: 700px) and (min-height: 520px)';
const LAND = '(orientation: landscape)';
const variantNow = (): Variant => (matchMedia(DESK).matches ? 'desk' : matchMedia(LAND).matches ? 'land' : 'phone');
function useVariant(): Variant {
  return useSyncExternalStore((fn) => {
    const qs = [matchMedia(DESK), matchMedia(LAND)];
    qs.forEach((q) => q.addEventListener('change', fn));
    return () => qs.forEach((q) => q.removeEventListener('change', fn));
  }, variantNow);
}

type Pt = { x: number; y: number };

/** The gestures and drawing, on the DOM directly: a finger moving should not re-render React. */
class CropEngine {
  v: CropView;
  private raw: CropView;
  private f = { x: 0, y: 0, w: 1, h: 1 };
  private ptrs = new Map<number, Pt>();
  private g: { base: CropView; pts: Pt[] } | null = null;
  private down: (Pt & { t: number; moved: boolean }) | null = null;
  private lastTap: (Pt & { t: number }) | null = null;
  private anim: Spring | null = null;
  private moveTimer = 0;
  private boxes = new Map<HTMLElement, { w: number; h: number }>();
  private gesture: { base: CropView; at: Pt } | null = null;
  private off: (() => void)[] = [];

  private stage: HTMLElement;
  private frame: HTMLElement;
  private inImg: HTMLElement;
  private outImg: HTMLElement;
  private band: HTMLElement;
  private range: HTMLInputElement;
  private val: HTMLElement;
  private bannerBox: HTMLElement;
  private previews: HTMLElement[];

  constructor(
    private root: HTMLElement,
    private pic: Pic,
    start: CropView,
    private cb: { done: (v: CropView) => void; cancel: () => void },
  ) {
    const q = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
    this.stage = q('.cc__stage');
    this.frame = q('.cc__frame');
    this.inImg = q('.cc__frame .cc__img');
    this.outImg = q('.cc__img--out');
    this.band = q('.cc__band');
    this.range = q<HTMLInputElement>('.cc__range');
    this.val = q('.cc__val');
    this.bannerBox = q('.cc-cv[data-kind="banner"]');
    this.previews = [...root.querySelectorAll<HTMLElement>('.cc-cv')];
    this.v = clampView(pic, start);
    this.raw = this.v;
    const ro = new ResizeObserver((entries) => {
      let stage = false;
      for (const e of entries) {
        const el = e.target as HTMLElement;
        if (el === this.stage) stage = true;
        else this.boxes.set(el, { w: el.clientWidth, h: el.clientHeight });
      }
      if (stage) this.layout();
      else this.render();
    });
    ro.observe(this.stage);
    this.previews.forEach((p) => ro.observe(p));
    this.off.push(() => ro.disconnect());
    this.bind();
    this.layout();
  }

  destroy() {
    this.anim?.stop();
    clearTimeout(this.moveTimer);
    this.off.forEach((fn) => fn());
  }

  get value(): CropView {
    return clampView(this.pic, this.v);
  }

  /** Screen pixels per picture pixel at zoom z. */
  private scale(z = this.v.z) {
    return this.f.w / areaW(this.pic, z);
  }

  layout() {
    const sw = this.stage.clientWidth;
    const sh = this.stage.clientHeight;
    if (!sw || !sh) return;
    const pad = this.root.classList.contains('cc--phone') ? 20 : 28;
    const w = Math.max(120, Math.min(sw - pad * 2, sh * 0.64 * COVER_RATIO, 560));
    const h = w / COVER_RATIO;
    this.f = { w, h, x: (sw - w) / 2, y: (sh - h) / 2 };
    Object.assign(this.frame.style, { left: `${this.f.x}px`, top: `${this.f.y}px`, width: `${w}px`, height: `${h}px` });
    this.render();
  }

  render() {
    const { f, pic } = this;
    const v = this.v;
    const s = this.scale();
    const cw = f.w / s;
    const ch = f.h / s;
    const x = -(v.cx - cw / 2) * s;
    const y = -(v.cy - ch / 2) * s;
    for (const [im, ox, oy] of [
      [this.inImg, 0, 0],
      [this.outImg, f.x, f.y],
    ] as const) {
      im.style.width = `${pic.w * s}px`;
      im.style.height = `${pic.h * s}px`;
      im.style.transform = `translate3d(${x + ox}px, ${y + oy}px, 0)`;
    }
    const bandH = f.w / BANNER_RATIO;
    const fy = Math.min(1, Math.max(0, v.fy));
    this.band.style.height = `${bandH}px`;
    this.band.style.top = `${(f.h - bandH) * fy}px`;
    const zm = zMax(pic);
    const z = Math.min(zm, Math.max(1, v.z));
    this.range.value = String(z);
    this.range.style.setProperty('--p', `${zm > 1 ? ((z - 1) / (zm - 1)) * 100 : 0}%`);
    this.val.textContent = `${z.toFixed(1)}×`;
    this.root.classList.toggle('is-soft', isSoft(pic, v));
    this.bannerBox.setAttribute('aria-valuenow', String(Math.round(fy * 100)));
    const shown = clampView(pic, v);
    for (const p of this.previews) {
      const box = this.boxes.get(p);
      const img = p.firstElementChild as HTMLElement | null;
      if (!box || !box.w || !box.h || !img) continue;
      const r = placeIn(pic, shown, box.w, box.h, p.dataset.kind === 'banner');
      img.style.width = `${r.w}px`;
      img.style.height = `${r.h}px`;
      img.style.transform = `translate3d(${r.x}px, ${r.y}px, 0)`;
    }
  }

  private moving(on: boolean) {
    clearTimeout(this.moveTimer);
    if (on) this.root.classList.add('is-moving', 'is-touched');
    else this.moveTimer = window.setTimeout(() => this.root.classList.remove('is-moving'), 450);
  }

  /** Back to the nearest allowed view, or to `to`: a spring, carrying on from where it is. */
  settle(to = clampView(this.pic, this.v), k = 380) {
    this.anim?.stop();
    this.anim = null;
    const from = { ...this.v };
    const same = Math.abs(from.z - to.z) < 1e-4 && Math.abs(from.cx - to.cx) < 0.05 && Math.abs(from.cy - to.cy) < 0.05 && Math.abs(from.fy - to.fy) < 1e-4;
    if (same || reduced()) {
      this.v = to;
      this.render();
      this.moving(false);
      return;
    }
    this.moving(true);
    // The spring runs 0 → 1000 (its stopping point is in pixels); the view follows it.
    this.anim = spring({
      from: 0,
      to: 1000,
      k,
      onUpdate: (e) => {
        this.v = mixView(from, to, e / 1000);
        this.render();
      },
      onDone: () => {
        this.anim = null;
        this.v = to;
        this.render();
        this.moving(false);
      },
    });
  }

  private now(v: CropView) {
    this.anim?.stop();
    this.anim = null;
    this.v = clampView(this.pic, v);
    this.moving(true);
    this.render();
    this.moving(false);
  }

  nudge(factor: number) {
    const base = clampView(this.pic, this.v);
    const z = Math.min(zMax(this.pic), Math.max(1, base.z * factor));
    this.root.classList.add('is-touched');
    this.settle(clampView(this.pic, zoomAbout(this.pic, base, this.f.w, 0, 0, z)), 520);
  }

  reset() {
    this.root.classList.remove('is-touched');
    this.settle(fitView(this.pic), 520);
  }

  done() {
    this.anim?.stop();
    this.cb.done(this.value);
  }

  setBand(fy: number) {
    this.anim?.stop();
    this.anim = null;
    this.v = { ...clampView(this.pic, this.v), fy: Math.min(1, Math.max(0, fy)) };
    this.root.classList.add('is-touched');
    this.render();
  }

  /** A pointer's place, from the frame's centre. */
  private rel(e: { clientX: number; clientY: number }): Pt {
    const r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left - this.f.x - this.f.w / 2, y: e.clientY - r.top - this.f.y - this.f.h / 2 };
  }

  private rebase() {
    this.g = { base: { ...this.raw }, pts: [...this.ptrs.values()].slice(0, 2).map((p) => ({ ...p })) };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private on(el: EventTarget, type: string, fn: (e: any) => void, opts?: AddEventListenerOptions | boolean) {
    el.addEventListener(type, fn, opts);
    this.off.push(() => el.removeEventListener(type, fn, opts));
  }

  private bind() {
    const st = this.stage;
    const { pic } = this;

    this.on(st, 'pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.anim?.stop();
      this.anim = null;
      try {
        st.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointer */
      }
      if (!this.ptrs.size) {
        this.raw = { ...this.v };
        this.down = { t: performance.now(), ...this.rel(e), moved: false };
      }
      this.ptrs.set(e.pointerId, this.rel(e));
      if (this.ptrs.size > 2) return;
      this.rebase();
      this.moving(true);
    });

    this.on(st, 'pointermove', (e: PointerEvent) => {
      if (!this.ptrs.has(e.pointerId) || !this.g) return;
      this.ptrs.set(e.pointerId, this.rel(e));
      const pts = [...this.ptrs.values()].slice(0, 2);
      const { base, pts: p0 } = this.g;
      const s0 = this.scale(base.z);
      if (pts.length === 1 || p0.length === 1) {
        const dx = pts[0].x - p0[0].x;
        const dy = pts[0].y - p0[0].y;
        if (this.down && Math.hypot(pts[0].x - this.down.x, pts[0].y - this.down.y) > 6) this.down.moved = true;
        this.raw = { ...base, cx: base.cx - dx / s0, cy: base.cy - dy / s0 };
      } else {
        if (this.down) this.down.moved = true;
        const d0 = Math.hypot(p0[0].x - p0[1].x, p0[0].y - p0[1].y) || 1;
        const d1 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const m0 = { x: (p0[0].x + p0[1].x) / 2, y: (p0[0].y + p0[1].y) / 2 };
        const m1 = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const z = base.z * (d1 / d0);
        const s1 = this.scale(z);
        // The picture point that was under the fingers' midpoint stays under it.
        this.raw = { ...base, z, cx: base.cx + m0.x / s0 - m1.x / s1, cy: base.cy + m0.y / s0 - m1.y / s1 };
      }
      this.v = rubberView(pic, this.raw, this.f.w);
      this.render();
    });

    const up = (e: PointerEvent) => {
      if (!this.ptrs.delete(e.pointerId)) return;
      if (this.ptrs.size) {
        // One finger left of a pinch: carry on dragging from here.
        this.raw = { ...this.v };
        this.rebase();
        return;
      }
      this.g = null;
      const now = performance.now();
      const d = this.down;
      if (d && e.type === 'pointerup' && !d.moved && now - d.t < 300) {
        const last = this.lastTap;
        if (last && now - last.t < 340 && Math.hypot(d.x - last.x, d.y - last.y) < 30) {
          this.lastTap = null;
          const base = clampView(pic, this.v);
          const z = base.z > 1.05 ? 1 : Math.min(2, zMax(pic));
          this.settle(clampView(pic, zoomAbout(pic, base, this.f.w, d.x, d.y, z)), 520);
          return;
        }
        this.lastTap = { t: now, x: d.x, y: d.y };
      }
      this.settle();
    };
    this.on(st, 'pointerup', up);
    this.on(st, 'pointercancel', up);

    // Mouse wheel, and trackpad pinch in Chrome / Firefox (a wheel with ctrlKey).
    this.on(
      st,
      'wheel',
      (e: WheelEvent) => {
        e.preventDefault();
        const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
        const base = clampView(pic, this.v);
        const z = Math.min(zMax(pic), Math.max(1, base.z * Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0022))));
        const p = this.rel(e);
        this.root.classList.add('is-touched');
        this.now(zoomAbout(pic, base, this.f.w, p.x, p.y, z));
      },
      { passive: false },
    );
    // Trackpad pinch in Safari on a Mac. (On an iPhone the fingers already arrive as pointers.)
    type GestureLike = Event & { scale: number; clientX: number; clientY: number };
    this.on(st, 'gesturestart', (e: GestureLike) => {
      e.preventDefault();
      this.gesture = this.ptrs.size ? null : { base: clampView(pic, this.v), at: this.rel(e) };
    });
    this.on(st, 'gesturechange', (e: GestureLike) => {
      e.preventDefault();
      const g = this.gesture;
      if (!g) return;
      const z = Math.min(zMax(pic), Math.max(1, g.base.z * e.scale));
      this.root.classList.add('is-touched');
      this.now(zoomAbout(pic, g.base, this.f.w, g.at.x, g.at.y, z));
    });
    this.on(st, 'gestureend', (e: GestureLike) => {
      e.preventDefault();
      this.gesture = null;
    });

    this.on(this.range, 'input', () => {
      const base = clampView(pic, this.v);
      this.root.classList.add('is-touched');
      this.now(zoomAbout(pic, base, this.f.w, 0, 0, Number(this.range.value)));
    });

    // Drag the banner preview up and down to choose which band the banner shows.
    const bn = this.bannerBox;
    let drag: { id: number; y0: number; fy0: number } | null = null;
    this.on(bn, 'pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try {
        bn.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointer */
      }
      drag = { id: e.pointerId, y0: e.clientY, fy0: clampView(pic, this.v).fy };
    });
    this.on(bn, 'pointermove', (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const box = this.boxes.get(bn);
      if (!box) return;
      const slack = Math.max(box.w, box.h * COVER_RATIO) / COVER_RATIO - box.h;
      if (slack <= 0) return;
      this.setBand(drag.fy0 - (e.clientY - drag.y0) / slack);
    });
    const end = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) drag = null;
    };
    this.on(bn, 'pointerup', end);
    this.on(bn, 'pointercancel', end);

    // Keys work wherever the focus is inside 調整封面, and nothing behind it hears them
    // (編輯分類 would close on Esc).
    this.on(
      window,
      'keydown',
      (e: KeyboardEvent) => {
        if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
        const t = e.target as HTMLElement | null;
        const stop = () => {
          e.preventDefault();
          e.stopPropagation();
        };
        if (e.key === 'Escape') {
          stop();
          return this.cb.cancel();
        }
        if (e.key === 'Enter') {
          if (t?.closest?.('button')) return; // a focused button presses itself
          stop();
          return this.done();
        }
        if (t === bn && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          stop();
          return this.setBand(clampView(pic, this.v).fy + (e.key === 'ArrowUp' ? -1 : 1) * (e.shiftKey ? 0.25 : 0.05));
        }
        if (e.key === '+' || e.key === '=') return stop(), this.nudge(1.25);
        if (e.key === '-' || e.key === '_') return stop(), this.nudge(0.8);
        if (e.key === '0') return stop(), this.reset();
        if (t === this.range || t === bn) return; // the slider moves itself
        const step = (e.shiftKey ? 32 : 8) / this.scale();
        const move: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
        const m = move[e.key];
        if (!m) return;
        stop();
        this.root.classList.add('is-touched');
        const base = clampView(pic, this.v);
        this.now({ ...base, cx: base.cx + m[0], cy: base.cy + m[1] });
      },
      true,
    );
  }
}

type Props = {
  /** The original picture and its size. */
  pic: Pic & { blob: Blob };
  start: CropView;
  /** The category's name, for the sidebar preview. */
  name: string;
  onDone: (v: CropView) => void;
  onCancel: () => void;
};

export function CoverCropper({ pic, start, name, onDone, onCancel }: Props) {
  const variant = useVariant();
  const desk = variant === 'desk';
  const scrimRef = useRef<HTMLDivElement>(null);
  const bgRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const eng = useRef<CropEngine | null>(null);
  const cb = useRef({ onDone, onCancel });
  cb.current = { onDone, onCancel };
  const [url, setUrl] = useState<string | undefined>();
  const zm = zMax(pic);
  // A mouse or trackpad (not a finger on a tablet): mention the wheel and the keys.
  const [fine] = useState(() => matchMedia('(hover: hover) and (pointer: fine)').matches);

  // No update reload while choosing the crop.
  useEffect(() => hold('sheet'), []);
  useEffect(() => {
    const u = URL.createObjectURL(pic.blob);
    setUrl(u);
    // Later than the closing slide: its copy still shows the picture.
    return () => void setTimeout(() => URL.revokeObjectURL(u), 1500);
  }, [pic.blob]);

  useLayoutEffect(() => {
    const e = new CropEngine(rootRef.current!, pic, start, {
      done: (v) => cb.current.onDone(v),
      cancel: () => cb.current.onCancel(),
    });
    eng.current = e;
    return () => {
      e.destroy();
      eng.current = null;
    };
    // The picture and start are fixed for one opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A turn of the phone or a resized window changes the layout around the stage.
  useLayoutEffect(() => {
    eng.current?.layout();
  }, [variant]);

  // Focus inside, so keys work at once; back to where it was afterwards.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    stageRef.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);

  // Coming and going: slides up like a sheet on a phone; the dialog fades in on a computer.
  useLayoutEffect(() => {
    const scrim = scrimRef.current;
    const root = rootRef.current;
    const bg = bgRef.current;
    if (!scrim || !root || !bg) return;
    const full = variantNow() !== 'desk';
    if (reduced()) scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
    else if (full) root.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: 360, easing: EASE_SHEET });
    else {
      bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      root.animate([{ transform: 'scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: EASE });
    }
    return () =>
      exitGhost(
        scrim,
        (ghost) => {
          const r = ghost.querySelector<HTMLElement>('.cc');
          const b = ghost.querySelector<HTMLElement>('.cc-scrim__bg');
          if (reduced() || !r || !b) return [{ opacity: 1 }, { opacity: 0 }];
          if (full) r.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], { duration: 280, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
          else {
            b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
            r.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(.96)', opacity: 0 }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
          }
          return [{ opacity: 1 }, { opacity: 1 }];
        },
        { duration: reduced() ? 160 : full ? 290 : 160 },
      );
  }, []);

  const img = <img src={url} alt="" draggable={false} />;
  return createPortal(
    <div ref={scrimRef} className={`cc-scrim cc-scrim--${variant}`}>
      <div ref={bgRef} className="cc-scrim__bg" />
      <div ref={rootRef} className={`cc cc--${variant}`} role="dialog" aria-modal="true" aria-labelledby="cc-title" tabIndex={-1}>
        <div className="cc__bar">
          <button className="btn btn--small cc__text cc__phone-only" onClick={onCancel}>
            取消
          </button>
          <h2 className="cc__title" id="cc-title">
            調整封面
          </h2>
          <button className="btn btn--small btn--primary cc__phone-only" onClick={() => eng.current?.done()}>
            完成
          </button>
          <button className="icon-btn cc__desk-only" aria-label="關閉" onClick={onCancel} style={{ color: 'var(--sub)' }}>
            <IconClose size={22} />
          </button>
        </div>
        <div
          ref={stageRef}
          className="cc__stage"
          tabIndex={0}
          role="group"
          aria-label="封面範圍。拖動調整位置，方向鍵微調，加號和減號縮放。"
        >
          <img className="cc__img cc__img--out" src={url} alt="" draggable={false} />
          <div className="cc__frame">
            <img className="cc__img" src={url} alt="" draggable={false} />
            <div className="cc__grid" />
            <div className="cc__band">
              <span>橫幅</span>
            </div>
          </div>
          <div className="cc__chip cc__soft">再放大會有點糊</div>
          <div className="cc__chip cc__hint">{fine ? '拖動調整位置，滾輪縮放' : '單指拖動，兩指縮放'}</div>
        </div>
        <div className="cc__prev">
          <div className="cc-pv cc-pv--tile">
            <span className="cc-cv" data-kind="tile">
              {img}
            </span>
            <span className="cc-pv__cap">{desk ? '分類卡' : '譜庫'}</span>
          </div>
          <div className="cc-pv cc-pv--banner">
            <span
              className="cc-cv cc-cv--drag"
              data-kind="banner"
              role="slider"
              tabIndex={0}
              aria-label="橫幅位置"
              aria-orientation="vertical"
              aria-valuemin={0}
              aria-valuemax={100}
              title="上下拖可以調整橫幅位置"
            >
              {img}
            </span>
            <span className="cc-pv__cap">{desk ? '分類頁橫幅，可上下拖' : '分類頁，可上下拖'}</span>
          </div>
          <div className="cc-pv cc-pv--thumb cc__desk-only">
            <span className="cc-cv" data-kind="thumb">
              {img}
            </span>
            <b className="ellipsis">{name || '分類'}</b>
            <span className="cc-pv__cap">側欄</span>
          </div>
        </div>
        <div className="cc__zoom">
          <button className="icon-btn" aria-label="縮小" onClick={() => eng.current?.nudge(0.8)}>
            <IconMinus size={20} />
          </button>
          <input className="cc__range" type="range" min={1} max={zm.toFixed(2)} step={0.01} defaultValue={start.z} disabled={zm <= 1.001} aria-label="縮放" />
          <button className="icon-btn" aria-label="放大" onClick={() => eng.current?.nudge(1.25)}>
            <IconPlus size={20} />
          </button>
          <output className="cc__val">1.0×</output>
          <button className="btn btn--small cc__text cc__phone-only" onClick={() => eng.current?.reset()}>
            重設
          </button>
        </div>
        <div className="cc__foot cc__desk-only">
          <button className="btn btn--small" onClick={() => eng.current?.reset()}>
            重設
          </button>
          {fine && <span className="cc__keys">方向鍵微調 · ＋ − 縮放 · Enter 完成</span>}
          <span style={{ flex: 1 }} />
          <button className="btn" onClick={onCancel}>
            取消
          </button>
          <button className="btn btn--primary" onClick={() => eng.current?.done()}>
            完成
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
