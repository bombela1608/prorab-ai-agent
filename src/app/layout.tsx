import type { Metadata } from "next";
import { connection } from "next/server";
import { Poppins, Baloo_2 } from "next/font/google";
import { StrictCsp } from "@/ui/strict-csp";
import "./globals.css";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const baloo = Baloo_2({
  variable: "--font-baloo",
  subsets: ["latin"],
  weight: ["600", "700", "800"],
});

export const metadata: Metadata = {
  title: "ProRab AI Agent",
  description: "AI-powered SaaS platform for SMB service businesses",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Every page is rendered on request, so that its scripts get the nonce of the content security policy (src/proxy.ts).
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
