import { useMemo, useState, type ReactNode } from "react";
import { Bookmark, Info } from "lucide-react";
import type {
  GrupoDetalle,
  GrupoPlanResponse,
  Plan,
  PlanGrupo,
} from "@/lib/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CalendarioPlan } from "@/components/CalendarioPlan";
import { PlanNavigator } from "@/components/PlanNavigator";
import { PlanSaveButton } from "@/components/PlanSaveButton";
import { primerNombre } from "./resumen";
import { NavegadorPropias } from "./NavegadorPropias";
import { puedeBorrar } from "./PlanesGuardados";
import { SelectorSegmentado, opcionesMiembros } from "./SelectorSegmentado";

function SinOpciones({
  items,
  grupo,
  miUid,
  nombreMateria,
}: {
  items: GrupoPlanResponse["sin_opciones"];
  grupo: GrupoDetalle;
  miUid: string;
  nombreMateria: (codigo: number) => string;
}) {
  return (
    <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-800">
      {items.map(({ uid, codigo }) => {
        const materia = (
          <span className="font-medium">{nombreMateria(codigo)}</span>
        );
        if (uid == null)
          return (
            <li key={`g-${codigo}`}>
              Ninguna comisión de {materia} les sirve a todos a la vez.
            </li>
          );
        const quien =
          uid === miUid
            ? "Tus filtros no dejan"
            : `Los filtros de ${primerNombre(
                grupo.miembros.find((m) => m.usuario.uid === uid)?.usuario
                  .nombre,
              )} no dejan`;
        return (
          <li key={`${uid}-${codigo}`}>
            {quien} ninguna opción de {materia}.
          </li>
        );
      })}
    </ul>
  );
}

// Resultados del grupo: la parte en común es la misma para todos y cada uno
// completa su semana con sus propias. "Ver la semana de" cambia de integrante
// (como el selector de calendario de Google Calendar compartido).
export function ResultadosGrupo({
  resultado,
  grupo,
  miUid,
  nombreMateria,
  votoPendiente,
  onGuardar,
  onQuitar,
  diagnostico,
}: {
  resultado: GrupoPlanResponse;
  grupo: GrupoDetalle;
  miUid: string;
  nombreMateria: (codigo: number) => string;
  votoPendiente: string | null;
  onGuardar: (plan: PlanGrupo) => void;
  onQuitar: (plan: PlanGrupo) => Promise<void>;
  // Se muestra con 0 planes, debajo del motivo.
  diagnostico: ReactNode;
}) {
  const [planIdx, setPlanIdx] = useState(0);
  const [verUid, setVerUid] = useState(miUid);
  const [propiaIdx, setPropiaIdx] = useState(0);

  const plan = resultado.planes[planIdx];
  // Un integrante que salió del grupo después de generar no tiene semana.
  const miembros = grupo.miembros.filter(
    (m) => plan?.por_miembro[m.usuario.uid] !== undefined,
  );
  const uidVisto = miembros.some((m) => m.usuario.uid === verUid)
    ? verUid
    : miUid;
  const completaciones = plan?.por_miembro[uidVisto] ?? [[]];
  const idxPropia =
    uidVisto === miUid ? Math.min(propiaIdx, completaciones.length - 1) : 0;
  const propias = completaciones[idxPropia] ?? [];

  const planVisto = useMemo<Plan | null>(
    () => (plan ? { opciones: [...plan.comunes, ...propias] } : null),
    [plan, propias],
  );
  const materiasPropias = useMemo(
    () => new Set(propias.map((o) => o.materia_codigo)),
    [propias],
  );
  const franjas = grupo.miembros.find((m) => m.usuario.uid === uidVisto)?.estado
    .franjas_excluidas;
  const votado = grupo.planes_votados.find((v) => v.key === plan?.key);
  const guardado = votado !== undefined;

  const [quitando, setQuitando] = useState<string | null>(null);
  const pendiente =
    plan != null && (votoPendiente === plan.key || quitando === plan.key);
  const puedeSacar = votado ? puedeBorrar(grupo, votado, miUid) : true;

  async function quitar(p: PlanGrupo) {
    setQuitando(p.key);
    try {
      await onQuitar(p);
    } finally {
      setQuitando(null);
    }
  }

  if (resultado.planes.length === 0) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm">
        <p className="font-medium text-amber-900">
          No encontramos planes que les sirvan a todos
        </p>
        {resultado.sin_opciones.length > 0 ? (
          <SinOpciones
            items={resultado.sin_opciones}
            grupo={grupo}
            miUid={miUid}
            nombreMateria={nombreMateria}
          />
        ) : (
          <p className="mt-1 text-amber-800">
            Todas las combinaciones se solapan con algo.
          </p>
        )}
        {diagnostico}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 wide:grid-cols-[auto_minmax(0,1fr)_auto]">
        <div>
          <CardTitle>Calendario</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            {resultado.planes.length} plan
            {resultado.planes.length === 1 ? "" : "es"} que les sirven a todos
          </p>
        </div>
        <div className="col-span-2 row-start-2 flex justify-center wide:col-span-1 wide:col-start-2 wide:row-start-1">
          <PlanNavigator
            index={planIdx}
            total={resultado.planes.length}
            onChange={(i) => {
              setPlanIdx(i);
              setPropiaIdx(0);
            }}
          />
        </div>
        {plan && plan.comunes.length > 0 && (
          <PlanSaveButton
            saved={guardado}
            busy={pendiente}
            icon={Bookmark}
            primaryWhenSaved
            onClick={() => (guardado ? void quitar(plan) : onGuardar(plan))}
            disabled={grupo.solo_lectura || quitando !== null || !puedeSacar}
            title={
              guardado && !puedeSacar
                ? "Sólo quien lo guardó o el admin lo puede sacar"
                : undefined
            }
            className="col-start-2 row-start-1 justify-self-end wide:col-start-3"
          />
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-3 wide:flex-row wide:items-end wide:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-muted-foreground">
              Ver la semana de
            </span>
            <SelectorSegmentado
              opciones={opcionesMiembros(miembros, miUid)}
              value={uidVisto}
              onChange={setVerUid}
              fullWidthOnMobile
            />
          </div>

          {uidVisto === miUid && (
            <NavegadorPropias
              index={idxPropia}
              total={completaciones.length}
              onChange={setPropiaIdx}
            />
          )}
        </div>

        <CalendarioPlan
          plan={planVisto}
          franjasBloqueadas={franjas}
          materiasPropias={materiasPropias}
        />

        {(resultado.truncado || resultado.sin_opciones.length > 0) && (
          <div className="flex gap-2 rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            <div>
              {resultado.truncado && (
                <p>
                  Hay muchísimas combinaciones: te mostramos las primeras que
                  encontramos. Sumen filtros para afinar la búsqueda.
                </p>
              )}
              {resultado.sin_opciones.length > 0 && (
                <SinOpciones
                  items={resultado.sin_opciones}
                  grupo={grupo}
                  miUid={miUid}
                  nombreMateria={nombreMateria}
                />
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
