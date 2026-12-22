import type { Metadata } from "next";

/** The pages of a customer are not listed by search engines (PILOT-F6, decided). */
export const customerMetadata = (title: string): Metadata => ({ title, robots: { index: false, follow: false } });
