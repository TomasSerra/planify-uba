-- Schema de PostgreSQL para horarios de la Facultad de Psicología (UBA).
-- Ejecutar contra una DB recién creada:  psql horarios < schema.sql

-- Carreras de la facultad. El slug se mapea desde el id del tab del HTML de
-- academica.psi.uba.ar (PS/PR/LM/TE) en el scraper.
CREATE TABLE IF NOT EXISTS carreras (
    slug        TEXT PRIMARY KEY,
    nombre      TEXT NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO carreras (slug, nombre, sort_order) VALUES
    ('licenciatura-psicologia',    'Licenciatura en Psicología',          1),
    ('profesorado-psicologia',     'Profesorado en Psicología',           2),
    ('licenciatura-musicoterapia', 'Licenciatura en Musicoterapia',       3),
    ('licenciatura-terap-ocup',    'Licenciatura en Terapia Ocupacional', 4)
ON CONFLICT (slug) DO NOTHING;

-- `anual` marca las materias que se cursan todo el año. La fuente sólo las
-- publica en el índice de inscripción del 1er cuatrimestre, así que en el 2do
-- desaparecen: sin este flag el sweep del scraper las daría de baja y no se
-- podrían sumar a un plan. Ver `MATERIAS_ANUALES` en scraper/config.py.
-- `oferta_congelada` marca que los datos publicados de la materia son los de un
-- cuatrimestre anterior. Sólo les pasa a las anuales, y el scraper lo deriva del
-- mismo hecho que las exime del sweep: la fuente dejó de publicarlas. `anual` es
-- configuración (la escribe MATERIAS_ANUALES); esta es estado observado.
CREATE TABLE IF NOT EXISTS materias (
    codigo            INTEGER PRIMARY KEY,
    nombre            TEXT NOT NULL,
    carrera           TEXT REFERENCES carreras(slug),
    anual             BOOLEAN NOT NULL DEFAULT FALSE,
    oferta_congelada  BOOLEAN NOT NULL DEFAULT FALSE
);

-- Para DBs preexistentes (Neon) que ya tenían materias sin la columna.
ALTER TABLE materias ADD COLUMN IF NOT EXISTS carrera TEXT REFERENCES carreras(slug);
ALTER TABLE materias ADD COLUMN IF NOT EXISTS anual BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE materias ADD COLUMN IF NOT EXISTS oferta_congelada BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_materias_carrera ON materias(carrera);

-- `vigente` marca si la cátedra figura en la oferta del cuatrimestre actual.
-- El scraper la apaga (nunca borra) cuando desaparece del índice de la fuente,
-- y la vuelve a prender sola si reaparece. Las cátedras no vigentes se excluyen
-- del armado de planes pero siguen visibles en reseñas: los `cursos` viejos se
-- conservan justamente para eso (validar el profesor de una reseña).
CREATE TABLE IF NOT EXISTS catedras (
    id              INTEGER PRIMARY KEY,
    materia_codigo  INTEGER NOT NULL REFERENCES materias(codigo),
    numero          TEXT,
    titular         TEXT,
    cuatrimestre    TEXT,
    vigente         BOOLEAN NOT NULL DEFAULT TRUE,
    last_seen_at    TIMESTAMPTZ
);

-- Para DBs preexistentes (Neon). DEFAULT TRUE deja toda fila existente vigente,
-- así que agregar la columna no cambia el comportamiento de la app hasta que el
-- scraper corra su primer sweep.
ALTER TABLE catedras ADD COLUMN IF NOT EXISTS vigente BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE catedras ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'tipo_curso') THEN
        CREATE TYPE tipo_curso AS ENUM ('teorico', 'seminario', 'comision');
    END IF;
END$$;

-- `parte_de_id` modela las comisiones que la fuente publica en varias filas: la
-- primera trae el número, las vacantes y el `obligatorio`; las siguientes vienen
-- con la celda de código vacía y son encuentros adicionales de esa MISMA comisión
-- (a veces otro profesor, aula o día). Al anotarte te anotás a todos y el cupo es
-- uno solo. Las partes se guardan como filas de cursos con el mismo `codigo` que
-- su principal y `parte_de_id` apuntando a ella; NULL = es la fila principal.
CREATE TABLE IF NOT EXISTS cursos (
    id              BIGSERIAL PRIMARY KEY,
    catedra_id      INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
    tipo            tipo_curso NOT NULL,
    codigo          TEXT NOT NULL,
    dia             TEXT,
    hora_inicio     TIME,
    hora_fin        TIME,
    profesor        TEXT,
    vacantes        INTEGER,
    obligatorio     TEXT,
    aula            TEXT,
    sede            TEXT,
    observaciones   TEXT,
    parte_de_id     BIGINT REFERENCES cursos(id) ON DELETE CASCADE
    -- (catedra_id, tipo, codigo) NO es único: la fuente puede listar dos
    -- teóricos "I" con co-titulares en bloques consecutivos. Y ahora tampoco lo
    -- es por las partes, que comparten el código de su principal.
);

-- Para DBs preexistentes (Neon). NULL en toda fila existente = todas principales,
-- así que agregar la columna no cambia nada hasta que el scraper corra.
ALTER TABLE cursos ADD COLUMN IF NOT EXISTS parte_de_id BIGINT
    REFERENCES cursos(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_cursos_dia       ON cursos(dia);
CREATE INDEX IF NOT EXISTS idx_cursos_catedra   ON cursos(catedra_id);
CREATE INDEX IF NOT EXISTS idx_cursos_parte_de  ON cursos(parte_de_id)
    WHERE parte_de_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_catedras_materia ON catedras(materia_codigo);
-- Índice parcial para las lecturas del armado de planes, que siempre filtran por
-- vigencia. El índice completo de arriba sigue sirviendo a las queries de reseñas,
-- que a propósito NO filtran.
CREATE INDEX IF NOT EXISTS idx_catedras_materia_vigente
    ON catedras(materia_codigo) WHERE vigente;

-- Relación many-to-many: una comisión obliga a 0, 1 o 2 cursos (teórico y/o
-- seminario) de la misma cátedra. Resuelta por el scraper a partir del campo
-- cursos.obligatorio. Casos como "I - A", "J - I" (orden invertido) o "IV - II"
-- (dos teóricos) se modelan uniformemente como filas en esta tabla.
CREATE TABLE IF NOT EXISTS comision_obliga (
    comision_id BIGINT NOT NULL REFERENCES cursos(id) ON DELETE CASCADE,
    obliga_a_id BIGINT NOT NULL REFERENCES cursos(id) ON DELETE CASCADE,
    PRIMARY KEY (comision_id, obliga_a_id),
    CHECK (comision_id <> obliga_a_id)
);

CREATE INDEX IF NOT EXISTS idx_comision_obliga_obliga_a ON comision_obliga(obliga_a_id);

-- Subscripciones: registro de pagos vía Mercado Pago. clerk_user_id es FK lógica
-- (no hay tabla users propia: Firebase Auth es la fuente de verdad). El nombre
-- "clerk_user_id" es histórico y se mantiene por compatibilidad: hoy almacena
-- el uid de Firebase como string opaco. mp_external_reference y mp_payment_id
-- UNIQUE dan idempotencia ante webhook duplicado (MP reintenta y a veces manda
-- el mismo payment con distinto request).
CREATE TABLE IF NOT EXISTS subscriptions (
    id                     BIGSERIAL PRIMARY KEY,
    clerk_user_id          TEXT NOT NULL,
    valid_from             TIMESTAMPTZ NOT NULL,
    valid_until            TIMESTAMPTZ NOT NULL,
    mp_payment_id          TEXT UNIQUE,
    mp_external_reference  TEXT UNIQUE,
    amount_ars             NUMERIC(10, 2),
    -- Comisión que se queda MP (suma de fee_details con fee_payer=collector) y
    -- neto acreditado (transaction_details.net_received_amount). mp_fee_details
    -- guarda el array crudo para desglosar después sin re-consultar la API de MP.
    mp_fee_ars             NUMERIC(10, 2),
    mp_net_received_ars    NUMERIC(10, 2),
    mp_fee_details         JSONB,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS mp_fee_ars NUMERIC(10, 2);
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS mp_net_received_ars NUMERIC(10, 2);
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS mp_fee_details JSONB;

CREATE INDEX IF NOT EXISTS idx_subs_user_until
    ON subscriptions(clerk_user_id, valid_until DESC);

-- Planes guardados como favoritos por usuarios Pro. plan_data almacena el Plan
-- tal cual lo devuelve /planes (snapshot en JSON: los cursos cambian entre
-- cuatrimestres, no tiene sentido FKearlo a cursos.id). clerk_user_id: mismo
-- comentario que en subscriptions — hoy guarda el uid de Firebase.
CREATE TABLE IF NOT EXISTS favorite_plans (
    id              BIGSERIAL PRIMARY KEY,
    clerk_user_id   TEXT NOT NULL,
    plan_data       JSONB NOT NULL,
    -- Snapshot de los filtros (días excluidos, franjas, sedes, selección por
    -- materia) que el usuario tenía al guardar. Se muestran en la card de la
    -- página de favoritos.
    filters_data    JSONB,
    -- El nombre y la descripción se pueden omitir al guardar.
    nombre          TEXT,
    descripcion     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_favorites_user
    ON favorite_plans(clerk_user_id, created_at DESC);

-- Mapeo external_reference -> init_point para el QR de pago mobile. El QR
-- codifica una URL nuestra (/pago-qr/:ref) en vez de la init_point directa de
-- MP — así la app de Mercado Pago no procesa el QR in-app (caso en que el
-- webhook nunca se dispara) y queda obligado el flujo por navegador.
CREATE TABLE IF NOT EXISTS pending_checkouts (
    external_reference TEXT PRIMARY KEY,
    init_point         TEXT NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Perfil mínimo del usuario logueado (Firebase uid). Se materializa una fila
-- cuando el usuario elige carrera o setea su nombre por primera vez. Ambas
-- columnas son nullables: se pide nombre primero y carrera después, así que la
-- fila puede existir con solo una de las dos.
CREATE TABLE IF NOT EXISTS user_profile (
    uid         TEXT PRIMARY KEY,
    carrera     TEXT REFERENCES carreras(slug),
    nombre      TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Para DBs preexistentes (Neon) creadas antes de tener nombre / con carrera NOT NULL.
ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS nombre TEXT;
ALTER TABLE user_profile ALTER COLUMN carrera DROP NOT NULL;

-- Amigos (PLA-50). `username` se guarda siempre en minúsculas y lo genera /me
-- la primera vez desde el nombre; `username_confirmado` se prende cuando el
-- usuario lo elige o lo confirma (dispara el modal la primera vez en Amigos).
-- `invite_code` es el secreto del link /i/:code: restablecerlo invalida el viejo.
ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS username_confirmado BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS username_changes TIMESTAMPTZ[] NOT NULL DEFAULT '{}';
ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS invite_code TEXT;
ALTER TABLE user_profile ADD COLUMN IF NOT EXISTS photo_url TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS user_profile_username_key ON user_profile (username);
CREATE UNIQUE INDEX IF NOT EXISTS user_profile_invite_code_key ON user_profile (invite_code);

-- Solicitudes de amistad pendientes. Aceptar, rechazar o cancelar borra la fila.
CREATE TABLE IF NOT EXISTS friend_requests (
    from_uid    TEXT NOT NULL,
    to_uid      TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (from_uid, to_uid),
    CHECK (from_uid <> to_uid)
);
CREATE INDEX IF NOT EXISTS friend_requests_to_uid_idx ON friend_requests (to_uid);

-- Una fila por par, con el par ordenado. El orden lo calcula siempre Postgres
-- (LEAST/GREATEST en el INSERT): ordenar en Python usaría otra collation que la
-- del CHECK y los uids de Firebase mezclan mayúsculas y minúsculas.
CREATE TABLE IF NOT EXISTS friendships (
    uid_a       TEXT NOT NULL,
    uid_b       TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (uid_a, uid_b),
    CHECK (uid_a < uid_b)
);
CREATE INDEX IF NOT EXISTS friendships_uid_b_idx ON friendships (uid_b);

-- Grupos para armar planes juntos (PLA-50). `created_by` es el admin: al salir
-- se transfiere a otro integrante, y el grupo se borra cuando no queda nadie.
-- La carrera es la del creador y define qué materias se pueden sumar.
CREATE TABLE IF NOT EXISTS plan_groups (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre      TEXT,
    carrera     TEXT NOT NULL REFERENCES carreras(slug),
    created_by  TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- `estado` = filtros, preferencias por materia en común y materias propias de
-- cada integrante (modelo `EstadoMiembro`, validado en el API). `last_seen_at`
-- NULL = nunca abrió el grupo; cualquier cambio de otro posterior a esa fecha
-- cuenta como novedad.
CREATE TABLE IF NOT EXISTS plan_group_members (
    group_id           UUID NOT NULL REFERENCES plan_groups(id) ON DELETE CASCADE,
    uid                TEXT NOT NULL,
    joined_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    estado             JSONB NOT NULL DEFAULT '{}'::jsonb,
    estado_updated_at  TIMESTAMPTZ,
    last_seen_at       TIMESTAMPTZ,
    PRIMARY KEY (group_id, uid)
);
CREATE INDEX IF NOT EXISTS plan_group_members_uid_idx ON plan_group_members (uid);

-- Secreto del link /g/:code: quien lo abre entra al grupo sin ser amigo de
-- nadie. Se genera lazy la primera vez que un integrante Pro abre el grupo.
ALTER TABLE plan_groups ADD COLUMN IF NOT EXISTS invite_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS plan_groups_invite_code_key ON plan_groups (invite_code);

-- Materias en común, una fila por materia: agregar y sacar son atómicos y dos
-- integrantes editando a la vez no se pisan.
CREATE TABLE IF NOT EXISTS plan_group_materias (
    group_id        UUID NOT NULL REFERENCES plan_groups(id) ON DELETE CASCADE,
    materia_codigo  INTEGER NOT NULL REFERENCES materias(codigo),
    added_by        TEXT NOT NULL,
    added_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, materia_codigo)
);

-- Planes votados ("Me sirve"). `plan_key` = ids de los cursos de la parte en
-- común, ordenados: identifica el plan aunque se regenere. `plan_data` es la
-- foto de esa parte común al votar, así el plan elegido se sigue viendo aunque
-- cambien la oferta o las materias del grupo. Queda aunque se quede sin votos:
-- lo borra a mano quien lo guardó o el admin.
CREATE TABLE IF NOT EXISTS plan_group_planes (
    group_id    UUID NOT NULL REFERENCES plan_groups(id) ON DELETE CASCADE,
    plan_key    TEXT NOT NULL,
    plan_data   JSONB NOT NULL,
    -- Quién lo guardó en el grupo ("Plan de Ana"). NULL en los previos a guardarlo.
    created_by  TEXT,
    -- Nombre que le puso cualquier integrante. NULL = se muestra "Plan de Ana".
    nombre      TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, plan_key)
);
ALTER TABLE plan_group_planes ADD COLUMN IF NOT EXISTS nombre TEXT;

-- valor: 1 = "Me sirve", -1 = "No me sirve". Elegido = un plan con like de
-- todos los integrantes actuales; el dislike sólo informa. Salir del grupo
-- borra los votos de esa persona.
CREATE TABLE IF NOT EXISTS plan_group_votos (
    group_id    UUID NOT NULL,
    plan_key    TEXT NOT NULL,
    uid         TEXT NOT NULL,
    valor       SMALLINT NOT NULL DEFAULT 1 CHECK (valor IN (1, -1)),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, plan_key, uid),
    FOREIGN KEY (group_id, plan_key)
        REFERENCES plan_group_planes(group_id, plan_key) ON DELETE CASCADE
);

-- Reseñas de cátedras dejadas por la comunidad. Se atan a catedra_id (PK entero
-- estable que viene de la fuente; el scraper hace upsert y nunca borra cátedras,
-- así que las reseñas sobreviven entre cuatrimestres). Una reseña por usuario por
-- cátedra (UNIQUE). clerk_user_id: mismo comentario histórico que en las otras
-- tablas — hoy guarda el uid de Firebase. Las reseñas se muestran anónimas: el
-- uid sólo sirve para el UNIQUE y para que el autor edite/borre la suya.
CREATE TABLE IF NOT EXISTS catedra_reviews (
    id             BIGSERIAL PRIMARY KEY,
    catedra_id     INTEGER NOT NULL REFERENCES catedras(id) ON DELETE CASCADE,
    clerk_user_id  TEXT NOT NULL,
    -- Nota de la CÁTEDRA (obligatoria).
    rating         SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment        TEXT,
    -- Profesor reseñado (de las comisiones de la cátedra) y su nota, opcionales:
    -- o van los dos o ninguno. Independiente del rating de la cátedra.
    profesor       TEXT,
    profesor_rating SMALLINT CHECK (profesor_rating BETWEEN 1 AND 5),
    anio           SMALLINT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (catedra_id, clerk_user_id),
    CHECK ((profesor IS NULL) = (profesor_rating IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_catedra_reviews_catedra
    ON catedra_reviews(catedra_id, created_at DESC);

-- Progreso del plan de estudio por usuario y carrera. El plan (ciclos, materias,
-- correlativas) vive en JSONs estáticos del FE; acá sólo se guarda el estado de
-- cada materia, identificada por el slug `materia_id` de ese JSON. El BE no
-- valida que el id exista en el plan: editar el JSON no requiere deploy del API
-- y el FE ignora los ids huérfanos. `pendiente` no se guarda (ausencia de fila).
CREATE TABLE IF NOT EXISTS plan_estudio_progreso (
    uid         TEXT NOT NULL,
    carrera     TEXT NOT NULL REFERENCES carreras(slug),
    materia_id  TEXT NOT NULL,
    estado      TEXT NOT NULL CHECK (estado IN ('cursando', 'regularizada', 'aprobada')),
    -- Hasta 2 decimales: además de los botones 4–10, el FE deja cargar una nota
    -- libre ("Otro") para promedios de equivalencias, finales con decimales, etc.
    nota        NUMERIC(4, 2) CONSTRAINT plan_estudio_progreso_nota_check
                CHECK (nota BETWEEN 2 AND 10),
    -- Nombre libre para slots genéricos (electivas, prácticas).
    nombre      TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (uid, carrera, materia_id),
    CHECK (nota IS NULL OR estado = 'aprobada')
);

-- Migración: nota entera 4–10 → NUMERIC(4,2) 2–10.
ALTER TABLE plan_estudio_progreso ALTER COLUMN nota TYPE NUMERIC(4, 2);
ALTER TABLE plan_estudio_progreso DROP CONSTRAINT IF EXISTS plan_estudio_progreso_nota_check;
ALTER TABLE plan_estudio_progreso ADD CONSTRAINT plan_estudio_progreso_nota_check
    CHECK (nota BETWEEN 2 AND 10);

-- Bases locales con grupos creados antes de los likes/dislikes. Los votos
-- previos quedan como like.
ALTER TABLE plan_group_planes ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE plan_group_votos ADD COLUMN IF NOT EXISTS valor SMALLINT NOT NULL DEFAULT 1
    CHECK (valor IN (1, -1));
