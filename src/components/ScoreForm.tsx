import { useState } from 'react';
import { useCategories } from '../hooks/useLibrary';
import { ALL_KEYS, COMMON_TIME_SIGS, MORE_TIME_SIGS, STATUS_LABEL, STATUS_ORDER, keyId, keyLabel, parseKeyId } from '../lib/music';
import { createCategory, type ScoreInput } from '../lib/repo';
import { toggleIn } from '../lib/filterStore';
import { DifficultyPicker, Switch } from './Bits';

type Props = {
  value: ScoreInput;
  onChange: (v: ScoreInput) => void;
  /** Batch import shares only the grouping fields. */
  compact?: boolean;
};

export function ScoreForm({ value: v, onChange, compact }: Props) {
  const set = (patch: Partial<ScoreInput>) => onChange({ ...v, ...patch });
  const cats = useCategories() ?? [];
  const [newCat, setNewCat] = useState<string | null>(null);
  const [tagText, setTagText] = useState(v.tags.join('、'));
  const timeSigs = [...COMMON_TIME_SIGS, ...MORE_TIME_SIGS];
  if (v.timeSig && !timeSigs.includes(v.timeSig)) timeSigs.push(v.timeSig);

  const addCategory = async () => {
    const name = (newCat ?? '').trim();
    if (!name) return setNewCat(null);
    const c = await createCategory(name, null);
    set({ categoryIds: [...v.categoryIds, c.id] });
    setNewCat(null);
  };

  return (
    <>
      {!compact && (
        <div>
          <p className="form-section-label">曲目</p>
          <div className="form-group">
            <div className="form-row">
              <label htmlFor="f-title">曲名</label>
              <input id="f-title" value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder="ただ君に晴れ" required />
            </div>
            <div className="form-row">
              <label htmlFor="f-reading">讀音</label>
              <input
                id="f-reading"
                value={v.reading ?? ''}
                onChange={(e) => set({ reading: e.target.value })}
                placeholder="ただきみにはれ・tada kimi ni hare"
              />
            </div>
            <div className="form-row">
              <label htmlFor="f-composer">作曲者</label>
              <input id="f-composer" value={v.composer ?? ''} onChange={(e) => set({ composer: e.target.value })} placeholder="ヨルシカ" />
            </div>
            <div className="form-row">
              <label htmlFor="f-arranger">編曲者</label>
              <input id="f-arranger" value={v.arranger ?? ''} onChange={(e) => set({ arranger: e.target.value })} />
            </div>
            <div className="form-row">
              <label htmlFor="f-origin">出處</label>
              <input id="f-origin" value={v.origin ?? ''} onChange={(e) => set({ origin: e.target.value })} placeholder="專輯、動畫、遊戲…" />
            </div>
          </div>
        </div>
      )}

      <div>
        <p className="form-section-label">分類</p>
        <div className="chips">
          {cats.map((c) => (
            <button
              type="button"
              key={c.id}
              className="chip chip--small"
              aria-pressed={v.categoryIds.includes(c.id)}
              onClick={() => set({ categoryIds: toggleIn(v.categoryIds, c.id) })}
            >
              {c.name}
            </button>
          ))}
          {newCat === null ? (
            <button type="button" className="chip chip--small" style={{ color: 'var(--link)' }} onClick={() => setNewCat('')}>
              ＋ 新分類
            </button>
          ) : (
            <span className="chip chip--small" style={{ paddingRight: 4 }}>
              <input
                autoFocus
                aria-label="新分類名稱"
                value={newCat}
                onChange={(e) => setNewCat(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void addCategory();
                  }
                }}
                onBlur={() => void addCategory()}
                placeholder="分類名稱"
                style={{ border: 'none', background: 'transparent', outline: 'none', width: 96, fontSize: 14 }}
              />
            </span>
          )}
        </div>
      </div>

      <div>
        <p className="form-section-label">練習</p>
        <div className="form-group">
          <div className="form-row">
            <span className="label">難度</span>
            <DifficultyPicker value={v.difficulty} onChange={(difficulty) => set({ difficulty })} />
          </div>
          <div className="form-row form-row--stack">
            <span className="label">練習狀態</span>
            <div className="seg" role="group" aria-label="練習狀態">
              {STATUS_ORDER.map((s) => (
                <button type="button" key={s} aria-pressed={v.status === s} onClick={() => set({ status: v.status === s ? null : s })}>
                  {STATUS_LABEL[s]}
                </button>
              ))}
            </div>
          </div>
          <div className="form-row" style={{ justifyContent: 'space-between' }}>
            <span>最愛</span>
            <Switch label="最愛" checked={!!v.favorite} onChange={(favorite) => set({ favorite })} />
          </div>
        </div>
      </div>

      {!compact && (
        <div>
          <p className="form-section-label">樂曲資訊</p>
          <div className="form-group">
            <div className="form-row">
              <label htmlFor="f-key">調性</label>
              <select
                id="f-key"
                value={v.key ? keyId(v.key) : ''}
                onChange={(e) => set({ key: e.target.value ? parseKeyId(e.target.value) : null })}
              >
                <option value="">未設定</option>
                <optgroup label="大調">
                  {ALL_KEYS.filter((k) => k.mode === 'major').map((k) => (
                    <option key={keyId(k)} value={keyId(k)}>
                      {keyLabel(k)}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="小調">
                  {ALL_KEYS.filter((k) => k.mode === 'minor').map((k) => (
                    <option key={keyId(k)} value={keyId(k)}>
                      {keyLabel(k)}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
            <div className="form-row">
              <label htmlFor="f-time">拍號</label>
              <select id="f-time" value={v.timeSig ?? ''} onChange={(e) => set({ timeSig: e.target.value || null })}>
                <option value="">未設定</option>
                {timeSigs.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-row">
              <label htmlFor="f-tempo">速度</label>
              <input
                id="f-tempo"
                type="number"
                inputMode="numeric"
                min={20}
                max={300}
                value={v.tempo ?? ''}
                onChange={(e) => set({ tempo: e.target.value ? Number(e.target.value) : null })}
                placeholder="♩ = 82"
              />
            </div>
            <div className="form-row">
              <label htmlFor="f-tags">標籤</label>
              <input
                id="f-tags"
                value={tagText}
                onChange={(e) => {
                  setTagText(e.target.value);
                  set({
                    tags: [
                      ...new Set(
                        e.target.value
                          .split(/[,，、\s]+/)
                          .map((t) => t.trim())
                          .filter(Boolean),
                      ),
                    ],
                  });
                }}
                placeholder="抒情、發表會（用逗號分開）"
              />
            </div>
            <div className="form-row form-row--stack">
              <label htmlFor="f-notes">備註</label>
              <textarea id="f-notes" rows={2} value={v.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
