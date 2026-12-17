import type { ReactNode } from "react";
import { ToastProvider } from "@/ui/toast";

/** Frame of the account pages: sign-in, sign-up, companies and "My account". Each page brings its own AuthShell. */
export default function AccountLayout({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
