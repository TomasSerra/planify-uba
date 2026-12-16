import { Loader2, type LucideIcon } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PlanSaveButton({
  saved,
  busy,
  icon: Icon,
  primaryWhenSaved = false,
  className,
  disabled,
  ...props
}: Omit<ButtonProps, "asChild" | "variant" | "size" | "children"> & {
  saved: boolean;
  busy: boolean;
  icon: LucideIcon;
  primaryWhenSaved?: boolean;
}) {
  return (
    <Button
      {...props}
      type="button"
      variant={saved && primaryWhenSaved ? "default" : "outline"}
      size="sm"
      disabled={disabled || busy}
      aria-pressed={saved}
      className={cn(
        saved && !primaryWhenSaved &&
          "border-red-500 bg-red-500 text-white hover:bg-red-500/90 hover:text-white",
        className,
      )}
    >
      {busy ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <Icon className={saved ? "fill-current" : undefined} />
      )}
      {saved ? "Guardado" : "Guardar"}
    </Button>
  );
}
