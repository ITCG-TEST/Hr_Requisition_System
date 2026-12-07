/**
 * Form controls (shadcn/ui style) and a Field wrapper that connects a label,
 * hint and error message to its input for screen readers.
 */
import {
  forwardRef,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '../../lib/utils';

const control =
  'w-full rounded-xl border border-border-strong bg-surface px-3 text-[15px] text-foreground transition-colors duration-150 placeholder:text-muted/80 hover:border-primary/60 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 aria-[invalid=true]:border-danger-ink disabled:bg-subtle';
// Text fields only: browsers count every dropdown as :read-only, which made them look disabled.
const readOnly = 'read-only:bg-subtle read-only:text-muted';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input ref={ref} className={cn(control, readOnly, 'min-h-11', className)} {...props} />
  ),
);
Input.displayName = 'Input';

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(control, readOnly, 'min-h-24 py-2.5', className)} {...props} />
));
Textarea.displayName = 'Textarea';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select ref={ref} className={cn(control, 'min-h-11 pr-8', className)} {...props} />
  ),
);
Select.displayName = 'Select';

/**
 * <Field label="Job role" error={...}>{(id, describedBy) => <Select id={id} aria-describedby={describedBy} />}</Field>
 */
export function Field({
  label,
  required,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string | undefined;
  className?: string;
  children: (id: string, describedBy: string | undefined, invalid: boolean) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
        {required ? (
          <span aria-hidden="true" className="text-danger-ink">
            {' '}
            *
          </span>
        ) : null}
      </label>
      {children(id, describedBy || undefined, Boolean(error))}
      {hint ? (
        <p id={hintId} className="text-[13px] text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-[13px] font-medium text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}
