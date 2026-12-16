"""Tests del @usuario y del código de invitación: validación (regex, reservados,
minúsculas), generación lazy desde el nombre en /me (tildes, colisión → sufijo),
PATCH con 409 por duplicado y /usuarios/disponible con sugerencias."""

from __future__ import annotations

import re

import pytest
from fastapi import HTTPException
from psycopg.errors import UniqueViolation
from pydantic import ValidationError

from api.auth import AuthUser
from api.me import (
    INVITE_CODE_LARGO,
    base_desde_nombre,
    candidatos,
    generar_invite_code,
    generar_username,
    me,
    update_me_profile,
    username_disponible,
)
from api.models import UpdateProfileRequest, motivo_username_invalido

FOTO = "https://lh3.googleusercontent.com/a/abc=s96-c"


def _perfil(**overrides) -> dict:
    row = {
        "carrera": "licenciatura-psicologia",
        "nombre": "María Pérez",
        "username": None,
        "username_confirmado": False,
        "invite_code": None,
        "photo_url": None,
        "solicitudes_pendientes": 0,
        "grupos_con_novedades": 0,
    }
    row.update(overrides)
    return row


def _upsert_row(**overrides) -> dict:
    row = {
        "carrera": None,
        "nombre": None,
        "username": None,
        "username_confirmado": False,
        "photo_url": None,
    }
    row.update(overrides)
    return row


@pytest.fixture
def me_db(monkeypatch, fake_pool, fake_conn):
    monkeypatch.setattr("api.me.pool", fake_pool)
    monkeypatch.setattr("api.me.get_active_until", lambda conn, uid: None)
    return fake_conn


def _params(fake_conn, fragmento):
    return [p for sql, p in fake_conn.executed if fragmento in sql]


# ------------------------------- validación -----------------------------------

class TestValidacion:
    @pytest.mark.parametrize(
        "u", ["abc", "juan.perez", "juan_perez", "j2026", "a" * 20, "a.b_c.d"]
    )
    def test_validos(self, u):
        assert motivo_username_invalido(u) is None

    @pytest.mark.parametrize(
        "u",
        [
            "ab",            # corto
            "a" * 21,        # largo
            ".juan",         # empieza con punto
            "juan.",         # termina con punto
            "_juan",
            "juan_",
            "juan..perez",   # doble punto
            "juan perez",    # espacio
            "juan-perez",    # guion medio
            "JUAN",          # mayúsculas sin normalizar
            "maría",         # tilde
        ],
    )
    def test_invalidos(self, u):
        assert motivo_username_invalido(u) == "invalido"

    @pytest.mark.parametrize("u", ["admin", "planify", "soporte", "amigos"])
    def test_reservados(self, u):
        assert motivo_username_invalido(u) == "reservado"

    def test_body_normaliza_a_minusculas_y_saca_arroba(self):
        assert UpdateProfileRequest(username="  @Juan.Perez ").username == "juan.perez"

    def test_body_invalido_rechaza(self):
        with pytest.raises(ValidationError):
            UpdateProfileRequest(username="ju")

    def test_body_reservado_rechaza(self):
        with pytest.raises(ValidationError):
            UpdateProfileRequest(username="Admin")

    def test_body_solo_username_alcanza(self):
        assert UpdateProfileRequest(username="juan").carrera is None

    def test_photo_url_tiene_que_ser_https(self):
        assert UpdateProfileRequest(photo_url=FOTO).photo_url
        with pytest.raises(ValidationError):
            UpdateProfileRequest(photo_url="javascript:alert(1)")
        with pytest.raises(ValidationError):
            UpdateProfileRequest(photo_url="http://lh3.googleusercontent.com/a.jpg")

    def test_photo_url_solo_de_google(self):
        for url in (
            "https://x.com/a.jpg",
            "https://evilgoogleusercontent.com/a.jpg",
            "https://googleusercontent.com.evil.com/a.jpg",
            "https://user@evil.com/?.googleusercontent.com",
        ):
            with pytest.raises(ValidationError):
                UpdateProfileRequest(photo_url=url)


# ------------------------------- generación -----------------------------------

class TestBaseDesdeNombre:
    def test_nombre_y_apellido_sin_tildes(self):
        assert base_desde_nombre("María Pérez") == "maria.perez"

    def test_primera_y_ultima_palabra(self):
        assert base_desde_nombre("María José Núñez García") == "maria.garcia"

    def test_una_sola_palabra(self):
        assert base_desde_nombre("Lucía") == "lucia"

    def test_enie_y_simbolos(self):
        assert base_desde_nombre("  Íñigo  O'Connor ") == "inigo.connor"

    def test_recorta_a_20_sin_terminar_en_punto(self):
        base = base_desde_nombre("Maximilianoooooooo Rodríguez")
        assert len(base) <= 20
        assert not base.endswith(".")

    def test_sin_letras_cae_en_usuario(self):
        assert base_desde_nombre("¿?") == "usuario"


class TestCandidatos:
    def test_base_valida_primero_y_despues_sufijos(self):
        assert candidatos("juan", 3) == ["juan", "juan1", "juan2"]

    def test_base_corta_arranca_con_sufijo(self):
        # "lu" tiene 2 caracteres: no es válido solo.
        assert candidatos("lu", 2) == ["lu1", "lu2"]

    def test_base_reservada_arranca_con_sufijo(self):
        assert candidatos("usuario", 1) == ["usuario1"]

    def test_sufijo_entra_en_20(self):
        base = "a" * 20
        cands = candidatos(base, 12)
        assert all(len(c) <= 20 for c in cands)
        assert cands[1] == "a" * 19 + "1"
        assert cands[10] == "a" * 18 + "10"

    def test_recorte_no_deja_punto_antes_del_sufijo(self):
        # Cortar "abcdefghijklmnopqrs.t" (21, inválida sola) para el sufijo
        # dejaría "...qrs." + "1".
        cands = candidatos("abcdefghijklmnopqrs.t", 3)
        assert cands[0] == "abcdefghijklmnopqrs1"
        assert all(motivo_username_invalido(c) is None for c in cands)


class TestGenerarUsername:
    def test_libre(self, fake_conn):
        fake_conn.on("WHERE username = ANY", rows=[])
        assert generar_username(fake_conn, "María Pérez") == "maria.perez"

    def test_colision_agrega_sufijo(self, fake_conn):
        fake_conn.on(
            "WHERE username = ANY",
            rows=[{"username": "maria.perez"}, {"username": "maria.perez1"}],
        )
        assert generar_username(fake_conn, "María Pérez") == "maria.perez2"

    def test_todos_tomados_cae_en_sufijo_al_azar(self, fake_conn):
        cands = candidatos("maria.perez")
        fake_conn.on("WHERE username = ANY", rows=[{"username": c} for c in cands])
        u = generar_username(fake_conn, "María Pérez")
        assert u not in cands
        assert re.fullmatch(r"maria\.perez\d{5}", u)
        assert motivo_username_invalido(u) is None


def test_invite_code_formato():
    codes = {generar_invite_code() for _ in range(50)}
    assert len(codes) == 50
    for c in codes:
        assert len(c) == INVITE_CODE_LARGO
        assert re.fullmatch(r"[A-Za-z0-9]+", c)


# ------------------------------- GET /me lazy ---------------------------------

class TestMeLazy:
    def test_genera_username_e_invite_code(self, me_db):
        me_db.on("FROM user_profile p WHERE uid", rows=[_perfil()])
        me_db.on("WHERE username = ANY", rows=[])
        me_db.on(
            "UPDATE user_profile SET",
            rows=[{"username": "maria.perez", "invite_code": "Xy12Ab34"}],
        )
        resp = me(user=AuthUser(id="uid"))
        assert resp.username == "maria.perez"
        assert resp.invite_code == "Xy12Ab34"
        assert resp.username_confirmado is False
        (params,) = _params(me_db, "UPDATE user_profile SET")
        username, code, uid = params
        assert username == "maria.perez"
        assert len(code) == INVITE_CODE_LARGO
        assert uid == "uid"

    def test_sin_nombre_solo_genera_invite_code(self, me_db):
        me_db.on("FROM user_profile p WHERE uid", rows=[_perfil(nombre=None)])
        me_db.on(
            "UPDATE user_profile SET",
            rows=[{"username": None, "invite_code": "Xy12Ab34"}],
        )
        resp = me(user=AuthUser(id="uid"))
        assert resp.username is None
        (params,) = _params(me_db, "UPDATE user_profile SET")
        assert params[0] is None
        # No buscó colisiones: no había de dónde sacar el username.
        assert not _params(me_db, "WHERE username = ANY")

    def test_con_username_solo_genera_invite_code(self, me_db):
        me_db.on(
            "FROM user_profile p WHERE uid",
            rows=[_perfil(username="mari", username_confirmado=True)],
        )
        me_db.on(
            "UPDATE user_profile SET",
            rows=[{"username": "mari", "invite_code": "Xy12Ab34"}],
        )
        resp = me(user=AuthUser(id="uid"))
        assert resp.username == "mari"
        assert resp.username_confirmado is True
        (params,) = _params(me_db, "UPDATE user_profile SET")
        assert params[0] is None

    def test_perfil_completo_no_escribe(self, me_db):
        me_db.on(
            "FROM user_profile p WHERE uid",
            rows=[_perfil(username="mari", invite_code="Xy12Ab34", solicitudes_pendientes=3)],
        )
        resp = me(user=AuthUser(id="uid"))
        assert resp.solicitudes_pendientes == 3
        assert resp.grupos_con_novedades == 0
        assert not _params(me_db, "UPDATE")

    def test_colision_concurrente_reintenta(self, me_db):
        # Otro "María Pérez" se quedó con maria.perez entre el SELECT de
        # candidatos y el UPDATE: el UNIQUE rechaza y se prueba de nuevo.
        me_db.on("FROM user_profile p WHERE uid", rows=[_perfil()])
        me_db.on("WHERE username = ANY", rows=[], consume=True)
        me_db.on("WHERE username = ANY", rows=[{"username": "maria.perez"}])

        def _choca(sql, params):
            raise UniqueViolation()

        me_db.on("UPDATE user_profile SET", consume=True, side_effect=_choca)
        me_db.on(
            "UPDATE user_profile SET",
            rows=[{"username": "maria.perez1", "invite_code": "Xy12Ab34"}],
        )
        resp = me(user=AuthUser(id="uid"))
        assert resp.username == "maria.perez1"
        intentos = _params(me_db, "UPDATE user_profile SET")
        assert [p[0] for p in intentos] == ["maria.perez", "maria.perez1"]

    def test_si_choca_siempre_contesta_igual(self, me_db):
        me_db.on("FROM user_profile p WHERE uid", rows=[_perfil()])
        me_db.on("WHERE username = ANY", rows=[])

        def _choca(sql, params):
            raise UniqueViolation()

        me_db.on("UPDATE user_profile SET", side_effect=_choca)
        resp = me(user=AuthUser(id="uid"))
        assert resp.username is None and resp.invite_code is None
        assert len(_params(me_db, "UPDATE user_profile SET")) == 3

    def test_sin_perfil_no_genera(self, me_db):
        me_db.on("FROM user_profile p WHERE uid", rows=[])
        resp = me(user=AuthUser(id="uid"))
        assert resp.username is None
        assert resp.invite_code is None
        assert not _params(me_db, "UPDATE")


# --------------------------- PATCH /me/profile username -----------------------

class TestPatchUsername:
    def test_setea_y_confirma(self, me_db):
        me_db.on(
            "INSERT INTO user_profile",
            rows=[_upsert_row(username="juan.p", username_confirmado=True)],
        )
        resp = update_me_profile(
            UpdateProfileRequest(username="Juan.P"), user=AuthUser(id="uid")
        )
        assert resp.username == "juan.p"
        assert resp.username_confirmado is True
        (params,) = _params(me_db, "INSERT INTO user_profile")
        assert params == ("uid", None, None, "juan.p", True, None)

    def test_sin_username_no_confirma(self, me_db):
        me_db.on("INSERT INTO user_profile", rows=[_upsert_row(photo_url=FOTO)])
        update_me_profile(
            UpdateProfileRequest(photo_url=FOTO), user=AuthUser(id="uid")
        )
        (params,) = _params(me_db, "INSERT INTO user_profile")
        assert params == ("uid", None, None, None, False, FOTO)

    def test_tomado_409(self, me_db):
        def choca(sql, params):
            raise UniqueViolation()

        me_db.on("INSERT INTO user_profile", side_effect=choca)
        with pytest.raises(HTTPException) as exc:
            update_me_profile(
                UpdateProfileRequest(username="juan.p"), user=AuthUser(id="uid")
            )
        assert exc.value.status_code == 409
        assert exc.value.detail == "username_tomado"

    def test_limite_409(self, me_db):
        me_db.on("INSERT INTO user_profile", rows=[])
        with pytest.raises(HTTPException) as exc:
            update_me_profile(
                UpdateProfileRequest(username="juan.p"), user=AuthUser(id="uid")
            )
        assert exc.value.status_code == 409
        assert exc.value.detail == "username_limite"


# --------------------------- GET /usuarios/disponible -------------------------

class TestDisponible:
    def test_libre(self, me_db):
        me_db.on("WHERE username = ANY", rows=[])
        resp = username_disponible(u="Juan.P", user=AuthUser(id="uid"))
        assert resp.disponible is True
        assert resp.motivo is None
        assert resp.sugerencias == []

    def test_excluye_el_propio(self, me_db):
        # El propio username cuenta como libre: la query lo excluye por uid.
        me_db.on("WHERE username = ANY", rows=[])
        username_disponible(u="mari", user=AuthUser(id="uid"))
        (params,) = _params(me_db, "WHERE username = ANY")
        assert "uid IS DISTINCT FROM" in next(
            sql for sql, _ in me_db.executed if "ANY" in sql
        )
        assert params[1] == "uid"

    def test_tomado_con_3_sugerencias_libres(self, me_db):
        me_db.on(
            "WHERE username = ANY",
            rows=[{"username": "juan.p"}, {"username": "juan.p1"}],
        )
        resp = username_disponible(u="juan.p", user=AuthUser(id="uid"))
        assert resp.disponible is False
        assert resp.motivo == "tomado"
        assert resp.sugerencias == ["juan.p2", "juan.p3", "juan.p4"]

    def test_invalido_sugiere_desde_lo_tipeado(self, me_db):
        me_db.on("WHERE username = ANY", rows=[])
        resp = username_disponible(u="Juan Pérez", user=AuthUser(id="uid"))
        assert resp.disponible is False
        assert resp.motivo == "invalido"
        assert resp.sugerencias == ["juan.perez", "juan.perez1", "juan.perez2"]

    def test_reservado(self, me_db):
        me_db.on("WHERE username = ANY", rows=[])
        resp = username_disponible(u="admin", user=AuthUser(id="uid"))
        assert resp.disponible is False
        assert resp.motivo == "reservado"
        assert resp.sugerencias == ["admin1", "admin2", "admin3"]

    def test_sugerencias_son_validas(self, me_db):
        me_db.on("WHERE username = ANY", rows=[])
        resp = username_disponible(u="__..x", user=AuthUser(id="uid"))
        assert resp.sugerencias
        assert all(motivo_username_invalido(s) is None for s in resp.sugerencias)

