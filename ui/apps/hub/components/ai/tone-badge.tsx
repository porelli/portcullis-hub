'use client';

/** A word badge in a tone (the old pill ok / warn / bad / info): the word always carries the meaning. */
import * as React from 'react';
import { Badge } from '@portcullis/ui';
import type { Tone } from '../../lib/ai/model';

const VARIANT = { ok: 'success', warn: 'warn', bad: 'danger', info: 'info', off: 'secondary' } as const;

export function ToneBadge({ tone, children, ...rest }: { tone: Tone; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <Badge variant={VARIANT[tone]} {...rest}>
      {children}
    </Badge>
  );
}
