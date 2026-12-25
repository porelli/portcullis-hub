'use client';

/**
 * <AILoadError what hook error onRetry>: one Settings → AI read failed:
 * "<what>: <status> <message>." with Try again, which refetches only that
 * read (data-ai-load-error="<hook>"). The settings card's and the
 * providers card's, so one card's error leaves the other.
 */
import * as React from 'react';
import { Button } from '@portcullis/ui';
import { loadErrorWords } from '../../../lib/hub-settings/signin/model';

export interface AILoadErrorProps {
  /** "The AI settings couldn't be loaded". */
  what: string;
  hook: 'settings' | 'providers';
  error: Error;
  onRetry: () => void;
}

export function AILoadError({ what, hook, error, onRetry }: AILoadErrorProps) {
  return (
    <div
      role="alert"
      data-ai-load-error={hook}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span className="min-w-0 break-words">
        {what}: {loadErrorWords(error)}.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
