import { useEffect, useRef, useState } from 'react';
import { addDays, easternDate } from '../server/logic.ts';
import { sinceOf, type StatWindow } from '../server/nhl-stats.ts';
import { monthDay } from './ui.tsx';

const longDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// The "Since…" segment and its date popover (docs/date-range-plan.md). Nothing changes until Apply.
export function SincePicker({ window, min, onApply }: { window: StatWindow; min: string | null; onApply: (w: StatWindow) => void }) {
  const since = sinceOf(window);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const max = addDays(easternDate(), -1);

  // Esc or a click outside closes without applying.
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  function toggle() {
    setDate(since ?? addDays(easternDate(), -14));
    setOpen((o) => !o);
  }
  const valid = !!date && date >= (min ?? '') && date <= max;

  return (
    <div className="since" ref={ref}>
      <button role="radio" aria-checked={!!since} aria-haspopup="dialog" aria-expanded={open} className={`segment ${since ? 'selected' : ''}`} onClick={toggle}>
        {since ? `Since ${monthDay(since)}` : 'Since…'}
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="FP/G since">
          <label className="popover-label" htmlFor="since-date">FP/G since</label>
          <input id="since-date" className="date-field" type="date" value={date} min={min ?? undefined} max={max} onChange={(e) => setDate(e.target.value)} autoFocus />
          <div className="caption">Through yesterday.{min && ` Earliest ${longDay(min)}.`}</div>
          <div className="popover-actions">
            <button className="btn secondary" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={!valid} onClick={() => { onApply(`since:${date}`); setOpen(false); }}>Apply</button>
          </div>
        </div>
      )}
    </div>
  );
}
