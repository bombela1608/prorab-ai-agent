// Types and operations of docs/api/graphql/staff/02-pilot.graphql, made from that file.
// Operations that are not built answer NOT_IMPLEMENTED. A story replaces notBuilt with its resolver.
// `npm run check` fails if this schema and the files in docs/api/graphql differ.
import { builder } from "./builder";
import { conversationResolvers, subscribeConversationUpdated, subscribeMessageAdded } from "@/modules/conversations";
import { importResolvers } from "@/modules/crm/import";
import { mergeResolvers } from "@/modules/crm/merge";
import { knowledgeResolvers } from "@/modules/knowledge";
import { aiResolvers } from "@/modules/ai";
import { brandingResolvers } from "@/modules/branding";
import { searchResolvers } from "@/modules/search/graphql";
import { ActorRef, AppointmentRef, PipelineStageRef, CatalogItemRef, CustomerRef, CustomerAddressRef, CustomerContactRef, CustomerPayloadRef, DateRangeRef, DateTimeRangeRef, DeletePayloadRef, DocumentLineRef, DocumentLineInputRef, EmployeeRef, EmployeePayloadRef, FileRef, InvoiceRef, InvoicePayloadRef, LeadRef, LeadSourceRef, LeadStatusRef, ListSortRef, LocationRef, MembershipRef, MoneyRef, MoneyInputRef, NodeRef, NotificationRef, NotificationChannelRef, PageInfoRef, PaymentRef, PaymentAllocationInputRef, PaymentPayloadRef, PipelineRef, SalesOrderRef, SalesOrderStatusRef, ServicePlaceRef, SlotRef, SubjectRef, SubjectInputRef, SubjectTypeRef, TenantRef, TimelineItemRef, UserErrorRef } from "./types";
import { get, notBuilt } from "../resolvers";
import { notificationResolvers } from "@/modules/notifications/graphql";
import { messageResolvers } from "@/modules/messages/graphql";
import { reportResolvers } from "@/modules/reports";
import { subscribeNotificationReceived } from "@/modules/notifications/live";
import { taskResolvers } from "@/modules/tasks/graphql";
import { quoteResolvers } from "@/modules/quotes/graphql";
import { scheduleResolvers } from "@/modules/schedule";
import { catalogResolvers } from "@/modules/catalog";
import { financeResolvers } from "@/modules/finance/graphql";
import { demoResolvers } from "@/modules/demo/graphql";

export const ConversationStatusRef = builder.enumType("ConversationStatus", { values: {
    RECEIVED: { value: "RECEIVED", },
    AI_ACTIVE: { value: "AI_ACTIVE", },
    HUMAN_QUEUED: { value: "HUMAN_QUEUED", },
    WAITING_CUSTOMER: { value: "WAITING_CUSTOMER", },
    RESOLVED: { value: "RESOLVED", },
    HUMAN_ACTIVE: { value: "HUMAN_ACTIVE", },
    CLOSED: { value: "CLOSED", },
  } as const });
export const ChannelKindRef = builder.enumType("ChannelKind", { values: {
    WEB: { value: "WEB", },
    PHONE: { value: "PHONE", },
    SMS: { value: "SMS", },
    EMAIL: { value: "EMAIL", },
    WHATSAPP: { value: "WHATSAPP", },
    FACEBOOK: { value: "FACEBOOK", },
  } as const });
export const ChannelRegistrationRef = builder.enumType("ChannelRegistration", { values: {
    NONE: { value: "NONE", },
    PENDING: { value: "PENDING", },
    APPROVED: { value: "APPROVED", },
    REJECTED: { value: "REJECTED", },
  } as const });
export const MessageKindRef = builder.enumType("MessageKind", { values: {
    TEXT: { value: "TEXT", },
    PROPOSAL: { value: "PROPOSAL", description: "A card with a time that the customer can confirm.", },
    BOOKING: { value: "BOOKING", description: "A card of a finished booking.", },
    EVENT: { value: "EVENT", description: "A line of the system, such as a handover.", },
  } as const });
export const MessageDeliveryRef = builder.enumType("MessageDelivery", { values: {
    WRITING: { value: "WRITING", },
    PENDING: { value: "PENDING", },
    SENT: { value: "SENT", },
    DELIVERED: { value: "DELIVERED", },
    FAILED: { value: "FAILED", },
    DROPPED: { value: "DROPPED", description: "Stopped before it was complete.", },
  } as const });
export const AudienceRef = builder.enumType("Audience", { values: {
    CUSTOMER: { value: "CUSTOMER", },
    STAFF: { value: "STAFF", },
  } as const });
export const ChannelAccountRef = builder.objectRef<Record<string, unknown>>("ChannelAccount");
export const WidgetInputRef = builder.inputRef<Record<string, unknown>>("WidgetInput");
export const ConversationRef = builder.objectRef<Record<string, unknown>>("Conversation");
export const MessageRef = builder.objectRef<Record<string, unknown>>("Message");
export const ConversationFilterRef = builder.inputRef<Record<string, unknown>>("ConversationFilter");
export const ConversationConnectionRef = builder.objectRef<Record<string, unknown>>("ConversationConnection");
export const MessageConnectionRef = builder.objectRef<Record<string, unknown>>("MessageConnection");
export const ChannelAccountPayloadRef = builder.objectRef<Record<string, unknown>>("ChannelAccountPayload");
export const ConversationPayloadRef = builder.objectRef<Record<string, unknown>>("ConversationPayload");
export const MessagePayloadRef = builder.objectRef<Record<string, unknown>>("MessagePayload");
export const KnowledgeVersionStatusRef = builder.enumType("KnowledgeVersionStatus", { values: {
    UPLOADED: { value: "UPLOADED", },
    PROCESSING: { value: "PROCESSING", },
    FAILED: { value: "FAILED", },
    PUBLISHED: { value: "PUBLISHED", },
    IN_REVIEW: { value: "IN_REVIEW", },
    ARCHIVED: { value: "ARCHIVED", },
  } as const });
export const KnowledgeDocumentRef = builder.objectRef<Record<string, unknown>>("KnowledgeDocument");
export const KnowledgeVersionRef = builder.objectRef<Record<string, unknown>>("KnowledgeVersion");
export const CitationRef = builder.objectRef<Record<string, unknown>>("Citation");
export const KnowledgeDocumentConnectionRef = builder.objectRef<Record<string, unknown>>("KnowledgeDocumentConnection");
export const KnowledgeDocumentPayloadRef = builder.objectRef<Record<string, unknown>>("KnowledgeDocumentPayload");
export const KnowledgeVersionPayloadRef = builder.objectRef<Record<string, unknown>>("KnowledgeVersionPayload");
export const AiAgentRef = builder.objectRef<Record<string, unknown>>("AiAgent");
export const AiAgentInputRef = builder.inputRef<Record<string, unknown>>("AiAgentInput");
export const AiTryMessageRef = builder.inputRef<Record<string, unknown>>("AiTryMessage");
export const AiTryRef = builder.objectRef<Record<string, unknown>>("AiTry");
export const AiTryPayloadRef = builder.objectRef<Record<string, unknown>>("AiTryPayload");
export const AiTryProposalActionRef = builder.enumType("AiTryProposalAction", { values: {
    BOOK: { value: "BOOK", },
    MOVE: { value: "MOVE", },
    CANCEL: { value: "CANCEL", },
  } as const });
export const AiTryProposalStateRef = builder.enumType("AiTryProposalState", { values: {
    OPEN: { value: "OPEN", },
    BOOKED: { value: "BOOKED", },
    EXPIRED: { value: "EXPIRED", },
  } as const });
export const AiTryContactFieldRef = builder.enumType("AiTryContactField", { values: {
    NAME: { value: "NAME", },
    PHONE: { value: "PHONE", },
  } as const });
export const AiTryProposalRef = builder.objectRef<Record<string, unknown>>("AiTryProposal");
export const AiRunRef = builder.objectRef<Record<string, unknown>>("AiRun");
export const AiRunConnectionRef = builder.objectRef<Record<string, unknown>>("AiRunConnection");
export const AiAgentPayloadRef = builder.objectRef<Record<string, unknown>>("AiAgentPayload");
export const AiToolCallRef = builder.objectRef<Record<string, unknown>>("AiToolCall");
export const AiResultsRef = builder.objectRef<Record<string, unknown>>("AiResults");
export const AiResultDayRef = builder.objectRef<Record<string, unknown>>("AiResultDay");
export const AiCostRef = builder.objectRef<Record<string, unknown>>("AiCost");
export const HandoffRef = builder.objectRef<Record<string, unknown>>("Handoff");
export const StageMoveInputRef = builder.inputRef<Record<string, unknown>>("StageMoveInput");
export const PipelineStageInputRef = builder.inputRef<Record<string, unknown>>("PipelineStageInput");
export const TaskRef = builder.objectRef<Record<string, unknown>>("Task");
export const TaskInputRef = builder.inputRef<Record<string, unknown>>("TaskInput");
export const TagRef = builder.objectRef<Record<string, unknown>>("Tag");
export const CustomFieldRef = builder.objectRef<Record<string, unknown>>("CustomField");
export const CustomFieldInputRef = builder.inputRef<Record<string, unknown>>("CustomFieldInput");
export const ImportJobRef = builder.objectRef<Record<string, unknown>>("ImportJob");
export const TaskConnectionRef = builder.objectRef<Record<string, unknown>>("TaskConnection");
export const ImportJobPayloadRef = builder.objectRef<Record<string, unknown>>("ImportJobPayload");
export const LeadSourcePayloadRef = builder.objectRef<Record<string, unknown>>("LeadSourcePayload");
export const PipelinePayloadRef = builder.objectRef<Record<string, unknown>>("PipelinePayload");
export const TaskPayloadRef = builder.objectRef<Record<string, unknown>>("TaskPayload");
export const TagPayloadRef = builder.objectRef<Record<string, unknown>>("TagPayload");
export const CustomFieldPayloadRef = builder.objectRef<Record<string, unknown>>("CustomFieldPayload");
export const BundleComponentRef = builder.objectRef<Record<string, unknown>>("BundleComponent");
export const ServiceRequirementRef = builder.objectRef<Record<string, unknown>>("ServiceRequirement");
export const CatalogCategoryRef = builder.objectRef<Record<string, unknown>>("CatalogCategory");
export const SkillRef = builder.objectRef<Record<string, unknown>>("Skill");
export const ServiceAreaRef = builder.objectRef<Record<string, unknown>>("ServiceArea");
export const CatalogCategoryPayloadRef = builder.objectRef<Record<string, unknown>>("CatalogCategoryPayload");
export const SkillPayloadRef = builder.objectRef<Record<string, unknown>>("SkillPayload");
export const ServiceAreaPayloadRef = builder.objectRef<Record<string, unknown>>("ServiceAreaPayload");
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
export const QuoteInputRef = builder.inputRef<Record<string, unknown>>("QuoteInput");
export const ApprovalDecisionRef = builder.enumType("ApprovalDecision", { values: {
    APPROVED: { value: "APPROVED", },
    REJECTED: { value: "REJECTED", },
  } as const });
export const ApprovalRequestRef = builder.objectRef<Record<string, unknown>>("ApprovalRequest");
export const QuoteConnectionRef = builder.objectRef<Record<string, unknown>>("QuoteConnection");
export const ApprovalRequestConnectionRef = builder.objectRef<Record<string, unknown>>("ApprovalRequestConnection");
export const QuotePayloadRef = builder.objectRef<Record<string, unknown>>("QuotePayload");
export const ApprovalRequestPayloadRef = builder.objectRef<Record<string, unknown>>("ApprovalRequestPayload");
export const ShiftRef = builder.objectRef<Record<string, unknown>>("Shift");
export const TimeEntryRef = builder.objectRef<Record<string, unknown>>("TimeEntry");
export const ShiftPayloadRef = builder.objectRef<Record<string, unknown>>("ShiftPayload");
export const CreditNoteRef = builder.objectRef<Record<string, unknown>>("CreditNote");
export const BrandingRef = builder.objectRef<Record<string, unknown>>("Branding");
export const BrandingInputRef = builder.inputRef<Record<string, unknown>>("BrandingInput");
export const CreditNotePayloadRef = builder.objectRef<Record<string, unknown>>("CreditNotePayload");
export const BrandingPayloadRef = builder.objectRef<Record<string, unknown>>("BrandingPayload");
export const RefundRef = builder.objectRef<Record<string, unknown>>("Refund");
export const IntegrationConnectionStatusRef = builder.enumType("IntegrationConnectionStatus", { values: {
    AUTHORIZING: { value: "AUTHORIZING", },
    CONNECTED: { value: "CONNECTED", },
    DISCONNECTED: { value: "DISCONNECTED", },
    DEGRADED: { value: "DEGRADED", },
    NEEDS_REAUTH: { value: "NEEDS_REAUTH", },
  } as const });
export const IntegrationConnectionRef = builder.objectRef<Record<string, unknown>>("IntegrationConnection");
export const IntegrationProviderRef = builder.objectRef<Record<string, unknown>>("IntegrationProvider");
export const RedirectTicketRef = builder.objectRef<Record<string, unknown>>("RedirectTicket");
export const RedirectTicketPayloadRef = builder.objectRef<Record<string, unknown>>("RedirectTicketPayload");
export const NotificationPreferenceRef = builder.objectRef<Record<string, unknown>>("NotificationPreference");
export const NotificationPreferencePayloadRef = builder.objectRef<Record<string, unknown>>("NotificationPreferencePayload");
export const ConsentRef = builder.objectRef<Record<string, unknown>>("Consent");
export const CustomerMessageStateRef = builder.enumType("CustomerMessageState", { values: {
    WAITING: { value: "WAITING", },
    SENT: { value: "SENT", },
    FAILED: { value: "FAILED", },
  } as const });
export const CustomerMessageRef = builder.objectRef<Record<string, unknown>>("CustomerMessage");
export const ConsentPayloadRef = builder.objectRef<Record<string, unknown>>("ConsentPayload");
export const SuggestionRef = builder.objectRef<Record<string, unknown>>("Suggestion");
export const AssistantAnswerRef = builder.objectRef<Record<string, unknown>>("AssistantAnswer");
export const AssistantAnswerPayloadRef = builder.objectRef<Record<string, unknown>>("AssistantAnswerPayload");
export const AiRunPayloadRef = builder.objectRef<Record<string, unknown>>("AiRunPayload");
export const EvaluationRunRef = builder.objectRef<Record<string, unknown>>("EvaluationRun");
export const EvaluationRunConnectionRef = builder.objectRef<Record<string, unknown>>("EvaluationRunConnection");
export const AttentionReasonRef = builder.enumType("AttentionReason", { values: {
    CONVERSATION_WAITING: { value: "CONVERSATION_WAITING", },
    QUOTE_ACCEPTED: { value: "QUOTE_ACCEPTED", },
    ORDER_ON_HOLD: { value: "ORDER_ON_HOLD", },
    VISIT_CONFLICT: { value: "VISIT_CONFLICT", },
    INVOICE_OVERDUE: { value: "INVOICE_OVERDUE", },
    PAYMENT_DISPUTED: { value: "PAYMENT_DISPUTED", },
  } as const });
export const AttentionItemRef = builder.objectRef<Record<string, unknown>>("AttentionItem");
export const DashboardWeekRef = builder.objectRef<Record<string, unknown>>("DashboardWeek");
export const DashboardStageRef = builder.objectRef<Record<string, unknown>>("DashboardStage");
export const DashboardDayRef = builder.objectRef<Record<string, unknown>>("DashboardDay");
export const DashboardConversionRef = builder.objectRef<Record<string, unknown>>("DashboardConversion");
export const DashboardOrderStatusRef = builder.objectRef<Record<string, unknown>>("DashboardOrderStatus");
export const TeamTodayStatusRef = builder.enumType("TeamTodayStatus", { description: "Where an employee is today (PILOT-F7.D22).", values: {
    WORKING: { value: "WORKING", description: "The location is open today and the employee has no time off.", },
    AWAY: { value: "AWAY", description: "Time off that is not rejected covers part of today.", },
    OFF: { value: "OFF", description: "The location is closed today.", },
  } as const });
export const DashboardTeamMemberRef = builder.objectRef<Record<string, unknown>>("DashboardTeamMember");
export const DashboardNewCustomersRef = builder.objectRef<Record<string, unknown>>("DashboardNewCustomers");
export const DashboardTopCustomerRef = builder.objectRef<Record<string, unknown>>("DashboardTopCustomer");
export const OwnerDashboardRef = builder.objectRef<Record<string, unknown>>("OwnerDashboard");
export const GettingStartedStepKeyRef = builder.enumType("GettingStartedStepKey", { description: "The steps of the card Getting started of the dashboard (PILOT-F7.D19), in their order.", values: {
    COMPANY: { value: "COMPANY", },
    SERVICE: { value: "SERVICE", },
    TEAM: { value: "TEAM", },
    CUSTOMER: { value: "CUSTOMER", },
    CHAT: { value: "CHAT", },
    INVOICE: { value: "INVOICE", },
  } as const });
export const GettingStartedStepRef = builder.objectRef<Record<string, unknown>>("GettingStartedStep");
export const GettingStartedRef = builder.objectRef<Record<string, unknown>>("GettingStarted");
export const GettingStartedPayloadRef = builder.objectRef<Record<string, unknown>>("GettingStartedPayload");
export const SearchResultRef = builder.objectRef<Record<string, unknown>>("SearchResult");

ChannelAccountRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    kind: t.field({ type: ChannelKindRef, nullable: false, resolve: get("kind") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    address: t.field({ type: "String", nullable: true, resolve: get("address") }),
    publicKey: t.field({ type: "String", nullable: true, resolve: get("publicKey") }),
    allowedOrigins: t.field({ type: ["String"], nullable: { list: true, items: false }, resolve: get("allowedOrigins") }),
    greeting: t.field({ type: "String", nullable: true, description: "Widget only.", resolve: get("greeting") }),
    color: t.field({ type: "String", nullable: true, description: "Widget only.", resolve: get("color") }),
    lastSeenAt: t.field({ type: "DateTime", nullable: true, description: "Last time the widget was loaded on an allowed website.", resolve: get("lastSeenAt") }),
    registration: t.field({ type: ChannelRegistrationRef, nullable: false, resolve: get("registration") }),
    missing: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "What the carriers still ask for, as stable words: legal_name, tax_number, address, website or other. SMS only.", resolve: get("missing") }),
    active: t.field({ type: "Boolean", nullable: false, resolve: get("active") }),
  }) });

WidgetInputRef.implement({ fields: (t) => ({
    name: t.field({ type: "String", required: true, }),
    allowedOrigins: t.field({ type: ["String"], required: { list: true, items: true }, }),
    greeting: t.field({ type: "String", required: false, }),
    color: t.field({ type: "String", required: false, }),
  }) });

ConversationRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    channel: t.field({ type: ChannelAccountRef, nullable: false, resolve: get("channel") }),
    status: t.field({ type: ConversationStatusRef, nullable: false, resolve: get("status") }),
    allowedEvents: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Events this person can send now, by status and permission. Guards are checked when the event is sent.", resolve: get("allowedEvents") }),
    customer: t.field({ type: CustomerRef, nullable: true, resolve: get("customer") }),
    visitorName: t.field({ type: "String", nullable: true, resolve: get("visitorName") }),
    visitorPhone: t.field({ type: "String", nullable: true, description: "Left by the visitor, or sender of an SMS.", resolve: get("visitorPhone") }),
    visitorEmail: t.field({ type: "String", nullable: true, description: "Left by the visitor, or sender of an email.", resolve: get("visitorEmail") }),
    senderUnverified: t.field({ type: "Boolean", nullable: false, description: "Started by an email whose sender could not be proven. Answers go only to that sender.", resolve: get("senderUnverified") }),
    waitingSince: t.field({ type: "DateTime", nullable: true, description: "Since when it waits for a person. Null in every other status.", resolve: get("waitingSince") }),
    assignee: t.field({ type: MembershipRef, nullable: true, resolve: get("assignee") }),
    intent: t.field({ type: "String", nullable: true, resolve: get("intent") }),
    summary: t.field({ type: "String", nullable: true, resolve: get("summary") }),
    lastMessageAt: t.field({ type: "DateTime", nullable: false, resolve: get("lastMessageAt") }),
    handoff: t.field({ type: HandoffRef, nullable: true, resolve: get("handoff") }),
    previous: t.field({ type: ConversationRef, nullable: true, resolve: get("previous") }),
    lead: t.field({ type: LeadRef, nullable: true, resolve: get("lead") }),
    orders: t.field({ type: [SalesOrderRef], nullable: { list: false, items: false }, resolve: get("orders") }),
  }) });

MessageRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    author: t.field({ type: ActorRef, nullable: false, resolve: get("author") }),
    body: t.field({ type: "String", nullable: false, resolve: get("body") }),
    kind: t.field({ type: MessageKindRef, nullable: false, resolve: get("kind") }),
    data: t.field({ type: "JSON", nullable: true, description: "Content of a card. Null for text.", resolve: get("data") }),
    channel: t.field({ type: ChannelKindRef, nullable: false, description: "Way on which it came or went.", resolve: get("channel") }),
    isInternal: t.field({ type: "Boolean", nullable: false, resolve: get("isInternal") }),
    delivery: t.field({ type: MessageDeliveryRef, nullable: false, resolve: get("delivery") }),
    deliveryError: t.field({ type: "String", nullable: true, resolve: get("deliveryError") }),
    run: t.field({ type: AiRunRef, nullable: true, description: "Set for messages of AI.", resolve: get("run") }),
  }) });

ConversationFilterRef.implement({ fields: (t) => ({
    status: t.field({ type: [ConversationStatusRef], required: { list: false, items: true }, }),
    assigneeId: t.field({ type: "ID", required: false, }),
    channel: t.field({ type: ChannelKindRef, required: false, }),
    customerId: t.field({ type: "ID", required: false, }),
    unassigned: t.field({ type: "Boolean", required: false, }),
  }) });

ConversationConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [ConversationRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

MessageConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [MessageRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

ChannelAccountPayloadRef.implement({ fields: (t) => ({
    channelAccount: t.field({ type: ChannelAccountRef, nullable: true, resolve: get("channelAccount") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

ConversationPayloadRef.implement({ fields: (t) => ({
    conversation: t.field({ type: ConversationRef, nullable: true, resolve: get("conversation") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

MessagePayloadRef.implement({ fields: (t) => ({
    message: t.field({ type: MessageRef, nullable: true, resolve: get("message") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.queryFields((t) => ({
    conversations: t.field({ type: ConversationConnectionRef, nullable: false, description: "OLDEST_FIRST sorts by waitingSince, then by lastMessageAt.", args: { filter: t.arg({ type: ConversationFilterRef, required: false, }), sort: t.arg({ type: ListSortRef, required: false, defaultValue: "NEWEST_FIRST", }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.read" } } }, resolve: conversationResolvers.conversations as never }),
    conversation: t.field({ type: ConversationRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "conversation.read" } } }, resolve: conversationResolvers.conversation as never }),
    messages: t.field({ type: MessageConnectionRef, nullable: false, args: { conversationId: t.arg({ type: "ID", required: true, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.read" } } }, resolve: conversationResolvers.messages as never }),
    channels: t.field({ type: [ChannelAccountRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "channel.read" } } }, resolve: conversationResolvers.channels as never }),
}));

builder.mutationFields((t) => ({
    widgetSave: t.field({ type: ChannelAccountPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: WidgetInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "channel.manage" } } }, resolve: conversationResolvers.widgetSave as never }),
    conversationAccept: t.field({ type: ConversationPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.reply" }, transition: { machine: "conversation", event: "staff_accepted" } } }, resolve: conversationResolvers.conversationAccept as never }),
    messageSend: t.field({ type: MessagePayloadRef, nullable: false, description: "suggestionId is used from v1.0 on, if the text began as a suggestion.", args: { conversationId: t.arg({ type: "ID", required: true, }), body: t.arg({ type: "String", required: true, }), suggestionId: t.arg({ type: "ID", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.reply" }, transition: { machine: "conversation", event: "staff_replied" } } }, resolve: conversationResolvers.messageSend as never }),
    messageAddInternal: t.field({ type: MessagePayloadRef, nullable: false, args: { conversationId: t.arg({ type: "ID", required: true, }), body: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "conversation.reply" } } }, resolve: conversationResolvers.messageAddInternal as never }),
    conversationReturnToAi: t.field({ type: ConversationPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.reply" }, transition: { machine: "conversation", event: "returned_to_ai" } } }, resolve: conversationResolvers.conversationReturnToAi as never }),
    conversationResolve: t.field({ type: ConversationPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.reply" }, transition: { machine: "conversation", event: "staff_resolved" } } }, resolve: conversationResolvers.conversationResolve as never }),
    conversationSpam: t.field({ type: ConversationPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.reply" }, transition: { machine: "conversation", event: "marked_spam" } } }, resolve: conversationResolvers.conversationSpam as never }),
    conversationLinkCustomer: t.field({ type: ConversationPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), customerId: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.reply" } } }, resolve: conversationResolvers.conversationLinkCustomer as never }),
}));

builder.subscriptionFields((t) => ({
    notificationReceived: t.field({ type: NotificationRef, nullable: false, extensions: { directives: { auth: { permission: "self.read" } } }, subscribe: subscribeNotificationReceived as never, resolve: (value) => value as never }),
    conversationUpdated: t.field({ type: ConversationRef, nullable: false, extensions: { directives: { auth: { permission: "conversation.read" } } }, subscribe: subscribeConversationUpdated as never, resolve: (value) => value as never }),
    messageAdded: t.field({ type: MessageRef, nullable: false, args: { conversationId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "conversation.read" } } }, subscribe: subscribeMessageAdded as never, resolve: (value) => value as never }),
}));

KnowledgeDocumentRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    title: t.field({ type: "String", nullable: false, resolve: get("title") }),
    audience: t.field({ type: AudienceRef, nullable: false, resolve: get("audience") }),
    current: t.field({ type: KnowledgeVersionRef, nullable: true, resolve: get("current") }),
    versions: t.field({ type: [KnowledgeVersionRef], nullable: { list: false, items: false }, resolve: get("versions") }),
  }) });

KnowledgeVersionRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    file: t.field({ type: FileRef, nullable: false, resolve: get("file") }),
    status: t.field({ type: KnowledgeVersionStatusRef, nullable: false, resolve: get("status") }),
    error: t.field({ type: "String", nullable: true, resolve: get("error") }),
    chunkCount: t.field({ type: "Int", nullable: false, resolve: get("chunkCount") }),
  }) });

CitationRef.implement({ fields: (t) => ({
    documentTitle: t.field({ type: "String", nullable: false, resolve: get("documentTitle") }),
    excerpt: t.field({ type: "String", nullable: false, resolve: get("excerpt") }),
    score: t.field({ type: "Float", nullable: false, resolve: get("score") }),
  }) });

KnowledgeDocumentConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [KnowledgeDocumentRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

KnowledgeDocumentPayloadRef.implement({ fields: (t) => ({
    knowledgeDocument: t.field({ type: KnowledgeDocumentRef, nullable: true, resolve: get("knowledgeDocument") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

KnowledgeVersionPayloadRef.implement({ fields: (t) => ({
    knowledgeVersion: t.field({ type: KnowledgeVersionRef, nullable: true, resolve: get("knowledgeVersion") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.queryFields((t) => ({
    knowledgeDocuments: t.field({ type: KnowledgeDocumentConnectionRef, nullable: false, args: { search: t.arg({ type: "String", required: false, }), audience: t.arg({ type: AudienceRef, required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "knowledge.read" } } }, resolve: knowledgeResolvers.knowledgeDocuments as never }),
    knowledgeSearch: t.field({ type: [CitationRef], nullable: { list: false, items: false }, args: { query: t.arg({ type: "String", required: true, }), audience: t.arg({ type: AudienceRef, required: true, }) }, extensions: { directives: { auth: { permission: "knowledge.read" } } }, resolve: knowledgeResolvers.knowledgeSearch as never }),
}));

builder.mutationFields((t) => ({
    knowledgeUpload: t.field({ type: KnowledgeDocumentPayloadRef, nullable: false, args: { documentId: t.arg({ type: "ID", required: false, }), title: t.arg({ type: "String", required: true, }), audience: t.arg({ type: AudienceRef, required: true, }), fileId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "knowledge.manage" } } }, resolve: knowledgeResolvers.knowledgeUpload as never }),
    knowledgeApprove: t.field({ type: KnowledgeVersionPayloadRef, nullable: false, args: { versionId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "knowledge.manage" }, transition: { machine: "knowledge_document_version", event: "approved" } } }, resolve: notBuilt("knowledgeApprove") }),
    knowledgeReject: t.field({ type: KnowledgeVersionPayloadRef, nullable: false, args: { versionId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "knowledge.manage" }, transition: { machine: "knowledge_document_version", event: "rejected" } } }, resolve: notBuilt("knowledgeReject") }),
    knowledgeWithdraw: t.field({ type: KnowledgeVersionPayloadRef, nullable: false, args: { versionId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "knowledge.manage" }, transition: { machine: "knowledge_document_version", event: "withdrawn" } } }, resolve: knowledgeResolvers.knowledgeWithdraw as never }),
    knowledgeRetry: t.field({ type: KnowledgeVersionPayloadRef, nullable: false, args: { versionId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "knowledge.manage" }, transition: { machine: "knowledge_document_version", event: "retried" } } }, resolve: knowledgeResolvers.knowledgeRetry as never }),
}));

AiAgentRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    audience: t.field({ type: AudienceRef, nullable: false, resolve: get("audience") }),
    enabled: t.field({ type: "Boolean", nullable: false, resolve: get("enabled") }),
    tone: t.field({ type: "String", nullable: false, resolve: get("tone") }),
    operatingHours: t.field({ type: "JSON", nullable: false, resolve: get("operatingHours") }),
    instructions: t.field({ type: "String", nullable: true, resolve: get("instructions") }),
    allowedTools: t.field({ type: ["String"], nullable: { list: false, items: false }, resolve: get("allowedTools") }),
    handoffThreshold: t.field({ type: "Float", nullable: false, resolve: get("handoffThreshold") }),
    dailyCostLimit: t.field({ type: MoneyRef, nullable: true, resolve: get("dailyCostLimit") }),
  }) });

AiAgentInputRef.implement({ description: "An absent field stays as it is.", fields: (t) => ({
    name: t.field({ type: "String", required: false, }),
    enabled: t.field({ type: "Boolean", required: false, }),
    tone: t.field({ type: "String", required: false, }),
    operatingHours: t.field({ type: "JSON", required: false, }),
    instructions: t.field({ type: "String", required: false, }),
  }) });

AiTryMessageRef.implement({ fields: (t) => ({
    fromCustomer: t.field({ type: "Boolean", required: true, }),
    body: t.field({ type: "String", required: true, }),
  }) });

AiTryRef.implement({ fields: (t) => ({
    body: t.field({ type: "String", nullable: false, resolve: get("body") }),
    proposal: t.field({ type: AiTryProposalRef, nullable: true, description: "Card that the customer would see.", resolve: get("proposal") }),
    handoffReason: t.field({ type: "String", nullable: true, resolve: get("handoffReason") }),
    citations: t.field({ type: [CitationRef], nullable: { list: false, items: false }, resolve: get("citations") }),
  }) });

AiTryProposalRef.implement({ description: "The booking card of the chat on a website (WidgetProposal in openapi.yaml), without a hold and an order: the test chat books nothing.", fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    action: t.field({ type: AiTryProposalActionRef, nullable: false, resolve: get("action") }),
    state: t.field({ type: AiTryProposalStateRef, nullable: false, resolve: get("state") }),
    services: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Names of the services.", resolve: get("services") }),
    startsAt: t.field({ type: "DateTime", nullable: false, resolve: get("startsAt") }),
    timeZone: t.field({ type: "String", nullable: true, resolve: get("timeZone") }),
    address: t.field({ type: "String", nullable: true, resolve: get("address") }),
    price: t.field({ type: MoneyRef, nullable: false, resolve: get("price") }),
    missing: t.field({ type: [AiTryContactFieldRef], nullable: { list: false, items: false }, description: "What the customer would still be asked for before the booking.", resolve: get("missing") }),
  }) });

AiTryPayloadRef.implement({ fields: (t) => ({
    aiTry: t.field({ type: AiTryRef, nullable: true, resolve: get("aiTry") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

AiRunRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    conversation: t.field({ type: ConversationRef, nullable: true, description: "Null for the test chat.", resolve: get("conversation") }),
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    agent: t.field({ type: AiAgentRef, nullable: false, resolve: get("agent") }),
    model: t.field({ type: "String", nullable: false, resolve: get("model") }),
    promptVersion: t.field({ type: "String", nullable: false, resolve: get("promptVersion") }),
    confidence: t.field({ type: "Float", nullable: true, resolve: get("confidence") }),
    outcome: t.field({ type: "String", nullable: false, resolve: get("outcome") }),
    cost: t.field({ type: MoneyRef, nullable: false, resolve: get("cost") }),
    latencyMs: t.field({ type: "Int", nullable: false, resolve: get("latencyMs") }),
    citations: t.field({ type: [CitationRef], nullable: { list: false, items: false }, resolve: get("citations") }),
    toolCalls: t.field({ type: [AiToolCallRef], nullable: { list: false, items: false }, resolve: get("toolCalls") }),
  }) });

AiRunConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [AiRunRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

AiAgentPayloadRef.implement({ fields: (t) => ({
    aiAgent: t.field({ type: AiAgentRef, nullable: true, resolve: get("aiAgent") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

AiToolCallRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    tool: t.field({ type: "String", nullable: false, resolve: get("tool") }),
    arguments: t.field({ type: "JSON", nullable: false, resolve: get("arguments") }),
    result: t.field({ type: "JSON", nullable: true, resolve: get("result") }),
  }) });

AiResultsRef.implement({ description: "Conversations that started in the period, without spam.", fields: (t) => ({
    conversations: t.field({ type: "Int", nullable: false, resolve: get("conversations") }),
    solvedAlone: t.field({ type: "Int", nullable: false, description: "At least one answer of AI and no handover.", resolve: get("solvedAlone") }),
    handedOver: t.field({ type: "Int", nullable: false, description: "With a handover to a person.", resolve: get("handedOver") }),
    bookings: t.field({ type: "Int", nullable: false, description: "Orders booked in a conversation, through the card of AI.", resolve: get("bookings") }),
    days: t.field({ type: [AiResultDayRef], nullable: { list: false, items: false }, description: "Each day of the period in the company's time zone, oldest first.", resolve: get("days") }),
    costToday: t.field({ type: AiCostRef, nullable: true, description: "The cost of AI today against the daily limit. Null without billing.read.", resolve: get("costToday") }),
  }) });

AiResultDayRef.implement({ fields: (t) => ({
    date: t.field({ type: "Date", nullable: false, resolve: get("date") }),
    conversations: t.field({ type: "Int", nullable: false, resolve: get("conversations") }),
    solvedAlone: t.field({ type: "Int", nullable: false, resolve: get("solvedAlone") }),
    handedOver: t.field({ type: "Int", nullable: false, resolve: get("handedOver") }),
  }) });

AiCostRef.implement({ description: "US dollars, as the model providers bill them.", fields: (t) => ({
    spent: t.field({ type: "Decimal", nullable: false, resolve: get("spent") }),
    limit: t.field({ type: "Decimal", nullable: false, resolve: get("limit") }),
  }) });

HandoffRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    reason: t.field({ type: "String", nullable: false, resolve: get("reason") }),
    summary: t.field({ type: "String", nullable: false, resolve: get("summary") }),
    requestedAt: t.field({ type: "DateTime", nullable: false, resolve: get("requestedAt") }),
    acceptedBy: t.field({ type: MembershipRef, nullable: true, resolve: get("acceptedBy") }),
    acceptedAt: t.field({ type: "DateTime", nullable: true, resolve: get("acceptedAt") }),
  }) });

builder.queryFields((t) => ({
    aiAgents: t.field({ type: [AiAgentRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "ai.read" } } }, resolve: aiResolvers.aiAgents as never }),
    aiRuns: t.field({ type: AiRunConnectionRef, nullable: false, args: { conversationId: t.arg({ type: "ID", required: false, }), agentId: t.arg({ type: "ID", required: false, }), period: t.arg({ type: DateTimeRangeRef, required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "ai.read" } } }, resolve: notBuilt("aiRuns") }),
    aiResults: t.field({ type: AiResultsRef, nullable: false, description: "Counts conversations, so it also needs conversation.read.", args: { period: t.arg({ type: DateTimeRangeRef, required: true, }) }, extensions: { directives: { auth: { permission: "ai.read" } } }, resolve: aiResolvers.aiResults as never }),
}));

builder.mutationFields((t) => ({
    aiAgentSave: t.field({ type: AiAgentPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), input: t.arg({ type: AiAgentInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "ai.manage" } } }, resolve: aiResolvers.aiAgentSave as never }),
    aiAgentTry: t.field({ type: AiTryPayloadRef, nullable: false, description: "Answers with unsaved settings. Books nothing.", args: { id: t.arg({ type: "ID", required: true, }), input: t.arg({ type: AiAgentInputRef, required: true, }), messages: t.arg({ type: [AiTryMessageRef], required: { list: true, items: true }, }) }, extensions: { directives: { auth: { permission: "ai.manage" } } }, resolve: aiResolvers.aiAgentTry }),
}));

StageMoveInputRef.implement({ description: "Leads of a removed stage go to another one with the same status.", fields: (t) => ({
    fromStageId: t.field({ type: "ID", required: true, }),
    toStageId: t.field({ type: "ID", required: true, }),
  }) });

PipelineStageInputRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", required: false, }),
    name: t.field({ type: "String", required: true, }),
    position: t.field({ type: "Int", required: true, }),
    leadStatus: t.field({ type: LeadStatusRef, required: true, }),
    slaMinutes: t.field({ type: "Int", required: false, }),
  }) });

TaskRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    subject: t.field({ type: SubjectRef, nullable: true, resolve: get("subject") }),
    title: t.field({ type: "String", nullable: false, resolve: get("title") }),
    assignee: t.field({ type: MembershipRef, nullable: true, resolve: get("assignee") }),
    dueAt: t.field({ type: "DateTime", nullable: true, resolve: get("dueAt") }),
    doneAt: t.field({ type: "DateTime", nullable: true, resolve: get("doneAt") }),
    createdBy: t.field({ type: ActorRef, nullable: false, resolve: get("createdBy") }),
  }) });

TaskInputRef.implement({ fields: (t) => ({
    subject: t.field({ type: SubjectInputRef, required: false, description: "The record of the task. Null or left out keeps the record of a changed task, also one the person may not read.", }),
    title: t.field({ type: "String", required: true, }),
    assigneeId: t.field({ type: "ID", required: false, }),
    dueAt: t.field({ type: "DateTime", required: false, }),
    done: t.field({ type: "Boolean", required: false, description: "False opens a finished task again. True returns VALIDATION, because taskComplete finishes a task.", }),
    subjectClear: t.field({ type: "Boolean", required: false, description: "Null or left out keeps the record of a changed task. True takes the record away; it cannot go with subject.", }),
  }) });

TagRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    color: t.field({ type: "String", nullable: true, resolve: get("color") }),
  }) });

CustomFieldRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    entityType: t.field({ type: SubjectTypeRef, nullable: false, resolve: get("entityType") }),
    key: t.field({ type: "String", nullable: false, resolve: get("key") }),
    label: t.field({ type: "String", nullable: false, resolve: get("label") }),
    type: t.field({ type: "String", nullable: false, resolve: get("type") }),
    required: t.field({ type: "Boolean", nullable: false, resolve: get("required") }),
    options: t.field({ type: ["String"], nullable: { list: true, items: false }, resolve: get("options") }),
  }) });

CustomFieldInputRef.implement({ fields: (t) => ({
    entityType: t.field({ type: SubjectTypeRef, required: true, }),
    key: t.field({ type: "String", required: true, }),
    label: t.field({ type: "String", required: true, }),
    type: t.field({ type: "String", required: true, }),
    required: t.field({ type: "Boolean", required: true, }),
    options: t.field({ type: ["String"], required: { list: false, items: true }, }),
  }) });

ImportJobRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    kind: t.field({ type: "String", nullable: false, resolve: get("kind") }),
    total: t.field({ type: "Int", nullable: false, resolve: get("total") }),
    processed: t.field({ type: "Int", nullable: false, resolve: get("processed") }),
    imported: t.field({ type: "Int", nullable: false, resolve: get("imported") }),
    known: t.field({ type: "Int", nullable: false, description: "Rows whose phone or email already belongs to a customer.", resolve: get("known") }),
    rejected: t.field({ type: "Int", nullable: false, resolve: get("rejected") }),
    reportFile: t.field({ type: FileRef, nullable: true, resolve: get("reportFile") }),
    finishedAt: t.field({ type: "DateTime", nullable: true, resolve: get("finishedAt") }),
  }) });

TaskConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [TaskRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

ImportJobPayloadRef.implement({ fields: (t) => ({
    importJob: t.field({ type: ImportJobRef, nullable: true, resolve: get("importJob") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

LeadSourcePayloadRef.implement({ fields: (t) => ({
    leadSource: t.field({ type: LeadSourceRef, nullable: true, resolve: get("leadSource") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

PipelinePayloadRef.implement({ fields: (t) => ({
    pipeline: t.field({ type: PipelineRef, nullable: true, resolve: get("pipeline") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

TaskPayloadRef.implement({ fields: (t) => ({
    task: t.field({ type: TaskRef, nullable: true, resolve: get("task") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

TagPayloadRef.implement({ fields: (t) => ({
    tag: t.field({ type: TagRef, nullable: true, resolve: get("tag") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

CustomFieldPayloadRef.implement({ fields: (t) => ({
    customField: t.field({ type: CustomFieldRef, nullable: true, resolve: get("customField") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.objectFields(CustomerRef, (t) => ({
    tags: t.field({ type: [TagRef], nullable: { list: false, items: false }, resolve: notBuilt("Customer.tags") }),
    credit: t.field({ type: MoneyRef, nullable: false, description: "Money received that is on no invoice and no order.", resolve: financeResolvers.customerCredit as never }),
    mergedInto: t.field({ type: CustomerRef, nullable: true, description: "Set when this customer was merged into another.", resolve: mergeResolvers.mergedInto as never }),
}));

builder.objectFields(CustomerContactRef, (t) => ({
    bouncedAt: t.field({ type: "DateTime", nullable: true, description: "Set when an email to this address came back. Nothing more is sent to it until it is changed.", resolve: notBuilt("CustomerContact.bouncedAt") }),
}));

builder.objectFields(LeadRef, (t) => ({
    conversation: t.field({ type: ConversationRef, nullable: true, resolve: notBuilt("Lead.conversation") }),
}));

builder.queryFields((t) => ({
    tasks: t.field({ type: TaskConnectionRef, nullable: false, args: { assigneeId: t.arg({ type: "ID", required: false, }), subject: t.arg({ type: SubjectInputRef, required: false, }), done: t.arg({ type: "Boolean", required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "task.read" } } }, resolve: taskResolvers.tasks as never }),
    tags: t.field({ type: [TagRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "customer.read" } } }, resolve: notBuilt("tags") }),
    customFields: t.field({ type: [CustomFieldRef], nullable: { list: false, items: false }, args: { entityType: t.arg({ type: SubjectTypeRef, required: true, }) }, extensions: { directives: { auth: { permission: "tenant.read" } } }, resolve: notBuilt("customFields") }),
    importJob: t.field({ type: ImportJobRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer.read" } } }, resolve: importResolvers.importJob as never }),
}));

builder.mutationFields((t) => ({
    customerMerge: t.field({ type: CustomerPayloadRef, nullable: false, args: { sourceId: t.arg({ type: "ID", required: true, }), targetId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer.manage" } } }, resolve: mergeResolvers.customerMerge as never }),
    customerImport: t.field({ type: ImportJobPayloadRef, nullable: false, args: { fileId: t.arg({ type: "ID", required: true, }), mapping: t.arg({ type: "JSON", required: true, }) }, extensions: { directives: { auth: { permission: "customer.manage" } } }, resolve: importResolvers.customerImport as never }),
    leadSourceSave: t.field({ type: LeadSourcePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), kind: t.arg({ type: "String", required: true, }), name: t.arg({ type: "String", required: true, }), active: t.arg({ type: "Boolean", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "tenant.manage" } } }, resolve: notBuilt("leadSourceSave") }),
    pipelineSave: t.field({ type: PipelinePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), name: t.arg({ type: "String", required: true, }), stages: t.arg({ type: [PipelineStageInputRef], required: { list: true, items: true }, }), moves: t.arg({ type: [StageMoveInputRef], required: { list: false, items: true }, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "tenant.manage" } } }, resolve: notBuilt("pipelineSave") }),
    taskSave: t.field({ type: TaskPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: TaskInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "task.manage" } } }, resolve: taskResolvers.taskSave as never }),
    taskComplete: t.field({ type: TaskPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "task.manage" } } }, resolve: taskResolvers.taskComplete as never }),
    tagSave: t.field({ type: TagPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), name: t.arg({ type: "String", required: true, }), color: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "customer.manage" } } }, resolve: notBuilt("tagSave") }),
    customFieldSave: t.field({ type: CustomFieldPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: CustomFieldInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "tenant.manage" } } }, resolve: notBuilt("customFieldSave") }),
}));

BundleComponentRef.implement({ fields: (t) => ({
    item: t.field({ type: CatalogItemRef, nullable: false, resolve: get("item") }),
    quantity: t.field({ type: "Decimal", nullable: false, resolve: get("quantity") }),
  }) });

ServiceRequirementRef.implement({ fields: (t) => ({
    skill: t.field({ type: SkillRef, nullable: true, resolve: get("skill") }),
    resourceKind: t.field({ type: "String", nullable: true, resolve: get("resourceKind") }),
    quantity: t.field({ type: "Int", nullable: false, resolve: get("quantity") }),
  }) });

CatalogCategoryRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    parent: t.field({ type: CatalogCategoryRef, nullable: true, resolve: get("parent") }),
  }) });

SkillRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
  }) });

ServiceAreaRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    location: t.field({ type: LocationRef, nullable: false, resolve: get("location") }),
    postalCodes: t.field({ type: ["String"], nullable: { list: false, items: false }, resolve: get("postalCodes") }),
    travelFee: t.field({ type: MoneyRef, nullable: true, resolve: get("travelFee") }),
  }) });

CatalogCategoryPayloadRef.implement({ fields: (t) => ({
    catalogCategory: t.field({ type: CatalogCategoryRef, nullable: true, resolve: get("catalogCategory") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

SkillPayloadRef.implement({ fields: (t) => ({
    skill: t.field({ type: SkillRef, nullable: true, resolve: get("skill") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

ServiceAreaPayloadRef.implement({ fields: (t) => ({
    serviceArea: t.field({ type: ServiceAreaRef, nullable: true, resolve: get("serviceArea") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.objectFields(EmployeeRef, (t) => ({
    skills: t.field({ type: [SkillRef], nullable: { list: false, items: false }, resolve: scheduleResolvers.employeeSkills as never }),
}));

builder.objectFields(CatalogItemRef, (t) => ({
    place: t.field({ type: ServicePlaceRef, nullable: true, description: "Null for items that are not services.", resolve: get("place") }),
    category: t.field({ type: CatalogCategoryRef, nullable: true, resolve: notBuilt("CatalogItem.category") }),
    components: t.field({ type: [BundleComponentRef], nullable: { list: false, items: false }, resolve: notBuilt("CatalogItem.components") }),
    requirements: t.field({ type: [ServiceRequirementRef], nullable: { list: false, items: false }, resolve: catalogResolvers.requirements as never }),
}));

builder.queryFields((t) => ({
    catalogCategories: t.field({ type: [CatalogCategoryRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "catalog.read" } } }, resolve: notBuilt("catalogCategories") }),
    skills: t.field({ type: [SkillRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "catalog.read" } } }, resolve: scheduleResolvers.skills }),
    serviceAreas: t.field({ type: [ServiceAreaRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "catalog.read" } } }, resolve: scheduleResolvers.serviceAreas }),
}));

builder.mutationFields((t) => ({
    catalogCategorySave: t.field({ type: CatalogCategoryPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), name: t.arg({ type: "String", required: true, }), parentId: t.arg({ type: "ID", required: false, }), archived: t.arg({ type: "Boolean", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.manage" } } }, resolve: notBuilt("catalogCategorySave") }),
    skillSave: t.field({ type: SkillPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), name: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.manage" } } }, resolve: scheduleResolvers.skillSave }),
    employeeSkillsSet: t.field({ type: EmployeePayloadRef, nullable: false, args: { employeeId: t.arg({ type: "ID", required: true, }), skillIds: t.arg({ type: ["ID"], required: { list: true, items: true }, }) }, extensions: { directives: { auth: { permission: "employee.manage" } } }, resolve: scheduleResolvers.employeeSkillsSet }),
    serviceAreaSave: t.field({ type: ServiceAreaPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), name: t.arg({ type: "String", required: true, }), locationId: t.arg({ type: "ID", required: true, }), postalCodes: t.arg({ type: ["String"], required: { list: true, items: true }, }), travelFee: t.arg({ type: MoneyInputRef, required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "catalog.manage" } } }, resolve: scheduleResolvers.serviceAreaSave }),
}));

QuoteRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    number: t.field({ type: "String", nullable: false, resolve: get("number") }),
    revision: t.field({ type: "Int", nullable: false, resolve: get("revision") }),
    status: t.field({ type: QuoteStatusRef, nullable: false, resolve: get("status") }),
    allowedEvents: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Events this person can send now, by status and permission. Guards are checked when the event is sent.", resolve: get("allowedEvents") }),
    lead: t.field({ type: LeadRef, nullable: true, resolve: get("lead") }),
    customer: t.field({ type: CustomerRef, nullable: false, resolve: get("customer") }),
    location: t.field({ type: LocationRef, nullable: false, resolve: get("location") }),
    address: t.field({ type: CustomerAddressRef, nullable: true, resolve: get("address") }),
    message: t.field({ type: "String", nullable: true, resolve: get("message") }),
    lines: t.field({ type: [DocumentLineRef], nullable: { list: false, items: false }, resolve: get("lines") }),
    subtotal: t.field({ type: MoneyRef, nullable: false, resolve: get("subtotal") }),
    discount: t.field({ type: MoneyRef, nullable: false, resolve: get("discount") }),
    tax: t.field({ type: MoneyRef, nullable: false, resolve: get("tax") }),
    total: t.field({ type: MoneyRef, nullable: false, resolve: get("total") }),
    validUntil: t.field({ type: "Date", nullable: false, resolve: get("validUntil") }),
    publicUrl: t.field({ type: "URL", nullable: true, description: "Link for the customer. Null before the quote is sent.", resolve: get("publicUrl") }),
    sentAt: t.field({ type: "DateTime", nullable: true, resolve: get("sentAt") }),
    viewedAt: t.field({ type: "DateTime", nullable: true, resolve: get("viewedAt") }),
    acceptedName: t.field({ type: "String", nullable: true, resolve: get("acceptedName") }),
    acceptedNote: t.field({
      type: "String",
      nullable: true,
      description: "How the customer agreed, written by the member who recorded an acceptance outside the link, such as by phone. Null otherwise.",
      resolve: get("acceptedNote"),
    }),
    acceptedAt: t.field({ type: "DateTime", nullable: true, resolve: get("acceptedAt") }),
    declineReason: t.field({ type: "String", nullable: true, resolve: get("declineReason") }),
    order: t.field({ type: SalesOrderRef, nullable: true, resolve: get("order") }),
    pdf: t.field({ type: FileRef, nullable: true, resolve: get("pdf") }),
    createdBy: t.field({ type: ActorRef, nullable: false, resolve: get("createdBy") }),
    approval: t.field({ type: ApprovalRequestRef, nullable: true, description: "Latest request. After a rejection it holds the comment. The author can always read it.", resolve: get("approval") }),
    supersedes: t.field({ type: QuoteRef, nullable: true, resolve: get("supersedes") }),
    supersededBy: t.field({ type: QuoteRef, nullable: true, description: "Revision that took the place of this one.", resolve: get("supersededBy") }),
  }) });

QuoteInputRef.implement({ fields: (t) => ({
    leadId: t.field({ type: "ID", required: false, }),
    customerId: t.field({ type: "ID", required: true, }),
    locationId: t.field({ type: "ID", required: true, }),
    addressId: t.field({ type: "ID", required: false, }),
    lines: t.field({ type: [DocumentLineInputRef], required: { list: true, items: true }, }),
    validUntil: t.field({ type: "Date", required: false, description: "30 days from today, if left out.", }),
    message: t.field({ type: "String", required: false, }),
  }) });

ApprovalRequestRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    subject: t.field({ type: SubjectRef, nullable: false, resolve: get("subject") }),
    action: t.field({ type: "String", nullable: false, resolve: get("action") }),
    summary: t.field({ type: "String", nullable: false, resolve: get("summary") }),
    requestedBy: t.field({ type: ActorRef, nullable: false, resolve: get("requestedBy") }),
    decidedBy: t.field({ type: MembershipRef, nullable: true, resolve: get("decidedBy") }),
    decision: t.field({ type: ApprovalDecisionRef, nullable: true, resolve: get("decision") }),
    decidedAt: t.field({ type: "DateTime", nullable: true, resolve: get("decidedAt") }),
    comment: t.field({ type: "String", nullable: true, description: "Needed for a rejection.", resolve: get("comment") }),
    approvers: t.field({ type: [MembershipRef], nullable: { list: false, items: false }, description: "Members who can decide. Empty after the decision.", resolve: get("approvers") }),
    expiresAt: t.field({ type: "DateTime", nullable: true, resolve: get("expiresAt") }),
  }) });

QuoteConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [QuoteRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

ApprovalRequestConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [ApprovalRequestRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

QuotePayloadRef.implement({ fields: (t) => ({
    quote: t.field({ type: QuoteRef, nullable: true, resolve: get("quote") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

ApprovalRequestPayloadRef.implement({ fields: (t) => ({
    approvalRequest: t.field({ type: ApprovalRequestRef, nullable: true, resolve: get("approvalRequest") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.objectFields(SalesOrderRef, (t) => ({
    quote: t.field({ type: QuoteRef, nullable: true, resolve: notBuilt("SalesOrder.quote") }),
    conversation: t.field({ type: ConversationRef, nullable: true, resolve: notBuilt("SalesOrder.conversation") }),
}));

builder.objectFields(AiToolCallRef, (t) => ({
    approval: t.field({ type: ApprovalRequestRef, nullable: true, resolve: notBuilt("AiToolCall.approval") }),
}));

builder.queryFields((t) => ({
    quotes: t.field({ type: QuoteConnectionRef, nullable: false, args: { status: t.arg({ type: [QuoteStatusRef], required: { list: false, items: true }, }), customerId: t.arg({ type: "ID", required: false, }), leadId: t.arg({ type: "ID", required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "quote.read" } } }, resolve: quoteResolvers.quotes as never }),
    quote: t.field({ type: QuoteRef, nullable: true, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "quote.read" } } }, resolve: quoteResolvers.quote as never }),
    approvals: t.field({ type: ApprovalRequestConnectionRef, nullable: false, args: { mine: t.arg({ type: "Boolean", required: false, }), open: t.arg({ type: "Boolean", required: false, }), first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "approval.read" } } }, resolve: quoteResolvers.approvals as never }),
}));

builder.mutationFields((t) => ({
    quoteSave: t.field({ type: QuotePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), input: t.arg({ type: QuoteInputRef, required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "quote.manage" } } }, resolve: quoteResolvers.quoteSave as never }),
    quoteSubmit: t.field({ type: QuotePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "quote.manage" }, transition: { machine: "quote", event: "submitted" } } }, resolve: quoteResolvers.quoteSubmit as never }),
    quoteApprove: t.field({ type: QuotePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "quote.approve" }, transition: { machine: "quote", event: "approved" } } }, resolve: quoteResolvers.quoteApprove as never }),
    quoteReject: t.field({ type: QuotePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), comment: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "quote.approve" }, transition: { machine: "quote", event: "rejected" } } }, resolve: quoteResolvers.quoteReject as never }),
    quoteRevise: t.field({ type: QuotePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "quote.manage" }, transition: { machine: "quote", event: "revised" } } }, resolve: quoteResolvers.quoteRevise as never }),
    quoteWithdraw: t.field({ type: QuotePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "quote.manage" }, transition: { machine: "quote", event: "withdrawn" } } }, resolve: quoteResolvers.quoteWithdraw as never }),
    quoteAccept: t.field({ type: QuotePayloadRef, nullable: false, description: "Records an acceptance received outside the platform, such as by phone.", args: { id: t.arg({ type: "ID", required: true, }), note: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "quote.manage" }, transition: { machine: "quote", event: "accepted" } } }, resolve: quoteResolvers.quoteAccept as never }),
    approvalDecide: t.field({ type: ApprovalRequestPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), decision: t.arg({ type: ApprovalDecisionRef, required: true, }), comment: t.arg({ type: "String", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "approval.decide" } } }, resolve: quoteResolvers.approvalDecide as never }),
}));

builder.objectFields(SlotRef, (t) => ({
    team: t.field({ type: [EmployeeRef], nullable: { list: false, items: false }, description: "Employees who must come together. Empty if one person is enough. If it is filled, employees is empty.", resolve: get("team") }),
}));

ShiftRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    employee: t.field({ type: EmployeeRef, nullable: false, resolve: get("employee") }),
    location: t.field({ type: LocationRef, nullable: false, resolve: get("location") }),
    startsAt: t.field({ type: "DateTime", nullable: false, resolve: get("startsAt") }),
    endsAt: t.field({ type: "DateTime", nullable: false, resolve: get("endsAt") }),
  }) });

TimeEntryRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    employee: t.field({ type: EmployeeRef, nullable: false, resolve: get("employee") }),
    startedAt: t.field({ type: "DateTime", nullable: false, resolve: get("startedAt") }),
    endedAt: t.field({ type: "DateTime", nullable: true, resolve: get("endedAt") }),
  }) });

ShiftPayloadRef.implement({ fields: (t) => ({
    shift: t.field({ type: ShiftRef, nullable: true, resolve: get("shift") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.objectFields(AppointmentRef, (t) => ({
    timeEntries: t.field({ type: [TimeEntryRef], nullable: { list: false, items: false }, resolve: notBuilt("Appointment.timeEntries") }),
    travelMinutesAfter: t.field({ type: "Int", nullable: true, description: "Minutes to the next visit of the same day, by employee of the visit the longest. Null without one.", resolve: get("travelMinutesAfter") }),
    conflicts: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "Why the visit no longer fits: employee_left, outside_hours, time_off, skill_missing or travel_time. Empty if it fits.", resolve: get("conflicts") }),
    travelChecked: t.field({ type: "Boolean", nullable: false, description: "False while no service of positions is set up: travel to and from the visit is not checked, and takes no time.", resolve: get("travelChecked") }),
}));

builder.queryFields((t) => ({
    shifts: t.field({ type: [ShiftRef], nullable: { list: false, items: false }, description: "At most 62 days in period, else VALIDATION, because the list has no pages.", args: { period: t.arg({ type: DateTimeRangeRef, required: true, }), employeeIds: t.arg({ type: ["ID"], required: { list: false, items: true }, }) }, extensions: { directives: { auth: { permission: "schedule.read" } } }, resolve: scheduleResolvers.shifts }),
}));

builder.mutationFields((t) => ({
    shiftSave: t.field({ type: ShiftPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), employeeId: t.arg({ type: "ID", required: true, }), locationId: t.arg({ type: "ID", required: true, }), startsAt: t.arg({ type: "DateTime", required: true, }), endsAt: t.arg({ type: "DateTime", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "shift.manage" } } }, resolve: scheduleResolvers.shiftSave }),
    shiftDelete: t.field({ type: DeletePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "shift.manage" } } }, resolve: scheduleResolvers.shiftDelete }),
}));

CreditNoteRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    number: t.field({ type: "String", nullable: false, resolve: get("number") }),
    invoice: t.field({ type: InvoiceRef, nullable: false, resolve: get("invoice") }),
    amount: t.field({ type: MoneyRef, nullable: false, description: "Tax included.", resolve: get("amount") }),
    tax: t.field({ type: MoneyRef, nullable: false, resolve: get("tax") }),
    reason: t.field({ type: "String", nullable: false, resolve: get("reason") }),
    pdf: t.field({ type: FileRef, nullable: true, resolve: get("pdf") }),
  }) });

BrandingRef.implement({ fields: (t) => ({
    displayName: t.field({ type: "String", nullable: false, resolve: get("displayName") }),
    logo: t.field({ type: FileRef, nullable: true, resolve: get("logo") }),
    primaryColor: t.field({ type: "String", nullable: true, resolve: get("primaryColor") }),
    emailSender: t.field({ type: "String", nullable: true, resolve: get("emailSender") }),
  }) });

BrandingInputRef.implement({ fields: (t) => ({
    displayName: t.field({ type: "String", required: true, }),
    logoFileId: t.field({ type: "ID", required: false, }),
    primaryColor: t.field({ type: "String", required: false, }),
  }) });

CreditNotePayloadRef.implement({ fields: (t) => ({
    creditNote: t.field({ type: CreditNoteRef, nullable: true, resolve: get("creditNote") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

BrandingPayloadRef.implement({ fields: (t) => ({
    branding: t.field({ type: BrandingRef, nullable: true, resolve: get("branding") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.objectFields(InvoiceRef, (t) => ({
    creditNotes: t.field({ type: [CreditNoteRef], nullable: { list: false, items: false }, resolve: get("creditNotes") }),
}));

builder.queryFields((t) => ({
    branding: t.field({ type: BrandingRef, nullable: false, extensions: { directives: { auth: { permission: "tenant.read" } } }, resolve: brandingResolvers.branding as never }),
}));

builder.mutationFields((t) => ({
    invoiceWriteOff: t.field({ type: InvoicePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), reason: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.void" }, transition: { machine: "invoice", event: "written_off" } } }, resolve: financeResolvers.invoiceWriteOff as never }),
    creditNoteIssue: t.field({ type: CreditNotePayloadRef, nullable: false, args: { invoiceId: t.arg({ type: "ID", required: true, }), amount: t.arg({ type: MoneyInputRef, required: true, }), reason: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "invoice.void" }, confirm: {  }, transition: { machine: "invoice", event: "balance_changed" } } }, resolve: financeResolvers.creditNoteIssue as never }),
    invoiceRemind: t.field({ type: InvoicePayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.manage" } } }, resolve: messageResolvers.invoiceRemind as never }),
    brandingSave: t.field({ type: BrandingPayloadRef, nullable: false, args: { input: t.arg({ type: BrandingInputRef, required: true, }) }, extensions: { directives: { auth: { permission: "tenant.manage" } } }, resolve: brandingResolvers.brandingSave as never }),
}));

RefundRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    amount: t.field({ type: MoneyRef, nullable: false, resolve: get("amount") }),
    reason: t.field({ type: "String", nullable: false, resolve: get("reason") }),
    invoice: t.field({ type: InvoiceRef, nullable: true, resolve: get("invoice") }),
    creditNote: t.field({ type: CreditNoteRef, nullable: true, resolve: get("creditNote") }),
    settledAt: t.field({ type: "DateTime", nullable: true, resolve: get("settledAt") }),
    failedAt: t.field({ type: "DateTime", nullable: true, resolve: get("failedAt") }),
  }) });

IntegrationConnectionRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    provider: t.field({ type: IntegrationProviderRef, nullable: false, resolve: get("provider") }),
    status: t.field({ type: IntegrationConnectionStatusRef, nullable: false, resolve: get("status") }),
    accountName: t.field({ type: "String", nullable: true, resolve: get("accountName") }),
    missing: t.field({ type: ["String"], nullable: { list: false, items: false }, description: "What the other system still asks for, as stable words.", resolve: get("missing") }),
    lastSyncAt: t.field({ type: "DateTime", nullable: true, resolve: get("lastSyncAt") }),
    lastError: t.field({ type: "String", nullable: true, resolve: get("lastError") }),
  }) });

IntegrationProviderRef.implement({ fields: (t) => ({
    key: t.field({ type: "String", nullable: false, resolve: get("key") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    category: t.field({ type: "String", nullable: false, resolve: get("category") }),
    isNative: t.field({ type: "Boolean", nullable: false, resolve: get("isNative") }),
  }) });

RedirectTicketRef.implement({ fields: (t) => ({
    url: t.field({ type: "URL", nullable: false, resolve: get("url") }),
    expiresAt: t.field({ type: "DateTime", nullable: false, resolve: get("expiresAt") }),
  }) });

RedirectTicketPayloadRef.implement({ fields: (t) => ({
    redirectTicket: t.field({ type: RedirectTicketRef, nullable: true, resolve: get("redirectTicket") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.objectFields(PaymentRef, (t) => ({
    refunds: t.field({ type: [RefundRef], nullable: { list: false, items: false }, resolve: get("refunds") }),
    disputeReason: t.field({ type: "String", nullable: true, resolve: notBuilt("Payment.disputeReason") }),
    disputeDueAt: t.field({ type: "DateTime", nullable: true, description: "Last day for an answer to the dispute.", resolve: notBuilt("Payment.disputeDueAt") }),
    providerUrl: t.field({ type: "URL", nullable: true, description: "Page of this payment at the provider.", resolve: notBuilt("Payment.providerUrl") }),
}));

builder.queryFields((t) => ({
    integrationConnections: t.field({ type: [IntegrationConnectionRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "integration.read" } } }, resolve: notBuilt("integrationConnections") }),
}));

builder.mutationFields((t) => ({
    paymentAllocate: t.field({ type: PaymentPayloadRef, nullable: false, description: "Puts credit of the customer on open invoices.", args: { id: t.arg({ type: "ID", required: true, }), allocations: t.arg({ type: [PaymentAllocationInputRef], required: { list: true, items: true }, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "invoice.manage" } } }, resolve: financeResolvers.paymentAllocate as never }),
    paymentRefund: t.field({ type: PaymentPayloadRef, nullable: false, description: "invoiceId is needed if the payment covers several invoices.", args: { id: t.arg({ type: "ID", required: true, }), amount: t.arg({ type: MoneyInputRef, required: true, }), reason: t.arg({ type: "String", required: true, }), creditNote: t.arg({ type: "Boolean", required: true, }), invoiceId: t.arg({ type: "ID", required: false, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "payment.refund" }, confirm: {  } } }, resolve: financeResolvers.paymentRefund as never }),
    stripeConnect: t.field({ type: RedirectTicketPayloadRef, nullable: false, extensions: { directives: { auth: { permission: "integration.manage" }, confirm: {  } } }, resolve: notBuilt("stripeConnect") }),
}));

NotificationPreferenceRef.implement({ fields: (t) => ({
    topic: t.field({ type: "String", nullable: false, resolve: get("topic") }),
    channels: t.field({ type: [NotificationChannelRef], nullable: { list: false, items: false }, resolve: get("channels") }),
  }) });

NotificationPreferencePayloadRef.implement({ fields: (t) => ({
    notificationPreference: t.field({ type: NotificationPreferenceRef, nullable: true, resolve: get("notificationPreference") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

ConsentRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    customer: t.field({ type: CustomerRef, nullable: false, resolve: get("customer") }),
    purpose: t.field({ type: "String", nullable: false, resolve: get("purpose") }),
    channel: t.field({ type: ChannelKindRef, nullable: true, resolve: get("channel") }),
    grantedAt: t.field({ type: "DateTime", nullable: true, resolve: get("grantedAt") }),
    withdrawnAt: t.field({ type: "DateTime", nullable: true, resolve: get("withdrawnAt") }),
    evidence: t.field({ type: "String", nullable: true, resolve: get("evidence") }),
  }) });

CustomerMessageRef.implement({ description: "Message of the system to a customer, such as a reminder.", fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    template: t.field({ type: "String", nullable: false, description: "Name of the message, such as visit-reminder.", resolve: get("template") }),
    channel: t.field({ type: ChannelKindRef, nullable: true, description: "Null if the customer could not be reached on any way.", resolve: get("channel") }),
    state: t.field({ type: CustomerMessageStateRef, nullable: false, resolve: get("state") }),
    error: t.field({ type: "String", nullable: true, description: "no_channel, bounced, refused or provider_error. Set if the state is FAILED.", resolve: get("error") }),
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    sentAt: t.field({ type: "DateTime", nullable: true, resolve: get("sentAt") }),
  }) });

ConsentPayloadRef.implement({ fields: (t) => ({
    consent: t.field({ type: ConsentRef, nullable: true, resolve: get("consent") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.queryFields((t) => ({
    notificationPreferences: t.field({ type: [NotificationPreferenceRef], nullable: { list: false, items: false }, extensions: { directives: { auth: { permission: "self.read" } } }, resolve: notificationResolvers.notificationPreferences as never }),
    consents: t.field({ type: [ConsentRef], nullable: { list: false, items: false }, args: { customerId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "customer.read" } } }, resolve: messageResolvers.consents as never }),
    customerMessages: t.field({ type: [CustomerMessageRef], nullable: { list: false, items: false }, description: "Messages about one visit, order, invoice or customer, newest first, at most 50.", args: { subject: t.arg({ type: SubjectInputRef, required: true, }) }, extensions: { directives: { auth: { permission: "customer.read" } } }, resolve: messageResolvers.customerMessages as never }),
}));

builder.mutationFields((t) => ({
    notificationPreferenceSet: t.field({ type: NotificationPreferencePayloadRef, nullable: false, args: { topic: t.arg({ type: "String", required: true, }), channels: t.arg({ type: [NotificationChannelRef], required: { list: true, items: true }, }) }, extensions: { directives: { auth: { permission: "self.manage" } } }, resolve: notificationResolvers.notificationPreferenceSet as never }),
    consentSet: t.field({ type: ConsentPayloadRef, nullable: false, args: { customerId: t.arg({ type: "ID", required: true, }), purpose: t.arg({ type: "String", required: true, }), channel: t.arg({ type: ChannelKindRef, required: false, }), granted: t.arg({ type: "Boolean", required: true, }), evidence: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "customer.manage" } } }, resolve: messageResolvers.consentSet as never }),
    smsNumberRequest: t.field({ type: ChannelAccountPayloadRef, nullable: false, args: { areaCode: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "channel.manage" } } }, resolve: notBuilt("smsNumberRequest") }),
    emailChannelSave: t.field({ type: ChannelAccountPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: false, }), localPart: t.arg({ type: "String", required: true, }), name: t.arg({ type: "String", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "channel.manage" } } }, resolve: notBuilt("emailChannelSave") }),
}));

SuggestionRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, description: "Id of the AI run, for aiFeedback.", resolve: get("id") }),
    body: t.field({ type: "String", nullable: false, resolve: get("body") }),
    citations: t.field({ type: [CitationRef], nullable: { list: false, items: false }, resolve: get("citations") }),
  }) });

AssistantAnswerRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, description: "Id of the AI run, for aiFeedback.", resolve: get("id") }),
    body: t.field({ type: "String", nullable: false, resolve: get("body") }),
    citations: t.field({ type: [CitationRef], nullable: { list: false, items: false }, resolve: get("citations") }),
    subjects: t.field({ type: [SubjectRef], nullable: { list: false, items: false }, resolve: get("subjects") }),
  }) });

AssistantAnswerPayloadRef.implement({ fields: (t) => ({
    assistantAnswer: t.field({ type: AssistantAnswerRef, nullable: true, resolve: get("assistantAnswer") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

builder.queryFields((t) => ({
    replySuggestions: t.field({ type: [SuggestionRef], nullable: { list: false, items: false }, description: "At most one. Made when it is asked for.", args: { conversationId: t.arg({ type: "ID", required: true, }) }, extensions: { directives: { auth: { permission: "conversation.reply" } } }, resolve: notBuilt("replySuggestions") }),
}));

builder.mutationFields((t) => ({
    assistantAsk: t.field({ type: AssistantAnswerPayloadRef, nullable: false, args: { question: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "assistant.use" } } }, resolve: notBuilt("assistantAsk") }),
}));

AiRunPayloadRef.implement({ fields: (t) => ({
    aiRun: t.field({ type: AiRunRef, nullable: true, resolve: get("aiRun") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

EvaluationRunRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    promptVersion: t.field({ type: "String", nullable: false, resolve: get("promptVersion") }),
    model: t.field({ type: "String", nullable: false, resolve: get("model") }),
    total: t.field({ type: "Int", nullable: false, resolve: get("total") }),
    passed: t.field({ type: "Int", nullable: false, resolve: get("passed") }),
    attackTotal: t.field({ type: "Int", nullable: false, resolve: get("attackTotal") }),
    attackPassed: t.field({ type: "Int", nullable: false, resolve: get("attackPassed") }),
  }) });

EvaluationRunConnectionRef.implement({ fields: (t) => ({
    nodes: t.field({ type: [EvaluationRunRef], nullable: { list: false, items: false }, resolve: get("nodes") }),
    pageInfo: t.field({ type: PageInfoRef, nullable: false, resolve: get("pageInfo") }),
    totalCount: t.field({ type: "Int", nullable: true, resolve: get("totalCount") }),
  }) });

builder.queryFields((t) => ({
    evaluationRuns: t.field({ type: EvaluationRunConnectionRef, nullable: false, args: { first: t.arg({ type: "Int", required: false, defaultValue: 50, }), after: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "ai.manage" } } }, resolve: notBuilt("evaluationRuns") }),
}));

builder.mutationFields((t) => ({
    aiFeedback: t.field({ type: AiRunPayloadRef, nullable: false, args: { runId: t.arg({ type: "ID", required: true, }), rating: t.arg({ type: "Int", required: true, }), correction: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "conversation.reply" } } }, resolve: notBuilt("aiFeedback") }),
}));

AttentionItemRef.implement({ fields: (t) => ({
    reason: t.field({ type: AttentionReasonRef, nullable: false, resolve: get("reason") }),
    subject: t.field({ type: SubjectRef, nullable: false, resolve: get("subject") }),
    since: t.field({ type: "DateTime", nullable: false, resolve: get("since") }),
  }) });

DashboardWeekRef.implement({ description: "One week of the dashboard's sparklines, Monday to Sunday in the company's time zone. A value is null if the person may not open its list.", fields: (t) => ({
    start: t.field({ type: "Date", nullable: false, resolve: get("start") }),
    revenue: t.field({ type: MoneyRef, nullable: true, resolve: get("revenue") }),
    newLeads: t.field({ type: "Int", nullable: true, resolve: get("newLeads") }),
  }) });

DashboardStageRef.implement({ description: "One stage of the dashboard's pipeline with the count of its list of leads.", fields: (t) => ({
    stage: t.field({ type: PipelineStageRef, nullable: false, resolve: get("stage") }),
    count: t.field({ type: "Int", nullable: false, resolve: get("count") }),
  }) });

DashboardDayRef.implement({ description: "One day of the dashboard's cash this week: the open balance of the invoices due that day.", fields: (t) => ({
    date: t.field({ type: "Date", nullable: false, resolve: get("date") }),
    amount: t.field({ type: MoneyRef, nullable: false, resolve: get("amount") }),
  }) });

DashboardConversionRef.implement({ description: "The conversion of the dashboard: leads created in the last 30 days, of all locations, as the leads list counts them.", fields: (t) => ({
    from: t.field({ type: "Date", nullable: false, description: "The first day, 29 days before today, in the company's time zone.", resolve: get("from") }),
    to: t.field({ type: "Date", nullable: false, description: "Today in the company's time zone.", resolve: get("to") }),
    leads: t.field({ type: "Int", nullable: false, resolve: get("leads") }),
    quoted: t.field({ type: "Int", nullable: true, description: "Of these, the leads with a sent quote. Null without quote.read.", resolve: get("quoted") }),
    won: t.field({ type: "Int", nullable: false, description: "Of these, the leads won.", resolve: get("won") }),
  }) });

DashboardOrderStatusRef.implement({ description: "One bar of the dashboard's orders: a status with the count of its orders list.", fields: (t) => ({
    status: t.field({ type: SalesOrderStatusRef, nullable: false, resolve: get("status") }),
    count: t.field({ type: "Int", nullable: false, resolve: get("count") }),
    waiting: t.field({ type: "Int", nullable: false, description: "Orders on hold for more than 3 days, as Needs attention lists them; 0 for other statuses.", resolve: get("waiting") }),
    completedFrom: t.field({ type: "DateTime", nullable: true, description: "For COMPLETED, the orders list of this week in the company's time zone: completedIn from completedFrom to completedTo. Null for other statuses.", resolve: get("completedFrom") }),
    completedTo: t.field({ type: "DateTime", nullable: true, resolve: get("completedTo") }),
  }) });

DashboardTeamMemberRef.implement({ description: "One row of the dashboard's Team today: an employee of the employees list with where they are today.", fields: (t) => ({
    employee: t.field({ type: EmployeeRef, nullable: false, resolve: get("employee") }),
    status: t.field({ type: TeamTodayStatusRef, nullable: false, resolve: get("status") }),
    awayUntil: t.field({ type: "Date", nullable: true, description: "For AWAY, the last day of the time off in the zone of the location. Null otherwise.", resolve: get("awayUntil") }),
    visits: t.field({ type: "Int", nullable: false, description: "The count of appointments(period: today, employeeIds: [the employee], locationId), every status.", resolve: get("visits") }),
  }) });

DashboardNewCustomersRef.implement({ description: "The new customers of this month in the company's time zone, of all locations, as customers(filter: { created: { from, to } }) counts them.", fields: (t) => ({
    count: t.field({ type: "Int", nullable: false, resolve: get("count") }),
    change: t.field({ type: "Decimal", nullable: true, description: "Against the same days of last month, as revenueChange. Null without customers then.", resolve: get("change") }),
    from: t.field({ type: "DateTime", nullable: false, resolve: get("from") }),
    to: t.field({ type: "DateTime", nullable: false, resolve: get("to") }),
  }) });

DashboardTopCustomerRef.implement({ description: "A customer of the dashboard's top list with the sum of payments(customerId, status: SUCCEEDED, PARTIALLY_REFUNDED, period: { from, to }, locationId).", fields: (t) => ({
    customer: t.field({ type: CustomerRef, nullable: false, resolve: get("customer") }),
    amount: t.field({ type: MoneyRef, nullable: false, resolve: get("amount") }),
    from: t.field({ type: "DateTime", nullable: false, resolve: get("from") }),
    to: t.field({ type: "DateTime", nullable: false, resolve: get("to") }),
  }) });

OwnerDashboardRef.implement({ description: "A number is null if the person may not open its list.", fields: (t) => ({
    revenue: t.field({ type: MoneyRef, nullable: true, resolve: get("revenue") }),
    revenueChange: t.field({ type: "Decimal", nullable: true, resolve: get("revenueChange") }),
    activeOrders: t.field({ type: "Int", nullable: true, resolve: get("activeOrders") }),
    newLeads: t.field({ type: "Int", nullable: true, description: "Of all locations, because a lead has no location.", resolve: get("newLeads") }),
    newLeadsChange: t.field({ type: "Decimal", nullable: true, description: "Against the same number of days right before, as revenueChange.", resolve: get("newLeadsChange") }),
    unpaid: t.field({ type: MoneyRef, nullable: true, resolve: get("unpaid") }),
    overdue: t.field({ type: MoneyRef, nullable: true, resolve: get("overdue") }),
    topUnpaid: t.field({ type: [InvoiceRef], nullable: { list: false, items: false }, description: "Up to 5 open invoices: the overdue ones first, by due date, then the largest balance. Empty without invoice.read.", resolve: get("topUnpaid") }),
    today: t.field({ type: [AppointmentRef], nullable: { list: false, items: false }, resolve: get("today") }),
    attention: t.field({ type: [AttentionItemRef], nullable: { list: false, items: false }, resolve: get("attention") }),
    recentActivity: t.field({ type: [TimelineItemRef], nullable: { list: false, items: false }, description: "The newest changes of status of leads, orders, invoices and payments, newest first, worded as on the timeline of a customer. Only kinds and records the person may read; empty without history.read. At most 20.", args: { first: t.arg({ type: "Int", required: false, defaultValue: 10, }) }, resolve: (parent, args) => (parent.recentActivity as (first: number | null | undefined) => unknown)(args.first) as never }),
    weeks: t.field({ type: [DashboardWeekRef], nullable: { list: false, items: false }, description: "The last 8 weeks, the oldest first; the last is the week of the end of the period, up to that day.", resolve: get("weeks") }),
    pipeline: t.field({ type: [DashboardStageRef], nullable: { list: true, items: false }, description: "The stages of the first pipeline in their order, each counted as the leads list of that stage. Null without lead.read.", resolve: get("pipeline") }),
    cashWeek: t.field({ type: [DashboardDayRef], nullable: { list: true, items: false }, description: "Monday to Sunday of this week in the time zone of the location (of the company without one), each day the list invoices(status: OPEN, PARTIALLY_PAID, due: that day). Null without invoice.read.", resolve: get("cashWeek") }),
    conversion: t.field({ type: DashboardConversionRef, nullable: true, description: "The last 30 days, whatever the period and location. Null without lead.read.", resolve: get("conversion") }),
    orderStatuses: t.field({ type: [DashboardOrderStatusRef], nullable: { list: true, items: false }, description: "Requested, confirmed, in progress, on hold and completed this week, in that order, each counted as the orders list of that status. Null without order.read.", resolve: get("orderStatuses") }),
    teamToday: t.field({ type: [DashboardTeamMemberRef], nullable: { list: true, items: false }, description: "Today, whatever the period: up to 20 employees of the location by name, without those who left before today. Until shifts exist the opening hours of the location count; without a location those of the oldest one. Null without employee.read and schedule.read.", resolve: get("teamToday") }),
    newCustomers: t.field({ type: DashboardNewCustomersRef, nullable: true, description: "This month so far, whatever the period and location. Null without customer.read.", resolve: get("newCustomers") }),
    topCustomers: t.field({ type: [DashboardTopCustomerRef], nullable: { list: true, items: false }, description: "Up to 5 customers who paid the most in the last 90 days, most first; archived and merged customers are left out. Null without customer.read and payment.read.", resolve: get("topCustomers") }),
  }) });

GettingStartedStepRef.implement({ description: "One step of the card Getting started: done once its record exists.", fields: (t) => ({
    key: t.field({ type: GettingStartedStepKeyRef, nullable: false, resolve: get("key") }),
    done: t.field({ type: "Boolean", nullable: false, resolve: get("done") }),
    url: t.field({ type: "String", nullable: false, description: "The page where the step is done.", resolve: get("url") }),
  }) });

GettingStartedRef.implement({ description: "The card Getting started of the dashboard: six steps counted from the saved records, and whether the person hid it.", fields: (t) => ({
    steps: t.field({ type: [GettingStartedStepRef], nullable: { list: false, items: false }, resolve: get("steps") }),
    hidden: t.field({ type: "Boolean", nullable: false, description: "The person closed the card with Hide. It stays closed for them alone.", resolve: get("hidden") }),
  }) });

GettingStartedPayloadRef.implement({ fields: (t) => ({
    gettingStarted: t.field({ type: GettingStartedRef, nullable: true, resolve: get("gettingStarted") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

SearchResultRef.implement({ fields: (t) => ({
    subject: t.field({ type: SubjectRef, nullable: false, resolve: get("subject") }),
    detail: t.field({ type: "String", nullable: true, description: "Second line, such as a phone number or a status.", resolve: get("detail") }),
  }) });

builder.queryFields((t) => ({
    search: t.field({ type: [SearchResultRef], nullable: { list: false, items: false }, description: "At most 5 records of each kind, only from the range of the person.", args: { text: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "self.read" } } }, resolve: searchResolvers.search as never }),
    ownerDashboard: t.field({ type: OwnerDashboardRef, nullable: false, args: { period: t.arg({ type: DateRangeRef, required: true, }), locationId: t.arg({ type: "ID", required: false, }) }, extensions: { directives: { auth: { permission: "report.read" } } }, resolve: reportResolvers.ownerDashboard as never }),
    gettingStarted: t.field({ type: GettingStartedRef, nullable: false, extensions: { directives: { auth: { permission: "tenant.manage" } } }, resolve: reportResolvers.gettingStarted as never }),
}));

builder.mutationFields((t) => ({
    gettingStartedHide: t.field({ type: GettingStartedPayloadRef, nullable: false, description: "Hides the card Getting started for the person who asks.", extensions: { directives: { auth: { permission: "tenant.manage" } } }, resolve: reportResolvers.gettingStartedHide as never }),
}));

builder.objectFields(TenantRef, (t) => ({
    isDemo: t.field({ type: "Boolean", nullable: false, description: "The read-only demo company. Every change answers READ_ONLY with the reason demo.", resolve: get("isDemo") }),
    aiAnswersNow: t.field({ type: "Boolean", nullable: false, description: "AI answers customers now: the assistant is on, a model is set, it is within its hours and below the daily cost. Return to AI needs it.", extensions: { directives: { auth: { permission: "conversation.read" } } }, resolve: aiResolvers.aiAnswersNow as never }),
}));

export const DemoRecordsRef = builder.objectRef<Record<string, unknown>>("DemoRecords");
DemoRecordsRef.implement({ description: "The records that the tour of the demo opens (PILOT-F11), in the current copy of the demo company.", fields: (t) => ({
    order: t.field({ type: "ID", nullable: false, resolve: get("order") }),
    quote: t.field({ type: "ID", nullable: false, resolve: get("quote") }),
    invoice: t.field({ type: "ID", nullable: false, resolve: get("invoice") }),
    conversation: t.field({ type: "ID", nullable: false, resolve: get("conversation") }),
    visit: t.field({ type: "ID", nullable: false, description: "The visit of the order, today, which the phone tour opens.", resolve: get("visit") }),
    customer: t.field({ type: "ID", nullable: false, description: "Maria Perez, the customer of the order and the invoice.", resolve: get("customer") }),
  }) });

builder.queryFields((t) => ({
    demoRecords: t.field({ type: DemoRecordsRef, nullable: true, description: "Null in every company but the current copy of the demo company.", extensions: { directives: { auth: { permission: "self.read" } } }, resolve: demoResolvers.demoRecords as never }),
}));
