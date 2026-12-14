import { DIAS, type EstadoMiembro, type GrupoDetalle } from "@/lib/types";
import { RestriccionesPanel } from "@/components/RestriccionesPanel";

const ALL_DIAS = [...DIAS];

const nada = () => {};

// Al generar, a quien no tiene Pro se le ignoran estos (ver armar_planes_grupo).
function usaFiltrosPro(e: EstadoMiembro): boolean {
  return (
    e.franjas_excluidas.length > 0 ||
    e.sedes_permitidas.length > 0 ||
    e.max_bache_horas != null ||
    e.min_dias_semana != null ||
    e.max_dias_semana != null ||
    e.min_horas_dia != null ||
    e.max_horas_dia != null
  );
}

// El mismo panel del generador. Con el selector de arriba se miran los filtros
// de otro integrante, en sólo lectura: los de otro no se tocan.
export function FiltrosGrupo({
  grupo,
  estado,
  onEstado,
  miUid,
  verUid,
  isPaid,
  isLoading,
  onUpgrade,
}: {
  grupo: GrupoDetalle;
  estado: EstadoMiembro;
  onEstado: (fn: (e: EstadoMiembro) => EstadoMiembro) => void;
  miUid: string;
  verUid: string;
  isPaid: boolean;
  isLoading: boolean;
  onUpgrade: () => void;
}) {
  const otro =
    verUid === miUid
      ? undefined
      : grupo.miembros.find((m) => m.usuario.uid === verUid);

  if (otro) {
    const e = otro.estado;
    const aviso =
      otro.estado_updated_at == null
        ? "Todavía no cargó nada: por ahora puede cualquier día y horario."
        : !otro.es_pro && usaFiltrosPro(e)
          ? "Sin Pro: al generar sólo cuentan sus días y cupos."
          : null;
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        {aviso && (
          <p className="shrink-0 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            {aviso}
          </p>
        )}
        <RestriccionesPanel
          readOnly
          diasPermitidos={ALL_DIAS.filter((d) => !e.dias_excluidos.includes(d))}
          onDiasPermitidosChange={nada}
          franjas={e.franjas_excluidas}
          onFranjasChange={nada}
          sedesPermitidas={e.sedes_permitidas}
          onSedesChange={nada}
          maxBacheHoras={e.max_bache_horas}
          onMaxBacheHorasChange={nada}
          minDiasSemana={e.min_dias_semana}
          onMinDiasSemanaChange={nada}
          maxDiasSemana={e.max_dias_semana}
          onMaxDiasSemanaChange={nada}
          minHorasDia={e.min_horas_dia}
          onMinHorasDiaChange={nada}
          maxHorasDia={e.max_horas_dia}
          onMaxHorasDiaChange={nada}
          soloCupos={e.solo_con_cupos}
          onSoloCuposChange={nada}
          isPaid
        />
      </div>
    );
  }

  const set =
    <K extends keyof EstadoMiembro>(k: K) =>
    (v: EstadoMiembro[K]) =>
      onEstado((e) => ({ ...e, [k]: v }));

  return (
    <RestriccionesPanel
      diasPermitidos={ALL_DIAS.filter(
        (d) => !estado.dias_excluidos.includes(d),
      )}
      onDiasPermitidosChange={(permitidos) =>
        onEstado((e) => ({
          ...e,
          dias_excluidos: ALL_DIAS.filter((d) => !permitidos.includes(d)),
        }))
      }
      franjas={estado.franjas_excluidas}
      onFranjasChange={set("franjas_excluidas")}
      sedesPermitidas={estado.sedes_permitidas}
      onSedesChange={set("sedes_permitidas")}
      maxBacheHoras={estado.max_bache_horas}
      onMaxBacheHorasChange={set("max_bache_horas")}
      minDiasSemana={estado.min_dias_semana}
      onMinDiasSemanaChange={set("min_dias_semana")}
      maxDiasSemana={estado.max_dias_semana}
      onMaxDiasSemanaChange={set("max_dias_semana")}
      minHorasDia={estado.min_horas_dia}
      onMinHorasDiaChange={set("min_horas_dia")}
      maxHorasDia={estado.max_horas_dia}
      onMaxHorasDiaChange={set("max_horas_dia")}
      soloCupos={estado.solo_con_cupos}
      onSoloCuposChange={set("solo_con_cupos")}
      isPaid={isPaid}
      isLoading={isLoading}
      onUpgrade={onUpgrade}
    />
  );
}
