import type { CSSProperties } from "react";
import { BookOpen, Check, Hourglass, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import type { EstadoMateria } from "@/lib/types";

// El estado se comunica con forma (borde, relleno) e ícono, no sólo con color.
export function estiloNodo(
  estado: EstadoMateria,
  bloqueada: boolean,
  color: string
): { className: string; style: CSSProperties } {
  switch (estado) {
    case "aprobada":
      return {
        className: "border-2 text-white",
        style: { backgroundColor: color, borderColor: color },
      };
    case "regularizada":
      return {
        className: "border-2 text-foreground",
        style: { backgroundColor: `${color}1f`, borderColor: color },
      };
    case "cursando":
      return {
        className: "border-2 border-dashed bg-white text-foreground",
        style: { borderColor: color },
      };
    default:
      return bloqueada
        ? {
            className:
              "border border-dashed border-slate-300 bg-slate-50 text-muted-foreground",
            style: {},
          }
        : {
            className: "border bg-white text-foreground",
            style: { borderColor: color },
          };
  }
}

export function EstadoIcon({
  estado,
  bloqueada,
  className,
}: {
  estado: EstadoMateria;
  bloqueada: boolean;
  className?: string;
}) {
  const cls = cn("size-3.5 shrink-0", className);
  switch (estado) {
    case "aprobada":
      return <Check className={cls} strokeWidth={3} />;
    case "regularizada":
      return <Hourglass className={cls} />;
    case "cursando":
      return <BookOpen className={cls} />;
    default:
      return bloqueada ? <Lock className={cls} /> : null;
  }
}

const LEYENDA: Array<{
  estado: EstadoMateria;
  bloqueada: boolean;
  label: string;
}> = [
  { estado: "pendiente", bloqueada: true, label: "Bloqueada" },
  { estado: "pendiente", bloqueada: false, label: "Disponible" },
  { estado: "cursando", bloqueada: false, label: "Cursando" },
  {
    estado: "regularizada",
    bloqueada: false,
    label: "Regularizada (debe final)",
  },
  { estado: "aprobada", bloqueada: false, label: "Aprobada" },
];

// `final`: cómo se ve la correlativa con final en la vista actual; null en la
// lista, que no tiene flechas.
export function Leyenda({
  conFinal,
  final,
}: {
  conFinal?: boolean;
  final: "hover" | "tap" | null;
}) {
  const color = "#861f5c";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
      {LEYENDA.map((l) => {
        const { className, style } = estiloNodo(l.estado, l.bloqueada, color);
        return (
          <span key={l.label} className="flex items-center gap-1.5">
            <span
              className={cn(
                "flex size-5 items-center justify-center rounded",
                className
              )}
              style={style}
            >
              <EstadoIcon
                estado={l.estado}
                bloqueada={l.bloqueada}
                className="size-3"
              />
            </span>
            {l.label}
          </span>
        );
      })}
      {conFinal && final && (
        <span className="flex items-center gap-1.5">
          <svg width="22" height="8" aria-hidden>
            <line
              x1="0"
              y1="4"
              x2="22"
              y2="4"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
          </svg>
          Correlativa con final (
          {final === "hover" ? "al pasar el mouse" : "al tocar la materia"})
        </span>
      )}
    </div>
  );
}
