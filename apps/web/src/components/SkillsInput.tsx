/**
 * Type a skill and press Enter (or comma) to add it as a chip.
 * Backspace in the empty box removes the last chip.
 */
import { X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { REQUISITION_LIMITS } from '@hr/shared';
import { Input } from './ui/form-controls';

export function SkillsInput({
  id,
  value,
  onChange,
  onBlur,
  describedBy,
  invalid,
}: {
  id: string;
  value: string[];
  onChange: (skills: string[]) => void;
  onBlur: () => void;
  describedBy?: string | undefined;
  invalid: boolean;
}) {
  const [draft, setDraft] = useState('');

  function add(raw: string) {
    const skill = raw.trim().replace(/,$/, '').trim();
    if (!skill) return;
    if (!value.some((s) => s.toLowerCase() === skill.toLowerCase())) onChange([...value, skill]);
    setDraft('');
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 ? (
        <ul aria-label="Added skills" className="flex flex-wrap gap-2">
          {value.map((skill) => (
            <li
              key={skill}
              className="inline-flex items-center gap-1 rounded-full bg-primary-soft py-1 pr-1 pl-3 text-sm font-medium text-primary-ink"
            >
              {skill}
              <button
                type="button"
                aria-label={`Remove ${skill}`}
                className="inline-flex size-6 items-center justify-center rounded-full hover:bg-white/70"
                onClick={() => onChange(value.filter((s) => s !== skill))}
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        id={id}
        value={draft}
        maxLength={REQUISITION_LIMITS.maxSkillLength}
        placeholder="Type a skill and press Enter, e.g. TypeScript"
        aria-describedby={describedBy}
        aria-invalid={invalid}
        onChange={(e) => {
          if (e.target.value.endsWith(',')) add(e.target.value);
          else setDraft(e.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          add(draft);
          onBlur();
        }}
      />
    </div>
  );
}
