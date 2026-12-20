import { useEffect } from 'react';
import { useBlobUrl } from '../hooks/useBlobUrl';
import type { Score } from '../lib/types';
import { reduced } from '../lib/motion';

/** First page of a score; a drawn staff sketch until the image is here. */
export function ScoreThumb({ score, className = '', style }: { score: Score; className?: string; style?: React.CSSProperties }) {
  const ref = score.thumbId ? { id: score.thumbId, role: 'thumb' as const, mime: 'image/jpeg', size: 0 } : null;
  const url = useBlobUrl(ref, score.id, true);
  // Scores imported from MusicXML get a picture of their first engraved page.
  const engrave = !score.thumbId && !!score.music && score.source === 'musicxml';
  // Scores Claude added (エルマ MCP) come without one: draw it from the first page.
  const fromPage = !score.thumbId && score.source !== 'musicxml' && score.files.length > 0;
  useEffect(() => {
    if (engrave) void import('../lib/music/thumb').then((m) => m.ensureMusicThumb(score));
    else if (fromPage) void import('../lib/music/thumb').then((m) => m.ensurePageThumb(score));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engrave, fromPage, score.id]);
  return (
    <span className={`thumb ${className}`} style={style} data-thumb={score.id}>
      {url ? <img src={url} alt="" draggable={false} onLoad={fadeIn} /> : <Sketch seed={score.id} />}
    </span>
  );
}

/** The picture fades in over its sketch instead of popping in. */
function fadeIn(e: React.SyntheticEvent<HTMLImageElement>) {
  if (!reduced()) e.currentTarget.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
}

function Sketch({ seed }: { seed: string }) {
  const n = [...seed].reduce((a, c) => a + c.charCodeAt(0), 0);
  const ys = [5, 9, 13, 1, 17];
  const y = (i: number) => ys[(n + i * 3) % ys.length];
  return (
    <span className="thumb__sketch" aria-hidden="true">
      <span style={{ height: 3, width: '60%', alignSelf: 'center', borderRadius: 2, background: 'var(--staff)' }} />
      {[0, 1].map((row) => (
        <svg key={row} viewBox="0 0 80 18" width="100%" height="18">
          <g stroke="var(--staff)" strokeWidth="0.6">
            <path d="M0 1h80M0 5h80M0 9h80M0 13h80M0 17h80" />
          </g>
          <g fill="var(--ink)">
            {[12, 30, 48, 66].map((x, i) => (
              <ellipse key={x} cx={x} cy={y(i + row)} rx="2.4" ry="1.8" />
            ))}
          </g>
        </svg>
      ))}
    </span>
  );
}
