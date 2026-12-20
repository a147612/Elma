import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MetroConfig } from '../../lib/metronome/engine';
import { useTick } from '../../lib/metronome/engine';
import {
  accentLabel,
  BEAT_NOTE_GLYPH,
  METERS,
  quarterBpm,
  subLabel,
  tapTempo,
  tempoMark,
  type BeatNote,
} from '../../lib/metronome/meter';
import { meterOfConfig } from '../../lib/metronome/prefs';
import { SOUNDS } from '../../lib/metronome/sounds';
import { metronome } from '../../lib/metronome/engine';
import type { Score } from '../../lib/types';
import { Switch } from '../Bits';
import { IconChevronDown } from '../Icons';
import { Roll } from '../Roll';
import { reduced } from '../../lib/motion';
import { useMetro, type MetroMode } from './useMetro';

type Props = {
  mode: MetroMode;
  score?: Score | null;
};

/** The full metronome: beat dots, tempo, settings, tap and start. */
export function MetronomeControls({ mode, score }: Props) {
  const m = useMetro(mode, score);
  const c = m.cfg;
  const meter = meterOfConfig(c);
  const [open, setOpen] = useState<string | null>(null);
  const taps = useRef<number[]>([]);
  const isScore = mode === 'score' && !!score;
  const mark = tempoMark(quarterBpm(m.bpm, c.note));

  const step = (dir: number) => {
    if (isScore) m.setPct(m.pct + dir * 5);
    else m.apply({ bpm: c.bpm + dir });
  };

  const onTap = () => {
    const r = tapTempo(taps.current, performance.now());
    taps.current = r.taps;
    if (r.bpm) m.apply({ bpm: r.bpm });
  };

  const row = (id: string, label: ReactNode, value: ReactNode, body?: ReactNode) => (
    <div className="metro-row" key={id}>
      <button className="metro-row__head" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)} disabled={!body}>
        <span>{label}</span>
        <span className="metro-row__value">
          {value}
          {body && <IconChevronDown size={16} style={{ transform: open === id ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }} />}
        </span>
      </button>
      {open === id && body && <div className="metro-row__body">{body}</div>}
    </div>
  );

  return (
    <div className="metro">
      <BeatDots cfg={c} active={m.active} onCycle={(i) => m.apply({ accents: c.accents.map((a, j) => (j === i ? (a === 1 ? 2 : a === 2 ? 0 : 1) : a)) })} />

      <div className="metro-tempo">
        <HoldButton className="metro-step" label="減慢" onStep={() => step(-1)}>
          −
        </HoldButton>
        <div className="metro-tempo__num">
          <BpmNumber bpm={m.bpm} note={c.note} onSet={(n) => m.apply({ bpm: n })} />
          <span className="metro-tempo__mark">
            <span className="garamond" style={{ fontStyle: 'italic', fontSize: 18 }}>
              {mark.it}
            </span>{' '}
            · {mark.zh}
          </span>
        </div>
        <HoldButton className="metro-step" label="加快" onStep={() => step(1)}>
          +
        </HoldButton>
      </div>
      {isScore && (
        <p className="metro-pct">
          原速的 {m.pct}% · 每按一下 ±5%
          {m.pct !== 100 && (
            <button className="link-btn" onClick={() => m.setPct(100)}>
              回到原速
            </button>
          )}
        </p>
      )}

      <div className="metro-rows">
        {isScore &&
          row(
            'tempo',
            '譜上速度',
            m.hasTempo ? `${BEAT_NOTE_GLYPH[c.note]} = ${m.tempo}` : '尚未設定',
            <div className="metro-inline">
              <Stepper value={m.tempo} onChange={(v) => m.setScoreTempo(v)} min={20} max={300} />
              <span className="hint">存成這首曲子的速度；上面的 % 是練習時的快慢。</span>
            </div>,
          )}
        {row(
          'meter',
          '拍號',
          isScore ? `${meter.sig}${score?.timeSig ? '' : '（未設定）'}` : meter.sig,
          <div className="chips">
            {METERS.map((sig) => (
              <button key={sig} className={`chip chip--small${meter.sig === sig ? ' chip--on' : ''}`} onClick={() => (isScore ? m.setScoreMeter(sig) : m.setFreeMeter(sig))}>
                {sig}
              </button>
            ))}
            {isScore && <span className="hint" style={{ width: '100%' }}>會存成這首曲子的拍號。</span>}
          </div>,
        )}
        {row(
          'sub',
          '細分拍',
          subLabel(c.sub, c.note),
          <div className="chips">
            {meter.subs.map((s) => (
              <button key={s} className={`chip chip--small${c.sub === s ? ' chip--on' : ''}`} onClick={() => m.apply({ sub: s })}>
                {subLabel(s, c.note)}
              </button>
            ))}
          </div>,
        )}
        {row(
          'sound',
          '音色',
          SOUNDS.find((s) => s.id === c.sound)?.label,
          <div className="chips">
            {SOUNDS.map((s) => (
              <button
                key={s.id}
                className={`chip chip--small${c.sound === s.id ? ' chip--on' : ''}`}
                onClick={() => {
                  m.apply({ sound: s.id });
                  if (!m.active) metronome.preview(s.id);
                }}
              >
                {s.label}
              </button>
            ))}
          </div>,
        )}
        {row(
          'accent',
          '重音',
          accentLabel(c.accents),
          <div className="metro-inline">
            <span className="hint">點上面的圓點切換：一般 → 重音 → 靜音。</span>
            <button className="link-btn" onClick={() => m.apply({ accents: meter.accents.slice() })}>
              重設
            </button>
          </div>,
        )}
        {isScore &&
          row(
            'count',
            '預備小節',
            c.countIn ? `${c.countIn} 小節` : '不用',
            <div className="chips">
              {[0, 1, 2].map((n) => (
                <button key={n} className={`chip chip--small${c.countIn === n ? ' chip--on' : ''}`} onClick={() => m.apply({ countIn: n })}>
                  {n ? `${n} 小節` : '不用'}
                </button>
              ))}
            </div>,
          )}
        {!isScore && <RampRow cfg={c} apply={m.apply} />}
        <div className="metro-row">
          <div className="metro-row__head metro-row__head--static">
            <span>音量</span>
            <input
              type="range"
              aria-label="音量"
              min={0}
              max={1}
              step={0.05}
              value={c.volume}
              onChange={(e) => m.apply({ volume: Number(e.target.value) })}
              style={{ width: '55%', accentColor: 'var(--link)' }}
            />
          </div>
        </div>
      </div>

      <div className="metro-actions">
        <button className="btn metro-tap" onClick={onTap}>
          點擊測速 Tap
        </button>
        <button className="btn btn--primary metro-play" onClick={m.toggle} aria-pressed={m.active}>
          {m.active ? '停止' : '開始'}
        </button>
      </div>
    </div>
  );
}

export function BeatDots({ cfg, active, onCycle, small }: { cfg: MetroConfig; active: boolean; onCycle?: (i: number) => void; small?: boolean }) {
  const tick = useTick();
  const current = active && tick ? tick.beat : -1;
  const counting = active && !!tick?.countIn;
  // Each beat swells and settles as it sounds (the first of the bar more). The tick
  // comes from the audio clock, so the pulse stays with the click.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active || !tick || tick.sub !== 0 || reduced()) return;
    const dot = row.current?.children[tick.beat] as HTMLElement | undefined;
    if (!dot) return;
    const strong = cfg.accents[tick.beat] === 2;
    dot.animate([{ transform: `scale(${strong ? 1.55 : 1.3})` }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick?.at]);
  return (
    <div className={`beat-dots${small ? ' beat-dots--small' : ''}`}>
      {!small && <span className={`beat-dots__count${counting ? ' is-on' : ''}`}>預備</span>}
      <div ref={row} className="beat-dots__row" role={onCycle ? 'group' : undefined} aria-label={onCycle ? '每一拍的重音，點一下切換' : undefined}>
        {cfg.accents.map((a, i) => {
          const cls = `beat-dot beat-dot--${a === 2 ? 'strong' : a === 0 ? 'mute' : 'beat'}${current === i ? ' is-now' : ''}${counting ? ' is-count' : ''}`;
          return onCycle ? (
            <button key={i} className={cls} aria-label={`第 ${i + 1} 拍：${a === 2 ? '重音' : a === 0 ? '靜音' : '一般'}`} onClick={() => onCycle(i)} />
          ) : (
            <span key={i} className={cls} />
          );
        })}
      </div>
    </div>
  );
}

function BpmNumber({ bpm, note, onSet }: { bpm: number; note: BeatNote; onSet: (n: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(String(bpm));
  useEffect(() => setText(String(bpm)), [bpm]);
  if (editing)
    return (
      <input
        className="metro-bpm metro-bpm--input"
        inputMode="numeric"
        autoFocus
        aria-label="速度"
        value={text}
        onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 3))}
        onBlur={() => {
          setEditing(false);
          if (Number(text)) onSet(Number(text));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
    );
  return (
    <button className="metro-bpm" onClick={() => setEditing(true)} aria-label={`速度 ${BEAT_NOTE_GLYPH[note]} = ${bpm}，點一下輸入`}>
      <span className="metro-bpm__note">{BEAT_NOTE_GLYPH[note]}</span>
      <Roll value={bpm} />
    </button>
  );
}

/** A button that repeats while held. */
export function HoldButton({ onStep, label, className, children }: { onStep: () => void; label: string; className?: string; children: ReactNode }) {
  const timers = useRef<{ t?: ReturnType<typeof setTimeout>; i?: ReturnType<typeof setInterval> }>({});
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  const stop = () => {
    clearTimeout(timers.current.t);
    clearInterval(timers.current.i);
  };
  useEffect(() => stop, []);
  return (
    <button
      className={className}
      aria-label={label}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        stepRef.current();
        stop();
        timers.current.t = setTimeout(() => {
          timers.current.i = setInterval(() => stepRef.current(), 90);
        }, 450);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          stepRef.current();
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

function Stepper({ value, onChange, min, max }: { value: number; onChange: (v: number) => void; min: number; max: number }) {
  return (
    <div className="stepper">
      <HoldButton className="stepper__btn" label="減少" onStep={() => onChange(Math.max(min, value - 1))}>
        −
      </HoldButton>
      <span className="stepper__value garamond">{value}</span>
      <HoldButton className="stepper__btn" label="增加" onStep={() => onChange(Math.min(max, value + 1))}>
        +
      </HoldButton>
    </div>
  );
}

function RampRow({ cfg, apply }: { cfg: MetroConfig; apply: (p: Partial<MetroConfig>) => void }) {
  const r = cfg.ramp;
  const set = (patch: Partial<MetroConfig['ramp']>) => apply({ ramp: { ...r, ...patch } });
  return (
    <div className="metro-row">
      <div className="metro-row__head metro-row__head--static">
        <span>
          漸進加速
          <span className="hint">
            每 {r.every} 小節 +{r.step}，到 {r.target} 停
          </span>
        </span>
        <Switch label="漸進加速" checked={r.on} onChange={(on) => set({ on, target: on && r.target <= cfg.bpm ? Math.min(300, cfg.bpm + 20) : r.target })} />
      </div>
      {r.on && (
        <div className="metro-row__body">
          <div className="metro-inline">
            <span className="hint">每</span>
            {[2, 4, 8, 16].map((n) => (
              <button key={n} className={`chip chip--small${r.every === n ? ' chip--on' : ''}`} onClick={() => set({ every: n })}>
                {n} 小節
              </button>
            ))}
          </div>
          <div className="metro-inline">
            <span className="hint">加快</span>
            {[1, 2, 5].map((n) => (
              <button key={n} className={`chip chip--small${r.step === n ? ' chip--on' : ''}`} onClick={() => set({ step: n })}>
                +{n}
              </button>
            ))}
          </div>
          <div className="metro-inline">
            <span className="hint">到</span>
            <Stepper value={r.target} onChange={(v) => set({ target: v })} min={20} max={300} />
            <span className="hint">停</span>
          </div>
        </div>
      )}
    </div>
  );
}
