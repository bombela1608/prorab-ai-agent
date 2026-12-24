// The switches of Settings → Channels, Customer messages: whether customers get emails and texts at all. The keys are
// the company settings of PILOT-B5 (`receipts.send`, #656) and PILOT-B8 (`messages.send`, #667). Both are off by
// default, and stay off until the owner agrees that real customers get them.

/** The settings, by the kind of switch. */
export const CUSTOMER_MESSAGE_SETTINGS = { messages: "messages.send", receipts: "receipts.send" } as const;

export type CustomerMessageKind = keyof typeof CUSTOMER_MESSAGE_SETTINGS;
export const CUSTOMER_MESSAGE_KINDS = Object.keys(CUSTOMER_MESSAGE_SETTINGS) as CustomerMessageKind[];

/**
 * Only the owner decides that real customers get messages: the permission that only the role Owner has, with closing
 * the company. `tenant.manage`, which admins have too, is not enough.
 */
export const CUSTOMER_MESSAGES_PERMISSION = "tenant.close";

/** True for the keys of these switches, which only the owner may change. */
export function isCustomerMessageSetting(key: string): boolean {
  return (Object.values(CUSTOMER_MESSAGE_SETTINGS) as string[]).includes(key);
}

/**
 * Each switch that the server knows, with whether it is on. The server lists every setting it has, so a key that is
 * missing is not built on this server yet, and its switch is left out. Anything but `true` counts as off, the default.
 */
export function customerMessagesOf(settings: readonly { key: string; value: unknown }[]): { kind: CustomerMessageKind; on: boolean }[] {
  return CUSTOMER_MESSAGE_KINDS.flatMap((kind) => {
    const setting = settings.find((entry) => entry.key === CUSTOMER_MESSAGE_SETTINGS[kind]);
    return setting ? [{ kind, on: setting.value === true }] : [];
  });
}
