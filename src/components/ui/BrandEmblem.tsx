import { useI18n } from '../../i18n';

export type BrandEmblemSize = 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<BrandEmblemSize, string> = {
  sm: 'h-9 w-9 p-0.5 rounded-md border border-khaki-400/80',
  md: 'h-11 w-11 p-0.5 rounded-lg border border-khaki-400/80 shadow-sm',
  lg: 'h-20 w-20 sm:h-24 sm:w-24 p-1 rounded-xl border-2 border-khaki-400 shadow-md',
};

export interface BrandEmblemProps {
  size?: BrandEmblemSize;
  className?: string;
}

/**
 * Displays the organizer-supplied Karnataka State Police emblem asset verbatim
 * (original colors, aspect ratio, and text preserved untouched on its native white ground).
 * Subject to organizer authorization; does not imply official government endorsement.
 */
export function BrandEmblem({ size = 'md', className = '' }: BrandEmblemProps) {
  const { t } = useI18n();
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-white overflow-hidden ${SIZE_CLASSES[size]} ${className}`}
    >
      <img
        src="/branding/ksp-emblem.jpg"
        alt={t('branding.emblemAlt')}
        className="h-full w-full object-contain"
        decoding="async"
      />
    </span>
  );
}
