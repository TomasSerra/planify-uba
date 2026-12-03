from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Path
from pydantic import BaseModel, Field, field_validator, model_validator

from .auth import AuthUser, current_user
from .db import pool

router = APIRouter()

SLUG_PATTERN = r"^[a-z0-9-]{1,64}$"
NOMBRE_MAX = 80
# Tope contra abuso: el plan más grande tiene ~40 materias.
MAX_MATERIAS_POR_CARRERA = 200
NOTA_MIN = 2
NOTA_MAX = 10

Estado = Literal["pendiente", "cursando", "regularizada", "aprobada"]


class MateriaProgreso(BaseModel):
    materia_id: str
    estado: Estado
    # NUMERIC en la DB: psycopg la devuelve como Decimal y pydantic la pasa a float.
    nota: float | None = None
    nombre: str | None = None


class PlanProgreso(BaseModel):
    materias: list[MateriaProgreso]


class MateriaProgresoUpdate(BaseModel):
    estado: Estado
    nota: float | None = Field(default=None, ge=NOTA_MIN, le=NOTA_MAX)
    nombre: str | None = Field(default=None, max_length=NOMBRE_MAX)

    @field_validator("nombre")
    @classmethod
    def _clean_nombre(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return v.strip() or None

    @field_validator("nota")
    @classmethod
    def _nota_dos_decimales(cls, v: float | None) -> float | None:
        if v is not None and round(v, 2) != v:
            raise ValueError("La nota admite hasta 2 decimales")
        return v

    @model_validator(mode="after")
    def _nota_solo_aprobada(self) -> "MateriaProgresoUpdate":
        if self.nota is not None and self.estado != "aprobada":
            raise ValueError("Sólo una materia aprobada puede tener nota")
        return self


@router.get("/{carrera}", response_model=PlanProgreso)
def get_progreso(
    carrera: str = Path(pattern=SLUG_PATTERN),
    user: AuthUser = Depends(current_user),
) -> PlanProgreso:
    with pool.connection() as conn:
        rows = conn.execute(
            "SELECT materia_id, estado, nota, nombre FROM plan_estudio_progreso "
            "WHERE uid = %s AND carrera = %s",
            (user.id, carrera),
        ).fetchall()
    return PlanProgreso(materias=[MateriaProgreso(**r) for r in rows])


@router.put("/{carrera}/{materia_id}", response_model=MateriaProgreso)
def put_materia(
    body: MateriaProgresoUpdate,
    carrera: str = Path(pattern=SLUG_PATTERN),
    materia_id: str = Path(pattern=SLUG_PATTERN),
    user: AuthUser = Depends(current_user),
) -> MateriaProgreso:
    with pool.connection() as conn:
        if body.estado == "pendiente":
            conn.execute(
                "DELETE FROM plan_estudio_progreso "
                "WHERE uid = %s AND carrera = %s AND materia_id = %s",
                (user.id, carrera, materia_id),
            )
            return MateriaProgreso(materia_id=materia_id, estado="pendiente")

        exists = conn.execute(
            "SELECT 1 FROM carreras WHERE slug = %s", (carrera,)
        ).fetchone()
        if exists is None:
            raise HTTPException(status_code=400, detail="Carrera inexistente")

        otras = conn.execute(
            "SELECT COUNT(*) AS n FROM plan_estudio_progreso "
            "WHERE uid = %s AND carrera = %s AND materia_id <> %s",
            (user.id, carrera, materia_id),
        ).fetchone()
        if otras["n"] >= MAX_MATERIAS_POR_CARRERA:
            raise HTTPException(status_code=400, detail="Demasiadas materias")

        # Se pisa la fila completa: el FE manda siempre el estado entero, así que
        # pasar de aprobada a cursando limpia la nota sin lógica extra.
        row = conn.execute(
            """
            INSERT INTO plan_estudio_progreso (uid, carrera, materia_id, estado, nota, nombre)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (uid, carrera, materia_id) DO UPDATE SET
                estado     = EXCLUDED.estado,
                nota       = EXCLUDED.nota,
                nombre     = EXCLUDED.nombre,
                updated_at = NOW()
            RETURNING materia_id, estado, nota, nombre
            """,
            (user.id, carrera, materia_id, body.estado, body.nota, body.nombre),
        ).fetchone()
    return MateriaProgreso(**row)


@router.delete("/{carrera}")
def reset_progreso(
    carrera: str = Path(pattern=SLUG_PATTERN),
    user: AuthUser = Depends(current_user),
) -> dict:
    with pool.connection() as conn:
        conn.execute(
            "DELETE FROM plan_estudio_progreso WHERE uid = %s AND carrera = %s",
            (user.id, carrera),
        )
    return {"ok": True}
