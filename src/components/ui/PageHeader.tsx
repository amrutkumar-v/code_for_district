import React from 'react';

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  backLink?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  badge,
  backLink,
  actions,
  className = '',
}: PageHeaderProps) {
  return (
    <div
      className={['mb-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-6', className]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="min-w-0">
        {backLink && <div className="mb-2">{backLink}</div>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="font-display text-2xl sm:text-[28px] font-bold leading-tight text-navy-900 break-words">
            {title}
          </h1>
          {badge && <div className="flex flex-wrap items-center gap-1.5">{badge}</div>}
        </div>
        {subtitle && <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-slate-600">{subtitle}</p>}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 max-w-full lg:shrink-0">{actions}</div>
      )}
    </div>
  );
}
