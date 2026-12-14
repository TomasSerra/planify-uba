import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2Off, Loader2, Users } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { useMe } from "@/lib/useMe";
import { grupoKey } from "@/lib/useGrupos";
import type { GrupoInvitacionPreview } from "@/lib/types";
import { Seo } from "@/components/Seo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { AvatarPile } from "@/components/amigos/UserAvatar";
import { useNombreCarrera } from "@/components/amigos/UsuarioFila";

type ErrorUnirse = "invalido" | "lleno" | "solo_lectura" | "otro";

function nombreDelGrupo(g: GrupoInvitacionPreview): string {
  if (g.nombre) return g.nombre;
  const nombres = g.miembros.map(
    (m) => m.nombre?.trim().split(/\s+/)[0] || m.username || "Alguien",
  );
  if (nombres.length <= 1) return `el grupo de ${nombres[0] ?? "tu amigo"}`;
  return `el grupo de ${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}`;
}

// Link /g/:code. Con sesión entra directo al grupo; sin sesión ofrece crear la
// cuenta (o entrar) y se une solo al volver, después de los modales forzados
// de nombre y carrera. El login por redirect vuelve a esta misma URL.
export function InvitacionGrupoDialog() {
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    user,
    isAuthenticated,
    isLoading: authLoading,
    openLogin,
    getAccessTokenSilently,
  } = useAuth();
  const { data: me } = useMe();
  const nombreCarrera = useNombreCarrera();
  const [error, setError] = useState<ErrorUnirse | null>(null);
  const [cerrado, setCerrado] = useState(false);
  const intentado = useRef(false);

  const preview = useQuery({
    queryKey: ["invitacion-grupo", code],
    enabled: !!code,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    queryFn: () => api.getInvitacionGrupo(code),
  });

  const unirse = useMutation({
    mutationFn: async () =>
      api.unirseAGrupo(code, await getAccessTokenSilently()),
    onSuccess: (grupo) => {
      queryClient.setQueryData(grupoKey(grupo.id, user?.uid), grupo);
      queryClient.invalidateQueries({ queryKey: ["grupos"] });
      navigate(`/grupos/${grupo.id}`, { replace: true });
    },
    onError: (e) =>
      setError(
        e instanceof ApiError && e.status === 404
          ? "invalido"
          : e instanceof ApiError && e.status === 409
            ? "lleno"
            : e instanceof ApiError && e.status === 403
              ? "solo_lectura"
              : "otro",
      ),
  });

  const perfilListo = isAuthenticated && !!me?.nombre && !!me?.carrera;

  useEffect(() => {
    if (!perfilListo || intentado.current) return;
    intentado.current = true;
    unirse.mutate();
    // `unirse` cambia de identidad en cada render: no va en las deps.
  }, [perfilListo]);

  const cerrar = () => {
    setCerrado(true);
    navigate("/", { replace: true });
  };

  // Mientras están los modales forzados del perfil, este se esconde para no
  // apilarse encima.
  const esperandoPerfil = isAuthenticated && !!me && !perfilListo;
  const open = !cerrado && !esperandoPerfil;

  const g = preview.data;
  const invalido =
    error === "invalido" ||
    (preview.error instanceof ApiError && preview.error.status === 404);
  const lleno = error === "lleno" || (!isAuthenticated && g?.lleno);
  const sinPro =
    error === "solo_lectura" || (!isAuthenticated && g?.solo_lectura);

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
            Revisá que esté bien copiado o pedile a quien te lo pasó que te lo
            vuelva a mandar.
          </DialogDescription>
        </div>
        <Button onClick={cerrar} className="w-full">
          Ir a Planify
        </Button>
      </>
    );
  } else if (lleno || sinPro) {
    cuerpo = (
      <>
        <div className="space-y-1.5 text-center">
          <DialogTitle>
            {lleno ? "El grupo ya está completo" : "El grupo no suma gente ahora"}
          </DialogTitle>
          <DialogDescription>
            {lleno
              ? "Los grupos son de hasta 6 personas. Pedile a alguien del grupo que te haga lugar."
              : "Nadie del grupo tiene Pro activo, así que no se pueden sumar integrantes."}
          </DialogDescription>
        </div>
        <Button onClick={cerrar} className="w-full">
          Ir a Planify
        </Button>
      </>
    );
  } else if (error === "otro" || (preview.isError && !g)) {
    cuerpo = (
      <>
        <div className="space-y-1.5 text-center">
          <DialogTitle>No pudimos sumarte al grupo</DialogTitle>
          <DialogDescription>
            Revisá tu conexión y volvé a intentar.
          </DialogDescription>
        </div>
        <Button
          onClick={() => {
            setError(null);
            if (perfilListo) unirse.mutate();
            else void preview.refetch();
          }}
          disabled={unirse.isPending || preview.isFetching}
          className="w-full"
        >
          {(unirse.isPending || preview.isFetching) && (
            <Loader2 className="size-4 animate-spin" />
          )}
          Reintentar
        </Button>
      </>
    );
  } else if (!g || authLoading || isAuthenticated) {
    // Con sesión no hay nada que elegir: se une solo y navega al grupo.
    cuerpo = (
      <div className="flex flex-col items-center gap-3 py-8">
        <DialogTitle className="sr-only">Invitación a un grupo</DialogTitle>
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
        {isAuthenticated && (
          <DialogDescription>Entrando al grupo…</DialogDescription>
        )}
      </div>
    );
  } else {
    const carrera = nombreCarrera(g.carrera);
    cuerpo = (
      <>
        <div className="flex flex-col items-center gap-2 text-center">
          <AvatarPile usuarios={g.miembros} max={5} size="md" />
          {carrera && (
            <div className="text-xs text-muted-foreground">{carrera}</div>
          )}
        </div>
        <div className="space-y-1.5 text-center">
          <DialogTitle>Te invitaron a {nombreDelGrupo(g)}</DialogTitle>
          <DialogDescription>
            Sumate para armar los horarios de cursada juntos: las materias en
            común en la misma comisión para todos.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-2">
          <Button
            onClick={() => openLogin("signup")}
            size="lg"
            className="w-full"
          >
            <Users className="size-4" />
            Crear cuenta y unirme
          </Button>
          <Button
            variant="ghost"
            onClick={() => openLogin("signin")}
            className="w-full"
          >
            Ya tengo cuenta
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <Seo
        title="Te invitaron a un grupo en Planify"
        description="Sumate al grupo y armen juntos sus planes de cursada."
        path={`/g/${code}`}
        noindex
      />
      <Dialog open={open} onOpenChange={(v) => !v && cerrar()}>
        <DialogContent className="max-w-sm gap-5">{cuerpo}</DialogContent>
      </Dialog>
    </>
  );
}
