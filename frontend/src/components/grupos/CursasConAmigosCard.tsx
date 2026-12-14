import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, UsersRound, X } from "lucide-react";
import { useAuth } from "@/lib/useAuth";

const KEY = "planify:cursas-con-amigos-descartada";

function descartada(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

// Aviso chico en el generador para descubrir los grupos. Se descarta para
// siempre con la cruz (como los tips de Notion o Linear).
// `onResize` informa el alto (0 si no se muestra) para que el Inicio lo
// descuente del alto de las columnas en desktop.
export function CursasConAmigosCard({
  onResize,
}: {
  onResize?: (px: number) => void;
}) {
  const { isAuthenticated } = useAuth();
  const [oculta, setOculta] = useState(descartada);
  const visible = isAuthenticated && !oculta;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!onResize) return;
    if (!visible || !el) {
      onResize(0);
      return;
    }
    const ro = new ResizeObserver(() => onResize(el.offsetHeight));
    ro.observe(el);
    return () => {
      ro.disconnect();
      onResize(0);
    };
  }, [visible, onResize]);

  if (!visible) return null;

  return (
    <div
      ref={ref}
      className="flex items-center gap-3 rounded-2xl border border-primary/15 bg-primary/5 py-2.5 pl-3 pr-2">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
        <UsersRound className="size-4" />
      </span>
      <Link
        to="/amigos/grupos"
        className="group flex min-w-0 flex-1 items-center gap-1 text-sm"
      >
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">¿Cursás con amigos?</span>
          <span className="text-muted-foreground">
            Armen un grupo y generen planes que les sirvan a todos.
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-primary transition-transform group-hover:translate-x-0.5" />
      </Link>
      <button
        type="button"
        aria-label="No mostrar más"
        onClick={() => {
          try {
            localStorage.setItem(KEY, "1");
          } catch {
            /* sin storage: se oculta sólo por esta visita */
          }
          setOculta(true);
        }}
        className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary/10 hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
