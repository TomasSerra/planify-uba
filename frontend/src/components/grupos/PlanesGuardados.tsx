import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Info,
  MoreHorizontal,
  PartyPopper,
  Pencil,
  ThumbsUp,
  Trash2,
} from "lucide-react";
import { cn, formatRelative } from "@/lib/utils";
import type {
  GrupoDetalle,
  OpcionMateria,
  Plan,
  PlanVotado,
  ValorVoto,
} from "@/lib/types";
import { useMinWidth } from "@/lib/useMinWidth";
import { useSemanasPlan } from "@/lib/useGrupos";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { CalendarioPlan } from "@/components/CalendarioPlan";
import { CalendarioPlanSkeleton } from "@/components/CalendarioPlanSkeleton";
import { ErrorState } from "@/components/ErrorState";
import { UserAvatar } from "@/components/amigos/UserAvatar";
import { MiniSemana } from "./MiniSemana";
import { NavegadorPropias } from "./NavegadorPropias";
import { SelectorSegmentado, opcionesMiembros } from "./SelectorSegmentado";
import { primerNombre } from "./resumen";
import {
  BotonesVoto,
  VotantesConEstado,
  esElegido,
  miVoto,
} from "./votos";

const DIA: Record<string, string> = {
  lunes: "Lun",
  martes: "Mar",
  miercoles: "Mié",
  jueves: "Jue",
  viernes: "Vie",
  sabado: "Sáb",
  domingo: "Dom",
};

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");

// Lo que importa para anotarse: en qué comisión va cada materia.
export function Comisiones({ comunes }: { comunes: OpcionMateria[] }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {comunes.map((op) => {
        const com = op.cursos[0];
        const horarios = op.cursos
          .filter((c) => c.dia)
          .map(
            (c) =>
              `${DIA[c.dia!] ?? c.dia} ${hhmm(c.hora_inicio)}–${hhmm(c.hora_fin)}`,
          );
        return (
          <li
            key={op.materia_codigo}
            className="flex flex-col gap-0.5 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <span className="min-w-0 truncate font-medium">
              {op.materia_nombre}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {op.catedra_numero ? `Cát. ${op.catedra_numero} · ` : ""}
              Com. {com.codigo} · {horarios.join(", ")}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function autor(grupo: GrupoDetalle, plan: PlanVotado) {
  return grupo.miembros.find((m) => m.usuario.uid === plan.guardado_por)
    ?.usuario;
}

export function tituloPlan(
  grupo: GrupoDetalle,
  plan: PlanVotado,
  miUid: string,
): string {
  if (plan.nombre) return plan.nombre;
  if (plan.guardado_por === miUid) return "Tu plan";
  const quien = autor(grupo, plan);
  return quien ? `Plan de ${primerNombre(quien.nombre)}` : "Plan guardado";
}

// Lo renombra cualquiera; lo borra quien lo guardó o el admin (el backend
// devuelve 403 al resto).
export const puedeBorrar = (grupo: GrupoDetalle, plan: PlanVotado, miUid: string) =>
  !grupo.solo_lectura && (plan.guardado_por === miUid || grupo.soy_admin);

// Planes que te falta votar: el punto del botón "Guardados".
export function pendientesDeVoto(grupo: GrupoDetalle, miUid: string): number {
  return grupo.planes_votados.filter(
    (p) => !esElegido(grupo, p) && miVoto(p, miUid) === null,
  ).length;
}

interface AccionesPlan {
  onRenombrar: () => void;
  onBorrar: (() => void) | null;
}

function MenuPlan({
  onRenombrar,
  onBorrar,
  className,
}: AccionesPlan & { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Opciones del plan"
          className={cn("size-8 text-muted-foreground", className)}
          onClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-44 p-1.5">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onRenombrar();
          }}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
        >
          <Pencil className="size-4" /> Cambiar nombre
        </button>
        {onBorrar && (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onBorrar();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50"
          >
            <Trash2 className="size-4" /> Eliminar plan
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

// Arriba lo que pide atención: el elegido, después los que te falta votar y
// después los que más les sirven.
function ordenar(grupo: GrupoDetalle, miUid: string): string[] {
  const rango = (p: PlanVotado) => [
    esElegido(grupo, p) ? 0 : 1,
    miVoto(p, miUid) === null ? 0 : 1,
    -p.likes.length,
    p.dislikes.length,
  ];
  return [...grupo.planes_votados]
    .sort((a, b) => {
      const ra = rango(a);
      const rb = rango(b);
      const i = ra.findIndex((v, k) => v !== rb[k]);
      return i === -1 ? 0 : ra[i] - rb[i];
    })
    .map((p) => p.key);
}

function ItemPlan({
  grupo,
  plan,
  miUid,
  seleccionado,
  grande,
  onClick,
  acciones,
}: {
  grupo: GrupoDetalle;
  plan: PlanVotado;
  miUid: string;
  seleccionado: boolean;
  grande: boolean;
  onClick: () => void;
  acciones: AccionesPlan | null;
}) {
  const elegido = esElegido(grupo, plan);
  return (
    <div className="relative">
    <button
      type="button"
      onClick={onClick}
      aria-pressed={seleccionado}
      className={cn(
        "w-full rounded-2xl border bg-card p-3 text-left transition-[border-color,box-shadow]",
        seleccionado
          ? "border-primary ring-[3px] ring-primary/15"
          : elegido
            ? "border-emerald-300"
            : "border-border hover:border-primary/40",
      )}
    >
      <span className={cn("flex items-center gap-2", acciones && "pr-7")}>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">
          {tituloPlan(grupo, plan, miUid)}
        </span>
        {elegido ? (
          <Chip className="bg-emerald-50 text-emerald-700">Elegido</Chip>
        ) : miVoto(plan, miUid) === null ? (
          <Chip className="bg-primary/10 text-primary">Votá</Chip>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatRelative(Date.parse(plan.guardado_at))}
          </span>
        )}
      </span>
      {!plan.al_dia && (
        <span className="mt-1 flex">
          <Chip className="bg-amber-50 text-amber-700">Desactualizado</Chip>
        </span>
      )}
      <MiniSemana
        opciones={plan.comunes}
        className={cn("mt-2", grande ? "h-14" : "h-10")}
      />
      <span className="mt-2.5 flex items-center justify-between">
        <VotantesConEstado grupo={grupo} plan={plan} miUid={miUid} size="xs" />
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          {plan.likes.length}/{grupo.miembros.length}
          <ThumbsUp className="size-3" />
        </span>
      </span>
    </button>
    {acciones && (
      <MenuPlan {...acciones} className="absolute right-1.5 top-1.5" />
    )}
    </div>
  );
}

function Chip({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
        className,
      )}
    >
      {children}
    </span>
  );
}

function DetallePlan({
  grupo,
  plan,
  miUid,
  nombreMateria,
  pending,
  onVotar,
  onQuitar,
  acciones,
  mobile,
}: {
  grupo: GrupoDetalle;
  plan: PlanVotado;
  miUid: string;
  nombreMateria: (codigo: number) => string;
  pending: boolean;
  onVotar: (valor: ValorVoto) => void;
  onQuitar: () => void;
  acciones: AccionesPlan | null;
  mobile: boolean;
}) {
  const [verUid, setVerUid] = useState(miUid);
  const [propiaIdx, setPropiaIdx] = useState(0);
  const semanas = useSemanasPlan(grupo, plan.key);
  const data = semanas.data;

  // Un integrante que se fue mientras mirabas su semana: volvés a la tuya.
  const uidVisto = grupo.miembros.some((m) => m.usuario.uid === verUid)
    ? verUid
    : miUid;
  const completaciones = data?.por_miembro[uidVisto];
  const idx = Math.min(propiaIdx, Math.max(0, (completaciones?.length ?? 1) - 1));
  const propias = useMemo(() => completaciones?.[idx] ?? [], [completaciones, idx]);
  const planVisto = useMemo<Plan>(
    () => ({ opciones: [...plan.comunes, ...propias] }),
    [plan.comunes, propias],
  );
  const materiasPropias = useMemo(
    () => new Set(propias.map((o) => o.materia_codigo)),
    [propias],
  );
  const miembro = grupo.miembros.find((m) => m.usuario.uid === uidVisto);
  const noEntran = new Set(
    Object.entries(data?.por_miembro ?? {})
      .filter(([, c]) => c.length === 0)
      .map(([uid]) => uid),
  );
  const opciones = opcionesMiembros(grupo.miembros, miUid).map((o) =>
    noEntran.has(o.value)
      ? {
          ...o,
          icono: (
            <span className="relative">
              {o.icono}
              <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-muted" />
            </span>
          ),
        }
      : o,
  );
  const quien = autor(grupo, plan);
  const estadoVoto = esElegido(grupo, plan) ? (
    <span className="text-xs font-semibold text-emerald-700">
      Les sirve a todos
    </span>
  ) : miVoto(plan, miUid) === null ? (
    <span className="text-xs font-semibold text-primary">Falta tu voto</span>
  ) : null;
  const votantes = <VotantesConEstado grupo={grupo} plan={plan} miUid={miUid} />;

  let aviso: string | null = null;
  if (completaciones && completaciones.length === 0) {
    const sinOpciones = (data?.sin_opciones ?? [])
      .filter((s) => s.uid === uidVisto)
      .map((s) => nombreMateria(s.codigo));
    const nombre = primerNombre(miembro?.usuario.nombre);
    const yo = uidVisto === miUid;
    aviso =
      sinOpciones.length > 0
        ? `${yo ? "Tus filtros no dejan" : `Los filtros de ${nombre} no dejan`} ninguna opción de ${sinOpciones.join(", ")}.`
        : `${yo ? "Tus materias propias no entran" : `A ${nombre} no le entran sus materias propias`} con estas comisiones.`;
  }

  return (
    <div className="min-w-0">
      {mobile ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="min-w-0 break-words text-base">
              {tituloPlan(grupo, plan, miUid)}
            </DialogTitle>
            <div className="shrink-0">{votantes}</div>
          </div>
          <DialogDescription className="text-xs">
            Guardado {formatRelative(Date.parse(plan.guardado_at))}
          </DialogDescription>
          {estadoVoto && <div className="mt-2">{estadoVoto}</div>}
        </>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {quien && <UserAvatar usuario={quien} size="sm" />}
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold">
                {tituloPlan(grupo, plan, miUid)}
              </h3>
              <p className="text-xs text-muted-foreground">
                Guardado{" "}
                {formatRelative(Date.parse(plan.guardado_at))}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <BotonesVoto
              grupo={grupo}
              plan={plan}
              miUid={miUid}
              pending={pending}
              onVotar={onVotar}
              onQuitar={onQuitar}
            />
            {acciones && <MenuPlan {...acciones} className="size-9" />}
          </div>
        </div>
      )}

      {!mobile && (
        <div className="mt-3 flex items-center gap-2.5">
          {estadoVoto}
          <div className="ml-auto">{votantes}</div>
        </div>
      )}

      {!plan.al_dia && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-700">
          <Info className="size-3.5 shrink-0" />
          Es de antes de que cambiaran las materias en común.
        </p>
      )}

      <div
        className={cn(
          "mb-3 mt-4 flex flex-col gap-2",
          !mobile && "sm:flex-row sm:items-end sm:justify-between",
        )}
      >
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs text-muted-foreground">
            Semana de
          </span>
          <SelectorSegmentado
            opciones={opciones}
            value={uidVisto}
            fullWidthOnMobile
            onChange={(uid) => {
              setVerUid(uid);
              setPropiaIdx(0);
            }}
          />
        </div>
        {uidVisto === miUid && completaciones && (
          <NavegadorPropias
            index={idx}
            total={completaciones.length}
            onChange={setPropiaIdx}
          />
        )}
      </div>

      {aviso && (
        <div className="mb-3 flex gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {aviso} Ves sólo las materias en común.
          </span>
        </div>
      )}

      {semanas.isPending ? (
        <CalendarioPlanSkeleton />
      ) : semanas.isError ? (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5">
          <ErrorState
            title="No pudimos armar las semanas"
            description="Revisá tu conexión y volvé a intentar."
            onRetry={() => void semanas.refetch()}
            retrying={semanas.isFetching}
            className="py-6"
          />
        </div>
      ) : (
        <CalendarioPlan
          plan={planVisto}
          showCupos={false}
          franjasBloqueadas={miembro?.estado.franjas_excluidas}
          materiasPropias={materiasPropias}
        />
      )}

      {data?.truncado && (
        <p className="mt-2 text-xs text-muted-foreground">
          Hay muchísimas combinaciones: te mostramos las primeras.
        </p>
      )}
    </div>
  );
}

// Planes que el grupo fue guardando para votar. Se guardan desde los
// resultados ("Guardar" = tu "Me sirve") y quedan aunque se
// regenere o se queden sin votos, así el grupo junta votos en días distintos.
// Vive en un dialog que se abre desde el botón "Guardados" del encabezado.
// Lista + detalle: en desktop lado a lado, en mobile el dialog ocupa la
// pantalla y el detalle reemplaza a la lista.
export function PlanesGuardados({
  open,
  onOpenChange,
  grupo,
  miUid,
  nombreMateria,
  pendingKey,
  onVotar,
  onQuitar,
  onRenombrar,
  onBorrar,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  grupo: GrupoDetalle;
  miUid: string;
  nombreMateria: (codigo: number) => string;
  pendingKey: string | null;
  onVotar: (plan: PlanVotado, valor: ValorVoto) => void;
  onQuitar: (key: string) => void;
  onRenombrar: (plan: PlanVotado) => void;
  onBorrar: (plan: PlanVotado) => void;
}) {
  const wide = useMinWidth(821);
  const planes = grupo.planes_votados;

  // El orden se congela mientras no cambie qué planes hay: votar no mueve la
  // card que tenés abajo del dedo.
  const claves = planes.map((p) => p.key).sort().join("|");
  const [congelado, setCongelado] = useState(() => ({
    claves,
    orden: ordenar(grupo, miUid),
  }));
  if (congelado.claves !== claves) {
    setCongelado({ claves, orden: ordenar(grupo, miUid) });
  }
  const porKey = new Map(planes.map((p) => [p.key, p]));
  const ordenados = congelado.orden
    .map((k) => porKey.get(k))
    .filter((p): p is PlanVotado => p != null);

  const [elegidoAMano, setElegidoAMano] = useState<string | null>(null);
  // Mobile: el detalle tapa la lista hasta que volvés.
  const [enDetalle, setEnDetalle] = useState(false);

  const porDefecto =
    planes.find((p) => esElegido(grupo, p))?.key ??
    ordenados.find((p) => miVoto(p, miUid) === null)?.key ??
    ordenados[0]?.key ??
    null;
  const selKey =
    elegidoAMano && porKey.has(elegidoAMano) ? elegidoAMano : porDefecto;
  const sel = selKey ? porKey.get(selKey) : undefined;
  // En solo lectura no se escribe nada: sin menú.
  const acciones = (p: PlanVotado): AccionesPlan | null =>
    grupo.solo_lectura
      ? null
      : {
          onRenombrar: () => onRenombrar(p),
          onBorrar: puedeBorrar(grupo, p, miUid) ? () => onBorrar(p) : null,
        };

  const cambiarOpen = (v: boolean) => {
    if (!v) setEnDetalle(false);
    onOpenChange(v);
  };

  const encabezado = (
    <div className="flex shrink-0 items-start gap-3 border-b px-4 py-4 pr-12 sm:px-6">
      <div className="min-w-0 flex-1">
        <DialogTitle className="flex items-center gap-2 text-base">
          Planes guardados
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {planes.length}
          </span>
        </DialogTitle>
        <DialogDescription className="mt-1 text-xs">
          Guardá desde los generados y voten: cuando a todos les sirve el
          mismo, queda elegido.
        </DialogDescription>
      </div>
    </div>
  );

  const vacio = (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Bookmark className="size-5" />
      </span>
      <p className="mt-1 font-semibold">Todavía no guardaron planes</p>
      <p className="max-w-sm text-sm text-muted-foreground">
        Generá planes y tocá "Guardar" en los que te sirvan.
        Después cada uno vota y el que les sirve a todos queda elegido.
      </p>
    </div>
  );

  const lista = (grande: boolean) =>
    ordenados.map((p) => (
      <ItemPlan
        key={p.key}
        grupo={grupo}
        plan={p}
        miUid={miUid}
        seleccionado={wide && p.key === selKey}
        grande={grande}
        onClick={() => {
          setElegidoAMano(p.key);
          if (!wide) setEnDetalle(true);
        }}
        acciones={acciones(p)}
      />
    ));

  const detalle = (p: PlanVotado, mobile: boolean) => (
    <DetallePlan
      // Cambiar de plan arranca de nuevo en tu semana y tu primera opción.
      key={p.key}
      grupo={grupo}
      plan={p}
      miUid={miUid}
      nombreMateria={nombreMateria}
      pending={pendingKey === p.key}
      onVotar={(valor) => onVotar(p, valor)}
      onQuitar={() => onQuitar(p.key)}
      acciones={acciones(p)}
      mobile={mobile}
    />
  );

  let cuerpo: React.ReactNode;
  if (planes.length === 0) {
    cuerpo = (
      <>
        {encabezado}
        {vacio}
      </>
    );
  } else if (wide) {
    cuerpo = (
      <>
        {encabezado}
        <div className="grid min-h-0 flex-1 grid-cols-[240px_minmax(0,1fr)]">
          <div className="flex min-h-0 flex-col gap-2 overflow-y-auto border-r bg-muted/30 p-3">
            {lista(false)}
          </div>
          <div className="min-h-0 overflow-y-auto p-6">
            {sel && detalle(sel, false)}
          </div>
        </div>
      </>
    );
  } else if (enDetalle && sel) {
    const accionesSel = acciones(sel);
    cuerpo = (
      <>
        <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2.5">
          <button
            type="button"
            className="inline-flex min-h-8 items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
            onClick={() => setEnDetalle(false)}
          >
            <ArrowLeft className="size-4" />
            Planes guardados
          </button>
          {accionesSel && <MenuPlan {...accionesSel} />}
        </div>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-x-none px-4 pb-6 pt-4">
          {detalle(sel, true)}
        </div>
        <div
          className="shrink-0 border-t bg-card px-4 pt-3"
          style={{
            paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))",
          }}
        >
          <BotonesVoto
            grupo={grupo}
            plan={sel}
            miUid={miUid}
            pending={pendingKey === sel.key}
            onVotar={(valor) => onVotar(sel, valor)}
            onQuitar={() => onQuitar(sel.key)}
            full
          />
        </div>
      </>
    );
  } else {
    cuerpo = (
      <>
        {encabezado}
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-4">
          {lista(true)}
        </div>
      </>
    );
  }

  return (
    <Dialog open={open} onOpenChange={cambiarOpen}>
      <DialogContent
        hideClose={!wide && enDetalle && !!sel}
        className={cn(
          "flex flex-col gap-0 overflow-hidden bg-card p-0",
          wide
            ? planes.length === 0
              ? "max-w-lg"
              : "h-[min(88dvh,920px)] max-w-6xl"
            : "h-[100dvh] w-screen max-w-none rounded-none border-0",
        )}
      >
        {cuerpo}
      </DialogContent>
    </Dialog>
  );
}

// Con plan elegido, arriba de todo: lo único que queda es anotarse.
export function BannerElegido({
  grupo,
  miUid,
}: {
  grupo: GrupoDetalle;
  miUid: string;
}) {
  const plan = grupo.planes_votados.find((p) => p.key === grupo.elegido);
  if (!plan) return null;
  const quien = autor(grupo, plan);
  const cual = plan.nombre
    ? `"${plan.nombre}"`
    : plan.guardado_por === miUid
      ? "tu plan"
      : quien
        ? `el plan de ${primerNombre(quien.nombre)}`
        : "este plan";
  return (
    <div className="rounded-2xl border border-emerald-300 bg-emerald-50/70 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <PartyPopper className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-emerald-900">¡Ya tienen plan!</p>
          <p className="text-sm text-emerald-800">
            A todos les sirve {cual}. Anótense en estas comisiones; las propias las elige cada uno.
          </p>
        </div>
      </div>
      <div className="mt-4">
        <Comisiones comunes={plan.comunes} />
      </div>
    </div>
  );
}
