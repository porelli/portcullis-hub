'use client';

/**
 * <ContainerShell id services>: one command in one of the instance's
 * containers (the old execCmd): POST /api/templates/exec/{id} {service,
 * command}. The output is the server's (redacted; the run is audited with
 * the service and the exit code only) and is shown as text, never markup.
 * Nothing of a command or its output is logged here or kept anywhere but
 * this component's state.
 */
import * as React from 'react';
import { Terminal } from 'lucide-react';
import { api, unwrap, type ExecResult } from '@portcullis/api';
import { Button, READ_ONLY_REASON, ReadOnlyReasonScope, useCanWrite } from '@portcullis/ui';
import { OverviewCard } from '../instance/overview/card';

type Line = { prompt?: string; text: string };

export function ContainerShell({ id, services }: { id: string; services: string[] }) {
  const canWrite = useCanWrite();
  const [svc, setSvc] = React.useState(services[0] ?? '');
  const [cmd, setCmd] = React.useState('');
  const [lines, setLines] = React.useState<Line[]>([]);
  const [error, setError] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const outRef = React.useRef<HTMLPreElement>(null);
  const reasonId = React.useId();

  // A services list that changes (the compose view read again) keeps a pick it still has.
  const service = services.includes(svc) ? svc : services[0] ?? '';

  React.useEffect(() => {
    const el = outRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const run = async () => {
    const command = cmd.trim();
    if (!command || running || !canWrite || !service) return;
    setCmd('');
    setError('');
    setRunning(true);
    setLines((ls) => [...ls, { prompt: service + ' $', text: ' ' + command + '\n' }]);
    try {
      const r = await unwrap<ExecResult>(
        await api.POST('/api/templates/exec/{id}', { params: { path: { id } }, body: { service, command } })
      );
      const out: Line[] = [];
      if (r.output) out.push({ text: r.output.endsWith('\n') ? r.output : r.output + '\n' });
      if (r.exitCode !== 0) out.push({ text: '[exit ' + r.exitCode + ']\n' });
      setLines((ls) => [...ls, ...out]);
    } catch (err) {
      setError('Error: ' + ((err as Error).message || 'Error'));
    } finally {
      setRunning(false);
    }
  };

  return (
    <OverviewCard
      title="Container shell"
      action={<Terminal aria-hidden="true" className="h-4 w-4 text-text-muted" />}
    >
      <p className="mb-3 text-sm text-text-muted">Runs one command in a container (no interactive programs). Audited.</p>
      {/* The dark terminal in both themes, as the mockup draws it: the log viewer's palette (logs-tab.tsx). */}
      <div className="overflow-hidden rounded border border-neutral-700 bg-neutral-950 text-neutral-200">
        <pre
          ref={outRef}
          data-x-term-out=""
          tabIndex={0}
          role="log"
          aria-label="Output"
          className="max-h-80 min-h-24 overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-xs"
        >
          {lines.map((l, i) => (
            <React.Fragment key={i}>
              {l.prompt && <span className="font-semibold text-teal-300">{l.prompt}</span>}
              {l.text}
            </React.Fragment>
          ))}
        </pre>
        <div className="flex flex-wrap items-center gap-2 border-t border-neutral-700 p-2">
          <select
            data-x-term-svc=""
            aria-label="Service"
            value={service}
            onChange={(e) => setSvc(e.target.value)}
            className="h-10 rounded border border-neutral-700 bg-neutral-950 px-2 font-mono text-sm text-neutral-200"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {services.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <span aria-hidden="true" className="font-mono text-teal-300">
            $
          </span>
          <input
            type="text"
            data-x-term-cmd=""
            aria-label="Command"
            placeholder="command…"
            spellCheck={false}
            autoComplete="off"
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void run();
              }
            }}
            className="h-10 min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-950 px-2 font-mono text-sm text-neutral-200 placeholder:text-neutral-400"
            style={{ minHeight: 'var(--pc-touch)' }}
          />
          {/* The reason is said below the terminal, in the theme's colours (never muted text on the dark bar). */}
          <ReadOnlyReasonScope id={reasonId}>
            <Button write size="sm" disabled={running} onClick={() => void run()}>
              Run
            </Button>
          </ReadOnlyReasonScope>
        </div>
      </div>
      {!canWrite && (
        <p id={reasonId} data-read-only-reason="" className="mt-2 text-xs text-text-muted">
          {READ_ONLY_REASON}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger-text">
          {error}
        </p>
      )}
    </OverviewCard>
  );
}
