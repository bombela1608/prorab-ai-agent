import type { GraphQLResolveInfo } from "graphql";
import { asksOnlyCount } from "@/platform/graphql/resolvers";
import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { discardInvoice, issueCreditNoteCommand, issueInvoice, allocatePayment, recordOfflinePayment, refundPayment, returnPayment, saveInvoice, sendInvoiceAgain, voidInvoice, writeOffInvoice } from "./commands";
import { customerCredit, readCreditNote, readInvoice, readInvoices, readPayment, readPayments } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;

/** Runs a command and answers with its record as it is now, or the errors with the current record. */
function mutation(command: AnyCommand, field: "invoice" | "payment" | "creditNote") {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, command.permission);
    const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const read = (id: string) =>
      (field === "invoice"
        ? readInvoice(allowed(context, "invoice.read"), id)
        : field === "payment"
          ? readPayment(allowed(context, "payment.read"), id)
          : readCreditNote(allowed(context, "invoice.read"), id)
      ).catch(() => null);
    if (result.ok) return { [field]: await read(result.value.id), errors: [] };
    const id = (result.current as { id?: string } | undefined)?.id;
    return { [field]: id ? await read(id) : null, errors: result.errors };
  };
}

/** Resolvers of the invoice and payment operations in docs/api/graphql/staff/01-mvp.graphql. */
export const financeResolvers = {
  invoices: (_parent: unknown, args: Args, context: GraphQLContext, info?: GraphQLResolveInfo) => readInvoices(allowed(context, "invoice.read"), args, { countOnly: asksOnlyCount(info) }),
  invoice: (_parent: unknown, args: Args, context: GraphQLContext) => readInvoice(allowed(context, "invoice.read"), String(args.id)),
  payments: (_parent: unknown, args: Args, context: GraphQLContext) => readPayments(allowed(context, "payment.read"), args),
  payment: (_parent: unknown, args: Args, context: GraphQLContext) => readPayment(allowed(context, "payment.read"), String(args.id)),
  invoiceSave: mutation(saveInvoice as AnyCommand, "invoice"),
  invoiceIssue: mutation(issueInvoice as AnyCommand, "invoice"),
  invoiceSend: mutation(sendInvoiceAgain as AnyCommand, "invoice"),
  invoiceDiscard: mutation(discardInvoice as AnyCommand, "invoice"),
  invoiceVoid: mutation(voidInvoice as AnyCommand, "invoice"),
  paymentRecordOffline: mutation(recordOfflinePayment as AnyCommand, "payment"),
  paymentReturned: mutation(returnPayment as AnyCommand, "payment"),
  invoiceWriteOff: mutation(writeOffInvoice as AnyCommand, "invoice"),
  creditNoteIssue: mutation(issueCreditNoteCommand as AnyCommand, "creditNote"),
  paymentRefund: mutation(refundPayment as AnyCommand, "payment"),
  paymentAllocate: mutation(allocatePayment as AnyCommand, "payment"),
  customerCredit: (parent: { id: string }, _args: Args, context: GraphQLContext) => customerCredit(allowed(context, "customer.read"), parent.id),
};
