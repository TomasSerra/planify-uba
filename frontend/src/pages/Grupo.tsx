import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bookmark,
  Filter,
  Gem,
  Loader2,
  LogIn,
  LogOut,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Sparkles,
  Trash2,
  BookOpen,
  ChevronDown,
  User,
  Users,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { useAlert } from "@/lib/alert";
import { usePaywall } from "@/lib/paywall";
import { useSubscription } from "@/lib/useSubscription";
import {
  grupoKey,
  marcarGrupoVisto,
  nombreGrupo,
  useGrupo,
  useGrupoMutation,
} from "@/lib/useGrupos";
import { useMiEstado } from "@/lib/useMiEstado";
import type {
  EstadoMiembro,
  GrupoDetalle,
  GrupoPlanResponse,
  MiembroGrupo,
  OpcionMateria,
  PlanGrupo,
  PlanVotado,
  PreferenciaMateria,
  Relajacion,
  ValorVoto,
} from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ErrorState";
import { Seo } from "@/components/Seo";
import { CalendarioPlanSkeleton } from "@/components/CalendarioPlanSkeleton";
import { useNombreCarrera } from "@/components/amigos/UsuarioFila";
import { ElegirAmigosDialog } from "@/components/grupos/ElegirAmigosDialog";
import { LinkGrupo } from "@/components/grupos/LinkGrupo";
import { MiembrosBar } from "@/components/grupos/MiembrosBar";
import {
  MateriasGrupo,
  type VistaMaterias,
} from "@/components/grupos/MateriasGrupo";
import {
  SelectorSegmentado,
  opcionesMiembros,
} from "@/components/grupos/SelectorSegmentado";
import { FiltrosGrupo } from "@/components/grupos/FiltrosGrupo";
import { ResultadosGrupo } from "@/components/grupos/ResultadosGrupo";
import { primerNombre } from "@/components/grupos/resumen";
import {
  BannerElegido,
  PlanesGuardados,
  pendientesDeVoto,
} from "@/components/grupos/PlanesGuardados";
import { DiagnosticoGrupo } from "@/components/grupos/DiagnosticoGrupo";

const MAX_INTEGRANTES = 6;
const NOMBRE_MAX = 60;
// Mismo tope que el backend (PLAN_NOMBRE_MAX en api/grupos.py).
const PLAN_NOMBRE_MAX = 80;

const ERRORES: Record<string, string> = {
  sin_oferta: "Esa materia no tiene oferta este cuatrimestre.",
  es_propia:
    'Alguien del grupo ya la tiene como propia. Que la saque de "Solo vos" y la suman en común.',
  max_materias: "Alguien del grupo pasaría las 10 materias.",
  materia_no_encontrada: "Esa materia no es de la carrera del grupo.",
  max_integrantes: `El grupo puede tener hasta ${MAX_INTEGRANTES} personas.`,
  no_amigos: "Sólo podés sumar a tus amigos.",
  pro_requerido: "Para sumar gente al grupo necesitás Pro.",
  solo_admin: "Sólo quien administra el grupo puede hacer eso.",
  solo_lectura: "El grupo está en solo lectura: nadie tiene Pro activo.",
  sin_materias: "Sumá al menos una materia para generar planes.",
  plan_desactualizado:
    "Cambiaron las materias en común desde que generaste: generen de nuevo y voten otra vez.",
  plan_invalido: "Ese plan ya no existe en la oferta. Generen de nuevo.",
  max_votados: "Ya guardaron muchos planes: saquen su like a alguno viejo.",
  guardar_con_dislike: 'Para guardar un plan tiene que servirte: tocá "Me sirve".',
};

// Cómo queda tu estado al aplicar una sugerencia del diagnóstico.
function aflojar(e: EstadoMiembro, r: Relajacion): EstadoMiembro {
  switch (r.tipo) {
    case "filtro":
      switch (r.filtro) {
        case "dias_excluidos":
          return { ...e, dias_excluidos: [] };
        case "franjas_excluidas":
          return { ...e, franjas_excluidas: [] };
        case "sedes_permitidas":
          return { ...e, sedes_permitidas: [] };
        case "max_bache_horas":
          return { ...e, max_bache_horas: null };
        case "dias_semana":
          return { ...e, min_dias_semana: null, max_dias_semana: null };
        case "horas_dia":
          return { ...e, min_horas_dia: null, max_horas_dia: null };
        case "solo_con_cupos":
          return { ...e, solo_con_cupos: false };
        default:
          return e;
      }
    case "preferencia": {
      const { [String(r.codigo)]: _sacada, ...resto } = e.preferencias;
      return { ...e, preferencias: resto };
    }
    case "propia":
      return { ...e, propias: e.propias.filter((p) => p.codigo !== r.codigo) };
    default:
      return e;
  }
}

function codigoError(e: unknown): string {
  return e instanceof ApiError ? e.message.replace(/^\d+\s*/, "") : "";
}

// Lo que había cuando se generó: sirve para avisar que alguien cambió algo.
interface Foto {
  estados: Record<string, string | null>;
  comunes: string;
  mio: string;
}

function foto(grupo: GrupoDetalle, mio: unknown): Foto {
  return {
    estados: Object.fromEntries(
      grupo.miembros.map((m) => [m.usuario.uid, m.estado_updated_at]),
    ),
    comunes: grupo.materias
      .map((m) => m.codigo)
      .sort()
      .join(","),
    mio: JSON.stringify(mio),
  };
}

function Confirmar({
  open,
  onOpenChange,
  titulo,
  descripcion,
  accion,
  destructiva = true,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  titulo: string;
  descripcion: string;
  accion: string;
  destructiva?: boolean;
  onConfirm: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(v) => !pending && onOpenChange(v)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{descripcion}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancelar
          </Button>
          <Button
            variant={destructiva ? "destructive" : "default"}
            disabled={pending}
            onClick={async () => {
              setPending(true);
              try {
                await onConfirm();
                onOpenChange(false);
              } finally {
                setPending(false);
              }
            }}
          >
            {pending && <Loader2 className="size-4 animate-spin" />}
            {accion}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RenombrarDialog({
  onOpenChange,
  actual,
  onGuardar,
  titulo = "Nombre del grupo",
  descripcion = "Si lo dejás vacío se muestran los nombres de los integrantes.",
  placeholder = "Ej.: Los de Freud",
  max = NOMBRE_MAX,
  permitirOmitir = false,
}: {
  onOpenChange: (v: boolean) => void;
  actual: string | null;
  onGuardar: (nombre: string | null) => Promise<void | false>;
  titulo?: string;
  descripcion?: string;
  placeholder?: string;
  max?: number;
  permitirOmitir?: boolean;
}) {
  const [valor, setValor] = useState(actual ?? "");
  const [pending, setPending] = useState(false);
  const nombre = valor.trim() || null;

  async function guardar(nombre: string | null) {
    if (pending) return;
    setPending(true);
    try {
      if ((await onGuardar(nombre)) !== false) onOpenChange(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !pending && onOpenChange(v)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{descripcion}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (nombre || !permitirOmitir) void guardar(nombre);
          }}
        >
          <Input
            aria-label="Nombre"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            maxLength={max}
            placeholder={placeholder}
            disabled={pending}
            autoFocus
            className="text-base sm:text-sm"
          />
          <div className={permitirOmitir ? "flex flex-col gap-2 sm:flex-row sm:justify-end" : "grid"}>
            {permitirOmitir && (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => void guardar(null)}
              >
                Omitir
              </Button>
            )}
            <Button type="submit" disabled={pending || (permitirOmitir && !nombre)}>
              {pending && <Loader2 className="size-4 animate-spin" />}
              Guardar
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Cargando() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-60" />
      <div className="flex gap-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-40 rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-6 wide:grid-cols-[1.1fr_1fr]">
        <Skeleton className="h-96 rounded-2xl" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    </div>
  );
}

export function Grupo() {
  const { id: idParam } = useParams();
  const id = idParam ?? "";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    user,
    isAuthenticated,
    isLoading: authLoading,
    openLogin,
    getAccessTokenSilently,
  } = useAuth();
  const { isPaid, isLoading: subLoading } = useSubscription();
  const openPaywall = usePaywall();
  const showAlert = useAlert();
  const nombreCarrera = useNombreCarrera();
  const { data: grupo, isLoading, error, refetch } = useGrupo(id);
  const { estado, setEstado, leer, flush, guardando } = useMiEstado(grupo);

  const { data: materiasLista } = useQuery({
    queryKey: ["materias", grupo?.carrera],
    enabled: !!grupo,
    staleTime: Infinity,
    queryFn: () => api.listMateriasCached(grupo!.carrera),
  });

  const [resultado, setResultado] = useState<GrupoPlanResponse | null>(null);
  const [encabezado, setEncabezado] = useState<HTMLDivElement | null>(null);
  const [altoEncabezado, setAltoEncabezado] = useState(0);
  const calendarioRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!encabezado) return;
    const medir = () => setAltoEncabezado(encabezado.offsetHeight);
    medir();
    const observer = new ResizeObserver(medir);
    observer.observe(encabezado);
    return () => observer.disconnect();
  }, [encabezado]);

  useEffect(() => {
    if (resultado?.planes.length) {
      calendarioRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }
  }, [resultado]);

  const [generadoCon, setGeneradoCon] = useState<Foto | null>(null);
  const [generacion, setGeneracion] = useState(0);
  const visita = useId();
  const [generando, setGenerando] = useState(false);
  const [errorGenerar, setErrorGenerar] = useState(false);
  const [materiasOpen, setMateriasOpen] = useState(true);
  const [filtrosOpen, setFiltrosOpen] = useState(false);
  const [vistaMaterias, setVistaMaterias] = useState<VistaMaterias>("comun");
  const [filtrosDe, setFiltrosDe] = useState<string | null>(null);
  const [sacarMateria, setSacarMateria] = useState<{
    codigo: number;
    nombre: string;
  } | null>(null);
  const [sacarMiembro, setSacarMiembro] = useState<MiembroGrupo | null>(null);
  const [salir, setSalir] = useState(false);
  const [eliminar, setEliminar] = useState(false);
  const [renombrar, setRenombrar] = useState(false);
  const [sumar, setSumar] = useState(false);
  const [menu, setMenu] = useState(false);
  const [votoPendiente, setVotoPendiente] = useState<string | null>(null);
  const [guardadosOpen, setGuardadosOpen] = useState(false);
  const [borrarPlan, setBorrarPlan] = useState<PlanVotado | null>(null);
  const [guardarPlan, setGuardarPlan] = useState<PlanGrupo | null>(null);
  const [renombrarPlan, setRenombrarPlan] = useState<PlanVotado | null>(null);

  const alertar = (titulo: string) => (e: unknown) =>
    showAlert({
      title: titulo,
      message:
        ERRORES[codigoError(e)] ?? "Revisá tu conexión y volvé a intentar.",
    });

  const sumarComun = useGrupoMutation(id, (codigo: number, token) =>
    api.sumarMateriaGrupo(id, codigo, token),
  );
  const sacarComun = useGrupoMutation(id, (codigo: number, token) =>
    api.sacarMateriaGrupo(id, codigo, token),
  );
  const renombrarMut = useGrupoMutation(id, (nombre: string | null, token) =>
    api.renombrarGrupo(id, nombre, token),
  );
  const sumarMiembros = useGrupoMutation(id, (uids: string[], token) =>
    api.sumarMiembros(id, uids, token),
  );
  const votar = useGrupoMutation(
    id,
    (
      v: { comunes: OpcionMateria[]; valor: ValorVoto; nombre?: string | null },
      token,
    ) => api.votarPlan(id, v.comunes, v.valor, token, v.nombre),
  );
  const quitarVoto = useGrupoMutation(id, (key: string, token) =>
    api.quitarVoto(id, key, token),
  );
  const borrarPlanMut = useGrupoMutation(id, (key: string, token) =>
    api.borrarPlanGrupo(id, key, token),
  );
  const renombrarPlanMut = useGrupoMutation(
    id,
    (v: { key: string; nombre: string | null }, token) =>
      api.renombrarPlanGrupo(id, v.key, v.nombre, token),
  );

  function votarPlan(key: string, comunes: OpcionMateria[], valor: ValorVoto) {
    setVotoPendiente(key);
    votar.mutate({ comunes, valor }, {
      onError: alertar("No pudimos guardar tu voto"),
      onSettled: () => setVotoPendiente(null),
    });
  }

  function quitarMiVoto(key: string) {
    setVotoPendiente(key);
    quitarVoto.mutate(key, {
      onError: alertar("No pudimos sacar tu voto"),
      onSettled: () => setVotoPendiente(null),
    });
  }

  const porCodigo = useMemo(
    () => new Map((materiasLista ?? []).map((m) => [m.codigo, m.nombre])),
    [materiasLista],
  );
  const nombreMateria = (codigo: number) =>
    grupo?.materias.find((m) => m.codigo === codigo)?.nombre ??
    porCodigo.get(codigo) ??
    `Materia ${codigo}`;

  const miUid = user?.uid ?? "";

  // Qué cambió desde el último "Generar".
  const cambios = useMemo(() => {
    if (!grupo || !generadoCon)
      return { otros: [] as string[], comunes: false, mio: false };
    const otros = grupo.miembros
      .filter(
        (m) =>
          m.usuario.uid !== miUid &&
          generadoCon.estados[m.usuario.uid] !== m.estado_updated_at,
      )
      .map((m) => primerNombre(m.usuario.nombre));
    return {
      otros,
      comunes:
        generadoCon.comunes !==
        grupo.materias
          .map((m) => m.codigo)
          .sort()
          .join(","),
      mio: generadoCon.mio !== JSON.stringify(estado),
    };
  }, [grupo, generadoCon, miUid, estado]);
  const hayCambios = cambios.otros.length > 0 || cambios.comunes || cambios.mio;

  async function generar() {
    if (!grupo) return;
    setGenerando(true);
    setErrorGenerar(false);
    try {
      if (!(await flush())) return;
      const { grupo: actual, ...resp } = await api.generarPlanesGrupo(
        grupo.id,
        await getAccessTokenSilently(),
      );
      // El grupo con el que se generó: muestra lo que cambiaron los demás y
      // la foto queda alineada exactamente con los planes.
      queryClient.setQueryData(grupoKey(grupo.id, user?.uid), actual);
      marcarGrupoVisto(queryClient, grupo.id, user?.uid);
      setGeneradoCon(foto(actual, leer()));
      setResultado(resp);
      setGeneracion((n) => n + 1);
    } catch (e) {
      const codigo = codigoError(e);
      if (codigo && ERRORES[codigo]) {
        alertar("No pudimos generar los planes")(e);
        void refetch();
      } else {
        setErrorGenerar(true);
      }
    } finally {
      setGenerando(false);
    }
  }

  function aplicarSugerencia(r: Relajacion) {
    setEstado((e) => aflojar(e, r));
    void generar();
  }

  // La saca de las en común y la suma a tus propias, con lo que ya habías
  // filtrado para ella.
  async function pasarAPropia(codigo: number) {
    try {
      await sacarComun.mutateAsync(codigo);
    } catch (e) {
      alertar("No pudimos pasarla a tus materias")(e);
      return;
    }
    setEstado((e) => {
      const { [String(codigo)]: pref, ...resto } = e.preferencias as Record<
        string,
        PreferenciaMateria | undefined
      >;
      const propia = pref
        ? { codigo, ...pref }
        : {
            codigo,
            catedra_id: null,
            profesores: null,
            sede: null,
            comision_codigo: null,
          };
      return {
        ...e,
        preferencias: resto as EstadoMiembro["preferencias"],
        propias: [propia, ...e.propias],
      };
    });
    void generar();
  }

  async function irseDelGrupo(uid: string) {
    try {
      await api.sacarMiembro(id, uid, await getAccessTokenSilently());
    } catch (e) {
      alertar(
        uid === miUid
          ? "No pudimos sacarte del grupo"
          : "No pudimos sacarlo del grupo",
      )(e);
      void refetch();
      throw e;
    }
    queryClient.invalidateQueries({ queryKey: ["grupos"] });
    queryClient.invalidateQueries({ queryKey: ["me"] });
    if (uid === miUid) {
      queryClient.removeQueries({ queryKey: grupoKey(id, user?.uid) });
      navigate("/amigos/grupos");
    } else {
      void refetch();
    }
  }

  async function eliminarGrupo() {
    try {
      await api.eliminarGrupo(id, await getAccessTokenSilently());
    } catch (e) {
      alertar("No pudimos eliminar el grupo")(e);
      void refetch();
      throw e;
    }
    queryClient.invalidateQueries({ queryKey: ["grupos"] });
    queryClient.invalidateQueries({ queryKey: ["me"] });
    queryClient.removeQueries({ queryKey: grupoKey(id, user?.uid) });
    navigate("/amigos/grupos");
  }

  const seo = (
    <Seo
      title="Grupo | Planify"
      description="Armá tu plan de cursada con tus amigos."
      path={`/grupos/${idParam}`}
      noindex
    />
  );

  const volver = (
    <Link
      to="/amigos/grupos"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      Grupos
    </Link>
  );

  if (authLoading || (isAuthenticated && isLoading)) {
    return (
      <main className="container space-y-6 pb-8 pt-6">
        {seo}
        <Cargando />
      </main>
    );
  }

  if (!isAuthenticated) {
    return (
      <main className="container space-y-6 pb-8 pt-6">
        {seo}
        <Card>
          <CardContent className="flex flex-col items-center gap-4 py-12 text-center text-sm text-muted-foreground">
            <p>
              Iniciá sesión para ver el grupo y armar el plan con tus amigos.
            </p>
            <Button onClick={() => openLogin("signin")}>
              <LogIn className="size-4" />
              Iniciar sesión
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (error || !grupo) {
    // 422: el id de la URL no es un UUID válido.
    const noExiste =
      error instanceof ApiError && (error.status === 404 || error.status === 422);
    return (
      <main className="container space-y-6 pb-8 pt-6">
        {seo}
        {volver}
        <Card>
          <CardContent className="py-8">
            {noExiste ? (
              <div className="space-y-2 text-center text-sm">
                <p className="font-medium">
                  Este grupo no existe o ya no sos parte
                </p>
                <p className="text-muted-foreground">
                  Pedile a alguien del grupo que te vuelva a sumar.
                </p>
              </div>
            ) : (
              <ErrorState
                title="No pudimos cargar el grupo"
                description="Revisá tu conexión y volvé a intentar."
                onRetry={() => void refetch()}
              />
            )}
          </CardContent>
        </Card>
      </main>
    );
  }

  const soloLectura = grupo.solo_lectura;
  const puedeSumar =
    isPaid && !soloLectura && grupo.miembros.length < MAX_INTEGRANTES;
  const hayMaterias =
    grupo.materias.some((m) => m.con_oferta) ||
    (estado?.propias.length ?? 0) > 0 ||
    grupo.miembros.some(
      (m) => m.usuario.uid !== miUid && m.estado.propias.length > 0,
    );
  const titulo = nombreGrupo(
    {
      nombre: grupo.nombre,
      miembros: grupo.miembros.map((m) => ({
        uid: m.usuario.uid,
        nombre: m.usuario.nombre,
      })),
    },
    miUid,
  );
  const nMaterias = grupo.materias.length + (estado?.propias.length ?? 0);
  // Si el que estabas mirando salió del grupo, volvés a los tuyos.
  const filtrosVisto =
    filtrosDe && grupo.miembros.some((m) => m.usuario.uid === filtrosDe)
      ? filtrosDe
      : miUid;


  const pendientes = pendientesDeVoto(grupo, miUid);
  const menuGrupo = (
    <Popover open={menu} onOpenChange={setMenu}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Opciones del grupo">
          <MoreHorizontal className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-52 p-1.5">
        {grupo.soy_admin && !soloLectura && (
          <button
            type="button"
            onClick={() => {
              setMenu(false);
              setRenombrar(true);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
          >
            <Pencil className="size-4" /> Cambiar nombre
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setMenu(false);
            setSalir(true);
          }}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50"
        >
          <LogOut className="size-4" /> Salir del grupo
        </button>
        {grupo.soy_admin && (
          <button
            type="button"
            onClick={() => {
              setMenu(false);
              setEliminar(true);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50"
          >
            <Trash2 className="size-4" /> Eliminar grupo
          </button>
        )}
      </PopoverContent>
    </Popover>
  );

  const guardadosBtn = (
    <Button
      variant="outline"
      onClick={() => setGuardadosOpen(true)}
      aria-label={`Planes guardados (${grupo.planes_votados.length})`}
      className="relative h-11 shrink-0 rounded-2xl px-3.5 wide:h-auto"
    >
      <Bookmark className="size-4" />
      <span className="hidden sm:inline">Guardados</span>
      <span className="rounded-full bg-muted px-1.5 text-xs font-semibold text-muted-foreground">
        {grupo.planes_votados.length}
      </span>
      {pendientes > 0 && (
        <span
          className="absolute -right-1 -top-1 size-3 rounded-full bg-primary ring-2 ring-background"
          title="Te falta votar"
        />
      )}
    </Button>
  );

  const generarBtn = (
    <Button
      size="lg"
      onClick={generar}
      disabled={generando || soloLectura || !hayMaterias || !estado}
      className="flex-1 bg-gradient-to-r from-primary to-[#C72A88] text-primary-foreground hover:opacity-90 wide:flex-none"
    >
      {generando ? (
        <Loader2 className="size-4 animate-spin" />
      ) : resultado && hayCambios ? (
        <RefreshCw className="size-4" />
      ) : (
        <Sparkles className="size-4" />
      )}
      {generando
        ? "Generando..."
        : resultado && hayCambios
          ? "Volver a generar"
          : "Generar planes"}
    </Button>
  );

  return (
    <div className="flex flex-1 flex-col">
      {seo}
      <main
        className="container flex flex-1 flex-col gap-6 pb-28 pt-4 wide:pb-8 wide:pt-0"
        style={{ "--grupo-header-h": `${altoEncabezado}px` } as CSSProperties}
      >
        <div
          ref={setEncabezado}
          className="flex flex-col gap-3 wide:sticky wide:top-0 wide:z-30 wide:gap-2 wide:bg-background wide:pb-4 wide:pt-3 wide:after:pointer-events-none wide:after:absolute wide:after:inset-x-0 wide:after:top-full wide:after:h-6 wide:after:bg-gradient-to-b wide:after:from-background wide:after:to-transparent wide:after:content-['']"
        >
          <div className="flex items-center justify-between gap-3">
            {volver}
            {menuGrupo}
          </div>

          <div className="flex flex-col gap-x-4 gap-y-3 wide:flex-row wide:flex-wrap wide:items-center wide:justify-between">
            <div className="min-w-0 flex-1 wide:min-w-[12rem]">
              <div className="flex items-center justify-between gap-3 wide:block">
                <h1 className="min-w-0 break-words text-xl font-semibold tracking-tight">
                  {titulo}
                </h1>
                <div className="wide:hidden">{guardadosBtn}</div>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {nombreCarrera(grupo.carrera) ?? "Plan en grupo"}
                <span className="hidden wide:inline">
                  {" · "}{grupo.miembros.length}{" "}
                  {grupo.miembros.length === 1 ? "persona" : "personas"}
                </span>
                {guardando && <span className="ml-2 text-xs">· Guardando…</span>}
              </p>
            </div>
            <div className="flex min-w-0 max-w-full items-stretch gap-2">
              <MiembrosBar
                grupo={grupo}
                puedeSumar={puedeSumar}
                onSumar={() => setSumar(true)}
                onSacar={setSacarMiembro}
              />
              <div className="hidden wide:contents">{guardadosBtn}</div>
            </div>
          </div>
        </div>

        {grupo.elegido && <BannerElegido grupo={grupo} miUid={miUid} />}

        <div className="flex flex-col gap-6 wide:h-[calc(100dvh-var(--grupo-header-h)-2.5rem)]">
          {soloLectura && (
            <div className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium text-amber-900">
                  Nadie del grupo tiene Pro activo
                </p>
                <p className="mt-0.5 text-amber-800">
                  Pueden ver todo, pero para editar y generar planes alguien
                  tiene que tener Pro.
                </p>
              </div>
              {!isPaid && (
                <Button
                  onClick={() => openPaywall("grupos")}
                  className="shrink-0 bg-[#EC990B] text-white hover:bg-[#EC990B]/90"
                >
                  <Gem className="size-4" />
                  Hacete Pro
                </Button>
              )}
            </div>
          )}

          {resultado &&
            hayCambios &&
            !generando &&
            (cambios.otros.length > 0 || cambios.comunes) && (
              <div className="flex flex-col gap-2 rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <p>
                  {cambios.otros.length > 0
                    ? `${cambios.otros.join(", ")} ${cambios.otros.length === 1 ? "cambió sus filtros" : "cambiaron sus filtros"}`
                    : "Cambiaron las materias en común"}{" "}
                  desde que generaste.
                </p>
                <button
                  type="button"
                  onClick={generar}
                  disabled={soloLectura}
                  className="self-start text-sm font-medium text-primary hover:underline sm:self-auto"
                >
                  Volver a generar
                </button>
              </div>
            )}

          {estado ? (
            <fieldset disabled={soloLectura} className="contents">
              <div className="flex flex-col gap-3 wide:grid wide:min-h-0 wide:flex-1 wide:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] wide:grid-rows-[minmax(0,1fr)] wide:gap-6">
                <div className="flex min-w-0 flex-col gap-3 wide:min-h-0">
                  <Card className="wide:flex wide:min-h-0 wide:flex-1 wide:flex-col">
                    <CardHeader
                      className={
                        materiasOpen ? "shrink-0" : "shrink-0 pb-6 wide:pb-4"
                      }
                    >
                      <CardTitle className="mb-2 hidden wide:block">Materias</CardTitle>
                      <button
                        type="button"
                        onClick={() => setMateriasOpen((v) => !v)}
                        className="flex w-full items-center gap-2 text-left wide:hidden"
                      >
                        <ChevronDown
                          className={
                            "size-5 shrink-0 text-muted-foreground transition-transform " +
                            (materiasOpen ? "rotate-180" : "")
                          }
                        />
                        <BookOpen className="size-4 shrink-0 text-foreground" />
                        <CardTitle>Materias</CardTitle>
                        <span className="flex-1" />
                        {!materiasOpen && (
                          <span className="text-sm text-muted-foreground">
                            {nMaterias}{" "}
                            {nMaterias === 1 ? "materia" : "materias"}
                          </span>
                        )}
                      </button>
                      <SelectorSegmentado
                        fullWidthOnMobile
                        className={
                          materiasOpen ? "pt-3 wide:pt-0" : "hidden wide:flex"
                        }
                        opciones={[
                          {
                            value: "comun",
                            label: `En común · ${grupo.materias.length}`,
                            icono: (
                              <span className="flex size-5 items-center justify-center">
                                <Users className="size-3.5" />
                              </span>
                            ),
                          },
                          {
                            value: "propias",
                            label: `Tuyas · ${estado.propias.length}`,
                            icono: (
                              <span className="flex size-5 items-center justify-center">
                                <User className="size-3.5" />
                              </span>
                            ),
                          },
                        ]}
                        value={vistaMaterias}
                        onChange={(v) => setVistaMaterias(v as VistaMaterias)}
                      />
                    </CardHeader>
                    <CardContent
                      className={
                        (materiasOpen ? "block" : "hidden wide:block") +
                        " wide:min-h-0 wide:flex-1 wide:overflow-y-auto"
                      }
                    >
                      <MateriasGrupo
                        vista={vistaMaterias}
                        grupo={grupo}
                        estado={estado}
                        onEstado={setEstado}
                        materiasLista={materiasLista}
                        miUid={miUid}
                        onSumarComun={(m) =>
                          sumarComun.mutate(m.codigo, {
                            onError: alertar("No pudimos sumar la materia"),
                          })
                        }
                        onSacarComun={(codigo, nombre) =>
                          setSacarMateria({ codigo, nombre })
                        }
                      />
                    </CardContent>
                  </Card>
                  <div className="hidden shrink-0 flex-wrap items-center justify-between gap-3 wide:flex">
                    <p className="flex-1 text-sm text-muted-foreground">
                      {hayMaterias
                        ? "Las materias en común caen en la misma comisión para todos."
                        : "Sumá al menos una materia para generar planes."}
                    </p>
                    {generarBtn}
                  </div>
                </div>

                <Card className="flex min-h-0 min-w-0 flex-col overflow-hidden">
                  <CardHeader
                    className={
                      filtrosOpen ? "shrink-0" : "shrink-0 pb-6 wide:pb-4"
                    }
                  >
                      <CardTitle className="mb-2 hidden wide:block">Filtros</CardTitle>
                    <button
                      type="button"
                      onClick={() => setFiltrosOpen((v) => !v)}
                      className="flex w-full items-center gap-2 text-left wide:hidden"
                    >
                      <ChevronDown
                        className={
                          "size-5 shrink-0 text-muted-foreground transition-transform " +
                          (filtrosOpen ? "rotate-180" : "")
                        }
                      />
                      <Filter className="size-4 shrink-0 text-foreground" />
                      <CardTitle>Filtros</CardTitle>
                    </button>
                    <SelectorSegmentado
                      fullWidthOnMobile
                      className={
                        filtrosOpen ? "pt-3 wide:pt-0" : "hidden wide:flex"
                      }
                      opciones={opcionesMiembros(grupo.miembros, miUid)}
                      value={filtrosVisto}
                      onChange={setFiltrosDe}
                    />
                  </CardHeader>
                  <CardContent
                    className={
                      (filtrosOpen ? "flex" : "hidden wide:flex") +
                      " min-h-0 flex-1 flex-col overflow-y-auto"
                    }
                  >
                    <FiltrosGrupo
                      grupo={grupo}
                      estado={estado}
                      onEstado={setEstado}
                      miUid={miUid}
                      verUid={filtrosVisto}
                      isPaid={isPaid}
                      isLoading={subLoading}
                      onUpgrade={() => openPaywall("filtros")}
                    />
                  </CardContent>
                </Card>
              </div>
            </fieldset>
          ) : (
            <Cargando />
          )}
        </div>

        {errorGenerar && (
          <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
            <ErrorState
              title="No pudimos generar los planes"
              description="Revisá tu conexión y volvé a intentar."
              onRetry={generar}
              retrying={generando}
              className="py-2"
            />
          </div>
        )}

        {generando && (
          <Card>
            <CardHeader>
              <CardTitle>Calendario</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Buscando planes que les sirvan a todos…
              </p>
            </CardHeader>
            <CardContent>
              <CalendarioPlanSkeleton />
            </CardContent>
          </Card>
        )}

        {!generando && resultado && (
          <div
            ref={calendarioRef}
            className="wide:scroll-mt-[calc(var(--grupo-header-h)+1rem)]"
          >
            <ResultadosGrupo
              key={generacion}
              resultado={resultado}
              grupo={grupo}
              miUid={miUid}
              nombreMateria={nombreMateria}
              votoPendiente={votoPendiente}
              onGuardar={setGuardarPlan}
              onQuitar={async (p) => {
                await borrarPlanMut
                  .mutateAsync(p.key)
                  .catch(alertar("No pudimos sacar el plan de guardados"));
              }}
              diagnostico={
                resultado.planes.length === 0 && !soloLectura ? (
                  <DiagnosticoGrupo
                    grupo={grupo}
                    intento={`${visita}-${generacion}`}
                    miUid={miUid}
                    nombreMateria={nombreMateria}
                    onAplicar={aplicarSugerencia}
                    onSacarComun={(codigo) =>
                      setSacarMateria({ codigo, nombre: nombreMateria(codigo) })
                    }
                    onPasarAPropia={(codigo) => void pasarAPropia(codigo)}
                  />
                ) : null
              }
            />
          </div>
        )}

      </main>

      <PlanesGuardados
        open={guardadosOpen}
        onOpenChange={setGuardadosOpen}
        grupo={grupo}
        miUid={miUid}
        nombreMateria={nombreMateria}
        pendingKey={votoPendiente}
        onVotar={(p, valor) => votarPlan(p.key, p.comunes, valor)}
        onQuitar={quitarMiVoto}
        onRenombrar={setRenombrarPlan}
        onBorrar={setBorrarPlan}
      />

      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur wide:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="container flex items-center gap-2 pb-5 pt-3">
          {generarBtn}
        </div>
      </div>

      <Confirmar
        open={sacarMateria !== null}
        onOpenChange={(v) => !v && setSacarMateria(null)}
        titulo={`¿Sacar ${sacarMateria?.nombre ?? "la materia"}?`}
        descripcion="Deja de estar en común para todo el grupo. Si alguien la quiere cursar igual, la puede sumar como propia."
        accion="Sacar"
        onConfirm={async () => {
          if (!sacarMateria) return;
          await sacarComun
            .mutateAsync(sacarMateria.codigo)
            .catch(alertar("No pudimos sacar la materia"));
        }}
      />
      <Confirmar
        open={sacarMiembro !== null}
        onOpenChange={(v) => !v && setSacarMiembro(null)}
        titulo={`¿Sacar a ${primerNombre(sacarMiembro?.usuario.nombre)} del grupo?`}
        descripcion="Se borran sus filtros y materias propias de este grupo. Las materias en común quedan."
        accion="Sacar"
        onConfirm={async () => {
          if (sacarMiembro)
            await irseDelGrupo(sacarMiembro.usuario.uid).catch(() => {});
        }}
      />
      <Confirmar
        open={borrarPlan !== null}
        onOpenChange={(v) => !v && setBorrarPlan(null)}
        titulo="¿Eliminar el plan guardado?"
        descripcion="Se borra para todo el grupo, con sus votos."
        accion="Eliminar"
        onConfirm={async () => {
          if (!borrarPlan) return;
          await borrarPlanMut
            .mutateAsync(borrarPlan.key)
            .catch(alertar("No pudimos eliminar el plan"));
        }}
      />
      <Confirmar
        open={salir}
        onOpenChange={setSalir}
        titulo="¿Salir del grupo?"
        descripcion={
          grupo.miembros.length === 1
            ? "Sos la única persona del grupo: al salir se borra."
            : "Se borran tus filtros y materias propias de este grupo. Para volver, alguien con Pro te tiene que sumar."
        }
        accion="Salir"
        onConfirm={async () => {
          await irseDelGrupo(miUid).catch(() => {});
        }}
      />
      <Confirmar
        open={eliminar}
        onOpenChange={setEliminar}
        titulo="¿Eliminar el grupo?"
        descripcion="Se borra para todos los integrantes, con sus materias, filtros, planes guardados y votos. No se puede deshacer."
        accion="Eliminar"
        onConfirm={async () => {
          await eliminarGrupo().catch(() => {});
        }}
      />
      {renombrar && (
        <RenombrarDialog
          onOpenChange={setRenombrar}
          actual={grupo.nombre}
          onGuardar={async (nombre) => {
            await renombrarMut
              .mutateAsync(nombre)
              .catch(alertar("No pudimos cambiar el nombre"));
          }}
        />
      )}
      {guardarPlan && (
        <RenombrarDialog
          onOpenChange={(v) => !v && setGuardarPlan(null)}
          actual={null}
          titulo="Guardar plan en el grupo"
          descripcion="Podés ponerle un nombre para que todos lo reconozcan."
          placeholder="Ej.: Viernes libres"
          max={PLAN_NOMBRE_MAX}
          permitirOmitir
          onGuardar={async (nombre) => {
            try {
              await votar.mutateAsync({
                comunes: guardarPlan.comunes,
                valor: 1,
                nombre,
              });
            } catch (e) {
              alertar("No pudimos guardar el plan")(e);
              return false;
            }
          }}
        />
      )}
      {renombrarPlan && (
        <RenombrarDialog
          onOpenChange={(v) => !v && setRenombrarPlan(null)}
          actual={renombrarPlan.nombre}
          titulo="Nombre del plan"
          descripcion="Lo ve todo el grupo. Si lo dejás vacío vuelve a mostrar quién lo guardó."
          placeholder="Ej.: Viernes libres"
          max={PLAN_NOMBRE_MAX}
          onGuardar={async (nombre) => {
            await renombrarPlanMut
              .mutateAsync({ key: renombrarPlan.key, nombre })
              .catch(alertar("No pudimos cambiar el nombre del plan"));
          }}
        />
      )}
      <ElegirAmigosDialog
        open={sumar}
        onOpenChange={setSumar}
        titulo="Sumar al grupo"
        descripcion="Mandales el link o elegí a quién de tus amigos sumar."
        arriba={grupo.invite_code && <LinkGrupo code={grupo.invite_code} />}
        excluir={grupo.miembros.map((m) => m.usuario.uid)}
        max={MAX_INTEGRANTES - grupo.miembros.length}
        confirmar="Sumar"
        carreraGrupo={grupo.carrera}
        onConfirm={async (uids) => {
          try {
            await sumarMiembros.mutateAsync(uids);
            setSumar(false);
          } catch (e) {
            alertar("No pudimos sumarlos al grupo")(e);
          }
        }}
      />
    </div>
  );
}
