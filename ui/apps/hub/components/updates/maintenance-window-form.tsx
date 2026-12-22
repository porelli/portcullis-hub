'use client';

/**
 * <MaintenanceWindowForm>: the window (server time, HH:MM verbatim) and the
 * security delay (GET/PUT /api/settings/updates), at the bottom of the
 * Updates page. Invalid values show inline and send nothing; a server
 * error shows inline; a save toasts "Update settings saved".
 */
import * as React from 'react';
import type { UpdateSettings } from '@portcullis/api';
import {
  Button,
  FormDescription,
  FormField,
  FormLabel,
  FormMessage,
  Input,
  Skeleton,
  toast,
  useMediaQuery,
} from '@portcullis/ui';
import { useSaveUpdateSettings, useUpdateSettings } from '../../lib/updates/queries';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const HHMM_ERROR = 'Use HH:MM, 24-hour (for example 03:00).';
const DAYS_ERROR = 'A whole number of days, 1 to 90.';

type Values = { window_start: string; window_end: string; security_days: string };
type Errors = Partial<Record<keyof Values, string>>;

/** The form's values, checked: the PUT body, or the errors by field. */
export function checkWindow(v: Values): { body: UpdateSettings } | { errors: Errors } {
  const errors: Errors = {};
  const start = v.window_start.trim();
  const end = v.window_end.trim();
  const days = v.security_days.trim();
  if (!HHMM.test(start)) errors.window_start = HHMM_ERROR;
  if (!HHMM.test(end)) errors.window_end = HHMM_ERROR;
  const n = Number(days);
  if (!/^\d+$/.test(days) || n < 1 || n > 90) errors.security_days = DAYS_ERROR;
  if (Object.keys(errors).length) return { errors };
  return { body: { window_start: start, window_end: end, security_days: n } };
}

function WindowFields({ initial }: { initial: UpdateSettings }) {
  const save = useSaveUpdateSettings();
  const wide = useMediaQuery('(min-width: 768px)');
  const [values, setValues] = React.useState<Values>({
    window_start: initial.window_start,
    window_end: initial.window_end,
    security_days: String(initial.security_days),
  });
  const [errors, setErrors] = React.useState<Errors>({});
  const [serverError, setServerError] = React.useState<string | null>(null);

  const field = (name: keyof Values) => ({
    value: values[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [name]: e.target.value })),
    'aria-invalid': errors[name] ? true : undefined,
    'aria-describedby': errors[name] ? `${name}-error` : undefined,
  });

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const checked = checkWindow(values);
    if ('errors' in checked) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    try {
      await save.mutateAsync(checked.body);
      toast.success('Update settings saved');
    } catch (err) {
      setServerError((err as Error).message || 'Failed');
    }
  };

  return (
    <form noValidate onSubmit={onSubmit} className="max-w-3xl space-y-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start gap-4">
        <FormField className="flex-1 md:flex-none">
          <FormLabel htmlFor="upd-win-start">From</FormLabel>
          <Input id="upd-win-start" data-upd-win-start="" className="font-mono md:w-24" maxLength={5} spellCheck={false} {...field('window_start')} />
          <FormMessage id="window_start-error">{errors.window_start}</FormMessage>
        </FormField>
        <FormField className="flex-1 md:flex-none">
          <FormLabel htmlFor="upd-win-end">To</FormLabel>
          <Input id="upd-win-end" data-upd-win-end="" className="font-mono md:w-24" maxLength={5} spellCheck={false} {...field('window_end')} />
          <FormMessage id="window_end-error">{errors.window_end}</FormMessage>
        </FormField>
        <FormField className="w-full md:w-auto">
          <FormLabel htmlFor="upd-sec-days">Security delay (days)</FormLabel>
          <Input
            id="upd-sec-days"
            data-upd-sec-days=""
            type="number"
            min={1}
            max={90}
            step={1}
            className="font-mono md:w-28"
            {...field('security_days')}
            aria-describedby={[errors.security_days ? 'security_days-error' : '', 'upd-sec-days-hint'].filter(Boolean).join(' ')}
          />
          <FormDescription id="upd-sec-days-hint" className="text-xs">
            Doctor warns when a security fix waits longer.
          </FormDescription>
          <FormMessage id="security_days-error">{errors.security_days}</FormMessage>
        </FormField>
        <Button
          write
          type="submit"
          variant="outline"
          size="sm"
          className={wide ? 'mt-7' : 'w-full'}
          data-upd-settings-save=""
          disabled={save.isPending}
        >
          Save
        </Button>
      </div>
      {serverError && (
        <div role="alert" className="text-sm text-danger-text">
          {serverError}
        </div>
      )}
    </form>
  );
}

export function MaintenanceWindowForm() {
  const settings = useUpdateSettings();
  if (settings.error) {
    return (
      <div role="alert" className="text-sm text-danger-text">
        {settings.error.message || 'Failed'}
      </div>
    );
  }
  if (!settings.data) return <Skeleton className="h-24 w-full max-w-3xl" />;
  return <WindowFields initial={settings.data} />;
}
