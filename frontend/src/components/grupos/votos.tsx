import { Check, Clock, Loader2, ThumbsDown, ThumbsUp } from "lucide-react";
import { cn } from "@/lib/utils";
import type { GrupoDetalle, PlanVotado, ValorVoto } from "@/lib/types";
import { UserAvatar } from "@/components/amigos/UserAvatar";
import { primerNombre } from "./resumen";

export type MiVoto = ValorVoto | null;

export function miVoto(plan: PlanVotado | undefined, miUid: string): MiVoto {
  if (!plan) return null;
  if (plan.likes.includes(miUid)) return 1;
  if (plan.dislikes.includes(miUid)) return -1;
  return null;
}

export const esElegido = (grupo: GrupoDetalle, plan: PlanVotado | undefined) =>
  plan != null && grupo.elegido === plan.key;

// "No me sirve" / "Me sirve". Tocar el voto que ya tenés lo saca. Con el plan
// elegido no hay nada que decidir: queda el chip.
export function BotonesVoto({
  grupo,
  plan,
  miUid,
  pending,
  onVotar,
  onQuitar,
  full = false,
}: {
  grupo: GrupoDetalle;
  plan: PlanVotado;
  miUid: string;
  pending: boolean;
  onVotar: (valor: ValorVoto) => void;
  onQuitar: () => void;
  // Barra de abajo en mobile: botones parejos y más altos.
  full?: boolean;
}) {
  if (esElegido(grupo, plan)) {
    return (
      <span
        className={cn(
          "inline-flex items-center justify-center gap-1.5 rounded-full bg-emerald-50 px-3.5 text-sm font-medium text-emerald-700",
          full ? "h-11 w-full" : "h-9",
        )}
      >
        <Check className="size-4" />
        Elegido por todos
      </span>
    );
  }
  const voto = miVoto(plan, miUid);
  const boton = (valor: ValorVoto) => {
    const activo = voto === valor;
    const Icono = valor === 1 ? ThumbsUp : ThumbsDown;
    return (
      <button
        type="button"
        onClick={() => (activo ? onQuitar() : onVotar(valor))}
        disabled={pending || grupo.solo_lectura}
        aria-pressed={activo}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors disabled:opacity-60",
          full ? "h-11 flex-1" : "h-9",
          valor === 1
            ? activo
              ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"
              : "border-border bg-card hover:border-emerald-300 hover:bg-emerald-50/60"
            : activo
              ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100"
              : "border-border bg-card hover:border-red-200 hover:bg-red-50/60",
        )}
      >
        {pending && activo ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Icono className={cn("size-4", activo && valor === 1 && "fill-current")} />
        )}
        {valor === 1 ? "Me sirve" : "No me sirve"}
      </button>
    );
  };
  return (
    <div className={cn("flex gap-2", full && "w-full")}>
      {boton(-1)}
      {boton(1)}
    </div>
  );
}

// Cada integrante con un badge de cómo votó: así se ve de un vistazo quién
// falta, sin abrir nada.
export function VotantesConEstado({
  grupo,
  plan,
  miUid,
  size = "sm",
}: {
  grupo: GrupoDetalle;
  plan: PlanVotado;
  miUid: string;
  size?: "xs" | "sm";
}) {
  const likes = new Set(plan.likes);
  const dislikes = new Set(plan.dislikes);
  return (
    <span className="flex items-center gap-1">
      {grupo.miembros.map(({ usuario }) => {
        const estado = likes.has(usuario.uid)
          ? "like"
          : dislikes.has(usuario.uid)
            ? "dislike"
            : "pendiente";
        const nombre =
          usuario.uid === miUid ? "Vos" : primerNombre(usuario.nombre);
        const Icono =
          estado === "like" ? ThumbsUp : estado === "dislike" ? ThumbsDown : Clock;
        return (
          <span
            key={usuario.uid}
            className="relative inline-flex"
            title={`${nombre}: ${
              estado === "like"
                ? "le sirve"
                : estado === "dislike"
                  ? "no le sirve"
                  : "todavía no votó"
            }`}
          >
            <UserAvatar
              usuario={usuario}
              size={size}
              className={cn(
                "ring-2 ring-card",
                estado === "pendiente" && "opacity-70",
              )}
            />
            <span
              className={cn(
                "absolute -bottom-1 -right-1 flex size-3.5 items-center justify-center rounded-full ring-2 ring-card",
                estado === "like"
                  ? "bg-emerald-600 text-white"
                  : estado === "dislike"
                    ? "bg-red-600 text-white"
                    : "bg-muted-foreground/40 text-white",
              )}
            >
              <Icono className="size-2" strokeWidth={3} />
            </span>
          </span>
        );
      })}
    </span>
  );
}
