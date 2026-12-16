from __future__ import annotations

import re
import secrets
import string
import unicodedata

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.errors import UniqueViolation

from .auth import AuthUser, current_user
from .db import pool
from .models import (
    USERNAME_MAX,
    Me,
    SubscriptionState,
    UpdateProfileRequest,
    UserProfile,
    UsernameDisponible,
    motivo_username_invalido,
    normalizar_username,
)
from .grupos import NOVEDADES_SQL
from .subs import get_active_until

router = APIRouter()

INVITE_CODE_ALFABETO = string.ascii_letters + string.digits
INVITE_CODE_LARGO = 8
SUGERENCIAS = 3
CAMBIA_USERNAME = """
    user_profile.username_confirmado
    AND EXCLUDED.username IS NOT NULL
    AND EXCLUDED.username IS DISTINCT FROM user_profile.username
"""


def generar_invite_code() -> str:
    return "".join(
        secrets.choice(INVITE_CODE_ALFABETO) for _ in range(INVITE_CODE_LARGO)
    )


def _ascii(s: str) -> str:
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()


def base_desde_nombre(nombre: str) -> str:
    """`María José Pérez` → `maria.perez`: primera y última palabra, sin tildes."""
    palabras = re.findall(r"[a-z0-9]+", _ascii(nombre))
    if not palabras:
        return "usuario"
    base = palabras[0] if len(palabras) == 1 else f"{palabras[0]}.{palabras[-1]}"
    return base[:USERNAME_MAX].strip("._") or "usuario"


def _base_desde_input(u: str) -> str:
    """Lo que tipeó el usuario, llevado al alfabeto permitido. Base de las
    sugerencias cuando lo que pidió no está disponible."""
    s = re.sub(r"[^a-z0-9._]+", ".", _ascii(u.lstrip("@")))
    s = re.sub(r"[._]{2,}", ".", s)
    return s[:USERNAME_MAX].strip("._") or "usuario"


def candidatos(base: str, n: int = 20) -> list[str]:
    """`base` (si es válida) y después `base1`, `base2`... recortando la base
    para que el sufijo entre en los 20 caracteres."""
    out: list[str] = []
    if motivo_username_invalido(base) is None:
        out.append(base)
    i = 1
    while len(out) < n:
        suf = str(i)
        c = base[: USERNAME_MAX - len(suf)].rstrip("._") + suf
        if motivo_username_invalido(c) is None and c not in out:
            out.append(c)
        i += 1
    return out


def _tomados(conn, nombres: list[str], excepto_uid: str | None = None) -> set[str]:
    rows = conn.execute(
        "SELECT username FROM user_profile "
        "WHERE username = ANY(%s) AND uid IS DISTINCT FROM %s",
        (nombres, excepto_uid),
    ).fetchall()
    return {r["username"] for r in rows}


def generar_username(conn, nombre: str) -> str:
    cands = candidatos(base_desde_nombre(nombre))
    tomados = _tomados(conn, cands)
    libre = next((c for c in cands if c not in tomados), None)
    if libre is not None:
        return libre
    # 20 homónimos: sufijo al azar. Si choca igual, el UNIQUE lo rechaza y el
    # próximo /me lo reintenta.
    suf = str(secrets.randbelow(90000) + 10000)
    return cands[0][: USERNAME_MAX - len(suf)].rstrip("._") + suf


# Dos usuarios con el mismo nombre que entran a la vez pueden generar el mismo
# @usuario: el UNIQUE rechaza al segundo y se reintenta con el siguiente libre.
INTENTOS_GENERACION = 3


def _completar_perfil(conn, row: dict, uid: str) -> dict:
    """Generación lazy: los perfiles previos a Amigos (y los recién creados) no
    tienen @usuario ni código de invitación. Sin nombre todavía no hay de dónde
    sacar el usuario; el modal forzado de nombre lo resuelve."""
    falta_username = row["username"] is None and bool(row["nombre"])
    falta_code = row["invite_code"] is None
    if not (falta_username or falta_code):
        return row
    for _ in range(INTENTOS_GENERACION):
        try:
            # Savepoint: si choca el UNIQUE, la transacción sigue usable.
            with conn.transaction():
                generado = conn.execute(
                    """
                    UPDATE user_profile SET
                        username    = COALESCE(username, %s),
                        invite_code = COALESCE(invite_code, %s)
                    WHERE uid = %s
                    RETURNING username, invite_code
                    """,
                    (
                        generar_username(conn, row["nombre"]) if falta_username else None,
                        generar_invite_code() if falta_code else None,
                        uid,
                    ),
                ).fetchone()
        except UniqueViolation:
            continue
        return {**row, **generado}
    # Sin suerte: /me contesta igual y el próximo lo vuelve a intentar.
    return row


@router.get("/me", response_model=Me)
def me(user: AuthUser = Depends(current_user)) -> Me:
    with pool.connection() as conn:
        valid_until = get_active_until(conn, user.id)
        row = conn.execute(
            f"""
            SELECT carrera, nombre, username, username_confirmado, invite_code,
                   photo_url,
                   (SELECT COUNT(*) FROM friend_requests r WHERE r.to_uid = p.uid)
                       AS solicitudes_pendientes,
                   (SELECT COUNT(*) FROM plan_groups g
                    JOIN plan_group_members m ON m.group_id = g.id AND m.uid = p.uid
                    WHERE {NOVEDADES_SQL}) AS grupos_con_novedades
            FROM user_profile p WHERE uid = %s
            """,
            (user.id,),
        ).fetchone()
        if row is not None:
            row = _completar_perfil(conn, row, user.id)
    return Me(
        carrera=row["carrera"] if row else None,
        nombre=row["nombre"] if row else None,
        username=row["username"] if row else None,
        username_confirmado=row["username_confirmado"] if row else False,
        invite_code=row["invite_code"] if row else None,
        photo_url=row["photo_url"] if row else None,
        subscription=SubscriptionState(
            active=valid_until is not None,
            valid_until=valid_until,
        ),
        solicitudes_pendientes=row["solicitudes_pendientes"] if row else 0,
        grupos_con_novedades=row["grupos_con_novedades"] if row else 0,
    )


@router.patch("/me/profile", response_model=UserProfile)
def update_me_profile(
    body: UpdateProfileRequest,
    user: AuthUser = Depends(current_user),
) -> UserProfile:
    with pool.connection() as conn:
        if body.carrera is not None:
            exists = conn.execute(
                "SELECT 1 FROM carreras WHERE slug = %s",
                (body.carrera,),
            ).fetchone()
            if exists is None:
                raise HTTPException(status_code=400, detail="Carrera inexistente")
        # COALESCE: solo pisa los campos provistos, deja intactos los que vienen
        # en None (permite setear nombre y carrera en pasos separados). Mandar el
        # username (aunque sea el mismo que se generó) lo marca confirmado.
        # El upsert chequea el cupo con la fila bloqueada y guarda las dos
        # últimas fechas, de más reciente a más antigua.
        try:
            row = conn.execute(
                f"""
                INSERT INTO user_profile
                    (uid, carrera, nombre, username, username_confirmado, photo_url)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (uid) DO UPDATE SET
                    carrera     = COALESCE(EXCLUDED.carrera, user_profile.carrera),
                    nombre      = COALESCE(EXCLUDED.nombre, user_profile.nombre),
                    username    = COALESCE(EXCLUDED.username, user_profile.username),
                    username_confirmado =
                        user_profile.username_confirmado OR EXCLUDED.username_confirmado,
                    username_changes = CASE WHEN {CAMBIA_USERNAME}
                        THEN ARRAY_REMOVE(
                            ARRAY[clock_timestamp(), user_profile.username_changes[1]], NULL
                        )
                        ELSE user_profile.username_changes
                    END,
                    photo_url   = COALESCE(EXCLUDED.photo_url, user_profile.photo_url),
                    updated_at  = NOW()
                WHERE NOT ({CAMBIA_USERNAME})
                   OR user_profile.username_changes[2] IS NULL
                   OR user_profile.username_changes[2] <= clock_timestamp() - INTERVAL '720 hours'
                RETURNING carrera, nombre, username, username_confirmado, photo_url
                """,
                (
                    user.id,
                    body.carrera,
                    body.nombre,
                    body.username,
                    body.username is not None,
                    body.photo_url,
                ),
            ).fetchone()
        except UniqueViolation:
            # El único UNIQUE que este upsert puede pisar es el de username.
            raise HTTPException(status_code=409, detail="username_tomado")
        if row is None:
            raise HTTPException(status_code=409, detail="username_limite")
    return UserProfile(
        carrera=row["carrera"],
        nombre=row["nombre"],
        username=row["username"],
        username_confirmado=row["username_confirmado"],
        photo_url=row["photo_url"],
    )


@router.get("/usuarios/disponible", response_model=UsernameDisponible)
def username_disponible(
    u: str = Query(..., max_length=50),
    user: AuthUser = Depends(current_user),
) -> UsernameDisponible:
    pedido = normalizar_username(u)
    motivo = motivo_username_invalido(pedido)
    base = pedido if motivo is None else _base_desde_input(u)
    cands = [c for c in candidatos(base) if c != pedido]
    with pool.connection() as conn:
        # El propio username cuenta como disponible: confirmarlo es válido.
        tomados = _tomados(conn, [pedido, *cands], excepto_uid=user.id)
    if motivo is None and pedido in tomados:
        motivo = "tomado"
    if motivo is None:
        return UsernameDisponible(disponible=True)
    return UsernameDisponible(
        disponible=False,
        motivo=motivo,
        sugerencias=[c for c in cands if c not in tomados][:SUGERENCIAS],
    )
