// Addresses of the members page of MVP-F4. The employees page links to the invitation of an employee.

/** URL parameter that opens the invitation: `new`, or the id of the employee to invite. */
export const INVITE_PARAM = "invite";

/** The value of INVITE_PARAM for an invitation without a chosen employee. */
export const NEW_INVITATION = "new";

/** The members page of a company, with the invitation of an employee open. */
export const inviteHref = (slug: string, employeeId: string = NEW_INVITATION) => `/t/${encodeURIComponent(slug)}/team/members?${INVITE_PARAM}=${encodeURIComponent(employeeId)}`;
