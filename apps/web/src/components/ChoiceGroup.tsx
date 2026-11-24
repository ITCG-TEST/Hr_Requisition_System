import type { UseFormRegisterReturn } from 'react-hook-form';
import { cn } from '../lib/utils';

/** Real radio buttons styled as chips: keyboard and screen-reader friendly. */
export function ChoiceGroup({
  legend,
  name,
  options,
  register,
  className,
}: {
  legend: string;
  name: string;
  options: [string, string][];
  register: UseFormRegisterReturn;
  className?: string;
}) {
  return (
    <fieldset className={cn('flex flex-col gap-1.5', className)}>
      <legend className="mb-1.5 text-sm font-semibold">
        {legend}
        <span aria-hidden="true" className="text-danger-ink">
          {' '}
          *
        </span>
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([value, label]) => (
          <label key={value} className="cursor-pointer">
            <input type="radio" value={value} className="peer sr-only" {...register} name={name} />
            <span className="inline-flex min-h-10 items-center rounded-lg border border-border-strong bg-surface px-4 text-sm font-semibold peer-checked:border-primary peer-checked:bg-primary-soft peer-checked:text-primary-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
              {label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
