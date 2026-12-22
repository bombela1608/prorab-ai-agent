import type { Metadata } from "next";
import { PortalProfileDocument } from "@/generated/graphql/portal";
import { newId } from "@/platform/ids";
import { runPortalOperation } from "@/platform/pages/portal";
import { Callout } from "@/ui/callout";
import { t } from "@/ui/messages";
import { customerMetadata } from "../_customer/metadata";
import { PageTitle } from "../_customer/rows";
import { CustomerPage } from "../_customer/shell";
import { SIGN_OUT_PATH } from "../paths";
import { ADDRESS_PARAM, FIELD_PARAM, FORM_PARAM, NEW_ADDRESS, PROFILE_FORMS, REFUSED_PARAM, SAVED_PARAM, type ProfileForm } from "./form";
import { AddressForm, DetailsForm, type Refusal } from "./profile-forms";

// The profile of the signed-in customer (PILOT-F6): name, phone, language, the email they sign in with, and their
// addresses. The forms are plain HTML forms (./save, ./address), so the page works without JavaScript.

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const metadata: Metadata = customerMetadata(t("portal.profile.pageTitle"));

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : null);

/** Cost: one portal operation that reads the profile with its addresses. */
export default async function ProfilePage({ searchParams }: Props) {
  const query = await searchParams;
  const { company, profile } = await runPortalOperation(PortalProfileDocument, {});
  const form = one(query[FORM_PARAM]);
  const reason = one(query[REFUSED_PARAM]);
  const refused: Refusal | null =
    form && reason && (PROFILE_FORMS as readonly string[]).includes(form) ? { form: form as ProfileForm, reason, field: one(query[FIELD_PARAM]), address: one(query[ADDRESS_PARAM]) } : null;
  const saved = one(query[SAVED_PARAM]);
  const addressRefused = refused?.form === "address" ? refused : null;

  return (
    <CustomerPage company={company} current="profile">
      <PageTitle>{t("portal.profile.title")}</PageTitle>

      <DetailsForm profile={profile} refused={refused?.form === "details" ? refused : null} saved={saved === "details"} changeKey={newId()} />

      <section aria-labelledby="addresses" className="flex flex-col gap-3">
        <h2 id="addresses" className="text-lg font-semibold">
          {t("portal.profile.addresses")}
        </h2>
        {saved === "address" && (
          <Callout tone="success" live>
            {t("portal.profile.addressSaved")}
          </Callout>
        )}
        {profile.addresses.length === 0 && <p className="text-text-muted">{t("portal.profile.noAddresses")}</p>}
        {profile.addresses.map((saved) => (
          <AddressForm key={saved.id} saved={saved} refused={addressRefused?.address === saved.id ? addressRefused : null} changeKey={newId()} />
        ))}
        <AddressForm saved={null} refused={addressRefused?.address === NEW_ADDRESS ? addressRefused : null} changeKey={newId()} openAtStart={profile.addresses.length === 0} />
      </section>

      <form method="post" action={SIGN_OUT_PATH}>
        <button type="submit" className="inline-flex min-h-control-touch items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text">
          {t("portal.profile.signOut")}
        </button>
      </form>
    </CustomerPage>
  );
}
