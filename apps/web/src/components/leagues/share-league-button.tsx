import { Button } from "@rallycaststv/ui/components/button";
import { Link2 } from "lucide-react";
import { toast } from "sonner";

export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

/** Native share sheet when the browser has one, clipboard otherwise. */
export const ShareLeagueButton = ({
  label = "Share link",
  title,
  url,
}: {
  label?: string;
  title: string;
  url: string;
}) => (
  <Button
    onClick={async () => {
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ title, url });
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
        }
      }
      if (await copyText(url)) {
        toast.success("Link copied");
      } else {
        toast.error("Couldn't copy the link. Copy it from the address bar.");
      }
    }}
    size="sm"
    type="button"
    variant="outline"
  >
    <Link2 aria-hidden className="size-4" />
    {label}
  </Button>
);
