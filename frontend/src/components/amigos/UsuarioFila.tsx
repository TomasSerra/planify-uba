import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { UsuarioPublico } from "@/lib/types";
import { UserAvatar, nombreVisible } from "./UserAvatar";

export function useNombreCarrera() {
  const { data } = useQuery({
    queryKey: ["carreras"],
    queryFn: () => api.listCarreras(),
    staleTime: Infinity,
  });
  return (slug: string | null) =>
    slug ? (data?.find((c) => c.slug === slug)?.nombre ?? null) : null;
}

export function UsuarioFila({
  usuario,
  acciones,
  accionesAlHover = false,
  className,
}: {
  usuario: UsuarioPublico;
  acciones?: ReactNode;
  // En listas largas las acciones aparecen al pasar el mouse (como en
  // Discord). En touch no hay hover: quedan siempre visibles.
  accionesAlHover?: boolean;
  className?: string;
}) {
  const nombreCarrera = useNombreCarrera();
  const carrera = nombreCarrera(usuario.carrera);
  return (
    <div
      className={cn(
        "group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-accent/60",
        className,
      )}
    >
      <UserAvatar usuario={usuario} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-foreground">
          {nombreVisible(usuario)}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {usuario.username && <span>@{usuario.username}</span>}
          {usuario.username && carrera && <span> · </span>}
          {carrera && <span>{carrera}</span>}
        </div>
      </div>
      {acciones && (
        <div
          className={cn(
            "flex shrink-0 items-center gap-1.5",
            accionesAlHover &&
              "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:transition-opacity [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100",
          )}
        >
          {acciones}
        </div>
      )}
    </div>
  );
}
