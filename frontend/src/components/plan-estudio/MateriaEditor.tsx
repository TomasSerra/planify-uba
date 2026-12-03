import { useEffect, useState } from "react";
import { AlertTriangle, Check, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  ESTADOS,
  ESTADO_LABEL,
  NOTAS,
  NOTA_MAX,
  NOTA_MIN,
  admiteNombre,
  formatNota,
  parseNota,
  estadoDe,
  llevaNota,
  requisitos,
  type MateriaPlan,
  type PlanIndex,
  type Progreso,
} from "@/lib/planEstudio";
import type { EstadoMateria, ProgresoMateria } from "@/lib/types";
import { EstadoIcon } from "./estado";

interface Props {
  idx: PlanIndex;
  materia: MateriaPlan;
  progreso: Progreso;
  // null = usuario anónimo: cualquier intento de editar abre el login.
  onChange: ((m: ProgresoMateria) => void) | null;
  onRequireLogin: () => void;
  onSelectMateria: (id: string) => void;
  // Elegir la nota es el último dato que se carga: cierra el popover/drawer.
  onListo: () => void;
}

export function MateriaEditor({
  idx,
  materia,
  progreso,
  onChange,
  onRequireLogin,
  onSelectMateria,
  onListo,
}: Props) {
  const actual = progreso.get(materia.id);
  const estado = estadoDe(progreso, materia.id);
  const nota = actual?.nota ?? null;
  const ciclo = idx.ciclos.get(materia.ciclo);
  const color = ciclo?.color ?? "#861f5c";
  const reqs = requisitos(idx, materia, progreso);
  const faltantes = reqs.filter((r) => !r.cumplido);
  const desbloquea = idx.dependientes.get(materia.id) ?? [];

  const [nombre, setNombre] = useState(actual?.nombre ?? "");
  useEffect(() => {
    setNombre(actual?.nombre ?? "");
  }, [materia.id, actual?.nombre]);

  // Una nota guardada que no está en los botones (7,5 o un 3) abre directo el input.
  const notaFueraDeBotones = nota !== null && !NOTAS.includes(nota);
  const [modoOtro, setModoOtro] = useState(notaFueraDeBotones);
  // Sólo se enfoca si lo pidió el usuario: abrir una materia con 7,5 cargado no
  // tiene que levantar el teclado en mobile.
  const [enfocarOtro, setEnfocarOtro] = useState(false);
  useEffect(() => {
    setModoOtro(notaFueraDeBotones);
    setEnfocarOtro(false);
  }, [materia.id, notaFueraDeBotones]);

  function emitir(cambios: Partial<Omit<ProgresoMateria, "materia_id">>) {
    if (!onChange) {
      onRequireLogin();
      return;
    }
    const next: ProgresoMateria = {
      materia_id: materia.id,
      estado,
      nota,
      nombre: actual?.nombre ?? null,
      ...cambios,
    };
    if (next.estado !== "aprobada") next.nota = null;
    onChange(next);
  }

  function cambiarEstado(e: EstadoMateria) {
    if (e !== estado) emitir({ estado: e });
  }

  function guardarNombre() {
    const limpio = nombre.trim() || null;
    if (limpio !== (actual?.nombre ?? null)) emitir({ nombre: limpio });
  }

  return (
    <div className="space-y-4">
      <div>
        <p
          className="text-[11px] font-semibold uppercase tracking-wide"
          style={{ color }}
        >
          {ciclo?.nombre}
          {materia.codigo !== undefined && ` · ${materia.codigo}`}
        </p>
        <h3 className="text-base font-semibold leading-snug">
          {materia.nombre}
        </h3>
      </div>

      <div
        role="radiogroup"
        aria-label="Estado de la materia"
        className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
      >
        {ESTADOS.map((e) => {
          const activo = e === estado;
          return (
            <button
              key={e}
              type="button"
              role="radio"
              aria-checked={activo}
              onClick={() => cambiarEstado(e)}
              className={cn(
                "flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors sm:min-h-[40px] sm:flex-col sm:gap-0.5 sm:px-1 sm:text-[11px]",
                activo
                  ? "border-transparent text-white"
                  : "border-border bg-white text-foreground hover:bg-accent"
              )}
              style={activo ? { backgroundColor: color } : undefined}
            >
              <EstadoIcon estado={e} bloqueada={false} />
              {ESTADO_LABEL[e]}
            </button>
          );
        })}
      </div>

      {onChange === null && (
        <p className="text-xs text-muted-foreground">
          <button
            type="button"
            onClick={onRequireLogin}
            className="font-medium text-primary underline-offset-2 hover:underline"
          >
            Iniciá sesión
          </button>{" "}
          para marcar tus materias y guardar tu progreso.
        </p>
      )}

      {estado === "aprobada" && llevaNota(materia) && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">Nota final</p>
          {modoOtro ? (
            <NotaLibre
              key={materia.id}
              nota={nota}
              color={color}
              autoFocus={enfocarOtro}
              onGuardar={(n) => {
                emitir({ nota: n });
                if (onChange) onListo();
              }}
              onVolver={() => setModoOtro(false)}
            />
          ) : (
            <div className="grid grid-cols-4 gap-1 sm:grid-cols-8">
              {NOTAS.map((n) => {
                const activa = n === nota;
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={activa}
                    onClick={() => {
                      emitir({ nota: activa ? null : n });
                      if (!activa && onChange) onListo();
                    }}
                    className={cn(
                      "flex min-h-[44px] items-center justify-center rounded-lg border text-sm font-semibold tabular-nums transition-colors sm:min-h-[36px]",
                      activa
                        ? "border-transparent text-white"
                        : "border-border bg-white hover:bg-accent"
                    )}
                    style={activa ? { backgroundColor: color } : undefined}
                  >
                    {n}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  if (!onChange) {
                    onRequireLogin();
                    return;
                  }
                  setModoOtro(true);
                  setEnfocarOtro(true);
                }}
                className="flex min-h-[44px] items-center justify-center rounded-lg border border-border bg-white text-sm font-semibold transition-colors hover:bg-accent sm:min-h-[36px] sm:text-xs"
              >
                Otro
              </button>
            </div>
          )}
          {nota === null && (
            <p className="text-xs text-muted-foreground">
              Cargá tu nota para que cuente en el promedio.
            </p>
          )}
        </div>
      )}

      {admiteNombre(materia) && estado !== "pendiente" && onChange && (
        <div className="space-y-1.5">
          <label
            htmlFor={`nombre-${materia.id}`}
            className="text-xs font-medium"
          >
            ¿Cuál cursaste?{" "}
            <span className="text-muted-foreground">(opcional)</span>
          </label>
          <Input
            id={`nombre-${materia.id}`}
            value={nombre}
            maxLength={80}
            placeholder="Nombre de la materia"
            onChange={(e) => setNombre(e.target.value)}
            onBlur={guardarNombre}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </div>
      )}

      {faltantes.length > 0 && estado !== "pendiente" && (
        <p className="flex gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          Te faltan correlativas. Si tenés equivalencias o un régimen distinto,
          podés dejarla marcada igual.
        </p>
      )}

      {reqs.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">Materias necesarias</p>
          <ul className="space-y-0.5">
            {reqs.map((r) => (
              <li key={r.key}>
                <RequisitoItem
                  label={r.label}
                  detalle={
                    r.tipo === "final"
                      ? "con final"
                      : r.tipo === "ciclo"
                        ? "aprobadas"
                        : null
                  }
                  cumplido={r.cumplido}
                  onClick={
                    r.materiaId
                      ? () => onSelectMateria(r.materiaId!)
                      : undefined
                  }
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      {desbloquea.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">Desbloquea</p>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
            {desbloquea.map((d) => (
              <li key={d.id}>{d.nombre}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function NotaLibre({
  nota,
  color,
  autoFocus,
  onGuardar,
  onVolver,
}: {
  nota: number | null;
  color: string;
  autoFocus: boolean;
  onGuardar: (n: number) => void;
  onVolver: () => void;
}) {
  const [texto, setTexto] = useState(nota !== null ? formatNota(nota) : "");
  const [error, setError] = useState(false);

  function guardar() {
    const n = parseNota(texto);
    if (n === null) {
      setError(true);
      return;
    }
    onGuardar(n);
  }

  return (
    <div className="space-y-1.5">
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          guardar();
        }}
      >
        {/* type="text" + inputMode: con type="number" algunos teclados en
            castellano no dejan escribir la coma. */}
        <Input
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          autoFocus={autoFocus}
          aria-label="Nota final"
          aria-invalid={error}
          placeholder="Ej: 7,50"
          value={texto}
          onChange={(e) => {
            setTexto(e.target.value);
            setError(false);
          }}
          className={cn(
            "h-11 flex-1 text-base tabular-nums sm:h-9 sm:text-sm",
            error && "border-red-500 focus-visible:ring-red-500"
          )}
        />
        <button
          type="submit"
          className="flex h-11 shrink-0 items-center rounded-lg px-4 text-sm font-semibold text-white sm:h-9"
          style={{ backgroundColor: color }}
        >
          Guardar
        </button>
      </form>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className={error ? "text-red-600" : "text-muted-foreground"}>
          De {NOTA_MIN} a {NOTA_MAX}, hasta 2 decimales.
        </span>
        <button
          type="button"
          onClick={onVolver}
          className="shrink-0 py-1 font-medium text-primary underline-offset-2 hover:underline"
        >
          Volver a los botones
        </button>
      </div>
    </div>
  );
}

function RequisitoItem({
  label,
  detalle,
  cumplido,
  onClick,
}: {
  label: string;
  detalle: string | null;
  cumplido: boolean;
  onClick?: () => void;
}) {
  const contenido = (
    <>
      {cumplido ? (
        <Check className="size-3.5 shrink-0 text-emerald-600" strokeWidth={3} />
      ) : (
        <X className="size-3.5 shrink-0 text-red-600" strokeWidth={3} />
      )}
      <span className={cn(!cumplido && "text-red-700")}>
        {label}
        {detalle && <span className="text-muted-foreground"> ({detalle})</span>}
      </span>
    </>
  );
  const cls =
    "flex w-full items-start gap-2 rounded-md px-1 py-1 text-left text-xs";
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(cls, "hover:bg-accent")}
    >
      {contenido}
    </button>
  ) : (
    <div className={cls}>{contenido}</div>
  );
}
