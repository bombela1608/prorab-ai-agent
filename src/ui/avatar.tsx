import { cn } from "./cn";

// The initials of a person in a soft circle, as in the account menu. Decoration: the name is always next to it.

/** The tones of the circles, each a soft background with its text colour at WCAG AA contrast. */
const TONES = ["bg-brand-soft text-brand", "bg-success-soft text-success", "bg-warning-soft text-warning", "bg-surface-muted text-text"] as const;

/** At most two letters: the first of the first two words. */
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

/** The same name always gets the same tone, so a person keeps one colour on every screen. */
export function toneOf(name: string): (typeof TONES)[number] {
  let sum = 0;
  for (const char of name) sum = (sum + char.charCodeAt(0)) % TONES.length;
  return TONES[sum];
}

/** The initials of a person. See docs/ui/components.md#avatar. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden className={cn("flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold", toneOf(name), className)}>
      {initialsOf(name)}
    </span>
  );
}

/** A name with its initials before it, for the person or company of a row in a list. */
export function AvatarName({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <Avatar name={name} className="size-7 text-xs" />
      <span className="min-w-0 break-words">{name}</span>
    </span>
  );
}
