import React from 'react';

export type StatTone = 'default' | 'green' | 'amber' | 'red';

export interface StatItem {
  label: string;
  value: React.ReactNode;
  tone?: StatTone;
  detail?: React.ReactNode;
  /** When set, the whole cell becomes a button. */
  onSelect?: () => void;
  selected?: boolean;
}

export interface StatStripProps {
  items: StatItem[];
  /** Accessible name for the group. */
  label: string;
  className?: string;
}

const VALUE_TONE: Record<StatTone, string> = {
  default: 'text-navy-900',
  green: 'text-emerald-800',
  amber: 'text-amber-800',
  red: 'text-red-700',
};

const MARK_TONE: Record<StatTone, string> = {
  default: 'bg-navy-700',
  green: 'bg-emerald-600',
  amber: 'bg-amber-500',
  red: 'bg-red-600',
};

/**
 * One joined readout for a page's headline figures. Cells share hairlines so
 * the figures compare at a glance, and the grid gap provides those hairlines.
 */
export function StatStrip({ items, label, className = '' }: StatStripProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={[
        'flex flex-wrap gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200',
        className,
      ].join(' ')}
    >
      {items.map((item) => {
        const tone = item.tone ?? 'default';
        const body = (
          <>
            <span className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <span className={`h-2 w-2 shrink-0 rounded-[2px] ${MARK_TONE[tone]}`} aria-hidden="true" />
              {item.label}
            </span>
            <span
              className={`mt-1 block font-display text-[28px] font-bold leading-none tabular-nums ${VALUE_TONE[tone]}`}
            >
              {item.value}
            </span>
            {item.detail && <span className="mt-1.5 block text-xs text-slate-600">{item.detail}</span>}
          </>
        );
        const cell = 'min-w-[7.75rem] flex-1 basis-0 px-4 py-3 text-left';
        return item.onSelect ? (
          <button
            key={item.label}
            type="button"
            onClick={item.onSelect}
            aria-pressed={item.selected}
            className={`${cell} cursor-pointer ${item.selected ? 'bg-navy-50' : 'bg-white hover:bg-slate-50'}`}
          >
            {body}
          </button>
        ) : (
          <div key={item.label} className={`${cell} bg-white`}>
            {body}
          </div>
        );
      })}
    </div>
  );
}
