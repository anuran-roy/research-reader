"use client";

import { useParams } from "next/navigation";
import { BookContents } from "zreader/react";
import { useBookLibrary } from "@/lib/client/library";
import { NotFound } from "./not-found";

export function BookPage() {
  const { book = "" } = useParams<{ book: string }>();
  const { get } = useBookLibrary();
  if (!get(book)) return <NotFound />;
  return <BookContents book={book} backHref="/books" backLabel="Library" />;
}
