'use client';

/**
 * <ConfigPanel>: a device's WireGuard configuration, shown once (the old
 * vpn.js showConfig): the QR code and the text, with Copy, Download .conf
 * and "Done: I saved it".
 *
 * The private key lives only in this panel's props (the page's React
 * state) and in the text built from it here. Done, Esc (from inside the
 * panel), pagehide and unmount call onDone once, which drops it: the page
 * then doesn't render the panel, so no node holds the key. The QR is drawn
 * as <rect>s from qrMatrix, never from the encoder's markup.
 */
import * as React from 'react';
import { Copy, Download, Lock } from 'lucide-react';
import { Button, Mono, toast } from '@portcullis/ui/vpn';
import { configText, confFilename, type VPNDeviceConfig } from '../lib/config';
import { qrMatrix } from '../lib/qr';

export interface ConfigPanelProps {
  name: string;
  cfg: VPNDeviceConfig;
  privateKey: string;
  /** Must drop the key (called once: Done, Esc, pagehide or unmount). */
  onDone: () => void;
}

function QR({ text }: { text: string }) {
  const m = React.useMemo(() => qrMatrix(text), [text]);
  const n = m.length;
  const quiet = 4;
  const size = n + 2 * quiet;
  const cells: React.ReactNode[] = [];
  m.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) cells.push(<rect key={y * n + x} x={x} y={y} width={1} height={1} />);
    })
  );
  return (
    <svg
      viewBox={`${-quiet} ${-quiet} ${size} ${size}`}
      width={200}
      height={200}
      role="img"
      aria-label="QR code of the configuration"
      shapeRendering="crispEdges"
      className="h-auto max-w-full"
    >
      {/* White quiet zone and black modules in both themes: scanners need them. */}
      <rect x={-quiet} y={-quiet} width={size} height={size} fill="#fff" />
      <g fill="#000">{cells}</g>
    </svg>
  );
}

export function ConfigPanel({ name, cfg, privateKey, onDone }: ConfigPanelProps) {
  const text = configText(cfg, privateKey);
  const ref = React.useRef<HTMLElement>(null);
  const onDoneRef = React.useRef(onDone);
  React.useLayoutEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  const doneRef = React.useRef(false);
  const finish = React.useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDoneRef.current();
  }, []);

  // A new key is a new configuration: its own Done.
  React.useEffect(() => {
    doneRef.current = false;
  }, [privateKey]);

  // The panel takes the focus when it opens (Esc works at once).
  React.useEffect(() => {
    ref.current?.focus();
  }, []);

  // StrictMode's test unmount is followed at once by a mount of the same
  // instance: the unmount's finish waits a tick, and that mount calls it off.
  const unmounting = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => {
    clearTimeout(unmounting.current);
    unmounting.current = undefined;
    window.addEventListener('pagehide', finish);
    return () => {
      window.removeEventListener('pagehide', finish);
      unmounting.current = setTimeout(finish, 0);
    };
  }, [finish]);

  const preRef = React.useRef<HTMLPreElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied.');
    } catch {
      // The browser refused: select the text, to copy by hand.
      const el = preRef.current;
      const sel = window.getSelection();
      if (el && sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = confFilename(name);
      a.rel = 'noopener';
      a.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return (
    <section
      ref={ref}
      id="vpn-config"
      role="region"
      aria-label="One-time configuration"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') finish();
      }}
      className="min-w-0 rounded-lg border border-border bg-surface-2 p-4 outline-none focus-visible:ring-2 focus-visible:ring-focus"
    >
      <p className="mb-3 flex items-start gap-2">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          <b>{name}</b>: import this configuration into WireGuard now. It is shown only once.
        </span>
      </p>
      <div className="flex min-w-0 flex-col gap-3 md:flex-row md:items-start">
        <div data-vpn-qr className="shrink-0 self-center md:self-start">
          <QR text={text} />
        </div>
        <pre
          ref={preRef}
          data-vpn-conf
          className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all rounded border border-border bg-surface p-3 text-sm"
        >
          <Mono>{text}</Mono>
        </pre>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-act="copy-secret"
          onClick={() => void copy()}
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
          Copy
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={download} style={{ minHeight: 'var(--pc-touch)' }}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download .conf
        </Button>
        <Button type="button" size="sm" data-vpn-act="close" onClick={finish} style={{ minHeight: 'var(--pc-touch)' }}>
          Done: I saved it
        </Button>
      </div>
      <p className="mt-2 text-sm text-text-muted">
        Scan the code with the WireGuard app on a phone, or import the file on a computer. Done forgets the private key;
        Renew makes a new one if you lose it.
      </p>
    </section>
  );
}
