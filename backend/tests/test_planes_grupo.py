"""Planes en grupo: materias en común (misma opción para todos) + propias de cada
integrante que tienen que encajar en su semana. También los tests de `fijos` en
`_enumerar_combos` y de `_filtrar_opciones`, que salieron del refactor."""

from __future__ import annotations

from datetime import time

import pytest
from pydantic import ValidationError

from api import planes
from api.planes import (
    CursoEnPlan,
    EstadoMiembro,
    FranjaExcluida,
    GrupoPlanRequest,
    MateriaSeleccionada,
    MiembroInput,
    OpcionMateria,
    _enumerar_combos,
    _filtrar_opciones,
    _Restricciones,
    armar_planes_grupo,
    completar_plan_grupo,
)
from tests.conftest import (
    make_catalogo_row,
    make_comision_row,
    make_obliga_row,
    setup_grupo_db,
)


# --- Datos -------------------------------------------------------------------
#
# 100 y 200 se usan como comunes; 300, 400, 600 como propias; 500 tiene un
# teórico obligado (T1, martes) y otro libre en el catálogo (T2, jueves).


def _com(cid, materia, catedra, dia, hi, hf, prof="Prof X", vac=30, codigo=None, sede="HY"):
    return make_comision_row(
        comision_id=cid,
        comision_codigo=codigo or str(cid % 100).zfill(2),
        materia_codigo=materia,
        materia_nombre=f"Materia {materia}",
        catedra_id=catedra,
        dia=dia,
        hora_inicio=time(hi),
        hora_fin=time(hf),
        profesor=prof,
        vacantes=vac,
        sede=sede,
    )


ROWS = [
    _com(1001, 100, 1, "lunes", 10, 12, prof="Prof A"),
    _com(1002, 100, 1, "martes", 10, 12, prof="Prof B", vac=2),
    _com(1003, 100, 1, "miercoles", 10, 12, prof="Prof C", sede="IN"),
    _com(2001, 200, 2, "lunes", 14, 16),
    _com(2002, 200, 2, "jueves", 10, 12),
    _com(3001, 300, 3, "lunes", 10, 12),
    _com(3002, 300, 3, "viernes", 10, 12, vac=0),
    _com(4001, 400, 4, "martes", 18, 20),
    _com(4002, 400, 4, "lunes", 18, 20),
    _com(5001, 500, 5, "lunes", 8, 10),
    *[_com(6000 + i, 600, 6, "sabado", 8 + i, 9 + i) for i in range(8)],
]
OBLIGA = [make_obliga_row(comision_id=5001, obliga_id=5101, codigo="T1", catedra_id=5, dia="martes")]
CATALOGO = [
    make_catalogo_row(curso_id=5101, codigo="T1", catedra_id=5, dia="martes"),
    make_catalogo_row(curso_id=5102, codigo="T2", catedra_id=5, dia="jueves"),
]


@pytest.fixture
def db(fake_conn):
    def _setup(**kwargs):
        return setup_grupo_db(
            fake_conn, ROWS, obliga_rows=OBLIGA, catalogo_rows=CATALOGO, **kwargs
        )

    return _setup


def _m(uid, es_pro=True, **estado):
    return MiembroInput(uid=uid, es_pro=es_pro, estado=EstadoMiembro(**estado))


def _req(comunes, *miembros, solicitante="a", **kw):
    return GrupoPlanRequest(
        comunes=comunes, miembros=list(miembros), solicitante_uid=solicitante, **kw
    )


def _comunes(resp):
    return [tuple(op.cursos[0].id for op in p.comunes) for p in resp.planes]


def _propias(plan, uid):
    return [tuple(op.cursos[0].id for op in comp) for comp in plan.por_miembro[uid]]


def _plan_con(resp, *comision_ids):
    return next(p for p in resp.planes if tuple(op.cursos[0].id for op in p.comunes) == comision_ids)


def _sin(resp):
    return [(s.uid, s.codigo) for s in resp.sin_opciones]


# --- Modelos -----------------------------------------------------------------


class TestModelos:
    def test_solicitante_tiene_que_ser_miembro(self):
        with pytest.raises(ValidationError):
            _req([100], _m("a"), solicitante="x")

    def test_miembros_repetidos(self):
        with pytest.raises(ValidationError):
            _req([100], _m("a"), _m("a"))

    def test_maximo_6_integrantes(self):
        with pytest.raises(ValidationError):
            _req([100], *[_m(str(i)) for i in range(7)], solicitante="0")

    def test_max_planes_tope_100(self):
        with pytest.raises(ValidationError):
            _req([100], _m("a"), max_planes=101)
        assert _req([100], _m("a")).max_planes == 100

    def test_preferencias_con_claves_string_de_json(self):
        e = EstadoMiembro.model_validate({"preferencias": {"100": {"catedra_id": 1}}})
        assert e.preferencias[100].catedra_id == 1

    def test_comision_requiere_catedra_en_preferencias(self):
        with pytest.raises(ValidationError):
            EstadoMiembro.model_validate({"preferencias": {"100": {"comision_codigo": "01"}}})

    def test_rangos_invertidos(self):
        with pytest.raises(ValidationError):
            EstadoMiembro(min_dias_semana=4, max_dias_semana=2)
        with pytest.raises(ValidationError):
            EstadoMiembro(min_horas_dia=5, max_horas_dia=2)

    def test_topes_de_listas(self):
        profes = [f"P{i}" for i in range(101)]
        for estado in (
            {"dias_excluidos": ["lunes"] * 8},
            {"sedes_permitidas": ["S"] * 21},
            {"franjas_excluidas": [{"dias": ["lunes"], "hora_inicio": "08:00", "hora_fin": "09:00"}] * 21},
            {"preferencias": {"100": {"profesores": profes}}},
            {"propias": [{"codigo": 100, "profesores": profes}]},
        ):
            with pytest.raises(ValidationError):
                EstadoMiembro.model_validate(estado)
        assert EstadoMiembro.model_validate(
            {"propias": [{"codigo": 100, "profesores": profes[:100]}]}
        ).propias[0].profesores == profes[:100]

    def test_miembro_sin_estado_es_sin_restricciones(self):
        m = MiembroInput(uid="a", es_pro=False)
        assert m.estado == EstadoMiembro()


# --- _enumerar_combos(fijos=...) ---------------------------------------------


def _curso(id, dia, hi, hf, tipo="comision"):
    return CursoEnPlan(
        id=id, tipo=tipo, codigo="01", dia=dia, hora_inicio=time(hi),
        hora_fin=time(hf), catedra_id=1,
    )


def _op(id, dia, hi, hf, materia=1):
    return OpcionMateria(
        materia_codigo=materia, materia_nombre="M", catedra_id=1,
        cursos=[_curso(id, dia, hi, hf)],
    )


class TestEnumerarCombosFijos:
    def test_descarta_lo_que_pisa_a_los_fijos(self):
        fijos = [_curso(99, "lunes", 10, 12)]
        ops = [[_op(1, "lunes", 11, 13), _op(2, "martes", 11, 13)]]
        combos = list(_enumerar_combos(ops, fijos=fijos))
        assert [c[0].cursos[0].id for c in combos] == [2]

    def test_sin_fijos_es_igual_que_antes(self):
        ops = [[_op(1, "lunes", 11, 13), _op(2, "martes", 11, 13)]]
        assert len(list(_enumerar_combos(ops))) == len(list(_enumerar_combos(ops, fijos=[]))) == 2

    def test_bache_cuenta_los_fijos(self):
        fijos = [_curso(99, "lunes", 8, 10)]
        ops = [[_op(1, "lunes", 16, 18), _op(2, "lunes", 10, 12)]]
        combos = list(_enumerar_combos(ops, fijos=fijos, max_bache_horas=1))
        assert [c[0].cursos[0].id for c in combos] == [2]

    def test_dias_cuentan_los_fijos(self):
        fijos = [_curso(99, "lunes", 8, 10)]
        ops = [[_op(1, "martes", 10, 12), _op(2, "lunes", 10, 12)]]
        combos = list(_enumerar_combos(ops, fijos=fijos, max_dias_semana=1))
        assert [c[0].cursos[0].id for c in combos] == [2]

    def test_horas_por_dia_cuentan_los_fijos(self):
        fijos = [_curso(99, "lunes", 8, 10)]
        ops = [[_op(1, "lunes", 10, 12), _op(2, "martes", 10, 12)]]
        # lunes 8-12 = 4 h de span: con máximo 3 sólo sirve la del martes.
        combos = list(_enumerar_combos(ops, fijos=fijos, max_horas_dia=3))
        assert [c[0].cursos[0].id for c in combos] == [2]

    def test_fijos_no_salen_en_el_combo(self):
        fijos = [_curso(99, "viernes", 8, 10)]
        combos = list(_enumerar_combos([[_op(1, "lunes", 10, 12)]], fijos=fijos))
        assert len(combos) == 1 and len(combos[0]) == 1

    def test_max_examined(self):
        ops = [[_op(i, "lunes", 8 + i, 9 + i) for i in range(5)]]
        assert len(list(_enumerar_combos(ops, max_examined=3))) == 3


# --- _filtrar_opciones --------------------------------------------------------


class TestFiltrarOpciones:
    def _ops(self, vacantes):
        return [
            OpcionMateria(
                materia_codigo=1, materia_nombre="M", catedra_id=1,
                cursos=[_curso(i, "lunes", 10, 12).model_copy(update={"vacantes": v})],
            )
            for i, v in enumerate(vacantes)
        ]

    def _r(self, **kw):
        return _Restricciones(
            dias_excluidos=frozenset(kw.get("dias", ())),
            franjas=tuple(kw.get("franjas", ())),
            sedes_permitidas=frozenset(kw.get("sedes", ())),
        )

    def test_min_vacantes_n(self):
        ops = self._ops([0, 2, 3, None])
        sel = MateriaSeleccionada(codigo=1)
        assert [o.cursos[0].id for o in _filtrar_opciones(ops, sel, self._r(), 3)] == [2]
        assert [o.cursos[0].id for o in _filtrar_opciones(ops, sel, self._r(), 1)] == [1, 2]

    def test_sin_min_vacantes_no_mira_cupos(self):
        ops = self._ops([0, None])
        assert len(_filtrar_opciones(ops, MateriaSeleccionada(codigo=1), self._r(), None)) == 2

    def test_dias_excluidos(self):
        ops = self._ops([10])
        assert _filtrar_opciones(ops, MateriaSeleccionada(codigo=1), self._r(dias={"lunes"}), None) == []


# --- Materias en común -------------------------------------------------------


class TestComunes:
    def test_sin_filtros_todas_las_comisiones(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, _req([100], _m("a"), _m("b")))
        assert sorted(_comunes(resp)) == [(1001,), (1002,), (1003,)]
        assert all(p.por_miembro == {"a": [[]], "b": [[]]} for p in resp.planes)
        assert resp.truncado is False and resp.sin_opciones == []

    def test_interseccion_de_profesores(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a", preferencias={100: {"profesores": ["Prof A", "Prof B"]}}),
            _m("b", preferencias={100: {"profesores": ["Prof B", "Prof C"]}}),
        )
        assert _comunes(armar_planes_grupo(fake_conn, req)) == [(1002,)]

    def test_interseccion_vacia_es_del_grupo(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a", preferencias={100: {"profesores": ["Prof A"]}}),
            _m("b", preferencias={100: {"profesores": ["Prof C"]}}),
        )
        resp = armar_planes_grupo(fake_conn, req)
        assert resp.planes == [] and _sin(resp) == [(None, 100)]

    def test_dias_de_cada_uno(self, fake_conn, db):
        db()
        req = _req([100], _m("a", dias_excluidos=["Lunes"]), _m("b", dias_excluidos=["miercoles"]))
        assert _comunes(armar_planes_grupo(fake_conn, req)) == [(1002,)]

    def test_franjas_de_cada_uno(self, fake_conn, db):
        db()
        franja = FranjaExcluida(dias=["martes"], hora_inicio=time(9), hora_fin=time(11))
        req = _req([100], _m("a"), _m("b", franjas_excluidas=[franja]))
        assert sorted(_comunes(armar_planes_grupo(fake_conn, req))) == [(1001,), (1003,)]

    def test_sedes_y_catedra(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a", sedes_permitidas=["HY"]),
            _m("b", preferencias={100: {"catedra_id": 1}}),
        )
        assert sorted(_comunes(armar_planes_grupo(fake_conn, req))) == [(1001,), (1002,)]

    def test_un_integrante_sin_opciones(self, fake_conn, db):
        db()
        req = _req([100], _m("a"), _m("b", dias_excluidos=["lunes", "martes", "miercoles"]))
        resp = armar_planes_grupo(fake_conn, req)
        assert resp.planes == [] and _sin(resp) == [("b", 100)]

    def test_materia_sin_oferta(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, _req([999], _m("a"), _m("b")))
        assert _sin(resp) == [(None, 999)]

    def test_comunes_no_se_pisan_entre_si(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, _req([100, 200], _m("a"), _m("b")))
        combos = set(_comunes(resp))
        # 1001 (lunes 10-12) y 2001 (lunes 14-16) no se pisan: los 6 combos valen.
        assert len(combos) == 6 and (1001, 2001) in combos

    def test_key_son_los_ids_comunes_ordenados(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, _req([500], _m("a"), _m("b")))
        assert [p.key for p in resp.planes] == ["5001-5101"]


# --- Materias propias --------------------------------------------------------


class TestPropias:
    def test_propia_encaja_en_la_semana_de_su_duenio(self, fake_conn, db):
        db()
        req = _req([100], _m("a", propias=[{"codigo": 300}]), _m("b"))
        resp = armar_planes_grupo(fake_conn, req)
        # 3001 (lunes 10-12) pisa a 1001: con esa común sólo queda 3002.
        assert _propias(_plan_con(resp, 1001), "a") == [(3002,)]
        assert set(_propias(_plan_con(resp, 1002), "a")) == {(3001,), (3002,)}
        assert all(p.por_miembro["b"] == [[]] for p in resp.planes)

    def test_si_la_propia_no_encaja_se_descarta_el_combo(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a"),
            _m("b", propias=[{"codigo": 300, "catedra_id": 3, "comision_codigo": "01"}]),
        )
        assert sorted(_comunes(armar_planes_grupo(fake_conn, req))) == [(1002,), (1003,)]

    def test_restricciones_de_otro_no_afectan_mis_propias(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a", propias=[{"codigo": 300}]),
            _m("b", dias_excluidos=["viernes"]),
        )
        resp = armar_planes_grupo(fake_conn, req)
        # 3002 es viernes: b no lo cursa, pero es propia de a.
        assert _propias(_plan_con(resp, 1001), "a") == [(3002,)]

    def test_misma_propia_en_dos_integrantes_va_por_separado(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a", propias=[{"codigo": 300}]),
            _m("b", propias=[{"codigo": 300}], dias_excluidos=["viernes"]),
        )
        resp = armar_planes_grupo(fake_conn, req)
        # b sólo puede 3001 (lunes), que pisa a 1001.
        assert sorted(_comunes(resp)) == [(1002,), (1003,)]
        assert _propias(_plan_con(resp, 1002), "b") == [(3001,)]
        assert set(_propias(_plan_con(resp, 1002), "a")) == {(3001,), (3002,)}

    def test_sin_comunes_solo_propias(self, fake_conn, db):
        db()
        req = _req([], _m("a", propias=[{"codigo": 300}]), _m("b", propias=[{"codigo": 400}]))
        resp = armar_planes_grupo(fake_conn, req)
        assert len(resp.planes) == 1 and resp.planes[0].key == ""
        assert resp.total_generados == 1
        assert set(_propias(resp.planes[0], "a")) == {(3001,), (3002,)}
        assert len(_propias(resp.planes[0], "b")) == 1


class TestCompletarPlanGuardado:
    """La semana de cada uno en un plan guardado: comunes fijas, propias en vivo."""

    def _comunes_de(self, fake_conn, comision_id, *miembros):
        resp = armar_planes_grupo(fake_conn, _req([100], *miembros))
        return _plan_con(resp, comision_id).comunes

    def _semanas(self, uid, res):
        return [tuple(op.cursos[0].id for op in comp) for comp in res.por_miembro[uid]]

    def test_cinco_opciones_para_quien_pide_y_una_para_el_resto(self, fake_conn, db):
        db()
        miembros = (_m("a", propias=[{"codigo": 600}]), _m("b", propias=[{"codigo": 600}]))
        comunes = self._comunes_de(fake_conn, 1002, _m("a"), _m("b"))
        res = completar_plan_grupo(fake_conn, _req([100], *miembros), comunes)
        assert len(res.por_miembro["a"]) == 5
        assert len(res.por_miembro["b"]) == 1
        assert res.sin_opciones == [] and res.truncado is False

    def test_quien_pide_es_el_que_recibe_cinco(self, fake_conn, db):
        db()
        miembros = (_m("a", propias=[{"codigo": 600}]), _m("b", propias=[{"codigo": 600}]))
        comunes = self._comunes_de(fake_conn, 1002, _m("a"), _m("b"))
        res = completar_plan_grupo(
            fake_conn, _req([100], *miembros, solicitante="b"), comunes
        )
        assert len(res.por_miembro["a"]) == 1 and len(res.por_miembro["b"]) == 5

    def test_sin_propias_es_una_semana_vacia(self, fake_conn, db):
        db()
        comunes = self._comunes_de(fake_conn, 1001, _m("a"), _m("b"))
        res = completar_plan_grupo(fake_conn, _req([100], _m("a"), _m("b")), comunes)
        assert res.por_miembro == {"a": [[]], "b": [[]]}

    def test_si_a_uno_no_le_entran_los_demas_siguen(self, fake_conn, db):
        db()
        # 3001 (lunes 10-12) pisa a la común 1001: a b no le entra, a a sí.
        fija = {"codigo": 300, "catedra_id": 3, "comision_codigo": "01"}
        comunes = self._comunes_de(fake_conn, 1001, _m("a"), _m("b"))
        res = completar_plan_grupo(
            fake_conn,
            _req([100], _m("a", propias=[{"codigo": 400}]), _m("b", propias=[fija])),
            comunes,
        )
        assert res.por_miembro["b"] == []
        assert res.sin_opciones == []
        assert set(self._semanas("a", res)) == {(4001,), (4002,)}

    def test_propia_sin_opciones_por_sus_filtros(self, fake_conn, db):
        db()
        comunes = self._comunes_de(fake_conn, 1002, _m("a"), _m("b"))
        b = _m("b", propias=[{"codigo": 300}], dias_excluidos=["lunes", "viernes"])
        res = completar_plan_grupo(fake_conn, _req([100], _m("a"), b), comunes)
        assert res.por_miembro["b"] == []
        assert _sin(res) == [("b", 300)]

    def test_las_comunes_quedan_fijas_aunque_hoy_un_filtro_las_excluya(self, fake_conn, db):
        db()
        comunes = self._comunes_de(fake_conn, 1001, _m("a"), _m("b"))
        # Ahora b no cursa los lunes, pero el plan guardado es ese.
        res = completar_plan_grupo(
            fake_conn,
            _req([100], _m("a", propias=[{"codigo": 300}]), _m("b", dias_excluidos=["lunes"])),
            comunes,
        )
        assert self._semanas("a", res) == [(3002,)]
        assert res.por_miembro["b"] == [[]]

    def test_reloj_agotado_devuelve_truncado(self, fake_conn, db, monkeypatch):
        db()
        comunes = self._comunes_de(fake_conn, 1002, _m("a"), _m("b"))

        def _agotado(*_a, **_k):
            raise planes._Agotado

        monkeypatch.setattr(planes, "_completar_propias", _agotado)
        res = completar_plan_grupo(
            fake_conn, _req([100], _m("a", propias=[{"codigo": 600}]), _m("b")), comunes
        )
        assert res.truncado is True
        assert res.por_miembro == {"a": [], "b": []}


# --- Bache y días/horas sobre comunes + propias ------------------------------


class TestFiltrosDePlan:
    def test_max_dias_sobre_comunes_y_propias(self, fake_conn, db):
        db()
        req = _req([100], _m("a", max_dias_semana=1, propias=[{"codigo": 400}]), _m("b"))
        resp = armar_planes_grupo(fake_conn, req)
        # Miércoles no tiene 400: ese combo se cae.
        assert sorted(_comunes(resp)) == [(1001,), (1002,)]
        assert _propias(_plan_con(resp, 1001), "a") == [(4002,)]
        assert _propias(_plan_con(resp, 1002), "a") == [(4001,)]

    def test_bache_sobre_comunes_y_propias(self, fake_conn, db):
        db()
        req = _req([100], _m("a", max_bache_horas=2, propias=[{"codigo": 400}]), _m("b"))
        resp = armar_planes_grupo(fake_conn, req)
        # 1001 lunes 10-12 + 4002 lunes 18-20 = 6 h de bache.
        assert _propias(_plan_con(resp, 1001), "a") == [(4001,)]
        assert _propias(_plan_con(resp, 1002), "a") == [(4002,)]

    def test_filtros_de_plan_sin_propias_aplican_a_las_comunes(self, fake_conn, db):
        db()
        req = _req([100, 200], _m("a"), _m("b", max_dias_semana=1))
        assert _comunes(armar_planes_grupo(fake_conn, req)) == [(1001, 2001)]

    def test_max_horas_sobre_comunes_y_propias(self, fake_conn, db):
        db()
        req = _req([100], _m("a", max_horas_dia=3, propias=[{"codigo": 400}]), _m("b"))
        resp = armar_planes_grupo(fake_conn, req)
        # 1001 lunes 10-12 + 4002 lunes 18-20 = 10 h de span.
        assert _propias(_plan_con(resp, 1001), "a") == [(4001,)]
        assert _propias(_plan_con(resp, 1002), "a") == [(4002,)]

    def test_maximos_del_mas_estricto_podan_las_comunes(self, fake_conn, db):
        db()
        req = _req([100, 200], _m("a", max_horas_dia=4), _m("b", max_dias_semana=2))
        resp = armar_planes_grupo(fake_conn, req)
        # Lunes 10-16 son 6 h: (1001, 2001) se cae por a; el resto usa 2 días.
        assert sorted(_comunes(resp)) == [
            (1001, 2002), (1002, 2001), (1002, 2002), (1003, 2001), (1003, 2002),
        ]

    def test_horas_por_dia_de_uno_solo(self, fake_conn, db):
        db()
        req = _req([100, 200], _m("a", min_horas_dia=6), _m("b"))
        # Sólo lunes 10-16 llega a 6 h de span.
        assert _comunes(armar_planes_grupo(fake_conn, req)) == [(1001, 2001)]


# --- Cupos -------------------------------------------------------------------


class TestCupos:
    def test_comunes_piden_lugar_para_todo_el_grupo(self, fake_conn, db):
        db()
        req = _req([100], _m("a", solo_con_cupos=True), _m("b"), _m("c"))
        # 1002 tiene 2 vacantes y son 3.
        assert sorted(_comunes(armar_planes_grupo(fake_conn, req))) == [(1001,), (1003,)]

    def test_con_dos_alcanza(self, fake_conn, db):
        db()
        req = _req([100], _m("a", solo_con_cupos=True), _m("b"))
        assert len(armar_planes_grupo(fake_conn, req).planes) == 3

    def test_sin_cupos_pedidos_no_filtra(self, fake_conn, db):
        db()
        req = _req([100], _m("a"), _m("b"), _m("c"))
        assert len(armar_planes_grupo(fake_conn, req).planes) == 3

    def test_oferta_congelada_exenta(self, fake_conn, db):
        db(congeladas=[100])
        req = _req([100], _m("a", solo_con_cupos=True), _m("b"), _m("c"))
        assert len(armar_planes_grupo(fake_conn, req).planes) == 3

    def test_cupos_en_propias_solo_para_su_duenio(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a", solo_con_cupos=True, propias=[{"codigo": 300}]),
            _m("b", propias=[{"codigo": 300}]),
            solicitante="b",
        )
        plan = _plan_con(armar_planes_grupo(fake_conn, req), 1002)
        # 3002 tiene 0 vacantes: a no la quiere, b sí.
        assert _propias(plan, "a") == [(3001,)]
        assert _propias(plan, "b") == [(3001,), (3002,)]

    def test_sin_cupos_en_propia(self, fake_conn, db):
        db()
        req = _req(
            [],
            _m("a", solo_con_cupos=True, propias=[{"codigo": 300, "catedra_id": 3, "comision_codigo": "02"}]),
        )
        assert _sin(armar_planes_grupo(fake_conn, req)) == [("a", 300)]

    def test_congelada_no_consulta_si_nadie_pide_cupos(self, fake_conn, db):
        db()
        armar_planes_grupo(fake_conn, _req([100], _m("a"), _m("b")))
        assert not any("oferta_congelada" in sql for sql, _ in fake_conn.executed)


# --- Flags libres mezclados --------------------------------------------------


class TestLibresMezclados:
    def test_todos_libres_pueden_ir_con_otro_teorico(self, fake_conn, db):
        db()
        req = _req(
            [500],
            _m("a", dias_excluidos=["martes"], preferencias={500: {"teorico_libre": True}}),
            _m("b", preferencias={500: {"teorico_libre": True}}),
        )
        resp = armar_planes_grupo(fake_conn, req)
        assert [[c.id for c in p.comunes[0].cursos] for p in resp.planes] == [[5001, 5102]]

    def test_uno_atado_obliga_al_natural(self, fake_conn, db):
        db()
        req = _req(
            [500],
            _m("a", preferencias={500: {"teorico_libre": True}}),
            _m("b"),
        )
        resp = armar_planes_grupo(fake_conn, req)
        assert [[c.id for c in p.comunes[0].cursos] for p in resp.planes] == [[5001, 5101]]
        # Un fetch por combinación de flags: (libre) y (atado).
        assert sum("from materias m" in " ".join(s.lower().split()) for s, _ in fake_conn.executed) == 2

    def test_atado_y_libre_sin_coincidencia(self, fake_conn, db):
        db()
        req = _req(
            [500],
            _m("a", dias_excluidos=["martes"], preferencias={500: {"teorico_libre": True}}),
            _m("b"),
        )
        resp = armar_planes_grupo(fake_conn, req)
        assert resp.planes == [] and _sin(resp) == [(None, 500)]

    def test_misma_propia_con_flags_distintos(self, fake_conn, db):
        db()
        req = _req(
            [],
            _m("a", propias=[{"codigo": 500, "teorico_libre": True}]),
            _m("b", propias=[{"codigo": 500}]),
        )
        plan = armar_planes_grupo(fake_conn, req).planes[0]
        assert [[c.id for c in comp[0].cursos] for comp in plan.por_miembro["a"]] == [
            [5001, 5101],
            [5001, 5102],
        ]
        assert [[c.id for c in comp[0].cursos] for comp in plan.por_miembro["b"]] == [[5001, 5101]]

    def test_propia_atada_sin_opciones(self, fake_conn, db):
        db()
        req = _req(
            [],
            _m("a", propias=[{"codigo": 500, "teorico_libre": True}], dias_excluidos=["martes"]),
            _m("b", propias=[{"codigo": 500}], dias_excluidos=["martes"]),
        )
        assert _sin(armar_planes_grupo(fake_conn, req)) == [("b", 500)]


# --- Filtros Pro de quien no tiene Pro ---------------------------------------


class TestExPro:
    def _estado_pro(self):
        return dict(
            franjas_excluidas=[FranjaExcluida(dias=["lunes"], hora_inicio=time(8), hora_fin=time(22))],
            sedes_permitidas=["IN"],
            max_bache_horas=0,
            max_dias_semana=1,
            min_horas_dia=20,
            preferencias={100: {"profesores": ["Prof A"], "sede": "SI", "teorico_libre": True}},
        )

    def test_filtros_pro_ignorados(self, fake_conn, db):
        db()
        req = _req([100], _m("a"), _m("b", es_pro=False, **self._estado_pro()))
        assert len(armar_planes_grupo(fake_conn, req).planes) == 3

    def test_con_pro_si_aplican(self, fake_conn, db):
        db()
        req = _req([100], _m("a"), _m("b", es_pro=True, **self._estado_pro()))
        assert armar_planes_grupo(fake_conn, req).planes == []

    def test_dias_y_cupos_son_gratis(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a", es_pro=False, dias_excluidos=["lunes"], solo_con_cupos=True),
            _m("b"),
            _m("c"),
        )
        assert _comunes(armar_planes_grupo(fake_conn, req)) == [(1003,)]

    def test_catedra_y_comision_ignoradas_fuera_de_anuales(self, fake_conn, db):
        db()
        req = _req(
            [100],
            _m("a"),
            _m("b", es_pro=False, preferencias={100: {"catedra_id": 1, "comision_codigo": "01"}}),
        )
        assert len(armar_planes_grupo(fake_conn, req).planes) == 3

    def test_catedra_y_comision_gratis_en_anuales(self, fake_conn, db):
        db(anuales=[100])
        req = _req(
            [100],
            _m("a"),
            _m("b", es_pro=False, preferencias={100: {"catedra_id": 1, "comision_codigo": "01"}}),
        )
        assert _comunes(armar_planes_grupo(fake_conn, req)) == [(1001,)]

    def test_propias_de_ex_pro_sin_filtros(self, fake_conn, db):
        db(anuales=[400])
        req = _req(
            [100],
            _m(
                "a",
                es_pro=False,
                propias=[
                    {"codigo": 300, "profesores": [], "catedra_id": 3, "comision_codigo": "01"},
                    {"codigo": 400, "catedra_id": 4, "comision_codigo": "01", "teorico_libre": True},
                ],
            ),
        )
        resp = armar_planes_grupo(fake_conn, req)
        # 300 vuelve a tener todas; 400 es anual y conserva la comisión 01 (4001).
        assert resp.sin_opciones == []
        assert all(comp[1].cursos[0].id == 4001 for p in resp.planes for comp in p.por_miembro["a"])
        assert {comp[0].cursos[0].id for p in resp.planes for comp in p.por_miembro["a"]} == {3001, 3002}

    def test_no_consulta_anuales_si_no_hace_falta(self, fake_conn, db):
        db()
        armar_planes_grupo(
            fake_conn,
            _req([100], _m("a", preferencias={100: {"catedra_id": 1}}), _m("b", es_pro=False)),
        )
        assert not any("where anual" in sql.lower() for sql, _ in fake_conn.executed)


# --- sin_opciones ------------------------------------------------------------


class TestSinOpciones:
    def test_junta_todas_las_causas(self, fake_conn, db):
        db()
        req = _req(
            [100, 999],
            _m("a", propias=[{"codigo": 300, "profesores": []}]),
            _m("b", preferencias={100: {"profesores": []}}),
        )
        resp = armar_planes_grupo(fake_conn, req)
        assert resp.planes == [] and resp.total_generados == 0
        assert _sin(resp) == [("b", 100), (None, 999), ("a", 300)]


# --- Búsqueda: determinismo, completaciones, límites -------------------------


class TestBusqueda:
    def _req_propias(self, solicitante="a", **kw):
        return _req(
            [100],
            _m("a", propias=[{"codigo": 600}]),
            _m("b", propias=[{"codigo": 600}]),
            solicitante=solicitante,
            **kw,
        )

    def test_hasta_5_completaciones_para_quien_pide(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, self._req_propias())
        assert all(len(p.por_miembro["a"]) == 5 for p in resp.planes)
        assert all(len(p.por_miembro["b"]) == 1 for p in resp.planes)
        # Distintas entre sí.
        assert len(set(_propias(resp.planes[0], "a"))) == 5

    def test_las_5_son_de_quien_pide(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, self._req_propias(solicitante="b"))
        assert all(len(p.por_miembro["b"]) == 5 for p in resp.planes)
        assert all(len(p.por_miembro["a"]) == 1 for p in resp.planes)

    def test_por_miembro_respeta_el_orden_de_miembros(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, self._req_propias(solicitante="a"))
        assert list(resp.planes[0].por_miembro) == ["a", "b"]

    def test_determinismo(self, fake_conn, db):
        db()
        req = _req([100, 200], _m("a", propias=[{"codigo": 300}, {"codigo": 400}]), _m("b"))
        r1 = armar_planes_grupo(fake_conn, req)
        r2 = armar_planes_grupo(fake_conn, req)
        assert r1.model_dump() == r2.model_dump()

    def test_max_planes(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, _req([100, 200], _m("a"), _m("b"), max_planes=2))
        assert len(resp.planes) == 2 and resp.truncado is False

    def test_round_robin_rota_la_comun_que_cambia(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, _req([100, 200], _m("a"), _m("b")))
        combos = _comunes(resp)
        cambia = [
            next(i for i in range(2) if a[i] != b[i]) for a, b in zip(combos, combos[1:])
        ]
        assert cambia[:2] == [0, 1]

    def _req_imposible(self):
        # Con 100 + 300 + 400 no hay forma de cursar en 4 días distintos.
        return _req(
            [100],
            _m("a", min_dias_semana=4, propias=[{"codigo": 300}, {"codigo": 400}]),
            _m("b"),
        )

    def test_tope_por_completar_saltea_el_combo_y_marca_truncado(
        self, fake_conn, db, monkeypatch
    ):
        db()
        monkeypatch.setattr(planes, "MAX_EXAMINADOS_POR_COMPLETAR", 1)
        resp = armar_planes_grupo(fake_conn, self._req_imposible())
        assert resp.planes == [] and resp.truncado is True
        # Se siguió con los demás combos comunes en vez de cortar.
        assert resp.total_generados == 3

    def test_sin_tope_la_misma_busqueda_es_exhaustiva(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, self._req_imposible())
        assert resp.planes == [] and resp.truncado is False

    def test_tope_con_completaciones_no_trunca(self, fake_conn, db, monkeypatch):
        db()
        monkeypatch.setattr(planes, "MAX_EXAMINADOS_POR_COMPLETAR", 3)
        req = _req([100], _m("a", propias=[{"codigo": 600}]), _m("b"))
        resp = armar_planes_grupo(fake_conn, req)
        assert resp.truncado is False and len(resp.planes) == 3
        assert all(len(p.por_miembro["a"]) == 3 for p in resp.planes)

    def test_truncado_por_tiempo(self, fake_conn, db, monkeypatch):
        db()
        reloj = iter(range(100))
        monkeypatch.setattr(planes, "monotonic", lambda: next(reloj))
        monkeypatch.setattr(planes, "PRESUPUESTO_GRUPO_S", 2.5)
        resp = armar_planes_grupo(fake_conn, _req([100], _m("a"), _m("b")))
        # deadline = 2.5; se chequea antes de cada combo común: 1 y 2 pasan, 3 no.
        assert resp.truncado is True and len(resp.planes) == 2

    def test_sin_truncar_cuando_se_recorre_todo(self, fake_conn, db):
        db()
        resp = armar_planes_grupo(fake_conn, _req([100, 200], _m("a"), _m("b")))
        assert resp.truncado is False and resp.total_generados == 6


class TestRelojEnCombosComunesSolapados:
    def test_corta_aunque_ningun_combo_comun_salga(self, fake_conn, monkeypatch):
        # 400 combos comunes que se solapan todos: el loop principal no recibe
        # ninguno, así que el reloj lo tiene que chequear el contador de intentos.
        setup_grupo_db(fake_conn, [
            _com(materia * 100 + i, materia, materia, "lunes", 10, 12)
            for materia in (7, 8)
            for i in range(20)
        ])
        reloj = iter(range(1000))
        monkeypatch.setattr(planes, "monotonic", lambda: next(reloj))
        monkeypatch.setattr(planes, "PRESUPUESTO_GRUPO_S", 0)
        resp = armar_planes_grupo(fake_conn, _req([7, 8], _m("a"), _m("b")))
        assert resp.planes == [] and resp.truncado is True
        assert resp.total_generados == 256
