import licPsicologia from "@/data/planes-estudio/licenciatura-psicologia.json";
import profPsicologia from "@/data/planes-estudio/profesorado-psicologia.json";
import licMusicoterapia from "@/data/planes-estudio/licenciatura-musicoterapia.json";
import licTerapOcup from "@/data/planes-estudio/licenciatura-terap-ocup.json";
import type { EstadoMateria, ProgresoMateria } from "./types";

// Planes de estudio en src/data/planes-estudio/<slug>.json, editables a mano.
// - Para sumar una carrera: crear el JSON y agregarlo a PLANES. El slug tiene
//   que coincidir con el de la tabla `carreras` del BE.
// - Los `id` de materia son la clave con la que se guarda el progreso de cada
//   usuario en la DB: renombrar uno hace que quien la tenía marcada la pierda.
// - `columna` es opcional: sin ella, la sub-columna dentro del ciclo sale de la
//   profundidad de correlativas del mismo ciclo; el orden vertical es el del array.
// - `fila` es opcional: si alguna materia del ciclo la tiene, el ciclo se arma
//   como grilla y cada materia va en su (columna, fila), con huecos posibles.
// - `flechas` ajusta a mano el ruteo de las flechas que llegan a la materia,
//   una por correlativa (ver AjusteFlecha).

export type TipoMateria = "materia" | "electiva" | "practica" | "requisito";

export interface CicloPlan {
  id: string;
  nombre: string;
  descripcion?: string;
  color: string;
  es_cbc?: boolean;
}

export interface MateriaPlan {
  id: string;
  nombre: string;
  ciclo: string;
  codigo?: number;
  tipo?: TipoMateria;
  lleva_nota?: boolean;
  columna?: number;
  fila?: number;
  flechas?: Record<string, AjusteFlecha>;
  // Se cumplen con la materia cursando, regularizada o aprobada.
  correlativas?: string[];
  // Se cumplen sólo con la materia aprobada (final incluido).
  correlativas_final?: string[];
  // Requiere aprobadas todas las materias de esos ciclos.
  correlativas_ciclos?: string[];
}

// Ajuste manual de una flecha (origen → la materia que lo declara). Lo que no
// se ajusta lo resuelve el ruteo automático de plan-estudio/rutas.ts.
export interface AjusteFlecha {
  // Flechas con el mismo tronco comparten la horizontal de viaje y el vertical
  // de llegada, aunque vayan a destinos distintos. Usarlo sólo si cada origen
  // del tronco es correlativa de cada destino: si no, la línea miente.
  tronco?: string;
  // Altura de viaje del tronco: "<id>" es el centro de esa materia y
  // "<id>:arriba" / "<id>:abajo", la mitad del hueco contra la fila vecina.
  altura?: string;
  // Corrimiento en px sobre `altura`.
  desvio?: number;
  // Posición del vertical de salida dentro del pasillo (0 = pegado al origen).
  carril?: number;
  // Lo mismo para el vertical de llegada, contra el destino.
  carrilLlegada?: number;
  // Opacidad en reposo (default 0.7).
  opacidad?: number;
}

export interface PlanEstudio {
  carrera: string;
  ciclos: CicloPlan[];
  materias: MateriaPlan[];
  notas?: string[];
}

const PLANES: Record<string, PlanEstudio> = Object.fromEntries(
  [licPsicologia, profPsicologia, licMusicoterapia, licTerapOcup].map((p) => [
    p.carrera,
    p as PlanEstudio,
  ])
);

export function hasPlan(slug: string | null): boolean {
  return slug !== null && slug in PLANES;
}

export function getPlan(slug: string | null): PlanEstudio | null {
  return slug !== null ? PLANES[slug] ?? null : null;
}

export type Progreso = Map<string, ProgresoMateria>;

export const ESTADOS: EstadoMateria[] = [
  "pendiente",
  "cursando",
  "regularizada",
  "aprobada",
];

export const ESTADO_LABEL: Record<EstadoMateria, string> = {
  pendiente: "Pendiente",
  cursando: "Cursando",
  regularizada: "Regularizada",
  aprobada: "Aprobada",
};

export const NOTAS = [4, 5, 6, 7, 8, 9, 10];
export const NOTA_MIN = 2;
export const NOTA_MAX = 10;

// 7.5 → "7,5"; las enteras sin decimales.
export function formatNota(n: number): string {
  return String(Math.round(n * 100) / 100).replace(".", ",");
}

// Acepta coma o punto y hasta 2 decimales; null si no es una nota válida.
export function parseNota(texto: string): number | null {
  const t = texto.trim();
  if (!/^\d{1,2}([.,]\d{1,2})?$/.test(t)) return null;
  const n = Number(t.replace(",", "."));
  return n >= NOTA_MIN && n <= NOTA_MAX ? n : null;
}

export function llevaNota(m: MateriaPlan): boolean {
  return m.lleva_nota !== false;
}

export function admiteNombre(m: MateriaPlan): boolean {
  return m.tipo === "electiva" || m.tipo === "practica";
}

export function estadoDe(progreso: Progreso, id: string): EstadoMateria {
  return progreso.get(id)?.estado ?? "pendiente";
}

export interface PlanIndex {
  plan: PlanEstudio;
  materias: Map<string, MateriaPlan>;
  ciclos: Map<string, CicloPlan>;
  columnas: Map<string, number>;
  // id → materias que la tienen como correlativa (regular o de final).
  dependientes: Map<string, MateriaPlan[]>;
}

export function indexarPlan(plan: PlanEstudio): PlanIndex {
  const materias = new Map(plan.materias.map((m) => [m.id, m]));
  const ciclos = new Map(plan.ciclos.map((c) => [c.id, c]));
  if (import.meta.env.DEV) validarPlan(plan, materias, ciclos);

  const columnas = new Map<string, number>();
  const visitando = new Set<string>();
  const profundidad = (m: MateriaPlan): number => {
    const memo = columnas.get(m.id);
    if (memo !== undefined) return memo;
    if (m.columna !== undefined) {
      columnas.set(m.id, m.columna);
      return m.columna;
    }
    // Un ciclo en los datos no debería existir (lo reporta validarPlan); el
    // guard evita la recursión infinita si alguien lo introduce editando.
    if (visitando.has(m.id)) return 0;
    visitando.add(m.id);
    let d = 0;
    for (const id of correlativasDirectas(m)) {
      const dep = materias.get(id);
      if (dep && dep.ciclo === m.ciclo) d = Math.max(d, profundidad(dep) + 1);
    }
    visitando.delete(m.id);
    columnas.set(m.id, d);
    return d;
  };
  plan.materias.forEach(profundidad);

  const dependientes = new Map<string, MateriaPlan[]>();
  for (const m of plan.materias) {
    for (const id of new Set(correlativasDirectas(m))) {
      const lista = dependientes.get(id) ?? [];
      lista.push(m);
      dependientes.set(id, lista);
    }
  }

  return { plan, materias, ciclos, columnas, dependientes };
}

function correlativasDirectas(m: MateriaPlan): string[] {
  return [...(m.correlativas ?? []), ...(m.correlativas_final ?? [])];
}

export interface Requisito {
  key: string;
  label: string;
  tipo: "regular" | "final" | "ciclo";
  cumplido: boolean;
  materiaId?: string;
  // El CBC completo, que se exige a todo lo que no es CBC sin estar en el JSON.
  implicito?: boolean;
}

function cicloAprobado(idx: PlanIndex, cid: string, progreso: Progreso): boolean {
  return idx.plan.materias
    .filter((x) => x.ciclo === cid)
    .every((x) => estadoDe(progreso, x.id) === "aprobada");
}

export function requisitos(
  idx: PlanIndex,
  m: MateriaPlan,
  progreso: Progreso
): Requisito[] {
  const out: Requisito[] = [];
  const finales = new Set(m.correlativas_final ?? []);
  for (const id of m.correlativas ?? []) {
    // Si también se pide con final, alcanza con mostrar la exigencia mayor.
    if (finales.has(id)) continue;
    const dep = idx.materias.get(id);
    if (!dep) continue;
    out.push({
      key: id,
      label: dep.nombre,
      tipo: "regular",
      cumplido: estadoDe(progreso, id) !== "pendiente",
      materiaId: id,
    });
  }
  for (const id of finales) {
    const dep = idx.materias.get(id);
    if (!dep) continue;
    out.push({
      key: id,
      label: dep.nombre,
      tipo: "final",
      cumplido: estadoDe(progreso, id) === "aprobada",
      materiaId: id,
    });
  }
  const explicitos = new Set(m.correlativas_ciclos ?? []);
  // El CBC aprobado es requisito para empezar cualquier otro ciclo.
  const cbc = idx.ciclos.get(m.ciclo)?.es_cbc
    ? []
    : idx.plan.ciclos.filter((c) => c.es_cbc && !explicitos.has(c.id)).map((c) => c.id);
  for (const cid of [...cbc, ...explicitos]) {
    const ciclo = idx.ciclos.get(cid);
    if (!ciclo) continue;
    out.push({
      key: `ciclo:${cid}`,
      label: `Todo ${ciclo.descripcion ?? ciclo.nombre}`,
      tipo: "ciclo",
      cumplido: cicloAprobado(idx, cid, progreso),
      implicito: !explicitos.has(cid) || undefined,
    });
  }
  return out;
}

export function estaBloqueada(
  idx: PlanIndex,
  m: MateriaPlan,
  progreso: Progreso
): boolean {
  return requisitos(idx, m, progreso).some((r) => !r.cumplido);
}

export interface Resumen {
  aprobadas: number;
  total: number;
  promedioGeneral: number | null;
  promedioSinCbc: number | null;
  sinNota: number;
}

export function resumen(idx: PlanIndex, progreso: Progreso): Resumen {
  let aprobadas = 0;
  let sinNota = 0;
  const general: number[] = [];
  const sinCbc: number[] = [];
  for (const m of idx.plan.materias) {
    const p = progreso.get(m.id);
    if (p?.estado !== "aprobada") continue;
    aprobadas++;
    if (!llevaNota(m)) continue;
    if (p.nota == null) {
      sinNota++;
      continue;
    }
    general.push(p.nota);
    if (!idx.ciclos.get(m.ciclo)?.es_cbc) sinCbc.push(p.nota);
  }
  return {
    aprobadas,
    total: idx.plan.materias.length,
    promedioGeneral: promedio(general),
    promedioSinCbc: promedio(sinCbc),
    sinNota,
  };
}

function promedio(notas: number[]): number | null {
  if (notas.length === 0) return null;
  return notas.reduce((a, b) => a + b, 0) / notas.length;
}

export function formatPromedio(n: number | null): string {
  return n === null ? "—" : n.toFixed(2).replace(".", ",");
}

// Nombre a mostrar: en electivas y prácticas, el que puso el usuario.
export function nombreVisible(m: MateriaPlan, progreso: Progreso): string {
  return (admiteNombre(m) && progreso.get(m.id)?.nombre) || m.nombre;
}

function validarPlan(
  plan: PlanEstudio,
  materias: Map<string, MateriaPlan>,
  ciclos: Map<string, CicloPlan>
) {
  const errores: string[] = [];
  if (materias.size !== plan.materias.length)
    errores.push("hay ids de materia duplicados");
  for (const m of plan.materias) {
    if (!/^[a-z0-9-]{1,64}$/.test(m.id))
      errores.push(`id inválido "${m.id}" (sólo a-z, 0-9 y guiones)`);
    if (!ciclos.has(m.ciclo))
      errores.push(`${m.id}: ciclo inexistente "${m.ciclo}"`);
    for (const id of correlativasDirectas(m))
      if (!materias.has(id))
        errores.push(`${m.id}: correlativa inexistente "${id}"`);
    for (const id of m.correlativas_ciclos ?? [])
      if (!ciclos.has(id))
        errores.push(`${m.id}: ciclo correlativo inexistente "${id}"`);
    for (const [id, a] of Object.entries(m.flechas ?? {})) {
      if (!correlativasDirectas(m).includes(id))
        errores.push(`${m.id}: flecha ajustada para "${id}", que no es correlativa`);
      const ref = a.altura?.split(":")[0];
      if (ref !== undefined && !materias.has(ref))
        errores.push(`${m.id}: altura de flecha referida a materia inexistente "${ref}"`);
    }
  }
  const celdas = new Set<string>();
  for (const m of plan.materias) {
    if (m.fila === undefined) continue;
    const celda = `${m.ciclo}|${m.columna ?? "?"}|${m.fila}`;
    if (celdas.has(celda)) errores.push(`${m.id}: comparte columna y fila con otra materia`);
    celdas.add(celda);
  }
  // Detección de ciclos en el grafo de correlativas.
  const estado = new Map<string, 1 | 2>();
  const visitar = (id: string, camino: string[]) => {
    if (estado.get(id) === 2) return;
    if (estado.get(id) === 1) {
      errores.push(`correlativas circulares: ${[...camino, id].join(" → ")}`);
      return;
    }
    estado.set(id, 1);
    const m = materias.get(id);
    if (m) for (const dep of correlativasDirectas(m)) visitar(dep, [...camino, id]);
    estado.set(id, 2);
  };
  plan.materias.forEach((m) => visitar(m.id, []));
  if (errores.length > 0)
    console.error(`Plan de estudio ${plan.carrera} con errores:\n- ${errores.join("\n- ")}`);
}
