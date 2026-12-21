'use client';

import { toast as sonnerToast, type ExternalToast } from 'sonner';

export { Toaster } from 'sonner';

function error(message: string, opts?: ExternalToast) {
  const truncated = message.length > 200 ? message.slice(0, 200) : message;
  return sonnerToast.error(truncated, opts);
}

export const toast = {
  ...sonnerToast,
  error,
};
