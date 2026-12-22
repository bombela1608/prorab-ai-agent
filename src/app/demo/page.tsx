import type { Metadata } from "next";
import { headers } from "next/headers";
import { MyAccountDocument } from "@/generated/graphql/account";
import { currentAccount, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { DemoStart, type DemoPageState } from "./demo-start";
import { demoEnabled } from "./enabled";
import { DEMO_ENDED_PARAM } from "./paths";

export const metadata: Metadata = { title: t("demo.start.title") };

/**
 * The start page of the demo (PILOT-F10): the visitor chooses to look as the owner or the specialist.
 * Cost: none without a session; with one, the session and the operation `MyAccount` for the email in the question
 * before signing out.
 */
export default async function DemoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ended = (await searchParams)[DEMO_ENDED_PARAM] !== undefined;
  const state: DemoPageState = !demoEnabled(await headers()) ? "off" : ended ? "ended" : "start";
  const context = state === "off" ? null : await currentAccount();
  const signedInAs = context ? (await runOperation(context, MyAccountDocument, {}, { surface: "account" })).account.email : null;
  return <DemoStart state={state} signedInAs={signedInAs} />;
}
