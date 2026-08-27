'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { CalendarDays } from 'lucide-react';

interface ViDateInputProps {
  value: string; // YYYY-MM-DD
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  id?: string;
}

function formatViDate(isoDate: string): string {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-');
  if (!y || !m || !d) return '';
  return `${d}/${m}/${y}`;
}

// dd/mm/yyyy is a fixed display/typing format here regardless of the browser or OS locale —
// native <input type="date"> formats itself per the browser's UI language (the `lang`
// attribute does NOT override this in Chromium), which silently swapped day/month for
// anyone not running a Vietnamese-formatted browser. A masked text input sidesteps that.
export const ViDateInput = React.forwardRef<HTMLInputElement, ViDateInputProps>(
  ({ value, onChange, disabled, required, className, id }, ref) => {
    const [text, setText] = React.useState(() => formatViDate(value));
    const [isEditing, setIsEditing] = React.useState(false);
    const hiddenDateRef = React.useRef<HTMLInputElement>(null);

    // Reflect external value changes (picker selection, parent reset) unless the user is
    // actively typing — don't clobber a partially-typed date out from under them.
    React.useEffect(() => {
      if (!isEditing) setText(formatViDate(value));
    }, [value, isEditing]);

    const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      const prevDigits = text.replace(/\D/g, '');
      let digits = raw.replace(/\D/g, '').slice(0, 8);

      // Backspacing over an auto-inserted '/' removes a non-digit char, leaving the digit
      // count unchanged — drop one more digit so Backspace always feels like it did something.
      if (raw.length < text.length && digits.length === prevDigits.length && digits.length > 0) {
        digits = digits.slice(0, -1);
      }

      let formatted = digits;
      if (digits.length > 4) formatted = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
      else if (digits.length > 2) formatted = `${digits.slice(0, 2)}/${digits.slice(2)}`;
      setText(formatted);

      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(formatted);
      if (!m) return;
      const [, dStr, moStr, yStr] = m;
      const day = Number(dStr);
      const month = Number(moStr);
      const year = Number(yStr);
      const dt = new Date(year, month - 1, day);
      // Reject dates that overflow their month (e.g. 31/02) — JS Date would otherwise
      // silently roll them into the next month instead of flagging them invalid.
      if (dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day) {
        onChange(`${yStr}-${moStr}-${dStr}`);
      }
    };

    const openPicker = () => {
      if (disabled) return;
      try {
        hiddenDateRef.current?.showPicker();
      } catch {
        hiddenDateRef.current?.focus();
      }
    };

    return (
      <div
        className={cn(
          'flex h-10 w-full items-center rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background',
          'focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2',
          disabled && 'cursor-not-allowed opacity-50',
          className
        )}
      >
        <button
          type="button"
          onClick={openPicker}
          disabled={disabled}
          tabIndex={-1}
          aria-label="Chọn ngày từ lịch"
          className="mr-2 shrink-0 text-muted-foreground disabled:cursor-not-allowed"
        >
          <CalendarDays className="h-4 w-4" />
        </button>
        <input
          ref={ref}
          id={id}
          type="text"
          inputMode="numeric"
          placeholder="dd/mm/yyyy"
          value={text}
          onChange={handleTextChange}
          onFocus={() => setIsEditing(true)}
          onBlur={() => { setIsEditing(false); setText(formatViDate(value)); }}
          disabled={disabled}
          required={required}
          className="flex-1 min-w-0 bg-transparent outline-none disabled:cursor-not-allowed"
        />
        {/* Headless — exists only so the calendar-icon button can open the browser's native
            date picker overlay. Never focused/typed into directly, so its own locale-dependent
            segment order never comes into play. */}
        <input
          ref={hiddenDateRef}
          type="date"
          value={value}
          onChange={(e) => { onChange(e.target.value); setText(formatViDate(e.target.value)); }}
          tabIndex={-1}
          aria-hidden="true"
          style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' }}
        />
      </div>
    );
  }
);
ViDateInput.displayName = 'ViDateInput';
