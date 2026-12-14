"""Diagnóstico de un grupo sin planes: se afloja de a una restricción y se
rankea por cuántos planes aparecen. Usa los datos de `test_planes_grupo`:

- 100: lunes 10-12 (1001), martes 10-12 (1002), miércoles 10-12 en IN (1003).
- 300: lunes 10-12 (3001), viernes 10-12 sin cupos (3002).
- 200: lunes 14-16 (2001), jueves 10-12 (2002)."""

from __future__ import annotations

from fastapi import HTTPException
import pytest

from api import planes
from api.planes import diagnosticar_grupo
from tests.test_planes_grupo import CATALOGO, OBLIGA, ROWS, _m, _req
from tests.conftest import setup_grupo_db


@pytest.fixture
def db(fake_conn):
    return setup_grupo_db(fake_conn, ROWS, obliga_rows=OBLIGA, catalogo_rows=CATALOGO)


def _sug(resp):
    return [(s.tipo, s.uid, s.codigo, s.filtro, s.planes) for s in resp.sugerencias]


class TestRanking:
    def test_dias_cruzados(self, fake_conn, db):
        # a sólo puede el lunes, b no puede el lunes: 100 no le sirve a los dos.
        req = _req(
            [100],
            _m("a", dias_excluidos=["martes", "miercoles"]),
            _m("b", dias_excluidos=["lunes"]),
        )
        resp = diagnosticar_grupo(fake_conn, req)
        assert _sug(resp) == [
            ("filtro", "a", None, "dias_excluidos", 2),
            ("filtro", "b", None, "dias_excluidos", 1),
        ]
        assert resp.completo

    def test_empate_primero_lo_de_quien_pide_y_lo_menos_drastico(self, fake_conn, db):
        # b fija 100 en lunes; la propia 300 de a sólo puede el lunes a la
        # misma hora (excluye viernes).
        req = _req(
            [100],
            _m("a", dias_excluidos=["viernes"], propias=[{"codigo": 300}]),
            _m("b", dias_excluidos=["martes", "miercoles"]),
        )
        resp = diagnosticar_grupo(fake_conn, req)
        assert _sug(resp) == [
            ("filtro", "b", None, "dias_excluidos", 2),
            ("filtro", "a", None, "dias_excluidos", 1),
            ("propia", "a", 300, None, 1),
        ]

    def test_preferencia_en_comun(self, fake_conn, db):
        req = _req(
            [100],
            _m("a", dias_excluidos=["lunes"]),
            _m("b", preferencias={100: {"profesores": ["Prof A"]}}),
        )
        resp = diagnosticar_grupo(fake_conn, req)
        assert ("preferencia", "b", 100, None, 2) in _sug(resp)

    def test_sacar_una_comun(self, fake_conn, db):
        # 200 sólo puede lunes 14-16 o jueves; a no puede ninguno de los dos días.
        req = _req(
            [100, 200],
            _m("a", dias_excluidos=["lunes", "jueves"]),
            _m("b"),
        )
        sug = _sug(diagnosticar_grupo(fake_conn, req))
        assert ("comun", None, 200, None, 2) in sug

    def test_no_sugiere_dejar_el_grupo_sin_materias(self, fake_conn, db):
        req = _req([100], _m("a", dias_excluidos=["lunes", "martes", "miercoles"]), _m("b"))
        sug = _sug(diagnosticar_grupo(fake_conn, req))
        assert all(t != "comun" for t, *_ in sug)
        assert sug == [("filtro", "a", None, "dias_excluidos", 3)]

    def test_aflojar_uno_solo_no_alcanza(self, fake_conn, db):
        bloqueados = {"dias_excluidos": ["lunes", "martes", "miercoles"]}
        req = _req([100], _m("a", **bloqueados), _m("b", **bloqueados))
        # Cada uno bloquea por su cuenta: sacar lo de uno deja al otro.
        assert diagnosticar_grupo(fake_conn, req).sugerencias == []

    def test_corta_en_el_maximo_de_sugerencias(self, fake_conn, db, monkeypatch):
        monkeypatch.setattr(planes, "DIAGNOSTICO_SUGERENCIAS", 1)
        req = _req(
            [100],
            _m("a", dias_excluidos=["martes", "miercoles"]),
            _m("b", dias_excluidos=["lunes"]),
        )
        assert _sug(diagnosticar_grupo(fake_conn, req)) == [
            ("filtro", "a", None, "dias_excluidos", 2)
        ]


class TestReglas:
    def test_filtro_pro_de_un_free_no_se_sugiere(self, fake_conn, db):
        # La franja de b se ignora (no tiene Pro): no puede ser lo que traba.
        req = _req(
            [100],
            _m("a", dias_excluidos=["lunes", "martes", "miercoles"]),
            _m(
                "b",
                es_pro=False,
                franjas_excluidas=[
                    {"dias": ["lunes"], "hora_inicio": "08:00", "hora_fin": "13:00"}
                ],
            ),
        )
        sug = _sug(diagnosticar_grupo(fake_conn, req))
        assert all(u != "b" for _, u, *_ in sug)

    def test_tope_marca_mas(self, fake_conn, db, monkeypatch):
        monkeypatch.setattr(planes, "DIAGNOSTICO_TOPE", 2)
        req = _req([100], _m("a", dias_excluidos=["lunes", "martes", "miercoles"]), _m("b"))
        (s,) = diagnosticar_grupo(fake_conn, req).sugerencias
        assert s.planes == 2 and s.mas is True

    def test_sin_presupuesto_no_prueba_y_avisa(self, fake_conn, db, monkeypatch):
        monkeypatch.setattr(planes, "DIAGNOSTICO_PRESUPUESTO_S", 0)
        req = _req([100], _m("a", dias_excluidos=["lunes", "martes", "miercoles"]), _m("b"))
        resp = diagnosticar_grupo(fake_conn, req)
        assert resp.sugerencias == [] and resp.completo is False

    def test_lee_la_oferta_una_sola_vez(self, fake_conn, db):
        req = _req(
            [100],
            _m("a", dias_excluidos=["martes", "miercoles"], sedes_permitidas=["HY"]),
            _m("b", dias_excluidos=["lunes"], max_bache_horas=2),
        )
        diagnosticar_grupo(fake_conn, req)
        fetches = [sql for sql, _ in fake_conn.executed if "FROM materias m" in sql]
        assert len(fetches) == 1


class TestEndpoint:
    def test_solo_lectura_403(self, monkeypatch, fake_pool, fake_conn):
        import api.grupos as grupos
        from tests.test_grupos import GID, YO, _grupo, _miembro, _status

        monkeypatch.setattr("api.grupos.pool", fake_pool)
        _grupo(fake_conn, miembros=[_miembro("uid-yo"), _miembro("uid-a")])
        with pytest.raises(HTTPException) as exc:
            grupos.diagnostico_grupo(GID, user=YO)
        assert _status(exc) == (403, "solo_lectura")

    def test_arma_el_request_como_generar(self, monkeypatch, fake_pool, fake_conn):
        import api.grupos as grupos
        from tests.test_grupos import GID, YO, _grupo, _materia, _miembro

        monkeypatch.setattr("api.grupos.pool", fake_pool)
        _grupo(
            fake_conn,
            miembros=[_miembro("uid-yo", es_pro=True), _miembro("uid-a")],
            materias=[_materia(100), _materia(200, con_oferta=False)],
        )
        visto = {}

        def _fake(conn, req):
            visto["req"] = req
            return planes.DiagnosticoGrupo(sugerencias=[])

        monkeypatch.setattr(grupos, "diagnosticar_grupo", _fake)
        grupos.diagnostico_grupo(GID, user=YO)
        assert visto["req"].comunes == [100]
        assert visto["req"].solicitante_uid == "uid-yo"
