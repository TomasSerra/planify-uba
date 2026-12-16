import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  ChevronRight,
  Gem,
  Lock,
  Plus,
  UsersRound,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { useAlert } from "@/lib/alert";
import { usePaywall } from "@/lib/paywall";
import { useSubscription } from "@/lib/useSubscription";
import { useGrupos, nombreGrupo } from "@/lib/useGrupos";
import { useMe } from "@/lib/useMe";
import { usePaginado } from "@/lib/usePaginado";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ErrorState";
import { AvatarPile } from "@/components/amigos/UserAvatar";
import { ElegirAmigosDialog } from "./ElegirAmigosDialog";

export function useCrearGrupo() {
  const { isPaid } = useSubscription();
  const openPaywall = usePaywall();
  const [open, setOpen] = useState(false);
  return {
    abrir: () => (isPaid ? setOpen(true) : openPaywall("grupos")),
    dialog: <NuevoGrupoDialog open={open} onOpenChange={setOpen} />,
  };
}

function NuevoGrupoDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { getAccessTokenSilently } = useAuth();
  const { data: me } = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const showAlert = useAlert();
  const openPaywall = usePaywall();

  return (
    <ElegirAmigosDialog
      open={open}
      onOpenChange={onOpenChange}
      titulo="Nuevo grupo"
      descripcion="Elegí con quién vas a armar el cuatri. Cada uno pone sus filtros y Planify busca los horarios que les sirven a todos."
      max={5}
      conNombre
      confirmar="Crear grupo"
      carreraGrupo={me?.carrera}
      onConfirm={async (uids, nombre) => {
        try {
          const grupo = await api.crearGrupo(
            { nombre: nombre.trim() || null, miembros: uids },
            await getAccessTokenSilently(),
          );
          queryClient.invalidateQueries({ queryKey: ["grupos"] });
          onOpenChange(false);
          navigate(`/grupos/${grupo.id}`);
        } catch (e) {
          if (e instanceof ApiError && e.status === 403) {
            onOpenChange(false);
            openPaywall("grupos");
            return;
          }
          showAlert({
            title: "No pudimos crear el grupo",
            message: "Revisá tu conexión y volvé a intentar.",
          });
        }
      }}
    />
  );
}

// Cada fila de grupo es más alta que la de un amigo (pila de avatares + badges)
// y se suelen tener pocos grupos por cuatri: 8 entra en una pantalla.
const GRUPOS_POR_PAGINA = 8;

export function GruposLista() {
  const { user } = useAuth();
  const { isPaid } = useSubscription();
  const { data, isLoading, error, refetch, isFetching } = useGrupos();
  const crear = useCrearGrupo();
  const pag = usePaginado(data ?? [], GRUPOS_POR_PAGINA);

  let contenido;
  if (isLoading) {
    contenido = <Skeleton className="h-40 w-full rounded-2xl" />;
  } else if (error || !data) {
    contenido = (
      <Card>
        <CardContent className="py-6">
          <ErrorState
            title="No pudimos cargar tus grupos"
            description="Revisá tu conexión y volvé a intentar."
            onRetry={() => refetch()}
            retrying={isFetching}
          />
        </CardContent>
      </Card>
    );
  } else if (data.length === 0) {
    contenido = (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <UsersRound className="size-6" />
          </span>
          <div className="space-y-1">
            <div className="font-semibold">Armá el cuatri con tus amigos</div>
            <p className="mx-auto max-w-sm text-sm text-muted-foreground">
              Cada uno pone sus filtros y sus materias, y Planify busca planes
              donde cursan juntos las materias en común.
              {!isPaid &&
                " Crear grupos es Pro: si un amigo Pro te suma, entrás gratis."}
            </p>
          </div>
          <Button
            onClick={crear.abrir}
            className={
              isPaid
                ? "mt-1"
                : "mt-1 bg-[#EC990B] text-white hover:bg-[#EC990B]/90"
            }
          >
            {isPaid ? <Plus className="size-4" /> : <Gem className="size-4" />}
            Crear grupo
          </Button>
        </CardContent>
      </Card>
    );
  } else {
    contenido = (
      <div ref={pag.anclaRef} className="scroll-mt-4 space-y-3">
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={crear.abrir}>
            {isPaid ? (
              <Plus className="size-4" />
            ) : (
              <Gem className="size-4 text-[#EC990B]" />
            )}
            Nuevo grupo
          </Button>
        </div>
        <Card>
          <CardContent className="p-1.5">
            {pag.visibles.map((g) => (
              <Link
                key={g.id}
                to={`/grupos/${g.id}`}
                className="flex items-center gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-accent/60"
              >
                <AvatarPile usuarios={g.miembros} size="md" max={3} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {nombreGrupo(g, user?.uid)}
                    </span>
                    {g.novedades && (
                      <span
                        className="size-2 shrink-0 rounded-full bg-primary"
                        aria-label="Hay novedades"
                      />
                    )}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {g.miembros.length} personas ·{" "}
                    {g.n_materias === 0
                      ? "sin materias en común"
                      : `${g.n_materias} ${g.n_materias === 1 ? "materia" : "materias"} en común`}
                  </span>
                </span>
                {g.elegido && !g.solo_lectura && (
                  <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                    <CheckCircle2 className="size-3" /> Plan elegido
                  </span>
                )}
                {g.solo_lectura && (
                  <span className="flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                    <Lock className="size-3" /> Solo lectura
                  </span>
                )}
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            ))}
          </CardContent>
        </Card>
        <Pagination
          page={pag.pagina}
          totalPages={pag.totalPaginas}
          onPageChange={pag.irA}
        />
      </div>
    );
  }

  return (
    <>
      {contenido}
      {crear.dialog}
    </>
  );
}
