import React from 'react';

export type BadgeVariant =
  | 'navy'
  | 'neutral'
  | 'green'
  | 'amber'
  | 'red'
  | 'active'
  | 'inactive'
  | 'cleared'
  | 'pending'
  | 'suspected'
  | 'reported'
  | 'acknowledged'
  | 'investigating'
  | 'closed'
  | 'verified'
  | 'missing'
  | 'expired'
  | 'mismatch';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  dot?: boolean;
  children: React.ReactNode;
}

const STYLES: Record<BadgeVariant, { container: string; dot: string }> = {
  navy: {
    container: 'bg-navy-50 text-navy-900 border-navy-100',
    dot: 'bg-navy-800',
  },
  neutral: {
    container: 'bg-slate-100 text-slate-800 border-slate-300',
    dot: 'bg-slate-500',
  },
  green: {
    container: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    dot: 'bg-emerald-600',
  },
  active: {
    container: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    dot: 'bg-emerald-600',
  },
  cleared: {
    container: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    dot: 'bg-emerald-600',
  },
  verified: {
    container: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    dot: 'bg-emerald-600',
  },
  closed: {
    container: 'bg-slate-100 text-slate-800 border-slate-300',
    dot: 'bg-slate-600',
  },
  inactive: {
    container: 'bg-slate-100 text-slate-700 border-slate-300',
    dot: 'bg-slate-500',
  },
  amber: {
    container: 'bg-amber-50 text-amber-900 border-amber-300',
    dot: 'bg-amber-600',
  },
  pending: {
    container: 'bg-amber-50 text-amber-900 border-amber-300',
    dot: 'bg-amber-600',
  },
  acknowledged: {
    container: 'bg-amber-50 text-amber-900 border-amber-300',
    dot: 'bg-amber-600',
  },
  investigating: {
    container: 'bg-amber-50 text-amber-900 border-amber-300',
    dot: 'bg-amber-600',
  },
  expired: {
    container: 'bg-amber-50 text-amber-900 border-amber-300',
    dot: 'bg-amber-600',
  },
  mismatch: {
    container: 'bg-amber-50 text-amber-900 border-amber-300',
    dot: 'bg-amber-600',
  },
  red: {
    container: 'bg-red-50 text-red-800 border-red-300',
    dot: 'bg-red-600',
  },
  suspected: {
    container: 'bg-red-50 text-red-800 border-red-300',
    dot: 'bg-red-600',
  },
  reported: {
    container: 'bg-red-50 text-red-800 border-red-300',
    dot: 'bg-red-600',
  },
  missing: {
    container: 'bg-red-50 text-red-800 border-red-300',
    dot: 'bg-red-600',
  },
};

export function Badge({
  variant = 'neutral',
  dot = true,
  className = '',
  children,
  ...props
}: BadgeProps) {
  const style = STYLES[variant];
  const hasExplicitDisplay =
    /(?:^|\s)(?:hidden|block|inline|inline-block|flex|inline-flex|grid|inline-grid)(?:\s|$)/.test(
      className
    );

  return (
    <span
      className={[
        hasExplicitDisplay ? '' : 'inline-flex',
        'items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-tight whitespace-nowrap',
        style.container,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {dot && (
        <span
          className={`h-1.5 w-1.5 rounded-full shrink-0 ${style.dot}`}
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  );
}
