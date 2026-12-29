import React from 'react';

export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  padding?: CardPadding;
}

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6',
};

export function Card({
  title,
  subtitle,
  action,
  padding = 'md',
  className = '',
  children,
  ...props
}: CardProps) {
  const hasHeader = Boolean(title || subtitle || action);

  return (
    <div
      className={[
        'bg-white border border-slate-200 rounded-lg shadow-[0_1px_2px_rgba(15,31,61,0.04)] overflow-hidden',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {hasHeader && (
        <div className="flex flex-wrap items-start justify-between gap-2.5 sm:gap-3 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 bg-slate-50/60">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[15px] font-semibold text-navy-900 tracking-tight">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-600">{subtitle}</p>
            )}
          </div>
          {action && <div className="max-w-full sm:shrink-0">{action}</div>}
        </div>
      )}
      <div className={PADDING_CLASSES[padding]}>{children}</div>
    </div>
  );
}
