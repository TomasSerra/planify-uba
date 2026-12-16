"""Armador de planes de cursada.

Dada una selección de materias y restricciones del usuario, genera todas las
combinaciones válidas (sin solapamiento horario) — una opción por materia,
donde cada opción es comisión + los teóricos/seminarios que la acompañan.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import time
from itertools import combinations, product as iproduct
from math import prod
from time import monotonic
from typing import Callable, Iterable, Iterator, Literal

from pydantic import BaseModel, Field, field_serializer, model_validator

from .models import CursoSummary


DIAS_VALIDOS = {"lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"}


class FranjaExcluida(BaseModel):
    dias: list[str] = Field(..., min_length=1, description="Uno o más días: lunes/.../sabado")
    hora_inicio: time
    hora_fin: time

    # "HH:MM" como lo manda el FE: con los segundos, el estado que vuelve de un
    # grupo o un favorito no matchea la grilla del selector de horas.
    @field_serializer("hora_inicio", "hora_fin")
    def _hhmm(self, v: time) -> str:
        return v.strftime("%H:%M")


class MateriaSeleccionada(BaseModel):
    codigo: int
    catedra_id: int | None = Field(
        None, description="Si se setea, restringe a esta cátedra; si no, permite todas"
    )
    profesores: list[str] | None = Field(
        default=None,
        description=(
            "Profesores permitidos para las comisiones de esta materia. "
            "None / ausente = todos. Lista vacía = ninguno (esa materia no "
            "tendrá opciones). Solo aplica al curso comisión, no a "
            "teóricos/seminarios."
        ),
    )
    sede: str | None = Field(
        default=None,
        description=(
            "Sede específica para esta materia. Si se setea, hace override "
            "de sedes_permitidas general. None = se aplica el filtro general."
        ),
    )
    comision_codigo: str | None = Field(
        default=None,
        description=(
            "Código de la comisión a fijar. Requiere catedra_id: los códigos "
            "de comisión son únicos por cátedra, no globalmente."
        ),
    )
    teorico_libre: bool = Field(
        default=False,
        description=(
            "Si es True, la comisión puede ir con cualquier teórico de su "
            "cátedra en vez de sólo con el que obliga. False (default) = "
            "comportamiento atado de siempre."
        ),
    )
    seminario_libre: bool = Field(
        default=False,
        description="Idem teorico_libre, para los seminarios.",
    )

    @model_validator(mode="after")
    def _comision_requiere_catedra(self) -> "MateriaSeleccionada":
        if self.comision_codigo is not None and self.catedra_id is None:
            raise ValueError("comision_codigo requiere catedra_id")
        return self


class PlanRequest(BaseModel):
    materias: list[MateriaSeleccionada] = Field(..., min_length=1, max_length=10)
    dias_excluidos: list[str] = Field(
        default_factory=list,
        description="Días enteros en los que no se quiere cursar",
    )
    franjas_excluidas: list[FranjaExcluida] = Field(
        default_factory=list,
        description="Franjas horarias (días + rango) no disponibles",
    )
    sedes_permitidas: list[str] = Field(
        default_factory=list,
        description="Sedes permitidas (HY/IN/SI/AV/EC). Vacío = todas.",
    )
    max_bache_horas: float | None = Field(
        default=None,
        ge=0,
        description=(
            "Bache máximo permitido entre clases consecutivas del mismo día, "
            "en horas. None = sin límite."
        ),
    )
    min_dias_semana: int | None = Field(
        default=None,
        ge=1,
        le=7,
        description=(
            "Mínimo de días distintos en los que se reparten las clases del plan. "
            "None = sin mínimo."
        ),
    )
    max_dias_semana: int | None = Field(
        default=None,
        ge=1,
        le=7,
        description=(
            "Máximo de días distintos en los que se reparten las clases del plan. "
            "None = sin máximo."
        ),
    )
    min_horas_dia: float | None = Field(
        default=None,
        ge=0,
        description=(
            "Mínimo de horas por día (span: de la primera a la última clase de "
            "cada día con clases). None = sin mínimo."
        ),
    )
    max_horas_dia: float | None = Field(
        default=None,
        ge=0,
        description=(
            "Máximo de horas por día (span: de la primera a la última clase de "
            "cada día con clases). None = sin máximo."
        ),
    )
    max_planes: int = Field(20, ge=1, le=100)
    solo_con_cupos: bool = Field(
        default=False,
        description=(
            "Si True, descarta opciones cuya comisión no tenga cupos disponibles "
            "(vacantes NULL o <= 0). Teóricos/seminarios no se miran: comparten "
            "el cupo de la comisión vía comision_obliga."
        ),
    )

    @model_validator(mode="after")
    def _validar_rangos(self) -> "PlanRequest":
        _validar_rangos_dias_horas(self)
        return self


def _validar_rangos_dias_horas(obj: "PlanRequest | EstadoMiembro") -> None:
    if (
        obj.min_dias_semana is not None
        and obj.max_dias_semana is not None
        and obj.min_dias_semana > obj.max_dias_semana
    ):
        raise ValueError("min_dias_semana no puede ser mayor que max_dias_semana")
    if (
        obj.min_horas_dia is not None
        and obj.max_horas_dia is not None
        and obj.min_horas_dia > obj.max_horas_dia
    ):
        raise ValueError("min_horas_dia no puede ser mayor que max_horas_dia")


def _request_uses_filters(req: PlanRequest, anuales: set[int]) -> bool:
    """Detecta si el request usa alguna feature Pro (filtros).

    `anuales` son los códigos de las materias del request que se cursan todo el
    año: ahí cátedra y comisión son gratis, porque el alumno ya está cursando una
    comisión concreta y necesita bloquear ese horario para armar el resto.
    """
    # `dias_excluidos` y `solo_con_cupos` son gratis (el FE no los gatea).
    # Pro: franjas, sedes, bache máximo, y cátedra/comisión/profesores/sede por materia.
    if req.franjas_excluidas or req.sedes_permitidas:
        return True
    if req.max_bache_horas is not None:
        return True
    if req.min_dias_semana is not None or req.max_dias_semana is not None:
        return True
    if req.min_horas_dia is not None or req.max_horas_dia is not None:
        return True
    for m in req.materias:
        if m.profesores is not None or m.sede is not None:
            return True
        # Desatar el teórico/seminario de su comisión es Pro incluso en anuales.
        if m.teorico_libre or m.seminario_libre:
            return True
        if m.codigo in anuales:
            continue
        if m.catedra_id is not None or m.comision_codigo is not None:
            return True
    return False


class CursoEnPlan(CursoSummary):
    catedra_id: int
    profesor: str | None = None
    sede: str | None = None
    vacantes: int | None = None


class OpcionMateria(BaseModel):
    materia_codigo: int
    materia_nombre: str
    catedra_id: int
    catedra_numero: str | None = None
    catedra_titular: str | None = None
    cursos: list[CursoEnPlan]  # comisión + obligaciones


class Plan(BaseModel):
    opciones: list[OpcionMateria]


class PlanResponse(BaseModel):
    planes: list[Plan]
    total_generados: int
    materias_sin_opciones: list[int] = Field(
        default_factory=list,
        description="Códigos de materia donde ninguna opción cumple las restricciones",
    )


def _curso_cumple_restricciones(
    curso: CursoEnPlan,
    dias_excluidos: set[str],
    franjas: list[FranjaExcluida],
    sedes_permitidas: set[str],
) -> bool:
    if sedes_permitidas and curso.sede and curso.sede not in sedes_permitidas:
        return False
    if curso.dia and curso.dia in dias_excluidos:
        return False
    if curso.dia and curso.hora_inicio and curso.hora_fin:
        for f in franjas:
            if curso.dia in f.dias and curso.hora_inicio < f.hora_fin and f.hora_inicio < curso.hora_fin:
                return False
    return True


def _time_to_hours(t: time) -> float:
    return t.hour + t.minute / 60 + t.second / 3600


def _plan_respeta_bache(
    cursos: Iterable[CursoEnPlan], max_bache_horas: float
) -> bool:
    """True si en ningún día del plan hay un hueco entre clases consecutivas
    que supere max_bache_horas."""
    by_day: dict[str, list[CursoEnPlan]] = defaultdict(list)
    for c in cursos:
        if c.dia and c.hora_inicio and c.hora_fin:
            by_day[c.dia].append(c)
    for day_cursos in by_day.values():
        if len(day_cursos) <= 1:
            continue
        day_cursos.sort(key=lambda c: c.hora_inicio)
        for a, b in zip(day_cursos, day_cursos[1:]):
            gap = _time_to_hours(b.hora_inicio) - _time_to_hours(a.hora_fin)
            if gap > max_bache_horas:
                return False
    return True


def _plan_respeta_dias_horas(
    cursos: Iterable[CursoEnPlan],
    min_dias: int | None,
    max_dias: int | None,
    min_horas: float | None,
    max_horas: float | None,
) -> bool:
    """True si el plan reparte sus clases en un número de días distintos dentro
    de [min_dias, max_dias] y cada día con clases tiene un span (de la primera a
    la última clase, huecos incluidos) dentro de [min_horas, max_horas]."""
    by_day: dict[str, list[CursoEnPlan]] = defaultdict(list)
    for c in cursos:
        if c.dia and c.hora_inicio and c.hora_fin:
            by_day[c.dia].append(c)
    n_dias = len(by_day)
    if min_dias is not None and n_dias < min_dias:
        return False
    if max_dias is not None and n_dias > max_dias:
        return False
    if min_horas is not None or max_horas is not None:
        for day_cursos in by_day.values():
            span = max(_time_to_hours(c.hora_fin) for c in day_cursos) - min(
                _time_to_hours(c.hora_inicio) for c in day_cursos
            )
            if min_horas is not None and span < min_horas:
                return False
            if max_horas is not None and span > max_horas:
                return False
    return True


def _opcion_key(op: OpcionMateria) -> tuple[int, ...]:
    # Todos los cursos, no sólo la comisión: con teorico_libre/seminario_libre dos
    # opciones distintas comparten comisión y sólo se diferencian en el teórico.
    return tuple(c.id for c in op.cursos)


# Firma de un plan: una clave de opción por materia. Se compara entre planes para
# decidir el orden.
PlanKey = tuple[tuple[int, ...], ...]


def _differs_only_in(k1: PlanKey, k2: PlanKey, idx: int) -> bool:
    for i, (a, b) in enumerate(zip(k1, k2)):
        same = a == b
        if i == idx and same:
            return False
        if i != idx and not same:
            return False
    return True


def _reorder_round_robin(planes: list[Plan], num_materias: int) -> list[Plan]:
    """Reordena los planes para que la materia que cambia entre planes
    consecutivos rote (plan 1→2 cambia materia 0, 2→3 cambia materia 1, ...).
    Si no hay candidato que cambie sólo la materia objetivo, cae a uno que
    cambie esa materia (entre otras) y, en última instancia, a cualquiera."""
    if len(planes) <= 1 or num_materias <= 1:
        return planes
    # Las claves se calculan una sola vez: el matching es O(n²) sobre un pool de
    # hasta 1000 planes, y recalcularlas en cada comparación domina el costo.
    pool = [(p, tuple(_opcion_key(op) for op in p.opciones)) for p in planes]
    ordered = [pool.pop(0)]
    while pool:
        target = (len(ordered) - 1) % num_materias
        prev = ordered[-1][1]
        idx = next(
            (i for i, (_, k) in enumerate(pool) if _differs_only_in(prev, k, target)),
            None,
        )
        if idx is None:
            idx = next(
                (i for i, (_, k) in enumerate(pool) if prev[target] != k[target]),
                None,
            )
        if idx is None:
            idx = 0
        ordered.append(pool.pop(idx))
    return [p for p, _ in ordered]


def _cumple_filtros_plan(
    cursos: list[CursoEnPlan],
    max_bache_horas: float | None = None,
    min_dias_semana: int | None = None,
    max_dias_semana: int | None = None,
    min_horas_dia: float | None = None,
    max_horas_dia: float | None = None,
) -> bool:
    """Bache y días/horas sobre la semana completa (no chequea solapamiento)."""
    if max_bache_horas is not None and not _plan_respeta_bache(cursos, max_bache_horas):
        return False
    if (
        min_dias_semana is not None
        or max_dias_semana is not None
        or min_horas_dia is not None
        or max_horas_dia is not None
    ) and not _plan_respeta_dias_horas(
        cursos, min_dias_semana, max_dias_semana, min_horas_dia, max_horas_dia
    ):
        return False
    return True


def _enumerar_combos(
    opciones_validas: list[list[OpcionMateria]],
    max_bache_horas: float | None = None,
    min_dias_semana: int | None = None,
    max_dias_semana: int | None = None,
    min_horas_dia: float | None = None,
    max_horas_dia: float | None = None,
    target_pool: int | None = None,
    on_attempt: Callable[[], None] | None = None,
    fijos: list[CursoEnPlan] | None = None,
    max_examined: int = 200_000,
) -> Iterator[tuple[OpcionMateria, ...]]:
    """Enumera combos en orden de distancia de Hamming creciente desde el
    origen (todos los índices = 0). Para cada distancia d, recorre los C(n, d)
    subconjuntos de materias a variar × producto cartesiano de valores
    no-cero para esas materias. Filtra solapamiento y bache.

    La iteración por distancia es clave: garantiza que en los primeros combos
    yieldeados haya variación en TODAS las materias (no solo en las últimas
    como pasaría con DFS lex), lo que permite que _reorder_round_robin
    alterne la materia cambiante entre planes consecutivos.

    `fijos` son cursos que ya están en la semana (en grupo, los de las materias
    en común): no se enumeran, pero solapamiento, bache y días/horas se evalúan
    sobre `fijos + combo`.

    Memoria O(num_materias) — sin set visited ni queue. Corta apenas
    yieldeados target_pool combos válidos, y tiene un cap absoluto en combos
    examinados como red de seguridad.
    """
    n = len(opciones_validas)
    if n == 0:
        return
    base = list(fijos) if fijos else []
    sizes = [len(o) for o in opciones_validas]
    # max distancia útil = materias con más de una opción (las de tamaño 1
    # nunca contribuyen una posición variable).
    max_dist = sum(1 for s in sizes if s > 1)
    yielded = 0
    examined = 0

    for dist in range(max_dist + 1):
        for positions in combinations(range(n), dist):
            ranges = [range(1, sizes[p]) for p in positions]
            for vals in iproduct(*ranges):
                examined += 1
                if examined > max_examined:
                    return
                if on_attempt is not None:
                    on_attempt()
                indices = [0] * n
                for p, v in zip(positions, vals):
                    indices[p] = v
                combo = tuple(opciones_validas[i][indices[i]] for i in range(n))
                cursos = base + [c for op in combo for c in op.cursos]
                if _hay_solapamiento(cursos):
                    continue
                if not _cumple_filtros_plan(
                    cursos,
                    max_bache_horas,
                    min_dias_semana,
                    max_dias_semana,
                    min_horas_dia,
                    max_horas_dia,
                ):
                    continue
                yield combo
                yielded += 1
                if target_pool is not None and yielded >= target_pool:
                    return


def _hay_solapamiento(cursos: Iterable[CursoEnPlan]) -> bool:
    by_day: dict[str, list[CursoEnPlan]] = defaultdict(list)
    for c in cursos:
        if c.dia and c.hora_inicio and c.hora_fin:
            by_day[c.dia].append(c)
    for day_cursos in by_day.values():
        day_cursos.sort(key=lambda c: c.hora_inicio)
        for a, b in zip(day_cursos, day_cursos[1:]):
            if a.hora_fin > b.hora_inicio:
                return True
    return False


def _variantes_de_tipo(
    obligados: list[CursoEnPlan],
    catalogo: list[CursoEnPlan],
    libre: bool,
    requerido: bool,
) -> list[tuple[CursoEnPlan, ...]]:
    """Cursos de un tipo (teórico o seminario) que puede llevar una comisión.

    La primera variante es siempre la "natural" (la que arma el plan de hoy): el
    orden importa porque `_enumerar_combos` explora los índices bajos primero.

    `requerido` distingue los dos tipos cuando la comisión no obliga ninguno: al
    teórico hay que cursarlo igual (va cualquiera de la cátedra), mientras que un
    seminario que nadie obliga es optativo y no entra al plan.
    """
    if obligados:
        # Con tantos cursos en la cátedra como obligados hay una sola combinación
        # posible, que es la obligada.
        if not libre or len(catalogo) <= len(obligados):
            return [tuple(obligados)]
        ids = {c.id for c in obligados}
        return [
            tuple(obligados),
            *(
                combo
                for combo in combinations(catalogo, len(obligados))
                if {c.id for c in combo} != ids
            ),
        ]
    if not requerido or not catalogo:
        return [()]
    return [(c,) for c in catalogo]


def _fetch_opciones_por_materia(
    conn,
    materia_codigos: list[int],
    libres: dict[int, tuple[bool, bool]],
    *,
    comision_ids: list[int] | None = None,
) -> dict[int, list[OpcionMateria]]:
    """Para cada materia, devuelve todas sus opciones de cursada
    (comisión + teóricos/seminarios que le corresponden, con sus partes expandidas).

    `libres` mapea materia -> (teorico_libre, seminario_libre): con el flag en
    True la comisión puede llevar cualquier curso de ese tipo de su cátedra en vez
    del que obliga. Ver `_variantes_de_tipo` para las cuatro situaciones.

    Sólo cátedras vigentes: los cursos de una cátedra que dejó de dictarse siguen
    en la DB (los necesitan las reseñas) pero no deben generar planes. Sin este
    filtro se arman planes con los horarios del cuatrimestre anterior.

    Sólo filas principales (`parte_de_id IS NULL`) como comisión: una parte no es
    una opción alternativa sino otro encuentro obligatorio de la misma comisión,
    y se suma abajo a los cursos de la opción."""
    filtro_comision = "" if comision_ids is None else "AND com.id = ANY(%s)"
    params = (
        (materia_codigos,) if comision_ids is None else (materia_codigos, comision_ids)
    )
    rows = conn.execute(
        f"""
        SELECT m.codigo AS materia_codigo, m.nombre AS materia_nombre,
               ca.id AS catedra_id, ca.numero AS catedra_numero,
               ca.titular AS catedra_titular,
               com.id AS comision_id, com.codigo AS comision_codigo,
               com.dia, com.hora_inicio, com.hora_fin,
               com.profesor, com.aula, com.sede, com.vacantes
          FROM materias m
          JOIN catedras ca ON ca.materia_codigo = m.codigo AND ca.vigente
          JOIN cursos com ON com.catedra_id = ca.id AND com.tipo = 'comision'
                         AND com.parte_de_id IS NULL
         WHERE m.codigo = ANY(%s) {filtro_comision}
         ORDER BY m.codigo, ca.id, LENGTH(com.codigo), com.codigo
        """,
        params,
    ).fetchall()

    if not rows:
        return {cod: [] for cod in materia_codigos}

    comision_ids = [r["comision_id"] for r in rows]
    obliga_rows = conn.execute(
        """
        SELECT co.comision_id,
               t.id, t.tipo::text AS tipo, t.codigo, t.dia,
               t.hora_inicio, t.hora_fin, t.aula, t.profesor, t.sede,
               t.catedra_id, t.vacantes
          FROM comision_obliga co
          JOIN cursos t ON t.id = co.obliga_a_id
         WHERE co.comision_id = ANY(%s)
         ORDER BY t.tipo, t.codigo
        """,
        (comision_ids,),
    ).fetchall()

    obliga_map: dict[int, list[CursoEnPlan]] = defaultdict(list)
    for r in obliga_rows:
        cid = r.pop("comision_id")
        obliga_map[cid].append(CursoEnPlan(**r))

    # Todos los teóricos y seminarios de las cátedras en juego. Se trae siempre
    # (no sólo con los flags prendidos) porque una comisión que no obliga teórico
    # igual tiene que llevar uno.
    catalogo_rows = conn.execute(
        """
        SELECT t.id, t.tipo::text AS tipo, t.codigo, t.dia,
               t.hora_inicio, t.hora_fin, t.aula, t.profesor, t.sede,
               t.catedra_id, t.vacantes
          FROM cursos t
         WHERE t.catedra_id = ANY(%s)
           AND t.tipo IN ('teorico', 'seminario')
           AND t.parte_de_id IS NULL
         ORDER BY t.tipo, LENGTH(t.codigo), t.codigo
        """,
        (sorted({r["catedra_id"] for r in rows}),),
    ).fetchall()

    catalogo: dict[tuple[int, str], list[CursoEnPlan]] = defaultdict(list)
    for r in catalogo_rows:
        curso = CursoEnPlan(**r)
        catalogo[(curso.catedra_id, curso.tipo)].append(curso)

    # Encuentros extra de las comisiones y de los cursos que las acompañan. Van sí
    # o sí con el curso al que pertenecen: inscribirse en la comisión te inscribe
    # en todos.
    partes_rows = conn.execute(
        """
        SELECT p.parte_de_id,
               p.id, p.tipo::text AS tipo, p.codigo, p.dia,
               p.hora_inicio, p.hora_fin, p.aula, p.profesor, p.sede,
               p.catedra_id, p.vacantes
          FROM cursos p
         WHERE p.parte_de_id = ANY(%s)
         ORDER BY p.id
        """,
        (
            comision_ids
            + [r["id"] for r in obliga_rows]
            + [r["id"] for r in catalogo_rows],
        ),
    ).fetchall()

    partes_map: dict[int, list[CursoEnPlan]] = defaultdict(list)
    for r in partes_rows:
        partes_map[r.pop("parte_de_id")].append(CursoEnPlan(**r))

    def _con_partes(curso: CursoEnPlan) -> list[CursoEnPlan]:
        return [curso, *partes_map.get(curso.id, [])]

    # Se acumulan con (variante, orden de la comisión) para poder ordenar después.
    buckets: dict[int, list[tuple[int, int, OpcionMateria]]] = defaultdict(list)
    for orden, r in enumerate(rows):
        teorico_libre, seminario_libre = libres.get(r["materia_codigo"], (False, False))
        comision = CursoEnPlan(
            id=r["comision_id"],
            tipo="comision",
            codigo=r["comision_codigo"],
            dia=r["dia"],
            hora_inicio=r["hora_inicio"],
            hora_fin=r["hora_fin"],
            aula=r["aula"],
            profesor=r["profesor"],
            sede=r["sede"],
            catedra_id=r["catedra_id"],
            vacantes=r["vacantes"],
        )
        obligados = obliga_map.get(r["comision_id"], [])
        variantes_teorico = _variantes_de_tipo(
            [c for c in obligados if c.tipo == "teorico"],
            catalogo.get((r["catedra_id"], "teorico"), []),
            teorico_libre,
            requerido=True,
        )
        variantes_seminario = _variantes_de_tipo(
            [c for c in obligados if c.tipo == "seminario"],
            catalogo.get((r["catedra_id"], "seminario"), []),
            seminario_libre,
            requerido=False,
        )
        # La comisión principal queda primera: `solo_con_cupos` lee cursos[0] (es
        # la única fila que trae las vacantes).
        base = _con_partes(comision)
        for variante, (teoricos, seminarios) in enumerate(
            iproduct(variantes_teorico, variantes_seminario)
        ):
            cursos = [
                *base,
                *(c for extra in (*teoricos, *seminarios) for c in _con_partes(extra)),
            ]
            # model_construct saltea la validación: los valores ya salieron de
            # modelos validados y con los flags libres esto corre decenas de miles
            # de veces por request.
            buckets[r["materia_codigo"]].append(
                (
                    variante,
                    orden,
                    OpcionMateria.model_construct(
                        materia_codigo=r["materia_codigo"],
                        materia_nombre=r["materia_nombre"],
                        catedra_id=r["catedra_id"],
                        catedra_numero=r["catedra_numero"],
                        catedra_titular=r["catedra_titular"],
                        cursos=cursos,
                    ),
                )
            )

    # Primero todas las opciones naturales (una por comisión, en el orden de la
    # query) y recién después las recombinadas: `_enumerar_combos` explora los
    # índices bajos primero, así que sin esto los primeros planes serían todos la
    # misma comisión con distinto teórico.
    opciones_por_materia: dict[int, list[OpcionMateria]] = {cod: [] for cod in materia_codigos}
    for cod, items in buckets.items():
        items.sort(key=lambda t: (t[0], t[1]))
        opciones_por_materia[cod] = [op for _, _, op in items]
    return opciones_por_materia


POOL_MULTIPLIER = 10
POOL_HARD_CAP = 1000


def _materias_con_oferta_congelada(conn, codigos: list[int]) -> set[int]:
    rows = conn.execute(
        "SELECT codigo FROM materias WHERE oferta_congelada AND codigo = ANY(%s)",
        (codigos,),
    ).fetchall()
    return {r["codigo"] for r in rows}


@dataclass(frozen=True)
class _Restricciones:
    """Filtros por curso que no dependen de la materia: días, franjas y sedes."""

    dias_excluidos: frozenset[str]
    franjas: tuple[FranjaExcluida, ...]
    sedes_permitidas: frozenset[str]


def _restricciones_de(obj: "PlanRequest | EstadoMiembro") -> _Restricciones:
    return _Restricciones(
        dias_excluidos=frozenset(d.lower() for d in obj.dias_excluidos),
        franjas=tuple(obj.franjas_excluidas),
        sedes_permitidas=frozenset(obj.sedes_permitidas),
    )


def _filtros_plan_de(obj: "PlanRequest | EstadoMiembro") -> dict:
    return {
        "max_bache_horas": obj.max_bache_horas,
        "min_dias_semana": obj.min_dias_semana,
        "max_dias_semana": obj.max_dias_semana,
        "min_horas_dia": obj.min_horas_dia,
        "max_horas_dia": obj.max_horas_dia,
    }


def _filtrar_opciones(
    opciones: list[OpcionMateria],
    seleccion: MateriaSeleccionada,
    restricciones: _Restricciones,
    min_vacantes: int | None,
) -> list[OpcionMateria]:
    """Opciones de una materia que cumplen la selección y las restricciones.

    `min_vacantes` None = no mira cupos. Quien llama resuelve `oferta_congelada`
    (pasando None) porque depende de la materia, no de la opción."""
    # Filtrar por cátedra elegida (si la hay).
    if seleccion.catedra_id is not None:
        opciones = [op for op in opciones if op.catedra_id == seleccion.catedra_id]

    # Comisión exacta dentro de esa cátedra. `cursos[0]` es siempre la comisión;
    # el resto son sus teóricos/seminarios obligados.
    if seleccion.comision_codigo is not None:
        opciones = [
            op for op in opciones if op.cursos[0].codigo == seleccion.comision_codigo
        ]

    # Filtrar por profesores permitidos. Semántica:
    #   None  -> sin filtro (todos los profesores permitidos)
    #   []    -> ninguno permitido -> 0 opciones
    #   [...]  -> solo comisiones cuyo profesor esté en la lista
    # Solo aplica al curso de tipo comisión: teóricos/seminarios vienen
    # "atados" a la comisión.
    if seleccion.profesores is None:
        pass
    elif not seleccion.profesores:
        opciones = []
    else:
        profesores_permitidos = set(seleccion.profesores)
        opciones = [
            op for op in opciones
            if any(
                c.tipo == "comision" and c.profesor in profesores_permitidos
                for c in op.cursos
            )
        ]

    # Sede específica por materia hace override del filtro general.
    sedes_efectivas = (
        {seleccion.sede} if seleccion.sede else restricciones.sedes_permitidas
    )
    franjas = list(restricciones.franjas)

    validas = [
        op for op in opciones
        if all(
            _curso_cumple_restricciones(
                c, restricciones.dias_excluidos, franjas, sedes_efectivas
            )
            for c in op.cursos
        )
    ]

    # Solo la comisión (siempre cursos[0]) tiene `vacantes`: teóricos y
    # seminarios comparten el cupo vía comision_obliga y vienen con NULL.
    if min_vacantes is not None:
        validas = [
            op for op in validas
            if op.cursos[0].vacantes is not None and op.cursos[0].vacantes >= min_vacantes
        ]
    return validas


def armar_planes(conn, req: PlanRequest) -> PlanResponse:
    restricciones = _restricciones_de(req)
    materia_codigos = [m.codigo for m in req.materias]
    selecciones_por_codigo: dict[int, MateriaSeleccionada] = {m.codigo: m for m in req.materias}

    # Los cupos de una materia con la oferta congelada son los del cuatrimestre
    # anterior: filtrarlos dejaría afuera a quien ya la está cursando.
    congeladas = (
        _materias_con_oferta_congelada(conn, materia_codigos)
        if req.solo_con_cupos
        else set()
    )

    opciones_por_materia = _fetch_opciones_por_materia(
        conn,
        materia_codigos,
        {m.codigo: (m.teorico_libre, m.seminario_libre) for m in req.materias},
    )

    opciones_validas: list[list[OpcionMateria]] = []
    materias_sin_opciones: list[int] = []
    for cod in materia_codigos:
        validas = _filtrar_opciones(
            opciones_por_materia.get(cod, []),
            selecciones_por_codigo[cod],
            restricciones,
            1 if req.solo_con_cupos and cod not in congeladas else None,
        )

        if not validas:
            materias_sin_opciones.append(cod)
        else:
            opciones_validas.append(validas)

    if materias_sin_opciones:
        return PlanResponse(planes=[], total_generados=0, materias_sin_opciones=materias_sin_opciones)

    # Generamos un pool más grande que max_planes para que el reorden
    # round-robin tenga material para diversificar (si solo tomáramos los
    # primeros max_planes de itertools.product, todos diferirían en la última
    # materia y el reorden no podría rotar).
    pool_target = min(req.max_planes * POOL_MULTIPLIER, POOL_HARD_CAP)

    planes: list[Plan] = []
    total = 0

    def _bump() -> None:
        nonlocal total
        total += 1

    for combo in _enumerar_combos(
        opciones_validas,
        **_filtros_plan_de(req),
        target_pool=pool_target,
        on_attempt=_bump,
    ):
        planes.append(Plan(opciones=list(combo)))
        if len(planes) >= pool_target:
            break

    planes = _reorder_round_robin(planes, num_materias=len(opciones_validas))[
        : req.max_planes
    ]

    return PlanResponse(
        planes=planes,
        total_generados=total,
        materias_sin_opciones=[],
    )


# --- Planes en grupo ----------------------------------------------------------
#
# Materias en común (misma opción para todos) + materias propias de cada
# integrante, que tienen que encajar en su semana. La búsqueda es en dos niveles:
# primero combos de las comunes (sólo solapamiento) y, por cada uno, completar
# las propias de cada integrante con los cursos comunes como `fijos`.


# El estado se guarda como JSONB y viaja en cada `GrupoDetalle` a todos los
# integrantes: los topes acotan lo que uno puede guardar. Holgados respecto de
# la oferta real (7 días, un puñado de sedes, decenas de profesores por materia).
MAX_DIAS_EXCLUIDOS = 7
MAX_FRANJAS_EXCLUIDAS = 20
MAX_SEDES_PERMITIDAS = 20
MAX_PROFESORES_POR_MATERIA = 100


class PreferenciaMateria(BaseModel):
    """Filtros de un integrante sobre una materia en común. Mismos campos que
    `MateriaSeleccionada`, sin el código (es la clave del dict)."""

    catedra_id: int | None = None
    profesores: list[str] | None = Field(None, max_length=MAX_PROFESORES_POR_MATERIA)
    sede: str | None = None
    comision_codigo: str | None = None
    teorico_libre: bool = False
    seminario_libre: bool = False

    @model_validator(mode="after")
    def _comision_requiere_catedra(self) -> "PreferenciaMateria":
        if self.comision_codigo is not None and self.catedra_id is None:
            raise ValueError("comision_codigo requiere catedra_id")
        return self


class EstadoMiembro(BaseModel):
    dias_excluidos: list[str] = Field(default_factory=list, max_length=MAX_DIAS_EXCLUIDOS)
    franjas_excluidas: list[FranjaExcluida] = Field(
        default_factory=list, max_length=MAX_FRANJAS_EXCLUIDAS
    )
    sedes_permitidas: list[str] = Field(
        default_factory=list, max_length=MAX_SEDES_PERMITIDAS
    )
    max_bache_horas: float | None = Field(default=None, ge=0)
    min_dias_semana: int | None = Field(default=None, ge=1, le=7)
    max_dias_semana: int | None = Field(default=None, ge=1, le=7)
    min_horas_dia: float | None = Field(default=None, ge=0)
    max_horas_dia: float | None = Field(default=None, ge=0)
    solo_con_cupos: bool = False
    # Las claves llegan como string desde JSON; Pydantic las pasa a int.
    preferencias: dict[int, PreferenciaMateria] = Field(default_factory=dict)
    propias: list[MateriaSeleccionada] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def _validar_rangos(self) -> "EstadoMiembro":
        _validar_rangos_dias_horas(self)
        # `MateriaSeleccionada` es la misma de /planes, que no persiste nada:
        # el tope de profesores de las propias va acá.
        if any(
            m.profesores is not None and len(m.profesores) > MAX_PROFESORES_POR_MATERIA
            for m in self.propias
        ):
            raise ValueError("demasiados profesores en una materia propia")
        return self


class MiembroInput(BaseModel):
    uid: str
    es_pro: bool
    estado: EstadoMiembro = Field(default_factory=EstadoMiembro)


class GrupoPlanRequest(BaseModel):
    comunes: list[int] = Field(default_factory=list, max_length=10)
    miembros: list[MiembroInput] = Field(..., min_length=1, max_length=6)
    solicitante_uid: str
    max_planes: int = Field(100, ge=1, le=100)

    @model_validator(mode="after")
    def _solicitante_es_miembro(self) -> "GrupoPlanRequest":
        uids = [m.uid for m in self.miembros]
        if len(set(uids)) != len(uids):
            raise ValueError("miembros repetidos")
        if self.solicitante_uid not in uids:
            raise ValueError("solicitante_uid tiene que ser integrante del grupo")
        return self


class PlanGrupo(BaseModel):
    key: str = Field(..., description="Ids de los cursos de la parte común, ordenados")
    comunes: list[OpcionMateria]
    por_miembro: dict[str, list[list[OpcionMateria]]] = Field(
        ...,
        description=(
            "Por integrante, completaciones de sus materias propias (hasta 5 para "
            "quien pidió el cálculo, 1 para el resto). Sin propias: [[]]."
        ),
    )


class MateriaSinOpcionesGrupo(BaseModel):
    uid: str | None = Field(
        ...,
        description=(
            "Integrante cuyos filtros dejan la materia sin opciones. None = "
            "problema del grupo: sin oferta, intersección vacía o cupos."
        ),
    )
    codigo: int


class GrupoPlanResponse(BaseModel):
    planes: list[PlanGrupo]
    total_generados: int
    truncado: bool = False
    sin_opciones: list[MateriaSinOpcionesGrupo] = Field(default_factory=list)


# Serverless: la función tiene que contestar aunque el grupo sea enorme.
# - El reloj corta la búsqueda entera y devuelve lo encontrado.
# - El tope por completación acota cuánto se busca encajar las propias de un
#   integrante en UN combo común: si se agota sin encontrar, ese combo se saltea
#   y se sigue con el próximo (otro combo común puede dejarle más lugar).
# Cualquiera de los dos deja la respuesta en `truncado`: la búsqueda no fue
# exhaustiva.
PRESUPUESTO_GRUPO_S = 4.0
MAX_EXAMINADOS_POR_COMPLETAR = 20_000
MAX_EXAMINADOS_COMUNES = 200_000
COMPLETACIONES_SOLICITANTE = 5


class _Agotado(Exception):
    pass


# Las anuales son un puñado y sólo cambian cuando el scraper sincroniza
# `MATERIAS_ANUALES`: se cachean por instancia en vez de consultarlas en cada
# request. Una carrera de dos requests que la llenan a la vez es inofensiva.
ANUALES_TTL_S = 600.0
_anuales_cache: tuple[float, frozenset[int]] | None = None


def _materias_anuales(conn, codigos: list[int]) -> set[int]:
    global _anuales_cache
    if _anuales_cache is None or monotonic() - _anuales_cache[0] > ANUALES_TTL_S:
        rows = conn.execute("SELECT codigo FROM materias WHERE anual").fetchall()
        _anuales_cache = (monotonic(), frozenset(r["codigo"] for r in rows))
    return set(codigos) & _anuales_cache[1]


def _usa_catedra_o_comision(estado: EstadoMiembro) -> bool:
    return any(
        s.catedra_id is not None or s.comision_codigo is not None
        for s in (*estado.preferencias.values(), *estado.propias)
    )


def _sin_filtros_pro(estado: EstadoMiembro, anuales: set[int]) -> EstadoMiembro:
    """El estado de quien no tiene Pro activo, sin los filtros Pro (pudo haberlos
    guardado cuando era Pro). Misma regla que `_request_uses_filters`: cátedra y
    comisión son gratis en las anuales; profesores, sede y los flags libres no."""

    def _gratis(cod: int, catedra_id: int | None, comision: str | None) -> dict:
        if cod in anuales:
            return {"catedra_id": catedra_id, "comision_codigo": comision}
        return {}

    return EstadoMiembro.model_construct(
        dias_excluidos=estado.dias_excluidos,
        franjas_excluidas=[],
        sedes_permitidas=[],
        max_bache_horas=None,
        min_dias_semana=None,
        max_dias_semana=None,
        min_horas_dia=None,
        max_horas_dia=None,
        solo_con_cupos=estado.solo_con_cupos,
        preferencias={
            cod: PreferenciaMateria(**_gratis(cod, p.catedra_id, p.comision_codigo))
            for cod, p in estado.preferencias.items()
        },
        propias=[
            MateriaSeleccionada(
                codigo=m.codigo, **_gratis(m.codigo, m.catedra_id, m.comision_codigo)
            )
            for m in estado.propias
        ],
    )


def _seleccion_comun(cod: int, estado: EstadoMiembro) -> MateriaSeleccionada:
    pref = estado.preferencias.get(cod)
    if pref is None:
        return MateriaSeleccionada(codigo=cod)
    return MateriaSeleccionada(codigo=cod, **pref.model_dump())


def _por_dia(cursos: Iterable[CursoEnPlan]) -> dict[str, list[CursoEnPlan]]:
    by_day: dict[str, list[CursoEnPlan]] = defaultdict(list)
    for c in cursos:
        if c.dia and c.hora_inicio and c.hora_fin:
            by_day[c.dia].append(c)
    return by_day


def _min_opcional(valores: Iterable[float | None]) -> float | None:
    presentes = [v for v in valores if v is not None]
    return min(presentes) if presentes else None


def _entra_con_fijos(
    op: OpcionMateria,
    fijos_por_dia: dict[str, list[CursoEnPlan]],
    max_dias_semana: int | None,
    max_horas_dia: float | None,
) -> bool:
    """Si la opción, sola, puede sumarse a los fijos. Sólo mira lo que nunca
    mejora al agregar clases (solapamiento, máximo de días y de horas por día),
    así que descartarla acá no pierde ningún plan."""
    dias_op: dict[str, list[CursoEnPlan]] = defaultdict(list)
    for c in op.cursos:
        if not (c.dia and c.hora_inicio and c.hora_fin):
            continue
        for f in fijos_por_dia.get(c.dia, ()):
            if c.hora_inicio < f.hora_fin and f.hora_inicio < c.hora_fin:
                return False
        dias_op[c.dia].append(c)
    if (
        max_dias_semana is not None
        and len(fijos_por_dia.keys() | dias_op.keys()) > max_dias_semana
    ):
        return False
    if max_horas_dia is not None:
        for dia, cursos in dias_op.items():
            todos = [*cursos, *fijos_por_dia.get(dia, ())]
            span = max(_time_to_hours(c.hora_fin) for c in todos) - min(
                _time_to_hours(c.hora_inicio) for c in todos
            )
            if span > max_horas_dia:
                return False
    return True


@dataclass
class _DatosGrupo:
    """Lo que `armar_planes_grupo` lee de la DB. El diagnóstico re-corre la
    búsqueda decenas de veces sobre los mismos datos: así se leen una vez.
    Las opciones no se mutan en ningún paso, así que compartirlas es seguro."""

    opciones: dict[tuple[int, tuple[bool, bool]], list[OpcionMateria]] = field(
        default_factory=dict
    )
    anuales: dict[int, bool] = field(default_factory=dict)
    congeladas: dict[int, bool] = field(default_factory=dict)

    def leer_opciones(self, conn, necesarios: dict[int, list[tuple[bool, bool]]]) -> None:
        # Con los flags libres la misma materia da otro set de opciones, y
        # `OpcionMateria` no dice si es recombinada: se trae una vez por cada
        # combinación de flags que alguien necesita. Casi siempre es una ronda.
        faltan = {
            cod: [f for f in flags if (cod, f) not in self.opciones]
            for cod, flags in necesarios.items()
        }
        ronda = 0
        while lote := {
            cod: flags[ronda] for cod, flags in faltan.items() if len(flags) > ronda
        }:
            fetched = _fetch_opciones_por_materia(conn, sorted(lote), lote)
            for cod, flags in lote.items():
                self.opciones[(cod, flags)] = fetched.get(cod, [])
            ronda += 1

    def _marcadas(self, cache: dict[int, bool], leer, conn, codigos) -> set[int]:
        faltan = [c for c in codigos if c not in cache]
        if faltan:
            si = leer(conn, faltan)
            cache.update({c: c in si for c in faltan})
        return {c for c in codigos if cache[c]}

    def materias_anuales(self, conn, codigos: list[int]) -> set[int]:
        return self._marcadas(self.anuales, _materias_anuales, conn, codigos)

    def materias_congeladas(self, conn, codigos: list[int]) -> set[int]:
        return self._marcadas(
            self.congeladas, _materias_con_oferta_congelada, conn, codigos
        )


def _plan_key_grupo(comunes: Iterable[OpcionMateria]) -> str:
    return "-".join(str(i) for i in sorted(c.id for op in comunes for c in op.cursos))


def _estados_efectivos(
    conn, req: GrupoPlanRequest, datos: "_DatosGrupo", codigos: list[int]
) -> dict[str, EstadoMiembro]:
    anuales = (
        datos.materias_anuales(conn, codigos)
        if any(not m.es_pro and _usa_catedra_o_comision(m.estado) for m in req.miembros)
        else set()
    )
    return {
        m.uid: m.estado if m.es_pro else _sin_filtros_pro(m.estado, anuales)
        for m in req.miembros
    }


def _libres(s: MateriaSeleccionada) -> tuple[bool, bool]:
    return (s.teorico_libre, s.seminario_libre)


def _listas_propias(
    req: GrupoPlanRequest,
    estados: dict[str, EstadoMiembro],
    restricciones: dict[str, "_Restricciones"],
    opciones: dict[tuple[int, tuple[bool, bool]], list[OpcionMateria]],
    congeladas: set[int],
) -> tuple[dict[str, list[list[OpcionMateria]]], list[MateriaSinOpcionesGrupo]]:
    """Las propias de cada uno, con los filtros de su dueño."""
    listas: dict[str, list[list[OpcionMateria]]] = {}
    sin_opciones: list[MateriaSinOpcionesGrupo] = []
    for m in req.miembros:
        e = estados[m.uid]
        listas[m.uid] = []
        for sel in e.propias:
            validas = _filtrar_opciones(
                opciones[(sel.codigo, _libres(sel))],
                sel,
                restricciones[m.uid],
                1 if e.solo_con_cupos and sel.codigo not in congeladas else None,
            )
            if not validas:
                sin_opciones.append(MateriaSinOpcionesGrupo(uid=m.uid, codigo=sel.codigo))
            listas[m.uid].append(validas)
    return listas, sin_opciones


def _completar_propias(
    listas: list[list[OpcionMateria]],
    filtros: dict,
    fijos: list[CursoEnPlan],
    fijos_por_dia,
    limite: int,
    chequear_reloj,
) -> tuple[list[list[OpcionMateria]], bool]:
    """Hasta `limite` formas de encajar las propias de un integrante alrededor
    de las comunes (`fijos`). El bool dice si se cortó por el tope sin haber
    revisado todo."""
    if not listas:
        return ([[]] if _cumple_filtros_plan(fijos, **filtros) else []), False
    # Descartar de entrada lo que no entra con las comunes achica el producto.
    filtradas = [
        [
            op for op in lst
            if _entra_con_fijos(
                op, fijos_por_dia, filtros["max_dias_semana"], filtros["max_horas_dia"]
            )
        ]
        for lst in listas
    ]
    if any(not f for f in filtradas):
        return [], False
    examinados = 0

    def _tick() -> None:
        nonlocal examinados
        examinados += 1
        if examinados % 256 == 0:
            chequear_reloj()

    completas = [
        list(c)
        for c in _enumerar_combos(
            filtradas,
            **filtros,
            target_pool=limite,
            on_attempt=_tick,
            fijos=fijos,
            max_examined=MAX_EXAMINADOS_POR_COMPLETAR,
        )
    ]
    # Sin completaciones por el tope (no porque no las haya): la búsqueda ya
    # no es exhaustiva.
    incompleta = (
        not completas
        and examinados >= MAX_EXAMINADOS_POR_COMPLETAR
        and prod(len(f) for f in filtradas) > MAX_EXAMINADOS_POR_COMPLETAR
    )
    return completas, incompleta


def armar_planes_grupo(
    conn,
    req: GrupoPlanRequest,
    *,
    datos: _DatosGrupo | None = None,
    presupuesto_s: float | None = None,
    pool: int | None = None,
) -> GrupoPlanResponse:
    datos = datos or _DatosGrupo()
    deadline = monotonic() + (
        PRESUPUESTO_GRUPO_S if presupuesto_s is None else presupuesto_s
    )
    n_miembros = len(req.miembros)
    todos_codigos = sorted(
        {*req.comunes, *(s.codigo for m in req.miembros for s in m.estado.propias)}
    )

    # 1. Estado efectivo de cada integrante.
    estados = _estados_efectivos(conn, req, datos, todos_codigos)
    restricciones = {uid: _restricciones_de(e) for uid, e in estados.items()}
    sel_comunes = {
        uid: {cod: _seleccion_comun(cod, e) for cod in req.comunes}
        for uid, e in estados.items()
    }

    # 2. Fetch.
    necesarios: dict[int, list[tuple[bool, bool]]] = defaultdict(list)
    for uid, e in estados.items():
        for s in (*sel_comunes[uid].values(), *e.propias):
            if _libres(s) not in necesarios[s.codigo]:
                necesarios[s.codigo].append(_libres(s))
    datos.leer_opciones(conn, necesarios)
    opciones = datos.opciones

    congeladas = (
        datos.materias_congeladas(conn, todos_codigos)
        if any(e.solo_con_cupos for e in estados.values())
        else set()
    )

    sin_opciones: list[MateriaSinOpcionesGrupo] = []

    # 3. Comunes: la intersección de lo que le sirve a cada uno. Si alguien pide
    # cupos, tiene que haber lugar para todo el grupo.
    min_vac_comun = (
        n_miembros if any(e.solo_con_cupos for e in estados.values()) else None
    )
    listas_comunes: list[list[OpcionMateria]] = []
    for cod in req.comunes:
        if not opciones[(cod, necesarios[cod][0])]:
            sin_opciones.append(MateriaSinOpcionesGrupo(uid=None, codigo=cod))
            continue
        por_miembro: list[list[OpcionMateria]] = []
        for m in req.miembros:
            sel = sel_comunes[m.uid][cod]
            validas = _filtrar_opciones(
                opciones[(cod, _libres(sel))], sel, restricciones[m.uid], None
            )
            if not validas:
                sin_opciones.append(MateriaSinOpcionesGrupo(uid=m.uid, codigo=cod))
            por_miembro.append(validas)
        if any(not v for v in por_miembro):
            continue
        claves = [{_opcion_key(op) for op in v} for v in por_miembro[1:]]
        comunes = [
            op for op in por_miembro[0] if all(_opcion_key(op) in k for k in claves)
        ]
        if min_vac_comun is not None and cod not in congeladas:
            comunes = [
                op for op in comunes
                if op.cursos[0].vacantes is not None
                and op.cursos[0].vacantes >= min_vac_comun
            ]
        if not comunes:
            sin_opciones.append(MateriaSinOpcionesGrupo(uid=None, codigo=cod))
        else:
            listas_comunes.append(comunes)

    # 4. Propias: cada una con los filtros de su dueño.
    listas_propias, sin_propias = _listas_propias(
        req, estados, restricciones, opciones, congeladas
    )
    sin_opciones.extend(sin_propias)

    if sin_opciones:
        return GrupoPlanResponse(planes=[], total_generados=0, sin_opciones=sin_opciones)

    # 5. Búsqueda en dos niveles.
    incompleta = False

    def _chequear_reloj() -> None:
        if monotonic() > deadline:
            raise _Agotado

    def _completar(uid: str, fijos: list[CursoEnPlan], fijos_por_dia) -> list[list[OpcionMateria]]:
        nonlocal incompleta
        completas, cortada = _completar_propias(
            listas_propias[uid],
            _filtros_plan_de(estados[uid]),
            fijos,
            fijos_por_dia,
            COMPLETACIONES_SOLICITANTE if uid == req.solicitante_uid else 1,
            _chequear_reloj,
        )
        # El combo se saltea, pero la búsqueda ya no es exhaustiva.
        incompleta = incompleta or cortada
        return completas

    # Quien pidió va último: es el más caro (busca 5) y si otro no encaja se
    # ahorra.
    orden = [m.uid for m in req.miembros if m.uid != req.solicitante_uid]
    orden.append(req.solicitante_uid)

    pool_target = pool or min(req.max_planes * POOL_MULTIPLIER, POOL_HARD_CAP)
    encontrados: list[tuple[tuple[OpcionMateria, ...], dict[str, list[list[OpcionMateria]]]]] = []
    # Sin comunes hay un único combo común, el vacío.
    total = 0 if listas_comunes else 1
    truncado = False

    def _bump() -> None:
        nonlocal total
        total += 1
        # Muchos combos comunes seguidos que se solapan no llegan nunca al
        # chequeo del loop de abajo.
        if total % 256 == 0:
            _chequear_reloj()

    # Las comunes están en la semana de todos: un combo que ya se pasa del
    # máximo de días u horas del más estricto no lo salva ninguna propia.
    combos_comunes: Iterable[tuple[OpcionMateria, ...]] = (
        _enumerar_combos(
            listas_comunes,
            max_dias_semana=_min_opcional(e.max_dias_semana for e in estados.values()),
            max_horas_dia=_min_opcional(e.max_horas_dia for e in estados.values()),
            on_attempt=_bump,
            max_examined=MAX_EXAMINADOS_COMUNES,
        )
        if listas_comunes
        else [()]
    )
    try:
        for combo in combos_comunes:
            _chequear_reloj()
            fijos = [c for op in combo for c in op.cursos]
            fijos_por_dia = _por_dia(fijos)
            completas: dict[str, list[list[OpcionMateria]]] = {}
            for uid in orden:
                completas[uid] = _completar(uid, fijos, fijos_por_dia)
                if not completas[uid]:
                    break
            else:
                encontrados.append((combo, completas))
                if len(encontrados) >= pool_target:
                    break
        else:
            truncado = total >= MAX_EXAMINADOS_COMUNES
    except _Agotado:
        truncado = True

    # El round-robin rota la materia común que cambia entre planes consecutivos.
    planes_rr = [Plan.model_construct(opciones=list(c)) for c, _ in encontrados]
    completas_por_plan = {id(p): comp for p, (_, comp) in zip(planes_rr, encontrados)}
    ordenados = _reorder_round_robin(planes_rr, num_materias=len(listas_comunes))
    planes = [
        PlanGrupo(
            key=_plan_key_grupo(p.opciones),
            comunes=p.opciones,
            por_miembro={
                m.uid: completas_por_plan[id(p)][m.uid] for m in req.miembros
            },
        )
        for p in ordenados[: req.max_planes]
    ]
    return GrupoPlanResponse(
        planes=planes,
        total_generados=total,
        truncado=truncado or incompleta,
        sin_opciones=[],
    )


# --- Diagnóstico: qué traba al grupo ------------------------------------------
#
# Cuando no sale ningún plan, se re-corre la búsqueda aflojando de a UNA
# restricción y se cuenta cuántos planes aparecerían. Cada intento tiene poco
# presupuesto y un tope bajo de planes: sólo importa el orden de magnitud.

DIAGNOSTICO_PRESUPUESTO_S = 6.0
DIAGNOSTICO_POR_INTENTO_S = 0.6
DIAGNOSTICO_TOPE = 50
DIAGNOSTICO_SUGERENCIAS = 3

TipoRelajacion = Literal["filtro", "preferencia", "propia", "comun"]

# Filtro (como lo nombra el FE) -> (está activo, cómo queda al sacarlo).
_FILTROS_RELAJABLES: dict[str, tuple[Callable[[EstadoMiembro], bool], dict]] = {
    "dias_excluidos": (lambda e: bool(e.dias_excluidos), {"dias_excluidos": []}),
    "franjas_excluidas": (
        lambda e: bool(e.franjas_excluidas),
        {"franjas_excluidas": []},
    ),
    "sedes_permitidas": (lambda e: bool(e.sedes_permitidas), {"sedes_permitidas": []}),
    "max_bache_horas": (
        lambda e: e.max_bache_horas is not None,
        {"max_bache_horas": None},
    ),
    "dias_semana": (
        lambda e: e.min_dias_semana is not None or e.max_dias_semana is not None,
        {"min_dias_semana": None, "max_dias_semana": None},
    ),
    "horas_dia": (
        lambda e: e.min_horas_dia is not None or e.max_horas_dia is not None,
        {"min_horas_dia": None, "max_horas_dia": None},
    ),
    "solo_con_cupos": (lambda e: e.solo_con_cupos, {"solo_con_cupos": False}),
}

# A igual cantidad de planes, primero lo que menos cambia el plan del grupo.
_PRIORIDAD_TIPO: dict[str, int] = {"preferencia": 0, "filtro": 1, "propia": 2, "comun": 3}


class Relajacion(BaseModel):
    tipo: TipoRelajacion
    uid: str | None = Field(None, description="Dueño de la restricción. None en `comun`.")
    codigo: int | None = None
    filtro: str | None = Field(None, description="Clave de `_FILTROS_RELAJABLES`.")
    planes: int
    mas: bool = Field(False, description="Llegó al tope: el FE muestra «50+».")


class SemanasPlanGrupo(BaseModel):
    por_miembro: dict[str, list[list[OpcionMateria]]] = Field(
        ...,
        description=(
            "Por integrante, cómo encajan sus propias alrededor de las comunes del "
            "plan (hasta 5 para quien pidió, 1 para el resto). Sin propias: [[]]. "
            "Lista vacía: no le entran."
        ),
    )
    # Propias que los filtros de su dueño dejan sin opciones, aun sin el plan.
    sin_opciones: list[MateriaSinOpcionesGrupo] = Field(default_factory=list)
    truncado: bool = False


def completar_plan_grupo(
    conn,
    req: GrupoPlanRequest,
    comunes: list[OpcionMateria],
    *,
    presupuesto_s: float | None = None,
) -> SemanasPlanGrupo:
    """La semana de cada integrante en un plan ya guardado: las comunes quedan
    fijas (las de la foto, aunque hoy algún filtro las dejaría afuera) y se
    encajan las propias de cada uno con su estado actual. A diferencia de la
    generación, que alguien no encaje no descarta el plan: es la información
    que se quiere mostrar."""
    datos = _DatosGrupo()
    deadline = monotonic() + (
        PRESUPUESTO_GRUPO_S if presupuesto_s is None else presupuesto_s
    )
    codigos = sorted({s.codigo for m in req.miembros for s in m.estado.propias})
    estados = _estados_efectivos(conn, req, datos, codigos)
    restricciones = {uid: _restricciones_de(e) for uid, e in estados.items()}
    necesarios: dict[int, list[tuple[bool, bool]]] = defaultdict(list)
    for e in estados.values():
        for s in e.propias:
            if _libres(s) not in necesarios[s.codigo]:
                necesarios[s.codigo].append(_libres(s))
    datos.leer_opciones(conn, necesarios)
    congeladas = (
        datos.materias_congeladas(conn, codigos)
        if any(e.solo_con_cupos for e in estados.values())
        else set()
    )
    listas, sin_opciones = _listas_propias(
        req, estados, restricciones, datos.opciones, congeladas
    )
    sin_lugar = {s.uid for s in sin_opciones}

    def _chequear_reloj() -> None:
        if monotonic() > deadline:
            raise _Agotado

    fijos = [c for op in comunes for c in op.cursos]
    fijos_por_dia = _por_dia(fijos)
    # Quien pidió va último: es el más caro y, si se acaba el tiempo, que les
    # quede la semana a los demás.
    orden = [m.uid for m in req.miembros if m.uid != req.solicitante_uid]
    orden.append(req.solicitante_uid)
    por_miembro: dict[str, list[list[OpcionMateria]]] = {}
    truncado = False
    for uid in orden:
        if uid in sin_lugar:
            por_miembro[uid] = []
            continue
        try:
            completas, cortada = _completar_propias(
                listas[uid],
                _filtros_plan_de(estados[uid]),
                fijos,
                fijos_por_dia,
                COMPLETACIONES_SOLICITANTE if uid == req.solicitante_uid else 1,
                _chequear_reloj,
            )
        except _Agotado:
            completas, cortada = [], True
        por_miembro[uid] = completas
        truncado = truncado or cortada
    return SemanasPlanGrupo(
        por_miembro={m.uid: por_miembro[m.uid] for m in req.miembros},
        sin_opciones=sin_opciones,
        truncado=truncado,
    )


class DiagnosticoGrupo(BaseModel):
    sugerencias: list[Relajacion]
    completo: bool = Field(
        True, description="False si el presupuesto no alcanzó para probar todas."
    )


def _con_estado(
    req: GrupoPlanRequest, uid: str, estado: EstadoMiembro
) -> GrupoPlanRequest:
    return req.model_copy(
        update={
            "miembros": [
                m.model_copy(update={"estado": estado}) if m.uid == uid else m
                for m in req.miembros
            ]
        }
    )


def _candidatos(
    req: GrupoPlanRequest,
) -> list[tuple[dict, GrupoPlanRequest]]:
    """Cada restricción activa y el request sin ella. Va primero lo de quien
    pidió el diagnóstico: si el presupuesto no alcanza, es lo que puede
    cambiar él mismo."""
    miembros = sorted(req.miembros, key=lambda m: m.uid != req.solicitante_uid)
    out: list[tuple[dict, GrupoPlanRequest]] = []
    for m in miembros:
        e = m.estado
        for nombre, (activo, reset) in _FILTROS_RELAJABLES.items():
            if activo(e):
                out.append((
                    {"tipo": "filtro", "uid": m.uid, "filtro": nombre},
                    _con_estado(req, m.uid, e.model_copy(update=reset)),
                ))
        for cod, pref in e.preferencias.items():
            if cod in req.comunes and pref != PreferenciaMateria():
                prefs = {c: p for c, p in e.preferencias.items() if c != cod}
                out.append((
                    {"tipo": "preferencia", "uid": m.uid, "codigo": cod},
                    _con_estado(req, m.uid, e.model_copy(update={"preferencias": prefs})),
                ))
        for sel in e.propias:
            propias = [p for p in e.propias if p.codigo != sel.codigo]
            out.append((
                {"tipo": "propia", "uid": m.uid, "codigo": sel.codigo},
                _con_estado(req, m.uid, e.model_copy(update={"propias": propias})),
            ))
    for cod in req.comunes:
        out.append((
            {"tipo": "comun", "codigo": cod},
            req.model_copy(update={"comunes": [c for c in req.comunes if c != cod]}),
        ))
    # Un request sin ninguna materia "da" un plan vacío: no es una sugerencia.
    return [
        (r, q) for r, q in out
        if q.comunes or any(m.estado.propias for m in q.miembros)
    ]


def diagnosticar_grupo(conn, req: GrupoPlanRequest) -> DiagnosticoGrupo:
    deadline = monotonic() + DIAGNOSTICO_PRESUPUESTO_S
    datos = _DatosGrupo()

    # Sobre el estado efectivo: aflojar un filtro Pro que a un integrante sin
    # Pro ya se le ignora no cambia nada.
    codigos = sorted(
        {*req.comunes, *(s.codigo for m in req.miembros for s in m.estado.propias)}
    )
    anuales = (
        datos.materias_anuales(conn, codigos)
        if any(not m.es_pro for m in req.miembros)
        else set()
    )
    efectivo = req.model_copy(
        update={
            "miembros": [
                m if m.es_pro
                else m.model_copy(update={"estado": _sin_filtros_pro(m.estado, anuales)})
                for m in req.miembros
            ],
            "max_planes": DIAGNOSTICO_TOPE,
        }
    )

    sugerencias: list[Relajacion] = []
    completo = True
    for relajacion, intento in _candidatos(efectivo):
        restante = deadline - monotonic()
        if restante <= 0:
            completo = False
            break
        resp = armar_planes_grupo(
            conn,
            intento,
            datos=datos,
            presupuesto_s=min(DIAGNOSTICO_POR_INTENTO_S, restante),
            pool=DIAGNOSTICO_TOPE,
        )
        if resp.planes:
            n = len(resp.planes)
            sugerencias.append(
                Relajacion(**relajacion, planes=n, mas=n >= DIAGNOSTICO_TOPE)
            )

    sugerencias.sort(
        key=lambda r: (
            -r.planes,
            r.uid != req.solicitante_uid,
            _PRIORIDAD_TIPO[r.tipo],
        )
    )
    return DiagnosticoGrupo(
        sugerencias=sugerencias[:DIAGNOSTICO_SUGERENCIAS], completo=completo
    )
