import React, { useId } from 'react';
import { ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  error?: string;
  options?: SelectOption[];
  placeholder?: string;
  wrapperClassName?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      label,
      hint,
      error,
      options,
      placeholder,
      id,
      className = '',
      wrapperClassName = '',
      children,
      required,
      style,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const selectId = id ?? generatedId;
    const messageId = error ? `${selectId}-error` : hint ? `${selectId}-hint` : undefined;

    return (
      <div className={['flex flex-col gap-1.5', wrapperClassName].filter(Boolean).join(' ')}>
        {label && (
          <label
            htmlFor={selectId}
            className="text-xs font-semibold text-slate-800 tracking-wide uppercase"
          >
            {label}
            {required && <span className="ml-0.5 text-red-700">*</span>}
          </label>
        )}
        <div className="relative">
          <select
            ref={ref}
            id={selectId}
            required={required}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={messageId}
            style={{
              WebkitAppearance: 'none',
              MozAppearance: 'none',
              appearance: 'none',
              backgroundImage: 'none',
              ...style,
            }}
            className={[
              'ecpms-select w-full appearance-none rounded-lg border bg-white pl-3 pr-9 py-2 text-sm text-slate-900 transition-colors disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed',
              error
                ? 'border-red-600 focus:border-red-700 focus-visible:outline-red-600'
                : 'border-slate-300 hover:border-slate-400 focus:border-navy-700',
              className,
            ]
              .filter(Boolean)
              .join(' ')}
            {...props}
          >
            {placeholder && (
              <option value="" disabled={required}>
                {placeholder}
              </option>
            )}
            {options
              ? options.map((opt) => (
                  <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                    {opt.label}
                  </option>
                ))
              : children}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
        </div>
        {error && (
          <p id={messageId} className="text-xs font-medium text-red-700">
            {error}
          </p>
        )}
        {!error && hint && (
          <p id={messageId} className="text-xs text-slate-600">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Select.displayName = 'Select';
