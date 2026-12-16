import { cn } from "@/lib/utils";
import type { OpcionMateria } from "@/lib/types";
import { DIAS_DISPLAY, PALETTE } from "@/components/CalendarioPlan";

const HORA_MIN = 8;
const HORA_MAX = 22;

const hora = (t: string | null) => {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return h + (m || 0) / 60;
};

// La semana en miniatura, sin texto: alcanza para ver qué días se ocupan y a
// qué hora. Mismo color por materia que el calendario (mismo orden de
// `opciones`), así se reconoce al abrir el plan.
export function MiniSemana({
  opciones,
  className,
}: {
  opciones: OpcionMateria[];
  className?: string;
}) {
  const rango = HORA_MAX - HORA_MIN;
  return (
    <div
      aria-hidden
      className={cn("grid h-10 grid-cols-6 gap-0.5", className)}
    >
      {DIAS_DISPLAY.map((d) => (
        <div key={d.key} className="relative overflow-hidden rounded-[3px] bg-muted">
          {opciones.flatMap((op, idx) =>
            op.cursos
              .filter((c) => c.dia === d.key)
              .map((c) => {
                const ini = hora(c.hora_inicio);
                const fin = hora(c.hora_fin);
                if (ini == null || fin == null) return null;
                const top = Math.max(0, (ini - HORA_MIN) / rango);
                const alto = Math.min(1, (fin - HORA_MIN) / rango) - top;
                return (
                  <span
                    key={c.id}
                    className={cn(
                      "absolute inset-x-px rounded-[2px]",
                      PALETTE[idx % PALETTE.length].bg,
                    )}
                    style={{ top: `${top * 100}%`, height: `${alto * 100}%` }}
                  />
                );
              }),
          )}
        </div>
      ))}
    </div>
  );
}
