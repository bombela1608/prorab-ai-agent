import type { Metadata } from "next";
import { PortalOrdersDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";
import { formatDate } from "@/ui/format";
import { t } from "@/ui/messages";
import { customerMetadata } from "../_customer/metadata";
import { PageTitle, RecordList, RecordRow } from "../_customer/rows";
import { CustomerPage } from "../_customer/shell";
import { isComing, servicesOf, visitTime } from "../_customer/visits";
import { ORDERS_PATH, orderPath } from "../paths";

// The orders of the signed-in customer (PILOT-F6): those with a visit to come first, then the earlier ones, newest
// first. "Show more" is a plain link with the cursor, so it works without JavaScript.

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The name of the cursor of the next page in the address. */
const AFTER_PARAM = "after";

export const metadata: Metadata = customerMetadata(t("portal.orders.pageTitle"));

/** Cost: one portal operation that reads 20 orders. */
export default async function OrdersPage({ searchParams }: Props) {
  const after = (await searchParams)[AFTER_PARAM];
  const { company, orders } = await runPortalOperation(PortalOrdersDocument, { after: typeof after === "string" ? after : null });
  const now = new Date().getTime();
  const coming = orders.nodes.filter((order) => order.appointments.some((visit) => isComing(visit, now)));
  const earlier = orders.nodes.filter((order) => !coming.includes(order));
  const row = (order: (typeof orders.nodes)[number]) => {
    const next = order.appointments.find((visit) => isComing(visit, now));
    const status = t(`portal.orders.status.${order.status}`);
    return (
      <RecordRow
        key={order.id}
        href={orderPath(order.id)}
        title={t("portal.orders.row", { services: servicesOf(order.appointments), number: order.number })}
        meta={next ? visitTime(next, company) : t("portal.orders.rowMeta", { status, date: formatDate(order.appointments[0]?.startsAt ?? order.createdAt, company.timeZone, company.locale) })}
        extra={next ? [status, next.specialistName && t("portal.visit.with", { name: next.specialistName })].filter(Boolean).join(" · ") : undefined}
      />
    );
  };

  return (
    <CustomerPage company={company} current="orders">
      <PageTitle>{t("portal.orders.title")}</PageTitle>
      {orders.nodes.length === 0 && <p className="text-text-muted">{t("portal.orders.empty")}</p>}
      {coming.length > 0 && (
        <section aria-labelledby="coming" className="flex flex-col gap-2">
          <h2 id="coming" className="text-lg font-semibold">
            {t("portal.orders.coming")}
          </h2>
          <RecordList>{coming.map(row)}</RecordList>
        </section>
      )}
      {earlier.length > 0 && (
        <section aria-labelledby="earlier" className="flex flex-col gap-2">
          <h2 id="earlier" className="text-lg font-semibold">
            {t("portal.orders.earlier")}
          </h2>
          <RecordList>{earlier.map(row)}</RecordList>
        </section>
      )}
      {orders.pageInfo.hasNextPage && orders.pageInfo.endCursor && (
        <a href={`${ORDERS_PATH}?${new URLSearchParams({ [AFTER_PARAM]: orders.pageInfo.endCursor })}`} className="self-start font-medium text-text underline">
          {t("portal.orders.more")}
        </a>
      )}
    </CustomerPage>
  );
}
