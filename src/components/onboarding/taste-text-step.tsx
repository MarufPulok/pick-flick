'use client';

import { Button } from '@/components/ui/button';
import type { TasteTextResDto } from '@/dtos';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

interface TasteTextStepProps {
  onParsed: (result: TasteTextResDto) => void;
  onSkip: () => void;
}

export function TasteTextStep({ onParsed, onSkip }: TasteTextStepProps) {
  const [text, setText] = useState('');

  const parse = useMutation({
    mutationFn: async (value: string): Promise<TasteTextResDto> => {
      const res = await fetch('/api/profile/parse-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: value }),
      });
      if (!res.ok) throw new Error('parse failed');
      return res.json();
    },
    onSuccess: onParsed,
  });

  const ready = text.trim().length >= 2;

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold tracking-[-0.02em]">What do you like?</h1>
      <p className="mt-2 text-muted-foreground">
        Tell us in a sentence. You can change everything on the next steps.
      </p>

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={300}
        rows={3}
        aria-label="Tell us what you like in a sentence"
        placeholder="I like Korean thrillers and some anime"
        className="mt-8 w-full resize-none rounded-xl border border-border bg-transparent p-4 text-base outline-none focus-visible:border-accent"
      />

      {parse.isError && (
        <p role="alert" className="mt-2 text-sm text-muted-foreground">
          Could not read that. Try again, or skip.
        </p>
      )}

      <div className="mt-6 flex items-center justify-between gap-3">
        <Button variant="quiet" onClick={onSkip}>
          Skip
        </Button>
        <Button
          variant="play"
          className="min-w-32"
          disabled={!ready || parse.isPending}
          aria-busy={parse.isPending}
          onClick={() => parse.mutate(text.trim())}
        >
          {parse.isPending ? 'Reading…' : 'Continue'}
        </Button>
      </div>
    </div>
  );
}
