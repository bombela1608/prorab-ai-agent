import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";
import { baloo, poppins } from "@/ui/fonts";
import { StrictCsp } from "@/ui/strict-csp";

export const metadata: Metadata = {
  title: "ProRab AI Agent",
  description: "AI-powered SaaS platform for SMB service businesses",
};

// Every page is made for its request: Next.js marks the scripts of a page with the nonce of the Content-Security-Policy
// that src/proxy.ts sends with it, and a page built in advance has no nonce, so its scripts would not run (#50, #57).
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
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
