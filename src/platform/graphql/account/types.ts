// Types and operations of docs/api/graphql/account.graphql.
// Operations that are not built answer NOT_IMPLEMENTED. A story replaces notBuilt with its resolver.
// `npm run check` fails if this schema and the files in docs/api/graphql differ.
import { builder } from "./builder";
import { get, notBuilt, typeName } from "../resolvers";
import { identityResolvers } from "@/modules/identity/graphql";
import { invitationResolvers } from "@/modules/team";

export const NodeRef = builder.interfaceRef<Record<string, unknown>>("Node");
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
export const AccountRef = builder.objectRef<Record<string, unknown>>("Account");
export const MembershipStatusRef = builder.enumType("MembershipStatus", { values: {
    INVITED: { value: "INVITED", },
    ACTIVE: { value: "ACTIVE", },
    REMOVED: { value: "REMOVED", },
    SUSPENDED: { value: "SUSPENDED", },
  } as const });
export const AccountMembershipRef = builder.objectRef<Record<string, unknown>>("AccountMembership");
export const SessionRef = builder.objectRef<Record<string, unknown>>("Session");
export const InvitationRef = builder.objectRef<Record<string, unknown>>("Invitation");
export const AccountMembershipPayloadRef = builder.objectRef<Record<string, unknown>>("AccountMembershipPayload");
export const AccountPayloadRef = builder.objectRef<Record<string, unknown>>("AccountPayload");
export const WorkspaceRef = builder.objectRef<Record<string, unknown>>("Workspace");
export const WorkspaceInputRef = builder.inputRef<Record<string, unknown>>("WorkspaceInput");
export const AddressInputRef = builder.inputRef<Record<string, unknown>>("AddressInput");
export const WorkspacePayloadRef = builder.objectRef<Record<string, unknown>>("WorkspacePayload");
export const FactorKindRef = builder.enumType("FactorKind", { values: {
    TOTP: { value: "TOTP", },
    PASSKEY: { value: "PASSKEY", },
    RECOVERY_CODE: { value: "RECOVERY_CODE", },
  } as const });
export const FactorRef = builder.objectRef<Record<string, unknown>>("Factor");
export const PasskeySetupRef = builder.objectRef<Record<string, unknown>>("PasskeySetup");
export const RecoveryCodesRef = builder.objectRef<Record<string, unknown>>("RecoveryCodes");
export const MfaSetupRef = builder.objectRef<Record<string, unknown>>("MfaSetup");
export const MfaSetupPayloadRef = builder.objectRef<Record<string, unknown>>("MfaSetupPayload");
export const RecoveryCodesPayloadRef = builder.objectRef<Record<string, unknown>>("RecoveryCodesPayload");
export const PasskeySetupPayloadRef = builder.objectRef<Record<string, unknown>>("PasskeySetupPayload");
export const LegalDocumentRef = builder.enumType("LegalDocument", { values: {
    TERMS: { value: "TERMS", },
    PRIVACY: { value: "PRIVACY", },
    DPA: { value: "DPA", },
  } as const });
export const TermsDueRef = builder.objectRef<Record<string, unknown>>("TermsDue");

NodeRef.implement({ resolveType: typeName, fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
  }) });

UserErrorRef.implement({ fields: (t) => ({
    code: t.field({ type: ErrorCodeRef, nullable: false, resolve: get("code") }),
    reason: t.field({ type: "String", nullable: true, description: "Exact reason in stable form, such as time_taken. Pages take the text for it from the message files.", resolve: get("reason") }),
    message: t.field({ type: "String", nullable: false, resolve: get("message") }),
    field: t.field({ type: ["String"], nullable: { list: true, items: false }, resolve: get("field") }),
    details: t.field({ type: "JSON", nullable: true, description: "Values for the text of the reason, such as the minutes of travel_time. Null if the reason has none.", resolve: get("details") }),
  }) });

builder.queryType({ fields: (t) => ({
    account: t.field({ type: AccountRef, nullable: false, extensions: { directives: { auth: { permission: "account" } } }, resolve: identityResolvers.account }),
    invitation: t.field({ type: InvitationRef, nullable: true, args: { token: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "public" } } }, resolve: invitationResolvers.invitation }),
    slugAvailable: t.field({ type: "Boolean", nullable: false, args: { slug: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "account" } } }, resolve: identityResolvers.slugAvailable }),
  }) });

builder.mutationType({ fields: (t) => ({
    invitationAccept: t.field({ type: AccountMembershipPayloadRef, nullable: false, args: { token: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "account" }, transition: { machine: "membership", event: "invitation_accepted" } } }, resolve: invitationResolvers.invitationAccept }),
    accountSave: t.field({ type: AccountPayloadRef, nullable: false, args: { fullName: t.arg({ type: "String", required: true, }), phone: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "account" } } }, resolve: identityResolvers.accountSave }),
    passwordChange: t.field({ type: AccountPayloadRef, nullable: false, args: { current: t.arg({ type: "String", required: false, }), new: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "account" }, confirm: {} } }, resolve: identityResolvers.passwordChange }),
    emailChange: t.field({ type: AccountPayloadRef, nullable: false, args: { newEmail: t.arg({ type: "String", required: true, }), current: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "account" }, confirm: {} } }, resolve: identityResolvers.emailChange }),
    providerUnlink: t.field({ type: AccountPayloadRef, nullable: false, args: { provider: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "account" } } }, resolve: notBuilt("providerUnlink") }),
    sessionsEndOthers: t.field({ type: AccountPayloadRef, nullable: false, extensions: { directives: { auth: { permission: "account" } } }, resolve: identityResolvers.sessionsEndOthers }),
    sessionEnd: t.field({ type: AccountPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "account" } } }, resolve: identityResolvers.sessionEnd }),
    workspaceCreate: t.field({ type: WorkspacePayloadRef, nullable: false, args: { input: t.arg({ type: WorkspaceInputRef, required: true, }) }, extensions: { directives: { auth: { permission: "account" } } }, resolve: identityResolvers.workspaceCreate }),
    mfaSetupStart: t.field({ type: MfaSetupPayloadRef, nullable: false, extensions: { directives: { auth: { permission: "account" }, confirm: {} } }, resolve: notBuilt("mfaSetupStart") }),
    mfaSetupConfirm: t.field({ type: RecoveryCodesPayloadRef, nullable: false, args: { code: t.arg({ type: "String", required: true, }) }, extensions: { directives: { auth: { permission: "account" } } }, resolve: notBuilt("mfaSetupConfirm") }),
    passkeyAddStart: t.field({ type: PasskeySetupPayloadRef, nullable: false, extensions: { directives: { auth: { permission: "account" }, confirm: {} } }, resolve: notBuilt("passkeyAddStart") }),
    passkeyAddFinish: t.field({ type: AccountPayloadRef, nullable: false, args: { name: t.arg({ type: "String", required: true, }), response: t.arg({ type: "JSON", required: true, }) }, extensions: { directives: { auth: { permission: "account" } } }, resolve: notBuilt("passkeyAddFinish") }),
    factorRemove: t.field({ type: AccountPayloadRef, nullable: false, args: { id: t.arg({ type: "ID", required: true, }), version: t.arg({ type: "Int", required: false, }) }, extensions: { directives: { auth: { permission: "account" }, confirm: {} } }, resolve: notBuilt("factorRemove") }),
    termsAccept: t.field({ type: AccountPayloadRef, nullable: false, args: { document: t.arg({ type: LegalDocumentRef, required: true, }), documentVersion: t.arg({ type: "String", required: true, }), tenantSlug: t.arg({ type: "String", required: false, }) }, extensions: { directives: { auth: { permission: "account" } } }, resolve: notBuilt("termsAccept") }),
    recoveryCodesRenew: t.field({ type: RecoveryCodesPayloadRef, nullable: false, description: "Also makes the first codes after a first passkey.", extensions: { directives: { auth: { permission: "account" }, confirm: {} } }, resolve: notBuilt("recoveryCodesRenew") }),
  }) });

AccountRef.implement({ interfaces: [NodeRef], fields: (t) => ({
    createdAt: t.field({ type: "DateTime", nullable: false, resolve: get("createdAt") }),
    updatedAt: t.field({ type: "DateTime", nullable: false, resolve: get("updatedAt") }),
    version: t.field({ type: "Int", nullable: false, resolve: get("version") }),
    email: t.field({ type: "String", nullable: false, resolve: get("email") }),
    fullName: t.field({ type: "String", nullable: false, resolve: get("fullName") }),
    emailVerified: t.field({ type: "Boolean", nullable: false, resolve: get("emailVerified") }),
    hasPassword: t.field({ type: "Boolean", nullable: false, resolve: get("hasPassword") }),
    linkedProviders: t.field({ type: ["String"], nullable: { list: false, items: false }, resolve: get("linkedProviders") }),
    memberships: t.field({ type: [AccountMembershipRef], nullable: { list: false, items: false }, resolve: get("memberships") }),
    sessions: t.field({ type: [SessionRef], nullable: { list: false, items: false }, resolve: get("sessions") }),
    isDemo: t.field({ type: "Boolean", nullable: false, description: "A login of the demo. Every change answers READ_ONLY with the reason demo.", resolve: notBuilt("Account.isDemo") }),
    mfaEnabled: t.field({ type: "Boolean", nullable: false, resolve: get("mfaEnabled") }),
    mfaRequired: t.field({ type: "Boolean", nullable: false, description: "True if the login is owner or admin in a company.", resolve: get("mfaRequired") }),
    factors: t.field({ type: [FactorRef], nullable: { list: false, items: false }, resolve: get("factors") }),
    recoveryCodesLeft: t.field({ type: "Int", nullable: false, resolve: get("recoveryCodesLeft") }),
    termsDue: t.field({ type: [TermsDueRef], nullable: { list: false, items: false }, description: "Documents that must be accepted before the pages open.", resolve: get("termsDue") }),
  }) });

AccountMembershipRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    tenantSlug: t.field({ type: "String", nullable: false, resolve: get("tenantSlug") }),
    tenantName: t.field({ type: "String", nullable: false, resolve: get("tenantName") }),
    roleName: t.field({ type: "String", nullable: false, resolve: get("roleName") }),
    status: t.field({ type: MembershipStatusRef, nullable: false, resolve: get("status") }),
  }) });

SessionRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    device: t.field({ type: "String", nullable: false, resolve: get("device") }),
    lastSeenAt: t.field({ type: "DateTime", nullable: false, resolve: get("lastSeenAt") }),
    current: t.field({ type: "Boolean", nullable: false, resolve: get("current") }),
  }) });

InvitationRef.implement({ fields: (t) => ({
    tenantName: t.field({ type: "String", nullable: false, resolve: get("tenantName") }),
    roleName: t.field({ type: "String", nullable: false, resolve: get("roleName") }),
    email: t.field({ type: "String", nullable: false, resolve: get("email") }),
    expiresAt: t.field({ type: "DateTime", nullable: false, resolve: get("expiresAt") }),
  }) });

AccountMembershipPayloadRef.implement({ fields: (t) => ({
    accountMembership: t.field({ type: AccountMembershipRef, nullable: true, resolve: get("accountMembership") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

AccountPayloadRef.implement({ fields: (t) => ({
    account: t.field({ type: AccountRef, nullable: true, resolve: get("account") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

WorkspaceRef.implement({ fields: (t) => ({
    slug: t.field({ type: "String", nullable: false, resolve: get("slug") }),
    name: t.field({ type: "String", nullable: false, resolve: get("name") }),
    url: t.field({ type: "URL", nullable: false, resolve: get("url") }),
  }) });

WorkspaceInputRef.implement({ fields: (t) => ({
    legalName: t.field({ type: "String", required: true, }),
    slug: t.field({ type: "String", required: true, }),
    industry: t.field({ type: "String", required: true, }),
    country: t.field({ type: "String", required: true, }),
    timeZone: t.field({ type: "String", required: true, }),
    currency: t.field({ type: "String", required: true, }),
    acceptedTermsVersion: t.field({ type: "String", required: true, }),
    invitationCode: t.field({ type: "String", required: false, }),
    address: t.field({ type: AddressInputRef, required: true, description: "The address of the first location. Its country is the country of the company." }),
    phone: t.field({ type: "String", required: false, description: "The phone of the company for its customers. Optional." }),
    email: t.field({ type: "String", required: false, description: "The email of the company for its customers. Optional." }),
  }) });

AddressInputRef.implement({ fields: (t) => ({
    line1: t.field({ type: "String", required: true, }),
    line2: t.field({ type: "String", required: false, }),
    city: t.field({ type: "String", required: true, }),
    region: t.field({ type: "String", required: true, }),
    postalCode: t.field({ type: "String", required: true, }),
    country: t.field({ type: "String", required: true, }),
  }) });

WorkspacePayloadRef.implement({ fields: (t) => ({
    workspace: t.field({ type: WorkspaceRef, nullable: true, resolve: get("workspace") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

FactorRef.implement({ fields: (t) => ({
    id: t.field({ type: "ID", nullable: false, resolve: get("id") }),
    kind: t.field({ type: FactorKindRef, nullable: false, resolve: get("kind") }),
    name: t.field({ type: "String", nullable: true, resolve: get("name") }),
    confirmedAt: t.field({ type: "DateTime", nullable: true, resolve: get("confirmedAt") }),
    lastUsedAt: t.field({ type: "DateTime", nullable: true, resolve: get("lastUsedAt") }),
  }) });

PasskeySetupRef.implement({ fields: (t) => ({
    challenge: t.field({ type: "JSON", nullable: false, resolve: get("challenge") }),
    expiresAt: t.field({ type: "DateTime", nullable: false, resolve: get("expiresAt") }),
  }) });

RecoveryCodesRef.implement({ fields: (t) => ({
    codes: t.field({ type: ["String"], nullable: { list: false, items: false }, resolve: get("codes") }),
  }) });

MfaSetupRef.implement({ fields: (t) => ({
    secretUri: t.field({ type: "String", nullable: false, resolve: get("secretUri") }),
  }) });

MfaSetupPayloadRef.implement({ fields: (t) => ({
    mfaSetup: t.field({ type: MfaSetupRef, nullable: true, resolve: get("mfaSetup") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

RecoveryCodesPayloadRef.implement({ fields: (t) => ({
    recoveryCodes: t.field({ type: RecoveryCodesRef, nullable: true, resolve: get("recoveryCodes") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

PasskeySetupPayloadRef.implement({ fields: (t) => ({
    passkeySetup: t.field({ type: PasskeySetupRef, nullable: true, resolve: get("passkeySetup") }),
    errors: t.field({ type: [UserErrorRef], nullable: { list: false, items: false }, resolve: get("errors") }),
  }) });

TermsDueRef.implement({ fields: (t) => ({
    document: t.field({ type: LegalDocumentRef, nullable: false, resolve: get("document") }),
    documentVersion: t.field({ type: "String", nullable: false, resolve: get("documentVersion") }),
    summary: t.field({ type: "String", nullable: false, description: "What changed, in plain words.", resolve: get("summary") }),
    url: t.field({ type: "URL", nullable: false, resolve: get("url") }),
    tenantSlug: t.field({ type: "String", nullable: true, description: "Set if an owner accepts it for this company.", resolve: get("tenantSlug") }),
  }) });
