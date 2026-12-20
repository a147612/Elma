import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 24, ...rest }: P, strokeWidth = 1.6): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    ...rest,
  };
}

export const IconHome = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" />
  </svg>
);
export const IconLibrary = (p: P) => (
  <svg {...base(p)}>
    <rect x="3.5" y="4" width="5" height="16" rx="1" />
    <rect x="9.5" y="4" width="5" height="16" rx="1" />
    <path d="m15.5 5.6 3.4-.9 3.3 14.6-3.4.9z" />
  </svg>
);
export const IconJournal = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 6.5C10 5 7 4.5 3.5 5v14c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v14" />
  </svg>
);
export const IconMetronome = (p: P) => (
  <svg {...base(p)}>
    <path d="M9.5 3h5L19 21H5z" />
    <path d="M7.4 16h9.2" />
    <path d="m12 13.5 5-8" />
  </svg>
);
export const IconSettings = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="10" cy="17" r="2" />
  </svg>
);
export const IconSearch = (p: P) => (
  <svg {...base(p, 1.8)}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </svg>
);
export const IconFilter = (p: P) => (
  <svg {...base(p, 1.8)}>
    <path d="M4 6h16M7 12h10M10 18h4" />
  </svg>
);
export const IconPlus = (p: P) => (
  <svg {...base(p, 1.8)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const IconMinus = (p: P) => (
  <svg {...base(p, 1.8)}>
    <path d="M5 12h14" />
  </svg>
);
/** 調整範圍: two crop corners. */
export const IconCrop = (p: P) => (
  <svg {...base(p, 2)}>
    <path d="M6 2v16h16M2 6h16v16" />
  </svg>
);
export const IconBack = (p: P) => (
  <svg {...base(p, 2)}>
    <path d="m15 5-7 7 7 7" />
  </svg>
);
export const IconForward = (p: P) => (
  <svg {...base(p, 2)}>
    <path d="m9 5 7 7-7 7" />
  </svg>
);
export const IconClose = (p: P) => (
  <svg {...base(p, 1.8)}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const IconPlay = ({ size = 18, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
    <path d="M8 5.5v13l11-6.5z" />
  </svg>
);
export const IconHeart = ({ filled, ...p }: P & { filled?: boolean }) => (
  <svg {...base(p, 1.6)} fill={filled ? 'currentColor' : 'none'}>
    <path d="M12 20.5s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 8a4.2 4.2 0 0 1 7.5 2.5c0 5.4-7.5 10-7.5 10z" />
  </svg>
);
export const IconInfo = (p: P) => (
  <svg {...base(p, 1.7)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5M12 7.6v.1" />
  </svg>
);
export const IconCamera = (p: P) => (
  <svg {...base(p, 1.7)}>
    <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" />
    <circle cx="12" cy="12.5" r="3.5" />
  </svg>
);
export const IconFile = (p: P) => (
  <svg {...base(p, 1.7)}>
    <path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
    <path d="M14 3v5h5" />
  </svg>
);
export const IconImage = (p: P) => (
  <svg {...base(p, 1.7)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <circle cx="9" cy="10" r="1.8" />
    <path d="m4 18 5-5 3.5 3.5L15 14l5 4.5" />
  </svg>
);
export const IconShare = (p: P) => (
  <svg {...base(p, 1.7)}>
    <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" />
    <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
  </svg>
);
export const IconPages = (p: P) => (
  <svg {...base(p, 1.7)}>
    <rect x="3.5" y="5" width="7.5" height="14" rx="1" />
    <rect x="13" y="5" width="7.5" height="14" rx="1" />
  </svg>
);
export const IconPage = (p: P) => (
  <svg {...base(p, 1.7)}>
    <rect x="6.5" y="4" width="11" height="16" rx="1" />
  </svg>
);
export const IconTrash = (p: P) => (
  <svg {...base(p, 1.7)}>
    <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />
  </svg>
);
export const IconEdit = (p: P) => (
  <svg {...base(p, 1.7)}>
    <path d="M14.5 5.5 18.5 9.5 9 19H5v-4z" />
    <path d="m13 7 4 4" />
  </svg>
);
export const IconCloud = (p: P) => (
  <svg {...base(p, 1.7)}>
    <path d="M7 18.5h10.5a4 4 0 0 0 .4-8A6 6 0 0 0 6.3 9.6 4.5 4.5 0 0 0 7 18.5z" />
  </svg>
);
export const IconDownload = (p: P) => (
  <svg {...base(p, 1.7)}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
  </svg>
);
export const IconSidebar = (p: P) => (
  <svg {...base(p, 1.7)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M14.5 4.5v15" />
  </svg>
);
export const IconChevronDown = (p: P) => (
  <svg {...base(p, 1.8)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);
export const IconUndo = (p: P) => (
  <svg {...base(p, 1.8)}>
    <path d="M9 7 4.5 11.5 9 16" />
    <path d="M5 11.5h9.5a5 5 0 0 1 0 10H12" />
  </svg>
);
export const IconRedo = (p: P) => (
  <svg {...base(p, 1.8)}>
    <path d="m15 7 4.5 4.5L15 16" />
    <path d="M19 11.5H9.5a5 5 0 0 0 0 10H12" />
  </svg>
);
export const IconPen = (p: P) => (
  <svg {...base(p, 1.6)}>
    <path d="M15.5 4.5 19.5 8.5 9 19H5v-4z" />
    <path d="m13 7 4 4" />
  </svg>
);
export const IconStop = ({ size = 18, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
    <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />
  </svg>
);
export const IconCopy = (p: P) => (
  <svg {...base(p, 1.7)}>
    <rect x="8" y="8" width="12" height="12" rx="2" />
    <path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" />
  </svg>
);
/** 𝄋 Segno (music fonts on phones draw it too small to read on a button). */
export const IconSegno = (p: P) => (
  <svg {...base(p, 1.8)}>
    <path d="M15.6 7.6c-.4-1.6-1.9-2.6-3.6-2.6-2 0-3.5 1.2-3.5 2.8 0 3.7 7 2.6 7 6.5 0 1.7-1.6 3-3.6 3-1.8 0-3.1-.9-3.6-2.5" />
    <path d="M7 19 17 5" />
    <circle cx="6.6" cy="12.6" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="17.4" cy="11.4" r="1.5" fill="currentColor" stroke="none" />
  </svg>
);
/** 𝄌 Coda. */
export const IconCoda = (p: P) => (
  <svg {...base(p, 1.8)}>
    <ellipse cx="12" cy="12" rx="5" ry="6.3" />
    <path d="M12 2.5v19M3.5 12h17" />
  </svg>
);
/** 跟彈: listening to the piano. */
export const IconMic = (p: P) => (
  <svg {...base(p, 1.6)}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
  </svg>
);
/** 練習: going round a stretch again. */
export const IconLoop = (p: P) => (
  <svg {...base(p, 1.6)}>
    <path d="M17 4l3 3-3 3" />
    <path d="M20 7H8a4 4 0 0 0-4 4v1M7 20l-3-3 3-3" />
    <path d="M4 17h12a4 4 0 0 0 4-4v-1" />
  </svg>
);
/** A MIDI piano (keys). */
export const IconKeys = (p: P) => (
  <svg {...base(p, 1.5)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M8 5v14M12 5v14M16 5v14" />
    <path d="M6.5 5v7h3V5M14.5 5v7h3V5" fill="currentColor" />
  </svg>
);
