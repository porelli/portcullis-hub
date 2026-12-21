'use client';

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './lib/utils';
import { READ_ONLY_REASON, useCanWrite } from './shell/session-context';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-accent text-accent-fg hover:bg-accent/90',
        danger: 'bg-danger text-danger-fg hover:bg-danger/90',
        outline: 'border border-border bg-surface hover:bg-surface-2',
        ghost: 'hover:bg-surface-2',
      },
      size: {
        default: 'h-10 px-4 py-2',
        sm: 'h-9 px-3',
        lg: 'h-11 px-8',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /**
   * A write action: disabled while impersonating (useCanWrite() false), with
   * the reason as its title and as its accessible description.
   */
  write?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, write = false, style, disabled, title, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    const canWrite = useCanWrite();
    const reasonId = React.useId();
    const blocked = write && !canWrite;
    const describedBy = blocked
      ? [props['aria-describedby'], reasonId].filter(Boolean).join(' ')
      : props['aria-describedby'];
    const button = (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        style={{ minHeight: 'var(--pc-touch)', ...style }}
        ref={ref}
        {...props}
        disabled={disabled || blocked}
        aria-disabled={blocked ? true : props['aria-disabled']}
        title={blocked ? READ_ONLY_REASON : title}
        aria-describedby={describedBy}
      />
    );
    if (!blocked) return button;
    return (
      <>
        {button}
        <span id={reasonId} className="sr-only">
          {READ_ONLY_REASON}
        </span>
      </>
    );
  }
);
Button.displayName = 'Button';

export { Button, buttonVariants };
