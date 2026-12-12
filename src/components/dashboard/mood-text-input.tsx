'use client';

import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function MoodTextInput({ pending, onSubmit }: { pending: boolean; onSubmit: (text: string) => void }) {
  const [value, setValue] = useState('');
  const ready = value.trim().length >= 2;

  return (
    <form
      className="relative order-3 mt-3 lg:order-0"
      onSubmit={(e) => {
        e.preventDefault();
        const text = value.trim();
        if (text.length >= 2 && !pending) onSubmit(text);
      }}
    >
      <label htmlFor="mood-text" className="sr-only">
        Describe tonight&apos;s mood
      </label>
      <input
        id="mood-text"
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={200}
        disabled={pending}
        enterKeyHint="go"
        placeholder="Or say it: cozy, Korean, funny"
        className="h-12 w-full rounded-md border border-border bg-transparent pl-4 pr-14 text-base text-foreground caret-accent outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground focus:border-accent focus:ring-3 focus:ring-accent/35 disabled:opacity-50"
      />
      <Button
        type="submit"
        variant="play"
        size="none"
        aria-label="Find a pick for this mood"
        aria-busy={pending}
        disabled={!ready}
        className="absolute right-0.5 top-0.5 size-11 sm:right-1.5 sm:top-1.5 sm:size-9"
      >
        <ArrowRight className="size-4" aria-hidden />
      </Button>
    </form>
  );
}
