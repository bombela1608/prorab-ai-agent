import type { Metadata } from "next";
import { KnowledgeListDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { KnowledgeView } from "./knowledge-view";

export const metadata: Metadata = { title: t("knowledge.title") };

/**
 * The knowledge of PILOT-F3: documents that AI may quote, their upload, and a test search.
 * Cost: `KnowledgeList`, and again every few seconds while a file is being read.
 */
export default async function KnowledgePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "knowledge.read");
  const { knowledgeDocuments } = await runOperation(context, KnowledgeListDocument, {});
  // Uploading needs an upload link too, which is file.manage.
  const canManage = context.session.can("knowledge.manage") && context.session.can("file.manage");
  return (
    <>
      <PageHeader title={t("knowledge.title")} description={t("knowledge.description")} />
      <KnowledgeView initial={knowledgeDocuments} canManage={canManage} />
    </>
  );
}
