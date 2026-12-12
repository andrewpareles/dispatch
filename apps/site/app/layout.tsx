import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./app-window.css";
import "./stars.css";

export const metadata: Metadata = {
  title: "Dispatch",
  description: "Dispatch is an experimental AI coding tool.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
