import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

type SpinnerSize = "default" | "sm" | "lg" | "icon";

const sizeClasses: Record<SpinnerSize, { spinner: string; text: string; gap: string }> = {
  default: { spinner: "size-4", text: "text-sm", gap: "gap-2" },
  sm: { spinner: "size-3.5", text: "text-xs", gap: "gap-1.5" },
  lg: { spinner: "size-5", text: "text-base", gap: "gap-2.5" },
  icon: { spinner: "size-4", text: "text-sm", gap: "gap-2" },
};

/**
 * The one spinner in the app: a button that waits (`loading`) and every inline status line draws it,
 * so they move at the same pace. It stops when the writer prefers reduced motion, and says nothing
 * on its own: the text beside it says what is happening.
 */
function Spinner({
  className,
  text,
  size = "default",
}: {
  className?: string;
  text?: string;
  size?: SpinnerSize;
}) {
  const sizes = sizeClasses[size];

  return (
    <div className={cn("inline-flex items-center w-full", sizes.gap, className)}>
      <Loader2
        data-spinner
        aria-hidden="true"
        className={cn(sizes.spinner, "animate-spin motion-reduce:animate-none")}
      />

      {text ? (
        <span className={cn(sizes.text, "font-medium text-muted-foreground")}>{text}</span>
      ) : null}
    </div>
  );
}

export { Spinner };
