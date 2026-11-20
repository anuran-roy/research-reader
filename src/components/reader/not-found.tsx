import Link from "next/link";
import { Button } from "@/components/ui/button";

export function NotFound({ what = "book" }: { what?: string }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-muted-foreground">This {what} isn&apos;t in this browser&apos;s library or among the published books.</p>
      <Button asChild variant="outline">
        <Link href="/books">Back to library</Link>
      </Button>
    </div>
  );
}
