import { ClientShell } from "@/components/reader/client-shell";

export default function BooksLayout({ children }: LayoutProps<"/books">) {
  return <ClientShell>{children}</ClientShell>;
}
