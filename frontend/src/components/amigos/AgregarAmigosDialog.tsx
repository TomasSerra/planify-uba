import { useState } from "react";
import { Check, Clock, Loader2, Search, UserPlus, X } from "lucide-react";
import { ApiError } from "@/lib/api";
import { useAlert } from "@/lib/alert";
import { useMe } from "@/lib/useMe";
import { useMinWidth } from "@/lib/useMinWidth";
import { useAccionAmigo, useBuscarUsuarios } from "@/lib/useAmigos";
import type { UsuarioBusqueda } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { CompartirLink } from "./CompartirLink";
import { UsuarioFila } from "./UsuarioFila";

// Tope de resultados del backend (BUSQUEDA_MAX). En un buscador no se pagina:
// si se llena el tope, se pide afinar la búsqueda.
const BUSQUEDA_MAX = 20;

function AccionBusqueda({ u }: { u: UsuarioBusqueda }) {
  const accion = useAccionAmigo();
  const showAlert = useAlert();
  const cargando = accion.isPending;

  const correr = (tipo: "enviar" | "aceptar") =>
    accion.mutate(
      { accion: tipo, uid: u.uid },
      {
        onError: (e) =>
          showAlert(
            e instanceof ApiError && e.status === 429
              ? {
                  title: "Llegaste al límite por hoy",
                  message:
                    "Mandaste muchas solicitudes en las últimas 24 horas. Probá de nuevo mañana o compartí tu link.",
                  variant: "warning",
                }
              : {
                  title: "No pudimos mandar la solicitud",
                  message: "Revisá tu conexión y volvé a intentar.",
                },
          ),
      },
    );

  switch (u.relacion) {
    case "amigos":
      return (
        <span className="flex items-center gap-1 px-2 text-xs font-medium text-emerald-600">
          <Check className="size-3.5" /> Amigos
        </span>
      );
    case "enviada":
      return (
        <span className="flex items-center gap-1 px-2 text-xs font-medium text-muted-foreground">
          <Clock className="size-3.5" /> Enviada
        </span>
      );
    case "recibida":
      return (
        <Button size="sm" onClick={() => correr("aceptar")} disabled={cargando}>
          {cargando ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Check className="size-4" />
          )}
          Aceptar
        </Button>
      );
    default:
      return (
        <Button
          size="sm"
          variant="outline"
          onClick={() => correr("enviar")}
          disabled={cargando}
        >
          {cargando ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <UserPlus className="size-4" />
          )}
          Agregar
        </Button>
      );
  }
}

function Contenido({ autoFocus }: { autoFocus: boolean }) {
  const [q, setQ] = useState("");
  const { data: me } = useMe();
  const { data, isFetching, isError, term } = useBuscarUsuarios(q);
  const buscando = term.length >= 2;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus={autoFocus}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Buscá por nombre o @usuario"
          aria-label="Buscar personas"
          className="flex h-11 w-full rounded-lg border border-input bg-white pl-9 pr-9 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-primary sm:text-sm"
        />
        {q && (
          <button
            type="button"
            onClick={() => setQ("")}
            aria-label="Borrar búsqueda"
            className="absolute right-2 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {buscando && (
        <div className="-mx-3 min-h-0 flex-1 overflow-y-auto wide:max-h-72">
          {isFetching && !data ? (
            <div className="space-y-2 px-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12 w-full rounded-xl" />
              ))}
            </div>
          ) : isError ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              No pudimos buscar. Probá de nuevo en un momento.
            </p>
          ) : data && data.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              No encontramos a nadie con “{term}”.
              <br />
              Mandale tu link para que se sume.
            </p>
          ) : (
            <>
              {data?.map((u) => (
                <UsuarioFila
                  key={u.uid}
                  usuario={u}
                  acciones={<AccionBusqueda u={u} />}
                />
              ))}
              {data && data.length >= BUSQUEDA_MAX && (
                <p className="px-3 py-3 text-center text-xs text-muted-foreground">
                  Mostramos los primeros {BUSQUEDA_MAX}. Si no está, sumá más
                  letras o buscalo por @usuario.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {me?.invite_code && (
        <div className="flex flex-col gap-2 border-t pt-4">
          <div>
            <div className="text-sm font-medium text-foreground">
              Invitá con tu link
            </div>
            <p className="text-xs text-muted-foreground">
              Quien lo abra queda como tu amigo al instante, sin solicitud.
            </p>
          </div>
          <CompartirLink code={me.invite_code} />
        </div>
      )}
    </div>
  );
}

// Dialog en desktop, Drawer en mobile (mismo criterio que el buscador de
// materias).
export function AgregarAmigosDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const wide = useMinWidth(821);

  if (wide) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Agregar amigos</DialogTitle>
            <DialogDescription>
              Sumá amigos para armar los horarios en grupo.
            </DialogDescription>
          </DialogHeader>
          {/* Montar sólo abierto limpia la búsqueda anterior. */}
          {open && <Contenido autoFocus />}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        showHandle={false}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="h-[calc(100dvh-16px)] max-h-[calc(100dvh-16px)] overflow-hidden rounded-t-2xl border-0"
      >
        <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-5">
          <div>
            <DrawerTitle className="text-lg font-semibold">
              Agregar amigos
            </DrawerTitle>
            <DrawerDescription className="text-sm text-muted-foreground">
              Sumá amigos para armar los horarios en grupo.
            </DrawerDescription>
          </div>
          <DrawerClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Cerrar"
              className="size-11 shrink-0 rounded-full border border-input bg-white"
            >
              <X className="size-4" />
            </Button>
          </DrawerClose>
        </div>
        <div
          className="flex min-h-0 flex-1 flex-col px-4"
          style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
        >
          {open && <Contenido autoFocus={false} />}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
