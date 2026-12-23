/**
 * The option editors' test harness: a parent that holds an editor's
 * value (they are controlled) and logs every reading, the fake API
 * (session, directory, folders; every request logged) and the confirm
 * provider.
 */
import * as React from 'react';
import type { DirectoryView, FolderView, Session } from '@portcullis/api';
import { ConfirmProvider } from '@portcullis/ui';
import type { EditorOption, EditorProps, Reading } from '../components/settings/editors/option-field';
import { appsDirectory } from './fixtures/apps';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../packages/ui/test/session-fixture';
import type { Sent } from './test-render';

/** The admin directory with a protected account (the bootstrap admin) and a rule-based group. */
export const editorDirectory: DirectoryView = {
  ...appsDirectory,
  users: [
    ...appsDirectory.users,
    { ...appsDirectory.users[0]!, username: 'admin', display_name: 'Bootstrap', protected: 'the bootstrap administrator' },
  ],
  groups: [
    ...appsDirectory.groups,
    {
      ...appsDirectory.groups[0]!,
      name: 'family',
      members: ['anna', 'lea'],
      rule: { text: 'family is yes', expr: null },
    },
  ],
};

export function folder(id: string, name: string, path: string): FolderView {
  return { id, name, path, server: '', description: '', gid: 10100, adopted: false, uses: [] };
}

export const editorFolders: FolderView[] = [folder('photos', 'Photos', '/srv/photos'), folder('docs', 'Paperwork', '/srv/docs')];

export function serveEditors(routes: Record<string, Route> = {}, session: Session = makeSession()) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(session),
    'GET /api/directory': () => json(editorDirectory),
    'GET /api/folders': () => json({ folders: editorFolders }),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname, query: u.search, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

export function renderEditor(ui: React.ReactElement) {
  return renderWithSession(<ConfirmProvider>{ui}</ConfirmProvider>);
}

/** An editor under a parent holding its value: a reading with a value is kept (as the draft does). */
export function Held({
  Ed,
  o,
  initial,
  seen,
  ...rest
}: {
  Ed: React.ComponentType<EditorProps>;
  o: EditorOption;
  initial: unknown;
  seen: Reading[];
} & Partial<Omit<EditorProps, 'o' | 'value' | 'onChange'>>) {
  const [value, setValue] = React.useState<unknown>(initial);
  return (
    <Ed
      o={o}
      value={value}
      onChange={(r) => {
        seen.push(r);
        if (r.error === undefined) setValue(r.value);
      }}
      {...rest}
    />
  );
}

/** An option of type with only what the editor reads. */
export function opt(type: string, o: Partial<EditorOption> = {}): EditorOption {
  return { key: 'k_' + type, label: 'The ' + type, type, ...o };
}
