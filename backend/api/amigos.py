from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query

from .auth import AuthUser, current_user, optional_user
from .db import pool
from .models import (
    AmigosResponse,
    InvitacionAceptada,
    InvitacionPreview,
    SolicitudCreate,
    SolicitudResponse,
    UsuarioBusqueda,
    UsuarioPublico,
)
from .subs import has_active_subscription

router = APIRouter()

SOLICITUDES_POR_DIA = 30
BUSQUEDA_MAX = 20


def _publico(row: dict) -> UsuarioPublico:
    return UsuarioPublico(
        uid=row["uid"],
        nombre=row["nombre"],
        username=row["username"],
        carrera=row["carrera"],
        photo_url=row["photo_url"],
    )


def _estado_relacion(conn, yo: str, otro: str) -> dict:
    """Todo lo que hace falta para decidir qué hacer con una solicitud, en un
    solo viaje a la DB."""
    return conn.execute(
        """
        SELECT
            EXISTS (SELECT 1 FROM user_profile WHERE uid = %(otro)s) AS existe,
            EXISTS (
                SELECT 1 FROM friendships
                WHERE uid_a = LEAST(%(yo)s, %(otro)s) AND uid_b = GREATEST(%(yo)s, %(otro)s)
            ) AS amigos,
            EXISTS (
                SELECT 1 FROM friend_requests WHERE from_uid = %(yo)s AND to_uid = %(otro)s
            ) AS enviada,
            EXISTS (
                SELECT 1 FROM friend_requests WHERE from_uid = %(otro)s AND to_uid = %(yo)s
            ) AS recibida,
            (
                SELECT COUNT(*) FROM friend_requests
                WHERE from_uid = %(yo)s AND created_at > NOW() - INTERVAL '1 day'
            ) AS enviadas_hoy
        """,
        {"yo": yo, "otro": otro},
    ).fetchone()


def _relacion(estado: dict) -> str:
    if estado["amigos"]:
        return "amigos"
    if estado["enviada"]:
        return "enviada"
    if estado["recibida"]:
        return "recibida"
    return "ninguna"


def _crear_amistad(conn, x: str, y: str) -> None:
    # El par lo ordena Postgres: ver el comentario de `friendships` en schema.sql.
    conn.execute(
        """
        WITH borradas AS (
            DELETE FROM friend_requests
            WHERE (from_uid = %(x)s AND to_uid = %(y)s)
               OR (from_uid = %(y)s AND to_uid = %(x)s)
        )
        INSERT INTO friendships (uid_a, uid_b)
        VALUES (LEAST(%(x)s, %(y)s), GREATEST(%(x)s, %(y)s))
        ON CONFLICT DO NOTHING
        """,
        {"x": x, "y": y},
    )


@router.get("/amigos", response_model=AmigosResponse)
def listar_amigos(user: AuthUser = Depends(current_user)) -> AmigosResponse:
    with pool.connection() as conn:
        rows = conn.execute(
            """
            WITH rel AS (
                SELECT 'amigo' AS tipo,
                       CASE WHEN uid_a = %(yo)s THEN uid_b ELSE uid_a END AS uid,
                       created_at
                FROM friendships WHERE uid_a = %(yo)s OR uid_b = %(yo)s
                UNION ALL
                SELECT 'recibida', from_uid, created_at
                FROM friend_requests WHERE to_uid = %(yo)s
                UNION ALL
                SELECT 'enviada', to_uid, created_at
                FROM friend_requests WHERE from_uid = %(yo)s
            )
            SELECT rel.tipo, rel.uid, p.nombre, p.username, p.carrera, p.photo_url
            FROM rel LEFT JOIN user_profile p ON p.uid = rel.uid
            ORDER BY rel.created_at DESC
            """,
            {"yo": user.id},
        ).fetchall()
    por_tipo: dict[str, list[UsuarioPublico]] = {"amigo": [], "recibida": [], "enviada": []}
    for r in rows:
        por_tipo[r["tipo"]].append(_publico(r))
    amigos = sorted(
        por_tipo["amigo"], key=lambda u: (u.nombre or u.username or "").lower()
    )
    return AmigosResponse(
        amigos=amigos, recibidas=por_tipo["recibida"], enviadas=por_tipo["enviada"]
    )


def _escape_like(s: str) -> str:
    return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("/usuarios/buscar", response_model=list[UsuarioBusqueda])
def buscar_usuarios(
    q: str = Query(..., max_length=50),
    user: AuthUser = Depends(current_user),
) -> list[UsuarioBusqueda]:
    q = q.strip().lstrip("@")
    if len(q) < 2:
        raise HTTPException(status_code=422, detail="La búsqueda necesita al menos 2 caracteres")
    patron = _escape_like(q.lower())
    # Sólo aparece quien ya entró a Amigos y confirmó su @usuario: a los demás se
    # lo generó /me sin que lo pidieran. A ellos se llega con el link.
    with pool.connection() as conn:
        rows = conn.execute(
            """
            SELECT p.uid, p.nombre, p.username, p.carrera, p.photo_url,
                CASE
                    WHEN EXISTS (
                        SELECT 1 FROM friendships f
                        WHERE f.uid_a = LEAST(%(yo)s, p.uid) AND f.uid_b = GREATEST(%(yo)s, p.uid)
                    ) THEN 'amigos'
                    WHEN EXISTS (
                        SELECT 1 FROM friend_requests r
                        WHERE r.from_uid = %(yo)s AND r.to_uid = p.uid
                    ) THEN 'enviada'
                    WHEN EXISTS (
                        SELECT 1 FROM friend_requests r
                        WHERE r.from_uid = p.uid AND r.to_uid = %(yo)s
                    ) THEN 'recibida'
                    ELSE 'ninguna'
                END AS relacion
            FROM user_profile p
            WHERE p.uid <> %(yo)s
              AND p.username_confirmado
              AND (p.username LIKE %(prefijo)s OR p.nombre ILIKE %(sub)s)
            ORDER BY (p.username LIKE %(prefijo)s) DESC, p.username
            LIMIT %(limite)s
            """,
            {
                "yo": user.id,
                "prefijo": f"{patron}%",
                "sub": f"%{patron}%",
                "limite": BUSQUEDA_MAX,
            },
        ).fetchall()
    return [UsuarioBusqueda(**_publico(r).model_dump(), relacion=r["relacion"]) for r in rows]


@router.post("/amigos/solicitudes", response_model=SolicitudResponse)
def enviar_solicitud(
    body: SolicitudCreate,
    user: AuthUser = Depends(current_user),
) -> SolicitudResponse:
    if body.uid == user.id:
        raise HTTPException(status_code=400, detail="propio")
    with pool.connection() as conn:
        # Lock por par hasta el commit: si los dos se mandan solicitud a la vez,
        # el segundo espera y ve la del primero como `recibida` (amistad). Sin
        # esto cada uno inserta la suya y quedan dos pendientes cruzadas.
        conn.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended("
            "LEAST(%(x)s, %(y)s) || ' ' || GREATEST(%(x)s, %(y)s), 0))",
            {"x": user.id, "y": body.uid},
        )
        estado = _estado_relacion(conn, user.id, body.uid)
        if not estado["existe"]:
            raise HTTPException(status_code=404, detail="Usuario no encontrado")
        if estado["amigos"]:
            return SolicitudResponse(estado="ya_eran")
        if estado["recibida"]:
            # Los dos quieren: no hace falta que el otro acepte.
            _crear_amistad(conn, user.id, body.uid)
            return SolicitudResponse(estado="amigos")
        if estado["enviada"]:
            return SolicitudResponse(estado="enviada")
        # Cuenta las pendientes de las últimas 24 h: aceptadas, rechazadas y
        # canceladas ya no tienen fila. Alcanza para cortar el spam masivo.
        if estado["enviadas_hoy"] >= SOLICITUDES_POR_DIA:
            raise HTTPException(status_code=429, detail="limite_diario")
        conn.execute(
            "INSERT INTO friend_requests (from_uid, to_uid) VALUES (%s, %s) "
            "ON CONFLICT DO NOTHING",
            (user.id, body.uid),
        )
    return SolicitudResponse(estado="enviada")


@router.post("/amigos/solicitudes/{uid}/aceptar", response_model=SolicitudResponse)
def aceptar_solicitud(uid: str, user: AuthUser = Depends(current_user)) -> SolicitudResponse:
    with pool.connection() as conn:
        borrada = conn.execute(
            "DELETE FROM friend_requests WHERE from_uid = %s AND to_uid = %s RETURNING 1",
            (uid, user.id),
        ).fetchone()
        if borrada is None:
            raise HTTPException(status_code=404, detail="sin_solicitud")
        _crear_amistad(conn, user.id, uid)
    return SolicitudResponse(estado="amigos")


@router.delete("/amigos/solicitudes/{uid}")
def borrar_solicitud(uid: str, user: AuthUser = Depends(current_user)) -> dict:
    """Rechazar una recibida o cancelar una enviada: las dos borran la fila y
    la otra persona no se entera."""
    with pool.connection() as conn:
        conn.execute(
            """
            DELETE FROM friend_requests
            WHERE (from_uid = %(yo)s AND to_uid = %(otro)s)
               OR (from_uid = %(otro)s AND to_uid = %(yo)s)
            """,
            {"yo": user.id, "otro": uid},
        )
    return {"ok": True}


@router.delete("/amigos/{uid}")
def eliminar_amigo(uid: str, user: AuthUser = Depends(current_user)) -> dict:
    with pool.connection() as conn:
        conn.execute(
            "DELETE FROM friendships "
            "WHERE uid_a = LEAST(%(yo)s, %(otro)s) AND uid_b = GREATEST(%(yo)s, %(otro)s)",
            {"yo": user.id, "otro": uid},
        )
    return {"ok": True}


def _invitante(conn, code: str) -> dict:
    row = conn.execute(
        "SELECT uid, nombre, username, carrera, photo_url FROM user_profile "
        "WHERE invite_code = %s",
        (code,),
    ).fetchone()
    if row is None:
        # Código inválido.
        raise HTTPException(status_code=404, detail="invalido")
    return row


@router.get("/invitaciones/{code}", response_model=InvitacionPreview)
def ver_invitacion(
    code: str,
    user: AuthUser | None = Depends(optional_user),
) -> InvitacionPreview:
    with pool.connection() as conn:
        row = _invitante(conn, code)
        es_pro = has_active_subscription(conn, row["uid"])
        relacion = None
        if user is not None:
            relacion = (
                "propio"
                if user.id == row["uid"]
                else _relacion(_estado_relacion(conn, user.id, row["uid"]))
            )
    return InvitacionPreview(usuario=_publico(row), es_pro=es_pro, relacion=relacion)


@router.post("/invitaciones/{code}/aceptar", response_model=InvitacionAceptada)
def aceptar_invitacion(
    code: str,
    user: AuthUser = Depends(current_user),
) -> InvitacionAceptada:
    with pool.connection() as conn:
        row = _invitante(conn, code)
        if row["uid"] == user.id:
            raise HTTPException(status_code=400, detail="propio")
        # Sin límite diario: el link lo compartió el que invita, es su consentimiento.
        if _estado_relacion(conn, user.id, row["uid"])["amigos"]:
            return InvitacionAceptada(estado="ya_eran", usuario=_publico(row))
        _crear_amistad(conn, user.id, row["uid"])
    return InvitacionAceptada(estado="amigos", usuario=_publico(row))
