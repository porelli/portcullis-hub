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
   * A write action. While writes are blocked (useCanWrite() false: an
   * impersonation, or no session at all) it is inert and says why, without
   * hover: the reason is visible text next to it, linked by aria-describedby,
   * and the wrapper (which, unlike the disabled control, takes the pointer)
   * carries it as a title too. A button is disabled; an asChild link loses its
   * href and gets aria-disabled, tabIndex -1 and a click that does nothing.
   */
  write?: boolean;
}

type ChildProps = {
  href?: string;
  role?: string;
  tabIndex?: number;
  onClick?: React.MouseEventHandler;
  'aria-disabled'?: boolean;
};

const preventClick: React.MouseEventHandler = (e) => e.preventDefault();

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, write = false, style, disabled, title, children, onClick, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    const canWrite = useCanWrite();
    const reasonId = React.useId();
    const blocked = write && !canWrite;
    const describedBy = blocked
      ? [props['aria-describedby'], reasonId].filter(Boolean).join(' ')
      : props['aria-describedby'];

    let content = children;
    if (blocked && asChild && React.isValidElement<ChildProps>(children)) {
      // An inert link: no href to follow, out of the tab order, no click.
      content = React.cloneElement(children, {
        href: undefined,
        role: 'link',
        tabIndex: -1,
        'aria-disabled': true,
        onClick: preventClick,
      });
    }

    const button = (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        style={{ minHeight: 'var(--pc-touch)', ...style }}
        ref={ref}
        {...props}
        onClick={blocked ? undefined : onClick}
        disabled={asChild && blocked ? undefined : disabled || blocked}
        aria-disabled={blocked ? true : props['aria-disabled']}
        title={blocked ? READ_ONLY_REASON : title}
        aria-describedby={describedBy}
      >
        {content}
      </Comp>
    );
    if (!blocked) return button;
    return (
      <span data-write-blocked="" title={READ_ONLY_REASON} className="inline-flex flex-wrap items-center gap-2">
        {button}
        <span id={reasonId} className="text-xs text-text-muted">
          {READ_ONLY_REASON}
        </span>
      </span>
    );
  }
);
Button.displayName = 'Button';

export { Button, buttonVariants };
