"use client";

import { createContext, useContext, type ReactNode } from "react";
import { t } from "../messages";

/** What the shell loads once: the person, the company and the permissions. See "Showing what is allowed" in docs/ui/README.md. */
export interface ShellValue {
  slug: string;
  /** The membership of the person in this company: one login in one company. Data kept on the device is kept per membership. */
  memberId: string;
  tenantStatus: string;
  /** The company of the public demo (PILOT-F10). It is read-only, with the reason of the demo. */
  isDemo?: boolean;
  permissions: readonly string[];
  /** The permissions of `permissions` whose range is "all", not "own". Missing means none. */
  permissionsForAll?: readonly string[];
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

/**
 * True if the person's role has the permission with the range "all". For an action that the server refuses with the
 * range "own", such as merging customers (PILOT-B9).
 */
export function useCanForAll(permission: string): boolean {
  return (useShell().permissionsForAll ?? []).includes(permission);
}

/** useCan for permissions known only while rendering, such as those of the pages a list links to. */
export function usePermissions(): (permission: string) => boolean {
  const { permissions } = useShell();
  return (permission) => permissions.includes(permission);
}

/** Why nothing can be changed in this company, or null if changes are allowed. Outside the staff app it is null. */
export function readOnlyReason(shell: Pick<ShellValue, "tenantStatus" | "isDemo"> | null): string | null {
  if (shell?.isDemo) return t("errors.demo");
  if (shell?.tenantStatus === "READ_ONLY") return t("errors.readOnly");
  return null;
}

/** The reason of useReadOnly, shown on every disabled change. See "Showing what is allowed" in docs/ui/README.md. */
export function useReadOnlyReason(): string | null {
  return readOnlyReason(useOptionalShell());
}

/** True when the company is read-only, or the demo. Changes are then shown disabled, with the reason. */
export function useReadOnly(): boolean {
  return useReadOnlyReason() !== null;
}
