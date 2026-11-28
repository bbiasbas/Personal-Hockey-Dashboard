import type { ReactNode } from 'react';
import { sinceOf, type StatWindow, type WINDOWS } from '../server/nhl-stats.ts';

export type Tone = 'positive' | 'negative' | 'warning' | 'neutral';

export const Badge = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`badge ${tone}`}>{children}</span>;

// Yahoo status: DTD is day-to-day (yellow); O, IR, IR-LT, NA etc. are out (red).
export const StatusBadge = ({ status }: { status: string | null }) => (status ? <Badge tone={status === 'DTD' ? 'warning' : 'negative'}>{status}</Badge> : null);

export function StateCard({ title, children, tone, action }: { title: string; children: ReactNode; tone?: 'negative'; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="state">
      <div className={`state-card ${tone ?? ''}`}>
        <h2>{title}</h2>
        <div className="state-text">{children}</div>
        {action && <button className="btn primary" onClick={action.onClick}>{action.label}</button>}
      </div>
    </div>
  );
}

export const num = (n: number | null) => (n === null ? '—' : n.toFixed(2));

// Header window selector options, and each window's FP/G column label.
export const WINDOW_OPTIONS: [StatWindow, string][] = [['l30', 'L30'], ['l14', 'L14'], ['l10', 'L10 games'], ['last', 'Last season']];
// "Since 11/25 FP/G" for a custom window (short enough for a numeric column).
export const fpgLabel = (w: StatWindow) => {
  const since = sinceOf(w);
  return `${since ? `Since ${Number(since.slice(5, 7))}/${Number(since.slice(8))}` : { l30: 'L30', l14: 'L14', l10: 'L10', last: 'Last season' }[w as (typeof WINDOWS)[number]]} FP/G`;
};
// Long form for captions: "FP/G since Nov 25".
export const fpgPhrase = (w: StatWindow) => {
  const since = sinceOf(w);
  return since ? `FP/G since ${monthDay(since)}` : fpgLabel(w);
};
// API query for a window; a custom one goes as window=since&from=YYYY-MM-DD.
export const windowQuery = (w: StatWindow) => {
  const since = sinceOf(w);
  return since ? `window=since&from=${since}` : `window=${w}`;
};
export const monthDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const fmtDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const playerMeta = (positions: string[], team: string) => `${positions.join(',')} · ${team}`;
