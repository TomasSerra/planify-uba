import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import type { MiembroGrupo } from "@/lib/types";
import { UserAvatar } from "@/components/amigos/UserAvatar";
import { primerNombre } from "./resumen";

export interface OpcionSegmento {
  value: string;
  label: string;
  icono?: ReactNode;
}

// Un integrante por pastilla, con vos primero.
export function opcionesMiembros(
  miembros: MiembroGrupo[],
  miUid: string,
): OpcionSegmento[] {
  return [...miembros]
    .sort(
      (a, b) =>
        Number(b.usuario.uid === miUid) - Number(a.usuario.uid === miUid),
    )
    .map((m) => ({
      value: m.usuario.uid,
      label: m.usuario.uid === miUid ? "Vos" : primerNombre(m.usuario.nombre),
      icono: <UserAvatar usuario={m.usuario} size="xs" />,
    }));
}

// Pastillas para elegir qué se mira (integrante, sección). Es el mismo control
// en los resultados, en las materias y en los filtros del grupo. El fondo blanco
// es una sola pieza que se desliza hasta la pastilla activa: se mide en runtime
// porque el ancho de cada una depende del nombre (y de los contadores).
export function SelectorSegmentado({
  opciones,
  value,
  onChange,
  className,
  fullWidthOnMobile = false,
}: {
  opciones: OpcionSegmento[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  fullWidthOnMobile?: boolean;
}) {
  const pistaRef = useRef<HTMLDivElement>(null);
  // Las opciones llegan como array nuevo en cada render: se compara el texto.
  const etiquetas = opciones.map((o) => `${o.value}:${o.label}`).join("|");
  const botones = useRef(new Map<string, HTMLButtonElement>());
  const [marca, setMarca] = useState<{ left: number; width: number } | null>(
    null,
  );
  // La primera medición no anima: si no, la marca entra deslizándose desde 0.
  const [animar, setAnimar] = useState(false);

  useLayoutEffect(() => {
    const pista = pistaRef.current;
    if (!pista) return;
    const medir = () => {
      const b = botones.current.get(value);
      // Ancho 0 = la card está colapsada (display: none): no hay qué medir.
      const nueva =
        b && b.offsetWidth > 0
          ? { left: b.offsetLeft, width: b.offsetWidth }
          : null;
      setMarca((prev) =>
        prev?.left === nueva?.left && prev?.width === nueva?.width
          ? prev
          : nueva,
      );
    };
    medir();
    const observer = new ResizeObserver(medir);
    observer.observe(pista);
    return () => observer.disconnect();
  }, [value, etiquetas]);

  useEffect(() => {
    if (marca && !animar) {
      const id = requestAnimationFrame(() => setAnimar(true));
      return () => cancelAnimationFrame(id);
    }
  }, [marca, animar]);

  return (
    <div className={cn("flex min-w-0 overflow-x-auto", className)}>
      <div
        ref={pistaRef}
        className={cn(
          "relative flex gap-1 rounded-full bg-muted p-1",
          fullWidthOnMobile && "max-wide:min-w-full max-wide:shrink-0",
        )}
      >
        {marca && (
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-1 left-0 rounded-full bg-card shadow-sm",
              animar &&
                "transition-[transform,width] duration-300 ease-out motion-reduce:transition-none",
            )}
            style={{
              width: marca.width,
              transform: `translateX(${marca.left}px)`,
            }}
          />
        )}
        {opciones.map((o) => {
          const activo = o.value === value;
          return (
            <button
              key={o.value}
              ref={(el) => {
                if (el) botones.current.set(o.value, el);
                else botones.current.delete(o.value);
              }}
              type="button"
              onClick={() => onChange(o.value)}
              aria-pressed={activo}
              className={cn(
                "relative z-10 flex shrink-0 items-center gap-1.5 rounded-full py-1 pr-3 text-xs font-medium transition-colors duration-300",
                fullWidthOnMobile && "max-wide:grow max-wide:justify-center",
                o.icono ? "pl-1" : "pl-3",
                activo
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
                // Hasta medir, el fondo va en la pastilla para que no parpadee.
                activo && !marca && "bg-card shadow-sm",
              )}
            >
              {o.icono}
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
