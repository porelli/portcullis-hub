'use client';

/**
 * <RenameSheet>: rename a built-in device (was window.prompt). Only the
 * label changes. The name is checked here (1–64 characters, nameProblem)
 * before any request; a refusal stays in the sheet; success says
 * "Renamed." and closes it.
 */
import * as React from 'react';
import { CircleX } from 'lucide-react';
import {
  Button,
  Input,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
  toast,
  useMediaQuery,
} from '@portcullis/ui/vpn';
import { nameProblem } from '../lib/bodies';
import { useRenameDevice, type VPNDeviceView } from '../lib/queries';

export interface RenameSheetProps {
  device: VPNDeviceView;
  onClose: () => void;
}

export function RenameSheet({ device, onClose }: RenameSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const [name, setName] = React.useState(device.name);
  const [problem, setProblem] = React.useState('');
  const [err, setErr] = React.useState('');
  const rename = useRenameDevice();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    const p = nameProblem(name);
    setProblem(p);
    if (p) return;
    rename.mutate(
      { id: device.id, name: name.trim() },
      {
        onSuccess: () => {
          toast.success('Renamed.');
          onClose();
        },
        onError: (e2) => setErr(e2.message),
      }
    );
  };

  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        closeProps={PD_DIALOG_CLOSE}
        aria-labelledby={PD_DIALOG_TITLE_ID}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[480px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle id={PD_DIALOG_TITLE_ID}>Rename {device.name}</SheetTitle>
          <SheetDescription>Only the label changes; the device keeps working.</SheetDescription>
        </SheetHeader>
        <form id="vpn-rename-form" noValidate onSubmit={submit} className="flex flex-col gap-1.5">
          <label htmlFor="vpn-rename" className="text-sm font-medium">
            Device name
          </label>
          <Input
            id="vpn-rename"
            maxLength={64}
            autoComplete="off"
            value={name}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? 'vpn-rename-hint vpn-rename-err' : 'vpn-rename-hint'}
            onChange={(e) => {
              setName(e.target.value);
              if (problem) setProblem('');
            }}
            style={{ minHeight: 'var(--pc-touch)' }}
          />
          <p id="vpn-rename-hint" className="text-sm text-text-muted">
            1–64 characters
          </p>
          {problem ? (
            <p id="vpn-rename-err" role="alert" className="flex items-start gap-1.5 text-sm text-danger-text">
              <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{problem}</span>
            </p>
          ) : null}
          {err ? (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-danger-text">
              <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{err}</span>
            </p>
          ) : null}
        </form>
        <SheetFooter className="mt-auto gap-2">
          <Button type="button" variant="outline" onClick={onClose} style={{ minHeight: 'var(--pc-touch)' }}>
            Cancel
          </Button>
          <Button
            write
            type="submit"
            form="vpn-rename-form"
            disabled={rename.isPending}
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            Rename
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
