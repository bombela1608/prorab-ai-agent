"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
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
