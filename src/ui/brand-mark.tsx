import { cn } from "./cn";

/**
 * The mark of ProRab, the drawing of src/app/icon.svg in the colors of the tokens. It is decoration: the name of the
 * product stands next to it as text, so screen readers skip the mark.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 64 64" className={cn("size-8 shrink-0", className)}>
      <rect width="64" height="64" rx="14" className="fill-logo" />
      <path d="M18 12V54M18 17H33a9 9 0 0 1 0 18H18" fill="none" strokeWidth="10" strokeLinejoin="round" className="stroke-logo-accent" />
      <rect x="40" y="45" width="5" height="7" rx="1.5" className="fill-logo-accent" />
      <rect x="47" y="39" width="5" height="13" rx="1.5" className="fill-logo-accent" />
      <rect x="54" y="33" width="5" height="19" rx="1.5" className="fill-logo-accent" />
    </svg>
  );
}
