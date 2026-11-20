import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PDF Reader",
  description: "Read PDFs as chapters in your browser, and publish them for AI agents.",
  alternates: { types: { "text/markdown": "/books.md", "text/plain": "/llms.txt" } },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  // next-themes (inside zreader's provider) sets the theme class on <html>
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
