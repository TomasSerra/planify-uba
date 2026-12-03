"""Tests del progreso del plan de estudio: lectura por carrera, upsert por
materia (pendiente = borrar, nota sólo con aprobada), tope de filas y reset."""

from __future__ import annotations

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

import api.main as main
from api.auth import AuthUser, current_user
from api.plan_estudio import (
    MAX_MATERIAS_POR_CARRERA,
    MateriaProgresoUpdate,
    get_progreso,
    put_materia,
    reset_progreso,
)

USER = AuthUser(id="uid")
CARRERA = "licenciatura-psicologia"


@pytest.fixture
def pool(monkeypatch, fake_pool):
    monkeypatch.setattr("api.plan_estudio.pool", fake_pool)
    return fake_pool


# --------------------------- MateriaProgresoUpdate ----------------------------

class TestValidacion:
    def test_nota_con_estado_no_aprobada(self):
        for estado in ("pendiente", "cursando", "regularizada"):
            with pytest.raises(ValidationError):
                MateriaProgresoUpdate(estado=estado, nota=8)

    def test_nota_fuera_de_rango(self):
        for nota in (1.99, 10.01, 11):
            with pytest.raises(ValidationError):
                MateriaProgresoUpdate(estado="aprobada", nota=nota)

    def test_nota_decimal_valida(self):
        for nota in (2, 3, 7.5, 8.33, 10):
            assert MateriaProgresoUpdate(estado="aprobada", nota=nota).nota == nota

    def test_nota_mas_de_dos_decimales(self):
        with pytest.raises(ValidationError):
            MateriaProgresoUpdate(estado="aprobada", nota=7.555)

    def test_aprobada_sin_nota_es_valida(self):
        assert MateriaProgresoUpdate(estado="aprobada").nota is None

    def test_estado_invalido(self):
        with pytest.raises(ValidationError):
            MateriaProgresoUpdate(estado="libre")

    def test_nombre_se_limpia_y_tiene_tope(self):
        assert MateriaProgresoUpdate(estado="cursando", nombre="  Electiva X ").nombre == "Electiva X"
        assert MateriaProgresoUpdate(estado="cursando", nombre="   ").nombre is None
        with pytest.raises(ValidationError):
            MateriaProgresoUpdate(estado="cursando", nombre="x" * 81)


# ---------------------------------- GET ---------------------------------------

class TestGet:
    def test_devuelve_filas_de_la_carrera(self, pool, fake_conn):
        fake_conn.on(
            "FROM plan_estudio_progreso",
            rows=[
                {"materia_id": "historia", "estado": "aprobada", "nota": 9, "nombre": None},
                {"materia_id": "electiva-1", "estado": "cursando", "nota": None, "nombre": "Arte"},
            ],
        )
        resp = get_progreso(carrera=CARRERA, user=USER)
        assert [m.materia_id for m in resp.materias] == ["historia", "electiva-1"]
        assert resp.materias[0].nota == 9
        assert resp.materias[1].nombre == "Arte"
        assert fake_conn.executed[0][1] == ("uid", CARRERA)

    def test_nota_numeric_vuelve_como_float(self, pool, fake_conn):
        from decimal import Decimal

        fake_conn.on(
            "FROM plan_estudio_progreso",
            rows=[{"materia_id": "historia", "estado": "aprobada", "nota": Decimal("7.50"), "nombre": None}],
        )
        nota = get_progreso(carrera=CARRERA, user=USER).materias[0].nota
        assert nota == 7.5 and isinstance(nota, float)

    def test_sin_progreso_vacio(self, pool, fake_conn):
        fake_conn.on("FROM plan_estudio_progreso", rows=[])
        assert get_progreso(carrera=CARRERA, user=USER).materias == []


# ---------------------------------- PUT ---------------------------------------

def _setup_upsert(fake_conn, *, carrera_existe=True, otras=0, row=None):
    fake_conn.on("FROM carreras", rows=[{"?column?": 1}] if carrera_existe else [])
    fake_conn.on("SELECT COUNT(*)", rows=[{"n": otras}])
    fake_conn.on("INSERT INTO plan_estudio_progreso", rows=[row] if row else [])


class TestPut:
    def test_upsert_con_params(self, pool, fake_conn):
        _setup_upsert(
            fake_conn,
            row={"materia_id": "historia", "estado": "aprobada", "nota": 8, "nombre": None},
        )
        resp = put_materia(
            MateriaProgresoUpdate(estado="aprobada", nota=8),
            carrera=CARRERA,
            materia_id="historia",
            user=USER,
        )
        assert resp.estado == "aprobada"
        assert resp.nota == 8
        insert = next(p for sql, p in fake_conn.executed if "INSERT INTO" in sql)
        assert insert == ("uid", CARRERA, "historia", "aprobada", 8, None)

    def test_pasar_a_cursando_manda_nota_null(self, pool, fake_conn):
        _setup_upsert(
            fake_conn,
            row={"materia_id": "historia", "estado": "cursando", "nota": None, "nombre": None},
        )
        put_materia(
            MateriaProgresoUpdate(estado="cursando"),
            carrera=CARRERA,
            materia_id="historia",
            user=USER,
        )
        insert = next(p for sql, p in fake_conn.executed if "INSERT INTO" in sql)
        assert insert[3:] == ("cursando", None, None)
        sql = next(sql for sql, _ in fake_conn.executed if "INSERT INTO" in sql)
        assert "nota       = EXCLUDED.nota" in sql

    def test_pendiente_borra(self, pool, fake_conn):
        fake_conn.on("DELETE FROM plan_estudio_progreso", rowcount=1)
        resp = put_materia(
            MateriaProgresoUpdate(estado="pendiente"),
            carrera=CARRERA,
            materia_id="historia",
            user=USER,
        )
        assert resp.estado == "pendiente"
        assert fake_conn.executed == [
            (fake_conn.executed[0][0], ("uid", CARRERA, "historia"))
        ]

    def test_carrera_inexistente_400(self, pool, fake_conn):
        _setup_upsert(fake_conn, carrera_existe=False)
        with pytest.raises(HTTPException) as exc:
            put_materia(
                MateriaProgresoUpdate(estado="cursando"),
                carrera="no-existe",
                materia_id="historia",
                user=USER,
            )
        assert exc.value.status_code == 400
        assert not any("INSERT" in sql for sql, _ in fake_conn.executed)

    def test_tope_de_filas_400(self, pool, fake_conn):
        _setup_upsert(fake_conn, otras=MAX_MATERIAS_POR_CARRERA)
        with pytest.raises(HTTPException) as exc:
            put_materia(
                MateriaProgresoUpdate(estado="cursando"),
                carrera=CARRERA,
                materia_id="historia",
                user=USER,
            )
        assert exc.value.status_code == 400
        assert not any("INSERT" in sql for sql, _ in fake_conn.executed)

    def test_bajo_el_tope_inserta(self, pool, fake_conn):
        # El COUNT excluye la materia que se está editando: actualizar una fila
        # existente con el plan lleno no debe fallar.
        _setup_upsert(
            fake_conn,
            otras=MAX_MATERIAS_POR_CARRERA - 1,
            row={"materia_id": "historia", "estado": "cursando", "nota": None, "nombre": None},
        )
        put_materia(
            MateriaProgresoUpdate(estado="cursando"),
            carrera=CARRERA,
            materia_id="historia",
            user=USER,
        )
        count = next(p for sql, p in fake_conn.executed if "COUNT(*)" in sql)
        assert count == ("uid", CARRERA, "historia")


# --------------------------------- DELETE -------------------------------------

def test_reset_borra_solo_la_carrera(pool, fake_conn):
    fake_conn.on("DELETE FROM plan_estudio_progreso", rowcount=5)
    reset_progreso(carrera=CARRERA, user=USER)
    sql, params = fake_conn.executed[0]
    assert "carrera = %s" in sql
    assert params == ("uid", CARRERA)


# ------------------------------ Path params (HTTP) ----------------------------

class TestPathParams:
    @pytest.fixture
    def client(self, pool):
        main.app.dependency_overrides[current_user] = lambda: USER
        yield TestClient(main.app, raise_server_exceptions=False)
        main.app.dependency_overrides.pop(current_user, None)

    def test_materia_id_invalido_422(self, client, fake_conn):
        res = client.put(
            f"/me/plan-estudio/{CARRERA}/Historia_De", json={"estado": "cursando"}
        )
        assert res.status_code == 422
        assert fake_conn.executed == []

    def test_carrera_invalida_422(self, client, fake_conn):
        res = client.get("/me/plan-estudio/" + "x" * 65)
        assert res.status_code == 422

    def test_sin_auth_401(self, fake_conn):
        client = TestClient(main.app, raise_server_exceptions=False)
        res = client.get(f"/me/plan-estudio/{CARRERA}")
        assert res.status_code in (401, 422)
