"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { z } from "zod";
import { BrandSaveDocument, BrandUploadCreateDocument, type BrandLookFragment } from "@/generated/graphql/staff";
import { COLOR, DISPLAY_NAME_MAX, LOGO_MAX_BYTES, LOGO_TYPES } from "@/modules/branding/rules";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { TextField } from "@/ui/fields";
import { FileUpload, type UploadResult } from "@/ui/file-upload";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { useToast } from "@/ui/toast";
import { BrandPreview } from "./brand-parts";

const schema = z.object({
  displayName: z.string().trim().min(1, t("errors.required")).max(DISPLAY_NAME_MAX, t("errors.too_long")),
  primaryColor: z.string().trim().refine((value) => value === "" || COLOR.test(value), t("brand.colorInvalid")),
});

type Values = z.infer<typeof schema>;

/** The logo the form sends: the saved one, a new upload with its picture as a data: link, or none. */
interface Logo {
  id: string;
  name: string;
  src: string | null;
}

const logoOf = (look: BrandLookFragment): Logo | null => (look.logo ? { id: look.logo.id, name: look.logo.name, src: look.logo.downloadUrl ?? null } : null);

/** Reads a chosen file as a data: link, which the content security policy allows for pictures. */
function readAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/** A color field with the picker of the browser next to it; both write the same value. */
function ColorField() {
  const form = useFormContext<Values>();
  const value = useWatch<Values, "primaryColor">({ name: "primaryColor" });
  return (
    <div className="flex items-end gap-3">
      <div className="flex-1">
        <TextField name="primaryColor" label={t("brand.color")} hint={t("brand.colorHint")} autoComplete="off" spellCheck={false} />
      </div>
      <label className="mb-6 flex min-h-control-touch items-center gap-2 text-sm text-text-muted">
        <input
          type="color"
          aria-label={t("brand.colorPicker")}
          value={value && COLOR.test(value) ? value.toLowerCase() : ""}
          onChange={(event) => form.setValue("primaryColor", event.target.value.toUpperCase(), { shouldDirty: true })}
          className="size-10 cursor-pointer rounded border border-border-input bg-surface"
        />
      </label>
    </div>
  );
}

/** The preview of what is typed now, inside the form so it follows each change. */
function LivePreview({ logo }: { logo: Logo | null }) {
  const [displayName, primaryColor] = useWatch<Values, ["displayName", "primaryColor"]>({ name: ["displayName", "primaryColor"] });
  return <BrandPreview displayName={displayName ?? ""} logoSrc={logo?.src ?? null} primaryColor={primaryColor || null} />;
}

/**
 * The name, logo and main color that customers see, with a preview. A new logo is uploaded when chosen and checked
 * by the server when the look is saved; leaving the logo or color empty removes it.
 */
export function BrandView({ initial, canUpload }: { initial: BrandLookFragment; canUpload: boolean }) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  const [logo, setLogo] = useState<Logo | null>(() => logoOf(initial));
  const defaults = useMemo<Values>(() => ({ displayName: initial.displayName, primaryColor: initial.primaryColor ?? "" }), [initial]);

  const upload = useCallback(
    async (file: File): Promise<UploadResult> => {
      const ticket = await run(BrandUploadCreateDocument, { name: file.name, mimeType: file.type, size: String(file.size) }, "uploadCreate", newKey());
      if (ticket.kind !== "ok") {
        const failure = describeFailure(ticket);
        return { ok: false, message: failure.kind === "message" ? failure.text : t("errors.unknown") };
      }
      const { fileId, uploadUrl, headers } = ticket.value as { fileId: string; uploadUrl: string; headers: Record<string, string> };
      try {
        const sent = await fetch(uploadUrl, { method: "PUT", headers, body: file });
        if (!sent.ok) return { ok: false, message: t("brand.sendFailed") };
      } catch {
        return { ok: false, message: t("errors.offline") };
      }
      setLogo({ id: fileId, name: file.name, src: await readAsDataUrl(file) });
      return { ok: true };
    },
    [run],
  );

  const submit = useCallback(
    (values: Values, attempt: Attempt) =>
      run(BrandSaveDocument, { input: { displayName: values.displayName, logoFileId: logo?.id ?? null, primaryColor: values.primaryColor || null } }, "brandingSave", attempt.key),
    [run, logo],
  );

  return (
    <>
      <PageHeader title={t("brand.title")} description={t("brand.description")} />
      <div className="grid max-w-4xl gap-8 lg:grid-cols-2">
        <section className="rounded-card border border-border bg-surface p-4 sm:p-6">
          <Form
            id="brand"
            schema={schema}
            defaultValues={defaults}
            submit={submit}
            onSaved={(saved) => {
              const look = (saved as { branding?: BrandLookFragment } | null)?.branding;
              if (look) setLogo(logoOf(look));
              toast({ tone: "success", message: t("brand.saved") });
              router.refresh();
            }}
          >
            <TextField name="displayName" label={t("brand.displayName")} hint={t("brand.displayNameHint")} autoComplete="organization" required />
            <div className="flex flex-col gap-2">
              <span className="text-base font-medium text-text">{t("brand.logo")}</span>
              {logo ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm break-all text-text-muted">{logo.name}</span>
                  <button type="button" onClick={() => setLogo(null)} className="min-h-control-touch lg:min-h-control rounded-control px-3 text-sm font-medium text-brand underline">
                    {t("brand.removeLogo")}
                  </button>
                </div>
              ) : (
                <p className="text-sm text-text-muted">{t("brand.noLogo")}</p>
              )}
              {canUpload && (
                <FileUpload
                  label={logo ? t("brand.replaceLogo") : t("brand.uploadLogo")}
                  accept={LOGO_TYPES.join(",")}
                  maxSize={LOGO_MAX_BYTES}
                  hint={t("brand.logoHint")}
                  upload={(file) => upload(file)}
                />
              )}
            </div>
            <ColorField />
            <LivePreview logo={logo} />
          </Form>
        </section>
      </div>
    </>
  );
}
