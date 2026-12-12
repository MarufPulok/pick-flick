'use client';

import { useState } from 'react';

export function MoodTextInput({ pending, onSubmit }: { pending: boolean; onSubmit: (text: string) => void }) {
  const [value, setValue] = useState('');

  return (
    <form
      className="order-3 mt-3 lg:order-0"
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
        placeholder="Or say it: cozy, Korean, like Paddington"
        className="h-12 w-full rounded-md border border-border bg-transparent px-4 text-base text-foreground caret-accent outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground focus:border-accent focus:ring-3 focus:ring-accent/35 disabled:opacity-50"
      />
    </form>
  );
}
