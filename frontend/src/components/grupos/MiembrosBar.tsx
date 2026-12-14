import { useState } from "react";
import { Check, Clock, Gem, UserMinus, UserPlus } from "lucide-react";
import { useAuth } from "@/lib/useAuth";
import { whatsappUrl } from "@/lib/useAmigos";
import type { GrupoDetalle, MiembroGrupo } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { UserAvatar } from "@/components/amigos/UserAvatar";
import { WhatsAppIcon } from "@/components/amigos/CompartirLink";
import { primerNombre } from "./resumen";

function Estado({ m }: { m: MiembroGrupo }) {
  const listo = m.estado_updated_at != null;
  const Icono = listo ? Check : Clock;
  return (
    <span
      className={
        "absolute -bottom-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full ring-2 ring-card " +
        (listo ? "bg-emerald-600 text-white" : "bg-amber-400 text-amber-950")
      }
      aria-hidden="true"
    >
      <Icono className="size-2.5" strokeWidth={3} />
    </span>
  );
}

// Integrantes del grupo en un solo contenedor: sólo la foto y un badge con si
// ya cargó sus filtros. Tocar a alguien muestra su nombre y las acciones
// (avisarle por WhatsApp, sacarlo): no mandamos mails ni push.
export function MiembrosBar({
  grupo,
  puedeSumar,
  onSumar,
  onSacar,
  className,
}: {
  grupo: GrupoDetalle;
  puedeSumar: boolean;
  onSumar: () => void;
  onSacar: (m: MiembroGrupo) => void;
  className?: string;
}) {
  const { user } = useAuth();
  const [menu, setMenu] = useState<string | null>(null);
  const link = typeof window !== "undefined" ? window.location.href : "";

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1 overflow-x-auto rounded-2xl border border-border bg-card p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {grupo.miembros.map((m) => {
        const soyYo = m.usuario.uid === user?.uid;
        const nombre = soyYo ? "Vos" : primerNombre(m.usuario.nombre);
        const listo = m.estado_updated_at != null;
        const avisar = !soyYo && !listo;
        const sacable = grupo.soy_admin && !soyYo && !grupo.solo_lectura;
        const admin = m.usuario.uid === grupo.admin_uid;
        const etiqueta = `${nombre}: ${listo ? "listo" : "pendiente"}`;

        return (
          <Popover
            key={m.usuario.uid}
            open={menu === m.usuario.uid}
            onOpenChange={(v) => setMenu(v ? m.usuario.uid : null)}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={etiqueta}
                title={etiqueta}
                className="relative shrink-0 rounded-full p-0.5 transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <UserAvatar usuario={m.usuario} className="size-9 text-xs" />
                <Estado m={m} />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 p-1.5">
              <div className="px-2 pb-2 pt-1">
                <p className="truncate text-sm font-semibold">
                  {soyYo ? "Vos" : m.usuario.nombre}
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                  <span className={listo ? "text-emerald-700" : "text-amber-700"}>
                    {listo ? "Cargó sus filtros" : "Todavía no cargó sus filtros"}
                  </span>
                  {admin && <span>· admin</span>}
                  {m.es_pro && (
                    <span className="inline-flex items-center gap-0.5 text-[#B87508]">
                      · <Gem className="size-3" /> Pro
                    </span>
                  )}
                </p>
              </div>
              {avisar && (
                <a
                  href={whatsappUrl(
                    `¡Cargá tus filtros en nuestro grupo de Planify así armamos el cuatri! ${link}`,
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setMenu(null)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-[#128C7E] hover:bg-[#25D366]/10"
                >
                  <WhatsAppIcon className="size-4" /> Avisarle
                </a>
              )}
              {sacable && (
                <button
                  type="button"
                  onClick={() => {
                    setMenu(null);
                    onSacar(m);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50"
                >
                  <UserMinus className="size-4" /> Sacar del grupo
                </button>
              )}
            </PopoverContent>
          </Popover>
        );
      })}
      {puedeSumar && (
        <button
          type="button"
          aria-label="Sumar integrantes"
          title="Sumar integrantes"
          onClick={onSumar}
          className="ml-0.5 flex size-10 shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground/40 text-muted-foreground transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary"
        >
          <UserPlus className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
