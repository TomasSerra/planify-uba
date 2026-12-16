import { useMemo } from "react";
import { CalendarOff, Trash2 } from "lucide-react";
import type {
  EstadoMiembro,
  GrupoDetalle,
  MateriaListItem,
  MateriaSeleccionada,
  PreferenciaMateria,
} from "@/lib/types";
import { MateriaCard } from "@/components/MateriaCard";
import { MateriaPicker } from "@/components/MateriaPicker";
import {
  MateriaSelector,
  type SeleccionConNombre,
} from "@/components/MateriaSelector";
import { UserAvatar } from "@/components/amigos/UserAvatar";
import { primerNombre, resumenPreferencia } from "./resumen";

export const MAX_MATERIAS = 10;

const PREF_VACIA: PreferenciaMateria = {
  catedra_id: null,
  profesores: null,
  sede: null,
  comision_codigo: null,
  teorico_libre: false,
  seminario_libre: false,
};

export type VistaMaterias = "comun" | "propias";

function Ayuda({ children }: { children: string }) {
  return (
    <p className="min-w-0 break-words text-xs text-muted-foreground">
      {children}
    </p>
  );
}

// Materias del grupo, una vista por vez según el selector de arriba: "En común"
// (las cursan juntos, misma comisión para todos) o "Tuyas" (tienen que encajar
// en tu semana). Las en común son filas del grupo; las propias, parte de tu
// estado.
export function MateriasGrupo({
  vista,
  grupo,
  estado,
  onEstado,
  materiasLista,
  miUid,
  onSumarComun,
  onSacarComun,
}: {
  vista: VistaMaterias;
  grupo: GrupoDetalle;
  estado: EstadoMiembro;
  onEstado: (fn: (e: EstadoMiembro) => EstadoMiembro) => void;
  materiasLista: MateriaListItem[] | undefined;
  miUid: string;
  onSumarComun: (m: MateriaListItem) => void;
  onSacarComun: (codigo: number, nombre: string) => void;
}) {
  const porCodigo = useMemo(
    () => new Map((materiasLista ?? []).map((m) => [m.codigo, m])),
    [materiasLista],
  );
  const comunes = grupo.materias.map((m) => m.codigo);
  const propias: SeleccionConNombre[] = estado.propias.map((p) => ({
    ...p,
    nombre: porCodigo.get(p.codigo)?.nombre ?? `Materia ${p.codigo}`,
    anual: porCodigo.get(p.codigo)?.anual ?? false,
  }));
  const lleno = comunes.length + propias.length >= MAX_MATERIAS;
  const ocultasComun = useMemo(
    () => new Set([...comunes, ...estado.propias.map((p) => p.codigo)]),
    [comunes, estado.propias],
  );
  const otros = grupo.miembros.filter((m) => m.usuario.uid !== miUid);

  function setPreferencia(codigo: number, s: MateriaSeleccionada) {
    const { codigo: _c, ...pref } = s;
    onEstado((e) => ({
      ...e,
      preferencias: { ...e.preferencias, [String(codigo)]: pref },
    }));
  }

  return (
    <div className="flex flex-col gap-6">
      {vista === "comun" ? (
        <section className="flex flex-col gap-3">
          <MateriaPicker
            cantidad={grupo.materias.length}
            excluir={ocultasComun}
            onPick={onSumarComun}
            carrera={grupo.carrera}
            label="Sumar en común"
            disabled={lleno}
            heading={
              <Ayuda>Las cursan juntos: misma comisión para todos.</Ayuda>
            }
          />
          {grupo.materias.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-xs text-muted-foreground">
              Todavía no hay materias en común. Sumá las que quieran cursar
              juntos.
            </p>
          ) : (
            <div className="space-y-2">
              {grupo.materias.map((m) => {
                if (!m.con_oferta) {
                  return (
                    <div
                      key={m.codigo}
                      className="flex items-center gap-3 rounded-xl border border-border border-l-[3px] border-l-muted-foreground/40 bg-muted/30 px-4 py-3"
                    >
                      <CalendarOff className="size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {m.nombre}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Sin oferta este cuatrimestre · no entra en los planes
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSacarComun(m.codigo, m.nombre)}
                        aria-label={`Sacar ${m.nombre}`}
                        className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  );
                }
                const pref =
                  estado.preferencias[String(m.codigo)] ?? PREF_VACIA;
                const ajenas = otros
                  .map((o) => ({
                    o,
                    chips: resumenPreferencia(
                      o.estado.preferencias[String(m.codigo)],
                    ),
                  }))
                  .filter((x) => x.chips.length > 0);
                return (
                  <MateriaCard
                    key={m.codigo}
                    nombre={m.nombre}
                    anual={m.anual}
                    seleccion={{ codigo: m.codigo, ...PREF_VACIA, ...pref }}
                    onChange={(s) => setPreferencia(m.codigo, s)}
                    onRemove={() => onSacarComun(m.codigo, m.nombre)}
                    pie={
                      ajenas.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                            Los demás
                          </span>
                          {ajenas.map(({ o, chips }) => (
                            <span
                              key={o.usuario.uid}
                              className="flex items-center gap-1.5 rounded-full border border-border bg-muted/40 py-0.5 pl-0.5 pr-2 text-[11px]"
                            >
                              <UserAvatar usuario={o.usuario} size="xs" />
                              <span className="font-medium">
                                {primerNombre(o.usuario.nombre)}:
                              </span>
                              <span className="text-muted-foreground">
                                {chips.join(", ")}
                              </span>
                            </span>
                          ))}
                        </div>
                      ) : undefined
                    }
                  />
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="flex flex-col gap-3">
          <MateriaSelector
            selected={propias}
            onChange={(lista) =>
              onEstado((e) => ({
                ...e,
                propias: lista.map(({ nombre: _n, anual: _a, ...sel }) => sel),
              }))
            }
            excluir={comunes}
            carrera={grupo.carrera}
            label="Sumar materia propia"
            disabled={lleno}
            heading={
              <Ayuda>
                Las cursás por tu cuenta: tienen que encajar en tu semana.
              </Ayuda>
            }
          />
        </section>
      )}

      {lleno && (
        <p className="text-xs text-muted-foreground">
          Llegaste al máximo de {MAX_MATERIAS} materias entre las en común y las
          tuyas.
        </p>
      )}
    </div>
  );
}
