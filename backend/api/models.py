from __future__ import annotations

import re
from datetime import datetime, time
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, field_validator, model_validator


class CursoSummary(BaseModel):
    id: int
    tipo: str
    codigo: str
    dia: str | None = None
    hora_inicio: time | None = None
    hora_fin: time | None = None
    aula: str | None = None


class CursoResponse(BaseModel):
    id: int
    catedra_id: int
    tipo: str
    codigo: str
    dia: str | None = None
    hora_inicio: time | None = None
    hora_fin: time | None = None
    profesor: str | None = None
    vacantes: int | None = None
    obligatorio: str | None = None
    aula: str | None = None
    sede: str | None = None
    observaciones: str | None = None
    # Si no es None, esta fila es otro encuentro del curso con ese id (misma
    # comisión publicada en varias filas), no un curso que se pueda elegir aparte.
    parte_de_id: int | None = None
    # None para cursos no-comisión; lista (posiblemente vacía) para comisiones.
    # En /cursos solo se popula cuando se pide ?incluir=obliga.
    obliga_a: list[CursoSummary] | None = None


class CursoListItem(CursoResponse):
    materia_codigo: int
    materia_nombre: str


class CatedraSummary(BaseModel):
    id: int
    numero: str | None = None
    titular: str | None = None
    cuatrimestre: str | None = None
    vigente: bool = True


class CatedraDetail(BaseModel):
    id: int
    materia_codigo: int
    materia_nombre: str
    numero: str | None = None
    titular: str | None = None
    cuatrimestre: str | None = None
    vigente: bool = True
    cursos: list[CursoResponse]


class MateriaListItem(BaseModel):
    codigo: int
    nombre: str
    # Se cursa todo el año. El FE la usa para liberar los filtros de cátedra y
    # comisión (que en el resto de las materias son Pro).
    anual: bool = False
    # Total histórico de cátedras. Lo consume el buscador de reseñas, que debe
    # seguir encontrando materias que ya no se dictan.
    cant_catedras: int
    # Cátedras que se dictan este cuatrimestre. El selector del armador de planes
    # usa este; en 0 la materia no se ofrece y se oculta de esa lista.
    cant_catedras_vigentes: int = 0


class MateriaDetail(BaseModel):
    codigo: int
    nombre: str
    catedras: list[CatedraSummary]


class ComisionOpcion(BaseModel):
    codigo: str
    profesor: str | None = None
    sede: str | None = None


class CatedraOpcion(BaseModel):
    id: int
    numero: str | None = None
    titular: str | None = None
    cuatrimestre: str | None = None
    # Se dicta este cuatrimestre. El endpoint devuelve vigentes y no vigentes
    # (el diálogo de reseñas necesita las discontinuadas); filtra cada consumidor.
    vigente: bool = True
    profesores: list[str]  # profesores únicos de las comisiones de esta cátedra
    comisiones: list[ComisionOpcion]  # tuplas (profesor, sede) de sus comisiones
    # Si alguna comisión de la cátedra obliga un teórico / un seminario. El FE
    # muestra los toggles de "coincide con su práctico" sólo cuando hay obligación:
    # sin ella el teórico ya es libre y el seminario es optativo.
    obliga_teorico: bool = False
    obliga_seminario: bool = False
    # Reseñas de la cátedra (para mostrar estrellas en el selector del planner).
    avg_rating: float | None = None
    review_count: int = 0


class ProfesorRating(BaseModel):
    avg_rating: float | None = None
    review_count: int = 0


class MateriaOpciones(BaseModel):
    codigo: int
    nombre: str
    catedras: list[CatedraOpcion]
    # Promedio por profesor (clave = nombre), agregando profesor_rating de las
    # reseñas de todas las cátedras de la materia. Para mostrar una estrella +
    # nota en el selector de profesores.
    profesores_rating: dict[str, ProfesorRating] = {}


class HealthResponse(BaseModel):
    status: str
    db: str


class Carrera(BaseModel):
    slug: str
    nombre: str
    sedes: list[str] = []


# 3 a 20 caracteres, empieza y termina con letra o número; en el medio también
# punto y guion bajo (pero nunca `..`, ver motivo_username_invalido).
USERNAME_RE = re.compile(r"^[a-z0-9](?:[a-z0-9._]{1,18})[a-z0-9]$")
USERNAME_MAX = 20

# Rutas del FE y nombres que se prestan a hacerse pasar por la app.
USERNAMES_RESERVADOS = frozenset({
    "admin", "administrador", "root", "planify", "soporte", "support", "ayuda",
    "help", "api", "www", "mail", "staff", "moderador", "mod", "sistema",
    "system", "null", "undefined", "anonimo", "usuario", "amigos", "grupos",
    "invitaciones", "login", "signup", "pro", "uba", "facultad", "oficial",
    "official", "favoritos", "planes",
})

MotivoUsername = Literal["invalido", "reservado", "tomado"]


def normalizar_username(v: str) -> str:
    return v.strip().lstrip("@").lower()


def motivo_username_invalido(u: str) -> Literal["invalido", "reservado"] | None:
    """`u` ya normalizado. None = el formato es válido (no dice si está libre)."""
    if not USERNAME_RE.match(u) or ".." in u:
        return "invalido"
    if u in USERNAMES_RESERVADOS:
        return "reservado"
    return None


PHOTO_HOST_SUFIJO = ".googleusercontent.com"


class UserProfile(BaseModel):
    carrera: str | None = None
    nombre: str | None = None
    username: str | None = None
    username_confirmado: bool = False
    photo_url: str | None = None


class UpdateProfileRequest(BaseModel):
    carrera: str | None = None
    nombre: str | None = None
    username: str | None = None
    photo_url: str | None = None

    @field_validator("username")
    @classmethod
    def _clean_username(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = normalizar_username(v)
        motivo = motivo_username_invalido(v)
        if motivo == "invalido":
            raise ValueError(
                "El usuario tiene que tener entre 3 y 20 caracteres: letras, "
                "números, punto o guion bajo, sin empezar ni terminar con ellos."
            )
        if motivo == "reservado":
            raise ValueError("Ese nombre de usuario está reservado")
        return v

    @field_validator("photo_url")
    @classmethod
    def _clean_photo_url(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        # Sólo la foto de Google que copia el FE: la ve cualquiera que te
        # busque, y una URL propia permitiría loguear la IP de quien la carga.
        host = urlsplit(v).hostname or ""
        if (
            not v.startswith("https://")
            or len(v) > 1000
            or not host.endswith(PHOTO_HOST_SUFIJO)
        ):
            raise ValueError("photo_url inválida")
        return v

    @field_validator("nombre")
    @classmethod
    def _clean_nombre(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        if not v:
            raise ValueError("El nombre no puede estar vacío")
        return v[:100]

    @model_validator(mode="after")
    def _al_menos_uno(self) -> "UpdateProfileRequest":
        if all(
            v is None for v in (self.carrera, self.nombre, self.username, self.photo_url)
        ):
            raise ValueError("Se requiere al menos un campo")
        return self


class SubscriptionState(BaseModel):
    active: bool
    valid_until: datetime | None


class Me(BaseModel):
    carrera: str | None = None
    nombre: str | None = None
    username: str | None = None
    username_confirmado: bool = False
    invite_code: str | None = None
    photo_url: str | None = None
    subscription: SubscriptionState
    # Contadores para los badges de la barra lateral (no hay mail ni push).
    solicitudes_pendientes: int = 0
    grupos_con_novedades: int = 0


class UsernameDisponible(BaseModel):
    disponible: bool
    motivo: MotivoUsername | None = None
    sugerencias: list[str] = []


# Lo único que ve de vos alguien que no está en un grupo con vos.
class UsuarioPublico(BaseModel):
    uid: str
    nombre: str | None = None
    username: str | None = None
    carrera: str | None = None
    photo_url: str | None = None


Relacion = Literal["ninguna", "enviada", "recibida", "amigos"]


class UsuarioBusqueda(UsuarioPublico):
    relacion: Relacion


class AmigosResponse(BaseModel):
    amigos: list[UsuarioPublico]
    recibidas: list[UsuarioPublico]
    enviadas: list[UsuarioPublico]


class SolicitudCreate(BaseModel):
    uid: str


class SolicitudResponse(BaseModel):
    # enviada: queda pendiente. amigos: ya existía la inversa (o se aceptó) y
    # quedaron amigos ahora. ya_eran: no cambió nada.
    estado: Literal["enviada", "amigos", "ya_eran"]


class InvitacionPreview(BaseModel):
    usuario: UsuarioPublico
    es_pro: bool
    # None si quien abre el link no tiene sesión.
    relacion: Literal["ninguna", "enviada", "recibida", "amigos", "propio"] | None = None


class InvitacionAceptada(BaseModel):
    estado: Literal["amigos", "ya_eran"]
    usuario: UsuarioPublico


class ClientErrorReport(BaseModel):
    message: str
    kind: Literal["render", "onerror", "unhandledrejection", "api"]
    name: str | None = None
    stack: str | None = None
    component_stack: str | None = None
    url: str | None = None
    user_agent: str | None = None
    app_version: str | None = None

    # Truncamos los campos largos para no volcar payloads enormes en los logs.
    @field_validator("message", "stack", "component_stack")
    @classmethod
    def _truncate(cls, v: str | None) -> str | None:
        if v is not None and len(v) > 2000:
            return v[:2000] + "…[truncado]"
        return v
