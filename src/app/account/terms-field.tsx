import { CheckboxField } from "@/ui/fields";
import { t } from "@/ui/messages";

const link = (href: string, text: string) => (
  <a href={href} target="_blank" rel="noopener" className="font-medium text-brand underline">
    {text}
  </a>
);

/** The checkbox that accepts the terms and the privacy policy, with links to both. Sign-up and joining share it. */
export function TermsField({ name = "terms" }: { name?: string }) {
  const [before, middle, after] = t("account.signUp.acceptTerms").split(/\{terms\}|\{privacy\}/);
  return (
    <CheckboxField
      name={name}
      plainLabel={t("account.signUp.acceptTermsPlain")}
      label={
        <>
          {before}
          {link("/terms", t("account.signUp.terms"))}
          {middle}
          {link("/privacy", t("account.signUp.privacy"))}
          {after}
        </>
      }
    />
  );
}
