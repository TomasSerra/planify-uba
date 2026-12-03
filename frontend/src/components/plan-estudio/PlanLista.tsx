import { useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import {
  estaBloqueada,
  estadoDe,
  formatNota,
  llevaNota,
  nombreVisible,
  requisitos,
  type MateriaPlan,
  type PlanIndex,
  type Progreso,
} from "@/lib/planEstudio";
import type { ProgresoMateria } from "@/lib/types";
import { EstadoIcon, estiloNodo } from "./estado";
import { MateriaEditor } from "./MateriaEditor";

interface Props {
  idx: PlanIndex;
  progreso: Progreso;
  onChange: ((m: ProgresoMateria) => void) | null;
  onRequireLogin: () => void;
}

export function PlanLista({ idx, progreso, onChange, onRequireLogin }: Props) {
  const [cicloId, setCicloId] = useState(idx.plan.ciclos[0]?.id ?? "");
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const filas = useRef(new Map<string, HTMLElement>());

  // Mismo orden que las columnas del diagrama: las correlativas quedan arriba.
  const porCiclo = useMemo(() => {
    const out = new Map<string, MateriaPlan[]>();
    for (const c of idx.plan.ciclos) {
      out.set(
        c.id,
        idx.plan.materias
          .map((m, i) => ({ m, i }))
          .filter(({ m }) => m.ciclo === c.id)
          .sort(
            (a, b) =>
              (idx.columnas.get(a.m.id) ?? 0) -
                (idx.columnas.get(b.m.id) ?? 0) || a.i - b.i
          )
          .map(({ m }) => m)
      );
    }
    return out;
  }, [idx]);

  const ciclo = idx.ciclos.get(cicloId) ?? idx.plan.ciclos[0];
  const materias = porCiclo.get(ciclo.id) ?? [];
  const seleccionada = seleccion ? idx.materias.get(seleccion) : undefined;

  function irA(id: string) {
    const m = idx.materias.get(id);
    if (!m) return;
    setCicloId(m.ciclo);
    setSeleccion(id);
    requestAnimationFrame(() =>
      filas.current.get(id)?.scrollIntoView({ block: "center" })
    );
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label="Ciclos"
        className="sticky top-0 z-20 -mx-4 flex gap-1 overflow-x-auto border-b border-border bg-background/95 px-4 py-2 backdrop-blur"
      >
        {idx.plan.ciclos.map((c) => {
          const lista = porCiclo.get(c.id) ?? [];
          const aprobadas = lista.filter(
            (m) => estadoDe(progreso, m.id) === "aprobada"
          ).length;
          const activo = c.id === ciclo.id;
          return (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={activo}
              onClick={() => setCicloId(c.id)}
              className={cn(
                "flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors",
                activo ? "border-transparent text-white" : "bg-white"
              )}
              style={
                activo
                  ? { backgroundColor: c.color }
                  : { borderColor: `${c.color}55`, color: c.color }
              }
            >
              {c.nombre}
              <span
                className={cn(
                  "text-xs font-medium tabular-nums",
                  activo ? "text-white/80" : "text-muted-foreground"
                )}
              >
                {aprobadas}/{lista.length}
              </span>
            </button>
          );
        })}
      </div>

      {ciclo.descripcion && (
        <p className="mt-3 text-xs font-medium text-muted-foreground">
          {ciclo.descripcion}
        </p>
      )}

      <ul className="mt-2 space-y-2" role="tabpanel">
        {materias.map((m) => (
          <li key={m.id}>
            <Fila
              filaRef={(el) => {
                if (el) filas.current.set(m.id, el);
                else filas.current.delete(m.id);
              }}
              idx={idx}
              materia={m}
              color={ciclo.color}
              progreso={progreso}
              onClick={() => setSeleccion(m.id)}
            />
          </li>
        ))}
      </ul>

      <MateriaDrawer
        idx={idx}
        materia={seleccionada}
        progreso={progreso}
        onChange={onChange}
        onRequireLogin={onRequireLogin}
        onClose={() => setSeleccion(null)}
        onSelectMateria={irA}
      />
    </div>
  );
}

// Editor de materia en un drawer: el de la lista y el del diagrama en mobile.
export function MateriaDrawer({
  idx,
  materia,
  progreso,
  onChange,
  onRequireLogin,
  onClose,
  onSelectMateria,
}: {
  idx: PlanIndex;
  materia: MateriaPlan | undefined;
  progreso: Progreso;
  onChange: ((m: ProgresoMateria) => void) | null;
  onRequireLogin: () => void;
  onClose: () => void;
  onSelectMateria: (id: string) => void;
}) {
  return (
    <Drawer
      open={materia !== undefined}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      shouldScaleBackground={false}
    >
      <DrawerContent className="max-h-[88dvh]">
        <DrawerTitle className="sr-only">
          {materia?.nombre ?? "Materia"}
        </DrawerTitle>
        <div
          className="overflow-y-auto px-4 pt-3"
          style={{ paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))" }}
        >
          {materia && (
            <MateriaEditor
              idx={idx}
              materia={materia}
              progreso={progreso}
              onChange={onChange}
              onRequireLogin={() => {
                onClose();
                onRequireLogin();
              }}
              onListo={onClose}
              onSelectMateria={onSelectMateria}
            />
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function Fila({
  filaRef,
  idx,
  materia,
  color,
  progreso,
  onClick,
}: {
  filaRef: (el: HTMLElement | null) => void;
  idx: PlanIndex;
  materia: MateriaPlan;
  color: string;
  progreso: Progreso;
  onClick: () => void;
}) {
  const estado = estadoDe(progreso, materia.id);
  const bloqueada = estaBloqueada(idx, materia, progreso);
  // El CBC ya aprobado no se lista: si no, toda fila diría lo mismo para siempre.
  const reqs = requisitos(idx, materia, progreso).filter(
    (r) => !(r.implicito && r.cumplido)
  );
  const nota = progreso.get(materia.id)?.nota;
  const { className, style } = estiloNodo(estado, bloqueada, color);
  const aviso = bloqueada && estado !== "pendiente";

  return (
    <button
      ref={filaRef}
      type="button"
      onClick={onClick}
      className="flex min-h-[56px] w-full items-center gap-3 rounded-xl border border-border bg-white px-3 py-2.5 text-left active:bg-accent"
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg",
          className
        )}
        style={style}
      >
        <EstadoIcon estado={estado} bloqueada={bloqueada} className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block break-words text-sm font-medium leading-snug",
            bloqueada && estado === "pendiente" && "text-muted-foreground"
          )}
        >
          {materia.codigo !== undefined && (
            <span className="mr-1 text-muted-foreground">
              {materia.codigo}.
            </span>
          )}
          {nombreVisible(materia, progreso)}
        </span>
        {reqs.length > 0 && (
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
            Requiere:{" "}
            {reqs.map((r, i) => (
              <span key={r.key}>
                {i > 0 && ", "}
                <span className={cn(!r.cumplido && "text-red-600")}>
                  {r.label}
                  {r.tipo === "final" && " (final)"}
                </span>
              </span>
            ))}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {aviso && (
          <AlertTriangle
            className="size-4 text-amber-600"
            aria-label="Faltan correlativas"
          />
        )}
        {estado === "aprobada" && llevaNota(materia) && (
          <span
            className="min-w-[28px] rounded-md px-1.5 py-0.5 text-center text-sm font-semibold tabular-nums text-white"
            style={{ backgroundColor: color }}
          >
            {nota != null ? formatNota(nota) : "–"}
          </span>
        )}
        <ChevronRight className="size-4 text-muted-foreground" />
      </span>
    </button>
  );
}
