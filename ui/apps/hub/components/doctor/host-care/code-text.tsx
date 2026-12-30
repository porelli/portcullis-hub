/**
 * <CodeText text>: "a `cmd` b" with the backticked parts as code. Every part
 * is a text node.
 */
import * as React from 'react';
import { Mono } from '@portcullis/ui';

export function CodeText({ text }: { text: string }) {
  const parts = text.split('`');
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <Mono key={i}>{p}</Mono> : <React.Fragment key={i}>{p}</React.Fragment>))}
    </>
  );
}
