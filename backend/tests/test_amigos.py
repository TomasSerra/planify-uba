"""Tests de amigos: solicitudes (enviar, aceptar, rechazar, cancelar), mutua →
amistad, a uno mismo → 400, límite diario, eliminar, listado, búsqueda (excluye
al propio, `relacion`), invitaciones por link (válida, propia, inválida,
idempotente) y aislamiento entre usuarios.

`FakeConn` no ejecuta SQL: lo que vive en el WHERE (a quién afecta cada DELETE)
se verifica afirmando el predicado y los parámetros."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from api.amigos import (
    SOLICITUDES_POR_DIA,
    aceptar_invitacion,
    aceptar_solicitud,
    borrar_solicitud,
    buscar_usuarios,
    eliminar_amigo,
    enviar_solicitud,
    listar_amigos,
    ver_invitacion,
)
from api.auth import AuthUser
from api.models import SolicitudCreate

YO = AuthUser(id="uid-yo")


@pytest.fixture
def db(monkeypatch, fake_pool, fake_conn):
    monkeypatch.setattr("api.amigos.pool", fake_pool)
    fake_conn.on("pg_advisory_xact_lock", rows=[{}])
    return fake_conn


def _estado(**overrides) -> dict:
    row = {
        "existe": True,
        "amigos": False,
        "enviada": False,
        "recibida": False,
        "enviadas_hoy": 0,
    }
    row.update(overrides)
    return row


def _usuario(uid="uid-otro", **overrides) -> dict:
    row = {
        "uid": uid,
        "nombre": "Juli Gómez",
        "username": "juli.gomez",
        "carrera": "licenciatura-psicologia",
        "photo_url": None,
    }
    row.update(overrides)
    return row


def _sqls(conn, fragmento):
    return [(sql, p) for sql, p in conn.executed if fragmento in sql]


def _crea_amistad(conn) -> bool:
    return bool(_sqls(conn, "INSERT INTO friendships"))


# ------------------------------ POST /amigos/solicitudes ----------------------

class TestEnviarSolicitud:
    def test_a_uno_mismo_400_sin_tocar_db(self, db):
        with pytest.raises(HTTPException) as exc:
            enviar_solicitud(SolicitudCreate(uid=YO.id), user=YO)
        assert exc.value.status_code == 400
        assert exc.value.detail == "propio"
        assert db.executed == []

    def test_usuario_inexistente_404(self, db):
        db.on("AS enviadas_hoy", rows=[_estado(existe=False)])
        with pytest.raises(HTTPException) as exc:
            enviar_solicitud(SolicitudCreate(uid="fantasma"), user=YO)
        assert exc.value.status_code == 404

    def test_envia(self, db):
        db.on("AS enviadas_hoy", rows=[_estado()])
        db.on("INSERT INTO friend_requests", rows=[])
        resp = enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO)
        assert resp.estado == "enviada"
        ((_, params),) = _sqls(db, "INSERT INTO friend_requests")
        assert params == (YO.id, "uid-otro")
        assert not _crea_amistad(db)

    def test_mutua_crea_amistad(self, db):
        db.on("AS enviadas_hoy", rows=[_estado(recibida=True)])
        db.on("INSERT INTO friendships", rows=[])
        resp = enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO)
        assert resp.estado == "amigos"
        ((sql, params),) = _sqls(db, "INSERT INTO friendships")
        # Borra las solicitudes en las dos direcciones y ordena el par en SQL.
        assert "DELETE FROM friend_requests" in sql
        assert "LEAST(%(x)s, %(y)s)" in sql
        assert params == {"x": YO.id, "y": "uid-otro"}
        assert not _sqls(db, "INSERT INTO friend_requests")

    def test_ya_eran_amigos_no_escribe(self, db):
        db.on("AS enviadas_hoy", rows=[_estado(amigos=True)])
        resp = enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO)
        assert resp.estado == "ya_eran"
        assert not _sqls(db, "INSERT")

    def test_ya_enviada_es_idempotente(self, db):
        # Aunque esté en el límite: reenviar la misma no cuenta como otra.
        db.on(
            "AS enviadas_hoy",
            rows=[_estado(enviada=True, enviadas_hoy=SOLICITUDES_POR_DIA)],
        )
        resp = enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO)
        assert resp.estado == "enviada"
        assert not _sqls(db, "INSERT")

    def test_limite_diario_429(self, db):
        db.on("AS enviadas_hoy", rows=[_estado(enviadas_hoy=SOLICITUDES_POR_DIA)])
        with pytest.raises(HTTPException) as exc:
            enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO)
        assert exc.value.status_code == 429
        assert exc.value.detail == "limite_diario"
        assert not _sqls(db, "INSERT")

    def test_justo_debajo_del_limite_envia(self, db):
        db.on("AS enviadas_hoy", rows=[_estado(enviadas_hoy=SOLICITUDES_POR_DIA - 1)])
        db.on("INSERT INTO friend_requests", rows=[])
        assert enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO).estado == "enviada"

    def test_mutua_no_mira_el_limite(self, db):
        db.on(
            "AS enviadas_hoy",
            rows=[_estado(recibida=True, enviadas_hoy=SOLICITUDES_POR_DIA)],
        )
        db.on("INSERT INTO friendships", rows=[])
        assert enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO).estado == "amigos"

    def test_limite_cuenta_las_del_ultimo_dia(self, db):
        db.on("AS enviadas_hoy", rows=[_estado()])
        db.on("INSERT INTO friend_requests", rows=[])
        enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO)
        ((sql, params),) = _sqls(db, "AS enviadas_hoy")
        assert "created_at > NOW() - INTERVAL '1 day'" in sql
        assert params == {"yo": YO.id, "otro": "uid-otro"}

    def test_lockea_el_par_antes_de_leer_la_relacion(self, db):
        # Dos solicitudes cruzadas simultáneas: la segunda espera el lock y ve
        # la primera como `recibida`. El par va ordenado en SQL, así los dos
        # lados piden el mismo lock.
        db.on("AS enviadas_hoy", rows=[_estado()])
        db.on("INSERT INTO friend_requests", rows=[])
        enviar_solicitud(SolicitudCreate(uid="uid-otro"), user=YO)
        sql, params = db.executed[0]
        assert "pg_advisory_xact_lock" in sql
        assert "LEAST(%(x)s, %(y)s)" in sql and "GREATEST(%(x)s, %(y)s)" in sql
        assert params == {"x": YO.id, "y": "uid-otro"}
        assert "AS enviadas_hoy" in db.executed[1][0]


# ---------------------- aceptar / rechazar / cancelar / eliminar --------------

class TestAceptarSolicitud:
    def test_acepta(self, db):
        db.on("DELETE FROM friend_requests WHERE from_uid", rows=[{"?column?": 1}])
        db.on("INSERT INTO friendships", rows=[])
        resp = aceptar_solicitud("uid-otro", user=YO)
        assert resp.estado == "amigos"
        assert _crea_amistad(db)

    def test_solo_las_dirigidas_a_mi(self, db):
        db.on("DELETE FROM friend_requests WHERE from_uid", rows=[{"?column?": 1}])
        db.on("INSERT INTO friendships", rows=[])
        aceptar_solicitud("uid-otro", user=YO)
        ((sql, params),) = _sqls(db, "DELETE FROM friend_requests WHERE from_uid")
        assert "from_uid = %s AND to_uid = %s" in sql
        assert params == ("uid-otro", YO.id)

    def test_sin_solicitud_404_y_no_crea_amistad(self, db):
        # Incluye el caso de querer aceptar una que mandé yo.
        db.on("DELETE FROM friend_requests WHERE from_uid", rows=[])
        with pytest.raises(HTTPException) as exc:
            aceptar_solicitud("uid-otro", user=YO)
        assert exc.value.status_code == 404
        assert not _crea_amistad(db)


class TestBorrarSolicitud:
    def test_rechaza_o_cancela_en_ambas_direcciones_conmigo(self, db):
        db.on("DELETE FROM friend_requests", rows=[])
        assert borrar_solicitud("uid-otro", user=YO) == {"ok": True}
        ((sql, params),) = _sqls(db, "DELETE FROM friend_requests")
        assert "from_uid = %(yo)s AND to_uid = %(otro)s" in sql
        assert "from_uid = %(otro)s AND to_uid = %(yo)s" in sql
        assert params == {"yo": YO.id, "otro": "uid-otro"}


class TestEliminarAmigo:
    def test_borra_el_par(self, db):
        db.on("DELETE FROM friendships", rows=[])
        assert eliminar_amigo("uid-otro", user=YO) == {"ok": True}
        ((sql, params),) = _sqls(db, "DELETE FROM friendships")
        assert "uid_a = LEAST(%(yo)s, %(otro)s)" in sql
        assert params == {"yo": YO.id, "otro": "uid-otro"}


# --------------------------------- GET /amigos --------------------------------

class TestListarAmigos:
    def test_agrupa_y_ordena_amigos_por_nombre(self, db):
        db.on(
            "WITH rel AS",
            rows=[
                {"tipo": "amigo", **_usuario("a", nombre="zoe")},
                {"tipo": "recibida", **_usuario("r1")},
                {"tipo": "amigo", **_usuario("b", nombre="Ana")},
                {"tipo": "enviada", **_usuario("e1")},
                {"tipo": "recibida", **_usuario("r2")},
            ],
        )
        resp = listar_amigos(user=YO)
        assert [u.uid for u in resp.amigos] == ["b", "a"]
        assert [u.uid for u in resp.recibidas] == ["r1", "r2"]
        assert [u.uid for u in resp.enviadas] == ["e1"]

    def test_vacio(self, db):
        db.on("WITH rel AS", rows=[])
        resp = listar_amigos(user=YO)
        assert resp.amigos == resp.recibidas == resp.enviadas == []

    def test_solo_lo_mio(self, db):
        db.on("WITH rel AS", rows=[])
        listar_amigos(user=YO)
        ((sql, params),) = _sqls(db, "WITH rel AS")
        assert "WHERE uid_a = %(yo)s OR uid_b = %(yo)s" in sql
        assert "WHERE to_uid = %(yo)s" in sql
        assert "WHERE from_uid = %(yo)s" in sql
        assert params == {"yo": YO.id}

    def test_sin_perfil_sale_con_campos_null(self, db):
        db.on(
            "WITH rel AS",
            rows=[{"tipo": "amigo", **_usuario("x", nombre=None, username=None)}],
        )
        (u,) = listar_amigos(user=YO).amigos
        assert u.uid == "x" and u.nombre is None


# --------------------------- GET /usuarios/buscar -----------------------------

class TestBuscar:
    def test_corta_422(self, db):
        with pytest.raises(HTTPException) as exc:
            buscar_usuarios(q=" @j ", user=YO)
        assert exc.value.status_code == 422
        assert db.executed == []

    def test_devuelve_relacion(self, db):
        db.on(
            "FROM user_profile p",
            rows=[
                {**_usuario("a"), "relacion": "amigos"},
                {**_usuario("b"), "relacion": "enviada"},
                {**_usuario("c"), "relacion": "recibida"},
                {**_usuario("d"), "relacion": "ninguna"},
            ],
        )
        resp = buscar_usuarios(q="juli", user=YO)
        assert [(u.uid, u.relacion) for u in resp] == [
            ("a", "amigos"), ("b", "enviada"), ("c", "recibida"), ("d", "ninguna"),
        ]

    def test_excluye_al_propio_y_arma_patrones(self, db):
        db.on("FROM user_profile p", rows=[])
        buscar_usuarios(q=" @Juli ", user=YO)
        ((sql, params),) = _sqls(db, "FROM user_profile p")
        assert "p.uid <> %(yo)s" in sql
        assert "p.username LIKE %(prefijo)s" in sql
        assert "p.nombre ILIKE %(sub)s" in sql
        assert params["yo"] == YO.id
        assert params["prefijo"] == "juli%"
        assert params["sub"] == "%juli%"
        assert params["limite"] == 20

    def test_solo_usuarios_que_confirmaron_su_username(self, db):
        # /me le genera un @usuario a todos: tenerlo no alcanza para aparecer.
        db.on("FROM user_profile p", rows=[])
        buscar_usuarios(q="juli", user=YO)
        ((sql, _),) = _sqls(db, "FROM user_profile p")
        assert "AND p.username_confirmado" in sql

    def test_escapa_comodines_de_like(self, db):
        # `_` es válido en un username pero comodín en LIKE.
        db.on("FROM user_profile p", rows=[])
        buscar_usuarios(q="ju_l%", user=YO)
        ((_, params),) = _sqls(db, "FROM user_profile p")
        assert params["prefijo"] == "ju\\_l\\%%"


# ---------------------------------- invitaciones ------------------------------

class TestVerInvitacion:
    def test_invalida_404(self, db):
        db.on("WHERE invite_code", rows=[])
        with pytest.raises(HTTPException) as exc:
            ver_invitacion("nope", user=None)
        assert exc.value.status_code == 404
        assert exc.value.detail == "invalido"

    def test_anonimo_ve_preview_y_es_pro(self, db, monkeypatch):
        db.on("WHERE invite_code", rows=[_usuario()])
        monkeypatch.setattr("api.amigos.has_active_subscription", lambda conn, uid: True)
        resp = ver_invitacion("Ab3dE6gH", user=None)
        assert resp.usuario.username == "juli.gomez"
        assert resp.es_pro is True
        assert resp.relacion is None

    def test_es_pro_mira_al_que_invita(self, db, monkeypatch):
        db.on("WHERE invite_code", rows=[_usuario()])
        consultados = []

        def fake_sub(conn, uid):
            consultados.append(uid)
            return False

        monkeypatch.setattr("api.amigos.has_active_subscription", fake_sub)
        assert ver_invitacion("Ab3dE6gH", user=None).es_pro is False
        assert consultados == ["uid-otro"]

    def test_propio(self, db, monkeypatch):
        db.on("WHERE invite_code", rows=[_usuario(YO.id)])
        monkeypatch.setattr("api.amigos.has_active_subscription", lambda conn, uid: False)
        assert ver_invitacion("Ab3dE6gH", user=YO).relacion == "propio"

    @pytest.mark.parametrize(
        "estado, relacion",
        [
            (_estado(amigos=True), "amigos"),
            (_estado(enviada=True), "enviada"),
            (_estado(recibida=True), "recibida"),
            (_estado(), "ninguna"),
        ],
    )
    def test_relacion_con_sesion(self, db, monkeypatch, estado, relacion):
        db.on("WHERE invite_code", rows=[_usuario()])
        db.on("AS enviadas_hoy", rows=[estado])
        monkeypatch.setattr("api.amigos.has_active_subscription", lambda conn, uid: False)
        resp = ver_invitacion("Ab3dE6gH", user=YO)
        assert resp.es_pro is False
        assert resp.relacion == relacion


class TestAceptarInvitacion:
    def test_invalida_404(self, db):
        db.on("WHERE invite_code", rows=[])
        with pytest.raises(HTTPException) as exc:
            aceptar_invitacion("nope", user=YO)
        assert exc.value.status_code == 404
        assert not _crea_amistad(db)

    def test_propia_400(self, db):
        db.on("WHERE invite_code", rows=[_usuario(YO.id)])
        with pytest.raises(HTTPException) as exc:
            aceptar_invitacion("Ab3dE6gH", user=YO)
        assert exc.value.status_code == 400
        assert exc.value.detail == "propio"
        assert not _crea_amistad(db)

    def test_hace_amigos_al_instante(self, db):
        db.on("WHERE invite_code", rows=[_usuario()])
        db.on("AS enviadas_hoy", rows=[_estado()])
        db.on("INSERT INTO friendships", rows=[])
        resp = aceptar_invitacion("Ab3dE6gH", user=YO)
        assert resp.estado == "amigos"
        assert resp.usuario.uid == "uid-otro"
        ((_, params),) = _sqls(db, "INSERT INTO friendships")
        assert params == {"x": YO.id, "y": "uid-otro"}

    def test_pisa_solicitudes_pendientes(self, db):
        # Si había una solicitud en cualquier dirección, la amistad la limpia.
        db.on("WHERE invite_code", rows=[_usuario()])
        db.on("AS enviadas_hoy", rows=[_estado(enviada=True, enviadas_hoy=99)])
        db.on("INSERT INTO friendships", rows=[])
        assert aceptar_invitacion("Ab3dE6gH", user=YO).estado == "amigos"
        ((sql, _),) = _sqls(db, "INSERT INTO friendships")
        assert "DELETE FROM friend_requests" in sql

    def test_idempotente_si_ya_eran(self, db):
        db.on("WHERE invite_code", rows=[_usuario()])
        db.on("AS enviadas_hoy", rows=[_estado(amigos=True)])
        resp = aceptar_invitacion("Ab3dE6gH", user=YO)
        assert resp.estado == "ya_eran"
        assert not _crea_amistad(db)
