import { useMemo } from "react";
import type { ReactNode } from "react";
import { MateriaCard } from "@/components/MateriaCard";
import { MateriaPicker } from "@/components/MateriaPicker";
import type { MateriaListItem, MateriaSeleccionada } from "@/lib/types";

export interface SeleccionConNombre extends MateriaSeleccionada {
  nombre: string;
  anual: boolean;
}

interface Props {
  selected: SeleccionConNombre[];
  onChange: (materias: SeleccionConNombre[]) => void;
  // Códigos que tampoco se ofrecen (en el grupo: las materias en común).
  excluir?: number[];
  carrera?: string | null;
  label?: string;
  disabled?: boolean;
  heading?: ReactNode;
}

export function nuevaSeleccion(m: MateriaListItem): SeleccionConNombre {
  return {
    codigo: m.codigo,
    nombre: m.nombre,
    anual: m.anual,
    catedra_id: null,
    profesores: null,
    sede: null,
    comision_codigo: null,
  };
}

export function MateriaSelector({
  selected,
  onChange,
  excluir,
  carrera,
  label,
  disabled,
  heading,
}: Props) {
  const ocultas = useMemo(
    () => new Set([...selected.map((m) => m.codigo), ...(excluir ?? [])]),
    [selected, excluir],
  );

  function update(codigo: number, patch: Partial<MateriaSeleccionada>) {
    onChange(
      selected.map((m) => (m.codigo === codigo ? { ...m, ...patch } : m)),
    );
  }

  function remove(codigo: number) {
    onChange(selected.filter((m) => m.codigo !== codigo));
  }

  return (
    <div className="flex flex-col gap-3 wide:h-full">
      <MateriaPicker
        cantidad={selected.length}
        excluir={ocultas}
        onPick={(m) => onChange([nuevaSeleccion(m), ...selected])}
        carrera={carrera}
        label={label}
        disabled={disabled}
        heading={heading}
      />

      {selected.length > 0 && (
        <div className="space-y-2 wide:min-h-0 wide:flex-1 wide:overflow-y-auto">
          {selected.map((m) => (
            <MateriaCard
              key={m.codigo}
              nombre={m.nombre}
              anual={m.anual}
              seleccion={m}
              onChange={(s) => update(m.codigo, s)}
              onRemove={() => remove(m.codigo)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
