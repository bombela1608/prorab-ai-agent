"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { useClient } from "urql";
import { OnboardingNextDocument } from "@/generated/graphql/staff";
import { t } from "@/ui/messages";
import { FROM_PARAM, FROM_START } from "./start-paths";

/** The way back to the steps, on a page opened from the start page. */
export function BackToStart() {
  const params = useSearchParams();
  const { slug } = useParams<{ slug: string }>();
  if (params.get(FROM_PARAM) !== FROM_START) return null;
  return (
    <Link href={`/t/${encodeURIComponent(slug)}`} className="mb-4 inline-flex items-center gap-1 font-medium text-brand underline">
      <ArrowLeft aria-hidden size={16} />
      {t("start.backToStart")}
    </Link>
  );
}

/** True on a page opened from the start page: saving its step leads back there. */
export function useFromStart(): boolean {
  return useSearchParams().get(FROM_PARAM) === FROM_START;
}

/**
 * Opens the next open step of the setup, or the start page when all are done, so a saved step needs no way back and
 * no "Continue" (#366). Costs one query of the steps.
 */
export function useNextStep(): () => Promise<void> {
  const client = useClient();
  const router = useRouter();
  const { slug } = useParams<{ slug: string }>();
  return useCallback(async () => {
    const answer = await client.query(OnboardingNextDocument, {}, { requestPolicy: "network-only" }).toPromise();
    const next = answer.data?.onboarding.find((step) => !step.done);
    router.push(next ? `${next.url}?${FROM_PARAM}=${FROM_START}` : `/t/${encodeURIComponent(slug)}`);
  }, [client, router, slug]);
}
