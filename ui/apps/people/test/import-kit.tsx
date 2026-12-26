/**
 * Plan 9a Task 5: the import tests' shared pieces: the mockup's upload,
 * a review with gina's issues fixed, and <ImportReview> rendered over the
 * fake API with a re-check route whose answers the test releases.
 */
import * as React from 'react';
import { vi } from 'vitest';
import type { ImportReview, ImportReviewAnswer } from '@portcullis/api';
import { ImportReview as ImportReviewView, type Upload } from '../components/import/import-review';
import type { ListField, ListUser } from '../lib/list';
import { FIELDS, USERS, importAnswer } from './people-data';
import { renderPeople, serve, type Viewer } from './render-people';
import { json, type Route } from '../../../packages/ui/test/session-fixture';

export const upload = (answer: ImportReviewAnswer = importAnswer()): Upload => ({ file: 'people.csv', answer });

/** The mockup's review with gina's two issues fixed. */
export function fixedReview(): ImportReview {
  const r = importAnswer().review;
  return { ...r, rows: r.rows.map((rr) => (rr.user === 'gina' ? { ...rr, problems: [], issues: [] } : rr)) };
}

/** The mockup's upload with gina's issues fixed. */
export function fixedAnswer(): ImportReviewAnswer {
  return { ...importAnswer(), review: fixedReview() };
}

export type Held = { body: { header: string[]; rows: string[][] }; release: (review: ImportReview) => void };

/**
 * <ImportReview> as viewer over the fake API. Each JSON re-check waits in
 * held until the test releases it; routes add the rest.
 */
export function renderReview(
  viewer: Viewer = 'alice',
  routes: Record<string, Route> = {},
  answer: ImportReviewAnswer = importAnswer()
) {
  const held: Held[] = [];
  const onClose = vi.fn();
  const api = serve(viewer, {
    'POST /api/directory/import/review': async (req: Request) => {
      const body = await req.clone().json();
      return new Promise<Response>((resolve) => {
        held.push({ body, release: (review) => resolve(json({ header: body.header, rows: body.rows, review })) });
      });
    },
    ...routes,
  });
  const r = renderPeople(
    <ImportReviewView
      upload={upload(answer)}
      users={USERS as ListUser[]}
      fields={FIELDS as ListField[]}
      onClose={onClose}
    />
  );
  return { ...r, api, held, onClose };
}
