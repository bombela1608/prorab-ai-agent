// Types and operations of docs/api/graphql/portal.graphql, made from that file.
// Operations that are not built answer NOT_IMPLEMENTED. A story replaces notBuilt with its resolver.
// `npm run check` fails if this schema and the file in docs/api/graphql differ.
import { builder } from "./builder";
import { get, notBuilt, notBuiltSubscription, typeName } from "../resolvers";
import { portalQuoteResolvers } from "@/modules/quotes/portal-graphql";
import { portalCustomerResolvers } from "@/modules/portal/graphql";

export const NodeRef = builder.interfaceRef<Record<string, unknown>>("Node");
export const PageInfoRef = builder.objectRef<Record<string, unknown>>("PageInfo");
export const MoneyRef = builder.objectRef<Record<string, unknown>>("Money");
export const MoneyInputRef = builder.inputRef<Record<string, unknown>>("MoneyInput");
export const UserErrorRef = builder.objectRef<Record<string, unknown>>("UserError");
export const ErrorCodeRef = builder.enumType("ErrorCode", { values: {
    VALIDATION: { value: "VALIDATION", },
    INVALID_TRANSITION: { value: "INVALID_TRANSITION", },
    GUARD_FAILED: { value: "GUARD_FAILED", },
    CONFLICT: { value: "CONFLICT", },
    FORBIDDEN: { value: "FORBIDDEN", },
    NOT_FOUND: { value: "NOT_FOUND", },
    LIMIT_REACHED: { value: "LIMIT_REACHED", },
    RATE_LIMITED: { value: "RATE_LIMITED", },
    APPROVAL_REQUIRED: { value: "APPROVAL_REQUIRED", },
    READ_ONLY: { value: "READ_ONLY", },
  } as const });
export const ProfileRef = builder.objectRef<Record<string, unknown>>("Profile");
export const SavedAddressRef = builder.objectRef<Record<string, unknown>>("SavedAddress");
export const SavedAddressInputRef = builder.inputRef<Record<string, unknown>>("SavedAddressInput");
export const AddressRef = builder.objectRef<Record<string, unknown>>("Address");
export const AddressInputRef = builder.inputRef<Record<string, unknown>>("AddressInput");
export const ProfilePayloadRef = builder.objectRef<Record<string, unknown>>("ProfilePayload");
export const QuoteStatusRef = builder.enumType("QuoteStatus", { values: {
    DRAFT: { value: "DRAFT", },
    SENT: { value: "SENT", },
    PENDING_APPROVAL: { value: "PENDING_APPROVAL", },
    ACCEPTED: { value: "ACCEPTED", },
    DECLINED: { value: "DECLINED", },
    EXPIRED: { value: "EXPIRED", },
    SUPERSEDED: { value: "SUPERSEDED", },
    WITHDRAWN: { value: "WITHDRAWN", },
  } as const });
export const QuoteRef = builder.objectRef<Record<string, unknown>>("Quote");
export const LineRef = builder.objectRef<Record<string, unknown>>("Line");
export const QuoteConnectionRef = builder.objectRef<Record<string, unknown>>("QuoteConnection");
export const QuotePayloadRef = builder.objectRef<Record<string, unknown>>("QuotePayload");
export const InvoiceStatusRef = builder.enumType("InvoiceStatus", { values: {
    DRAFT: { value: "DRAFT", },
    OPEN: { value: "OPEN", },
    VOID: { value: "VOID", },
    PARTIALLY_PAID: { value: "PARTIALLY_PAID", },
    PAID: { value: "PAID", },
    UNCOLLECTIBLE: { value: "UNCOLLECTIBLE", },
  } as const });
export const InvoiceRef = builder.objectRef<Record<string, unknown>>("Invoice");
export const CardPaymentStateRef = builder.enumType("CardPaymentState", { values: {
    PENDING: { value: "PENDING", },
    SUCCEEDED: { value: "SUCCEEDED", },
    FAILED: { value: "FAILED", },
    CANCELLED: { value: "CANCELLED", },
  } as const });
export const CardPaymentRef = builder.objectRef<Record<string, unknown>>("CardPayment");
export const CompanyRef = builder.objectRef<Record<string, unknown>>("Company");
export const InvoiceConnectionRef = builder.objectRef<Record<string, unknown>>("InvoiceConnection");
export const CheckoutRef = builder.objectRef<Record<string, unknown>>("Checkout");
export const CheckoutPayloadRef = builder.objectRef<Record<string, unknown>>("CheckoutPayload");
export const ServiceRef = builder.objectRef<Record<string, unknown>>("Service");
export const SlotRef = builder.objectRef<Record<string, unknown>>("Slot");
export const OrderStatusRef = builder.enumType("OrderStatus", { values: {
    REQUESTED: { value: "REQUESTED", },
    CONFIRMED: { value: "CONFIRMED", },
    CANCELLED: { value: "CANCELLED", },
    IN_PROGRESS: { value: "IN_PROGRESS", },
    ON_HOLD: { value: "ON_HOLD", },
    COMPLETED: { value: "COMPLETED", },
    CLOSED: { value: "CLOSED", },
  } as const });
export const AppointmentStatusRef = builder.enumType("AppointmentStatus", { values: {
    HELD: { value: "HELD", },
    SCHEDULED: { value: "SCHEDULED", },
    CANCELLED: { value: "CANCELLED", },
    EN_ROUTE: { value: "EN_ROUTE", },
    ARRIVED: { value: "ARRIVED", },
    IN_PROGRESS: { value: "IN_PROGRESS", },
    NO_SHOW: { value: "NO_SHOW", },
    COMPLETED: { value: "COMPLETED", },
    INCOMPLETE: { value: "INCOMPLETE", },
  } as const });
export const OrderRef = builder.objectRef<Record<string, unknown>>("Order");
export const CancellationRuleRef = builder.enumType("CancellationRule", { values: {
    FREE: { value: "FREE", },
    FEE: { value: "FEE", },
    ASK: { value: "ASK", description: "The company decides. The order stays until then.", },
    CLOSED: { value: "CLOSED", description: "Work has started, or the order has ended.", },
  } as const });
export const CancellationRef = builder.objectRef<Record<string, unknown>>("Cancellation");
export const VisitRef = builder.objectRef<Record<string, unknown>>("Visit");
export const BookingInputRef = builder.inputRef<Record<string, unknown>>("BookingInput");
export const UploadTicketRef = builder.objectRef<Record<string, unknown>>("UploadTicket");
export const OrderConnectionRef = builder.objectRef<Record<string, unknown>>("OrderConnection");
export const OrderPayloadRef = builder.objectRef<Record<string, unknown>>("OrderPayload");
export const VisitPayloadRef = builder.objectRef<Record<string, unknown>>("VisitPayload");
export const UploadTicketPayloadRef = builder.objectRef<Record<string, unknown>>("UploadTicketPayload");
export const ChatMessageRef = builder.objectRef<Record<string, unknown>>("ChatMessage");
export const ProposalStateRef = builder.enumType("ProposalState", { values: {
    OPEN: { value: "OPEN", },
    BOOKED: { value: "BOOKED", },
    EXPIRED: { value: "EXPIRED", },
  } as const });
export const ProposalActionRef = builder.enumType("ProposalAction", { values: {
    BOOK: { value: "BOOK", },
    MOVE: { value: "MOVE", },
    CANCEL: { value: "CANCEL", },
  } as const });
export const BookingProposalRef = builder.objectRef<Record<string, unknown>>("BookingProposal");
export const ChatMessageConnectionRef = builder.objectRef<Record<string, unknown>>("ChatMessageConnection");
export const ChatMessagePayloadRef = builder.objectRef<Record<string, unknown>>("ChatMessagePayload");
export const VerificationRef = builder.objectRef<Record<string, unknown>>("Verification");
export const VerificationPayloadRef = builder.objectRef<Record<string, unknown>>("VerificationPayload");
export const DevicePlatformRef = builder.enumType("DevicePlatform", { values: {
    IOS: { value: "IOS", },
    ANDROID: { value: "ANDROID", },
  } as const });
export const DeviceRef = builder.objectRef<Record<string, unknown>>("Device");
export const DevicePayloadRef = builder.objectRef<Record<string, unknown>>("DevicePayload");
export const SpecialistPositionRef = builder.objectRef<Record<string, unknown>>("SpecialistPosition");
export const DeliveryRef = builder.objectRef<Record<string, unknown>>("Delivery");
export const MarketingPreferenceRef = builder.objectRef<Record<string, unknown>>("MarketingPreference");
export const MarketingPreferencePayloadRef = builder.objectRef<Record<string, unknown>>("MarketingPreferencePayload");
export const SurveyFormRef = builder.objectRef<Record<string, unknown>>("SurveyForm");
export const SurveyFormPayloadRef = builder.objectRef<Record<string, unknown>>("SurveyFormPayload");

NodeRef.implement({ resolveType: typeName, fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
  }) });

PageInfoRef.implement({ fields: (t) => ({
    hasNextPage: t.field({ type: "Boolean", nullable: false, resolve: get("hasNextPage") }),
    endCursor: t.field({ type: "String", nullable: true, resolve: get("endCursor") }),
  }) });

MoneyRef.implement({ description: "Amount in minor units, such as cents.", fields: (t) => ({
    amount: t.field({ type: "BigInt", nullable: false, resolve: get("amount") }),
    currency: t.field({ type: "String", nullable: false, resolve: get("currency") }),
  }) });

MoneyInputRef.implement({ fields: (t) => ({
    amount: t.field({ type: "BigInt", required: true, }),
    currency: t.field({ type: "String", required: true, }),
  }) });

UserErrorRef.implement({ fields: (t) => ({
    code: t.field({ type: ErrorCodeRef, nullable: false, resolve: get("code") }),
    reason: t.field({ type: "String", nullable: true, description: "Exact reason in stable form, such as time_taken. Pages take the text for it from the message files.", resolve: get("reason") }),
    message: t.field({ type: "String", nullable: false, resolve: get("message") }),
    field: t.field({ type: ["String"], nullable: { list: true, items: false }, resolve: get("field") }),
    details: t.field({ type: "JSON", nullable: true, description: "Values for the text of the reason, such as the minutes of travel_time. Null if the reason has none.", resolve: get("details") }),
  }) });

ProfileRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    displayName: t.field({ type: "String", nullable: false, resolve: get("displayName") }),
    email: t.field({ type: "String", nullable: false, resolve: get("email") }),
    phone: t.field({ type: "String", nullable: true, resolve: get("phone") }),
    locale: t.field({ type: "String", nullable: true, resolve: get("locale") }),
    addresses: t.field({ type: [SavedAddressRef], nullable: { list: false, items: false }, resolve: get("addresses") }),
  }) });

SavedAddressRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    label: t.field({ type: "String", nullable: true, resolve: get("label") }),
    address: t.field({ type: AddressRef, nullable: false, resolve: get("address") }),
    accessNotes: t.field({ type: "String", nullable: true, resolve: get("accessNotes") }),
  }) });

SavedAddressInputRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", required: false, }),
    label: t.field({ type: "String", required: false, }),
    address: t.field({ type: AddressInputRef, required: true, }),
    accessNotes: t.field({ type: "String", required: false, }),
  }) });

AddressRef.implement({ fields: (t) => ({
    line1: t.field({ type: "String", nullable: false, resolve: get("line1") }),
    line2: t.field({ type: "String", nullable: true, resolve: get("line2") }),
    city: t.field({ type: "String", nullable: false, resolve: get("city") }),
    region: t.field({ type: "String", nullable: false, resolve: get("region") }),
    postalCode: t.field({ type: "String", nullable: false, resolve: get("postalCode") }),
    country: t.field({ type: "String", nullable: false, resolve: get("country") }),
  }) });

AddressInputRef.implement({ fields: (t) => ({
    line1: t.field({ type: "String", required: true, }),
    line2: t.field({ type: "String", required: false, }),
    city: t.field({ type: "String", required: true, }),
    region: t.field({ type: "String", required: true, }),
    postalCode: t.field({ type: "String", required: true, }),
    country: t.field({ type: "String", required: true, }),
  }) });

ProfilePayloadRef.implement({ fields: (t) => ({
    profile: t.field({ type: ProfileRef, nullable: true, resolve: get("profile") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

QuoteRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    number: t.field({ type: "String", nullable: false, resolve: get("number") }),
    status: t.field({ type: QuoteStatusRef, nullable: false, resolve: get("status") }),
    lines: t.field({ type: [LineRef], nullable: { list: false, items: false }, resolve: get("lines") }),
    subtotal: t.field({ type: MoneyRef, nullable: false, resolve: get("subtotal") }),
    tax: t.field({ type: MoneyRef, nullable: false, resolve: get("tax") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
    validUntil: t.field({ type: "Date", nullable: false, resolve: get("validUntil") }),
    message: t.field({ type: "String", nullable: true, resolve: get("message") }),
    pdfUrl: t.field({ type: "URL", nullable: true, resolve: get("pdfUrl") }),
    acceptedName: t.field({ type: "String", nullable: true, resolve: get("acceptedName") }),
    acceptedAt: t.field({ type: "DateTime", nullable: true, resolve: get("acceptedAt") }),
    replacedByToken: t.field({ type: "String", nullable: true, description: "Token of the newer revision, once it is sent.", resolve: get("replacedByToken") }),
  }) });

LineRef.implement({ fields: (t) => ({
    description: t.field({ type: "String", nullable: false, resolve: get("description") }),
    quantity: t.field({ type: "Decimal", nullable: false, resolve: get("quantity") }),
    unitPrice: t.field({ type: MoneyRef, nullable: false, resolve: get("unitPrice") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
  }) });

QuoteConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [QuoteRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

QuotePayloadRef.implement({ fields: (t) => ({
    quote: t.field({ type: QuoteRef, nullable: true, resolve: get("quote") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

InvoiceRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    number: t.field({ type: "String", nullable: false, resolve: get("number") }),
    status: t.field({ type: InvoiceStatusRef, nullable: false, resolve: get("status") }),
    isOverdue: t.field({ type: "Boolean", nullable: false, resolve: get("isOverdue") }),
    lines: t.field({ type: [LineRef], nullable: { list: false, items: false }, resolve: get("lines") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
    balance: t.field({ type: MoneyRef, nullable: false, resolve: get("balance") }),
    dueAt: t.field({ type: "DateTime", nullable: true, resolve: get("dueAt") }),
    pdfUrl: t.field({ type: "URL", nullable: true, resolve: get("pdfUrl") }),
    canPay: t.field({ type: "Boolean", nullable: false, description: "False while the company cannot receive cards.", resolve: get("canPay") }),
    lastPayment: t.field({ type: CardPaymentRef, nullable: true, description: "Latest card payment, also one that is not finished.", resolve: get("lastPayment") }),
  }) });

CardPaymentRef.implement({ fields: (t) => ({
    state: t.field({ type: CardPaymentStateRef, nullable: false, resolve: get("state") }),
    amount: t.field({ type: MoneyRef, nullable: false, resolve: get("amount") }),
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    receiptUrl: t.field({ type: "URL", nullable: true, resolve: get("receiptUrl") }),
  }) });

CompanyRef.implement({ fields: (t) => ({
    displayName: t.field({ type: "String", nullable: false, resolve: get("displayName") }),
    logoUrl: t.field({ type: "URL", nullable: true, resolve: get("logoUrl") }),
    primaryColor: t.field({ type: "String", nullable: true, resolve: get("primaryColor") }),
    phone: t.field({ type: "String", nullable: true, resolve: get("phone") }),
    locale: t.field({ type: "String", nullable: false, resolve: get("locale") }),
    timeZone: t.field({ type: "String", nullable: false, resolve: get("timeZone") }),
  }) });

InvoiceConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [InvoiceRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

CheckoutRef.implement({ fields: (t) => ({
    url: t.field({ type: "URL", nullable: false, resolve: get("url") }),
    expiresAt: t.field({ type: "DateTime", nullable: false, resolve: get("expiresAt") }),
  }) });

CheckoutPayloadRef.implement({ fields: (t) => ({
    checkout: t.field({ type: CheckoutRef, nullable: true, resolve: get("checkout") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

ServiceRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    description: t.field({ type: "String", nullable: true, resolve: get("description") }),
    durationMinutes: t.field({ type: "Int", nullable: true, resolve: get("durationMinutes") }),
    priceFrom: t.field({ type: MoneyRef, nullable: true, description: "Null means: price on request. Such a service cannot be booked here.", resolve: get("priceFrom") }),
    needsAddress: t.field({ type: "Boolean", nullable: false, resolve: get("needsAddress") }),
  }) });

SlotRef.implement({ fields: (t) => ({
    startsAt: t.field({ type: "DateTime", nullable: false, resolve: get("startsAt") }),
    endsAt: t.field({ type: "DateTime", nullable: false, resolve: get("endsAt") }),
  }) });

OrderRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    number: t.field({ type: "String", nullable: false, resolve: get("number") }),
    status: t.field({ type: OrderStatusRef, nullable: false, resolve: get("status") }),
    lines: t.field({ type: [LineRef], nullable: { list: false, items: false }, resolve: get("lines") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
    balance: t.field({ type: MoneyRef, nullable: false, resolve: get("balance") }),
    appointments: t.field({ type: [VisitRef], nullable: { list: false, items: false }, resolve: get("appointments") }),
    cancellation: t.field({ type: CancellationRef, nullable: false, resolve: get("cancellation") }),
  }) });

CancellationRef.implement({ description: "What happens if the customer cancels now.", fields: (t) => ({
    rule: t.field({ type: CancellationRuleRef, nullable: false, resolve: get("rule") }),
    fee: t.field({ type: MoneyRef, nullable: true, resolve: get("fee") }),
    freeUntil: t.field({ type: "DateTime", nullable: true, description: "Until then it is free.", resolve: get("freeUntil") }),
    requestedAt: t.field({ type: "DateTime", nullable: true, description: "Set after the customer asked, while the company decides.", resolve: get("requestedAt") }),
  }) });

VisitRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    status: t.field({ type: AppointmentStatusRef, nullable: false, resolve: get("status") }),
    startsAt: t.field({ type: "DateTime", nullable: false, resolve: get("startsAt") }),
    endsAt: t.field({ type: "DateTime", nullable: false, resolve: get("endsAt") }),
    serviceNames: t.field({ type: ["String"], nullable: { list: false, items: false }, resolve: get("serviceNames") }),
    orderNumber: t.field({ type: "String", nullable: true, resolve: get("orderNumber") }),
    canReschedule: t.field({ type: "Boolean", nullable: false, resolve: get("canReschedule") }),
    cancellation: t.field({ type: CancellationRef, nullable: false, resolve: get("cancellation") }),
    specialistName: t.field({ type: "String", nullable: true, description: "First name only.", resolve: get("specialistName") }),
    specialistPhotoUrl: t.field({ type: "URL", nullable: true, resolve: get("specialistPhotoUrl") }),
  }) });

BookingInputRef.implement({ fields: (t) => ({
    serviceIds: t.field({ type: ["ID"], required: { list: true, items: true }, }),
    startsAt: t.field({ type: "DateTime", required: true, }),
    addressId: t.field({ type: "ID", required: false, }),
    notes: t.field({ type: "String", required: false, }),
    fileIds: t.field({ type: ["ID"], required: { list: false, items: true }, }),
  }) });

UploadTicketRef.implement({ fields: (t) => ({
    fileId: t.field({ type: "ID", nullable: false, resolve: get("fileId") }),
    uploadUrl: t.field({ type: "URL", nullable: false, resolve: get("uploadUrl") }),
    headers: t.field({ type: "JSON", nullable: false, resolve: get("headers") }),
    expiresAt: t.field({ type: "DateTime", nullable: false, resolve: get("expiresAt") }),
  }) });

OrderConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [OrderRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

OrderPayloadRef.implement({ fields: (t) => ({
    order: t.field({ type: OrderRef, nullable: true, resolve: get("order") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

VisitPayloadRef.implement({ fields: (t) => ({
    visit: t.field({ type: VisitRef, nullable: true, resolve: get("visit") }),
    token: t.field({ type: "String", nullable: true, description: "New token of the visit link. Set only by visitRescheduleByToken.", resolve: get("token") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

UploadTicketPayloadRef.implement({ fields: (t) => ({
    uploadTicket: t.field({ type: UploadTicketRef, nullable: true, resolve: get("uploadTicket") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

ChatMessageRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    fromCustomer: t.field({ type: "Boolean", nullable: false, resolve: get("fromCustomer") }),
    authorName: t.field({ type: "String", nullable: false, resolve: get("authorName") }),
    isAi: t.field({ type: "Boolean", nullable: false, resolve: get("isAi") }),
    body: t.field({ type: "String", nullable: false, resolve: get("body") }),
    isWriting: t.field({ type: "Boolean", nullable: false, resolve: get("isWriting") }),
    proposal: t.field({ type: BookingProposalRef, nullable: true, description: "Card with a time to confirm, or with the finished booking.", resolve: get("proposal") }),
  }) });

BookingProposalRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    action: t.field({ type: ProposalActionRef, nullable: false, description: "MOVE and CANCEL are used from v1.0 on.", resolve: get("action") }),
    state: t.field({ type: ProposalStateRef, nullable: false, resolve: get("state") }),
    serviceNames: t.field({ type: ["String"], nullable: { list: false, items: false }, resolve: get("serviceNames") }),
    startsAt: t.field({ type: "DateTime", nullable: false, resolve: get("startsAt") }),
    previousStartsAt: t.field({ type: "DateTime", nullable: true, description: "Time of the visit before a move.", resolve: get("previousStartsAt") }),
    cancellation: t.field({ type: CancellationRef, nullable: true, description: "Set for CANCEL.", resolve: get("cancellation") }),
    address: t.field({ type: AddressRef, nullable: true, resolve: get("address") }),
    price: t.field({ type: MoneyRef, nullable: false, resolve: get("price") }),
    holdExpiresAt: t.field({ type: "DateTime", nullable: true, resolve: get("holdExpiresAt") }),
    orderNumber: t.field({ type: "String", nullable: true, resolve: get("orderNumber") }),
    missing: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Fields that are still needed, such as phone.", resolve: get("missing") }),
  }) });

ChatMessageConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [ChatMessageRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

ChatMessagePayloadRef.implement({ fields: (t) => ({
    chatMessage: t.field({ type: ChatMessageRef, nullable: true, resolve: get("chatMessage") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

VerificationRef.implement({ fields: (t) => ({
    verified: t.field({ type: "Boolean", nullable: false, resolve: get("verified") }),
  }) });

VerificationPayloadRef.implement({ fields: (t) => ({
    verification: t.field({ type: VerificationRef, nullable: true, resolve: get("verification") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

DeviceRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    platform: t.field({ type: DevicePlatformRef, nullable: false, resolve: get("platform") }),
    appVersion: t.field({ type: "String", nullable: false, resolve: get("appVersion") }),
  }) });

DevicePayloadRef.implement({ fields: (t) => ({
    device: t.field({ type: DeviceRef, nullable: true, resolve: get("device") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

SpecialistPositionRef.implement({ fields: (t) => ({
    latitude: t.field({ type: "Float", nullable: false, resolve: get("latitude") }),
    longitude: t.field({ type: "Float", nullable: false, resolve: get("longitude") }),
    eta: t.field({ type: "DateTime", nullable: false, resolve: get("eta") }),
    recordedAt: t.field({ type: "DateTime", nullable: false, resolve: get("recordedAt") }),
  }) });

DeliveryRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    status: t.field({ type: AppointmentStatusRef, nullable: false, resolve: get("status") }),
    windowStart: t.field({ type: "DateTime", nullable: false, resolve: get("windowStart") }),
    windowEnd: t.field({ type: "DateTime", nullable: false, resolve: get("windowEnd") }),
    trackingRef: t.field({ type: "String", nullable: true, resolve: get("trackingRef") }),
  }) });

MarketingPreferenceRef.implement({ fields: (t) => ({
    channel: t.field({ type: "String", nullable: false, resolve: get("channel") }),
    allowed: t.field({ type: "Boolean", nullable: false, resolve: get("allowed") }),
  }) });

MarketingPreferencePayloadRef.implement({ fields: (t) => ({
    marketingPreference: t.field({ type: MarketingPreferenceRef, nullable: true, resolve: get("marketingPreference") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

SurveyFormRef.implement({ fields: (t) => ({
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    questions: t.field({ type: "JSON", nullable: false, resolve: get("questions") }),
    answered: t.field({ type: "Boolean", nullable: false, resolve: get("answered") }),
  }) });

SurveyFormPayloadRef.implement({ fields: (t) => ({
    surveyForm: t.field({ type: SurveyFormRef, nullable: true, resolve: get("surveyForm") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.queryType({ fields: (t) => ({
    profile: t.field({ type: ProfileRef, nullable: false, extensions: { directives: { auth: { permission: "customer" } } }, resolve: portalCustomerResolvers.profile }),
    quotes: t.field({ type: QuoteConnectionRef, nullable: false, args: { first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: portalCustomerResolvers.quotes }),
    quoteByToken: t.field({ type: QuoteRef, nullable: true, description: "Opens a quote from the link in the customer's message, without signing in.", args: { token: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: portalQuoteResolvers.quoteByToken }),
    company: t.field({ type: CompanyRef, nullable: false, extensions: { directives: { auth: { permission: "public" } } }, resolve: portalQuoteResolvers.company }),
    invoices: t.field({ type: InvoiceConnectionRef, nullable: false, args: { unpaidOnly: t.arg({ type: "Boolean", required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: portalCustomerResolvers.invoices }),
    invoiceByToken: t.field({ type: InvoiceRef, nullable: true, description: "Opens an invoice from a link, without signing in.", args: { token: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("invoiceByToken") }),
    services: t.field({ type: [ServiceRef], nullable: { list: false, items: false }, args: { search: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("services") }),
    slots: t.field({ type: [SlotRef], nullable: { list: false, items: false }, description: "Free times for a booking. A service at the customer needs postalCode, or addressId with a sign-in. Without a sign-in addressId answers NOT_FOUND. outside_area is a top-level VALIDATION error. At most 62 days from from to to, else VALIDATION.", args: { serviceIds: t.arg({ type: ["ID"], required: { list: true, items: true }, }), addressId: t.arg({ type: "ID", required: false, }), postalCode: t.arg({ type: "String", required: false, }), from: t.arg({ type: "Date", required: true, }), to: t.arg({ type: "Date", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("slots") }),
    visitSlotsByToken: t.field({ type: [SlotRef], nullable: { list: false, items: false }, description: "Free times for moving the visit of a link. Services, place, length and location are those of the visit, and its own time counts as free. At most 62 days, else VALIDATION.", args: { token: t.arg({ type: "String", required: true, }), from: t.arg({ type: "Date", required: true, }), to: t.arg({ type: "Date", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("visitSlotsByToken") }),
    visitSlots: t.field({ type: [SlotRef], nullable: { list: false, items: false }, description: "Free times for moving an own visit, as visitSlotsByToken.", args: { visitId: t.arg({ type: "ID", required: true, }), from: t.arg({ type: "Date", required: true, }), to: t.arg({ type: "Date", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("visitSlots") }),
    visitByToken: t.field({ type: VisitRef, nullable: true, description: "Opens a visit from a link, without signing in.", args: { token: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("visitByToken") }),
    orders: t.field({ type: OrderConnectionRef, nullable: false, args: { first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: portalCustomerResolvers.orders }),
    order: t.field({ type: OrderRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: portalCustomerResolvers.order }),
    chat: t.field({ type: ChatMessageConnectionRef, nullable: false, args: { first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("chat") }),
    specialistPosition: t.field({ type: SpecialistPositionRef, nullable: true, args: { visitId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("specialistPosition") }),
    deliveries: t.field({ type: [DeliveryRef], nullable: { list: false, items: false }, args: { orderId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("deliveries") }),
    reservationSlots: t.field({ type: [SlotRef], nullable: { list: false, items: false }, args: { kind: t.arg({ type: "String", required: true, }), partySize: t.arg({ type: "Int", required: true, }), date: t.arg({ type: "Date", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("reservationSlots") }),
    marketingPreferences: t.field({ type: [MarketingPreferenceRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("marketingPreferences") }),
    surveyByToken: t.field({ type: SurveyFormRef, nullable: true, args: { token: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("surveyByToken") }),
  }) });

builder.mutationType({ fields: (t) => ({
    profileSave: t.field({ type: ProfilePayloadRef, nullable: false, args: { displayName: t.arg({ type: "String", required: true, }), phone: t.arg({ type: "String", required: false, }), locale: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: portalCustomerResolvers.profileSave }),
    passwordSet: t.field({ type: ProfilePayloadRef, nullable: false, args: { current: t.arg({ type: "String", required: false, }), new: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("passwordSet") }),
    addressSave: t.field({ type: ProfilePayloadRef, nullable: false, args: { input: t.arg({ type: SavedAddressInputRef, required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: portalCustomerResolvers.addressSave }),
    quoteAcceptByToken: t.field({ type: QuotePayloadRef, nullable: false, description: "Accepts the quote of a link, without signing in.", args: { token: t.arg({ type: "String", required: true, }), signedName: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" }, transition: { machine: "quote", event: "accepted" } } }, resolve: portalQuoteResolvers.quoteAcceptByToken }),
    quoteAccept: t.field({ type: QuotePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), signedName: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "customer" }, transition: { machine: "quote", event: "accepted" } } }, resolve: notBuilt("quoteAccept") }),
    quoteDeclineByToken: t.field({ type: QuotePayloadRef, nullable: false, description: "Declines the quote of a link, without signing in.", args: { token: t.arg({ type: "String", required: true, }), reason: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "public" }, transition: { machine: "quote", event: "declined" } } }, resolve: portalQuoteResolvers.quoteDeclineByToken }),
    quoteDecline: t.field({ type: QuotePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer" }, transition: { machine: "quote", event: "declined" } } }, resolve: notBuilt("quoteDecline") }),
    checkoutStartByToken: t.field({ type: CheckoutPayloadRef, nullable: false, description: "Pays the invoice of a link, without signing in. The amount is the balance.", args: { token: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("checkoutStartByToken") }),
    checkoutStart: t.field({ type: CheckoutPayloadRef, nullable: false, description: "The amount is the balance.", args: { invoiceId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("checkoutStart") }),
    bookingCreate: t.field({ type: OrderPayloadRef, nullable: false, args: { input: t.arg({ type: BookingInputRef, required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("bookingCreate") }),
    orderCancelByToken: t.field({ type: OrderPayloadRef, nullable: false, description: "Cancels the order of a visit link, without signing in. The order in the answer is null.", args: { token: t.arg({ type: "String", required: true, }), reason: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "public" }, transition: { machine: "sales_order", event: "customer_cancelled" } } }, resolve: notBuilt("orderCancelByToken") }),
    orderCancel: t.field({ type: OrderPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "customer" }, transition: { machine: "sales_order", event: "customer_cancelled" } } }, resolve: notBuilt("orderCancel") }),
    visitRescheduleByToken: t.field({ type: VisitPayloadRef, nullable: false, description: "Moves the visit of a link, without signing in. The old token stops, and the answer carries the new one.", args: { token: t.arg({ type: "String", required: true, }), startsAt: t.arg({ type: "DateTime", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "public" }, transition: { machine: "appointment", event: "rescheduled" } } }, resolve: notBuilt("visitRescheduleByToken") }),
    visitReschedule: t.field({ type: VisitPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), startsAt: t.arg({ type: "DateTime", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "customer" }, transition: { machine: "appointment", event: "rescheduled" } } }, resolve: notBuilt("visitReschedule") }),
    uploadCreate: t.field({ type: UploadTicketPayloadRef, nullable: false, args: { name: t.arg({ type: "String", required: true, }), mimeType: t.arg({ type: "String", required: true, }), size: t.arg({ type: "BigInt", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("uploadCreate") }),
    chatSend: t.field({ type: ChatMessagePayloadRef, nullable: false, args: { body: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("chatSend") }),
    chatProposalConfirm: t.field({ type: ChatMessagePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("chatProposalConfirm") }),
    chatPersonRequest: t.field({ type: ChatMessagePayloadRef, nullable: false, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("chatPersonRequest") }),
    verificationSend: t.field({ type: VerificationPayloadRef, nullable: false, description: "Later phase. Follows the rules of the code in the chat of PILOT-B8: a code only to a stored contact, the same answer for known and unknown contacts, and the same limits.", args: { contact: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("verificationSend") }),
    verificationConfirm: t.field({ type: VerificationPayloadRef, nullable: false, description: "Later phase. 5 attempts, as the code in the chat.", args: { contact: t.arg({ type: "String", required: true, }), code: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("verificationConfirm") }),
    deviceRegister: t.field({ type: DevicePayloadRef, nullable: false, args: { platform: t.arg({ type: DevicePlatformRef, required: true, }), pushToken: t.arg({ type: "String", required: true, }), appVersion: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("deviceRegister") }),
    reservationCreate: t.field({ type: VisitPayloadRef, nullable: false, args: { kind: t.arg({ type: "String", required: true, }), partySize: t.arg({ type: "Int", required: true, }), startsAt: t.arg({ type: "DateTime", required: true, }), note: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("reservationCreate") }),
    marketingPreferenceSet: t.field({ type: MarketingPreferencePayloadRef, nullable: false, args: { channel: t.arg({ type: "String", required: true, }), allowed: t.arg({ type: "Boolean", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, resolve: notBuilt("marketingPreferenceSet") }),
    surveyAnswer: t.field({ type: SurveyFormPayloadRef, nullable: false, args: { token: t.arg({ type: "String", required: true, }), score: t.arg({ type: "Int", required: true, }), answers: t.arg({ type: "JSON", required: false, }), comment: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: notBuilt("surveyAnswer") }),
  }) });

builder.subscriptionType({ fields: (t) => ({
    chatMessageAdded: t.field({ type: ChatMessageRef, nullable: false, extensions: { directives: { auth: { permission: "customer" } } }, subscribe: notBuiltSubscription("chatMessageAdded") as never, resolve: (value) => value as never }),
    specialistMoved: t.field({ type: SpecialistPositionRef, nullable: false, args: { visitId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer" } } }, subscribe: notBuiltSubscription("specialistMoved") as never, resolve: (value) => value as never }),
  }) });
