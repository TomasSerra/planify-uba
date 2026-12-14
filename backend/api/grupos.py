"""Grupos para armar planes de cursada juntos (PLA-50).

Reglas de Pro:
- Crear grupos y sumar integrantes es Pro (y sólo se suman amigos propios).
- Sin Pro te pueden sumar gratis, pero tus filtros Pro no se guardan (403) y,
  si quedaron de cuando eras Pro, se ignoran al editar y al generar.
- Si ningún integrante tiene Pro activo, el grupo queda en solo lectura: todo
  lo que escribe, genera o vota devuelve 403 `solo_lectura`. Salir siempre se
  puede.
- El link del grupo (`/g/:code`) sólo lo ven los integrantes Pro. Quien lo abre
  entra sin ser amigo de nadie: compartirlo es el consentimiento.

Votos: los integrantes guardan planes en el grupo (guardar es tu "Me sirve") y
cada uno marca "Me sirve" o "No me sirve" en los de los demás. Un plan con
"Me sirve" de todos los integrantes actuales es el elegido; el "No me sirve"
sólo informa. Un plan queda guardado aunque se quede sin votos: lo borra a mano
quien lo guardó o el admin.
"""

from __future__ import annotations

import secrets
import string
from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, field_validator

from .auth import AuthUser, current_user, optional_user
from .db import pool
from .models import UsuarioPublico
from .planes import (
    DiagnosticoGrupo,
    EstadoMiembro,
    GrupoPlanRequest,
    GrupoPlanResponse,
    MiembroInput,
    OpcionMateria,
    _fetch_opciones_por_materia,
    _hay_solapamiento,
    _materias_anuales,
    _plan_key_grupo,
    _sin_filtros_pro,
    _usa_catedra_o_comision,
    armar_planes_grupo,
    completar_plan_grupo,
    diagnosticar_grupo,
    SemanasPlanGrupo,
)
from .subs import has_active_subscription

router = APIRouter()

MAX_INTEGRANTES = 6
MAX_MATERIAS_POR_PERSONA = 10
NOMBRE_MAX = 60
PLAN_NOMBRE_MAX = 80
# Cada plan votado guarda su foto: el tope evita que la tabla crezca sin límite.
MAX_PLANES_VOTADOS = 30
INVITE_CODE_ALFABETO = string.ascii_letters + string.digits
# Más largo que el de amigos: el link da acceso a los filtros de todos.
INVITE_CODE_LARGO = 10


def _es_pro_sql(col: str) -> str:
    return (
        "EXISTS (SELECT 1 FROM subscriptions s "
        f"WHERE s.clerk_user_id = {col} AND s.valid_until > NOW())"
    )


# Con `g` = plan_groups y `m` = la fila de membresía de quien pregunta: hay
# novedad si nunca abrió el grupo, o si otro cambió su estado o sumó una
# materia o votó después de la última vez que lo abrió. Lo usa también /me.
NOVEDADES_SQL = """(
    m.last_seen_at IS NULL
    OR EXISTS (
        SELECT 1 FROM plan_group_members o
        WHERE o.group_id = g.id AND o.uid <> m.uid
          AND o.estado_updated_at > m.last_seen_at
    )
    OR EXISTS (
        SELECT 1 FROM plan_group_materias gm
        WHERE gm.group_id = g.id AND gm.added_by <> m.uid
          AND gm.added_at > m.last_seen_at
    )
    OR EXISTS (
        SELECT 1 FROM plan_group_votos gv
        WHERE gv.group_id = g.id AND gv.uid <> m.uid
          AND gv.created_at > m.last_seen_at
    )
)"""


# --- Modelos -----------------------------------------------------------------


class GrupoCreate(BaseModel):
    nombre: str | None = Field(None, max_length=NOMBRE_MAX)
    miembros: list[str] = Field(default_factory=list, max_length=MAX_INTEGRANTES - 1)


class GrupoUpdate(BaseModel):
    nombre: str | None = Field(None, max_length=NOMBRE_MAX)


class MiembrosAdd(BaseModel):
    uids: list[str] = Field(..., min_length=1, max_length=MAX_INTEGRANTES - 1)


class MateriaAdd(BaseModel):
    codigo: int


class PlanRenombrar(BaseModel):
    # Vacío o None vuelve al título automático ("Plan de Ana").
    nombre: str | None = Field(None, max_length=PLAN_NOMBRE_MAX)

    @field_validator("nombre", mode="before")
    @classmethod
    def _strip(cls, v):
        return v.strip() if isinstance(v, str) else v


class VotoCreate(PlanRenombrar):
    # Los códigos de materias e IDs de cursos identifican la opción votada.
    comunes: list[OpcionMateria] = Field(..., min_length=1, max_length=10)
    # 1 = "Me sirve", -1 = "No me sirve".
    valor: Literal[1, -1] = 1


class MiembroGrupo(BaseModel):
    usuario: UsuarioPublico
    es_pro: bool
    estado: EstadoMiembro
    estado_updated_at: datetime | None
    joined_at: datetime


class MateriaGrupo(BaseModel):
    codigo: int
    nombre: str
    # En las anuales cátedra y comisión son gratis también dentro del grupo.
    anual: bool
    added_by: str
    # Sin cátedras vigentes la materia queda en la lista pero no entra al cálculo.
    con_oferta: bool


class PlanVotado(BaseModel):
    key: str
    comunes: list[OpcionMateria]
    likes: list[str]
    dislikes: list[str]
    # Quién lo guardó en el grupo. None si ya no es integrante.
    guardado_por: str | None
    guardado_at: datetime
    nombre: str | None
    # False si cambiaron las materias en común desde que se votó: el plan se
    # sigue mostrando (es una foto) pero ya no cubre lo que piden.
    al_dia: bool


class GrupoDetalle(BaseModel):
    id: UUID
    nombre: str | None
    carrera: str
    admin_uid: str
    miembros: list[MiembroGrupo]
    materias: list[MateriaGrupo]
    solo_lectura: bool
    soy_admin: bool
    planes_votados: list[PlanVotado]
    elegido: str | None
    # Sólo para integrantes Pro: son los que pueden sumar gente.
    invite_code: str | None = None


class GrupoInvitacionPreview(BaseModel):
    nombre: str | None
    carrera: str
    miembros: list[UsuarioPublico]
    lleno: bool
    solo_lectura: bool


class GrupoResumen(BaseModel):
    id: UUID
    nombre: str | None
    carrera: str
    miembros: list[UsuarioPublico]
    n_materias: int
    novedades: bool
    solo_lectura: bool
    soy_admin: bool
    elegido: bool
    updated_at: datetime


class MiEstadoResponse(BaseModel):
    estado: EstadoMiembro
    estado_updated_at: datetime


class SalirResponse(BaseModel):
    grupo_borrado: bool


class GenerarGrupoResponse(GrupoPlanResponse):
    # El grupo tal como estaba al generar: la página no hace polling y esta es
    # la forma de que vea lo que cambiaron los demás sin pedirlo aparte.
    grupo: GrupoDetalle


# --- Carga del grupo ---------------------------------------------------------


@dataclass
class _Ctx:
    grupo: dict
    miembros: list[dict]
    materias: list[dict]
    votados: list[dict]
    uid: str

    @property
    def gid(self) -> UUID:
        return self.grupo["id"]

    @property
    def yo(self) -> dict:
        return next(m for m in self.miembros if m["uid"] == self.uid)

    @property
    def soy_admin(self) -> bool:
        return self.grupo["created_by"] == self.uid

    @property
    def solo_lectura(self) -> bool:
        return not any(m["es_pro"] for m in self.miembros)

    @property
    def comunes(self) -> list[int]:
        return [m["codigo"] for m in self.materias]

    def uids(self) -> list[str]:
        return [m["uid"] for m in self.miembros]


def _estado(row: dict) -> EstadoMiembro:
    return EstadoMiembro.model_validate(row["estado"] or {})


# Todo el grupo en un solo viaje a la DB. json_agg devuelve los timestamps como
# texto: `_cargar` los vuelve a convertir.
_CARGAR_SQL = f"""
SELECT g.id, g.nombre, g.carrera, g.created_by, g.invite_code,
    (
        SELECT COALESCE(json_agg(x ORDER BY x.joined_at, x.uid), '[]'::json)
        FROM (
            SELECT m.uid, m.estado, m.estado_updated_at, m.joined_at,
                   p.nombre, p.username, p.carrera, p.photo_url,
                   {_es_pro_sql("m.uid")} AS es_pro
            FROM plan_group_members m
            LEFT JOIN user_profile p ON p.uid = m.uid
            WHERE m.group_id = g.id
        ) x
    ) AS miembros,
    (
        SELECT COALESCE(json_agg(x ORDER BY x.added_at, x.codigo), '[]'::json)
        FROM (
            SELECT gm.materia_codigo AS codigo, mat.nombre, mat.anual, gm.added_by,
                   gm.added_at,
                   EXISTS (
                       SELECT 1 FROM catedras c
                       WHERE c.materia_codigo = gm.materia_codigo AND c.vigente
                   ) AS con_oferta
            FROM plan_group_materias gm
            JOIN materias mat ON mat.codigo = gm.materia_codigo
            WHERE gm.group_id = g.id
        ) x
    ) AS materias,
    (
        SELECT COALESCE(json_agg(x ORDER BY x.created_at, x.plan_key), '[]'::json)
        FROM (
            SELECT p.plan_key, p.plan_data, p.created_by, p.created_at, p.nombre,
                   COALESCE(
                       array_agg(v.uid ORDER BY v.created_at, v.uid)
                           FILTER (WHERE v.valor = 1),
                       '{{}}'
                   ) AS likes,
                   COALESCE(
                       array_agg(v.uid ORDER BY v.created_at, v.uid)
                           FILTER (WHERE v.valor = -1),
                       '{{}}'
                   ) AS dislikes,
                   MAX(v.created_at) FILTER (WHERE v.valor = 1) AS ultimo_like
            FROM plan_group_planes p
            LEFT JOIN plan_group_votos v
              ON v.group_id = p.group_id AND v.plan_key = p.plan_key
            WHERE p.group_id = g.id
            GROUP BY p.plan_key, p.plan_data, p.created_by, p.created_at, p.nombre
        ) x
    ) AS votados
FROM plan_groups g
WHERE g.id = %s
"""


def _ts(valor: str | datetime | None) -> datetime | None:
    if valor is None or isinstance(valor, datetime):
        return valor
    return datetime.fromisoformat(valor)


def _cargar(conn, gid: UUID, uid: str, *, bloquear: bool = False) -> _Ctx:
    """El grupo completo. A quien no es integrante le contesta 404 (no 403):
    no le confirmamos que el grupo existe."""
    if bloquear:
        # Las validaciones de una escritura tienen que ver los cambios
        # confirmados por la anterior. El lock va en su propia sentencia: en
        # READ COMMITTED la lectura de abajo toma un snapshot nuevo al empezar,
        # mientras que una sola sentencia con lock + subqueries vería los
        # integrantes, materias y votos de antes de esperar el lock.
        conn.execute(
            "SELECT 1 FROM plan_groups WHERE id = %s FOR NO KEY UPDATE", (gid,)
        )
    row = conn.execute(_CARGAR_SQL, (gid,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="grupo_no_encontrado")
    miembros = [
        {
            **m,
            "joined_at": _ts(m["joined_at"]),
            "estado_updated_at": _ts(m["estado_updated_at"]),
        }
        for m in row["miembros"]
    ]
    if not any(m["uid"] == uid for m in miembros):
        raise HTTPException(status_code=404, detail="grupo_no_encontrado")
    materias = [
        {k: v for k, v in m.items() if k != "added_at"} for m in row["materias"]
    ]
    votados = [
        {**v, "ultimo_like": _ts(v["ultimo_like"]), "created_at": _ts(v["created_at"])}
        for v in row["votados"]
    ]
    grupo = {k: row[k] for k in ("id", "nombre", "carrera", "created_by")}
    grupo["invite_code"] = row.get("invite_code")
    return _Ctx(
        grupo=grupo, miembros=miembros, materias=materias, votados=votados, uid=uid
    )


def _publico(row: dict) -> UsuarioPublico:
    return UsuarioPublico(
        uid=row["uid"],
        nombre=row["nombre"],
        username=row["username"],
        carrera=row["carrera"],
        photo_url=row["photo_url"],
    )


def _planes_votados(ctx: _Ctx) -> tuple[list[PlanVotado], str | None]:
    uids = set(ctx.uids())
    con_oferta = {m["codigo"] for m in ctx.materias if m["con_oferta"]}
    votados: list[PlanVotado] = []
    unanimes: list[tuple[datetime, str]] = []
    for row in ctx.votados:
        comunes = [OpcionMateria.model_validate(o) for o in row["plan_data"]["comunes"]]
        likes = [u for u in row["likes"] if u in uids]
        votados.append(
            PlanVotado(
                key=row["plan_key"],
                comunes=comunes,
                likes=likes,
                dislikes=[u for u in row["dislikes"] if u in uids],
                guardado_por=row["created_by"] if row["created_by"] in uids else None,
                guardado_at=row["created_at"],
                nombre=row["nombre"],
                al_dia={op.materia_codigo for op in comunes} == con_oferta,
            )
        )
        if set(likes) == uids:
            unanimes.append((row["ultimo_like"], row["plan_key"]))
    # Si hay más de uno, gana el primero que juntó todos los votos.
    elegido = min(unanimes)[1] if unanimes else None
    return votados, elegido


def _generar_invite_code() -> str:
    return "".join(
        secrets.choice(INVITE_CODE_ALFABETO) for _ in range(INVITE_CODE_LARGO)
    )


def _invite_code(conn, ctx: _Ctx) -> str:
    if ctx.grupo["invite_code"] is None:
        # COALESCE: si otro integrante lo generó en paralelo, gana el primero.
        ctx.grupo["invite_code"] = conn.execute(
            """
            UPDATE plan_groups SET invite_code = COALESCE(invite_code, %s)
            WHERE id = %s RETURNING invite_code
            """,
            (_generar_invite_code(), ctx.gid),
        ).fetchone()["invite_code"]
    return ctx.grupo["invite_code"]


def _detalle(conn, ctx: _Ctx) -> GrupoDetalle:
    votados, elegido = _planes_votados(ctx)
    mio = _estado(ctx.yo)
    if not ctx.yo["es_pro"]:
        mio = _estado_editable_free(conn, mio)
    return GrupoDetalle(
        id=ctx.gid,
        nombre=ctx.grupo["nombre"],
        carrera=ctx.grupo["carrera"],
        admin_uid=ctx.grupo["created_by"],
        miembros=[
            MiembroGrupo(
                usuario=_publico(m),
                es_pro=m["es_pro"],
                estado=mio if m["uid"] == ctx.uid else _estado(m),
                estado_updated_at=m["estado_updated_at"],
                joined_at=m["joined_at"],
            )
            for m in ctx.miembros
        ],
        materias=[MateriaGrupo(**m) for m in ctx.materias],
        solo_lectura=ctx.solo_lectura,
        soy_admin=ctx.soy_admin,
        planes_votados=votados,
        elegido=elegido,
        invite_code=_invite_code(conn, ctx) if ctx.yo["es_pro"] else None,
    )


def _exigir_escritura(ctx: _Ctx) -> None:
    if ctx.solo_lectura:
        raise HTTPException(status_code=403, detail="solo_lectura")


def _exigir_amigos(conn, yo: str, otros: list[str]) -> None:
    if not otros:
        return
    rows = conn.execute(
        """
        SELECT CASE WHEN uid_a = %(yo)s THEN uid_b ELSE uid_a END AS uid
        FROM friendships
        WHERE (uid_a = %(yo)s AND uid_b = ANY(%(otros)s))
           OR (uid_b = %(yo)s AND uid_a = ANY(%(otros)s))
        """,
        {"yo": yo, "otros": otros},
    ).fetchall()
    if {r["uid"] for r in rows} != set(otros):
        raise HTTPException(status_code=400, detail="no_amigos")


def _otros_sin_repetir(uids: list[str], excluir: set[str]) -> list[str]:
    vistos: list[str] = []
    for u in uids:
        if u not in excluir and u not in vistos:
            vistos.append(u)
    return vistos


def _marcar_visto(conn, gid: UUID, uid: str) -> None:
    conn.execute(
        """
        UPDATE plan_group_members SET last_seen_at = NOW()
        WHERE group_id = %s AND uid = %s
        """,
        (gid, uid),
    )


def _tocar(conn, gid: UUID) -> None:
    conn.execute("UPDATE plan_groups SET updated_at = NOW() WHERE id = %s", (gid,))


def _nombre(nombre: str | None) -> str | None:
    return (nombre or "").strip() or None


def _reconstruir_plan(
    conn, ctx: _Ctx, comunes: list[OpcionMateria]
) -> list[OpcionMateria]:
    codigos = [op.materia_codigo for op in comunes]
    if len(set(codigos)) != len(codigos):
        raise HTTPException(status_code=400, detail="plan_invalido")
    if set(codigos) != {m["codigo"] for m in ctx.materias if m["con_oferta"]}:
        raise HTTPException(status_code=409, detail="plan_desactualizado")

    estados = [_estado(m) for m in ctx.miembros if m["es_pro"]]
    libres = {}
    if len(estados) == len(ctx.miembros):
        for cod in codigos:
            preferencias = [e.preferencias.get(cod) for e in estados]
            libres[cod] = (
                all(p is not None and p.teorico_libre for p in preferencias),
                all(p is not None and p.seminario_libre for p in preferencias),
            )

    ids = {c.id for op in comunes for c in op.cursos}
    opciones = _fetch_opciones_por_materia(
        conn, codigos, libres, comision_ids=sorted(ids)
    )
    canonico: list[OpcionMateria] = []
    for op in comunes:
        esperados = sorted(c.id for c in op.cursos)
        opcion = next(
            (
                candidata
                for candidata in opciones[op.materia_codigo]
                if sorted(c.id for c in candidata.cursos) == esperados
            ),
            None,
        )
        if opcion is None:
            raise HTTPException(status_code=400, detail="plan_invalido")
        canonico.append(opcion)
    if _hay_solapamiento(c for op in canonico for c in op.cursos):
        raise HTTPException(status_code=400, detail="plan_invalido")
    return canonico


# --- Endpoints ---------------------------------------------------------------


@router.get("/grupos", response_model=list[GrupoResumen])
def listar_grupos(user: AuthUser = Depends(current_user)) -> list[GrupoResumen]:
    with pool.connection() as conn:
        grupos = conn.execute(
            f"""
            SELECT g.id, g.nombre, g.carrera, g.created_by, g.updated_at,
                   (SELECT COUNT(*) FROM plan_group_materias gm2
                    WHERE gm2.group_id = g.id) AS n_materias,
                   {NOVEDADES_SQL} AS novedades,
                   EXISTS (
                       SELECT 1 FROM plan_group_members pm
                       WHERE pm.group_id = g.id AND {_es_pro_sql("pm.uid")}
                   ) AS hay_pro,
                   EXISTS (
                       SELECT 1 FROM plan_group_votos gv
                       WHERE gv.group_id = g.id AND gv.valor = 1
                       GROUP BY gv.plan_key
                       HAVING COUNT(*) = (
                           SELECT COUNT(*) FROM plan_group_members pm2
                           WHERE pm2.group_id = g.id
                       )
                   ) AS elegido
            FROM plan_groups g
            JOIN plan_group_members m ON m.group_id = g.id AND m.uid = %(uid)s
            ORDER BY g.updated_at DESC, g.id DESC
            """,
            {"uid": user.id},
        ).fetchall()
        if not grupos:
            return []
        miembros = conn.execute(
            """
            SELECT m.group_id, m.uid, p.nombre, p.username, p.carrera, p.photo_url
            FROM plan_group_members m
            LEFT JOIN user_profile p ON p.uid = m.uid
            WHERE m.group_id = ANY(%s)
            ORDER BY m.joined_at, m.uid
            """,
            ([g["id"] for g in grupos],),
        ).fetchall()

    por_grupo: dict[UUID, list[UsuarioPublico]] = {}
    for m in miembros:
        por_grupo.setdefault(m["group_id"], []).append(_publico(m))
    return [
        GrupoResumen(
            id=g["id"],
            nombre=g["nombre"],
            carrera=g["carrera"],
            miembros=por_grupo.get(g["id"], []),
            n_materias=g["n_materias"],
            novedades=g["novedades"],
            solo_lectura=not g["hay_pro"],
            soy_admin=g["created_by"] == user.id,
            elegido=g["elegido"],
            updated_at=g["updated_at"],
        )
        for g in grupos
    ]


@router.post("/grupos", response_model=GrupoDetalle)
def crear_grupo(
    req: GrupoCreate, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    otros = _otros_sin_repetir(req.miembros, {user.id})
    if not otros:
        raise HTTPException(status_code=400, detail="sin_integrantes")
    with pool.connection() as conn:
        if not has_active_subscription(conn, user.id):
            raise HTTPException(status_code=403, detail="pro_requerido")
        perfil = conn.execute(
            "SELECT carrera FROM user_profile WHERE uid = %s", (user.id,)
        ).fetchone()
        if perfil is None or perfil["carrera"] is None:
            raise HTTPException(status_code=400, detail="sin_carrera")
        _exigir_amigos(conn, user.id, otros)
        gid = conn.execute(
            """
            INSERT INTO plan_groups (nombre, carrera, created_by)
            VALUES (%s, %s, %s) RETURNING id
            """,
            (_nombre(req.nombre), perfil["carrera"], user.id),
        ).fetchone()["id"]
        conn.execute(
            """
            INSERT INTO plan_group_members (group_id, uid, last_seen_at)
            VALUES (%s, %s, NOW())
            """,
            (gid, user.id),
        )
        conn.execute(
            """
            INSERT INTO plan_group_members (group_id, uid)
            SELECT %s, unnest(%s::text[])
            """,
            (gid, otros),
        )
        return _detalle(conn, _cargar(conn, gid, user.id))


# Van antes de `/grupos/{gid}` para que "invitacion" no se lea como un UUID.
def _grupo_por_codigo(conn, code: str, *, bloquear: bool = False) -> dict:
    row = conn.execute(
        "SELECT id, nombre, carrera FROM plan_groups WHERE invite_code = %s"
        + (" FOR NO KEY UPDATE" if bloquear else ""),
        (code,),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="invalido")
    return row


@router.get("/grupos/invitacion/{code}", response_model=GrupoInvitacionPreview)
def ver_invitacion_grupo(
    code: str, user: AuthUser | None = Depends(optional_user)
) -> GrupoInvitacionPreview:
    with pool.connection() as conn:
        g = _grupo_por_codigo(conn, code)
        miembros = conn.execute(
            f"""
            SELECT m.uid, p.nombre, p.username, p.carrera, p.photo_url,
                   {_es_pro_sql("m.uid")} AS es_pro
            FROM plan_group_members m
            LEFT JOIN user_profile p ON p.uid = m.uid
            WHERE m.group_id = %s
            ORDER BY m.joined_at, m.uid
            """,
            (g["id"],),
        ).fetchall()
    return GrupoInvitacionPreview(
        nombre=g["nombre"],
        carrera=g["carrera"],
        miembros=[_publico(m) for m in miembros],
        lleno=len(miembros) >= MAX_INTEGRANTES,
        solo_lectura=not any(m["es_pro"] for m in miembros),
    )


@router.post("/grupos/invitacion/{code}/unirse", response_model=GrupoDetalle)
def unirse_por_link(
    code: str, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    with pool.connection() as conn:
        gid = _grupo_por_codigo(conn, code, bloquear=True)["id"]
        estado = conn.execute(
            f"""
            SELECT COUNT(*) AS n,
                   COALESCE(bool_or(m.uid = %(uid)s), FALSE) AS soy,
                   COALESCE(bool_or({_es_pro_sql("m.uid")}), FALSE) AS hay_pro
            FROM plan_group_members m
            WHERE m.group_id = %(gid)s
            """,
            {"gid": gid, "uid": user.id},
        ).fetchone()
        if not estado["soy"]:
            # Sin Pro nadie puede sumar gente: el link tampoco.
            if not estado["hay_pro"]:
                raise HTTPException(status_code=403, detail="solo_lectura")
            if estado["n"] >= MAX_INTEGRANTES:
                raise HTTPException(status_code=409, detail="max_integrantes")
            conn.execute(
                """
                INSERT INTO plan_group_members (group_id, uid, last_seen_at)
                VALUES (%s, %s, NOW())
                ON CONFLICT DO NOTHING
                """,
                (gid, user.id),
            )
            _tocar(conn, gid)
        return _detalle(conn, _cargar(conn, gid, user.id))


@router.get("/grupos/{gid}", response_model=GrupoDetalle)
def ver_grupo(gid: UUID, user: AuthUser = Depends(current_user)) -> GrupoDetalle:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id)
        _marcar_visto(conn, gid, user.id)
        return _detalle(conn, ctx)


@router.patch("/grupos/{gid}", response_model=GrupoDetalle)
def renombrar_grupo(
    gid: UUID, req: GrupoUpdate, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        _exigir_escritura(ctx)
        if not ctx.soy_admin:
            raise HTTPException(status_code=403, detail="solo_admin")
        conn.execute(
            "UPDATE plan_groups SET nombre = %s, updated_at = NOW() WHERE id = %s",
            (_nombre(req.nombre), gid),
        )
        return _detalle(conn, _cargar(conn, gid, user.id))


@router.post("/grupos/{gid}/miembros", response_model=GrupoDetalle)
def sumar_miembros(
    gid: UUID, req: MiembrosAdd, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        if not ctx.yo["es_pro"]:
            raise HTTPException(status_code=403, detail="pro_requerido")
        nuevos = _otros_sin_repetir(req.uids, set(ctx.uids()))
        if not nuevos:
            return _detalle(conn, ctx)
        if len(ctx.miembros) + len(nuevos) > MAX_INTEGRANTES:
            raise HTTPException(status_code=409, detail="max_integrantes")
        _exigir_amigos(conn, user.id, nuevos)
        conn.execute(
            """
            INSERT INTO plan_group_members (group_id, uid)
            SELECT %s, unnest(%s::text[])
            ON CONFLICT DO NOTHING
            """,
            (gid, nuevos),
        )
        _tocar(conn, gid)
        return _detalle(conn, _cargar(conn, gid, user.id))


@router.delete("/grupos/{gid}/miembros/{uid}", response_model=SalirResponse)
def sacar_miembro(
    gid: UUID, uid: str, user: AuthUser = Depends(current_user)
) -> SalirResponse:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        if uid != user.id:
            # Salir siempre se puede; sacar a otro es del admin y escribe.
            if not ctx.soy_admin:
                raise HTTPException(status_code=403, detail="solo_admin")
            _exigir_escritura(ctx)
            if uid not in ctx.uids():
                raise HTTPException(status_code=404, detail="no_es_integrante")

        quedan = [m for m in ctx.miembros if m["uid"] != uid]
        if not quedan:
            conn.execute("DELETE FROM plan_groups WHERE id = %s", (gid,))
            return SalirResponse(grupo_borrado=True)

        conn.execute(
            "DELETE FROM plan_group_members WHERE group_id = %s AND uid = %s",
            (gid, uid),
        )
        conn.execute(
            "DELETE FROM plan_group_votos WHERE group_id = %s AND uid = %s",
            (gid, uid),
        )
        if uid == ctx.grupo["created_by"]:
            # El admin pasa al primer integrante con Pro (puede seguir sumando
            # gente); si no hay, al más antiguo.
            nuevo = next((m for m in quedan if m["es_pro"]), quedan[0])
            conn.execute(
                "UPDATE plan_groups SET created_by = %s WHERE id = %s",
                (nuevo["uid"], gid),
            )
        _tocar(conn, gid)
        return SalirResponse(grupo_borrado=False)


@router.delete("/grupos/{gid}")
def eliminar_grupo(gid: UUID, user: AuthUser = Depends(current_user)) -> dict:
    # Como salir, no pide Pro: el admin puede borrar aunque el grupo esté en
    # solo lectura. Integrantes, materias, planes y votos se van por CASCADE.
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        if not ctx.soy_admin:
            raise HTTPException(status_code=403, detail="solo_admin")
        conn.execute("DELETE FROM plan_groups WHERE id = %s", (gid,))
    return {"ok": True}


@router.post("/grupos/{gid}/materias", response_model=GrupoDetalle)
def sumar_materia(
    gid: UUID, req: MateriaAdd, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        _exigir_escritura(ctx)
        if req.codigo in ctx.comunes:
            return _detalle(conn, ctx)
        materia = conn.execute(
            """
            SELECT mat.carrera,
                   EXISTS (
                       SELECT 1 FROM catedras c
                       WHERE c.materia_codigo = mat.codigo AND c.vigente
                   ) AS con_oferta
            FROM materias mat WHERE mat.codigo = %s
            """,
            (req.codigo,),
        ).fetchone()
        if materia is None or materia["carrera"] != ctx.grupo["carrera"]:
            raise HTTPException(status_code=404, detail="materia_no_encontrada")
        if not materia["con_oferta"]:
            raise HTTPException(status_code=409, detail="sin_oferta")
        for m in ctx.miembros:
            propias = _estado(m).propias
            if any(p.codigo == req.codigo for p in propias):
                raise HTTPException(status_code=409, detail="es_propia")
            if len(ctx.comunes) + 1 + len(propias) > MAX_MATERIAS_POR_PERSONA:
                raise HTTPException(status_code=409, detail="max_materias")
        conn.execute(
            """
            INSERT INTO plan_group_materias (group_id, materia_codigo, added_by)
            VALUES (%s, %s, %s)
            ON CONFLICT DO NOTHING
            """,
            (gid, req.codigo, user.id),
        )
        _tocar(conn, gid)
        return _detalle(conn, _cargar(conn, gid, user.id))


@router.delete("/grupos/{gid}/materias/{codigo}", response_model=GrupoDetalle)
def sacar_materia(
    gid: UUID, codigo: int, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        _exigir_escritura(ctx)
        conn.execute(
            """
            DELETE FROM plan_group_materias
            WHERE group_id = %s AND materia_codigo = %s
            """,
            (gid, codigo),
        )
        _tocar(conn, gid)
        return _detalle(conn, _cargar(conn, gid, user.id))


def _valores_filtros(
    estado: EstadoMiembro,
) -> dict[tuple[str] | tuple[str, int, str], object]:
    valores: dict[tuple[str] | tuple[str, int, str], object] = {
        (campo,): valor
        for campo, valor in estado.model_dump(exclude={"preferencias", "propias"}).items()
    }
    valores.update(
        (("preferencia", cod, campo), valor)
        for cod, pref in estado.preferencias.items()
        for campo, valor in pref.model_dump().items()
    )
    valores.update(
        (("propia", materia.codigo, campo), valor)
        for materia in estado.propias
        for campo, valor in materia.model_dump(exclude={"codigo"}).items()
    )
    return valores


def _estado_editable_free(
    conn, estado: EstadoMiembro, anterior: EstadoMiembro | None = None
) -> EstadoMiembro:
    anuales = (
        _materias_anuales(conn, [*estado.preferencias, *(m.codigo for m in estado.propias)])
        if _usa_catedra_o_comision(estado)
        else set()
    )
    editable = _sin_filtros_pro(estado, anuales)
    if anterior is not None:
        valores_anteriores = _valores_filtros(anterior)
        valores_gratis = _valores_filtros(editable)
        if any(
            valor != valores_gratis[clave] and valor != valores_anteriores.get(clave)
            for clave, valor in _valores_filtros(estado).items()
        ):
            raise HTTPException(status_code=403, detail="filtros_pro")
    return editable


@router.put("/grupos/{gid}/mi-estado", response_model=MiEstadoResponse)
def guardar_mi_estado(
    gid: UUID, estado: EstadoMiembro, user: AuthUser = Depends(current_user)
) -> MiEstadoResponse:
    codigos_propias = [p.codigo for p in estado.propias]
    if len(set(codigos_propias)) != len(codigos_propias):
        raise HTTPException(status_code=422, detail="propias_repetidas")
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        _exigir_escritura(ctx)
        comunes = set(ctx.comunes)
        if comunes & set(codigos_propias):
            raise HTTPException(status_code=409, detail="propia_en_comun")
        if len(comunes) + len(codigos_propias) > MAX_MATERIAS_POR_PERSONA:
            raise HTTPException(status_code=409, detail="max_materias")
        if codigos_propias:
            validas = conn.execute(
                "SELECT codigo FROM materias WHERE codigo = ANY(%s) AND carrera = %s",
                (codigos_propias, ctx.grupo["carrera"]),
            ).fetchall()
            if len(validas) != len(codigos_propias):
                raise HTTPException(status_code=404, detail="materia_no_encontrada")
        # Las preferencias de materias que ya no son comunes no sirven.
        estado = estado.model_copy(
            update={
                "preferencias": {
                    cod: p for cod, p in estado.preferencias.items() if cod in comunes
                }
            }
        )
        editable = estado
        if not ctx.yo["es_pro"]:
            # Dos autosaves en cola pueden traer los mismos filtros anteriores
            # al vencimiento. Se toleran mientras coincidan con lo guardado y
            # se devuelven sólo los efectivos para la próxima edición.
            editable = _estado_editable_free(conn, estado, _estado(ctx.yo))
        row = conn.execute(
            """
            UPDATE plan_group_members
            SET estado = %s, estado_updated_at = NOW()
            WHERE group_id = %s AND uid = %s
            RETURNING estado_updated_at
            """,
            (Jsonb(estado.model_dump(mode="json")), gid, user.id),
        ).fetchone()
        return MiEstadoResponse(estado=editable, estado_updated_at=row["estado_updated_at"])


def _request_generacion(ctx: _Ctx) -> GrupoPlanRequest:
    comunes = [m["codigo"] for m in ctx.materias if m["con_oferta"]]
    miembros = [
        MiembroInput(uid=m["uid"], es_pro=m["es_pro"], estado=_estado(m))
        for m in ctx.miembros
    ]
    if not comunes and not any(m.estado.propias for m in miembros):
        raise HTTPException(status_code=400, detail="sin_materias")
    return GrupoPlanRequest(
        comunes=comunes,
        miembros=miembros,
        solicitante_uid=ctx.uid,
        max_planes=100,
    )


@router.post("/grupos/{gid}/planes", response_model=GenerarGrupoResponse)
def generar_planes_grupo(
    gid: UUID, user: AuthUser = Depends(current_user)
) -> GenerarGrupoResponse:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id)
        _exigir_escritura(ctx)
        resultado = armar_planes_grupo(conn, _request_generacion(ctx))
        _marcar_visto(conn, gid, user.id)
        # `model_construct`: los planes ya vienen validados y pueden ser 100.
        return GenerarGrupoResponse.model_construct(
            **{campo: getattr(resultado, campo) for campo in GrupoPlanResponse.model_fields},
            grupo=_detalle(conn, ctx),
        )


@router.post("/grupos/{gid}/diagnostico", response_model=DiagnosticoGrupo)
def diagnostico_grupo(
    gid: UUID, user: AuthUser = Depends(current_user)
) -> DiagnosticoGrupo:
    """Qué restricción aflojar cuando no sale ningún plan. El FE lo pide sólo
    con 0 planes: re-corre la búsqueda varias veces."""
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id)
        _exigir_escritura(ctx)
        return diagnosticar_grupo(conn, _request_generacion(ctx))


@router.post("/grupos/{gid}/votos", response_model=GrupoDetalle)
def votar_plan(
    gid: UUID, req: VotoCreate, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    key = _plan_key_grupo(req.comunes)
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        _exigir_escritura(ctx)
        if not any(v["plan_key"] == key for v in ctx.votados):
            # Guardar un plan es tu "Me sirve": no se guarda uno que no te sirve.
            if req.valor != 1:
                raise HTTPException(status_code=400, detail="guardar_con_dislike")
            if len(ctx.votados) >= MAX_PLANES_VOTADOS:
                raise HTTPException(status_code=409, detail="max_votados")
            canonico = _reconstruir_plan(conn, ctx, req.comunes)
            conn.execute(
                """
                INSERT INTO plan_group_planes (group_id, plan_key, plan_data, created_by, nombre)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT DO NOTHING
                """,
                (
                    gid,
                    key,
                    Jsonb({"comunes": [op.model_dump(mode="json") for op in canonico]}),
                    user.id,
                    _nombre(req.nombre),
                ),
            )
        # Cambiar de opinión pisa el voto y su hora (es lo que ordena al elegido
        # y lo que ven los demás como novedad); repetirlo no toca nada.
        conn.execute(
            """
            INSERT INTO plan_group_votos (group_id, plan_key, uid, valor)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (group_id, plan_key, uid) DO UPDATE
            SET valor = EXCLUDED.valor, created_at = NOW()
            WHERE plan_group_votos.valor <> EXCLUDED.valor
            """,
            (gid, key, user.id, req.valor),
        )
        _tocar(conn, gid)
        return _detalle(conn, _cargar(conn, gid, user.id))


@router.delete("/grupos/{gid}/votos/{plan_key}", response_model=GrupoDetalle)
def quitar_voto(
    gid: UUID, plan_key: str, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        _exigir_escritura(ctx)
        conn.execute(
            """
            DELETE FROM plan_group_votos
            WHERE group_id = %s AND plan_key = %s AND uid = %s
            """,
            (gid, plan_key, user.id),
        )
        _tocar(conn, gid)
        return _detalle(conn, _cargar(conn, gid, user.id))


# Renombrar es de cualquier integrante, a diferencia de borrar.
@router.patch("/grupos/{gid}/planes/{plan_key}", response_model=GrupoDetalle)
def renombrar_plan(
    gid: UUID, plan_key: str, req: PlanRenombrar, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        _exigir_escritura(ctx)
        if not any(v["plan_key"] == plan_key for v in ctx.votados):
            raise HTTPException(status_code=404, detail="plan_no_encontrado")
        conn.execute(
            "UPDATE plan_group_planes SET nombre = %s "
            "WHERE group_id = %s AND plan_key = %s",
            (_nombre(req.nombre), gid, plan_key),
        )
        _tocar(conn, gid)
        return _detalle(conn, _cargar(conn, gid, user.id))


# Sacar el voto no borra el plan: eso es explícito y sólo de quien lo guardó o
# del admin.
@router.delete("/grupos/{gid}/planes/{plan_key}", response_model=GrupoDetalle)
def borrar_plan(
    gid: UUID, plan_key: str, user: AuthUser = Depends(current_user)
) -> GrupoDetalle:
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id, bloquear=True)
        _exigir_escritura(ctx)
        plan = next((v for v in ctx.votados if v["plan_key"] == plan_key), None)
        if plan is None:
            raise HTTPException(status_code=404, detail="plan_no_encontrado")
        if plan["created_by"] != user.id and not ctx.soy_admin:
            raise HTTPException(status_code=403, detail="solo_autor_o_admin")
        # Los votos se van con el CASCADE.
        conn.execute(
            "DELETE FROM plan_group_planes WHERE group_id = %s AND plan_key = %s",
            (gid, plan_key),
        )
        _tocar(conn, gid)
        return _detalle(conn, _cargar(conn, gid, user.id))


@router.post(
    "/grupos/{gid}/planes/{plan_key}/semanas", response_model=SemanasPlanGrupo
)
def semanas_plan(
    gid: UUID, plan_key: str, user: AuthUser = Depends(current_user)
) -> SemanasPlanGrupo:
    """La semana de cada integrante en un plan guardado, con sus propias y
    filtros de ahora. Es lectura: se puede también en solo lectura."""
    with pool.connection() as conn:
        ctx = _cargar(conn, gid, user.id)
        row = next((v for v in ctx.votados if v["plan_key"] == plan_key), None)
        if row is None:
            raise HTTPException(status_code=404, detail="plan_no_encontrado")
        comunes = [
            OpcionMateria.model_validate(o) for o in row["plan_data"]["comunes"]
        ]
        req = GrupoPlanRequest(
            comunes=[op.materia_codigo for op in comunes],
            miembros=[
                MiembroInput(uid=m["uid"], es_pro=m["es_pro"], estado=_estado(m))
                for m in ctx.miembros
            ],
            solicitante_uid=ctx.uid,
        )
        return completar_plan_grupo(conn, req, comunes)
