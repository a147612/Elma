import { INK_COLORS, INK_LABEL, noteNamesOf, type Palette } from '../../lib/annot/model';
import { penOnlyActive, setTools, TOOLS, useTools, type Size, type Tool } from '../../lib/annot/tools';
import { useSettings } from '../../lib/settings';
import type { InkColor } from '../../lib/types';
import { Switch } from '../Bits';
import { IconBack, IconForward, IconRedo, IconUndo } from '../Icons';

type Props = {
  palette: Palette;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onDone: () => void;
  /** Page controls for the bottom bar; the side panel leaves them to the viewer. */
  page?: { cur: number; total: number; prev: () => void; next: () => void };
};

const HINT: Partial<Record<Tool, string>> = {
  box: '拖曳框出重點，放開後可以加一行標籤。',
  cover: '拖曳框出要遮掉的地方，例如簡化時不彈的音。原譜檔案不會被改動。',
  eraser: '劃過要擦掉的標註。',
  lasso: '圈起來可以移動或刪除；點一下選一個。',
  text: '點一下譜面開始打字；點已有的文字可以修改。',
};

const SIZE_LABEL: Record<Size, string> = { s: '小', m: '中', l: '大' };
const PEN_SIZE_LABEL: Record<Size, string> = { s: '細', m: '中', l: '粗' };
const FINGERS = ['1', '2', '3', '4', '5'];

/** Annotation tools: the 標註 tab of the side panel, or a bar along the bottom. */
export function AnnotToolbar({ variant, ...p }: Props & { variant: 'panel' | 'bar' }) {
  return variant === 'panel' ? <Panel {...p} /> : <Bar {...p} />;
}

function Panel(p: Props) {
  const t = useTools();
  return (
    <div className="annot-panel">
      <div className="annot-panel__head">
        <span className="form-section-label" style={{ margin: 0 }}>
          工具
        </span>
        <UndoRedo {...p} />
      </div>
      <div className="annot-tools annot-tools--grid" role="toolbar" aria-label="標註工具">
        <ToolButtons />
      </div>
      <Options palette={p.palette} />
      {HINT[t.tool] && <p className="annot-hint">{HINT[t.tool]}</p>}
      <PencilRow />
      <p className="annot-hint" style={{ marginTop: 'auto' }}>
        標註只畫在エルマ裡，原本的 PDF／圖片不會被改到；可以在上方分別開關每一層。
      </p>
      <button className="btn btn--primary btn--block" onClick={p.onDone}>
        完成
      </button>
    </div>
  );
}

function Bar(p: Props) {
  return (
    <div className="annot-bar" role="toolbar" aria-label="標註工具">
      <div className="annot-bar__top">
        <UndoRedo {...p} />
        <div className="annot-tools annot-tools--icons">
          <ToolButtons icons />
        </div>
        <div className="annot-bar__end">
          {p.page && p.page.total > 1 && (
            <div className="annot-pager">
              <button className="icon-btn" aria-label="上一頁" onClick={p.page.prev} disabled={p.page.cur <= 1}>
                <IconBack size={18} />
              </button>
              <span>
                {p.page.cur}/{p.page.total}
              </span>
              <button className="icon-btn" aria-label="下一頁" onClick={p.page.next} disabled={p.page.cur >= p.page.total}>
                <IconForward size={18} />
              </button>
            </div>
          )}
          <button className="annot-done" onClick={p.onDone}>
            完成
          </button>
        </div>
      </div>
      <div className="annot-bar__row annot-bar__options">
        <div className="annot-options-scroll">
          <Options palette={p.palette} inline />
          <PencilChip />
        </div>
      </div>
    </div>
  );
}

function UndoRedo({ canUndo, canRedo, onUndo, onRedo }: Props) {
  return (
    <div className="annot-undo">
      <button className="icon-btn" aria-label="復原" onClick={onUndo} disabled={!canUndo}>
        <IconUndo size={20} />
      </button>
      <button className="icon-btn" aria-label="重做" onClick={onRedo} disabled={!canRedo}>
        <IconRedo size={20} />
      </button>
    </div>
  );
}

function ToolButtons({ icons }: { icons?: boolean }) {
  const t = useTools();
  const settings = useSettings();
  return (
    <>
      {TOOLS.map(({ id, label }) => (
        <button key={id} className="annot-tool" aria-pressed={t.tool === id} aria-label={icons ? label : undefined} onClick={() => setTools({ tool: id })}>
          <ToolIcon tool={id} name={noteNamesOf(settings.noteNames)[0]} />
          <span className="annot-tool__label">{label}</span>
        </button>
      ))}
    </>
  );
}

/** One small drawing per tool, so all nine fit in a row on a phone without scrolling. */
function ToolIcon({ tool, name }: { tool: Tool; name: string }) {
  const svg = (body: React.ReactNode) => (
    <svg className="annot-tool__icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {body}
    </svg>
  );
  switch (tool) {
    case 'pen':
      return svg(
        <>
          <path d="M4 20l1-4.2L16.4 4.4a2.1 2.1 0 0 1 3 3L8.2 19z" />
          <path d="m14.6 6.2 3 3" />
        </>,
      );
    case 'highlighter':
      return svg(
        <>
          <path d="m14.5 3.5 6 6-7.5 7.5H9.5L8 15.5V12z" />
          <path d="M8.6 16.4 6 19h3.5l1.3-1.3" />
          <path d="M13.5 20.5h7" />
        </>,
      );
    case 'box':
      return svg(<rect x="3.5" y="6.5" width="17" height="11" rx="2.5" />);
    case 'finger':
      return <span className="annot-tool__glyph garamond">1</span>;
    case 'name':
      return <span className="annot-tool__glyph annot-tool__glyph--name">{name}</span>;
    case 'text':
      return <span className="annot-tool__glyph garamond">Aa</span>;
    case 'cover':
      return svg(
        <>
          <rect x="3" y="8.5" width="18" height="7" rx="1" />
          <path d="M8.5 8.5 6 15.5M13.5 8.5 11 15.5M18.5 8.5 16 15.5" />
        </>,
      );
    case 'eraser':
      return svg(
        <>
          <path d="m7.5 20-3.6-3.6a2 2 0 0 1 0-2.8l9.2-9.2a2 2 0 0 1 2.8 0l3.7 3.7a2 2 0 0 1 0 2.8L11.5 20z" />
          <path d="M7.5 20H20M8.8 9.3l5.9 5.9" />
        </>,
      );
    case 'lasso':
      return svg(
        <>
          <ellipse cx="12" cy="10" rx="8.5" ry="6" strokeDasharray="3 2.7" />
          <path d="M7.5 15.2c.4 1.8-.3 3.4-1.8 4.8" />
        </>,
      );
  }
}

function Colors({ value, onPick, palette, only }: { value: InkColor; onPick: (c: InkColor) => void; palette: Palette; only?: InkColor[] }) {
  return (
    <div className="annot-colors" role="radiogroup" aria-label="顏色">
      {(only ?? INK_COLORS).map((c) => (
        <button
          key={c}
          role="radio"
          aria-checked={value === c}
          aria-label={INK_LABEL[c]}
          className="annot-color"
          style={{ background: palette[c] }}
          onClick={() => onPick(c)}
        />
      ))}
    </div>
  );
}

function Sizes({ value, onPick, labels }: { value: Size; onPick: (s: Size) => void; labels: Record<Size, string> }) {
  return (
    <div className="annot-seg" role="radiogroup" aria-label="大小">
      {(['s', 'm', 'l'] as Size[]).map((s) => (
        <button key={s} role="radio" aria-checked={value === s} onClick={() => onPick(s)}>
          {labels[s]}
        </button>
      ))}
    </div>
  );
}

function Options({ palette, inline }: { palette: Palette; inline?: boolean }) {
  const t = useTools();
  const settings = useSettings();
  const group = (label: string, body: React.ReactNode) =>
    inline ? (
      <div className="annot-opt" key={label}>
        {body}
      </div>
    ) : (
      <div className="annot-opt" key={label}>
        <span className="annot-opt__label">{label}</span>
        {body}
      </div>
    );
  switch (t.tool) {
    case 'pen':
      return (
        <>
          {group('筆的顏色', <Colors value={t.penColor} onPick={(c) => setTools({ penColor: c })} palette={palette} />)}
          {group('粗細', <Sizes value={t.penSize} onPick={(s) => setTools({ penSize: s })} labels={PEN_SIZE_LABEL} />)}
        </>
      );
    case 'highlighter':
      return group('顏色', <Colors value={t.hlColor} onPick={(c) => setTools({ hlColor: c })} palette={palette} only={['yellow', 'blue', 'green', 'warm']} />);
    case 'text':
      return (
        <>
          {group('文字顏色', <Colors value={t.textColor} onPick={(c) => setTools({ textColor: c })} palette={palette} />)}
          {group('大小', <Sizes value={t.labelSize} onPick={(s) => setTools({ labelSize: s })} labels={SIZE_LABEL} />)}
        </>
      );
    case 'finger':
      return (
        <>
          {group(
            '指法',
            <div className="annot-keys" role="radiogroup" aria-label="指法">
              {FINGERS.map((f) => (
                <button key={f} role="radio" aria-checked={t.finger === f} className="annot-key annot-key--finger" style={{ color: palette.fing }} onClick={() => setTools({ finger: f })}>
                  {f}
                </button>
              ))}
            </div>,
          )}
          {group('大小', <Sizes value={t.labelSize} onPick={(s) => setTools({ labelSize: s })} labels={SIZE_LABEL} />)}
        </>
      );
    case 'name': {
      const names = noteNamesOf(settings.noteNames);
      return (
        <>
          {group(
            '音名',
            <div className="annot-keys" role="radiogroup" aria-label="音名">
              {names.map((n, i) => (
                <button key={n} role="radio" aria-checked={t.nameStep === i} className="annot-key" onClick={() => setTools({ nameStep: i })}>
                  {n}
                </button>
              ))}
            </div>,
          )}
          {group(
            '升降',
            <div className="annot-seg" role="radiogroup" aria-label="升降">
              {[
                [-1, '♭'],
                [0, '♮'],
                [1, '♯'],
              ].map(([v, l]) => (
                <button key={v} role="radio" aria-checked={t.nameAlt === v} onClick={() => setTools({ nameAlt: v as number })}>
                  {l}
                </button>
              ))}
            </div>,
          )}
          {group('大小', <Sizes value={t.labelSize} onPick={(s) => setTools({ labelSize: s })} labels={SIZE_LABEL} />)}
        </>
      );
    }
    default:
      return inline && HINT[t.tool] ? <span className="annot-hint annot-hint--inline">{HINT[t.tool]}</span> : null;
  }
}

function PencilRow() {
  const t = useTools();
  if (!t.penSeen) return null;
  return (
    <div className="settings-row" style={{ padding: '8px 0', minHeight: 0, background: 'transparent' }}>
      <span style={{ fontSize: 14 }}>
        只用 Apple Pencil 畫
        <span className="hint">手指可以翻頁、捲動</span>
      </span>
      <Switch label="只用 Apple Pencil 畫" checked={penOnlyActive(t)} onChange={(on) => setTools({ penOnly: on })} />
    </div>
  );
}

function PencilChip() {
  const t = useTools();
  if (!t.penSeen) return null;
  const on = penOnlyActive(t);
  return (
    <button className="annot-pencil" aria-pressed={on} onClick={() => setTools({ penOnly: !on })}>
      {on ? '只用筆畫' : '手指也能畫'}
    </button>
  );
}
