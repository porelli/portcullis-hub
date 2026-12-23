'use client';

/** A card's `data-ai-result`: a success with the Hub's warnings, or a refusal inline (role="alert", never a toast). */
import * as React from 'react';

export type Result = { ok: true; text: string; warnings?: string[] } | { ok: false; text: string };

export function SaveResult({ result }: { result: Result | null }) {
  return (
    <div data-ai-result="" className="text-sm">
      {result &&
        (result.ok ? (
          <div role="status">
            <p>{result.text}</p>
            {(result.warnings || []).length > 0 && (
              <ul className="list-disc pl-5 text-warn-text">
                {result.warnings!.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <p role="alert" className="text-danger-text">
            {result.text}
          </p>
        ))}
    </div>
  );
}
