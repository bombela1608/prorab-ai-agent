// Types and operations of docs/api/graphql/staff/00-common.graphql and 01-mvp.graphql.
// Operations that are not built answer NOT_IMPLEMENTED. A story replaces notBuilt with its resolver.
// `npm run check` fails if this schema and the files in docs/api/graphql differ.
import { builder } from "./builder";
import { companyResolvers } from "@/modules/company";
import { teamResolvers } from "@/modules/team";
import { catalogResolvers } from "@/modules/catalog";
import { crmResolvers } from "@/modules/crm";
import { fileResolvers } from "@/modules/files";
import { financeResolvers } from "@/modules/finance";
import { orderResolvers } from "@/modules/orders";
import { scheduleResolvers, subscribeScheduleChanged } from "@/modules/schedule";
import { readOnboarding } from "@/modules/company/onboarding";
import { allowed } from "../session";
import { get, notBuilt, typeName } from "../resolvers";
import { history } from "@/platform/transitions/history";
import { notificationResolvers } from "@/modules/notifications/graphql";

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
export const ListSortRef = builder.enumType("ListSort", { description: "Order of a list.", values: {
    NEWEST_FIRST: { value: "NEWEST_FIRST", },
    OLDEST_FIRST: { value: "OLDEST_FIRST", },
  } as const });
export const DeletePayloadRef = builder.objectRef<Record<string, unknown>>("DeletePayload");
export const ActorTypeRef = builder.enumType("ActorType", { values: {
    MEMBER: { value: "MEMBER", },
    CUSTOMER: { value: "CUSTOMER", },
    VISITOR: { value: "VISITOR", },
    AI: { value: "AI", },
    API_KEY: { value: "API_KEY", },
    WORKFLOW: { value: "WORKFLOW", },
    SUPPORT: { value: "SUPPORT", },
    SYSTEM: { value: "SYSTEM", },
  } as const });
export const ActorRef = builder.objectRef<Record<string, unknown>>("Actor");
export const SubjectTypeRef = builder.enumType("SubjectType", { values: {
    CUSTOMER: { value: "CUSTOMER", },
    LEAD: { value: "LEAD", },
    QUOTE: { value: "QUOTE", },
    SALES_ORDER: { value: "SALES_ORDER", },
    APPOINTMENT: { value: "APPOINTMENT", },
    DELIVERY: { value: "DELIVERY", },
    INVOICE: { value: "INVOICE", },
    PAYMENT: { value: "PAYMENT", },
    CONVERSATION: { value: "CONVERSATION", },
    PURCHASE_ORDER: { value: "PURCHASE_ORDER", },
    PRODUCTION_ORDER: { value: "PRODUCTION_ORDER", },
    EXPENSE: { value: "EXPENSE", },
    EMPLOYEE: { value: "EMPLOYEE", },
    CANDIDATE: { value: "CANDIDATE", },
    ANOMALY: { value: "ANOMALY", },
  } as const });
export const SubjectRef = builder.objectRef<Record<string, unknown>>("Subject");
export const SubjectInputRef = builder.inputRef<Record<string, unknown>>("SubjectInput");
export const AddressRef = builder.objectRef<Record<string, unknown>>("Address");
export const AddressInputRef = builder.inputRef<Record<string, unknown>>("AddressInput");
export const DateTimeRangeRef = builder.inputRef<Record<string, unknown>>("DateTimeRange");
export const DateRangeRef = builder.inputRef<Record<string, unknown>>("DateRange");
export const LocationRef = builder.objectRef<Record<string, unknown>>("Location");
export const LocationInputRef = builder.inputRef<Record<string, unknown>>("LocationInput");
export const TenantStatusRef = builder.enumType("TenantStatus", { values: {
    PROVISIONING: { value: "PROVISIONING", },
    ACTIVE: { value: "ACTIVE", },
    PURGING: { value: "PURGING", },
    READ_ONLY: { value: "READ_ONLY", },
    SUSPENDED: { value: "SUSPENDED", },
    CLOSING: { value: "CLOSING", },
    DELETED: { value: "DELETED", },
  } as const });
export const TenantRef = builder.objectRef<Record<string, unknown>>("Tenant");
export const TenantSettingRef = builder.objectRef<Record<string, unknown>>("TenantSetting");
export const LocationConnectionRef = builder.objectRef<Record<string, unknown>>("LocationConnection");
export const TenantSettingPayloadRef = builder.objectRef<Record<string, unknown>>("TenantSettingPayload");
export const LocationPayloadRef = builder.objectRef<Record<string, unknown>>("LocationPayload");
export const TransitionRef = builder.objectRef<Record<string, unknown>>("Transition");
export const TransitionConnectionRef = builder.objectRef<Record<string, unknown>>("TransitionConnection");
export const MembershipStatusRef = builder.enumType("MembershipStatus", { values: {
    INVITED: { value: "INVITED", },
    ACTIVE: { value: "ACTIVE", },
    REMOVED: { value: "REMOVED", },
    SUSPENDED: { value: "SUSPENDED", },
  } as const });
export const MembershipRef = builder.objectRef<Record<string, unknown>>("Membership");
export const RoleRef = builder.objectRef<Record<string, unknown>>("Role");
export const PermissionScopeRef = builder.enumType("PermissionScope", { values: {
    ALL: { value: "ALL", },
    LOCATION: { value: "LOCATION", },
    OWN: { value: "OWN", },
  } as const });
export const RolePermissionRef = builder.objectRef<Record<string, unknown>>("RolePermission");
export const EmployeeRef = builder.objectRef<Record<string, unknown>>("Employee");
export const EmployeeInputRef = builder.inputRef<Record<string, unknown>>("EmployeeInput");
export const MembershipConnectionRef = builder.objectRef<Record<string, unknown>>("MembershipConnection");
export const EmployeeConnectionRef = builder.objectRef<Record<string, unknown>>("EmployeeConnection");
export const MembershipPayloadRef = builder.objectRef<Record<string, unknown>>("MembershipPayload");
export const EmployeePayloadRef = builder.objectRef<Record<string, unknown>>("EmployeePayload");
export const OnboardingStepRef = builder.objectRef<Record<string, unknown>>("OnboardingStep");
export const ScanStateRef = builder.enumType("ScanState", { values: {
    PENDING: { value: "PENDING", },
    CLEAN: { value: "CLEAN", },
    REJECTED: { value: "REJECTED", },
  } as const });
export const VisibilityRef = builder.enumType("Visibility", { values: {
    INTERNAL: { value: "INTERNAL", },
    CUSTOMER: { value: "CUSTOMER", },
  } as const });
export const FileRef = builder.objectRef<Record<string, unknown>>("File");
export const AttachmentRef = builder.objectRef<Record<string, unknown>>("Attachment");
export const UploadTicketRef = builder.objectRef<Record<string, unknown>>("UploadTicket");
export const NotificationRef = builder.objectRef<Record<string, unknown>>("Notification");
export const NotificationChannelRef = builder.enumType("NotificationChannel", { values: {
    IN_APP: { value: "IN_APP", },
    EMAIL: { value: "EMAIL", },
    SMS: { value: "SMS", },
    PUSH: { value: "PUSH", },
  } as const });
export const AttachmentConnectionRef = builder.objectRef<Record<string, unknown>>("AttachmentConnection");
export const NotificationConnectionRef = builder.objectRef<Record<string, unknown>>("NotificationConnection");
export const UploadTicketPayloadRef = builder.objectRef<Record<string, unknown>>("UploadTicketPayload");
export const AttachmentPayloadRef = builder.objectRef<Record<string, unknown>>("AttachmentPayload");
export const NotificationPayloadRef = builder.objectRef<Record<string, unknown>>("NotificationPayload");
export const CustomerKindRef = builder.enumType("CustomerKind", { values: {
    PERSON: { value: "PERSON", },
    COMPANY: { value: "COMPANY", },
  } as const });
export const ContactKindRef = builder.enumType("ContactKind", { values: {
    PHONE: { value: "PHONE", },
    EMAIL: { value: "EMAIL", },
    MESSENGER: { value: "MESSENGER", },
  } as const });
export const CustomerRef = builder.objectRef<Record<string, unknown>>("Customer");
export const CustomerContactRef = builder.objectRef<Record<string, unknown>>("CustomerContact");
export const CustomerAddressRef = builder.objectRef<Record<string, unknown>>("CustomerAddress");
export const CustomerContactInputRef = builder.inputRef<Record<string, unknown>>("CustomerContactInput");
export const CustomerAddressInputRef = builder.inputRef<Record<string, unknown>>("CustomerAddressInput");
export const CustomerInputRef = builder.inputRef<Record<string, unknown>>("CustomerInput");
export const CustomerFilterRef = builder.inputRef<Record<string, unknown>>("CustomerFilter");
export const LeadStatusRef = builder.enumType("LeadStatus", { values: {
    NEW: { value: "NEW", },
    CONTACTED: { value: "CONTACTED", },
    QUALIFIED: { value: "QUALIFIED", },
    QUOTED: { value: "QUOTED", },
    WON: { value: "WON", },
    LOST: { value: "LOST", },
    DISQUALIFIED: { value: "DISQUALIFIED", },
  } as const });
export const LeadRef = builder.objectRef<Record<string, unknown>>("Lead");
export const LeadInputRef = builder.inputRef<Record<string, unknown>>("LeadInput");
export const LeadFilterRef = builder.inputRef<Record<string, unknown>>("LeadFilter");
export const LeadSourceRef = builder.objectRef<Record<string, unknown>>("LeadSource");
export const PipelineRef = builder.objectRef<Record<string, unknown>>("Pipeline");
export const PipelineStageRef = builder.objectRef<Record<string, unknown>>("PipelineStage");
export const NoteRef = builder.objectRef<Record<string, unknown>>("Note");
export const TimelineItemRef = builder.objectRef<Record<string, unknown>>("TimelineItem");
export const CustomerConnectionRef = builder.objectRef<Record<string, unknown>>("CustomerConnection");
export const TimelineItemConnectionRef = builder.objectRef<Record<string, unknown>>("TimelineItemConnection");
export const LeadConnectionRef = builder.objectRef<Record<string, unknown>>("LeadConnection");
export const NoteConnectionRef = builder.objectRef<Record<string, unknown>>("NoteConnection");
export const CustomerPayloadRef = builder.objectRef<Record<string, unknown>>("CustomerPayload");
export const LeadPayloadRef = builder.objectRef<Record<string, unknown>>("LeadPayload");
export const NotePayloadRef = builder.objectRef<Record<string, unknown>>("NotePayload");
export const CatalogKindRef = builder.enumType("CatalogKind", { values: {
    SERVICE: { value: "SERVICE", },
    PRODUCT: { value: "PRODUCT", },
    MATERIAL: { value: "MATERIAL", },
    BUNDLE: { value: "BUNDLE", },
  } as const });
export const CatalogItemRef = builder.objectRef<Record<string, unknown>>("CatalogItem");
export const CatalogItemInputRef = builder.inputRef<Record<string, unknown>>("CatalogItemInput");
export const PriceListRef = builder.objectRef<Record<string, unknown>>("PriceList");
export const PriceRef = builder.objectRef<Record<string, unknown>>("Price");
export const PriceInputRef = builder.inputRef<Record<string, unknown>>("PriceInput");
export const PriceListInputRef = builder.inputRef<Record<string, unknown>>("PriceListInput");
export const TaxRateRef = builder.objectRef<Record<string, unknown>>("TaxRate");
export const TaxAmountRef = builder.objectRef<Record<string, unknown>>("TaxAmount");
export const DocumentLineRef = builder.objectRef<Record<string, unknown>>("DocumentLine");
export const DocumentLineInputRef = builder.inputRef<Record<string, unknown>>("DocumentLineInput");
export const InvoiceLineInputRef = builder.inputRef<Record<string, unknown>>("InvoiceLineInput");
export const PricingInputRef = builder.inputRef<Record<string, unknown>>("PricingInput");
export const PricingResultRef = builder.objectRef<Record<string, unknown>>("PricingResult");
export const CatalogItemConnectionRef = builder.objectRef<Record<string, unknown>>("CatalogItemConnection");
export const PriceListConnectionRef = builder.objectRef<Record<string, unknown>>("PriceListConnection");
export const CatalogItemPayloadRef = builder.objectRef<Record<string, unknown>>("CatalogItemPayload");
export const PriceListPayloadRef = builder.objectRef<Record<string, unknown>>("PriceListPayload");
export const TaxRatePayloadRef = builder.objectRef<Record<string, unknown>>("TaxRatePayload");
export const SalesOrderStatusRef = builder.enumType("SalesOrderStatus", { values: {
    REQUESTED: { value: "REQUESTED", },
    CONFIRMED: { value: "CONFIRMED", },
    CANCELLED: { value: "CANCELLED", },
    IN_PROGRESS: { value: "IN_PROGRESS", },
    ON_HOLD: { value: "ON_HOLD", },
    COMPLETED: { value: "COMPLETED", },
    CLOSED: { value: "CLOSED", },
  } as const });
export const FulfilmentRef = builder.enumType("Fulfilment", { values: {
    APPOINTMENT: { value: "APPOINTMENT", },
    DELIVERY: { value: "DELIVERY", },
    PICKUP: { value: "PICKUP", },
    PRODUCTION: { value: "PRODUCTION", },
  } as const });
export const HoldReasonRef = builder.enumType("HoldReason", { values: {
    PARTS: { value: "PARTS", },
    PAYMENT: { value: "PAYMENT", },
    CUSTOMER: { value: "CUSTOMER", },
    OTHER: { value: "OTHER", },
  } as const });
export const SalesOrderRef = builder.objectRef<Record<string, unknown>>("SalesOrder");
export const OrderLineRef = builder.objectRef<Record<string, unknown>>("OrderLine");
export const OrderLineInputRef = builder.inputRef<Record<string, unknown>>("OrderLineInput");
export const SalesOrderInputRef = builder.inputRef<Record<string, unknown>>("SalesOrderInput");
export const SalesOrderFilterRef = builder.inputRef<Record<string, unknown>>("SalesOrderFilter");
export const SalesOrderConnectionRef = builder.objectRef<Record<string, unknown>>("SalesOrderConnection");
export const SalesOrderPayloadRef = builder.objectRef<Record<string, unknown>>("SalesOrderPayload");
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
export const AppointmentKindRef = builder.enumType("AppointmentKind", { values: {
    ON_SITE: { value: "ON_SITE", },
    ON_PREMISES: { value: "ON_PREMISES", },
    REMOTE: { value: "REMOTE", },
    RESERVATION: { value: "RESERVATION", },
  } as const });
export const AppointmentRef = builder.objectRef<Record<string, unknown>>("Appointment");
export const TimeOffRef = builder.objectRef<Record<string, unknown>>("TimeOff");
export const SlotRef = builder.objectRef<Record<string, unknown>>("Slot");
export const SlotSearchRef = builder.inputRef<Record<string, unknown>>("SlotSearch");
export const AppointmentInputRef = builder.inputRef<Record<string, unknown>>("AppointmentInput");
export const AppointmentConnectionRef = builder.objectRef<Record<string, unknown>>("AppointmentConnection");
export const AppointmentPayloadRef = builder.objectRef<Record<string, unknown>>("AppointmentPayload");
export const TimeOffPayloadRef = builder.objectRef<Record<string, unknown>>("TimeOffPayload");
export const InvoiceStatusRef = builder.enumType("InvoiceStatus", { values: {
    DRAFT: { value: "DRAFT", },
    OPEN: { value: "OPEN", },
    VOID: { value: "VOID", },
    PARTIALLY_PAID: { value: "PARTIALLY_PAID", },
    PAID: { value: "PAID", },
    UNCOLLECTIBLE: { value: "UNCOLLECTIBLE", },
  } as const });
export const InvoiceKindRef = builder.enumType("InvoiceKind", { values: {
    DEPOSIT: { value: "DEPOSIT", },
    FINAL: { value: "FINAL", },
    STANDALONE: { value: "STANDALONE", },
  } as const });
export const InvoiceRef = builder.objectRef<Record<string, unknown>>("Invoice");
export const InvoiceInputRef = builder.inputRef<Record<string, unknown>>("InvoiceInput");
export const InvoiceConnectionRef = builder.objectRef<Record<string, unknown>>("InvoiceConnection");
export const InvoicePayloadRef = builder.objectRef<Record<string, unknown>>("InvoicePayload");
export const PaymentStatusRef = builder.enumType("PaymentStatus", { values: {
    PENDING: { value: "PENDING", },
    AUTHORIZED: { value: "AUTHORIZED", },
    SUCCEEDED: { value: "SUCCEEDED", },
    FAILED: { value: "FAILED", },
    CANCELLED: { value: "CANCELLED", },
    PARTIALLY_REFUNDED: { value: "PARTIALLY_REFUNDED", },
    REFUNDED: { value: "REFUNDED", },
    DISPUTED: { value: "DISPUTED", },
    CHARGED_BACK: { value: "CHARGED_BACK", },
  } as const });
export const PaymentMethodRef = builder.enumType("PaymentMethod", { values: {
    CARD: { value: "CARD", },
    WALLET: { value: "WALLET", },
    CASH: { value: "CASH", },
    CHECK: { value: "CHECK", },
    BANK: { value: "BANK", },
  } as const });
export const OfflinePaymentMethodRef = builder.enumType("OfflinePaymentMethod", { values: {
    CASH: { value: "CASH", },
    CHECK: { value: "CHECK", },
    BANK: { value: "BANK", },
  } as const });
export const PaymentRef = builder.objectRef<Record<string, unknown>>("Payment");
export const PaymentAllocationRef = builder.objectRef<Record<string, unknown>>("PaymentAllocation");
export const PaymentAllocationInputRef = builder.inputRef<Record<string, unknown>>("PaymentAllocationInput");
export const OfflinePaymentInputRef = builder.inputRef<Record<string, unknown>>("OfflinePaymentInput");
export const PaymentConnectionRef = builder.objectRef<Record<string, unknown>>("PaymentConnection");
export const PaymentPayloadRef = builder.objectRef<Record<string, unknown>>("PaymentPayload");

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

DeletePayloadRef.implement({ fields: (t) => ({
    deletedId: t.field({ type: "ID", nullable: true, resolve: get("deletedId") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

// From 02-pilot.graphql: the pilot adds fields to inputs of the MVP, and Pothos cannot add fields to an input later.
export const BundleComponentInputRef = builder.inputRef<Record<string, unknown>>("BundleComponentInput");
export const ServiceRequirementInputRef = builder.inputRef<Record<string, unknown>>("ServiceRequirementInput");
export const ServicePlaceRef = builder.enumType("ServicePlace", { description: "Where a service is done. CUSTOMER needs an address.", values: {
    CUSTOMER: { value: "CUSTOMER", },
    LOCATION: { value: "LOCATION", },
  } as const });
BundleComponentInputRef.implement({ fields: (t) => ({
    itemId: t.field({ type: "ID", required: true, }),
    quantity: t.field({ type: "Decimal", required: true, }),
  }) });
ServiceRequirementInputRef.implement({ fields: (t) => ({
    skillId: t.field({ type: "ID", required: false, }),
    resourceKind: t.field({ type: "String", required: false, }),
    quantity: t.field({ type: "Int", required: true, }),
  }) });

builder.queryType({ fields: (t) => ({
    tenant: t.field({ type: TenantRef, nullable: false, extensions: { directives: { auth: { permission: "tenant.read" } } }, resolve: companyResolvers.tenant }),
    settings: t.field({ type: [TenantSettingRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "tenant.read" } } }, resolve: companyResolvers.settings }),
    locations: t.field({ type: LocationConnectionRef, nullable: false, args: { first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "location.read" } } }, resolve: companyResolvers.locations }),
    history: t.field({ type: TransitionConnectionRef, nullable: false, args: { subject: t.arg({ type: SubjectInputRef, required: true, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "history.read" } } }, resolve: history as never }),
    me: t.field({ type: MembershipRef, nullable: false, extensions: { directives: { auth: { permission: "self.read" } } }, resolve: teamResolvers.me }),
    members: t.field({ type: MembershipConnectionRef, nullable: false, args: { status: t.arg({ type: MembershipStatusRef, required: false, }), search: t.arg({ type: "String", required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "member.read" } } }, resolve: teamResolvers.members }),
    roles: t.field({ type: [RoleRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "member.read" } } }, resolve: teamResolvers.roles }),
    employees: t.field({ type: EmployeeConnectionRef, nullable: false, args: { search: t.arg({ type: "String", required: false, }), locationId: t.arg({ type: "ID", required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "employee.read" } } }, resolve: teamResolvers.employees }),
    onboarding: t.field({ type: [OnboardingStepRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "tenant.read" } } }, resolve: (_parent, _args, context) => readOnboarding(allowed(context, "tenant.read")) }),
    attachments: t.field({ type: AttachmentConnectionRef, nullable: false, args: { subject: t.arg({ type: SubjectInputRef, required: true, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "file.read" } } }, resolve: fileResolvers.attachments }),
    notifications: t.field({ type: NotificationConnectionRef, nullable: false, args: { unreadOnly: t.arg({ type: "Boolean", required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "self.read" } } }, resolve: notificationResolvers.notifications as never }),
    customers: t.field({ type: CustomerConnectionRef, nullable: false, args: { filter: t.arg({ type: CustomerFilterRef, required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer.read" } } }, resolve: crmResolvers.customers }),
    customer: t.field({ type: CustomerRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer.read" } } }, resolve: crmResolvers.customer }),
    customerTimeline: t.field({ type: TimelineItemConnectionRef, nullable: false, args: { customerId: t.arg({ type: "ID", required: true, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "customer.read" } } }, resolve: crmResolvers.customerTimeline }),
    leads: t.field({ type: LeadConnectionRef, nullable: false, args: { filter: t.arg({ type: LeadFilterRef, required: false, }), sort: t.arg({ type: ListSortRef, required: false, defaultValue: "NEWEST_FIRST", }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "lead.read" } } }, resolve: crmResolvers.leads }),
    lead: t.field({ type: LeadRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "lead.read" } } }, resolve: crmResolvers.lead }),
    leadSources: t.field({ type: [LeadSourceRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "lead.read" } } }, resolve: crmResolvers.leadSources }),
    pipelines: t.field({ type: [PipelineRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "lead.read" } } }, resolve: crmResolvers.pipelines }),
    notes: t.field({ type: NoteConnectionRef, nullable: false, args: { subject: t.arg({ type: SubjectInputRef, required: true, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "note.read" } } }, resolve: crmResolvers.notes }),
    catalogItems: t.field({ type: CatalogItemConnectionRef, nullable: false, description: "Without `archived` both; `false` only items in use, `true` only archived ones.", args: { search: t.arg({ type: "String", required: false, }), kind: t.arg({ type: CatalogKindRef, required: false, }), categoryId: t.arg({ type: "ID", required: false, }), archived: t.arg({ type: "Boolean", required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.read" } } }, resolve: catalogResolvers.catalogItems }),
    catalogItem: t.field({ type: CatalogItemRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "catalog.read" } } }, resolve: catalogResolvers.catalogItem }),
    priceLists: t.field({ type: PriceListConnectionRef, nullable: false, args: { first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.read" } } }, resolve: catalogResolvers.priceLists }),
    taxRates: t.field({ type: [TaxRateRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "catalog.read" } } }, resolve: catalogResolvers.taxRates }),
    pricing: t.field({ type: PricingResultRef, nullable: false, args: { input: t.arg({ type: PricingInputRef, required: true, }) }, extensions: { directives: { auth: { permission: "catalog.read" } } }, resolve: catalogResolvers.pricing }),
    orders: t.field({ type: SalesOrderConnectionRef, nullable: false, args: { filter: t.arg({ type: SalesOrderFilterRef, required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "order.read" } } }, resolve: orderResolvers.orders }),
    order: t.field({ type: SalesOrderRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "order.read" } } }, resolve: orderResolvers.order }),
    appointments: t.field({ type: AppointmentConnectionRef, nullable: false, args: { period: t.arg({ type: DateTimeRangeRef, required: true, }), employeeIds: t.arg({ type: ["ID"], required: { list: false, items: true }, }), locationId: t.arg({ type: "ID", required: false, }), status: t.arg({ type: [AppointmentStatusRef], required: { list: false, items: true }, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "schedule.read" } } }, resolve: scheduleResolvers.appointments }),
    appointment: t.field({ type: AppointmentRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "schedule.read" } } }, resolve: scheduleResolvers.appointment }),
    slots: t.field({ type: [SlotRef], nullable: { list: false, items: false }, description: "At most 62 days in period, else VALIDATION, because the list has no pages.", args: { search: t.arg({ type: SlotSearchRef, required: true, }) }, extensions: { directives: { auth: { permission: "schedule.read" } } }, resolve: scheduleResolvers.slots }),
    timeOff: t.field({ type: [TimeOffRef], nullable: { list: false, items: false }, description: "At most 62 days in period, else VALIDATION, because the list has no pages.", args: { period: t.arg({ type: DateTimeRangeRef, required: true, }), employeeIds: t.arg({ type: ["ID"], required: { list: false, items: true }, }) }, extensions: { directives: { auth: { permission: "schedule.read" } } }, resolve: scheduleResolvers.timeOff }),
    invoices: t.field({ type: InvoiceConnectionRef, nullable: false, args: { status: t.arg({ type: [InvoiceStatusRef], required: { list: false, items: true }, }), overdue: t.arg({ type: "Boolean", required: false, }), customerId: t.arg({ type: "ID", required: false, }), locationId: t.arg({ type: "ID", required: false, }), due: t.arg({ type: DateRangeRef, required: false, description: "Due on these calendar days, each invoice in the time zone of its location (PILOT-F7.D17). At most a year." }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.read" } } }, resolve: financeResolvers.invoices }),
    invoice: t.field({ type: InvoiceRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "invoice.read" } } }, resolve: financeResolvers.invoice }),
    payments: t.field({ type: PaymentConnectionRef, nullable: false, args: { status: t.arg({ type: [PaymentStatusRef], required: { list: false, items: true }, }), customerId: t.arg({ type: "ID", required: false, }), collectedById: t.arg({ type: "ID", required: false, }), locationId: t.arg({ type: "ID", required: false, }), period: t.arg({ type: DateTimeRangeRef, required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "payment.read" } } }, resolve: financeResolvers.payments }),
    payment: t.field({ type: PaymentRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "payment.read" } } }, resolve: financeResolvers.payment }),
  }) });

builder.mutationType({ fields: (t) => ({
    tenantSettingSet: t.field({ type: TenantSettingPayloadRef, nullable: false, args: { key: t.arg({ type: "String", required: true, }), value: t.arg({ type: "JSON", required: true, }) }, extensions: { directives: { auth: { permission: "tenant.manage" } } }, resolve: companyResolvers.tenantSettingSet }),
    locationSave: t.field({ type: LocationPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: LocationInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "location.manage" } } }, resolve: companyResolvers.locationSave }),
    locationArchive: t.field({ type: LocationPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "location.manage" } } }, resolve: companyResolvers.locationArchive }),
    memberInvite: t.field({ type: MembershipPayloadRef, nullable: false, args: { email: t.arg({ type: "String", required: true, }), roleId: t.arg({ type: "ID", required: true, }), locationIds: t.arg({ type: ["ID"], required: { list: false, items: true }, }), employeeId: t.arg({ type: "ID", required: false, }) }, extensions: { directives: { auth: { permission: "member.manage" }, confirm: { when: "roleId is Owner or Admin" } } }, resolve: teamResolvers.memberInvite }),
    memberReinvite: t.field({ type: MembershipPayloadRef, nullable: false, description: "Clears is_owner. Only an owner can give the owner role here.", args: { id: t.arg({ type: "ID", required: true, }), roleId: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "member.manage" }, transition: { machine: "membership", event: "reinvited" } } }, resolve: teamResolvers.memberReinvite }),
    memberInvitationRevoke: t.field({ type: MembershipPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "member.manage" }, transition: { machine: "membership", event: "invitation_revoked" } } }, resolve: teamResolvers.memberInvitationRevoke }),
    memberRoleSet: t.field({ type: MembershipPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), roleId: t.arg({ type: "ID", required: true, }), locationIds: t.arg({ type: ["ID"], required: { list: false, items: true }, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "member.manage" }, confirm: { when: "roleId is Owner or Admin" } } }, resolve: teamResolvers.memberRoleSet }),
    memberSuspend: t.field({ type: MembershipPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "member.manage" }, transition: { machine: "membership", event: "access_suspended" } } }, resolve: teamResolvers.memberSuspend }),
    memberRestore: t.field({ type: MembershipPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "member.manage" }, transition: { machine: "membership", event: "access_restored" } } }, resolve: teamResolvers.memberRestore }),
    memberRemove: t.field({ type: MembershipPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reassignToId: t.arg({ type: "ID", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "member.manage" }, transition: { machine: "membership", event: "member_removed" } } }, resolve: teamResolvers.memberRemove }),
    employeeSave: t.field({ type: EmployeePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: EmployeeInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "employee.manage" } } }, resolve: teamResolvers.employeeSave }),
    uploadCreate: t.field({ type: UploadTicketPayloadRef, nullable: false, args: { name: t.arg({ type: "String", required: true, }), mimeType: t.arg({ type: "String", required: true, }), size: t.arg({ type: "BigInt", required: true, }) }, extensions: { directives: { auth: { permission: "file.manage" } } }, resolve: fileResolvers.uploadCreate }),
    attachmentAdd: t.field({ type: AttachmentPayloadRef, nullable: false, args: { subject: t.arg({ type: SubjectInputRef, required: true, }), fileId: t.arg({ type: "ID", required: true, }), visibility: t.arg({ type: VisibilityRef, required: true, }) }, extensions: { directives: { auth: { permission: "file.manage" } } }, resolve: fileResolvers.attachmentAdd }),
    attachmentRemove: t.field({ type: DeletePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "file.manage" } } }, resolve: fileResolvers.attachmentRemove }),
    notificationRead: t.field({ type: NotificationPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "self.manage" } } }, resolve: notificationResolvers.notificationRead as never }),
    customerSave: t.field({ type: CustomerPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: CustomerInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "customer.manage" } } }, resolve: crmResolvers.customerSave }),
    customerArchive: t.field({ type: CustomerPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "customer.manage" } } }, resolve: crmResolvers.customerArchive }),
    leadSave: t.field({ type: LeadPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: LeadInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "lead.manage" } } }, resolve: crmResolvers.leadSave }),
    leadMove: t.field({ type: LeadPayloadRef, nullable: false, description: "Moves the lead to a stage and sends the event of that stage's status.", args: { id: t.arg({ type: "ID", required: true, }), stageId: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "lead.manage" } } }, resolve: crmResolvers.leadMove }),
    leadContact: t.field({ type: LeadPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "lead.manage" }, transition: { machine: "lead", event: "contact_made" } } }, resolve: crmResolvers.leadContact }),
    leadQualify: t.field({ type: LeadPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "lead.manage" }, transition: { machine: "lead", event: "qualified" } } }, resolve: crmResolvers.leadQualify }),
    leadLose: t.field({ type: LeadPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "lead.manage" }, transition: { machine: "lead", event: "lead_lost" } } }, resolve: crmResolvers.leadLose }),
    leadDisqualify: t.field({ type: LeadPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), duplicateOfId: t.arg({ type: "ID", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "lead.manage" }, transition: { machine: "lead", event: "disqualified" } } }, resolve: crmResolvers.leadDisqualify }),
    leadReopen: t.field({ type: LeadPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "lead.manage" }, transition: { machine: "lead", event: "reopened" } } }, resolve: crmResolvers.leadReopen }),
    noteAdd: t.field({ type: NotePayloadRef, nullable: false, args: { subject: t.arg({ type: SubjectInputRef, required: true, }), body: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "note.manage" } } }, resolve: crmResolvers.noteAdd }),
    catalogItemSave: t.field({ type: CatalogItemPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: CatalogItemInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.manage" } } }, resolve: catalogResolvers.catalogItemSave }),
    catalogItemArchive: t.field({ type: CatalogItemPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.manage" } } }, resolve: catalogResolvers.catalogItemArchive }),
    priceListSave: t.field({ type: PriceListPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: PriceListInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.manage" } } }, resolve: catalogResolvers.priceListSave }),
    taxRateSave: t.field({ type: TaxRatePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), jurisdiction: t.arg({ type: "String", required: true, }), taxCategory: t.arg({ type: "String", required: true, }), rate: t.arg({ type: "Decimal", required: true, }), validFrom: t.arg({ type: "Date", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.manage" } } }, resolve: catalogResolvers.taxRateSave }),
    orderCreate: t.field({ type: SalesOrderPayloadRef, nullable: false, args: { input: t.arg({ type: SalesOrderInputRef, required: true, }) }, extensions: { directives: { auth: { permission: "order.manage" } } }, resolve: orderResolvers.orderCreate }),
    orderUpdate: t.field({ type: SalesOrderPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), input: t.arg({ type: SalesOrderInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "order.manage" } } }, resolve: orderResolvers.orderUpdate }),
    orderConfirm: t.field({ type: SalesOrderPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "order.manage" }, transition: { machine: "sales_order", event: "confirmed" } } }, resolve: orderResolvers.orderConfirm }),
    orderDecline: t.field({ type: SalesOrderPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "order.manage" }, transition: { machine: "sales_order", event: "declined" } } }, resolve: orderResolvers.orderDecline }),
    orderHold: t.field({ type: SalesOrderPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: HoldReasonRef, required: true, }), comment: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "order.manage" }, transition: { machine: "sales_order", event: "hold_placed" } } }, resolve: orderResolvers.orderHold }),
    orderRelease: t.field({ type: SalesOrderPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "order.manage" }, transition: { machine: "sales_order", event: "hold_released" } } }, resolve: orderResolvers.orderRelease }),
    orderRework: t.field({ type: SalesOrderPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "order.manage" }, transition: { machine: "sales_order", event: "rework_opened" } } }, resolve: orderResolvers.orderRework }),
    orderCancel: t.field({ type: SalesOrderPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "order.cancel" }, transition: { machine: "sales_order", event: "business_cancelled" } } }, resolve: orderResolvers.orderCancel }),
    orderCustomerCancel: t.field({ type: SalesOrderPayloadRef, nullable: false, description: "chargeFee is used from the pilot on.", args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: false, }), chargeFee: t.arg({ type: "Boolean", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "order.manage" }, transition: { machine: "sales_order", event: "customer_cancelled" } } }, resolve: orderResolvers.orderCustomerCancel }),
    appointmentHold: t.field({ type: AppointmentPayloadRef, nullable: false, description: "Holds a time. With an id it changes that hold and starts its 10 minutes again.", args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: AppointmentInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "schedule.manage" } } }, resolve: scheduleResolvers.appointmentHold }),
    appointmentConfirm: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "schedule.manage" }, transition: { machine: "appointment", event: "confirmed" } } }, resolve: scheduleResolvers.appointmentConfirm }),
    appointmentReschedule: t.field({ type: AppointmentPayloadRef, nullable: false, description: "With employeeIds it also changes who comes, in the same step.", args: { id: t.arg({ type: "ID", required: true, }), startsAt: t.arg({ type: "DateTime", required: true, }), endsAt: t.arg({ type: "DateTime", required: true, }), employeeIds: t.arg({ type: ["ID"], required: { list: false, items: true }, }), notify: t.arg({ type: "Boolean", required: false, defaultValue: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "schedule.manage" }, transition: { machine: "appointment", event: "rescheduled" } } }, resolve: scheduleResolvers.appointmentReschedule }),
    appointmentReassign: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), employeeIds: t.arg({ type: ["ID"], required: { list: true, items: true }, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "schedule.manage" }, transition: { machine: "appointment", event: "reassigned" } } }, resolve: scheduleResolvers.appointmentReassign }),
    appointmentCancel: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "schedule.manage" }, transition: { machine: "appointment", event: "cancelled" } } }, resolve: scheduleResolvers.appointmentCancel }),
    timeOffSave: t.field({ type: TimeOffPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), employeeId: t.arg({ type: "ID", required: true, }), kind: t.arg({ type: "String", required: true, }), startsAt: t.arg({ type: "DateTime", required: true, }), endsAt: t.arg({ type: "DateTime", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "shift.manage" } } }, resolve: scheduleResolvers.timeOffSave }),
    timeOffDelete: t.field({ type: DeletePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "shift.manage" } } }, resolve: scheduleResolvers.timeOffDelete }),
    invoiceSave: t.field({ type: InvoicePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: InvoiceInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.manage" } } }, resolve: financeResolvers.invoiceSave }),
    invoiceIssue: t.field({ type: InvoicePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.issue" }, transition: { machine: "invoice", event: "issued" } } }, resolve: financeResolvers.invoiceIssue }),
    invoiceSend: t.field({ type: InvoicePayloadRef, nullable: false, description: "Sends the same PDF again. Without an email address it goes to the main email of the customer.", args: { id: t.arg({ type: "ID", required: true, }), email: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.issue" }, confirm: { when: "email is not an address of the customer" } } }, resolve: financeResolvers.invoiceSend }),
    invoiceDiscard: t.field({ type: InvoicePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.manage" }, transition: { machine: "invoice", event: "discarded" } } }, resolve: financeResolvers.invoiceDiscard }),
    invoiceVoid: t.field({ type: InvoicePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.void" }, transition: { machine: "invoice", event: "voided" } } }, resolve: financeResolvers.invoiceVoid }),
    paymentRecordOffline: t.field({ type: PaymentPayloadRef, nullable: false, args: { input: t.arg({ type: OfflinePaymentInputRef, required: true, }) }, extensions: { directives: { auth: { permission: "payment.collect" }, transition: { machine: "payment", event: "recorded_offline" } } }, resolve: financeResolvers.paymentRecordOffline }),
    paymentCancel: t.field({ type: PaymentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "payment.collect" }, transition: { machine: "payment", event: "cancelled" } } }, resolve: notBuilt("paymentCancel") }),
    paymentReturned: t.field({ type: PaymentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "payment.refund" }, transition: { machine: "payment", event: "payment_returned" } } }, resolve: financeResolvers.paymentReturned }),
    appointmentDepart: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), occurredAt: t.arg({ type: "DateTime", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "work.perform" }, transition: { machine: "appointment", event: "departed" } } }, resolve: scheduleResolvers.appointmentDepart }),
    appointmentArrive: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), occurredAt: t.arg({ type: "DateTime", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "work.perform" }, transition: { machine: "appointment", event: "arrived" } } }, resolve: scheduleResolvers.appointmentArrive }),
    appointmentStart: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), occurredAt: t.arg({ type: "DateTime", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "work.perform" }, transition: { machine: "appointment", event: "started" } } }, resolve: scheduleResolvers.appointmentStart }),
    appointmentFinish: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), occurredAt: t.arg({ type: "DateTime", required: true, }), note: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "work.perform" }, transition: { machine: "appointment", event: "finished" } } }, resolve: scheduleResolvers.appointmentFinish }),
    appointmentReturnNeeded: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), occurredAt: t.arg({ type: "DateTime", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "work.perform" }, transition: { machine: "appointment", event: "return_needed" } } }, resolve: scheduleResolvers.appointmentReturnNeeded }),
    appointmentCustomerAbsent: t.field({ type: AppointmentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), occurredAt: t.arg({ type: "DateTime", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "work.perform" }, transition: { machine: "appointment", event: "customer_absent" } } }, resolve: scheduleResolvers.appointmentCustomerAbsent }),
  }) });

builder.subscriptionType({ fields: (t) => ({
    scheduleChanged: t.field({ type: AppointmentRef, nullable: false, args: { locationId: t.arg({ type: "ID", required: false, }) }, extensions: { directives: { auth: { permission: "schedule.read" } } }, subscribe: subscribeScheduleChanged as never, resolve: (value) => value as never }),
  }) });

ActorRef.implement({ fields: (t) => ({
    type: t.field({ type: ActorTypeRef, nullable: false, resolve: get("type") }),
    id: t.field({ type: "ID", nullable: true, resolve: get("id") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
  }) });

SubjectRef.implement({ fields: (t) => ({
    type: t.field({ type: SubjectTypeRef, nullable: false, resolve: get("type") }),
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    label: t.field({ type: "String", nullable: false, resolve: get("label") }),
  }) });

SubjectInputRef.implement({ fields: (t) => ({
    type: t.field({ type: SubjectTypeRef, required: true, }),
    id: t.field({ type: "ID", required: true, }),
  }) });

AddressRef.implement({ fields: (t) => ({
    line1: t.field({ type: "String", nullable: false, resolve: get("line1") }),
    line2: t.field({ type: "String", nullable: true, resolve: get("line2") }),
    city: t.field({ type: "String", nullable: false, resolve: get("city") }),
    region: t.field({ type: "String", nullable: false, resolve: get("region") }),
    postalCode: t.field({ type: "String", nullable: false, resolve: get("postalCode") }),
    country: t.field({ type: "String", nullable: false, resolve: get("country") }),
    latitude: t.field({ type: "Float", nullable: true, resolve: get("latitude") }),
    longitude: t.field({ type: "Float", nullable: true, resolve: get("longitude") }),
  }) });

AddressInputRef.implement({ fields: (t) => ({
    line1: t.field({ type: "String", required: true, }),
    line2: t.field({ type: "String", required: false, }),
    city: t.field({ type: "String", required: true, }),
    region: t.field({ type: "String", required: true, }),
    postalCode: t.field({ type: "String", required: true, }),
    country: t.field({ type: "String", required: true, }),
  }) });

DateTimeRangeRef.implement({ fields: (t) => ({
    from: t.field({ type: "DateTime", required: true, }),
    to: t.field({ type: "DateTime", required: true, }),
  }) });

DateRangeRef.implement({ fields: (t) => ({
    from: t.field({ type: "Date", required: true, }),
    to: t.field({ type: "Date", required: true, }),
  }) });

LocationRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    address: t.field({ type: AddressRef, nullable: true, description: "Null until the owner has saved the first location.", resolve: get("address") }),
    timeZone: t.field({ type: "String", nullable: false, resolve: get("timeZone") }),
    businessHours: t.field({ type: "JSON", nullable: false, resolve: get("businessHours") }),
    archivedAt: t.field({ type: "DateTime", nullable: true, resolve: get("archivedAt") }),
  }) });

LocationInputRef.implement({ fields: (t) => ({
    name: t.field({ type: "String", required: true, }),
    address: t.field({ type: AddressInputRef, required: true, }),
    timeZone: t.field({ type: "String", required: true, }),
    businessHours: t.field({ type: "JSON", required: true, }),
  }) });

TenantRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    slug: t.field({ type: "String", nullable: false, resolve: get("slug") }),
    legalName: t.field({ type: "String", nullable: false, resolve: get("legalName") }),
    industry: t.field({ type: "String", nullable: false, resolve: get("industry") }),
    country: t.field({ type: "String", nullable: false, description: "Two letters, ISO 3166. Default for phones, addresses and tax.", resolve: get("country") }),
    status: t.field({ type: TenantStatusRef, nullable: false, resolve: get("status") }),
    timeZone: t.field({ type: "String", nullable: false, resolve: get("timeZone") }),
    currency: t.field({ type: "String", nullable: false, resolve: get("currency") }),
    locale: t.field({ type: "String", nullable: false, resolve: get("locale") }),
  }) });

TenantSettingRef.implement({ fields: (t) => ({
    key: t.field({ type: "String", nullable: false, resolve: get("key") }),
    value: t.field({ type: "JSON", nullable: false, resolve: get("value") }),
  }) });

LocationConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [LocationRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

TenantSettingPayloadRef.implement({ fields: (t) => ({
    tenantSetting: t.field({ type: TenantSettingRef, nullable: true, resolve: get("tenantSetting") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

LocationPayloadRef.implement({ fields: (t) => ({
    location: t.field({ type: LocationRef, nullable: true, resolve: get("location") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

TransitionRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    subjectType: t.field({ type: SubjectTypeRef, nullable: false, description: "The record that changed: the subject, or for an order also one of its visits (APPOINTMENT).", resolve: get("subjectType") }),
    from: t.field({ type: "String", nullable: true, resolve: get("from") }),
    event: t.field({ type: "String", nullable: false, resolve: get("event") }),
    to: t.field({ type: "String", nullable: false, resolve: get("to") }),
    actor: t.field({ type: ActorRef, nullable: false, resolve: get("actor") }),
    reason: t.field({ type: "String", nullable: true, resolve: get("reason") }),
    occurredAt: t.field({ type: "DateTime", nullable: false, resolve: get("occurredAt") }),
  }) });

TransitionConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [TransitionRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

MembershipRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    email: t.field({ type: "String", nullable: false, resolve: get("email") }),
    role: t.field({ type: RoleRef, nullable: false, resolve: get("role") }),
    locations: t.field({ type: [LocationRef], nullable: { list: false, items: false }, resolve: get("locations") }),
    status: t.field({ type: MembershipStatusRef, nullable: false, resolve: get("status") }),
    allowedEvents: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Events this person can send now, by status and permission. Guards are checked when the event is sent.", resolve: get("allowedEvents") }),
    employee: t.field({ type: EmployeeRef, nullable: true, resolve: get("employee") }),
    lastSeenAt: t.field({ type: "DateTime", nullable: true, resolve: get("lastSeenAt") }),
    invitationExpiresAt: t.field({ type: "DateTime", nullable: true, description: "Last moment the link of an open invitation works. Null unless the status is INVITED.", resolve: get("invitationExpiresAt") }),
  }) });

RoleRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    key: t.field({ type: "String", nullable: false, resolve: get("key") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    isSystem: t.field({ type: "Boolean", nullable: false, resolve: get("isSystem") }),
    permissions: t.field({ type: [RolePermissionRef], nullable: { list: false, items: false }, resolve: get("permissions") }),
  }) });

RolePermissionRef.implement({ fields: (t) => ({
    permission: t.field({ type: "String", nullable: false, resolve: get("permission") }),
    scope: t.field({ type: PermissionScopeRef, nullable: false, resolve: get("scope") }),
  }) });

EmployeeRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    fullName: t.field({ type: "String", nullable: false, resolve: get("fullName") }),
    position: t.field({ type: "String", nullable: true, resolve: get("position") }),
    membership: t.field({ type: MembershipRef, nullable: true, resolve: get("membership") }),
    hiredOn: t.field({ type: "Date", nullable: true, resolve: get("hiredOn") }),
    leftOn: t.field({ type: "Date", nullable: true, resolve: get("leftOn") }),
  }) });

EmployeeInputRef.implement({ fields: (t) => ({
    fullName: t.field({ type: "String", required: true, }),
    position: t.field({ type: "String", required: false, }),
    hiredOn: t.field({ type: "Date", required: false, }),
    leftOn: t.field({ type: "Date", required: false, }),
  }) });

MembershipConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [MembershipRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

EmployeeConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [EmployeeRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

MembershipPayloadRef.implement({ fields: (t) => ({
    membership: t.field({ type: MembershipRef, nullable: true, resolve: get("membership") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

EmployeePayloadRef.implement({ fields: (t) => ({
    employee: t.field({ type: EmployeeRef, nullable: true, resolve: get("employee") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

OnboardingStepRef.implement({ fields: (t) => ({
    key: t.field({ type: "String", nullable: false, resolve: get("key") }),
    title: t.field({ type: "String", nullable: false, resolve: get("title") }),
    done: t.field({ type: "Boolean", nullable: false, resolve: get("done") }),
    url: t.field({ type: "String", nullable: false, resolve: get("url") }),
  }) });

FileRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    mimeType: t.field({ type: "String", nullable: false, resolve: get("mimeType") }),
    size: t.field({ type: "BigInt", nullable: false, resolve: get("size") }),
    scanState: t.field({ type: ScanStateRef, nullable: false, resolve: get("scanState") }),
    downloadUrl: t.field({ type: "URL", nullable: true, resolve: get("downloadUrl") }),
  }) });

AttachmentRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    file: t.field({ type: FileRef, nullable: false, resolve: get("file") }),
    subject: t.field({ type: SubjectRef, nullable: false, resolve: get("subject") }),
    visibility: t.field({ type: VisibilityRef, nullable: false, resolve: get("visibility") }),
    addedBy: t.field({ type: ActorRef, nullable: false, resolve: get("addedBy") }),
  }) });

UploadTicketRef.implement({ fields: (t) => ({
    fileId: t.field({ type: "ID", nullable: false, resolve: get("fileId") }),
    uploadUrl: t.field({ type: "URL", nullable: false, resolve: get("uploadUrl") }),
    headers: t.field({ type: "JSON", nullable: false, resolve: get("headers") }),
    expiresAt: t.field({ type: "DateTime", nullable: false, resolve: get("expiresAt") }),
  }) });

NotificationRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    title: t.field({ type: "String", nullable: false, resolve: get("title") }),
    body: t.field({ type: "String", nullable: true, resolve: get("body") }),
    subject: t.field({ type: SubjectRef, nullable: true, resolve: get("subject") }),
    readAt: t.field({ type: "DateTime", nullable: true, resolve: get("readAt") }),
  }) });

AttachmentConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [AttachmentRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

NotificationConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [NotificationRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

UploadTicketPayloadRef.implement({ fields: (t) => ({
    uploadTicket: t.field({ type: UploadTicketRef, nullable: true, resolve: get("uploadTicket") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

AttachmentPayloadRef.implement({ fields: (t) => ({
    attachment: t.field({ type: AttachmentRef, nullable: true, resolve: get("attachment") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

NotificationPayloadRef.implement({ fields: (t) => ({
    notification: t.field({ type: NotificationRef, nullable: true, resolve: get("notification") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

CustomerRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    kind: t.field({ type: CustomerKindRef, nullable: false, resolve: get("kind") }),
    displayName: t.field({ type: "String", nullable: false, resolve: get("displayName") }),
    contacts: t.field({ type: [CustomerContactRef], nullable: { list: false, items: false }, resolve: get("contacts") }),
    addresses: t.field({ type: [CustomerAddressRef], nullable: { list: false, items: false }, resolve: get("addresses") }),
    owner: t.field({ type: MembershipRef, nullable: true, resolve: get("owner") }),
    locale: t.field({ type: "String", nullable: true, resolve: get("locale") }),
    custom: t.field({ type: "JSON", nullable: true, resolve: get("custom") }),
    balance: t.field({ type: MoneyRef, nullable: false, resolve: get("balance") }),
    lifetimeValue: t.field({ type: MoneyRef, nullable: false, resolve: get("lifetimeValue") }),
  }) });

CustomerContactRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    name: t.field({ type: "String", nullable: true, resolve: get("name") }),
    kind: t.field({ type: ContactKindRef, nullable: false, resolve: get("kind") }),
    value: t.field({ type: "String", nullable: false, resolve: get("value") }),
    isPrimary: t.field({ type: "Boolean", nullable: false, resolve: get("isPrimary") }),
  }) });

CustomerAddressRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    label: t.field({ type: "String", nullable: true, resolve: get("label") }),
    address: t.field({ type: AddressRef, nullable: false, resolve: get("address") }),
    accessNotes: t.field({ type: "String", nullable: true, resolve: get("accessNotes") }),
  }) });

CustomerContactInputRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", required: false, }),
    name: t.field({ type: "String", required: false, }),
    kind: t.field({ type: ContactKindRef, required: true, }),
    value: t.field({ type: "String", required: true, }),
    isPrimary: t.field({ type: "Boolean", required: false, }),
  }) });

CustomerAddressInputRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", required: false, }),
    label: t.field({ type: "String", required: false, }),
    address: t.field({ type: AddressInputRef, required: true, }),
    accessNotes: t.field({ type: "String", required: false, }),
  }) });

CustomerInputRef.implement({ fields: (t) => ({
    kind: t.field({ type: CustomerKindRef, required: true, }),
    displayName: t.field({ type: "String", required: true, }),
    contacts: t.field({ type: [CustomerContactInputRef], required: { list: false, items: true }, }),
    addresses: t.field({ type: [CustomerAddressInputRef], required: { list: false, items: true }, }),
    ownerId: t.field({ type: "ID", required: false, }),
    locale: t.field({ type: "String", required: false, }),
    custom: t.field({ type: "JSON", required: false, }),
    tagIds: t.field({ type: ["ID"], required: { list: false, items: true }, }),
  }) });

CustomerFilterRef.implement({ fields: (t) => ({
    search: t.field({ type: "String", required: false, }),
    ownerId: t.field({ type: "ID", required: false, }),
    kind: t.field({ type: CustomerKindRef, required: false, }),
    tagIds: t.field({ type: ["ID"], required: { list: false, items: true }, }),
    created: t.field({ type: DateTimeRangeRef, required: false, description: "Customers created in this period (PILOT-F7.D23).", }),
  }) });

LeadRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    status: t.field({ type: LeadStatusRef, nullable: false, resolve: get("status") }),
    allowedEvents: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Events this person can send now, by status and permission. Guards are checked when the event is sent.", resolve: get("allowedEvents") }),
    stage: t.field({ type: PipelineStageRef, nullable: false, resolve: get("stage") }),
    source: t.field({ type: LeadSourceRef, nullable: false, resolve: get("source") }),
    customer: t.field({ type: CustomerRef, nullable: true, resolve: get("customer") }),
    contactName: t.field({ type: "String", nullable: true, resolve: get("contactName") }),
    contactPhone: t.field({ type: "String", nullable: true, resolve: get("contactPhone") }),
    contactEmail: t.field({ type: "String", nullable: true, resolve: get("contactEmail") }),
    need: t.field({ type: "String", nullable: true, resolve: get("need") }),
    estimatedValue: t.field({ type: MoneyRef, nullable: true, resolve: get("estimatedValue") }),
    owner: t.field({ type: MembershipRef, nullable: true, resolve: get("owner") }),
    lostReason: t.field({ type: "String", nullable: true, resolve: get("lostReason") }),
    order: t.field({ type: SalesOrderRef, nullable: true, description: "Order that won this lead.", resolve: get("order") }),
    firstResponseDueAt: t.field({ type: "DateTime", nullable: true, resolve: get("firstResponseDueAt") }),
    custom: t.field({ type: "JSON", nullable: true, resolve: get("custom") }),
  }) });

LeadInputRef.implement({ fields: (t) => ({
    sourceId: t.field({ type: "ID", required: true, }),
    customerId: t.field({ type: "ID", required: false, }),
    contactName: t.field({ type: "String", required: false, }),
    contactPhone: t.field({ type: "String", required: false, }),
    contactEmail: t.field({ type: "String", required: false, }),
    need: t.field({ type: "String", required: false, }),
    estimatedValue: t.field({ type: MoneyInputRef, required: false, }),
    ownerId: t.field({ type: "ID", required: false, }),
    custom: t.field({ type: "JSON", required: false, }),
    conversationId: t.field({ type: "ID", required: false, description: "The conversation the lead comes from. Only on create; a change keeps the link. A conversation has at most one lead: a second gives CONFLICT conversation_has_lead.", }),
  }) });

LeadFilterRef.implement({ fields: (t) => ({
    pipelineId: t.field({ type: "ID", required: false, }),
    status: t.field({ type: [LeadStatusRef], required: { list: false, items: true }, }),
    stageId: t.field({ type: "ID", required: false, }),
    ownerId: t.field({ type: "ID", required: false, }),
    sourceId: t.field({ type: "ID", required: false, }),
    search: t.field({ type: "String", required: false, }),
    period: t.field({ type: DateTimeRangeRef, required: false, description: "Leads created in this period.", }),
    quoted: t.field({ type: "Boolean", required: false, description: "Leads with at least one quote that was sent (PILOT-F7.D16). Needs quote.read.", }),
    staleSince: t.field({ type: "DateTime", required: false, description: "Leads with no change since this moment, ordered by their last change: the oldest first with OLDEST_FIRST.", }),
  }) });

LeadSourceRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    kind: t.field({ type: "String", nullable: false, resolve: get("kind") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    active: t.field({ type: "Boolean", nullable: false, resolve: get("active") }),
  }) });

PipelineRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    stages: t.field({ type: [PipelineStageRef], nullable: { list: false, items: false }, resolve: get("stages") }),
  }) });

PipelineStageRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    position: t.field({ type: "Int", nullable: false, resolve: get("position") }),
    leadStatus: t.field({ type: LeadStatusRef, nullable: false, resolve: get("leadStatus") }),
    slaMinutes: t.field({ type: "Int", nullable: true, resolve: get("slaMinutes") }),
    leadCount: t.field({ type: "Int", nullable: false, resolve: get("leadCount") }),
  }) });

NoteRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    subject: t.field({ type: SubjectRef, nullable: false, resolve: get("subject") }),
    body: t.field({ type: "String", nullable: false, resolve: get("body") }),
    author: t.field({ type: ActorRef, nullable: false, resolve: get("author") }),
  }) });

TimelineItemRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    kind: t.field({ type: "String", nullable: false, resolve: get("kind") }),
    title: t.field({ type: "String", nullable: false, resolve: get("title") }),
    subject: t.field({ type: SubjectRef, nullable: false, resolve: get("subject") }),
    actor: t.field({ type: ActorRef, nullable: false, resolve: get("actor") }),
    occurredAt: t.field({ type: "DateTime", nullable: false, resolve: get("occurredAt") }),
  }) });

CustomerConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [CustomerRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

TimelineItemConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [TimelineItemRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

LeadConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [LeadRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

NoteConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [NoteRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

CustomerPayloadRef.implement({ fields: (t) => ({
    customer: t.field({ type: CustomerRef, nullable: true, resolve: get("customer") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

LeadPayloadRef.implement({ fields: (t) => ({
    lead: t.field({ type: LeadRef, nullable: true, resolve: get("lead") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

NotePayloadRef.implement({ fields: (t) => ({
    note: t.field({ type: NoteRef, nullable: true, resolve: get("note") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

CatalogItemRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    kind: t.field({ type: CatalogKindRef, nullable: false, resolve: get("kind") }),
    sku: t.field({ type: "String", nullable: true, resolve: get("sku") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    unit: t.field({ type: "String", nullable: false, resolve: get("unit") }),
    durationMinutes: t.field({ type: "Int", nullable: true, resolve: get("durationMinutes") }),
    trackStock: t.field({ type: "Boolean", nullable: false, resolve: get("trackStock") }),
    taxCategory: t.field({ type: "String", nullable: true, resolve: get("taxCategory") }),
    basePrice: t.field({ type: MoneyRef, nullable: true, resolve: get("basePrice") }),
    archivedAt: t.field({ type: "DateTime", nullable: true, resolve: get("archivedAt") }),
  }) });

CatalogItemInputRef.implement({ fields: (t) => ({
    price: t.field({ type: MoneyInputRef, required: false, description: "Price in the default price list.", }),
    kind: t.field({ type: CatalogKindRef, required: true, }),
    sku: t.field({ type: "String", required: false, }),
    name: t.field({ type: "String", required: true, }),
    unit: t.field({ type: "String", required: true, }),
    durationMinutes: t.field({ type: "Int", required: false, }),
    trackStock: t.field({ type: "Boolean", required: false, }),
    taxCategory: t.field({ type: "String", required: false, }),
    place: t.field({ type: ServicePlaceRef, required: false, }),
    categoryId: t.field({ type: "ID", required: false, }),
    components: t.field({ type: [BundleComponentInputRef], required: { list: false, items: true }, }),
    requirements: t.field({ type: [ServiceRequirementInputRef], required: { list: false, items: true }, }),
  }) });

PriceListRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    currency: t.field({ type: "String", nullable: false, resolve: get("currency") }),
    validFrom: t.field({ type: "Date", nullable: true, resolve: get("validFrom") }),
    validTo: t.field({ type: "Date", nullable: true, resolve: get("validTo") }),
    location: t.field({ type: LocationRef, nullable: true, resolve: get("location") }),
    prices: t.field({ type: [PriceRef], nullable: { list: false, items: false }, resolve: get("prices") }),
  }) });

PriceRef.implement({ fields: (t) => ({
    item: t.field({ type: CatalogItemRef, nullable: false, resolve: get("item") }),
    amount: t.field({ type: MoneyRef, nullable: false, resolve: get("amount") }),
    minQuantity: t.field({ type: "Decimal", nullable: false, resolve: get("minQuantity") }),
  }) });

PriceInputRef.implement({ fields: (t) => ({
    itemId: t.field({ type: "ID", required: true, }),
    amount: t.field({ type: MoneyInputRef, required: true, }),
    minQuantity: t.field({ type: "Decimal", required: false, }),
  }) });

PriceListInputRef.implement({ fields: (t) => ({
    name: t.field({ type: "String", required: true, }),
    currency: t.field({ type: "String", required: true, }),
    validFrom: t.field({ type: "Date", required: false, }),
    validTo: t.field({ type: "Date", required: false, }),
    locationId: t.field({ type: "ID", required: false, }),
    prices: t.field({ type: [PriceInputRef], required: { list: true, items: true }, }),
  }) });

TaxRateRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    jurisdiction: t.field({ type: "String", nullable: false, resolve: get("jurisdiction") }),
    taxCategory: t.field({ type: "String", nullable: false, resolve: get("taxCategory") }),
    rate: t.field({ type: "Decimal", nullable: false, resolve: get("rate") }),
    validFrom: t.field({ type: "Date", nullable: false, resolve: get("validFrom") }),
  }) });

TaxAmountRef.implement({ description: "Tax of one rate on a document.", fields: (t) => ({
    rate: t.field({ type: "Decimal", nullable: false, description: "A fraction, such as 0.08875.", resolve: get("rate") }),
    amount: t.field({ type: MoneyRef, nullable: false, resolve: get("amount") }),
  }) });

DocumentLineRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    orderLineId: t.field({ type: "ID", nullable: true, description: "Order line that this invoice line bills. Null in quotes, in prices and for free lines.", resolve: get("orderLineId") }),
    catalogItem: t.field({ type: CatalogItemRef, nullable: true, resolve: get("catalogItem") }),
    description: t.field({ type: "String", nullable: false, resolve: get("description") }),
    quantity: t.field({ type: "Decimal", nullable: false, resolve: get("quantity") }),
    unitPrice: t.field({ type: MoneyRef, nullable: false, resolve: get("unitPrice") }),
    discount: t.field({ type: MoneyRef, nullable: true, resolve: get("discount") }),
    taxRate: t.field({ type: "Decimal", nullable: false, resolve: get("taxRate") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
  }) });

DocumentLineInputRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", required: false, }),
    catalogItemId: t.field({ type: "ID", required: false, }),
    description: t.field({ type: "String", required: false, }),
    quantity: t.field({ type: "Decimal", required: true, }),
    unitPrice: t.field({ type: MoneyInputRef, required: false, }),
    discount: t.field({ type: MoneyInputRef, required: false, }),
  }) });

InvoiceLineInputRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", required: false, }),
    orderLineId: t.field({ type: "ID", required: false, description: "Line of the order of this invoice. The invoice then bills the whole order line.", }),
    catalogItemId: t.field({ type: "ID", required: false, }),
    description: t.field({ type: "String", required: false, }),
    quantity: t.field({ type: "Decimal", required: true, }),
    unitPrice: t.field({ type: MoneyInputRef, required: false, }),
    discount: t.field({ type: MoneyInputRef, required: false, }),
  }) });

PricingInputRef.implement({ fields: (t) => ({
    customerId: t.field({ type: "ID", required: false, }),
    locationId: t.field({ type: "ID", required: false, }),
    addressId: t.field({ type: "ID", required: false, }),
    at: t.field({ type: "DateTime", required: false, }),
    lines: t.field({ type: [DocumentLineInputRef], required: { list: true, items: true }, }),
  }) });

PricingResultRef.implement({ fields: (t) => ({
    lines: t.field({ type: [DocumentLineRef], nullable: { list: false, items: false }, resolve: get("lines") }),
    subtotal: t.field({ type: MoneyRef, nullable: false, resolve: get("subtotal") }),
    discount: t.field({ type: MoneyRef, nullable: false, resolve: get("discount") }),
    tax: t.field({ type: MoneyRef, nullable: false, resolve: get("tax") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
  }) });

CatalogItemConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [CatalogItemRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

PriceListConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [PriceListRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

CatalogItemPayloadRef.implement({ fields: (t) => ({
    catalogItem: t.field({ type: CatalogItemRef, nullable: true, resolve: get("catalogItem") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

PriceListPayloadRef.implement({ fields: (t) => ({
    priceList: t.field({ type: PriceListRef, nullable: true, resolve: get("priceList") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

TaxRatePayloadRef.implement({ fields: (t) => ({
    taxRate: t.field({ type: TaxRateRef, nullable: true, resolve: get("taxRate") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

SalesOrderRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    address: t.field({ type: CustomerAddressRef, nullable: true, resolve: get("address") }),
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    number: t.field({ type: "String", nullable: false, resolve: get("number") }),
    name: t.field({ type: "String", nullable: true, description: "Name of the job, such as Kitchen faucet replacement.", resolve: get("name") }),
    status: t.field({ type: SalesOrderStatusRef, nullable: false, resolve: get("status") }),
    allowedEvents: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Events this person can send now, by status and permission. Guards are checked when the event is sent.", resolve: get("allowedEvents") }),
    customer: t.field({ type: CustomerRef, nullable: false, resolve: get("customer") }),
    location: t.field({ type: LocationRef, nullable: false, resolve: get("location") }),
    lead: t.field({ type: LeadRef, nullable: true, resolve: get("lead") }),
    source: t.field({ type: LeadSourceRef, nullable: true, resolve: get("source") }),
    lines: t.field({ type: [OrderLineRef], nullable: { list: false, items: false }, resolve: get("lines") }),
    holdReason: t.field({ type: HoldReasonRef, nullable: true, resolve: get("holdReason") }),
    cancelReason: t.field({ type: "String", nullable: true, resolve: get("cancelReason") }),
    expiresAt: t.field({ type: "DateTime", nullable: true, description: "When an unconfirmed order is cancelled. Null in every other status.", resolve: get("expiresAt") }),
    requestedFrom: t.field({ type: "DateTime", nullable: true, resolve: get("requestedFrom") }),
    requestedTo: t.field({ type: "DateTime", nullable: true, resolve: get("requestedTo") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
    balance: t.field({ type: MoneyRef, nullable: false, resolve: get("balance") }),
    appointments: t.field({ type: [AppointmentRef], nullable: { list: false, items: false }, resolve: get("appointments") }),
    invoices: t.field({ type: [InvoiceRef], nullable: { list: false, items: false }, resolve: get("invoices") }),
    payments: t.field({ type: [PaymentRef], nullable: { list: false, items: false }, description: "Payments taken for this order or put on one of its invoices, newest first.", resolve: get("payments") }),
    custom: t.field({ type: "JSON", nullable: true, resolve: get("custom") }),
  }) });

OrderLineRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    catalogItem: t.field({ type: CatalogItemRef, nullable: true, resolve: get("catalogItem") }),
    description: t.field({ type: "String", nullable: false, resolve: get("description") }),
    quantity: t.field({ type: "Decimal", nullable: false, resolve: get("quantity") }),
    fulfilledQuantity: t.field({ type: "Decimal", nullable: false, resolve: get("fulfilledQuantity") }),
    unitPrice: t.field({ type: MoneyRef, nullable: false, resolve: get("unitPrice") }),
    discount: t.field({ type: MoneyRef, nullable: true, resolve: get("discount") }),
    taxRate: t.field({ type: "Decimal", nullable: false, resolve: get("taxRate") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
    fulfilment: t.field({ type: FulfilmentRef, nullable: false, resolve: get("fulfilment") }),
    isBilled: t.field({ type: "Boolean", nullable: false, description: "True if the line is on an invoice that is not void, drafts included.", resolve: get("isBilled") }),
  }) });

OrderLineInputRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", required: false, }),
    catalogItemId: t.field({ type: "ID", required: false, }),
    description: t.field({ type: "String", required: false, }),
    quantity: t.field({ type: "Decimal", required: true, }),
    unitPrice: t.field({ type: MoneyInputRef, required: false, }),
    discount: t.field({ type: MoneyInputRef, required: false, }),
    fulfilment: t.field({ type: FulfilmentRef, required: true, }),
  }) });

SalesOrderInputRef.implement({ fields: (t) => ({
    name: t.field({ type: "String", required: false, description: "Name of the job, at most 200 characters. Empty or null clears it; left out in orderUpdate, it stays." }),
    customerId: t.field({ type: "ID", required: true, }),
    addressId: t.field({ type: "ID", required: false, }),
    locationId: t.field({ type: "ID", required: true, }),
    leadId: t.field({ type: "ID", required: false, }),
    lines: t.field({ type: [OrderLineInputRef], required: { list: true, items: true }, }),
    requested: t.field({ type: DateTimeRangeRef, required: false, }),
    custom: t.field({ type: "JSON", required: false, }),
  }) });

SalesOrderFilterRef.implement({ fields: (t) => ({
    status: t.field({ type: [SalesOrderStatusRef], required: { list: false, items: true }, }),
    customerId: t.field({ type: "ID", required: false, }),
    locationId: t.field({ type: "ID", required: false, }),
    period: t.field({ type: DateTimeRangeRef, required: false, description: "Orders with a visit that starts in this period.", }),
    needsVisit: t.field({ type: "Boolean", required: false, description: "Orders in confirmed or in_progress without an open visit.", }),
    unbilled: t.field({ type: "Boolean", required: false, description: "Completed orders with a line that is not billed.", }),
    search: t.field({ type: "String", required: false, }),
    completedIn: t.field({ type: DateTimeRangeRef, required: false, description: "Orders completed in this period.", }),
  }) });

SalesOrderConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [SalesOrderRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

SalesOrderPayloadRef.implement({ fields: (t) => ({
    salesOrder: t.field({ type: SalesOrderRef, nullable: true, resolve: get("salesOrder") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

AppointmentRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    order: t.field({ type: SalesOrderRef, nullable: true, resolve: get("order") }),
    kind: t.field({ type: AppointmentKindRef, nullable: false, resolve: get("kind") }),
    status: t.field({ type: AppointmentStatusRef, nullable: false, resolve: get("status") }),
    allowedEvents: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Events this person can send now, by status and permission. Guards are checked when the event is sent.", resolve: get("allowedEvents") }),
    startsAt: t.field({ type: "DateTime", nullable: false, resolve: get("startsAt") }),
    endsAt: t.field({ type: "DateTime", nullable: false, resolve: get("endsAt") }),
    holdExpiresAt: t.field({ type: "DateTime", nullable: true, resolve: get("holdExpiresAt") }),
    address: t.field({ type: CustomerAddressRef, nullable: true, resolve: get("address") }),
    location: t.field({ type: LocationRef, nullable: false, resolve: get("location") }),
    assignees: t.field({ type: [EmployeeRef], nullable: { list: false, items: false }, resolve: get("assignees") }),
    followUpOf: t.field({ type: AppointmentRef, nullable: true, resolve: get("followUpOf") }),
  }) });

TimeOffRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    employee: t.field({ type: EmployeeRef, nullable: false, resolve: get("employee") }),
    kind: t.field({ type: "String", nullable: false, description: "vacation, sick, unpaid or other with shift.manage. Everyone else gets absent, because sick leave is health data.", resolve: get("kind") }),
    startsAt: t.field({ type: "DateTime", nullable: false, resolve: get("startsAt") }),
    endsAt: t.field({ type: "DateTime", nullable: false, resolve: get("endsAt") }),
    approvedBy: t.field({ type: MembershipRef, nullable: true, resolve: get("approvedBy") }),
  }) });

SlotRef.implement({ fields: (t) => ({
    startsAt: t.field({ type: "DateTime", nullable: false, resolve: get("startsAt") }),
    endsAt: t.field({ type: "DateTime", nullable: false, resolve: get("endsAt") }),
    employees: t.field({ type: [EmployeeRef], nullable: { list: false, items: false }, description: "Free employees. Each of them can do the visit alone.", resolve: get("employees") }),
    travelMinutes: t.field({ type: "Int", nullable: true, description: "Minutes of travel from the visit before on the same day, by the employee of the slot with the longest way. Null for the first visit of the day, or when the travel is not known.", resolve: get("travelMinutes") }),
  }) });

SlotSearchRef.implement({ fields: (t) => ({
    catalogItemIds: t.field({ type: ["ID"], required: { list: true, items: true }, }),
    locationId: t.field({ type: "ID", required: false, }),
    addressId: t.field({ type: "ID", required: false, }),
    employeeId: t.field({ type: "ID", required: false, }),
    appointmentId: t.field({ type: "ID", required: false, description: "Hold or visit that is being moved. Its own time counts as free.", }),
    period: t.field({ type: DateTimeRangeRef, required: true, }),
    durationMinutes: t.field({ type: "Int", required: false, description: "Replaces the sum of the durations of the services.", }),
  }) });

AppointmentInputRef.implement({ fields: (t) => ({
    followUpOfId: t.field({ type: "ID", required: false, }),
    orderId: t.field({ type: "ID", required: false, }),
    kind: t.field({ type: AppointmentKindRef, required: true, }),
    startsAt: t.field({ type: "DateTime", required: true, }),
    endsAt: t.field({ type: "DateTime", required: true, }),
    addressId: t.field({ type: "ID", required: false, }),
    locationId: t.field({ type: "ID", required: true, }),
    employeeIds: t.field({ type: ["ID"], required: { list: true, items: true }, }),
  }) });

AppointmentConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [AppointmentRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

AppointmentPayloadRef.implement({ fields: (t) => ({
    appointment: t.field({ type: AppointmentRef, nullable: true, resolve: get("appointment") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

TimeOffPayloadRef.implement({ fields: (t) => ({
    timeOff: t.field({ type: TimeOffRef, nullable: true, resolve: get("timeOff") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

InvoiceRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    number: t.field({ type: "String", nullable: true, resolve: get("number") }),
    kind: t.field({ type: InvoiceKindRef, nullable: false, resolve: get("kind") }),
    status: t.field({ type: InvoiceStatusRef, nullable: false, resolve: get("status") }),
    allowedEvents: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Events this person can send now, by status and permission. Guards are checked when the event is sent.", resolve: get("allowedEvents") }),
    isOverdue: t.field({ type: "Boolean", nullable: false, resolve: get("isOverdue") }),
    customer: t.field({ type: CustomerRef, nullable: false, resolve: get("customer") }),
    order: t.field({ type: SalesOrderRef, nullable: true, resolve: get("order") }),
    lines: t.field({ type: [DocumentLineRef], nullable: { list: false, items: false }, resolve: get("lines") }),
    subtotal: t.field({ type: MoneyRef, nullable: false, description: "Sum of the line totals, after their discounts, before tax.", resolve: get("subtotal") }),
    discount: t.field({ type: MoneyRef, nullable: false, description: "Sum of the discounts of the lines. The line totals and the subtotal already have them taken off.", resolve: get("discount") }),
    tax: t.field({ type: MoneyRef, nullable: false, description: "Tax of all lines.", resolve: get("tax") }),
    taxes: t.field({ type: [TaxAmountRef], nullable: { list: false, items: false }, description: "Tax of each rate, highest rate first. Their sum is tax.", resolve: get("taxes") }),
    total: t.field({ type: MoneyRef, nullable: false, description: "Subtotal and tax.", resolve: get("total") }),
    paid: t.field({ type: MoneyRef, nullable: false, description: "Money of payments on the invoice: total less credit notes less balance once it is issued, zero for a draft or a void invoice.", resolve: get("paid") }),
    balance: t.field({ type: MoneyRef, nullable: false, resolve: get("balance") }),
    payments: t.field({ type: [PaymentRef], nullable: { list: false, items: false }, description: "Payments with a part on this invoice, also those taken back, newest first.", resolve: get("payments") }),
    issuedAt: t.field({ type: "DateTime", nullable: true, resolve: get("issuedAt") }),
    dueAt: t.field({ type: "DateTime", nullable: true, resolve: get("dueAt") }),
    pdf: t.field({ type: FileRef, nullable: true, description: "Null until the worker has made it.", resolve: get("pdf") }),
    sentTo: t.field({ type: "String", nullable: true, description: "Address of the last email with this invoice.", resolve: get("sentTo") }),
    sentAt: t.field({ type: "DateTime", nullable: true, resolve: get("sentAt") }),
    sendFailedAt: t.field({ type: "DateTime", nullable: true, description: "Set when the last email could not be sent.", resolve: get("sendFailedAt") }),
    paymentUrl: t.field({ type: "URL", nullable: true, resolve: get("paymentUrl") }),
  }) });

InvoiceInputRef.implement({ fields: (t) => ({
    customerId: t.field({ type: "ID", required: true, }),
    orderId: t.field({ type: "ID", required: false, }),
    kind: t.field({ type: InvoiceKindRef, required: true, }),
    lines: t.field({ type: [InvoiceLineInputRef], required: { list: true, items: true }, }),
    dueAt: t.field({ type: "DateTime", required: false, }),
  }) });

InvoiceConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [InvoiceRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

InvoicePayloadRef.implement({ fields: (t) => ({
    invoice: t.field({ type: InvoiceRef, nullable: true, resolve: get("invoice") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

PaymentRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    customer: t.field({ type: CustomerRef, nullable: false, resolve: get("customer") }),
    method: t.field({ type: PaymentMethodRef, nullable: false, resolve: get("method") }),
    status: t.field({ type: PaymentStatusRef, nullable: false, resolve: get("status") }),
    allowedEvents: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Events this person can send now, by status and permission. Guards are checked when the event is sent.", resolve: get("allowedEvents") }),
    amount: t.field({ type: MoneyRef, nullable: false, resolve: get("amount") }),
    refunded: t.field({ type: MoneyRef, nullable: false, resolve: get("refunded") }),
    allocations: t.field({ type: [PaymentAllocationRef], nullable: { list: false, items: false }, resolve: get("allocations") }),
    order: t.field({ type: SalesOrderRef, nullable: true, description: "Set when the money was taken for an order before its final invoice.", resolve: get("order") }),
    unallocated: t.field({ type: MoneyRef, nullable: false, description: "Part that is not on an invoice yet.", resolve: get("unallocated") }),
    receivedOn: t.field({ type: "Date", nullable: false, resolve: get("receivedOn") }),
    collectedBy: t.field({ type: EmployeeRef, nullable: true, resolve: get("collectedBy") }),
    receipt: t.field({ type: FileRef, nullable: true, resolve: get("receipt") }),
    failureReason: t.field({ type: "String", nullable: true, resolve: get("failureReason") }),
    note: t.field({ type: "String", nullable: true, description: "What the person who recorded it wrote, such as the check number.", resolve: get("note") }),
  }) });

PaymentAllocationRef.implement({ fields: (t) => ({
    invoice: t.field({ type: InvoiceRef, nullable: false, resolve: get("invoice") }),
    amount: t.field({ type: MoneyRef, nullable: false, resolve: get("amount") }),
  }) });

PaymentAllocationInputRef.implement({ fields: (t) => ({
    invoiceId: t.field({ type: "ID", required: true, }),
    amount: t.field({ type: MoneyInputRef, required: true, }),
  }) });

OfflinePaymentInputRef.implement({ fields: (t) => ({
    customerId: t.field({ type: "ID", required: true, description: "Every invoice in allocations and the order belong to this customer.", }),
    method: t.field({ type: OfflinePaymentMethodRef, required: true, }),
    amount: t.field({ type: MoneyInputRef, required: true, }),
    allocations: t.field({ type: [PaymentAllocationInputRef], required: { list: true, items: true }, description: "Invoices that get the money. Empty only with an orderId.", }),
    orderId: t.field({ type: "ID", required: false, description: "Order for which the money is taken before its final invoice is issued.", }),
    receivedOn: t.field({ type: "Date", required: false, description: "Today in the time zone of the location, if left out. Never in the future.", }),
    note: t.field({ type: "String", required: false, }),
  }) });

PaymentConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [PaymentRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

PaymentPayloadRef.implement({ fields: (t) => ({
    payment: t.field({ type: PaymentRef, nullable: true, resolve: get("payment") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });
