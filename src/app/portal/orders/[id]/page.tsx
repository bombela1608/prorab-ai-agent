import type { Metadata } from "next";
import { cache } from "react";
import { PortalOrderDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";
import { formatDate } from "@/ui/format";
import { t } from "@/ui/messages";
import { LinesCard } from "../../_customer/lines";
import { customerMetadata } from "../../_customer/metadata";
import { moneyIn } from "../../_customer/money";
import { PageTitle } from "../../_customer/rows";
import { CustomerPage } from "../../_customer/shell";
import { visitTime } from "../../_customer/visits";
import { ORDERS_PATH } from "../../paths";

// One order of the signed-in customer (PILOT-F6): its visits, lines and sums. Moving and cancelling come with PILOT-B6;
// until then the page says whom to ask. It works without JavaScript.

type Props = { params: Promise<{ id: string }> };

/** The company and the order, read once per page load: the title and the page share them. */
const loadOrder = cache((id: string) => runPortalOperation(PortalOrderDocument, { id }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { order } = await loadOrder((await params).id);
  return customerMetadata(order ? t("portal.order.pageTitle", { number: order.number }) : t("portal.order.notFound"));
}

/** Cost: one portal operation that reads one order, shared with the title. */
export default async function OrderPage({ params }: Props) {
  const { company, order } = await loadOrder((await params).id);
  if (!order) {
    return (
      <CustomerPage company={company} current="orders">
        <PageTitle>{t("portal.order.notFound")}</PageTitle>
        <p>{t("portal.order.notFoundText")}</p>
        <a href={ORDERS_PATH} className="self-start font-medium text-text underline">
          {t("portal.nav.orders")}
        </a>
      </CustomerPage>
    );
  }
  const money = moneyIn(company.locale);
  const open = order.cancellation.rule !== "CLOSED";
  return (
    <CustomerPage company={company} current="orders">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("portal.order.title", { number: order.number })}</PageTitle>
        <p className="text-text-muted">{t(`portal.orders.status.${order.status}`)}</p>
      </header>

      <section aria-labelledby="visits" className="flex flex-col gap-2">
        <h2 id="visits" className="text-lg font-semibold">
          {t("portal.order.visits")}
        </h2>
        {order.appointments.length === 0 ? (
          <p className="text-text-muted">{t("portal.order.noVisits")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {order.appointments.map((visit) => (
              <li key={visit.id} className="flex flex-col gap-0.5 rounded-card border border-border bg-surface p-4">
                <span className="font-medium">{visit.serviceNames.join(", ")}</span>
                <span>{visitTime(visit, company)}</span>
                <span className="text-sm text-text-muted">
                  {[t(`portal.visit.status.${visit.status}`), visit.specialistName && t("portal.visit.with", { name: visit.specialistName })].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        )}
        {open && order.cancellation.requestedAt && (
          <p>{t("portal.order.requested", { date: formatDate(order.cancellation.requestedAt, company.timeZone, company.locale), company: company.displayName })}</p>
        )}
        {open && !order.cancellation.requestedAt && (
          <p className="text-text-muted">{t(company.phone ? "portal.order.change" : "portal.order.changeNoPhone", { company: company.displayName })}</p>
        )}
      </section>

      <section aria-labelledby="lines" className="flex flex-col gap-2">
        <h2 id="lines" className="text-lg font-semibold">
          {t("portal.order.lines")}
        </h2>
        <LinesCard
          caption={t("portal.order.linesCaption", { number: order.number })}
          lines={order.lines}
          money={money}
          sums={[
            { label: t("portal.order.total"), value: money(order.total), strong: true },
            { label: t("portal.order.balance"), value: money(order.balance) },
          ]}
        />
      </section>
    </CustomerPage>
  );
}
