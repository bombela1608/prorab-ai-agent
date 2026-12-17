"use client";

import { UserPlus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button } from "@/ui/button";
import { useCan } from "@/ui/data/shell";
import { t } from "@/ui/messages";
import { INVITE_PARAM, NEW_INVITATION } from "./member-paths";

/** Opens the invitation. Hidden without member.manage. */
export function InviteButton() {
  const can = useCan("member.manage");
  const pathname = usePathname();
  const params = useSearchParams();
  if (!can) return null;
  return (
    <Button
      tone="primary"
      icon={<UserPlus aria-hidden size={16} />}
      onClick={() => {
        const next = new URLSearchParams(params.toString());
        next.set(INVITE_PARAM, NEW_INVITATION);
        window.history.pushState(null, "", `${pathname}?${next}`);
      }}
    >
      {t("members.invite")}
    </Button>
  );
}
