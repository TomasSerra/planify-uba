import type { AjusteFlecha } from "@/lib/planEstudio";

export interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Arista {
  desde: string;
  hasta: string;
  final: boolean;
  ajuste?: AjusteFlecha;
}

// Punto donde una flecha pasa por encima de otra. `h` son las claves de las
// aristas que pasan en horizontal y `v`, las que pasan en vertical.
export interface Cruce {
  x: number;
  y: number;
  h: string[];
  v: string[];
}

type Punto = [number, number];

// Altura de una horizontal que toca un carril, con la clave de la línea a la
// que pertenece: dos horizontales a la misma altura son la misma línea sólo si
// comparten clave.
interface Altura {
  y: number;
  linea: string;
}

export interface Ruteo {
  rutas: Map<string, string>;
  // Ancho que cada pasillo necesita para sus carriles (índice = columna de la
  // izquierda). El layout lo usa para separar las columnas lo justo.
  pasillos: number[];
  cruces: Cruce[];
}

const RADIO = 5;
// Chico a propósito: si supera el hueco entre filas, ninguna franja califica
// y las flechas largas terminan rodeando el diagrama por abajo.
const MARGEN_NODO = 3;
// Separación mínima entre dos tramos verticales para reusar el mismo carril.
const HOLGURA_CARRIL = 10;
// Cuánto tiene que sobrar arriba y abajo del nodo destino para permitir una
// entrada fuera del centro (evita que la punta caiga sobre la esquina redonda).
const MARGEN_ENTRADA = 12;
// Separación entre carriles y aire contra las columnas. Si el pasillo no da,
// se comprimen; `pasillos` le pide al layout el ancho que hace falta. El aire
// tiene que superar el padding de la caja del ciclo (p-3 + borde): si no, el
// primer carril cae justo sobre su borde.
export const PASO_CARRIL = 14;
export const AIRE_CARRIL = 16;

// Rutas ortogonales para las flechas del diagrama, al estilo de las imágenes
// oficiales:
// - Cada materia sale por un único punto (derecha) y **todas sus flechas se
//   abren de un solo vertical**, apenas sale.
// - Cada materia destino tiene una **altura de viaje**: sus correlativas se
//   suben a ella en ese mismo vertical y de ahí en adelante van colineales, o
//   sea superpuestas en **una sola línea con una sola punta**. Por eso el
//   empalme queda al lado de las materias de origen y no contra el destino.
// - La que ya sale a una altura que cae dentro del nodo destino queda recta
//   (los puntos colineales se descartan) y las otras se le enganchan.
// - Dos verticales comparten carril si no se superponen en altura, y el orden
//   de los carriles dentro del pasillo se elige minimizando cruces.
// - Si hay columnas en el medio, se cruzan por una franja libre entre nodos.
// `columnaDe` es el índice global de columna (todas las sub-columnas de todos
// los ciclos, de izquierda a derecha).
export function rutear(
  aristas: Arista[],
  rects: Map<string, Rect>,
  columnaDe: Map<string, number>,
  ancho: number,
  // Aire contra cada borde del pasillo (índice = columna izquierda), si no es
  // AIRE_CARRIL: entre ciclos hay que saltar además el padding y el borde de
  // las dos cajas.
  aires: number[] = []
): Ruteo {
  const columnas: Array<{ left: number; right: number; ids: string[] }> = [];
  for (const [id, col] of columnaDe) {
    const r = rects.get(id);
    if (!r) continue;
    const c = (columnas[col] ??= { left: r.left, right: r.right, ids: [] });
    c.left = Math.min(c.left, r.left);
    c.right = Math.max(c.right, r.right);
    c.ids.push(id);
  }

  const centroY = (r: Rect) => (r.top + r.bottom) / 2;

  type Tipo = "adelante" | "vertical" | "lazo";
  interface Tramo {
    a: Arista;
    s: Rect;
    t: Rect;
    cs: number;
    ct: number;
    tipo: Tipo;
  }
  const tramos: Tramo[] = [];
  for (const a of aristas) {
    const s = rects.get(a.desde);
    const t = rects.get(a.hasta);
    const cs = columnaDe.get(a.desde);
    const ct = columnaDe.get(a.hasta);
    if (!s || !t || cs === undefined || ct === undefined) continue;
    let tipo: Tipo = "lazo";
    if (ct > cs) tipo = "adelante";
    else if (ct === cs && vecinos(s, t, columnas[cs]?.ids ?? [], rects)) tipo = "vertical";
    tramos.push({ a, s, t, cs, ct, tipo });
  }

  // Tronco: el tramo que comparten las flechas que viajan juntas. Por default
  // es uno por destino; el JSON puede juntar varios destinos en uno.
  const tronco = (e: Tramo) => e.a.ajuste?.tronco ?? e.a.hasta;
  const entrantes = new Map<string, Tramo[]>();
  for (const e of tramos) {
    if (e.tipo !== "adelante") continue;
    const l = entrantes.get(tronco(e)) ?? [];
    l.push(e);
    entrantes.set(tronco(e), l);
  }

  // Altura pedida a mano: centro de una materia, o la mitad del hueco contra
  // la de arriba o la de abajo en su columna.
  const alturaFija = (a: AjusteFlecha): number | undefined => {
    if (!a.altura) return undefined;
    const [id, lado] = a.altura.split(":");
    const r = rects.get(id);
    const col = columnaDe.get(id);
    if (!r || col === undefined) return undefined;
    let y = centroY(r);
    if (lado === "abajo" || lado === "arriba") {
      const otros = (columnas[col]?.ids ?? []).map((o) => rects.get(o)!);
      if (lado === "abajo") {
        const sig = Math.min(...otros.filter((o) => o.top >= r.bottom).map((o) => o.top));
        y = (r.bottom + (Number.isFinite(sig) ? sig : r.bottom + 20)) / 2;
      } else {
        const ant = Math.max(...otros.filter((o) => o.bottom <= r.top).map((o) => o.bottom));
        y = (r.top + (Number.isFinite(ant) ? ant : r.top - 20)) / 2;
      }
    }
    return y + (a.desvio ?? 0);
  };

  // Franja libre entre filas para cruzar las columnas que hay entre `desde` y
  // `hasta` (sin contarlas). Memoizada: la misma clave siempre da la misma
  // altura, así las flechas que comparten tramo lo comparten de verdad.
  const techoGlobal = Math.min(...[...rects.values()].map((r) => r.top - MARGEN_NODO));
  const franjas = new Map<string, number>();
  const usoFranja = new Map<string, number>();
  const franja = (clave: string, objetivo: number, desde: number, hasta: number) => {
    const memo = franjas.get(clave);
    if (memo !== undefined) return memo;
    const ocupados: Array<[number, number]> = [];
    for (let c = desde + 1; c < hasta; c++)
      for (const id of columnas[c]?.ids ?? []) {
        const r = rects.get(id)!;
        ocupados.push([r.top - MARGEN_NODO, r.bottom + MARGEN_NODO]);
      }
    if (ocupados.length === 0) {
      franjas.set(clave, objetivo);
      return objetivo;
    }
    // Nunca por encima de la primera fila de nodos: ahí están los encabezados.
    // Es la del diagrama entero y no la de las columnas del medio, que en una
    // grilla con huecos pueden arrancar más abajo.
    const techo = Math.min(techoGlobal, ...ocupados.map(([lo]) => lo));
    let mejor: [number, number] = [techo, techo];
    let dist = Infinity;
    for (const [lo, hi] of intervalosLibres(ocupados, techo)) {
      const hiReal = Math.min(hi, lo + 400);
      const d = objetivo < lo ? lo - objetivo : objetivo > hiReal ? objetivo - hiReal : 0;
      if (d < dist) {
        dist = d;
        mejor = [lo, hiReal];
      }
    }
    const [lo, hi] = mejor;
    const usoKey = `${Math.round(lo)}|${desde}|${hasta}`;
    const n = usoFranja.get(usoKey) ?? 0;
    usoFranja.set(usoKey, n + 1);
    const desvio = (n % 2 === 0 ? 1 : -1) * Math.ceil(n / 2) * 6;
    const y = acotar(objetivo + desvio, lo + 2, hi - 2);
    franjas.set(clave, y);
    return y;
  };

  // Cada materia destino tiene una **altura de viaje**: todas sus correlativas
  // se suben a ella en su propio vertical, apenas salen. Desde ahí van
  // colineales, así que se superponen en una sola línea con una sola punta y
  // el empalme cae al lado de las materias de origen. Es una franja libre entre
  // filas, para no pasar por arriba de las columnas que haya en el medio.
  const alturaDe = new Map<string, number>();
  const entradaDe = new Map<string, number>();
  const dentroDe = (t: Rect) => (y: number) =>
    y > t.top + MARGEN_ENTRADA && y < t.bottom - MARGEN_ENTRADA;
  for (const [clave, llegan] of entrantes) {
    // Con varios destinos, el que manda para la altura es el primero.
    const t = llegan[0].t;
    const ct = Math.min(...llegan.map((e) => e.ct));
    const ty = centroY(t);
    const dentro = dentroDe(t);
    const fija = llegan
      .map((e) => (e.a.ajuste ? alturaFija(e.a.ajuste) : undefined))
      .find((y) => y !== undefined);
    let h: number;
    if (fija !== undefined) h = fija;
    else {
      // Si alguna correlativa ya sale a una altura que cae dentro del nodo,
      // esa es la altura de viaje: su flecha queda recta y el resto se le
      // engancha.
      let objetivo: number | undefined;
      for (const e of llegan) {
        const y = centroY(e.s);
        if (dentro(y) && (objetivo === undefined || Math.abs(y - ty) < Math.abs(objetivo - ty)))
          objetivo = y;
      }
      const desde = Math.min(...llegan.map((e) => e.cs));
      h = franja(`d|${clave}`, objetivo ?? ty, desde, ct);
    }
    alturaDe.set(clave, h);
    for (const e of llegan)
      entradaDe.set(e.a.hasta, dentroDe(e.t)(h) ? h : centroY(e.t));
  }
  const entrada = (e: Tramo) => entradaDe.get(e.a.hasta) ?? centroY(e.t);

  // Un grupo = un tramo vertical compartido: el de cada materia (de donde se
  // abren todas sus flechas) y el que acomoda a la altura del nodo destino
  // cuando la de viaje no cae adentro, que ya es una sola línea para todas.
  interface Grupo {
    pasillo: number;
    // Posición forzada desde el JSON dentro del pasillo.
    carril?: number;
    // Alturas de las horizontales que entran al vertical (vienen de la
    // izquierda) y de las que salen de él (siguen hacia la derecha).
    entran: Altura[];
    salen: Altura[];
    lo: number;
    hi: number;
  }
  const grupos = new Map<string, Grupo>();
  const pedir = (
    pasillo: number,
    clave: string,
    entra: Altura,
    sale: Altura,
    carril?: number
  ) => {
    let g = grupos.get(clave);
    if (!g)
      grupos.set(
        clave,
        (g = { pasillo, entran: [], salen: [], lo: Infinity, hi: -Infinity })
      );
    if (carril !== undefined) g.carril = carril;
    const igual = (a: Altura) => (b: Altura) => a.y === b.y && a.linea === b.linea;
    if (!g.entran.some(igual(entra))) g.entran.push(entra);
    if (!g.salen.some(igual(sale))) g.salen.push(sale);
    g.lo = Math.min(g.lo, entra.y, sale.y);
    g.hi = Math.max(g.hi, entra.y, sale.y);
    return clave;
  };
  const salida = (e: Tramo) => `sa|${e.a.desde}|${e.cs}`;
  const ajuste = (e: Tramo) => `aj|${tronco(e)}|${e.ct}`;
  const lazo = (e: Tramo) => `lz|${e.a.desde}|${e.a.hasta}`;

  for (const e of tramos) {
    const sy = centroY(e.s);
    if (e.tipo === "vertical") continue;
    const origen = { y: sy, linea: `o|${e.a.desde}` };
    const destino = (y: number) => ({ y, linea: `d|${e.a.hasta}` });
    if (e.tipo === "lazo") {
      pedir(e.cs, lazo(e), origen, destino(centroY(e.t)));
      continue;
    }
    const h = { y: alturaDe.get(tronco(e))!, linea: `t|${tronco(e)}` };
    pedir(e.cs, salida(e), origen, h, e.a.ajuste?.carril);
    if (Math.abs(entrada(e) - h.y) > 1)
      pedir(e.ct - 1, ajuste(e), h, destino(entrada(e)), e.a.ajuste?.carrilLlegada);
  }

  // Carriles: los grupos que no se pisan en altura comparten uno, y el orden
  // de los carriles dentro del pasillo se elige minimizando cruces.
  interface Carril {
    claves: string[];
    rangos: Array<[number, number]>;
    entran: Altura[];
    salen: Altura[];
    fin: number;
    llegada: boolean;
  }
  const porPasillo = new Map<number, Array<[string, Grupo]>>();
  for (const [clave, g] of grupos) {
    const l = porPasillo.get(g.pasillo) ?? [];
    l.push([clave, g]);
    porPasillo.set(g.pasillo, l);
  }

  const xs = new Map<string, number>();
  const pasillos: number[] = new Array(Math.max(0, columnas.length - 1)).fill(0);
  for (const [pasillo, gs] of porPasillo) {
    const col = columnas[pasillo];
    const sig = columnas[pasillo + 1];
    const izq = col.right;
    const der = sig ? sig.left : Math.min(col.right + 20, ancho - 2);
    const aire = aires[pasillo] ?? AIRE_CARRIL;

    const carriles: Carril[] = [];
    const forzados = new Map<number, string[]>();
    for (const [clave, g] of [...gs].sort((a, b) => a[1].lo - b[1].lo)) {
      // Un grupo sin altura es una recta: no necesita carril propio.
      if (g.hi - g.lo < 1) {
        xs.set(clave, izq + aire);
        continue;
      }
      if (g.carril !== undefined) {
        forzados.set(g.carril, [...(forzados.get(g.carril) ?? []), clave]);
        continue;
      }
      // Las salidas van antes que las llegadas a las que alimentan. Si una
      // salida y una llegada comparten carril, otro par puede pedir el orden
      // al revés y no queda orden posible: por eso no se mezclan.
      const llegada = clave.startsWith("aj|");
      let c = carriles.find(
        (c) => c.llegada === llegada && c.fin + HOLGURA_CARRIL <= g.lo
      );
      if (!c)
        carriles.push(
          (c = {
            claves: [],
            rangos: [],
            entran: [],
            salen: [],
            fin: -Infinity,
            llegada,
          })
        );
      c.claves.push(clave);
      c.rangos.push([g.lo, g.hi]);
      c.entran.push(...g.entran);
      c.salen.push(...g.salen);
      c.fin = Math.max(c.fin, g.hi);
    }

    // Los forzados ocupan su posición y el resto llena los huecos en el orden
    // que minimiza cruces.
    const libres = ordenarCarriles(carriles).map((i) => carriles[i].claves);
    const slots: string[][] = [];
    while (libres.length > 0 || slots.length <= Math.max(-1, ...forzados.keys()))
      slots.push(forzados.get(slots.length) ?? libres.shift() ?? []);
    const n = slots.length;
    if (pasillo < pasillos.length)
      pasillos[pasillo] = (n - 1) * PASO_CARRIL + 2 * aire;
    const paso =
      n > 1
        ? Math.max(2, Math.min(PASO_CARRIL, (der - izq - 2 * aire) / (n - 1)))
        : 0;
    // Pegados a la columna de origen: se unen apenas salen y lo que queda largo
    // son las horizontales, cada una a su altura.
    slots.forEach((claves, pos) => {
      for (const clave of claves) xs.set(clave, izq + aire + pos * paso);
    });
  }
  const carril = (pasillo: number, clave: string) =>
    xs.get(clave) ?? columnas[pasillo].right + (aires[pasillo] ?? AIRE_CARRIL);

  const rutas = new Map<string, string>();
  const polilineas = new Map<string, Punto[]>();
  for (const e of tramos) {
    const { a, s, t } = e;
    const sy = centroY(s);
    const ty = centroY(t);
    let puntos: Punto[];
    if (e.tipo === "vertical") {
      const cx = (s.left + s.right) / 2;
      puntos =
        t.top >= s.bottom
          ? [[cx, s.bottom], [cx, t.top]]
          : [[cx, s.top], [cx, t.bottom]];
    } else if (e.tipo === "lazo") {
      const x = carril(e.cs, lazo(e));
      puntos = [[s.right, sy], [x, sy], [x, ty], [t.right, ty]];
    } else {
      const ey = entrada(e);
      const h = alturaDe.get(tronco(e))!;
      const x1 = carril(e.cs, salida(e));
      puntos = [[s.right, sy], [x1, sy], [x1, h]];
      if (Math.abs(ey - h) > 1) {
        const x2 = carril(e.ct - 1, ajuste(e));
        puntos.push([x2, h], [x2, ey]);
      }
      puntos.push([t.left, ey]);
    }
    polilineas.set(`${a.desde}-${a.hasta}`, sinRedundantes(puntos));
  }
  for (const [k, p] of polilineas)
    rutas.set(k, caminoRedondeado(p, empalmes(k, p, polilineas)));
  return { rutas, pasillos, cruces: cruces(polilineas) };
}

// Cruces entre una horizontal de una flecha y un vertical de otra, con el
// punto adentro de los dos tramos. En los empalmes el punto cae en la punta de
// alguno, así que no cuentan; los tramos colineales (troncos) tampoco, porque
// no se cruzan. Varias flechas por el mismo punto se juntan en un solo cruce.
function cruces(polilineas: Map<string, Punto[]>): Cruce[] {
  const H: Array<{ k: string; y: number; x1: number; x2: number }> = [];
  const V: Array<{ k: string; x: number; y1: number; y2: number }> = [];
  for (const [k, p] of polilineas)
    for (let i = 1; i < p.length; i++) {
      const [ax, ay] = p[i - 1];
      const [bx, by] = p[i];
      if (Math.abs(ay - by) < 0.5)
        H.push({ k, y: ay, x1: Math.min(ax, bx), x2: Math.max(ax, bx) });
      else if (Math.abs(ax - bx) < 0.5)
        V.push({ k, x: ax, y1: Math.min(ay, by), y2: Math.max(ay, by) });
    }
  const M = RADIO + 1;
  // Un punto donde alguna flecha dobla o termina es un empalme: no se corta.
  const vertices = new Set<string>();
  for (const p of polilineas.values())
    for (const [x, y] of p) vertices.add(`${Math.round(x)}|${Math.round(y)}`);
  const out = new Map<string, Cruce>();
  for (const h of H)
    for (const v of V) {
      if (h.k === v.k) continue;
      if (v.x <= h.x1 + M || v.x >= h.x2 - M) continue;
      if (h.y <= v.y1 + M || h.y >= v.y2 - M) continue;
      const id = `${Math.round(v.x)}|${Math.round(h.y)}`;
      if (vertices.has(id)) continue;
      const c = out.get(id) ?? { x: v.x, y: h.y, h: [], v: [] };
      if (!c.h.includes(h.k)) c.h.push(h.k);
      if (!c.v.includes(v.k)) c.v.push(v.k);
      out.set(id, c);
    }
  // Si una misma flecha pasa por el punto en las dos direcciones, es un
  // empalme de su tronco y no un cruce.
  return [...out.values()].filter((c) => !c.h.some((k) => c.v.includes(k)));
}

// Orden de los carriles dentro del pasillo, desde la columna de origen hacia
// adelante. Una horizontal cruza un carril cuando le pasa por delante y el
// carril la tapa en altura: las que entran pasan por todo lo que quede a su
// izquierda y las que salen, por todo lo que quede a su derecha.
function ordenarCarriles(carriles: Array<{
  rangos: Array<[number, number]>;
  entran: Altura[];
  salen: Altura[];
}>): number[] {
  const n = carriles.length;
  const idx = carriles.map((_, i) => i);
  if (n < 2) return idx;
  const tapa = (i: number, y: number) =>
    carriles[i].rangos.some(([lo, hi]) => lo < y - 0.5 && hi > y + 0.5);
  // Si un carril sale a la misma altura a la que entra otro que está más a la
  // derecha, las dos horizontales se pisan y parecen una sola línea que va de
  // la materia de una a la materia de la otra. Al revés no se tocan, así que
  // es cuestión de ordenarlos: pesa más que un cruce, porque miente.
  const pisa = (i: number, j: number) =>
    carriles[i].salen.filter((a) =>
      carriles[j].entran.some((b) => Math.abs(a.y - b.y) < 1 && a.linea !== b.linea)
    ).length;
  // Al revés, si es la misma línea (un tronco que sigue en el carril de
  // llegada), el que la recibe tiene que quedar a la derecha: si no, la
  // horizontal vuelve para atrás.
  const conecta = (i: number, j: number) =>
    carriles[i].salen.filter((a) =>
      carriles[j].entran.some((b) => Math.abs(a.y - b.y) < 1 && a.linea === b.linea)
    ).length;
  const costo = (orden: number[]) => {
    let c = 0;
    for (let p = 0; p < n; p++) {
      const g = carriles[orden[p]];
      for (let q = 0; q < n; q++) {
        if (p === q) continue;
        const otro = orden[q];
        if (q < p) for (const a of g.entran) c += tapa(otro, a.y) ? 1 : 0;
        else {
          for (const a of g.salen) c += tapa(otro, a.y) ? 1 : 0;
          c += 3 * pisa(orden[p], otro) + 5 * conecta(otro, orden[p]);
        }
      }
    }
    return c;
  };
  const centro = (i: number) =>
    carriles[i].rangos.reduce((a, [lo, hi]) => a + (lo + hi) / 2, 0) /
    carriles[i].rangos.length;
  const largo = (i: number) =>
    Math.max(...carriles[i].rangos.map(([lo, hi]) => hi - lo));
  const arranques = [
    idx,
    [...idx].sort((a, b) => centro(a) - centro(b)),
    [...idx].sort((a, b) => centro(b) - centro(a)),
    [...idx].sort((a, b) => largo(a) - largo(b)),
    [...idx].sort((a, b) => largo(b) - largo(a)),
  ];
  let mejor = idx;
  let mejorC = Infinity;
  for (const arranque of arranques) {
    let orden = arranque;
    let c = costo(orden);
    for (let pasada = 0; pasada < 12; pasada++) {
      let mejoro = false;
      for (let i = 0; i < n - 1; i++) {
        const alt = [...orden];
        [alt[i], alt[i + 1]] = [alt[i + 1], alt[i]];
        const ca = costo(alt);
        if (ca < c) {
          orden = alt;
          c = ca;
          mejoro = true;
        }
      }
      if (!mejoro) break;
    }
    if (c < mejorC) {
      mejorC = c;
      mejor = orden;
    }
  }
  return mejor;
}

const acotar = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// Dos nodos de la misma columna sin ningún otro nodo entre ellos.
function vecinos(s: Rect, t: Rect, ids: string[], rects: Map<string, Rect>): boolean {
  const arriba = Math.min(s.bottom, t.bottom);
  const abajo = Math.max(s.top, t.top);
  return !ids.some((id) => {
    const r = rects.get(id)!;
    return r !== s && r !== t && r.top >= arriba && r.bottom <= abajo;
  });
}

function intervalosLibres(
  ocupados: Array<[number, number]>,
  min: number
): Array<[number, number]> {
  ocupados.sort((a, b) => a[0] - b[0]);
  const libres: Array<[number, number]> = [];
  let cursor = min;
  for (const [lo, hi] of ocupados) {
    if (lo > cursor) libres.push([cursor, lo]);
    cursor = Math.max(cursor, hi);
  }
  libres.push([cursor, cursor + 400]);
  return libres.filter(([lo, hi]) => hi - lo >= 6);
}

// Saca puntos repetidos y colineales: así dos materias a la misma altura se
// unen con una recta, sin el escaloncito de pasar por el carril.
function sinRedundantes(puntos: Punto[]): Punto[] {
  const p: Punto[] = [];
  for (const q of puntos) {
    const u = p[p.length - 1];
    if (u && Math.abs(u[0] - q[0]) < 0.5 && Math.abs(u[1] - q[1]) < 0.5) continue;
    const v = p[p.length - 2];
    if (u && v && ((v[0] === u[0] && u[0] === q[0]) || (v[1] === u[1] && u[1] === q[1])))
      p.pop();
    p.push(q);
  }
  return p;
}

// Vértices donde la flecha se junta o se separa de otra: ahí la esquina va
// recta, porque una curva en una bifurcación se lee como una sola línea que
// dobla. Las esquinas que comparte con otra flecha que sigue igual (mismo
// tramo de tronco) no son bifurcación y se redondean.
function empalmes(k: string, p: Punto[], polilineas: Map<string, Punto[]>): Set<number> {
  const out = new Set<number>();
  for (let i = 1; i < p.length - 1; i++) {
    const propias = direcciones(p, p[i]);
    for (const [otra, q] of polilineas) {
      if (otra === k) continue;
      const ajenas = direcciones(q, p[i]);
      if (ajenas.size === 0) continue;
      if (ajenas.size !== propias.size || [...ajenas].some((d) => !propias.has(d))) {
        out.add(i);
        break;
      }
    }
  }
  return out;
}

// Hacia dónde sale la polilínea desde el punto b (si pasa por él).
function direcciones(p: Punto[], [bx, by]: Punto): Set<string> {
  const out = new Set<string>();
  const hacia = ([x, y]: Punto) => {
    if (Math.abs(x - bx) > 0.5) out.add(x > bx ? "+x" : "-x");
    else if (Math.abs(y - by) > 0.5) out.add(y > by ? "+y" : "-y");
  };
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1];
    const [cx, cy] = p[i];
    const enX = bx >= Math.min(ax, cx) - 0.5 && bx <= Math.max(ax, cx) + 0.5;
    const enY = by >= Math.min(ay, cy) - 0.5 && by <= Math.max(ay, cy) + 0.5;
    if (!enX || !enY) continue;
    hacia(p[i - 1]);
    hacia(p[i]);
  }
  return out;
}

function caminoRedondeado(p: Punto[], rectas: Set<number>): string {
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [ax, ay] = p[i - 1];
    const [bx, by] = p[i];
    const [cx, cy] = p[i + 1];
    if (rectas.has(i)) {
      d += ` L${bx},${by}`;
      continue;
    }
    const r = Math.min(
      RADIO,
      Math.hypot(bx - ax, by - ay) / 2,
      Math.hypot(cx - bx, cy - by) / 2
    );
    const inX = bx - Math.sign(bx - ax) * r;
    const inY = by - Math.sign(by - ay) * r;
    const outX = bx + Math.sign(cx - bx) * r;
    const outY = by + Math.sign(cy - by) * r;
    d += ` L${inX},${inY} Q${bx},${by} ${outX},${outY}`;
  }
  const last = p[p.length - 1];
  d += ` L${last[0]},${last[1]}`;
  return d;
}
