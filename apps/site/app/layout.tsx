import type { Metadata } from "next";
import type { ReactNode } from "react";
import SiteFooter from "./site-footer";
import SiteHeader from "./site-header";
import "./globals.css";
import "./app-window.css";
import "./stars.css";

export const metadata: Metadata = {
  title: "Dispatch",
  description: "Dispatch is an experimental AI coding tool.",
};

/** Every page: the site's header, the page, and the site's footer. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SiteHeader />
        {children}
        <SiteFooter year={new Date().getFullYear()} />
      </body>
    </html>
  );
}
