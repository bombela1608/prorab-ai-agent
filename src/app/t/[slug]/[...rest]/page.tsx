import { notFound } from "next/navigation";

/**
 * Any address inside a company that is no page, such as /t/{slug}/dashboard. Without it Next.js shows its bare 404,
 * outside the frame; this way the company's not-found page shows with the menu (#258).
 */
export default function UnknownCompanyPage(): never {
  notFound();
}
