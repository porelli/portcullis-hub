/**
 * Hydration check for a root layout: render it to HTML as the static export
 * does, optionally rewrite it (as the build's post-export steps do), load that HTML into the jsdom document, let `beforeHydrate` change the
 * DOM (as /theme-init.js does before React runs), then hydrate the whole
 * document and collect every console.error / recoverable error React reports.
 */
import * as React from 'react';
import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';

// hydrateRoot inside act() (React's act environment, as Testing Library sets it).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export async function hydrateDocument(
  element: React.ReactElement,
  beforeHydrate: () => void,
  transformHtml: (html: string) => string = (html) => html
): Promise<{ errors: string[]; root: Root; html: string }> {
  const html = transformHtml(renderToString(element));
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const live = document.documentElement;
  for (const attr of Array.from(live.attributes)) live.removeAttribute(attr.name);
  for (const attr of Array.from(parsed.documentElement.attributes)) live.setAttribute(attr.name, attr.value);
  document.head.innerHTML = parsed.head.innerHTML;
  document.body.innerHTML = parsed.body.innerHTML;

  beforeHydrate();

  const errors: string[] = [];
  const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  });
  let root!: Root;
  try {
    await act(async () => {
      root = hydrateRoot(document, element, {
        onRecoverableError: (err) => errors.push(`recoverable: ${String(err)}`),
      });
    });
  } finally {
    spy.mockRestore();
  }
  return { errors, root, html };
}
