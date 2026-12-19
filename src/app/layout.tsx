import type { Metadata } from "next";
import "./globals.css";
import { baloo, poppins } from "@/ui/fonts";

export const metadata: Metadata = {
  title: "ProRab AI Agent",
  description: "AI-powered SaaS platform for SMB service businesses",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${poppins.variable} ${baloo.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
