import React, { useId } from 'react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  wrapperClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      hint,
      error,
      leftIcon,
      id,
      className = '',
      wrapperClassName = '',
      required,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const messageId = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined;

    return (
      <div className={['flex flex-col gap-1.5', wrapperClassName].filter(Boolean).join(' ')}>
        {label && (
          <label
            htmlFor={inputId}
            className="text-xs font-semibold text-slate-800 tracking-wide uppercase"
          >
            {label}
            {required && <span className="ml-0.5 text-red-700">*</span>}
          </label>
        )}
        <div className="relative">
          {leftIcon && (
            <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
              {leftIcon}
            </span>
          )}
          <input
            ref={ref}
            id={inputId}
            required={required}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={messageId}
            className={[
              'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed',
              leftIcon ? 'pl-9' : '',
              error
                ? 'border-red-600 focus:border-red-700 focus-visible:outline-red-600'
                : 'border-slate-300 hover:border-slate-400 focus:border-navy-700',
              className,
            ]
              .filter(Boolean)
              .join(' ')}
            {...props}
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

Input.displayName = 'Input';
