import { useEffect, useMemo, useState } from "react";
import { List, Loader2, LogIn, Network, Trash2 } from "lucide-react";
import { CarreraSelector } from "@/components/CarreraSelector";
import { ErrorState } from "@/components/ErrorState";
import { Header } from "@/components/Header";
import { Seo } from "@/components/Seo";
import { Leyenda } from "@/components/plan-estudio/estado";
import { PlanDiagrama } from "@/components/plan-estudio/PlanDiagrama";
import { PlanLista } from "@/components/plan-estudio/PlanLista";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/useAuth";
import { useCareer } from "@/lib/career";
import {
  formatPromedio,
  getPlan,
  indexarPlan,
  resumen,
  type PlanIndex,
  type Progreso,
} from "@/lib/planEstudio";
import { usePlanProgreso } from "@/lib/usePlanProgreso";

const DESKTOP_MQ = "(min-width: 768px)";

function useEsDesktop(): boolean {
  const [es, setEs] = useState(() => window.matchMedia(DESKTOP_MQ).matches);
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_MQ);
    const update = () => setEs(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return es;
}

type VistaMobile = "lista" | "grafico";
const VISTA_KEY = "planify:plan-estudio-vista";

function useVistaMobile(): [VistaMobile, (v: VistaMobile) => void] {
  const [vista, setVista] = useState<VistaMobile>(() => {
    try {
      return localStorage.getItem(VISTA_KEY) === "grafico"
        ? "grafico"
        : "lista";
    } catch {
      return "lista";
    }
  });
  const cambiar = (v: VistaMobile) => {
    setVista(v);
    try {
      localStorage.setItem(VISTA_KEY, v);
    } catch {
      /* localStorage deshabilitado: la elección dura lo que la sesión */
    }
  };
  return [vista, cambiar];
}

export function PlanesEstudio() {
  const { isAuthenticated, isLoading: authLoading, openLogin } = useAuth();
  const { carrera, carreraNombre, isLoading: careerLoading } = useCareer();
  const plan = getPlan(carrera);
  const idx = useMemo(() => (plan ? indexarPlan(plan) : null), [plan]);
  const {
    progreso,
    isLoading: progresoLoading,
    error,
    refetch,
    guardar,
    reiniciar,
    reiniciando,
  } = usePlanProgreso(plan ? carrera : null);
  const esDesktop = useEsDesktop();
  const [vistaMobile, setVistaMobile] = useVistaMobile();
  const [confirmReset, setConfirmReset] = useState(false);

  const cargando =
    authLoading ||
    careerLoading ||
    (isAuthenticated && plan !== null && progresoLoading);
  const pedirLogin = () => openLogin("signin");
  const onChange = isAuthenticated ? guardar : null;

  return (
    <div className="min-h-screen bg-background">
      <Seo
        title="Plan de estudio y correlatividades — Psicología UBA | Planify"
        description="Plan de estudio interactivo de las carreras de la Facultad de Psicología (UBA): marcá las materias que cursaste, mirá qué correlativas se desbloquean y calculá tu promedio."
        path="/planes-estudio"
      />
      <Header />
      <main className="container max-w-7xl space-y-4 px-4 pb-8 pt-8 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              Plan de estudio
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {carreraNombre ?? "Mapa de materias y correlatividades"}
            </p>
          </div>
          {!authLoading && !isAuthenticated && (
            <div className="w-full sm:w-72">
              <CarreraSelector />
            </div>
          )}
        </div>

        {cargando ? (
          <Card className="flex items-center justify-center px-6 py-12">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </Card>
        ) : !idx ? (
          <Card className="px-6 py-10 text-center text-sm text-muted-foreground">
            El plan de estudio de{" "}
            <span className="font-medium">{carreraNombre ?? "tu carrera"}</span>{" "}
            todavía no está disponible. Estamos trabajando para sumarlo.
          </Card>
        ) : error && isAuthenticated ? (
          <Card>
            <ErrorState
              title="No pudimos cargar tu progreso"
              onRetry={() => refetch()}
            />
          </Card>
        ) : (
          <>
            {isAuthenticated ? (
              <ResumenCard
                idx={idx}
                progreso={progreso}
                onReiniciar={() => setConfirmReset(true)}
              />
            ) : (
              <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm">
                  <span className="font-medium">Seguí tu carrera:</span>{" "}
                  <span className="text-muted-foreground">
                    marcá las materias que cursaste, mirá cuáles se desbloquean
                    y calculá tu promedio.
                  </span>
                </p>
                <Button onClick={pedirLogin} className="shrink-0">
                  <LogIn className="size-4" />
                  Iniciá sesión para guardar
                </Button>
              </Card>
            )}

            {esDesktop ? (
              <Card className="p-3">
                <PlanDiagrama
                  idx={idx}
                  progreso={progreso}
                  onChange={onChange}
                  onRequireLogin={pedirLogin}
                />
              </Card>
            ) : (
              <>
                <SwitchVista vista={vistaMobile} onChange={setVistaMobile} />
                {vistaMobile === "lista" ? (
                  <PlanLista
                    idx={idx}
                    progreso={progreso}
                    onChange={onChange}
                    onRequireLogin={pedirLogin}
                  />
                ) : (
                  <Card className="overflow-hidden p-0">
                    <PlanDiagrama
                      idx={idx}
                      progreso={progreso}
                      onChange={onChange}
                      onRequireLogin={pedirLogin}
                      touch
                    />
                  </Card>
                )}
              </>
            )}

            <Leyenda
              conFinal={idx.plan.materias.some(
                (m) => m.correlativas_final?.length
              )}
              final={
                esDesktop ? "hover" : vistaMobile === "grafico" ? "tap" : null
              }
            />

            {idx.plan.notas && idx.plan.notas.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                {idx.plan.notas.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </main>

      <Dialog
        open={confirmReset}
        onOpenChange={(v) => {
          if (!v && !reiniciando) setConfirmReset(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Reiniciar tu progreso?</DialogTitle>
            <DialogDescription>
              Se van a borrar los estados y las notas que cargaste en{" "}
              {carreraNombre ?? "esta carrera"}. Esta acción no se puede
              deshacer.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              onClick={() => setConfirmReset(false)}
              disabled={reiniciando}
            >
              Cancelar
            </Button>
            <Button
              onClick={() =>
                reiniciar(undefined, {
                  onSuccess: () => setConfirmReset(false),
                })
              }
              disabled={reiniciando}
              className="bg-red-500 text-white hover:bg-red-500/90"
            >
              {reiniciando ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Trash2 className="size-4" />
              )}
              Reiniciar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SwitchVista({
  vista,
  onChange,
}: {
  vista: VistaMobile;
  onChange: (v: VistaMobile) => void;
}) {
  const opciones = [
    { v: "lista" as const, label: "Lista", Icon: List },
    { v: "grafico" as const, label: "Gráfico", Icon: Network },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Vista del plan"
      className="relative grid grid-cols-2 rounded-xl bg-muted p-1"
    >
      {/* Indicador que se desliza detrás del botón activo. */}
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-white shadow-sm transition-transform duration-300 ease-out motion-reduce:transition-none",
          vista === "grafico" && "translate-x-full"
        )}
      />
      {opciones.map(({ v, label, Icon }) => {
        const activo = v === vista;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={activo}
            onClick={() => onChange(v)}
            className={cn(
              "relative z-10 flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition-colors duration-300",
              activo ? "text-foreground" : "text-muted-foreground"
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        );
      })}
    </div>
  );
}

function ResumenCard({
  idx,
  progreso,
  onReiniciar,
}: {
  idx: PlanIndex;
  progreso: Progreso;
  onReiniciar: () => void;
}) {
  const r = resumen(idx, progreso);
  const hayCbc = idx.plan.ciclos.some((c) => c.es_cbc);
  return (
    <Card className="p-4">
      <div className="flex items-start gap-3">
        <dl className="grid flex-1 grid-cols-3 gap-3">
          <Stat label="Aprobadas" valor={`${r.aprobadas}/${r.total}`} />
          <Stat label="Promedio" valor={formatPromedio(r.promedioGeneral)} />
          {hayCbc && (
            <Stat label="Sin CBC" valor={formatPromedio(r.promedioSinCbc)} />
          )}
        </dl>
        {progreso.size > 0 && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onReiniciar}
            aria-label="Reiniciar progreso"
            title="Reiniciar progreso"
            className="size-9 shrink-0 text-red-500 hover:bg-red-50 hover:text-red-600"
          >
            <Trash2 className="size-4" />
          </Button>
        )}
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${r.total ? (r.aprobadas / r.total) * 100 : 0}%` }}
        />
      </div>
      {r.sinNota > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          {r.sinNota === 1
            ? "1 materia aprobada no tiene nota y no cuenta en el promedio."
            : `${r.sinNota} materias aprobadas no tienen nota y no cuentan en el promedio.`}
        </p>
      )}
    </Card>
  );
}

function Stat({ label, valor }: { label: string; valor: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums sm:text-2xl">
        {valor}
      </dd>
    </div>
  );
}
