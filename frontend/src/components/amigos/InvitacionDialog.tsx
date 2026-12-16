import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Check, Link2Off, Loader2, UserPlus, Users } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { useMe } from "@/lib/useMe";
import { useAceptarInvitacion } from "@/lib/useAmigos";
import type { UsuarioPublico } from "@/lib/types";
import { Seo } from "@/components/Seo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { UserAvatar, nombreVisible } from "./UserAvatar";
import { useNombreCarrera } from "./UsuarioFila";

// Sin sesión, "Agregar" manda a crear la cuenta. El código queda acá para
// aceptarlo al volver (también sobrevive al fallback de login por redirect).
const PENDIENTE_KEY = "planify:invitacion-pendiente";

function leerPendiente(): string | null {
  try {
    return sessionStorage.getItem(PENDIENTE_KEY);
  } catch {
    return null;
  }
}

function setPendiente(code: string | null) {
  try {
    if (code) sessionStorage.setItem(PENDIENTE_KEY, code);
    else sessionStorage.removeItem(PENDIENTE_KEY);
  } catch {
    /* sin sessionStorage: se vuelve a tocar "Agregar" después del login */
  }
}

function primerNombre(u: UsuarioPublico) {
  return u.nombre?.trim().split(/\s+/)[0] || nombreVisible(u);
}

function Encabezado({
  usuario,
  badge,
}: {
  usuario: UsuarioPublico;
  badge?: "ok";
}) {
  const nombreCarrera = useNombreCarrera();
  const carrera = nombreCarrera(usuario.carrera);
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <span className="relative">
        <UserAvatar usuario={usuario} size="lg" />
        {badge === "ok" && (
          <span className="absolute -bottom-0.5 -right-0.5 flex size-6 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-white">
            <Check className="size-3.5" strokeWidth={3} />
          </span>
        )}
      </span>
      <div className="text-xs text-muted-foreground">
        {usuario.username && <span>@{usuario.username}</span>}
        {usuario.username && carrera && <span> · </span>}
        {carrera}
      </div>
    </div>
  );
}

export function InvitacionDialog() {
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const {
    user,
    isAuthenticated,
    isLoading: authLoading,
    openLogin,
    getAccessTokenSilently,
  } = useAuth();
  const { data: me } = useMe();
  const aceptar = useAceptarInvitacion();
  const [aceptadoCon, setAceptadoCon] = useState<UsuarioPublico | null>(null);
  const [errorAceptar, setErrorAceptar] = useState<
    "invalido" | "propio" | "otro" | null
  >(null);
  const [cerrado, setCerrado] = useState(false);
  const [pendiente, setPendienteState] = useState(
    () => leerPendiente() === code,
  );
  const marcarPendiente = (v: boolean) => {
    setPendiente(v ? code : null);
    setPendienteState(v);
  };

  const preview = useQuery({
    queryKey: ["invitacion", code, user?.uid ?? null],
    enabled: !authLoading && !!code,
    queryFn: async () =>
      api.getInvitacion(
        code,
        isAuthenticated ? await getAccessTokenSilently() : null,
      ),
  });

  // El perfil recién creado pasa por los modales forzados de nombre y
  // carrera; aceptamos recién cuando terminan.
  const perfilListo = isAuthenticated && !!me?.nombre && !!me?.carrera;

  useEffect(() => {
    if (!perfilListo || !pendiente || aceptar.isPending || aceptadoCon) return;
    marcarPendiente(false);
    aceptar.mutate(code, {
      onSuccess: (r) => setAceptadoCon(r.usuario),
      onError: (e) =>
        setErrorAceptar(
          e instanceof ApiError && e.status === 404
            ? "invalido"
            : e instanceof ApiError && e.status === 400
              ? "propio"
              : "otro",
        ),
    });
    // `aceptar` cambia de identidad en cada render: no va en las deps.
  }, [perfilListo, pendiente, code, aceptadoCon]);

  const cerrar = (destino = "/") => {
    marcarPendiente(false);
    setCerrado(true);
    navigate(destino, { replace: true });
  };

  const agregar = () => {
    setErrorAceptar(null);
    // Con sesión y perfil completo, el efecto de arriba lo acepta enseguida.
    marcarPendiente(true);
    if (!isAuthenticated) openLogin("signup");
  };

  // Mientras están los modales forzados del perfil, este se esconde para no
  // apilarse encima.
  const esperandoPerfil = isAuthenticated && pendiente && !perfilListo;
  const open = !cerrado && !esperandoPerfil;

  const invalido =
    errorAceptar === "invalido" ||
    (preview.error instanceof ApiError && preview.error.status === 404);
  const relacion = preview.data?.relacion;
  const usuario = aceptadoCon ?? preview.data?.usuario ?? null;

  let cuerpo: React.ReactNode;
  if (invalido) {
    cuerpo = (
      <>
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Link2Off className="size-6" />
        </span>
        <div className="space-y-1.5 text-center">
          <DialogTitle>Este link ya no funciona</DialogTitle>
          <DialogDescription>
            Revisá que esté bien copiado o pedile a tu amigo que te lo vuelva a
            mandar.
          </DialogDescription>
        </div>
        <Button onClick={() => cerrar()} className="w-full">
          Ir a Planify
        </Button>
      </>
    );
  } else if (preview.isError && !usuario && !aceptar.isPending) {
    cuerpo = (
      <>
        <div className="space-y-1.5 text-center">
          <DialogTitle>No pudimos cargar la invitación</DialogTitle>
          <DialogDescription>
            Revisá tu conexión y volvé a intentar.
          </DialogDescription>
        </div>
        <Button
          onClick={() => void preview.refetch()}
          disabled={preview.isFetching}
          className="w-full"
        >
          {preview.isFetching && <Loader2 className="size-4 animate-spin" />}
          Reintentar
        </Button>
      </>
    );
  } else if (preview.isLoading || !usuario || aceptar.isPending) {
    cuerpo = (
      <div className="flex flex-col items-center gap-3 py-8">
        <DialogTitle className="sr-only">Invitación</DialogTitle>
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
        {aceptar.isPending && (
          <DialogDescription>Agregando a tu amigo…</DialogDescription>
        )}
      </div>
    );
  } else if (relacion === "propio" || errorAceptar === "propio") {
    cuerpo = (
      <>
        <Encabezado usuario={usuario} />
        <div className="space-y-1.5 text-center">
          <DialogTitle>Este es tu link</DialogTitle>
          <DialogDescription>
            Compartilo con tus amigos: quien lo abra queda como tu amigo al
            instante.
          </DialogDescription>
        </div>
        <Button onClick={() => cerrar("/amigos")} className="w-full">
          <Users className="size-4" />
          Ver mis amigos
        </Button>
      </>
    );
  } else if (aceptadoCon || relacion === "amigos") {
    cuerpo = (
      <>
        <Encabezado usuario={usuario} badge="ok" />
        <div className="space-y-1.5 text-center">
          <DialogTitle>¡Ya son amigos con {primerNombre(usuario)}!</DialogTitle>
          <DialogDescription>
            Ahora pueden armar los horarios de cursada juntos.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-2">
          <Button onClick={() => cerrar("/amigos")} className="w-full">
            <Users className="size-4" />
            Ver mis amigos
          </Button>
          <Button variant="ghost" onClick={() => cerrar()} className="w-full">
            Seguir a Planify
          </Button>
        </div>
      </>
    );
  } else {
    cuerpo = (
      <>
        <Encabezado usuario={usuario} />
        <div className="space-y-1.5 text-center">
          <DialogTitle>{primerNombre(usuario)} te invitó a Planify</DialogTitle>
          <DialogDescription>
            Sumate como amigo para armar los horarios de cursada juntos.
          </DialogDescription>
        </div>
        {errorAceptar === "otro" && (
          <p className="text-center text-xs text-red-600">
            No pudimos agregarlo. Revisá tu conexión y volvé a intentar.
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Button onClick={agregar} size="lg" className="w-full">
            <UserPlus className="size-4" />
            {isAuthenticated
              ? `Agregar a ${primerNombre(usuario)}`
              : "Crear cuenta y agregar"}
          </Button>
          {!isAuthenticated && (
            <Button
              variant="ghost"
              onClick={() => {
                marcarPendiente(true);
                openLogin("signin");
              }}
              className="w-full"
            >
              Ya tengo cuenta
            </Button>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      <Seo
        title="Te invitaron a Planify"
        description="Sumate a Planify y armen juntos sus planes de cursada."
        path={`/i/${code}`}
        noindex
      />
      <Dialog open={open} onOpenChange={(v) => !v && cerrar()}>
        <DialogContent className="max-w-sm gap-5">{cuerpo}</DialogContent>
      </Dialog>
    </>
  );
}
