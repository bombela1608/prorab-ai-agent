import { beforeEach, describe, expect, it } from "vitest";
import { TERMS_VERSION } from "@/app/terms/version";
import { SIGN_IN_ATTEMPTS } from "@/modules/identity/rules";
import {
  authState,
  changeEmail,
  changePassword,
  createWorkspace,
  loginByEmail,
  MOCK_PASSWORD,
  mockForgotPassword,
  mockResetPassword,
  mockSignIn,
  mockSignUp,
  mockVerifyEmail,
  resetMockAuth,
  startSession,
} from "./auth";
import { MOCK_ACCOUNT, newCompanyRecords } from "./fixtures";

const PASSWORD = "a long enough password";
const DEVICE = "Chrome, Mac";

function signUp(email = "anna@company.example", password = PASSWORD, fullName = "Anna Lopez") {
  return mockSignUp({ email, password, full_name: fullName, terms_version: TERMS_VERSION });
}

/** The token of the newest link sent to an address. */
function lastLink(to: string): string {
  const mail = authState().mailbox.find((entry) => entry.to === to && entry.link);
  if (!mail?.link) throw new Error(`No link was sent to ${to}.`);
  return mail.link.split("/").at(-1)!;
}

const ADDRESS = { line1: "12 Main St", line2: "", city: "Chicago", region: "IL", postalCode: "60601", country: "US" };
const workspace = { legalName: "Bright Home", slug: "bright-home", industry: "other", country: "US", timeZone: "America/Chicago", currency: "USD", acceptedTermsVersion: TERMS_VERSION, address: ADDRESS };

beforeEach(() => {
  resetMockAuth();
  delete process.env.SIGN_UP_CODE;
});

describe("mock sign-in", () => {
  it("signs up, confirms the email with its link and signs in", () => {
    expect(signUp()).toMatchObject({ status: 201, body: { status: "email_unverified" } });
    expect(mockSignIn({ email: "anna@company.example", password: PASSWORD }, DEVICE)).toMatchObject({ status: 200, body: { status: "email_unverified" } });
    const token = lastLink("anna@company.example");
    expect(mockVerifyEmail({ token }, DEVICE)).toMatchObject({ status: 400, errors: [{ field: "password", reason: "required" }] });
    const confirmed = mockVerifyEmail({ token, password: PASSWORD }, DEVICE);
    expect(confirmed).toMatchObject({ status: 200, body: { status: "signed_in" } });
    expect(mockSignIn({ email: "Anna@Company.example", password: PASSWORD }, DEVICE)).toMatchObject({ body: { status: "signed_in" } });
  });

  it("uses a link once", () => {
    signUp();
    const token = lastLink("anna@company.example");
    mockVerifyEmail({ token, password: PASSWORD }, DEVICE);
    expect(mockVerifyEmail({ token, password: PASSWORD }, DEVICE)).toMatchObject({ status: 400, reason: "link_invalid" });
  });

  it("answers sign-up with a known email like a new one, and tells the owner", () => {
    expect(signUp(MOCK_ACCOUNT.email)).toMatchObject({ status: 201, body: { status: "email_unverified" } });
    expect(authState().mailbox[0]).toMatchObject({ to: MOCK_ACCOUNT.email, kind: "already-registered", link: null });
  });

  it("gives an unconfirmed email to the person who confirms it with the password of their sign-up", () => {
    signUp("shared@company.example", "first person password", "First");
    const firstLink = lastLink("shared@company.example");
    signUp("shared@company.example", "second person password", "Second");
    expect(mockVerifyEmail({ token: firstLink, password: "first person password" }, DEVICE)).toMatchObject({ reason: "link_invalid" });
    // The newest link belongs to the second sign-up: the first person's password does not confirm it.
    const newest = lastLink("shared@company.example");
    expect(mockVerifyEmail({ token: newest, password: "first person password" }, DEVICE)).toMatchObject({ errors: [{ field: "password", reason: "wrong_password" }] });
    expect(mockSignIn({ email: "shared@company.example", password: "second person password" }, DEVICE)).toMatchObject({ reason: "wrong_sign_in" });
    mockVerifyEmail({ token: newest, password: "second person password" }, DEVICE);
    expect(mockSignIn({ email: "shared@company.example", password: "first person password" }, DEVICE)).toMatchObject({ reason: "wrong_sign_in" });
    expect(loginByEmail("shared@company.example")).toMatchObject({ fullName: "Second", verified: true });
  });

  it("refuses a short password and old terms at their fields", () => {
    expect(mockSignUp({ email: "x@company.example", password: "short", full_name: "X", terms_version: "1999" })).toMatchObject({
      status: 400,
      errors: [{ field: "password", reason: "password_short" }, { field: "terms_version", reason: "terms_old" }],
    });
  });

  it("answers a wrong password and an unknown email in the same way, and waits after too many", () => {
    const unknown = mockSignIn({ email: "nobody@company.example", password: PASSWORD }, DEVICE);
    const wrong = mockSignIn({ email: MOCK_ACCOUNT.email, password: "wrong password!" }, DEVICE);
    expect(unknown).toEqual(wrong);
    for (let attempt = 1; attempt < SIGN_IN_ATTEMPTS; attempt += 1) mockSignIn({ email: MOCK_ACCOUNT.email, password: "wrong password!" }, DEVICE);
    const limited = mockSignIn({ email: MOCK_ACCOUNT.email, password: MOCK_PASSWORD }, DEVICE);
    expect(limited).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect((limited as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
  });

  it("answers forgot password with 202 for known and unknown emails, and sends a link only to a known one", () => {
    expect(mockForgotPassword({ email: "nobody@company.example" })).toEqual(mockForgotPassword({ email: MOCK_ACCOUNT.email }));
    expect(authState().mailbox.map((mail) => mail.to)).toEqual([MOCK_ACCOUNT.email]);
  });

  it("ends all sessions with a reset and signs in on this device only", () => {
    const other = startSession(MOCK_ACCOUNT.id, "Safari, iPhone");
    mockForgotPassword({ email: MOCK_ACCOUNT.email });
    const answer = mockResetPassword({ token: lastLink(MOCK_ACCOUNT.email), password: PASSWORD }, DEVICE);
    expect(answer).toMatchObject({ status: 200, body: { status: "signed_in" } });
    expect(authState().sessions.has(other.id)).toBe(false);
    expect(authState().sessions.size).toBe(1);
  });

  it("stops sending links after three in an hour, with the same answer", () => {
    for (let time = 0; time < 5; time += 1) expect(mockForgotPassword({ email: MOCK_ACCOUNT.email })).toMatchObject({ status: 202 });
    expect(authState().mailbox).toHaveLength(3);
  });
});

describe("mock account", () => {
  it("changes the password, ends the other sessions and keeps this one", () => {
    const login = loginByEmail(MOCK_ACCOUNT.email)!;
    const here = startSession(login.id, DEVICE);
    const other = startSession(login.id, "Safari, iPhone");
    expect(changePassword(login, here.id, "wrong", PASSWORD).errors[0]).toMatchObject({ reason: "invalid", field: ["current"] });
    expect(changePassword(login, here.id, MOCK_PASSWORD, PASSWORD).errors).toEqual([]);
    expect([...authState().sessions.keys()]).toEqual([here.id]);
    expect(authState().sessions.has(other.id)).toBe(false);
  });

  it("keeps the old email until the new one is confirmed", () => {
    const login = loginByEmail(MOCK_ACCOUNT.email)!;
    expect(changeEmail(login, "dana@new.example", "wrong").errors[0]).toMatchObject({ reason: "invalid", field: ["current"] });
    changeEmail(login, "dana@new.example", MOCK_PASSWORD);
    expect(login.email).toBe(MOCK_ACCOUNT.email);
    mockVerifyEmail({ token: lastLink("dana@new.example") }, DEVICE);
    expect(login.email).toBe("dana@new.example");
    expect(authState().mailbox[0]).toMatchObject({ to: MOCK_ACCOUNT.email, kind: "email-changed" });
  });

  it("creates a company with the login as owner, and refuses a taken or reserved address", () => {
    const login = loginByEmail(MOCK_ACCOUNT.email)!;
    expect(createWorkspace(login, workspace).tenant).toMatchObject({ slug: "bright-home", status: "ACTIVE" });
    expect(login.memberships.at(-1)).toMatchObject({ role: "Owner" });
    expect(createWorkspace(login, workspace).errors).toEqual([expect.objectContaining({ reason: "taken", field: ["input", "slug"] })]);
    expect(createWorkspace(login, { ...workspace, slug: "www" }).errors).toEqual([expect.objectContaining({ reason: "taken" })]);
  });

  it("gives the first location the address of the form, and refuses a missing or foreign one", () => {
    const login = loginByEmail(MOCK_ACCOUNT.email)!;
    expect(createWorkspace(login, { ...workspace, slug: "no-street", address: { ...ADDRESS, line1: "" } }).errors).toEqual([
      expect.objectContaining({ reason: "required", field: ["input", "address", "line1"] }),
    ]);
    expect(createWorkspace(login, { ...workspace, slug: "abroad", address: { ...ADDRESS, country: "CA" } }).errors).toEqual([
      expect.objectContaining({ reason: "country_mismatch", field: ["input", "address", "country"] }),
    ]);
    const { tenant } = createWorkspace(login, workspace);
    const [location] = newCompanyRecords(tenant!, "2026-12-19").Location;
    expect(location).toMatchObject({ name: "Main", address: { line1: "12 Main St", line2: null, city: "Chicago", region: "IL", postalCode: "60601", country: "US" } });
  });

  // #243: the phone and email are optional at creation, checked as on the server.
  it("keeps the phone and email given at creation, and refuses wrong ones", () => {
    const login = loginByEmail(MOCK_ACCOUNT.email)!;
    expect(createWorkspace(login, { ...workspace, slug: "wrong-contact", phone: "ask Anna", email: "anna@" }).errors).toEqual([
      expect.objectContaining({ reason: "invalid", field: ["input", "phone"] }),
      expect.objectContaining({ reason: "invalid", field: ["input", "email"] }),
    ]);
    expect(createWorkspace(login, { ...workspace, slug: "with-contact", phone: " (312) 555-0100 ", email: "" }).tenant?.contact).toEqual({ phone: "(312) 555-0100", email: "" });
    expect(createWorkspace(login, workspace).tenant?.contact).toBeNull();
  });

  it("needs the invitation code while sign-up is closed", () => {
    process.env.SIGN_UP_CODE = "let-me-in";
    const login = loginByEmail(MOCK_ACCOUNT.email)!;
    expect(createWorkspace(login, workspace).errors).toEqual([expect.objectContaining({ field: ["input", "invitationCode"] })]);
    expect(createWorkspace(login, { ...workspace, invitationCode: "let-me-in" }).errors).toEqual([]);
  });
});
