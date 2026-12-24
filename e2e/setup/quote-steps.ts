// The steps of e2e/quote-to-payment.spec.ts that have no page on main yet, or that only the provider will take, run
// here with the code of the app (see roles-company.ts for why in tsx): the same GraphQL operations that the pages of
// #618 and #573 send, with the sessions of the setup. A production build takes only the stored operations of its pages,
// so the spec cannot send them itself. Takes the name of a step and its JSON; prints JSON on its last line.
//
// `card` stands in for the payment page and the message of the provider, which come with the adapter `stripe`
// (PILOT-B5 part 2). It writes what that message will write: the payment, `captured` (which asks the worker for the
// receipt), and the money on the invoice.

// A module, so its `main` does not meet that of another script.
export {};

process.loadEnvFile(".env.local");
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

/** The provider of the card payment: the worker sends its refunds to the fake (PAYMENTS_ADAPTER=fake). */
const PROVIDER = "fake";
/** The visit starts a few minutes ago, so it can be started and finished now. */
const VISIT_STARTED_MS = 5 * 60_000;
const VISIT_MS = 30 * 60_000;
/** An address of the documentation range, for the limit of the portal per address. */
const CUSTOMER_IP = "198.51.100.7";

type Setup = { tenantId: string; slug: string; office: string; specialist: { cookie: string; employeeId: string }; locationId: string; service: { id: string }; customer: { id: string } };
type Input = Record<string, string | number | boolean> & { setup: Setup };

const QUOTE = "id number status publicUrl order { id number status }";
const INVOICE = "id number status total { amount } balance { amount } creditNotes { number amount { amount } }";
const PAYMENT = "id status refunded { amount } receipt { name } refunds { amount { amount } settledAt failedAt creditNote { number } }";
const usd = (amount: string | number) => ({ amount: String(amount), currency: "USD" });

async function main() {
  const [step, json] = process.argv.slice(2);
  const input = JSON.parse(json) as Input;
  const { setup } = input;
  const { staff } = await import("../../test/staff");
  const { IDEMPOTENCY_KEY_HEADER } = await import("@/platform/commands");
  const { portalGraphQL } = await import("@/platform/graphql/endpoints");
  const { platformUrl } = await import("@/platform/hosts");
  const { newId } = await import("@/platform/ids");

  /** One operation; the payload of `field`, which must have no errors unless `refusals` is set. */
  const run = async (cookie: string, query: string, variables: Record<string, unknown>, field: string, refusals = false) => {
    const answer = await staff(setup.slug, cookie, query, variables);
    if (answer.errors) throw new Error(JSON.stringify(answer.errors));
    const payload = answer.data![field] as { errors?: unknown[] } & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!refusals && payload?.errors?.length) throw new Error(`${field}: ${JSON.stringify(payload.errors)}`);
    return payload;
  };
  const office = (query: string, variables: Record<string, unknown>, field: string, refusals = false) => run(setup.office, query, variables, field, refusals);
  const specialist = (query: string, variables: Record<string, unknown>, field: string) => run(setup.specialist.cookie, query, variables, field);

  let result: unknown;
  switch (step) {
    // The specialist writes the quote and sends it; their limit asks for an approval.
    case "quote": {
      const saved = await specialist("mutation($input: QuoteInput!) { quoteSave(input: $input) { quote { id } errors { code reason field } } }", {
        input: { customerId: setup.customer.id, locationId: setup.locationId, lines: [{ catalogItemId: setup.service.id, quantity: String(input.quantity) }] },
      }, "quoteSave");
      result = (await specialist(`mutation($id: ID!) { quoteSubmit(id: $id) { quote { ${QUOTE} } errors { code reason } } }`, { id: saved.quote.id }, "quoteSubmit")).quote;
      break;
    }
    case "approve":
      result = (await office(`mutation($id: ID!) { quoteApprove(id: $id) { quote { ${QUOTE} } errors { code reason } } }`, { id: input.quoteId }, "quoteApprove")).quote;
      break;
    // The customer accepts on the host of the company, as the quote page of #573 does.
    case "accept": {
      const request = new Request(`http://${setup.slug}.${platformUrl().host}/portal/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": CUSTOMER_IP, [IDEMPOTENCY_KEY_HEADER]: newId() },
        body: JSON.stringify({
          query: "mutation($token: String!, $name: String!) { quoteAcceptByToken(token: $token, signedName: $name) { quote { status acceptedName } errors { code reason } } }",
          variables: { token: input.token, name: input.name },
        }),
      });
      result = ((await (await portalGraphQL(request)).json()) as { data: unknown }).data;
      break;
    }
    // The office plans a visit of the specialist and confirms the order; the specialist does the visit; the office
    // issues the draft invoice that finishing it made.
    case "visit": {
      const quote = (await staff(setup.slug, setup.office, `query($id: ID!) { quote(id: $id) { ${QUOTE} } }`, { id: input.quoteId })).data!.quote as { order: { id: string; status: string } };
      const orderId = quote.order.id;
      const startsAt = new Date(Date.now() - VISIT_STARTED_MS);
      const held = await office("mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason } } }", {
        input: {
          kind: "ON_PREMISES",
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + VISIT_MS).toISOString(),
          locationId: setup.locationId,
          employeeIds: [setup.specialist.employeeId],
          orderId,
        },
      }, "appointmentHold");
      await office("mutation($id: ID!) { orderConfirm(id: $id) { errors { code reason } } }", { id: orderId }, "orderConfirm");
      for (const field of ["appointmentStart", "appointmentFinish"]) {
        await specialist(`mutation($id: ID!, $at: DateTime!) { ${field}(id: $id, occurredAt: $at) { errors { code reason } } }`, { id: held.appointment.id, at: new Date().toISOString() }, field);
      }
      const order = (await staff(setup.slug, setup.office, `query($id: ID!) { order(id: $id) { status total { amount } invoices { ${INVOICE} } } }`, { id: orderId })).data!.order as {
        status: string;
        invoices: { id: string; status: string }[];
      };
      const draft = order.invoices.find((invoice) => invoice.status === "DRAFT");
      if (draft) await office("mutation($id: ID!) { invoiceIssue(id: $id) { errors { code reason } } }", { id: draft.id }, "invoiceIssue");
      result = { quoteOrder: quote.order, order, invoiceId: draft?.id ?? null };
      break;
    }
    case "receiptsOn":
      // A receipt is emailed only while messages to customers are on as well (messages.send, PILOT-B8), as an owner switches them.
      await office('mutation { tenantSettingSet(key: "messages.send", value: true) { errors { code } } }', {}, "tenantSettingSet");
      result = await office('mutation { tenantSettingSet(key: "receipts.send", value: true) { errors { code } } }', {}, "tenantSettingSet");
      break;
    case "cash":
      result = (
        await office("mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code reason } } }", {
          input: { customerId: setup.customer.id, method: "CASH", amount: usd(input.amount as string), allocations: [{ invoiceId: input.invoiceId, amount: usd(input.amount as string) }] },
        }, "paymentRecordOffline")
      ).payment;
      break;
    case "card": {
      const { withTenant } = await import("@/platform/tenancy");
      const { PAYMENT: PAYMENT_FLOW, created, mustTransition } = await import("@/platform/transitions");
      const { allocate, refreshBalance } = await import("@/modules/finance/billing");
      const paymentId = newId();
      const invoiceId = String(input.invoiceId);
      const amount = BigInt(input.amount as string);
      await withTenant(setup.tenantId, async (tx) => {
        const now = new Date();
        const scope = { tx, tenantId: setup.tenantId, actor: { type: "system" as const, id: null }, requestId: newId(), now, can: () => true };
        await tx.$executeRaw`select 1 from invoice where id = ${invoiceId}::uuid for update`;
        const { currency } = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { currency: true } });
        await tx.payment.create({
          data: {
            id: paymentId,
            tenantId: setup.tenantId,
            customerId: setup.customer.id,
            method: "card",
            amount,
            capturedAmount: amount,
            currency,
            receivedOn: new Date(now.toISOString().slice(0, 10)),
            provider: PROVIDER,
            providerRef: `pi_fake_${paymentId}`,
            idempotencyKey: paymentId,
            createdAt: now,
            updatedAt: now,
          },
        });
        await created(scope, { workflow: PAYMENT_FLOW, id: paymentId });
        await mustTransition(scope, { workflow: PAYMENT_FLOW, id: paymentId }, "captured");
        await allocate(scope, paymentId, invoiceId, amount);
        await refreshBalance(scope, invoiceId);
      });
      result = { id: paymentId };
      break;
    }
    case "refund":
      result = await office(
        `mutation($id: ID!, $amount: MoneyInput!, $creditNote: Boolean!, $invoiceId: ID) {
          paymentRefund(id: $id, amount: $amount, reason: "Second visit not needed", creditNote: $creditNote, invoiceId: $invoiceId) { errors { code reason } } }`,
        { id: input.paymentId, amount: usd(input.amount as string), creditNote: input.creditNote, invoiceId: input.invoiceId },
        "paymentRefund",
      );
      break;
    case "invoice":
      result = (await staff(setup.slug, setup.office, `query($id: ID!) { invoice(id: $id) { ${INVOICE} } }`, { id: input.invoiceId })).data!.invoice;
      break;
    case "payment":
      result = (await staff(setup.slug, setup.office, `query($id: ID!) { payment(id: $id) { ${PAYMENT} } }`, { id: input.paymentId })).data!.payment;
      break;
    default:
      throw new Error(`No step ${step}.`);
  }
  process.stdout.write(`\n${JSON.stringify(result)}\n`);
  process.exit(0);
}

void main();
