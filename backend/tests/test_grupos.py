"""Tests de grupos: crear (anónimo/free/Pro), integrantes (sólo amigos, máx. 6,
sumar sólo siendo Pro), membresía (404 a extraños), salir (transferir admin,
borrar al quedar vacío), eliminar (sólo el admin), solo lectura sin Pro, materias en común (carrera,
oferta, propias, límite de 10), `mi-estado` (filtros Pro de un free, anuales,
conflictos) y armado del request de generación.

`FakeConn` no ejecuta SQL: se afirman las sentencias y sus parámetros."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import api.grupos as grupos
from api.auth import AuthUser
from api.grupos import (
    GrupoCreate,
    GrupoUpdate,
    MateriaAdd,
    MiembrosAdd,
    crear_grupo,
    eliminar_grupo,
    generar_planes_grupo,
    unirse_por_link,
    ver_invitacion_grupo,
    guardar_mi_estado,
    listar_grupos,
    renombrar_grupo,
    sacar_materia,
    sacar_miembro,
    sumar_materia,
    sumar_miembros,
    ver_grupo,
)
from api.planes import EstadoMiembro, GrupoPlanResponse

YO = AuthUser(id="uid-yo")
CARRERA = "licenciatura-psicologia"
T0 = datetime(2026, 12, 1, tzinfo=timezone.utc)
GID = UUID("6f1c2a9e-0000-4000-8000-000000000001")
GID2 = UUID("6f1c2a9e-0000-4000-8000-000000000002")


@pytest.fixture
def db(monkeypatch, fake_pool, fake_conn):
    monkeypatch.setattr("api.grupos.pool", fake_pool)
    return fake_conn


def _miembro(uid, *, es_pro=False, estado=None, joined=0) -> dict:
    return {
        "uid": uid,
        "estado": estado or {},
        "estado_updated_at": None,
        "joined_at": T0.replace(minute=joined),
        "nombre": uid.title(),
        "username": uid.replace("uid-", ""),
        "carrera": CARRERA,
        "photo_url": None,
        "es_pro": es_pro,
    }


def _materia(codigo, *, con_oferta=True, anual=False, added_by="uid-yo") -> dict:
    return {
        "codigo": codigo,
        "nombre": f"Materia {codigo}",
        "anual": anual,
        "added_by": added_by,
        "con_oferta": con_oferta,
    }


def _json(row: dict) -> dict:
    """Como los devuelve `json_agg`: timestamps en texto."""
    return {k: v.isoformat() if isinstance(v, datetime) else v for k, v in row.items()}


CODE = "GrupoCode1"


def _grupo(
    db, *, miembros, materias=(), votados=(), admin="uid-yo", gid=GID, invite_code=CODE
):
    db.on("from plan_groups where id = %s for no key update", rows=[{"?column?": 1}])
    db.on(
        "as votados from plan_groups g where g.id",
        rows=[{
            "id": gid,
            "nombre": None,
            "carrera": CARRERA,
            "created_by": admin,
            "invite_code": invite_code,
            "miembros": [_json(m) for m in miembros],
            "materias": [_json(m) for m in materias],
            "votados": [_json(v) for v in votados],
        }],
    )
    db.on("delete from plan_group_votos", rowcount=0)
    db.on("delete from plan_group_planes", rowcount=0)


def _pro(db, activo: bool):
    db.on("from subscriptions where clerk_user_id", rows=[{"?column?": 1}] if activo else [])


def _sqls(conn, fragmento):
    return [(sql, p) for sql, p in conn.executed if fragmento in sql]


def _status(exc) -> tuple[int, str]:
    return exc.value.status_code, exc.value.detail


# ------------------------------ POST /grupos ---------------------------------

class TestCrear:
    def test_free_403(self, db):
        _pro(db, False)
        with pytest.raises(HTTPException) as exc:
            crear_grupo(GrupoCreate(miembros=["uid-a"]), user=YO)
        assert _status(exc) == (403, "pro_requerido")
        assert not _sqls(db, "INSERT")

    def test_sin_carrera_400(self, db):
        _pro(db, True)
        db.on("select carrera from user_profile", rows=[{"carrera": None}])
        with pytest.raises(HTTPException) as exc:
            crear_grupo(GrupoCreate(miembros=["uid-a"]), user=YO)
        assert _status(exc) == (400, "sin_carrera")

    @pytest.mark.parametrize("miembros", [[], ["uid-yo"]])
    def test_sin_amigos_400(self, db, miembros):
        _pro(db, True)
        with pytest.raises(HTTPException) as exc:
            crear_grupo(GrupoCreate(miembros=miembros), user=YO)
        assert _status(exc) == (400, "sin_integrantes")
        assert not _sqls(db, "INSERT")

    def test_integrantes_tienen_que_ser_amigos(self, db):
        _pro(db, True)
        db.on("select carrera from user_profile", rows=[{"carrera": CARRERA}])
        db.on("from friendships", rows=[{"uid": "uid-a"}])
        with pytest.raises(HTTPException) as exc:
            crear_grupo(GrupoCreate(miembros=["uid-a", "uid-b"]), user=YO)
        assert _status(exc) == (400, "no_amigos")
        assert not _sqls(db, "INSERT")

    def test_maximo_6_integrantes(self):
        with pytest.raises(ValidationError):
            GrupoCreate(miembros=[f"uid-{i}" for i in range(6)])

    def test_pro_crea_con_carrera_propia_y_sin_repetidos(self, db):
        _pro(db, True)
        db.on("select carrera from user_profile", rows=[{"carrera": CARRERA}])
        db.on("from friendships", rows=[{"uid": "uid-a"}, {"uid": "uid-b"}])
        db.on("insert into plan_groups", rows=[{"id": GID}])
        db.on("insert into plan_group_members", rowcount=1)
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a"), _miembro("uid-b")])

        resp = crear_grupo(
            GrupoCreate(nombre="  Los de 2do  ", miembros=["uid-a", "uid-yo", "uid-b", "uid-a"]),
            user=YO,
        )

        (_, params), = _sqls(db, "INSERT INTO plan_groups")
        assert params == ("Los de 2do", CARRERA, "uid-yo")
        yo_insert, otros_insert = _sqls(db, "INSERT INTO plan_group_members")
        assert "last_seen_at" in yo_insert[0] and yo_insert[1] == (GID, "uid-yo")
        assert otros_insert[1] == (GID, ["uid-a", "uid-b"])
        assert resp.soy_admin and not resp.solo_lectura
        assert [m.usuario.uid for m in resp.miembros] == ["uid-yo", "uid-a", "uid-b"]


# ------------------------------ GET /grupos ----------------------------------

class TestListar:
    def test_resumen_con_novedades_y_solo_lectura(self, db):
        db.on(
            "from plan_groups g join plan_group_members m",
            rows=[
                {"id": GID2, "nombre": "B", "carrera": CARRERA, "created_by": "uid-a",
                 "updated_at": T0, "n_materias": 3, "novedades": True, "hay_pro": False, "elegido": False},
                {"id": GID, "nombre": None, "carrera": CARRERA, "created_by": "uid-yo",
                 "updated_at": T0, "n_materias": 0, "novedades": False, "hay_pro": True, "elegido": True},
            ],
        )
        db.on(
            "where m.group_id = any",
            rows=[
                {"group_id": GID, **{k: v for k, v in _miembro("uid-yo").items()}},
                {"group_id": GID2, **{k: v for k, v in _miembro("uid-a").items()}},
                {"group_id": GID2, **{k: v for k, v in _miembro("uid-yo").items()}},
            ],
        )
        r = listar_grupos(user=YO)
        assert [g.id for g in r] == [GID2, GID]
        assert r[0].novedades and r[0].solo_lectura and not r[0].soy_admin
        assert [u.uid for u in r[0].miembros] == ["uid-a", "uid-yo"]
        assert r[1].soy_admin and not r[1].solo_lectura
        assert r[1].elegido and not r[0].elegido

    def test_sin_grupos_no_busca_integrantes(self, db):
        db.on("from plan_groups g join plan_group_members m", rows=[])
        assert listar_grupos(user=YO) == []
        assert len(db.executed) == 1


# ------------------------------ GET /grupos/{id} -----------------------------

class TestVer:
    def test_extrano_404_sin_marcar_visto(self, db):
        _grupo(db, miembros=[_miembro("uid-a", es_pro=True)], admin="uid-a")
        with pytest.raises(HTTPException) as exc:
            ver_grupo(GID, user=YO)
        assert _status(exc) == (404, "grupo_no_encontrado")
        assert not _sqls(db, "last_seen_at = NOW()")

    def test_inexistente_404(self, db):
        db.on("as votados from plan_groups g where g.id", rows=[])
        with pytest.raises(HTTPException) as exc:
            ver_grupo(9, user=YO)
        assert exc.value.status_code == 404

    def test_integrante_marca_visto(self, db):
        _grupo(
            db,
            miembros=[_miembro("uid-yo"), _miembro("uid-a", es_pro=True)],
            materias=[_materia(600)],
            admin="uid-a",
        )
        db.on("update plan_group_members set last_seen_at", rowcount=1)
        r = ver_grupo(GID, user=YO)
        (_, params), = _sqls(db, "last_seen_at = NOW()")
        assert params == (GID, "uid-yo")
        assert not r.soy_admin and not r.solo_lectura
        assert r.materias[0].codigo == 600


# ------------------------------ Solo lectura ---------------------------------

class TestSoloLectura:
    @pytest.fixture
    def sin_pro(self, db):
        _grupo(db, miembros=[_miembro("uid-yo"), _miembro("uid-a")], materias=[_materia(600)])
        return db

    @pytest.mark.parametrize(
        "llamada",
        [
            lambda: renombrar_grupo(GID, GrupoUpdate(nombre="x"), user=YO),
            lambda: sumar_materia(GID, MateriaAdd(codigo=700), user=YO),
            lambda: sacar_materia(GID, 600, user=YO),
            lambda: guardar_mi_estado(GID, EstadoMiembro(), user=YO),
            lambda: generar_planes_grupo(GID, user=YO),
            lambda: sacar_miembro(GID, "uid-a", user=YO),
        ],
    )
    def test_escrituras_403(self, sin_pro, llamada):
        with pytest.raises(HTTPException) as exc:
            llamada()
        assert _status(exc) == (403, "solo_lectura")
        assert not _sqls(sin_pro, "INSERT") and not _sqls(sin_pro, "DELETE")

    def test_salir_se_puede_igual(self, sin_pro):
        sin_pro.on("delete from plan_group_members", rowcount=1)
        sin_pro.on("update plan_groups", rowcount=1)
        assert sacar_miembro(GID, "uid-yo", user=YO).grupo_borrado is False


# ------------------------------ Integrantes ----------------------------------

class TestSumarMiembros:
    def test_free_403(self, db):
        _grupo(db, miembros=[_miembro("uid-yo"), _miembro("uid-a", es_pro=True)], admin="uid-a")
        with pytest.raises(HTTPException) as exc:
            sumar_miembros(GID, MiembrosAdd(uids=["uid-b"]), user=YO)
        assert _status(exc) == (403, "pro_requerido")

    def test_tope_6(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)] + [_miembro(f"uid-{i}") for i in range(4)])
        with pytest.raises(HTTPException) as exc:
            sumar_miembros(GID, MiembrosAdd(uids=["uid-x", "uid-y"]), user=YO)
        assert _status(exc) == (409, "max_integrantes")

    def test_solo_amigos(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)])
        db.on("from friendships", rows=[])
        with pytest.raises(HTTPException) as exc:
            sumar_miembros(GID, MiembrosAdd(uids=["uid-b"]), user=YO)
        assert _status(exc) == (400, "no_amigos")

    def test_ya_integrantes_no_insertan(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a")])
        sumar_miembros(GID, MiembrosAdd(uids=["uid-a", "uid-yo"]), user=YO)
        assert not _sqls(db, "INSERT")

    def test_pro_suma_amigo(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)])
        db.on("from friendships", rows=[{"uid": "uid-b"}])
        db.on("insert into plan_group_members", rowcount=1)
        db.on("update plan_groups", rowcount=1)
        sumar_miembros(GID, MiembrosAdd(uids=["uid-b"]), user=YO)
        (_, params), = _sqls(db, "INSERT INTO plan_group_members")
        assert params == (GID, ["uid-b"])

        sqls = [sql for sql, _ in db.executed]
        bloqueo = next(i for i, sql in enumerate(sqls) if "FOR NO KEY UPDATE" in sql)
        lectura = next(i for i, sql in enumerate(sqls) if "FROM plan_group_members m" in sql)
        assert bloqueo < lectura


class TestSalir:
    def test_ultimo_borra_el_grupo(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)])
        db.on("delete from plan_groups", rowcount=1)
        assert sacar_miembro(GID, "uid-yo", user=YO).grupo_borrado is True
        assert not _sqls(db, "DELETE FROM plan_group_members")

    def test_admin_sale_y_pasa_al_primer_pro(self, db):
        _grupo(
            db,
            miembros=[
                _miembro("uid-yo", es_pro=True, joined=0),
                _miembro("uid-a", joined=1),
                _miembro("uid-b", es_pro=True, joined=2),
            ],
        )
        db.on("delete from plan_group_members", rowcount=1)
        db.on("update plan_groups set created_by", rowcount=1)
        db.on("update plan_groups set updated_at", rowcount=1)
        sacar_miembro(GID, "uid-yo", user=YO)
        (_, params), = _sqls(db, "SET created_by")
        assert params == ("uid-b", GID)

    def test_admin_sale_sin_pro_pasa_al_mas_antiguo(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", joined=0), _miembro("uid-a", joined=1), _miembro("uid-b", joined=2)])
        db.on("delete from plan_group_members", rowcount=1)
        db.on("update plan_groups set created_by", rowcount=1)
        db.on("update plan_groups set updated_at", rowcount=1)
        sacar_miembro(GID, "uid-yo", user=YO)
        (_, params), = _sqls(db, "SET created_by")
        assert params == ("uid-a", GID)

    def test_no_admin_no_saca_a_otros(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a")], admin="uid-a")
        with pytest.raises(HTTPException) as exc:
            sacar_miembro(GID, "uid-a", user=YO)
        assert _status(exc) == (403, "solo_admin")

    def test_admin_saca_a_otro(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a")])
        db.on("delete from plan_group_members", rowcount=1)
        db.on("update plan_groups", rowcount=1)
        sacar_miembro(GID, "uid-a", user=YO)
        (_, params), = _sqls(db, "DELETE FROM plan_group_members")
        assert params == (GID, "uid-a")
        assert not _sqls(db, "SET created_by")


class TestEliminar:
    def test_admin_borra_el_grupo(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a")])
        db.on("delete from plan_groups", rowcount=1)
        assert eliminar_grupo(GID, user=YO) == {"ok": True}
        (_, params), = _sqls(db, "DELETE FROM plan_groups")
        assert params == (GID,)

    def test_no_admin_403(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a")], admin="uid-a")
        with pytest.raises(HTTPException) as exc:
            eliminar_grupo(GID, user=YO)
        assert _status(exc) == (403, "solo_admin")
        assert not _sqls(db, "DELETE")

    def test_admin_sin_pro_puede_igual(self, db):
        _grupo(db, miembros=[_miembro("uid-yo"), _miembro("uid-a")])
        db.on("delete from plan_groups", rowcount=1)
        eliminar_grupo(GID, user=YO)
        assert _sqls(db, "DELETE FROM plan_groups")

    def test_extrano_404(self, db):
        _grupo(db, miembros=[_miembro("uid-a")], admin="uid-a")
        with pytest.raises(HTTPException) as exc:
            eliminar_grupo(GID, user=YO)
        assert exc.value.status_code == 404
        assert not _sqls(db, "DELETE")


# ------------------------------ Materias en común ----------------------------

class TestMaterias:
    def _base(self, db, *, materias=(), estados=None):
        estados = estados or {}
        _grupo(
            db,
            miembros=[
                _miembro("uid-yo", es_pro=True, estado=estados.get("uid-yo")),
                _miembro("uid-a", estado=estados.get("uid-a")),
            ],
            materias=materias,
        )

    def test_otra_carrera_404(self, db):
        self._base(db)
        db.on("from materias mat where mat.codigo", rows=[{"carrera": "musicoterapia", "con_oferta": True}])
        with pytest.raises(HTTPException) as exc:
            sumar_materia(GID, MateriaAdd(codigo=700), user=YO)
        assert _status(exc) == (404, "materia_no_encontrada")

    def test_sin_oferta_409(self, db):
        self._base(db)
        db.on("from materias mat where mat.codigo", rows=[{"carrera": CARRERA, "con_oferta": False}])
        with pytest.raises(HTTPException) as exc:
            sumar_materia(GID, MateriaAdd(codigo=700), user=YO)
        assert _status(exc) == (409, "sin_oferta")

    def test_propia_de_alguien_409(self, db):
        self._base(db, estados={"uid-a": {"propias": [{"codigo": 700}]}})
        db.on("from materias mat where mat.codigo", rows=[{"carrera": CARRERA, "con_oferta": True}])
        with pytest.raises(HTTPException) as exc:
            sumar_materia(GID, MateriaAdd(codigo=700), user=YO)
        assert _status(exc) == (409, "es_propia")

    def test_tope_10_contando_propias(self, db):
        self._base(
            db,
            materias=[_materia(c) for c in range(600, 605)],
            estados={"uid-a": {"propias": [{"codigo": c} for c in range(800, 805)]}},
        )
        db.on("from materias mat where mat.codigo", rows=[{"carrera": CARRERA, "con_oferta": True}])
        with pytest.raises(HTTPException) as exc:
            sumar_materia(GID, MateriaAdd(codigo=700), user=YO)
        assert _status(exc) == (409, "max_materias")

    def test_suma_con_autor(self, db):
        self._base(db)
        db.on("from materias mat where mat.codigo", rows=[{"carrera": CARRERA, "con_oferta": True}])
        db.on("insert into plan_group_materias", rowcount=1)
        db.on("update plan_groups", rowcount=1)
        sumar_materia(GID, MateriaAdd(codigo=700), user=YO)
        (_, params), = _sqls(db, "INSERT INTO plan_group_materias")
        assert params == (GID, 700, "uid-yo")

    def test_ya_comun_es_idempotente(self, db):
        self._base(db, materias=[_materia(700)])
        sumar_materia(GID, MateriaAdd(codigo=700), user=YO)
        assert not _sqls(db, "INSERT")


# ------------------------------ PUT mi-estado --------------------------------

class TestMiEstado:
    def _base(self, db, *, yo_pro=False, materias=(_materia(600),)):
        _grupo(
            db,
            miembros=[_miembro("uid-yo", es_pro=yo_pro), _miembro("uid-a", es_pro=True)],
            materias=materias,
            admin="uid-a",
        )
        db.on("select codigo from materias where codigo = any(%s) and carrera", rows=[])
        db.on("update plan_group_members set estado", rows=[{"estado_updated_at": T0}])

    def test_propia_en_comun_409(self, db):
        self._base(db)
        with pytest.raises(HTTPException) as exc:
            guardar_mi_estado(GID, EstadoMiembro(propias=[{"codigo": 600}]), user=YO)
        assert _status(exc) == (409, "propia_en_comun")

    def test_tope_10(self, db):
        self._base(db, materias=[_materia(c) for c in range(600, 606)])
        estado = EstadoMiembro(propias=[{"codigo": c} for c in range(800, 805)])
        with pytest.raises(HTTPException) as exc:
            guardar_mi_estado(GID, estado, user=YO)
        assert _status(exc) == (409, "max_materias")

    def test_propias_repetidas_422(self, db):
        with pytest.raises(HTTPException) as exc:
            guardar_mi_estado(
                GID, EstadoMiembro(propias=[{"codigo": 800}, {"codigo": 800}]), user=YO
            )
        assert exc.value.status_code == 422

    def test_propia_de_otra_carrera_404(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)])
        db.on("select codigo from materias where codigo = any(%s) and carrera", rows=[])
        with pytest.raises(HTTPException) as exc:
            guardar_mi_estado(GID, EstadoMiembro(propias=[{"codigo": 800}]), user=YO)
        assert _status(exc) == (404, "materia_no_encontrada")

    @pytest.mark.parametrize(
        "estado",
        [
            {"sedes_permitidas": ["HY"]},
            {"franjas_excluidas": [{"dias": ["lunes"], "hora_inicio": "08:00", "hora_fin": "10:00"}]},
            {"max_bache_horas": 2},
            {"preferencias": {"600": {"profesores": ["X"]}}},
            {"preferencias": {"600": {"teorico_libre": True}}},
            {"preferencias": {"600": {"catedra_id": 5}}},
        ],
    )
    def test_free_con_filtros_pro_403(self, db, estado):
        self._base(db)
        db.on("from materias where anual", rows=[])
        with pytest.raises(HTTPException) as exc:
            guardar_mi_estado(GID, EstadoMiembro.model_validate(estado), user=YO)
        assert _status(exc) == (403, "filtros_pro")
        assert not _sqls(db, "SET estado")

    def test_free_con_filtros_gratis_guarda(self, db):
        self._base(db)
        estado = EstadoMiembro(dias_excluidos=["sabado"], solo_con_cupos=True)
        r = guardar_mi_estado(GID, estado, user=YO)
        assert r.estado.dias_excluidos == ["sabado"]
        (_, params), = _sqls(db, "SET estado")
        assert params[1:] == (GID, "uid-yo")

    def test_free_puede_editar_con_filtros_de_cuando_era_pro(self, db):
        anterior = EstadoMiembro.model_validate({
            "max_bache_horas": 2,
            "preferencias": {"600": {"catedra_id": 5, "profesores": ["X"]}},
        })
        _grupo(
            db,
            miembros=[
                _miembro("uid-yo", estado=anterior.model_dump()),
                _miembro("uid-a", es_pro=True),
            ],
            materias=[_materia(600, anual=True)],
        )
        db.on("from materias where anual", rows=[{"codigo": 600}])
        db.on("update plan_group_members set last_seen_at", rowcount=1)
        db.on("update plan_group_members set estado", rows=[{"estado_updated_at": T0}])
        editable = ver_grupo(GID, user=YO).miembros[0].estado
        assert editable.max_bache_horas is None
        assert editable.preferencias[600].profesores is None
        assert editable.preferencias[600].catedra_id == 5

        # Un autosave iniciado antes de que venza Pro puede traer el estado viejo.
        entrante = anterior.model_copy(update={"dias_excluidos": ["sabado"]})
        assert guardar_mi_estado(GID, entrante, user=YO).estado == editable.model_copy(
            update={"dias_excluidos": ["sabado"]}
        )
        with pytest.raises(HTTPException) as exc:
            guardar_mi_estado(
                GID, entrante.model_copy(update={"max_bache_horas": 3}), user=YO
            )
        assert _status(exc) == (403, "filtros_pro")

    def test_free_catedra_en_anual_es_gratis(self, db):
        self._base(db)
        db.on("from materias where anual", rows=[{"codigo": 600}])
        guardar_mi_estado(
            GID, EstadoMiembro.model_validate({"preferencias": {"600": {"catedra_id": 5}}}), user=YO
        )
        assert _sqls(db, "SET estado")

    def test_descarta_preferencias_de_materias_no_comunes(self, db):
        self._base(db, yo_pro=True)
        r = guardar_mi_estado(
            GID,
            EstadoMiembro.model_validate(
                {"preferencias": {"600": {"sede": "HY"}, "999": {"sede": "IN"}}}
            ),
            user=YO,
        )
        assert set(r.estado.preferencias) == {600}
        (_, params), = _sqls(db, "SET estado")
        assert set(params[0].obj["preferencias"]) == {"600"}


# ------------------------------ POST planes ----------------------------------

class TestGenerar:
    def test_sin_materias_400(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)])
        with pytest.raises(HTTPException) as exc:
            generar_planes_grupo(GID, user=YO)
        assert _status(exc) == (400, "sin_materias")

    def test_arma_request_con_comunes_vigentes_y_pro_de_cada_uno(self, db, monkeypatch):
        _grupo(
            db,
            miembros=[
                _miembro("uid-yo", es_pro=True),
                _miembro("uid-a", estado={"dias_excluidos": ["lunes"], "propias": [{"codigo": 800}]}),
            ],
            materias=[_materia(600), _materia(601, con_oferta=False)],
        )
        capturado = {}

        def _fake(conn, req):
            capturado["req"] = req
            return GrupoPlanResponse(planes=[], total_generados=0)

        monkeypatch.setattr(grupos, "armar_planes_grupo", _fake)
        db.on("update plan_group_members set last_seen_at", rowcount=1)
        generar_planes_grupo(GID, user=YO)
        req = capturado["req"]
        assert req.comunes == [600]
        assert req.solicitante_uid == "uid-yo" and req.max_planes == 100
        a = next(m for m in req.miembros if m.uid == "uid-a")
        assert a.es_pro is False
        assert a.estado.dias_excluidos == ["lunes"]
        assert [p.codigo for p in a.estado.propias] == [800]

    def test_devuelve_el_grupo_y_lo_marca_visto(self, db, monkeypatch):
        # Sin polling, generar es lo que le muestra a uno lo que cambiaron los
        # demás: la respuesta trae el grupo y apaga sus novedades.
        _grupo(
            db,
            miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a")],
            materias=[_materia(600, added_by="uid-a")],
            admin="uid-a",
        )
        db.on("update plan_group_members set last_seen_at", rowcount=1)
        monkeypatch.setattr(
            grupos,
            "armar_planes_grupo",
            lambda conn, req: GrupoPlanResponse(planes=[], total_generados=7),
        )
        r = generar_planes_grupo(GID, user=YO)
        assert r.total_generados == 7
        assert [m.codigo for m in r.grupo.materias] == [600]
        assert [m.usuario.uid for m in r.grupo.miembros] == ["uid-yo", "uid-a"]
        (_, params), = _sqls(db, "last_seen_at = NOW()")
        assert params == (GID, "uid-yo")

    def test_extrano_404_sin_marcar_visto(self, db):
        _grupo(db, miembros=[_miembro("uid-a", es_pro=True)], admin="uid-a")
        with pytest.raises(HTTPException) as exc:
            generar_planes_grupo(GID, user=YO)
        assert _status(exc) == (404, "grupo_no_encontrado")
        assert not _sqls(db, "last_seen_at = NOW()")


# ------------------------------ Carga del grupo ------------------------------

class TestCargar:
    def test_una_sola_lectura_y_timestamps_como_datetime(self, db):
        _grupo(
            db,
            miembros=[_miembro("uid-yo", es_pro=True)],
            materias=[_materia(600)],
        )
        ctx = grupos._cargar(db, GID, "uid-yo")
        assert len(db.executed) == 1
        assert ctx.miembros[0]["joined_at"] == T0
        assert ctx.materias == [_materia(600)]

    def test_escritura_bloquea_antes_de_leer(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)])
        grupos._cargar(db, GID, "uid-yo", bloquear=True)
        (bloqueo, _), (lectura, _) = db.executed
        assert "FOR NO KEY UPDATE" in bloqueo
        assert "FOR NO KEY UPDATE" not in lectura



# --------------------------- Link de invitación ------------------------------

class TestLinkInvitacion:
    def test_pro_ve_el_codigo_y_free_no(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a")])
        db.on("last_seen_at = now()", rowcount=1)
        assert ver_grupo(GID, user=YO).invite_code == CODE

    def test_free_no_ve_el_codigo(self, db):
        _grupo(db, miembros=[_miembro("uid-yo"), _miembro("uid-a", es_pro=True)], admin="uid-a")
        db.on("last_seen_at = now()", rowcount=1)
        assert ver_grupo(GID, user=YO).invite_code is None
        assert not _sqls(db, "SET invite_code")

    def test_se_genera_lazy_si_falta(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)], invite_code=None)
        db.on("last_seen_at = now()", rowcount=1)
        db.on("update plan_groups set invite_code", rows=[{"invite_code": "Nuevo12345"}])
        assert ver_grupo(GID, user=YO).invite_code == "Nuevo12345"
        (sql, params), = _sqls(db, "SET invite_code")
        assert "COALESCE(invite_code" in sql
        assert len(params[0]) == grupos.INVITE_CODE_LARGO and params[0].isalnum()

    def test_codigo_invalido_404(self, db):
        db.on("from plan_groups where invite_code", rows=[])
        with pytest.raises(HTTPException) as exc:
            ver_invitacion_grupo("nada", user=None)
        assert _status(exc) == (404, "invalido")
        with pytest.raises(HTTPException) as exc:
            unirse_por_link("nada", user=YO)
        assert _status(exc) == (404, "invalido")

    def test_preview_publico(self, db):
        db.on("from plan_groups where invite_code",
              rows=[{"id": GID, "nombre": "Los de 2do", "carrera": CARRERA}])
        db.on("from plan_group_members m left join user_profile",
              rows=[_miembro(f"uid-{i}", es_pro=i == 0) for i in range(6)])
        r = ver_invitacion_grupo(CODE, user=None)
        assert r.nombre == "Los de 2do" and len(r.miembros) == 6
        assert r.lleno and not r.solo_lectura
        # Sin filtros ni estado: sólo datos públicos.
        assert not hasattr(r.miembros[0], "estado")

    def _unirse(self, db, *, n=2, soy=False, hay_pro=True):
        db.on("from plan_groups where invite_code",
              rows=[{"id": GID, "nombre": None, "carrera": CARRERA}])
        db.on("as hay_pro from plan_group_members", rows=[{"n": n, "soy": soy, "hay_pro": hay_pro}])

    def test_unirse_sin_ser_amigo(self, db):
        self._unirse(db)
        db.on("insert into plan_group_members", rowcount=1)
        db.on("update plan_groups set updated_at", rowcount=1)
        _grupo(db, miembros=[_miembro("uid-a", es_pro=True), _miembro("uid-yo")], admin="uid-a")
        r = unirse_por_link(CODE, user=YO)
        (sql, params), = _sqls(db, "INSERT INTO plan_group_members")
        assert params == (GID, "uid-yo") and "ON CONFLICT DO NOTHING" in sql
        assert "FOR NO KEY UPDATE" in _sqls(db, "WHERE invite_code")[0][0]
        assert not _sqls(db, "friendships")
        assert r.id == GID and r.invite_code is None

    def test_ya_integrante_no_inserta(self, db):
        self._unirse(db, soy=True, hay_pro=False)
        _grupo(db, miembros=[_miembro("uid-yo")])
        unirse_por_link(CODE, user=YO)
        assert not _sqls(db, "INSERT")

    def test_lleno_409(self, db):
        self._unirse(db, n=grupos.MAX_INTEGRANTES)
        with pytest.raises(HTTPException) as exc:
            unirse_por_link(CODE, user=YO)
        assert _status(exc) == (409, "max_integrantes")
        assert not _sqls(db, "INSERT")

    def test_sin_pro_403(self, db):
        self._unirse(db, hay_pro=False)
        with pytest.raises(HTTPException) as exc:
            unirse_por_link(CODE, user=YO)
        assert _status(exc) == (403, "solo_lectura")
        assert not _sqls(db, "INSERT")


def test_franja_se_serializa_hhmm():
    # El selector de horas del FE es una grilla "HH:MM": con segundos no matchea.
    from api.planes import FranjaExcluida

    f = FranjaExcluida.model_validate({"dias": ["lunes"], "hora_inicio": "08:00", "hora_fin": "13:00:00"})
    assert f.model_dump(mode="json") == {"dias": ["lunes"], "hora_inicio": "08:00", "hora_fin": "13:00"}
