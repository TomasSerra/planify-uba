import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

// "Tus propias: opción X de N": las distintas formas de encajar tus materias
// propias alrededor de las comunes de un plan.
export function NavegadorPropias({
  index,
  total,
  onChange,
}: {
  index: number;
  total: number;
  onChange: (index: number) => void;
}) {
  if (total <= 1) return null;
  return (
    <div className="flex shrink-0 flex-col items-start gap-1 text-xs">
      <span className="text-muted-foreground">Tus materias propias</span>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label="Opción anterior"
          disabled={index === 0}
          onClick={() => onChange(index - 1)}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <span className="font-medium">
          opción {index + 1} de {total}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label="Opción siguiente"
          disabled={index === total - 1}
          onClick={() => onChange(index + 1)}
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
