import { useEffect, useRef, useState } from 'react';
import { MAX_HEIGHT_CM, MIN_HEIGHT_CM } from '@shared';
import { useApp } from '../lib/app';

/** «Мой рост − 175 см +»: шаг 5 см, удержание, точный ввод по нажатию на число (шаг 1 см). */
export function HeightControl({ value, onChange, label }: { value: number; onChange: (v: number) => void; label?: string }) {
  const { t } = useApp();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const valRef = useRef(value);
  valRef.current = value;

  const step = (dir: 1 | -1) => {
    const v = valRef.current;
    const next = dir > 0 ? Math.min(MAX_HEIGHT_CM, Math.floor(v / 5) * 5 + 5) : Math.max(MIN_HEIGHT_CM, Math.ceil(v / 5) * 5 - 5);
    if (next !== v) onChange(next);
  };
  const startHold = (dir: 1 | -1) => {
    step(dir);
    let delay = 420;
    const tick = () => {
      step(dir);
      delay = Math.max(70, delay * 0.75);
      timer.current = setTimeout(tick, delay);
    };
    timer.current = setTimeout(tick, delay);
  };
  const stopHold = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stopHold, []);

  const commit = () => {
    const n = Math.round(Number(draft));
    if (Number.isFinite(n)) onChange(Math.max(MIN_HEIGHT_CM, Math.min(MAX_HEIGHT_CM, n)));
    setEditing(false);
  };

  return (
    <div className="row" style={{ gap: 10 }}>
      <span className="small muted" id="hlabel">
        {label ?? t('my_height')}
      </span>
      <div className="height-ctl" role="group" aria-labelledby="hlabel">
        <button
          aria-label={`${t('my_height')} −5 ${t('cm')}`}
          disabled={value <= MIN_HEIGHT_CM}
          onPointerDown={(e) => {
            e.preventDefault();
            startHold(-1);
          }}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          onPointerCancel={stopHold}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), step(-1))}
          data-testid="height-minus"
        >
          −
        </button>
        {editing ? (
          <input
            autoFocus
            inputMode="numeric"
            type="number"
            min={MIN_HEIGHT_CM}
            max={MAX_HEIGHT_CM}
            step={1}
            value={draft}
            aria-label={`${t('my_height')}, ${t('cm')}`}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
        ) : (
          <button
            className="val"
            aria-live="polite"
            data-testid="height-value"
            onClick={() => {
              setDraft(String(value));
              setEditing(true);
            }}
          >
            {value} {t('cm')}
          </button>
        )}
        <button
          aria-label={`${t('my_height')} +5 ${t('cm')}`}
          disabled={value >= MAX_HEIGHT_CM}
          onPointerDown={(e) => {
            e.preventDefault();
            startHold(1);
          }}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          onPointerCancel={stopHold}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), step(1))}
          data-testid="height-plus"
        >
          +
        </button>
      </div>
    </div>
  );
}
