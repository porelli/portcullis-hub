'use client';

import * as React from 'react';
import { Toaster as SonnerToaster, toast as sonnerToast, type ExternalToast, type ToasterProps } from 'sonner';

/**
 * The toast region, inside id="toast" (the old UI's #toast). The id sits
 * on a wrapper: sonner's own `id` prop names a separate toaster and would
 * hide every plain toast.
 */
export function Toaster(props: ToasterProps) {
  return (
    <div id="toast">
      <SonnerToaster {...props} />
    </div>
  );
}

function error(message: string, opts?: ExternalToast) {
  const truncated = message.length > 200 ? message.slice(0, 200) : message;
  return sonnerToast.error(truncated, opts);
}

export const toast = {
  ...sonnerToast,
  error,
};
