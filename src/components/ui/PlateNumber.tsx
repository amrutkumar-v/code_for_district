export interface PlateNumberProps {
  value: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZES = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-lg',
};

/**
 * A registration number set as a number plate, so a vehicle reads the same way
 * in every queue, table and timeline.
 */
export function PlateNumber({ value, size = 'sm', className = '' }: PlateNumberProps) {
  return (
    <span
      className={[
        'inline-flex max-w-full items-stretch overflow-hidden rounded-[3px] border border-slate-800 bg-white align-middle',
        className,
      ].join(' ')}
    >
      <span className="w-1.5 shrink-0 bg-navy-700" aria-hidden="true" />
      <span
        className={`whitespace-nowrap px-1.5 py-0.5 font-mono font-bold leading-tight text-slate-900 ${SIZES[size]}`}
      >
        {value}
      </span>
    </span>
  );
}
