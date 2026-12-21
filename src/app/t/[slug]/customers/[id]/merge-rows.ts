import { contactText, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";

/** One customer of a merge, as the comparison needs it. `orders` is null for a person who may not read orders. */
export interface MergeSide {
  id: string;
  displayName: string;
  contacts: readonly { kind: string; value: string; isPrimary: boolean }[];
  addresses: readonly unknown[];
  balance: { amount: string; currency: string };
  orders: number | null;
}

export interface MergeRow {
  key: string;
  label: string;
  stays: string;
  merged: string;
}

/** The kinds of contacts shown, each in its own row. */
const CONTACT_ROWS = [
  { kind: "PHONE", label: "customers.merge.phone" },
  { kind: "EMAIL", label: "customers.merge.email" },
] as const;

/** A contact as the server compares it: phones by their digits, emails in lower case. */
const sameKey = (contact: { kind: string; value: string }) => `${contact.kind}:${contact.kind === "PHONE" ? contact.value.replace(/[^\d]/g, "") : contact.value.trim().toLowerCase()}`;

/**
 * What the merge screen shows (PILOT-F7, Customers): the values of the customer that stays, and what the other one
 * brings: its contacts are added unless the one that stays has them, its addresses and orders move, its balance is
 * added. The name of the one that stays wins.
 */
export function mergeRows(stays: MergeSide, merged: MergeSide): MergeRow[] {
  const none = t("customers.merge.none");
  const rows: MergeRow[] = [{ key: "name", label: t("customers.merge.name"), stays: stays.displayName, merged: merged.displayName }];
  const known = new Set(stays.contacts.map(sameKey));
  for (const { kind, label } of CONTACT_ROWS) {
    const own = stays.contacts.filter((contact) => contact.kind === kind);
    const theirs = merged.contacts.filter((contact) => contact.kind === kind);
    if (own.length === 0 && theirs.length === 0) continue;
    rows.push({
      key: kind.toLowerCase(),
      label: t(label),
      stays: own.map(contactText).join(", ") || none,
      merged:
        theirs.map((contact) => t(known.has(sameKey(contact)) ? "customers.merge.alreadyThere" : "customers.merge.isAdded", { value: contactText(contact) })).join(", ") || none,
    });
  }
  const moving = (count: number) => (count > 0 ? t("customers.merge.moves", { value: String(count) }) : "0");
  rows.push({ key: "addresses", label: t("customers.merge.addresses"), stays: String(stays.addresses.length), merged: moving(merged.addresses.length) });
  if (stays.orders !== null && merged.orders !== null) rows.push({ key: "orders", label: t("customers.merge.orders"), stays: String(stays.orders), merged: moving(merged.orders) });
  const money = (side: MergeSide) => formatMoney(side.balance.amount, side.balance.currency);
  rows.push({ key: "balance", label: t("customers.merge.balance"), stays: money(stays), merged: BigInt(merged.balance.amount) === BigInt(0) ? money(merged) : t("customers.merge.isAdded", { value: money(merged) }) });
  return rows;
}

/** The text under the comparison: it cannot be undone, and a differing name is kept as a note. */
export function mergeWarning(stays: MergeSide, merged: MergeSide): string {
  const sameName = stays.displayName.trim() === merged.displayName.trim();
  return sameName ? t("customers.merge.cannotUndo") : `${t("customers.merge.cannotUndo")} ${t("customers.merge.nameKept", { name: merged.displayName })}`;
}
