/**
 * <BrandMark>: the Portcullis logo mark (inline SVG).
 * Copied from web/mark.svg with theme-aware fill colors: the arch takes
 * its colour from the .pc-mark-arch class rule (fill: var(--arch), set per
 * theme in portcullis-tokens.css), which also reaches a <use> copy.
 */

export interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width="32"
      height="32"
      aria-hidden="true"
      className={className}
    >
      <path
        fill="var(--pc-mark-bars)"
        d="M5 11h22v2H5z M5 17h22v2H5z M9 7h2v14l-1 2.5-1-2.5z M15 4h2v17l-1 2.5-1-2.5z M21 7h2v14l-1 2.5-1-2.5z"
      />
      <path
        className="pc-mark-arch"
        d="M2 30V16a14 14 0 0 1 28 0v14h-3V16a11 11 0 0 0-22 0v14z"
      />
    </svg>
  );
}
