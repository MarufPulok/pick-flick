/**
 * useMoodText Hook
 * React Query mutation: typed mood text -> genres + languages
 */

'use client';

import type { MoodTextResDto } from '@/dtos';
import { useMutation } from '@tanstack/react-query';

export function useMoodText() {
  return useMutation({
    mutationFn: async (text: string): Promise<MoodTextResDto> => {
      const response = await fetch('/api/mood-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!response.ok) throw new Error('Failed to read mood');
      return response.json();
    },
  });
}
