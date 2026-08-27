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

interface Segments {
  d: string;
  m: string;
  y: string;
}

function parseISO(iso: string): Segments {
  if (!iso) return { d: '', m: '', y: '' };
  const [y, m, d] = iso.split('-');
  return { d: d || '', m: m || '', y: y || '' };
}

function isCompleteValidDate(s: Segments): boolean {
  if (s.d.length !== 2 || s.m.length !== 2 || s.y.length !== 4) return false;
  const day = Number(s.d);
  const month = Number(s.m);
  const year = Number(s.y);
  const dt = new Date(year, month - 1, day);
  // Reject dates that overflow their month (e.g. 31/02) — JS Date would otherwise
  // silently roll them into the next month instead of flagging them invalid.
  return dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day;
}

// dd/mm/yyyy as three independently-editable segments — like a native date input's own
// segment behavior, but with day/month/year order pinned regardless of browser/OS locale
// (a plain native <input type="date"> formats itself per the browser's UI language, which
// silently swaps day/month for anyone not running a Vietnamese-formatted browser; lang="vi"
// does not override that in Chromium). A single masked text field was tried and dropped —
// editing one part reflowed every digit after it, forcing a full retype for a one-digit fix.
export const ViDateInput = React.forwardRef<HTMLInputElement, ViDateInputProps>(
  ({ value, onChange, disabled, required, className, id }, ref) => {
    const [seg, setSeg] = React.useState<Segments>(() => parseISO(value));
    const [isEditing, setIsEditing] = React.useState(false);
    const dayRef = React.useRef<HTMLInputElement>(null);
    const monthRef = React.useRef<HTMLInputElement>(null);
    const yearRef = React.useRef<HTMLInputElement>(null);
    const hiddenDateRef = React.useRef<HTMLInputElement>(null);

    // Reflect external value changes (picker selection, parent reset) unless the user is
    // actively editing a segment — don't clobber a partially-typed date out from under them.
    React.useEffect(() => {
      if (!isEditing) setSeg(parseISO(value));
    }, [value, isEditing]);

    const commitIfComplete = (next: Segments) => {
      if (isCompleteValidDate(next)) onChange(`${next.y}-${next.m}-${next.d}`);
    };

    const makeSegmentHandlers = (
      key: keyof Segments,
      maxLen: number,
      prevRef: React.RefObject<HTMLInputElement> | null,
      nextRef: React.RefObject<HTMLInputElement> | null
    ) => ({
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        const digits = e.target.value.replace(/\D/g, '').slice(0, maxLen);
        const next = { ...seg, [key]: digits };
        setSeg(next);
        commitIfComplete(next);
        if (digits.length === maxLen && nextRef?.current) {
          nextRef.current.focus();
          nextRef.current.select();
        }
      },
      onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
        const el = e.currentTarget;
        const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
        const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
        if (e.key === 'Backspace' && atStart && el.value.length === 0 && prevRef?.current) {
          prevRef.current.focus();
          prevRef.current.select();
        } else if (e.key === 'ArrowLeft' && atStart && prevRef?.current) {
          e.preventDefault();
          prevRef.current.focus();
        } else if (e.key === 'ArrowRight' && atEnd && nextRef?.current) {
          e.preventDefault();
          nextRef.current.focus();
        }
      },
      onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
        setIsEditing(true);
        e.target.select();
      },
      onBlur: () => setIsEditing(false),
    });

    const openPicker = () => {
      if (disabled) return;
      try {
        hiddenDateRef.current?.showPicker();
      } catch {
        hiddenDateRef.current?.focus();
      }
    };

    const segmentClass = 'bg-transparent text-center outline-none tabular-nums disabled:cursor-not-allowed';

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
          ref={(el) => {
            (dayRef as React.MutableRefObject<HTMLInputElement | null>).current = el;
            if (typeof ref === 'function') ref(el);
            else if (ref) ref.current = el;
          }}
          id={id}
          type="text"
          inputMode="numeric"
          placeholder="dd"
          maxLength={2}
          value={seg.d}
          disabled={disabled}
          required={required}
          className={cn(segmentClass, 'w-[2.2ch]')}
          {...makeSegmentHandlers('d', 2, null, monthRef)}
        />
        <span className="text-muted-foreground px-0.5">/</span>
        <input
          ref={monthRef}
          type="text"
          inputMode="numeric"
          placeholder="mm"
          maxLength={2}
          value={seg.m}
          disabled={disabled}
          className={cn(segmentClass, 'w-[2.2ch]')}
          {...makeSegmentHandlers('m', 2, dayRef, yearRef)}
        />
        <span className="text-muted-foreground px-0.5">/</span>
        <input
          ref={yearRef}
          type="text"
          inputMode="numeric"
          placeholder="yyyy"
          maxLength={4}
          value={seg.y}
          disabled={disabled}
          className={cn(segmentClass, 'w-[4.2ch]')}
          {...makeSegmentHandlers('y', 4, monthRef, null)}
        />
        {/* Headless — exists only so the calendar-icon button can open the browser's native
            date picker overlay. Never focused/typed into directly, so its own locale-dependent
            segment order never comes into play. */}
        <input
          ref={hiddenDateRef}
          type="date"
          value={value}
          onChange={(e) => { onChange(e.target.value); setSeg(parseISO(e.target.value)); }}
          tabIndex={-1}
          aria-hidden="true"
          style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' }}
        />
      </div>
    );
  }
);
ViDateInput.displayName = 'ViDateInput';
