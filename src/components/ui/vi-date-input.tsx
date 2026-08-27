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

export const ViDateInput = React.forwardRef<HTMLInputElement, ViDateInputProps>(
  ({ value, onChange, disabled, required, className, id }, ref) => {
    return (
      <div
        className={cn(
          'flex h-10 w-full items-center rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background',
          'focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2',
          disabled && 'cursor-not-allowed opacity-50',
          className
        )}
      >
        <CalendarDays className="h-4 w-4 mr-2 text-muted-foreground shrink-0 pointer-events-none" />
        {/* A real, fully native <input type="date"> — no invisible-overlay proxy — so the
            browser's own keyboard/segment handling and calendar picker just work. `lang="vi"`
            hints Chromium to render/parse it dd/mm/yyyy even if the OS locale isn't Vietnamese. */}
        <input
          ref={ref}
          id={id}
          type="date"
          lang="vi"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          required={required}
          className="flex-1 min-w-0 bg-transparent outline-none disabled:cursor-not-allowed"
        />
      </div>
    );
  }
);
ViDateInput.displayName = 'ViDateInput';
