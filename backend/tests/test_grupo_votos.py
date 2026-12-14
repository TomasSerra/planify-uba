"""Planes guardados en grupo y sus votos ("Me sirve" / "No me sirve"): guardar
un plan nuevo (se valida y se guarda la foto con tu like y quién lo guardó),
votar uno ya guardado, cambiar de opinión, quitar el voto (el plan queda),
borrarlo a mano (autor o admin), elegido cuando a todos los integrantes actuales les sirve, salir
del grupo borra tus votos, solo lectura, y las novedades por votos.

`FakeConn` no ejecuta SQL: se afirman las sentencias y sus parámetros."""

from __future__ import annotations

from datetime import time, timedelta

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import api.grupos as grupos
from api.grupos import (
    MAX_PLANES_VOTADOS,
    NOVEDADES_SQL,
    PLAN_NOMBRE_MAX,
    PlanRenombrar,
    VotoCreate,
    borrar_plan,
    renombrar_plan,
    quitar_voto,
    sacar_miembro,
    semanas_plan,
    ver_grupo,
    votar_plan,
)
from api.planes import CursoEnPlan, OpcionMateria
from tests.conftest import (
    make_catalogo_row,
    make_comision_row,
    make_obliga_row,
    make_parte_row,
    setup_grupo_db,
)
from tests.test_grupos import GID, T0, YO, _grupo, _materia, _miembro, _sqls, _status


@pytest.fixture
def db(monkeypatch, fake_pool, fake_conn):
    monkeypatch.setattr("api.grupos.pool", fake_pool)
    return fake_conn


def _op(materia: int, catedra: int, *ids: int) -> OpcionMateria:
    return OpcionMateria(
        materia_codigo=materia,
        materia_nombre=f"Materia {materia}",
        catedra_id=catedra,
        cursos=[
            CursoEnPlan(
                id=i, tipo="comision" if n == 0 else "teorico", codigo="01",
                dia="lunes", hora_inicio=time(10), hora_fin=time(12),
                catedra_id=catedra,
            )
            for n, i in enumerate(ids)
        ],
    )


PLAN = [_op(100, 1, 11, 12), _op(200, 2, 21)]
KEY = "11-12-21"
MATERIAS = [_materia(100), _materia(200)]


def _votado(
    key=KEY, votos=("uid-yo",), comunes=PLAN, minutos=0, dislikes=(), por="uid-yo",
    nombre=None,
) -> dict:
    return {
        "plan_key": key,
        "plan_data": {"comunes": [op.model_dump(mode="json") for op in comunes]},
        "created_by": por,
        "nombre": nombre,
        "created_at": T0,
        "likes": list(votos),
        "dislikes": list(dislikes),
        "ultimo_like": T0 + timedelta(minutes=minutos) if votos else None,
    }


def _cursos_reales(db, *, dia_segunda="miercoles", partes=(), catalogo=()):
    setup_grupo_db(
        db,
        [
            make_comision_row(comision_id=11, materia_codigo=100, catedra_id=1),
            make_comision_row(
                comision_id=21, materia_codigo=200, catedra_id=2, dia=dia_segunda
            ),
        ],
        obliga_rows=[make_obliga_row(comision_id=11, obliga_id=12)],
        parte_rows=partes,
        catalogo_rows=catalogo,
    )


def _escrituras(db):
    db.on("insert into plan_group_planes", rowcount=1)
    db.on("insert into plan_group_votos", rowcount=1)
    db.on("update plan_groups set updated_at", rowcount=1)


MIEMBROS = [_miembro("uid-yo", es_pro=True), _miembro("uid-a")]


class TestVotar:
    @pytest.mark.parametrize(
        ("nombre", "esperado"), [(None, None), ("  Viernes libres  ", "Viernes libres")]
    )
    def test_plan_nuevo_guarda_foto_y_voto(self, db, nombre, esperado):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        _cursos_reales(db)
        _escrituras(db)
        votar_plan(GID, VotoCreate(comunes=PLAN, nombre=nombre), user=YO)
        (_, params), = _sqls(db, "INSERT INTO plan_group_planes")
        assert params[:2] == (GID, KEY) and params[3:] == ("uid-yo", esperado)
        guardados = params[2].obj["comunes"]
        assert [op["materia_codigo"] for op in guardados] == [100, 200]
        assert guardados[0]["cursos"][1]["dia"] == "martes"
        assert guardados[1]["cursos"][0]["dia"] == "miercoles"
        (_, params), = _sqls(db, "INSERT INTO plan_group_votos")
        assert params == (GID, KEY, "uid-yo", 1)

    def test_guardar_con_dislike_400(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=PLAN, valor=-1), user=YO)
        assert _status(exc) == (400, "guardar_con_dislike")
        assert not _sqls(db, "INSERT")

    def test_dislike_a_uno_guardado(self, db):
        _grupo(
            db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado(votos=["uid-a"])]
        )
        _escrituras(db)
        votar_plan(GID, VotoCreate(comunes=PLAN, valor=-1), user=YO)
        assert not _sqls(db, "INSERT INTO plan_group_planes")
        (sql, params), = _sqls(db, "INSERT INTO plan_group_votos")
        assert params == (GID, KEY, "uid-yo", -1)
        # Cambiar de opinión pisa el voto, pero repetirlo no le cambia la hora.
        assert "DO UPDATE" in sql and "valor <> EXCLUDED.valor" in sql
        # Aunque fuera el único like, el plan queda guardado.
        assert not _sqls(db, "DELETE FROM plan_group_planes")

    def test_like_no_busca_planes_sin_likes(self, db):
        _grupo(
            db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado(votos=["uid-a"])]
        )
        _escrituras(db)
        votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert not _sqls(db, "DELETE FROM plan_group_planes")

    def test_la_clave_no_depende_del_orden(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        _cursos_reales(db)
        _escrituras(db)
        votar_plan(GID, VotoCreate(comunes=list(reversed(PLAN))), user=YO)
        (_, params), = _sqls(db, "INSERT INTO plan_group_votos")
        assert params[1] == KEY

    def test_plan_ya_votado_solo_suma_el_voto(self, db):
        _grupo(
            db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado(votos=["uid-a"])]
        )
        _escrituras(db)
        votar_plan(GID, VotoCreate(comunes=PLAN, nombre="Otro nombre"), user=YO)
        assert not _sqls(db, "INSERT INTO plan_group_planes")
        assert not _sqls(db, "UPDATE plan_group_planes")
        assert not _sqls(db, "JOIN cursos com")
        assert _sqls(db, "INSERT INTO plan_group_votos")

    def test_materias_distintas_a_las_comunes_409(self, db):
        _grupo(db, miembros=MIEMBROS, materias=[*MATERIAS, _materia(300)])
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert _status(exc) == (409, "plan_desactualizado")

    def test_materia_sin_oferta_no_cuenta(self, db):
        _grupo(
            db,
            miembros=MIEMBROS,
            materias=[*MATERIAS, _materia(300, con_oferta=False)],
        )
        _cursos_reales(db)
        _escrituras(db)
        votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert _sqls(db, "INSERT INTO plan_group_planes")

    def test_materia_repetida_400(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=[PLAN[0], _op(100, 1, 13)]), user=YO)
        assert _status(exc) == (400, "plan_invalido")

    @pytest.mark.parametrize(
        "opcion",
        [
            _op(100, 1, 11),
            _op(100, 1, 11, 99),
            _op(100, 1, 11, 21),
            _op(100, 1, 11, 12, 12),
        ],
    )
    def test_cursos_faltantes_ajenos_o_repetidos_400(self, db, opcion):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        _cursos_reales(db)
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=[opcion, PLAN[1]]), user=YO)
        assert _status(exc) == (400, "plan_invalido")
        assert not _sqls(db, "INSERT")

    def test_encuentro_de_comision_partida_es_obligatorio(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        _cursos_reales(
            db, partes=[make_parte_row(parte_de_id=11, parte_id=13, dia="jueves")]
        )
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert _status(exc) == (400, "plan_invalido")
        _escrituras(db)
        votar_plan(GID, VotoCreate(comunes=[_op(100, 1, 11, 12, 13), PLAN[1]]), user=YO)
        (_, params), = _sqls(db, "INSERT INTO plan_group_planes")
        assert [c["id"] for c in params[2].obj["comunes"][0]["cursos"]] == [11, 13, 12]

    def test_solapamiento_en_horarios_reales_400(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        _cursos_reales(db, dia_segunda="lunes")
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert _status(exc) == (400, "plan_invalido")
        assert not _sqls(db, "INSERT")

    @pytest.mark.parametrize("otro_pro", [False, True])
    def test_variante_libre_requiere_preferencias_del_grupo(self, db, otro_pro):
        estado = {"preferencias": {"100": {"teorico_libre": True}}}
        _grupo(
            db,
            miembros=[
                _miembro("uid-yo", es_pro=True, estado=estado),
                _miembro("uid-a", es_pro=otro_pro, estado=estado),
            ],
            materias=MATERIAS,
        )
        _cursos_reales(db, catalogo=[
            make_catalogo_row(curso_id=12),
            make_catalogo_row(curso_id=13, codigo="T2"),
        ])
        req = VotoCreate(comunes=[_op(100, 1, 11, 13), PLAN[1]])
        if otro_pro:
            _escrituras(db)
            votar_plan(GID, req, user=YO)
            assert _sqls(db, "INSERT INTO plan_group_votos")
        else:
            with pytest.raises(HTTPException) as exc:
                votar_plan(GID, req, user=YO)
            assert _status(exc) == (400, "plan_invalido")

    def test_tope_de_planes_votados(self, db):
        votados = [_votado(key=f"k{i}") for i in range(MAX_PLANES_VOTADOS)]
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=votados)
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert _status(exc) == (409, "max_votados")

    def test_tope_no_impide_votar_uno_existente(self, db):
        votados = [_votado(key=f"k{i}") for i in range(MAX_PLANES_VOTADOS - 1)]
        _grupo(
            db,
            miembros=MIEMBROS,
            materias=MATERIAS,
            votados=[*votados, _votado(votos=["uid-a"])],
        )
        _escrituras(db)
        votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert _sqls(db, "INSERT INTO plan_group_votos")

    def test_solo_lectura_403(self, db):
        _grupo(db, miembros=[_miembro("uid-yo"), _miembro("uid-a")], materias=MATERIAS)
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert _status(exc) == (403, "solo_lectura")

    def test_extrano_404(self, db):
        _grupo(db, miembros=[_miembro("uid-a", es_pro=True)], admin="uid-a")
        with pytest.raises(HTTPException) as exc:
            votar_plan(GID, VotoCreate(comunes=PLAN), user=YO)
        assert _status(exc) == (404, "grupo_no_encontrado")


class TestQuitarVoto:
    def test_borra_mi_voto_y_el_plan_queda(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado()])
        db.on("update plan_groups set updated_at", rowcount=1)
        quitar_voto(GID, KEY, user=YO)
        (sql, params), = _sqls(db, "DELETE FROM plan_group_votos")
        assert params == (GID, KEY, "uid-yo")
        assert not _sqls(db, "DELETE FROM plan_group_planes")

    def test_solo_lectura_403(self, db):
        _grupo(db, miembros=[_miembro("uid-yo"), _miembro("uid-a")], votados=[_votado()])
        with pytest.raises(HTTPException) as exc:
            quitar_voto(GID, KEY, user=YO)
        assert _status(exc) == (403, "solo_lectura")
        assert not _sqls(db, "DELETE")


class TestElegido:
    def _ver(self, db, votados, miembros=MIEMBROS, materias=MATERIAS):
        _grupo(db, miembros=miembros, materias=materias, votados=votados)
        db.on("update plan_group_members set last_seen_at", rowcount=1)
        return ver_grupo(GID, user=YO)

    def test_sin_todos_los_votos_no_hay_elegido(self, db):
        g = self._ver(db, [_votado(votos=["uid-yo"])])
        assert g.elegido is None
        (p,) = g.planes_votados
        assert p.key == KEY and p.likes == ["uid-yo"] and p.dislikes == [] and p.al_dia
        assert p.guardado_por == "uid-yo" and p.guardado_at == T0
        assert [op.materia_codigo for op in p.comunes] == [100, 200]

    def test_votan_todos_es_el_elegido(self, db):
        g = self._ver(db, [_votado(votos=["uid-yo", "uid-a"])])
        assert g.elegido == KEY

    def test_con_dos_unanimes_gana_el_primero_en_completarse(self, db):
        g = self._ver(
            db,
            [
                _votado(key="tarde", votos=["uid-yo", "uid-a"], minutos=9),
                _votado(key="temprano", votos=["uid-a", "uid-yo"], minutos=3),
            ],
        )
        assert g.elegido == "temprano"

    def test_un_dislike_impide_el_elegido(self, db):
        g = self._ver(db, [_votado(votos=["uid-a"], dislikes=["uid-yo"])])
        assert g.elegido is None
        assert g.planes_votados[0].dislikes == ["uid-yo"]

    def test_guardado_por_ex_integrante_queda_sin_autor(self, db):
        g = self._ver(db, [_votado(votos=["uid-yo"], por="uid-x")])
        assert g.planes_votados[0].guardado_por is None

    def test_alguien_nuevo_sin_votar_deshace_el_elegido(self, db):
        g = self._ver(
            db,
            [_votado(votos=["uid-yo", "uid-a"])],
            miembros=[*MIEMBROS, _miembro("uid-b")],
        )
        assert g.elegido is None

    def test_votos_de_ex_integrantes_no_cuentan(self, db):
        g = self._ver(db, [_votado(votos=["uid-yo", "uid-x"], dislikes=["uid-x"])])
        p = g.planes_votados[0]
        assert p.likes == ["uid-yo"] and p.dislikes == [] and g.elegido is None

    def test_cambian_las_comunes_la_foto_queda_pero_no_al_dia(self, db):
        g = self._ver(
            db,
            [_votado(votos=["uid-yo", "uid-a"])],
            materias=[*MATERIAS, _materia(300)],
        )
        # El elegido es una foto: sigue elegido aunque ya no cubra todo.
        assert g.elegido == KEY and g.planes_votados[0].al_dia is False


class TestSemanasPlan:
    def test_semanas_del_plan_guardado(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado()])
        res = semanas_plan(GID, KEY, user=YO)
        assert res.por_miembro == {"uid-yo": [[]], "uid-a": [[]]}

    def test_plan_inexistente_404(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado()])
        with pytest.raises(HTTPException) as exc:
            semanas_plan(GID, "otro", user=YO)
        assert _status(exc) == (404, "plan_no_encontrado")

    def test_se_puede_en_solo_lectura(self, db):
        _grupo(
            db,
            miembros=[_miembro("uid-yo"), _miembro("uid-a")],
            materias=MATERIAS,
            votados=[_votado()],
        )
        assert semanas_plan(GID, KEY, user=YO).por_miembro["uid-yo"] == [[]]

    def test_extrano_404(self, db):
        _grupo(db, miembros=[_miembro("uid-a", es_pro=True)], admin="uid-a")
        with pytest.raises(HTTPException) as exc:
            semanas_plan(GID, KEY, user=YO)
        assert _status(exc) == (404, "grupo_no_encontrado")


class TestBorrarPlan:
    def test_quien_lo_guardo_lo_borra(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado()], admin="uid-a")
        db.on("update plan_groups set updated_at", rowcount=1)
        borrar_plan(GID, KEY, user=YO)
        (_, params), = _sqls(db, "DELETE FROM plan_group_planes")
        assert params == (GID, KEY)

    def test_admin_borra_el_de_otro(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado(por="uid-a")])
        db.on("update plan_groups set updated_at", rowcount=1)
        borrar_plan(GID, KEY, user=YO)
        assert _sqls(db, "DELETE FROM plan_group_planes")

    def test_ni_autor_ni_admin_403(self, db):
        _grupo(
            db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado(por="uid-a")], admin="uid-a"
        )
        with pytest.raises(HTTPException) as exc:
            borrar_plan(GID, KEY, user=YO)
        assert _status(exc) == (403, "solo_autor_o_admin")
        assert not _sqls(db, "DELETE")

    def test_sin_votos_sigue_listado(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado(votos=())])
        db.on("update plan_group_members set last_seen_at", rowcount=1)
        (plan,) = ver_grupo(GID, user=YO).planes_votados
        assert plan.likes == [] and plan.key == KEY

    def test_inexistente_404(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        with pytest.raises(HTTPException) as exc:
            borrar_plan(GID, KEY, user=YO)
        assert _status(exc) == (404, "plan_no_encontrado")

    def test_solo_lectura_403(self, db):
        _grupo(db, miembros=[_miembro("uid-yo"), _miembro("uid-a")], votados=[_votado()])
        with pytest.raises(HTTPException) as exc:
            borrar_plan(GID, KEY, user=YO)
        assert _status(exc) == (403, "solo_lectura")


class TestRenombrarPlan:
    def test_cualquier_integrante_lo_renombra(self, db):
        _grupo(
            db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado(por="uid-a")], admin="uid-a"
        )
        db.on("update plan_groups set updated_at", rowcount=1)
        db.on("update plan_group_planes set nombre", rowcount=1)
        renombrar_plan(GID, KEY, PlanRenombrar(nombre="  Plan viernes libre "), user=YO)
        (_, params), = _sqls(db, "UPDATE plan_group_planes SET nombre")
        assert params == ("Plan viernes libre", GID, KEY)

    @pytest.mark.parametrize("nombre", [None, "", "   "])
    def test_vacio_vuelve_al_titulo_automatico(self, db, nombre):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado()])
        db.on("update plan_groups set updated_at", rowcount=1)
        db.on("update plan_group_planes set nombre", rowcount=1)
        renombrar_plan(GID, KEY, PlanRenombrar(nombre=nombre), user=YO)
        (_, params), = _sqls(db, "UPDATE plan_group_planes SET nombre")
        assert params[0] is None

    def test_limite_de_80(self):
        assert PLAN_NOMBRE_MAX == 80
        assert PlanRenombrar(nombre="a" * 80).nombre == "a" * 80
        assert PlanRenombrar(nombre=" " + "a" * 80 + " ").nombre == "a" * 80
        with pytest.raises(ValidationError):
            PlanRenombrar(nombre="a" * 81)

    def test_el_nombre_llega_al_detalle(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS, votados=[_votado(nombre="Plan A")])
        db.on("update plan_group_members set last_seen_at", rowcount=1)
        (plan,) = ver_grupo(GID, user=YO).planes_votados
        assert plan.nombre == "Plan A"

    def test_inexistente_404(self, db):
        _grupo(db, miembros=MIEMBROS, materias=MATERIAS)
        with pytest.raises(HTTPException) as exc:
            renombrar_plan(GID, KEY, PlanRenombrar(nombre="x"), user=YO)
        assert _status(exc) == (404, "plan_no_encontrado")

    def test_solo_lectura_403(self, db):
        _grupo(db, miembros=[_miembro("uid-yo"), _miembro("uid-a")], votados=[_votado()])
        with pytest.raises(HTTPException) as exc:
            renombrar_plan(GID, KEY, PlanRenombrar(nombre="x"), user=YO)
        assert _status(exc) == (403, "solo_lectura")
        assert not _sqls(db, "UPDATE plan_group_planes")

    def test_extrano_404(self, db):
        _grupo(db, miembros=[_miembro("uid-a", es_pro=True)], votados=[_votado(por="uid-a")])
        with pytest.raises(HTTPException) as exc:
            renombrar_plan(GID, KEY, PlanRenombrar(nombre="x"), user=YO)
        assert _status(exc) == (404, "grupo_no_encontrado")


class TestSalirBorraVotos:
    def test_borra_mis_votos_y_el_plan_queda(self, db):
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a", es_pro=True)], admin="uid-a")
        db.on("delete from plan_group_members", rowcount=1)
        db.on("update plan_groups set updated_at", rowcount=1)
        sacar_miembro(GID, "uid-yo", user=YO)
        (_, params), = _sqls(db, "DELETE FROM plan_group_votos")
        assert params == (GID, "uid-yo")
        assert not _sqls(db, "DELETE FROM plan_group_planes")

    def test_ultimo_en_salir_no_toca_votos(self, db):
        # Se borra el grupo entero y el CASCADE se lleva planes y votos.
        _grupo(db, miembros=[_miembro("uid-yo", es_pro=True)])
        db.on("delete from plan_groups", rowcount=1)
        sacar_miembro(GID, "uid-yo", user=YO)
        assert not _sqls(db, "DELETE FROM plan_group_votos")


def test_resumen_cuenta_solo_likes_para_el_elegido():
    import inspect

    assert "gv.valor = 1" in inspect.getsource(grupos.listar_grupos)


def test_novedades_incluyen_votos_de_otros():
    assert "plan_group_votos" in NOVEDADES_SQL
    assert "gv.uid <> m.uid" in NOVEDADES_SQL


def test_router_expone_los_endpoints():
    rutas = {(r.path, m) for r in grupos.router.routes for m in r.methods}
    assert ("/grupos/{gid}/votos", "POST") in rutas
    assert ("/grupos/{gid}/votos/{plan_key}", "DELETE") in rutas
    assert ("/grupos/{gid}/planes/{plan_key}", "DELETE") in rutas
    assert ("/grupos/{gid}/diagnostico", "POST") in rutas
    assert ("/grupos/{gid}/planes/{plan_key}/semanas", "POST") in rutas
