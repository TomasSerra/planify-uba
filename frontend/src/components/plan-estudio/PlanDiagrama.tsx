import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertTriangle } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  estaBloqueada,
  estadoDe,
  formatNota,
  llevaNota,
  nombreVisible,
  type MateriaPlan,
  type PlanIndex,
  type Progreso,
} from "@/lib/planEstudio";
import type { ProgresoMateria } from "@/lib/types";
import { EstadoIcon, estiloNodo } from "./estado";
import { MateriaEditor } from "./MateriaEditor";
import { MateriaDrawer } from "./PlanLista";
import { AIRE_CARRIL, rutear, type Arista, type Rect } from "./rutas";

interface Props {
  idx: PlanIndex;
  progreso: Progreso;
  onChange: ((m: ProgresoMateria) => void) | null;
  onRequireLogin: () => void;
  // Mobile: edición en drawer y sin hover (en touch el hover queda "pegado"
  // después del tap y deja resaltadas flechas que nadie pidió).
  touch?: boolean;
}

// Los mismos gaps del layout de acá abajo (gap-14 entre columnas del ciclo;
// gap-10 + los dos padding p-3 + los dos bordes entre cajas de ciclo).
const GAP_COLUMNAS = 56;
const GAP_CICLOS = 66;
// Entre ciclos los carriles arrancan pasando el padding y el borde de la caja:
// si no, el primero queda pegado al borde y parece parte de él.
const AIRE_CICLOS = AIRE_CARRIL + 8;
// En la grilla, un pasillo sin carriles se angosta: sólo lo cruzan rectas.
const GAP_VACIO = 24;
// Corte en los cruces: medio largo sobre la línea de abajo y grosor (tiene que
// tapar el trazo resaltado, que es más grueso).
const CORTE = 6;
const ANCHO_CORTE = 4;

// Un ciclo va en grilla si alguna de sus materias declara `fila`.
const enGrilla = (cols: MateriaPlan[][]) =>
  cols.some((col) => col.some((m) => m.fila !== undefined));

export function PlanDiagrama({
  idx,
  progreso,
  onChange,
  onRequireLogin,
  touch = false,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const contenedor = useRef<HTMLDivElement>(null);
  const nodos = useRef(new Map<string, HTMLElement>());
  const [rects, setRects] = useState<Map<string, Rect>>(new Map());
  const [tam, setTam] = useState({ w: 0, h: 0 });
  // Ancho extra por pasillo, pedido por el ruteo (índice = columna izquierda).
  const [extra, setExtra] = useState<number[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const markerId = useId().replace(/:/g, "");
  // Hay más diagrama a la derecha: se muestra un degradé como pista de scroll.
  const [masDerecha, setMasDerecha] = useState(false);

  useEffect(() => {
    const el = scroller.current;
    if (!el || !touch) return;
    const update = () =>
      setMasDerecha(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [touch]);

  // Sub-columnas por ciclo, respetando el orden del JSON dentro de cada una.
  const columnas = useMemo(() => {
    let desde = 0;
    return idx.plan.ciclos.map((ciclo) => {
      const cols: MateriaPlan[][] = [];
      for (const m of idx.plan.materias) {
        if (m.ciclo !== ciclo.id) continue;
        const c = idx.columnas.get(m.id) ?? 0;
        (cols[c] ??= []).push(m);
      }
      const llenas = cols.filter(Boolean);
      // Índice global de la primera sub-columna del ciclo.
      const inicio = desde;
      desde += llenas.length;
      return { ciclo, cols: llenas, desde: inicio };
    });
  }, [idx]);

  const columnaDe = useMemo(() => {
    const out = new Map<string, number>();
    let i = 0;
    for (const { cols } of columnas)
      for (const col of cols) {
        for (const m of col) out.set(m.id, i);
        i++;
      }
    return out;
  }, [columnas]);

  // Pasillo base entre columna y columna, según el layout: dentro del ciclo es
  // el gap de la grilla; entre ciclos, el gap + el padding de las dos cajas.
  const pasilloBase = useMemo(() => {
    const out: number[] = [];
    for (const { cols } of columnas)
      for (let i = 0; i < cols.length; i++)
        out.push(i === cols.length - 1 ? GAP_CICLOS : GAP_COLUMNAS);
    out.pop();
    return out;
  }, [columnas]);

  const aristas = useMemo(() => {
    const out: Arista[] = [];
    for (const m of idx.plan.materias) {
      const finales = new Set(m.correlativas_final ?? []);
      const ids = new Set([...(m.correlativas ?? []), ...finales]);
      for (const id of ids)
        if (idx.materias.has(id))
          out.push({
            desde: id,
            hasta: m.id,
            final: finales.has(id),
            ajuste: m.flechas?.[id],
          });
    }
    return out;
  }, [idx]);

  const medir = useCallback(() => {
    const cont = contenedor.current;
    if (!cont) return;
    const base = cont.getBoundingClientRect();
    const next = new Map<string, Rect>();
    for (const [id, el] of nodos.current) {
      const r = el.getBoundingClientRect();
      next.set(id, {
        left: r.left - base.left,
        right: r.right - base.left,
        top: r.top - base.top,
        bottom: r.bottom - base.top,
      });
    }
    setRects(next);
    setTam({ w: cont.offsetWidth, h: cont.offsetHeight });
  }, []);

  // Se re-mide con cada cambio de progreso: la nota o el ícono de aviso pueden
  // cambiar el alto de un nodo y correr los de abajo.
  useLayoutEffect(() => {
    medir();
  }, [medir, idx, progreso, extra]);

  useLayoutEffect(() => {
    const cont = contenedor.current;
    if (!cont) return;
    const ro = new ResizeObserver(medir);
    ro.observe(cont);
    return () => ro.disconnect();
  }, [medir]);

  const { rutas, pasillos, cruces } = useMemo(
    () =>
      rutear(
        aristas,
        rects,
        columnaDe,
        tam.w,
        pasilloBase.map((g) => (g === GAP_CICLOS ? AIRE_CICLOS : AIRE_CARRIL))
      ),
    [aristas, rects, columnaDe, tam.w, pasilloBase]
  );

  // Segunda pasada: los pasillos que no dan para sus carriles piden ancho y el
  // layout se los da. Lo que pide sale de cuántos carriles hay (que depende de
  // las alturas), así que no cambia al ensanchar: no hay ida y vuelta.
  useLayoutEffect(() => {
    const next = pasillos.map((p, i) =>
      Math.max(0, Math.ceil(p - (pasilloBase[i] ?? GAP_COLUMNAS)))
    );
    setExtra((prev) =>
      prev.length === next.length && prev.every((v, i) => v === next[i])
        ? prev
        : next
    );
  }, [pasillos, pasilloBase]);

  const activo = seleccion ?? hover;
  const clave = (a: Arista) => `${a.desde}-${a.hasta}`;
  const porClave = useMemo(
    () => new Map(aristas.map((a) => [clave(a), a])),
    [aristas]
  );
  const relacionados = useMemo(() => {
    if (!activo) return null;
    const set = new Set([activo]);
    for (const a of aristas) {
      if (a.desde === activo) set.add(a.hasta);
      if (a.hasta === activo) set.add(a.desde);
    }
    return set;
  }, [activo, aristas]);

  const esActiva = (a: Arista) =>
    activo !== null && (a.desde === activo || a.hasta === activo);
  // Estilo de una flecha, o null si no se dibuja.
  const trazo = (a: Arista) => {
    const act = esActiva(a);
    // Las de final sólo se dibujan para la materia activa (en la imagen oficial
    // van como texto): con todas visibles T.O. es ilegible. Su ruta igual se
    // calcula siempre, así nada se mueve al aparecer.
    if (a.final && !act) return null;
    const reposo = a.ajuste?.opacidad ?? 0.7;
    return {
      stroke: act ? "#861f5c" : "#94a3b8",
      strokeWidth: act ? 2 : 1.25,
      strokeOpacity: activo === null ? reposo : act ? 1 : 0.15,
    };
  };

  const setNodo = (id: string) => (el: HTMLElement | null) => {
    if (el) nodos.current.set(id, el);
    else nodos.current.delete(id);
  };

  // Las activas se dibujan al final para que queden por encima de las demás.
  const aristasOrdenadas = activo
    ? [
        ...aristas.filter((a) => a.desde !== activo && a.hasta !== activo),
        ...aristas.filter((a) => a.desde === activo || a.hasta === activo),
      ]
    : aristas;

  const irA = (id: string) => {
    setSeleccion(null);
    setHover(null);
    requestAnimationFrame(() => {
      setSeleccion(id);
      nodos.current.get(id)?.scrollIntoView({
        block: "nearest",
        inline: touch ? "center" : "nearest",
        behavior: "smooth",
      });
    });
  };

  const nodo = (m: MateriaPlan, color: string) => (
    <Nodo
      key={m.id}
      nodoRef={setNodo(m.id)}
      idx={idx}
      materia={m}
      color={color}
      progreso={progreso}
      atenuado={relacionados !== null && !relacionados.has(m.id)}
      abierto={seleccion === m.id}
      onOpenChange={(v) => {
        setSeleccion((actual) => (v ? m.id : actual === m.id ? null : actual));
        if (!v) setHover(null);
      }}
      onHover={setHover}
      touch={touch}
      editor={
        touch ? null : (
          <MateriaEditor
            idx={idx}
            materia={m}
            progreso={progreso}
            onChange={onChange}
            onRequireLogin={() => {
              setSeleccion(null);
              onRequireLogin();
            }}
            onListo={() => setSeleccion(null)}
            onSelectMateria={irA}
          />
        )
      }
    />
  );

  return (
    <div className="relative">
      <div
        ref={scroller}
        className={cn(
          "overflow-x-auto",
          touch ? "touch-pan-x touch-pan-y overscroll-x-contain" : "pb-2"
        )}
      >
        <div
          ref={contenedor}
          // En touch el padding va acá adentro y no en la Card: así las
          // materias se deslizan hasta el borde de la caja en vez de cortarse
          // contra un margen interno.
          className={cn(
            "relative mx-auto flex w-max gap-10",
            touch ? "p-3" : "p-1"
          )}
        >
          <svg
            className="pointer-events-none absolute inset-0"
            width={tam.w}
            height={tam.h}
            aria-hidden
          >
            <defs>
              {(["base", "activa"] as const).map((v) => (
                <marker
                  key={v}
                  id={`${markerId}-${v}`}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path
                    d="M0,0 L8,4 L0,8 z"
                    fill={v === "activa" ? "#861f5c" : "#94a3b8"}
                  />
                </marker>
              ))}
            </defs>
            {aristasOrdenadas.map((a) => {
              const d = rutas.get(clave(a));
              const t = trazo(a);
              if (!d || !t) return null;
              return (
                <path
                  key={clave(a)}
                  d={d}
                  fill="none"
                  strokeLinejoin="round"
                  {...t}
                  strokeDasharray={a.final ? "5 4" : undefined}
                  markerEnd={`url(#${markerId}-${esActiva(a) ? "activa" : "base"})`}
                />
              );
            })}
            {cruces.map((c) => {
              const visibles = (ks: string[]) =>
                ks.map((k) => porClave.get(k)!).filter((a) => trazo(a) !== null);
              const h = visibles(c.h);
              const v = visibles(c.v);
              if (h.length === 0 || v.length === 0) return null;
              // La horizontal pasa por arriba, salvo que la activa sea la
              // vertical: una flecha resaltada nunca se corta.
              const hActiva = h.some(esActiva);
              const vActiva = v.some(esActiva);
              if (hActiva && vActiva) return null;
              const arribaEsV = vActiva && !hActiva;
              const arriba = (arribaEsV ? v : h).find(esActiva) ?? (arribaEsV ? v : h)[0];
              const t = trazo(arriba)!;
              const [cx, cy] = arribaEsV ? [CORTE, 0] : [0, CORTE];
              const [px, py] = arribaEsV ? [0, ANCHO_CORTE / 2 + 1] : [ANCHO_CORTE / 2 + 1, 0];
              return (
                <g key={`${c.x}|${c.y}`}>
                  <line
                    x1={c.x - cx}
                    y1={c.y - cy}
                    x2={c.x + cx}
                    y2={c.y + cy}
                    stroke="white"
                    strokeWidth={ANCHO_CORTE}
                  />
                  <line
                    x1={c.x - px}
                    y1={c.y - py}
                    x2={c.x + px}
                    y2={c.y + py}
                    stroke={t.stroke}
                    strokeWidth={t.strokeWidth}
                    strokeOpacity={t.strokeOpacity}
                  />
                </g>
              );
            })}
          </svg>

          {/* Las secciones no van posicionadas a propósito: así su fondo se pinta
            debajo del SVG (que es absolute) y las flechas quedan visibles,
            mientras los nodos (relative z-10) quedan por encima. */}
          {columnas.map(({ ciclo, cols, desde }) => (
            <section
              key={ciclo.id}
              className="flex flex-col rounded-xl border border-border bg-white"
              style={{ marginRight: extra[desde + cols.length - 1] }}
            >
              <header
                className="rounded-t-xl px-3 py-2 text-white"
                style={{ backgroundColor: ciclo.color }}
              >
                <h2 className="text-sm font-bold leading-tight">
                  {ciclo.nombre}
                </h2>
                {ciclo.descripcion && (
                  <p className="text-[11px] leading-tight text-white/85">
                    {ciclo.descripcion}
                  </p>
                )}
              </header>
              {enGrilla(cols) ? (
                <div
                  className="grid auto-rows-[minmax(52px,auto)] gap-y-5 p-3"
                  style={{
                    gridTemplateColumns: cols
                      .map((_, i) =>
                        i < cols.length - 1
                          ? `140px ${
                              pasillos[desde + i] === 0
                                ? GAP_VACIO
                                : GAP_COLUMNAS + (extra[desde + i] ?? 0)
                            }px`
                          : "140px"
                      )
                      .join(" "),
                  }}
                >
                  {cols.flatMap((col, i) =>
                    col.map((m) => (
                      // Centrado en su fila: así dos materias de la misma fila
                      // quedan a la misma altura aunque una sea más alta.
                      <div
                        key={m.id}
                        className="flex flex-col justify-center"
                        style={{ gridColumn: 2 * i + 1, gridRow: (m.fila ?? 0) + 1 }}
                      >
                        {nodo(m, ciclo.color)}
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="flex gap-14 p-3">
                  {cols.map((col, i) => (
                    <div
                      key={i}
                      className="flex w-[140px] flex-col gap-5"
                      style={{
                        marginRight:
                          i < cols.length - 1 ? extra[desde + i] : undefined,
                      }}
                    >
                      {col.map((m) => nodo(m, ciclo.color))}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
      {touch && (
        <>
          <div
            aria-hidden
            className={cn(
              // z-20: los nodos van en z-10 y si no se pintan encima del degradé.
              "pointer-events-none absolute inset-y-0 right-0 z-20 w-10 bg-gradient-to-l from-white to-transparent transition-opacity",
              masDerecha ? "opacity-100" : "opacity-0"
            )}
          />
          <MateriaDrawer
            idx={idx}
            materia={seleccion ? idx.materias.get(seleccion) : undefined}
            progreso={progreso}
            onChange={onChange}
            onRequireLogin={onRequireLogin}
            onClose={() => setSeleccion(null)}
            onSelectMateria={irA}
          />
        </>
      )}
    </div>
  );
}

interface NodoProps {
  idx: PlanIndex;
  materia: MateriaPlan;
  color: string;
  progreso: Progreso;
  atenuado: boolean;
  abierto: boolean;
  onOpenChange: (v: boolean) => void;
  onHover: (id: string | null) => void;
  touch: boolean;
  editor: React.ReactNode;
}

function Nodo({
  nodoRef,
  idx,
  materia,
  color,
  progreso,
  atenuado,
  abierto,
  onOpenChange,
  onHover,
  touch,
  editor,
}: NodoProps & { nodoRef: (el: HTMLElement | null) => void }) {
  const estado = estadoDe(progreso, materia.id);
  const bloqueada = estaBloqueada(idx, materia, progreso);
  const nota = progreso.get(materia.id)?.nota;
  const { className, style } = estiloNodo(estado, bloqueada, color);
  const aviso = bloqueada && estado !== "pendiente";

  const boton = (
    <button
      ref={nodoRef}
      type="button"
      lang="es"
      {...(touch
        ? { onClick: () => onOpenChange(true) }
        : {
            onMouseEnter: () => onHover(materia.id),
            onMouseLeave: () => onHover(null),
            onFocus: () => onHover(materia.id),
            onBlur: () => onHover(null),
          })}
      aria-label={`${materia.nombre}: ${estado}${bloqueada ? ", faltan correlativas" : ""}`}
      className={cn(
        "relative z-10 flex min-h-[52px] w-full flex-col justify-center rounded-lg px-2 py-1.5 text-left text-[12px] font-medium leading-tight shadow-sm transition-[opacity,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1",
        touch ? "touch-manipulation" : "hover:shadow-md",
        className,
        atenuado && "opacity-40",
        abierto && "ring-2 ring-primary ring-offset-1"
      )}
      style={style}
    >
      <span className="flex items-start gap-1">
        {/* min-w-0 + overflow-wrap: sin esto una palabra larga no se corta
                en los 140px y empuja el ícono fuera de la caja. */}
        <span className="min-w-0 flex-1 hyphens-auto [overflow-wrap:anywhere]">
          {materia.codigo !== undefined && (
            <span className="mr-1 opacity-70">{materia.codigo}.</span>
          )}
          {nombreVisible(materia, progreso)}
        </span>
        <EstadoIcon estado={estado} bloqueada={bloqueada} className="mt-px" />
      </span>
      {(aviso || (estado === "aprobada" && llevaNota(materia))) && (
        <span className="mt-1 flex items-center gap-1 text-[11px]">
          {estado === "aprobada" && llevaNota(materia) && (
            <span className="rounded bg-white/25 px-1 font-semibold tabular-nums">
              {nota != null ? formatNota(nota) : "Sin nota"}
            </span>
          )}
          {aviso && (
            <AlertTriangle
              className={cn(
                "size-3.5",
                estado === "aprobada" ? "text-amber-200" : "text-amber-600"
              )}
              aria-hidden
            />
          )}
        </span>
      )}
    </button>
  );

  if (touch) return boton;

  return (
    <Popover open={abierto} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{boton}</PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        collisionPadding={16}
        className="max-h-[min(560px,var(--radix-popover-content-available-height))] w-96 overflow-y-auto p-4"
      >
        {editor}
      </PopoverContent>
    </Popover>
  );
}
