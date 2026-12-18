"use client";

import { ErrorState } from "@/ui/error-state";

/** A page of the company failed to load. The digest is the request id, the reference number for support. */
export default function CompanyError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorState reference={error.digest} onRetry={retry} />;
}
