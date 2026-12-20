import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";
import { baloo, poppins } from "@/ui/fonts";
import { StrictCsp } from "@/ui/strict-csp";

export const metadata: Metadata = {
  title: "ProRab AI Agent",
  description: "AI-powered SaaS platform for SMB service businesses",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Every page renders on request, so that its scripts carry the nonce of its Content-Security-Policy (src/proxy.ts).
  // The owner accepted that pages are no longer built ahead (#57).
  await connection();
  return (
    <html lang="en" className={`${poppins.variable} ${baloo.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <StrictCsp />
        {children}
      </body>
    </html>
  );
}
