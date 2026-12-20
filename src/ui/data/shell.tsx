"use client";

import { createContext, useContext, type ReactNode } from "react";

/** What the shell loads once: the person, the company and the permissions. See "Showing what is allowed" in docs/ui/README.md. */
export interface ShellValue {
  slug: string;
  /** The membership of the person in this company: one login in one company. Data kept on the device is kept per membership. */
  memberId: string;
  tenantStatus: string;
  permissions: readonly string[];
}

const ShellContext = createContext<ShellValue | null>(null);

export function ShellProvider({ value, children }: { value: ShellValue; children: ReactNode }) {
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellValue {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShell needs a ShellProvider. The layout of /t/[slug] provides it.");
  return value;
}

/** Reads the shell, or null outside the staff app, as in Storybook. */
export function useOptionalShell(): ShellValue | null {
  return useContext(ShellContext);
}

/**
 * True if the person's role has the permission. Without it the action is hidden.
 * It only hides what cannot work: the server checks again on every call.
 */
export function useCan(permission: string): boolean {
  return usePermissions()(permission);
}

/** useCan for permissions known only while rendering, such as those of the pages a list links to. */
export function usePermissions(): (permission: string) => boolean {
  const { permissions } = useShell();
  return (permission) => permissions.includes(permission);
}

/** True when the company is read-only. Changes are then shown disabled, with the reason. */
export function useReadOnly(): boolean {
  return useOptionalShell()?.tenantStatus === "READ_ONLY";
}
