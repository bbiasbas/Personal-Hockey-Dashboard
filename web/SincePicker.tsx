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
  const button = useRef<HTMLButtonElement>(null);
  const max = addDays(easternDate(), -1);
  // Closing from the keyboard or the popover's buttons returns focus to the segment.
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  // Esc or a click outside closes without applying (a click outside keeps focus where it landed).
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') close();
      } else if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', dismiss);
    };
  }, [open]);

  function toggle() {
    setDate(since ?? addDays(easternDate(), -14));
    setOpen((o) => !o);
  }
  const valid = !!date && date >= (min ?? '') && date <= max;

  return (
    <div className="since" ref={ref}>
      <button ref={button} role="radio" aria-checked={!!since} aria-haspopup="dialog" aria-expanded={open} className={`segment ${since ? 'selected' : ''}`} onClick={toggle}>
        {since ? `Since ${monthDay(since)}` : 'Since…'}
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="FP/G since">
          <label className="popover-label" htmlFor="since-date">FP/G since</label>
          <input id="since-date" className="date-field" type="date" value={date} min={min ?? undefined} max={max} onChange={(e) => setDate(e.target.value)} autoFocus />
          <div className="caption">Through yesterday.{min && ` Earliest ${longDay(min)}.`}</div>
          <div className="popover-actions">
            <button className="btn secondary" onClick={close}>Cancel</button>
            <button className="btn primary" disabled={!valid} onClick={() => { onApply(`since:${date}`); close(); }}>Apply</button>
          </div>
        </div>
      )}
    </div>
  );
}
