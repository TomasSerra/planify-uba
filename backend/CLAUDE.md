# Backend — FastAPI + Postgres

API que sirve materias/cátedras/cursos y arma planes de cursada. Scraper aparte que siembra la DB. Auth con Firebase, pagos con Mercado Pago.

## Estructura

```
backend/
  api/
    main.py       endpoints + lifespan + CORS (incluye /carreras y /materias filtradas por carrera)
    auth.py       dependency current_user / optional_user (firebase-admin)
    me.py         GET /me (perfil + subscription + @usuario + contadores) + PATCH /me/profile + /usuarios/disponible
    amigos.py     búsqueda de usuarios, solicitudes, amistades e invitaciones por link
    grupos.py     grupos: integrantes, materias en común, estado por integrante, generación, votos, diagnóstico
    subs.py       helper has_active_subscription + _record_payment
    pagos.py      /pagos/checkout + webhook de Mercado Pago
    favoritos.py  CRUD de favoritos (sólo crear es Pro)
    plan_estudio.py  progreso del plan de estudio por usuario y carrera
    planes.py     algoritmo de armado (producto cartesiano + filtros + overlap check), en grupo y diagnóstico
    models.py     pydantic models compartidos
    db.py         psycopg connection pool
  scraper/
    main.py       entrypoint
    discover.py   listado de materias/cátedras
    parse.py      parsing HTML del sistema académico
    db.py         inserts idempotentes
    vigencia.py   guardas del sweep (lógica pura)
    vacantes.py         job horario que actualiza SOLO cursos.vacantes
    vacantes_guardas.py circuit breakers de ese job (lógica pura)
    http.py       cliente con retries/delay
    config.py
  schema.sql      DDL ejecutado al crear la DB
  Dockerfile      uvicorn --reload --reload-dir /app/api
  requirements.txt
  firebase-sa.json  (gitignored) service account de Firebase Admin para dev local
```

## Cómo corre

- `uvicorn api.main:app --host 0.0.0.0 --port 8000 --reload --reload-dir /app/api`. El volumen `./backend/api:/app/api` permite hot reload sin rebuild.
- Conexión via `DATABASE_URL` (psycopg pool, abierto en el lifespan).
- Auth: `_initialize_firebase()` ([api/auth.py](api/auth.py)) intenta en orden: (1) `GOOGLE_APPLICATION_CREDENTIALS` como path a un JSON (dev local en Docker, montado en `/run/secrets/firebase-sa.json`); (2) `_credentials_from_env()`, que arma el service account desde envs sueltas `FIREBASE_PROJECT_ID` / `FIREBASE_PRIVATE_KEY` / `FIREBASE_CLIENT_EMAIL` (+ opcionales) — este es el camino en **Vercel**, que no tiene filesystem persistente; (3) ADC puro como fallback.

## Tests

- `make install-test-deps` crea un venv en `backend/.venv` e instala pytest + deps (una vez).
- `make test` corre la suite en `backend/tests/`. Tests puros: sin Docker, sin DB real, sin red. Tarda <1s.
- `make install-hooks` cablea el hook pre-commit que corre los tests antes de cada commit. Bloquea el commit si alguno falla y lista cuáles fueron.
- Cobertura actual: amigos y @usuario (`test_amigos.py`, `test_usernames.py`), grupos (`test_grupos.py`, `test_planes_grupo.py`, `test_grupo_votos.py`, `test_grupo_diagnostico.py`), algoritmo de planes (todos los filtros + combinaciones), paywall Pro (`/planes` y `_request_uses_filters`), auth (Firebase mockeado), firma HMAC del webhook de MP, suscripciones (`has_active_subscription`, `_record_payment`, renovaciones, idempotencia), favoritos (gating Pro y aislamiento entre usuarios), guardas del sweep del scraper (`evaluar_sweep`).
- `FakeConn` no ejecuta SQL, así que los filtros que viven en el `WHERE` (como el de vigencia) sólo se pueden testear afirmando que el predicado sigue en el query. El filtrado real se verifica contra la DB local.
- DB mockeada con `FakeConn` en `backend/tests/conftest.py` (helpers `make_comision_row`, `make_obliga_row`, `setup_planes_db`). Firebase mockeado parcheando `_apps` antes del import + `monkeypatch` de `fb_auth.verify_id_token`.

## Load testing (k6)

Tests de carga en `backend/loadtest/` que le pegan a `POST /planes` **en producción** (es read-only y anónimo: no escribe datos ni toca Mercado Pago). Necesitan [k6](https://k6.io) instalado (`brew install k6`). Apuntan vía la env `API`; reparto fijo 80% planes de 3 materias / 20% de 4, y la mitad de cada grupo manda `solo_con_cupos` + excluir sábado (ambos filtros gratis, no gatean Pro — por eso corre todo sin token).

```
backend/loadtest/
  config.js      helpers + métricas custom + generador de reporte (compartido)
  realistic.js   50 usuarios escalonados en una ventana (~10-30s entre arribos)
  burst.js       pico de N concurrentes (default 100) en 4 olas
  reportes/      salidas (gitignored), con fecha en el nombre
```

| Comando | Qué hace |
| --- | --- |
| `API=https://planify-uni-api.vercel.app k6 run realistic.js` | Escenario realista. `VENTANA=60` achica la ventana de arribos (prueba rápida). |
| `API=... k6 run burst.js` | Pico de concurrencia. `VUS=200` sube el pico. |
| `API=... CARRERA=profesorado-psicologia k6 run realistic.js` | Otra carrera (default `licenciatura-psicologia`; ver `GET /carreras` para los slugs). |

Cada corrida deja en `reportes/` un `<escenario>-<fecha>.html` (veredicto PASÓ/FALLÓ + por qué falló con desglose de errores por código, sección Resumen simple y Detalle completo) y el `.json` crudo. Lo que más vale mirar en vivo: el gráfico de *connections* en Neon y los logs de función en Vercel (504/timeouts). El cuello de botella esperable no es CPU sino conexiones a Neon y cold starts de Vercel.

## Hosting

API en **Vercel** (Free) como FastAPI serverless ([docs](https://vercel.com/docs/frameworks/backend/fastapi)) — cada request es una invocación de función, no hay proceso uvicorn persistente. DB en **Neon** Postgres; `DATABASE_URL` debe apuntar al **endpoint pooled** (host con `-pooler`, PgBouncer) porque en serverless cada instancia abre su propio pool y las conexiones directas se agotan. Secrets del API en Vercel: `DATABASE_URL`, las `FIREBASE_*` (ver Auth), `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `APP_URL`, `APP_URL_BACKEND`. El `Dockerfile` quedó solo para dev local (Docker Compose); Vercel no lo usa.

## Endpoints

| Método | Path | Auth | Notas |
| --- | --- | --- | --- |
| GET | `/health` | — | Healthcheck DB. |
| GET | `/carreras` | — | Lista de carreras con sus sedes. |
| GET | `/materias?q=&carrera=` | — | Lista de materias con filtro substring, opcionalmente acotada a una carrera. Devuelve `cant_catedras` (histórico), `cant_catedras_vigentes` y `anual`. |
| GET | `/materias/{codigo}` | — | Materia + cátedras. |
| GET | `/materias/{codigo}/opciones` | — | Materia + cátedras + profesores únicos + `comisiones` (con `codigo`, para el filtro de Nro de comisión). Incluye cátedras no vigentes con `vigente=false`: lo consumen `MateriaCard.tsx` (filtra) y `ReviewDialog.tsx` (no filtra). Trae también `obliga_teorico` / `obliga_seminario` por cátedra (ver [Teórico y seminario libres](#teórico-y-seminario-libres)). |
| GET | `/catedras/{id}` | — | Cátedra + todos sus cursos con `obliga_a` resuelto. |
| GET | `/cursos?...&incluir_obliga=` | — | Búsqueda flexible. |
| POST | `/planes` | `optional_user` | Si el usuario es Pro, aplica filtros completos y cap 100. Si no, anula filtros y capea a 15. |
| GET | `/me` | `current_user` | Perfil (carrera, @usuario, link de invitación) + suscripción + `solicitudes_pendientes` y `grupos_con_novedades` (badges). Genera lazy el `username` y el `invite_code` si faltan. |
| PATCH | `/me/profile` | `current_user` | Carrera, nombre, `username` (409 si está tomado; prende `username_confirmado`) y `photo_url` (sólo `*.googleusercontent.com`: la ve cualquiera que te busque). |
| GET | `/usuarios/disponible?u=` | `current_user` | `{disponible, motivo, sugerencias}`. |
| GET | `/amigos` | `current_user` | `{amigos, recibidas, enviadas}`. |
| GET | `/usuarios/buscar?q=` | `current_user` | Prefijo de @usuario o substring de nombre; mín. 2 caracteres, máx. 20 resultados, con `relacion`. Sólo devuelve a quien confirmó su @usuario (`username_confirmado`), o sea a quien ya entró a Amigos. |
| POST / DELETE | `/amigos/solicitudes[/{uid}]`, `/amigos/solicitudes/{uid}/aceptar`, `/amigos/{uid}` | `current_user` | Enviar (30 por día; si ya había una inversa, amistad directa — con lock por par, así dos solicitudes cruzadas simultáneas también terminan en amistad), aceptar, rechazar/cancelar, eliminar amigo. |
| GET / POST | `/invitaciones/{code}`, `/invitaciones/{code}/aceptar` | — / `current_user` | Preview público de quién invita; aceptar = amigos al instante (idempotente). |
| GET / POST | `/grupos` | `current_user` | Listar los míos; crear es **Pro** (sólo con amigos, máx. 6). |
| GET / PATCH / DELETE | `/grupos/{gid}` | `current_user` | Detalle (marca `last_seen_at`) / renombrar (admin) / eliminar para todos (admin, 403 `solo_admin`; no pide Pro, como salir). |
| POST / DELETE | `/grupos/{gid}/miembros[/{uid}]` | `current_user` | Sumar (quien llama es Pro, sólo amigos suyos) / salir o sacar (admin). |
| GET / POST | `/grupos/invitacion/{code}`, `/grupos/invitacion/{code}/unirse` | — / `current_user` | Link del grupo: preview público (nombre, integrantes, `lleno`, `solo_lectura`) / unirse sin ser amigo de nadie (idempotente; 409 `max_integrantes`, 403 `solo_lectura`). Declarados antes de `/grupos/{gid}` para que `invitacion` no se lea como UUID. |
| POST / DELETE | `/grupos/{gid}/materias[/{codigo}]` | `current_user` | Materias en común. |
| PUT | `/grupos/{gid}/mi-estado` | `current_user` | Filtros, preferencias y materias propias de quien llama. 403 `filtros_pro` a un free. |
| POST | `/grupos/{gid}/planes` | `current_user` | Genera (`GenerarGrupoResponse`: los planes + el `grupo` actual, y marca `last_seen_at`). |
| POST | `/grupos/{gid}/diagnostico` | `current_user` | Qué aflojar cuando hay 0 planes. |
| POST / DELETE | `/grupos/{gid}/votos[/{plan_key}]` | `current_user` | Guardar un plan / votarlo (`valor`: 1 "Me sirve", -1 "No me sirve") sobre la parte en común / quitar el voto. |
| PATCH | `/grupos/{gid}/planes/{plan_key}` | `current_user` | Renombrar un plan guardado (cualquier integrante; máx. 80, vacío vuelve a "Plan de Ana"). |
| DELETE | `/grupos/{gid}/planes/{plan_key}` | `current_user` | Borrar un plan guardado (quien lo guardó o el admin). |
| POST | `/grupos/{gid}/planes/{plan_key}/semanas` | `current_user` | La semana de cada integrante en un plan guardado, con sus propias y filtros actuales (`completar_plan_grupo`). Lectura: se puede también en solo lectura. |
| POST | `/pagos/checkout` | `current_user` | Crea preferencia de MP, devuelve `init_point`. |
| GET | `/pagos/{external_reference}/status` | — | Polling público de status (idempotente). |
| POST | `/pagos/webhook` | — | Webhook de MP (valida firma `MP_WEBHOOK_SECRET`). |
| GET | `/me/plan-estudio/{carrera}` | `current_user` | Progreso del plan de estudio: `[{materia_id, estado, nota, nombre}]`. Gratis. |
| PUT | `/me/plan-estudio/{carrera}/{materia_id}` | `current_user` | Upsert de la fila completa. `estado=pendiente` borra la fila; `nota` (2–10, hasta 2 decimales; `NUMERIC(4,2)`) sólo con `aprobada`, así que bajar el estado la limpia. `materia_id` sólo se valida por formato (slug): el plan vive en JSONs del FE y editarlo no requiere deploy del API. Tope de 200 filas por (usuario, carrera). |
| DELETE | `/me/plan-estudio/{carrera}` | `current_user` | Reinicia el progreso de esa carrera. |
| GET/POST/PATCH/DELETE | `/favoritos` | `current_user` | CRUD. **Sólo el POST es Pro**: ver, editar (nombre/descripción) y borrar los propios no lo requiere, para que un ex-Pro pueda seguir administrando lo que guardó. Al crear, `nombre` (máx. 80) tiene que venir en el body pero puede ser `null` ("Omitir" en el FE); al editar es obligatorio. `descripcion` es opcional (máx. 300). |

CORS: `localhost:5173` y `localhost:3000` + `APP_URL`. Sumar nuevos orígenes en `_allowed_origins` ([api/main.py](api/main.py)). **El `add_middleware(CORSMiddleware, ...)` va después de `log_unhandled` a propósito** (Starlette apila el último agregado como el más externo): si CORS queda adentro, los 500 salen sin `Access-Control-Allow-Origin`, el navegador los bloquea y el front ve un `TypeError` de red en vez del error. Cubierto por `tests/test_error_logging.py`.

## Auth (firebase-admin)

[api/auth.py](api/auth.py):

- `firebase_admin.initialize_app()` se llama una vez al import. Usa Application Default Credentials → `GOOGLE_APPLICATION_CREDENTIALS`.
- `current_user(authorization: str = Header(...)) -> AuthUser`: parsea `Bearer <idToken>`, llama `fb_auth.verify_id_token(token)`, devuelve `AuthUser(id=decoded["uid"])`. Tira 401 ante token inválido / expirado.
- `optional_user`: devuelve `None` si no hay header, sino delega a `current_user`.
- `AuthUser.id` es el `uid` de Firebase como string opaco. Se almacena en columnas llamadas `clerk_user_id` (nombre histórico).

## Vigencia de la oferta

`catedras.vigente` separa el **catálogo histórico** (todo lo que existió alguna vez) de la **oferta del cuatrimestre actual**. Es un soft flag: **el scraper nunca borra materias, cátedras ni cursos**.

- **Armado de planes** → sólo vigentes. El filtro vive en el `JOIN` de `_fetch_opciones_por_materia` ([api/planes.py](api/planes.py)), más `/carreras` (sedes) y `cant_catedras_vigentes` en `/materias`.
- **Reseñas** → sin filtrar, a propósito. Se puede ver y dejar reseñas de cátedras y materias discontinuadas: es un registro histórico de una cursada pasada. Los `cursos` viejos se conservan porque `upsert_review` valida contra ellos el profesor elegido.
- `/materias/{cod}/opciones` devuelve **ambas** con un flag `vigente`; filtra cada consumidor del FE (`MateriaCard` sí, `ReviewDialog` no).

Estos endpoints se sirven con `_set_static_cache` (`public, max-age=1200, stale-while-revalidate=2400`), así que el FE les manda `?v=DATA_VERSION` para poder saltear el cache del browser y del CDN en un deploy. Si agregás un campo que el FE va a dar por hecho, hay que bumpear `DATA_VERSION` en `frontend/src/lib/api.ts` — si no, durante la ventana de cache los usuarios reciben el payload viejo sin el campo.

El sweep (`dar_de_baja_ausentes` en [scraper/main.py](scraper/main.py)) corre al final de cada corrida completa y marca `vigente = FALSE` lo que no apareció en el índice. El set de referencia es el del **índice**, no el de las cátedras guardadas con éxito: que falle la página de detalle de una cátedra no significa que se haya dejado de dictar.

Las guardas viven en [scraper/vigencia.py](scraper/vigencia.py) (`evaluar_sweep`, lógica pura, testeada en `tests/test_scraper_vigencia.py`). Entre el 1er y el 2do cuatrimestre la fuente deja de publicar datos, y una corrida contra un índice vacío o a medio cargar no puede vaciar la app:

| Situación | Qué hace |
| --- | --- |
| Índice vacío (200 con HTML cambiado) | **No barre ni con `--force-sweep`**, exit 1 |
| Error de red en el índice (404/500) | No barre, exit 1 |
| Índice < 50% de las vigentes actuales | No barre, exit 1. Se destraba con `--force-sweep` |
| Corrida con `--limit` o `--catedra` | No barre (procesan un subconjunto) |

`SCRAPER_MIN_SWEEP_RATIO` cambia el umbral. `--dry-run-sweep` lista qué se daría de baja sin scrapear ni escribir: es read-only y seguro contra producción.

**Rollback**: `UPDATE catedras SET vigente = TRUE;`. Como no se borra nada, es total e instantáneo.

### Materias anuales

Hay materias que se cursan todo el año (`materias.anual`) pero que la fuente sólo publica en el índice del 1er cuatrimestre. Sin protección, el sweep del 2do las daría de baja y el alumno que las está cursando no podría sumarlas a un plan.

- **Fuente de verdad**: la constante `MATERIAS_ANUALES` en [scraper/config.py](scraper/config.py). `sync_materias_anuales` la baja a la columna antes de cada sweep, así que sacar un código de ahí lo desmarca solo. El `--dry-run-sweep` **no** sincroniza (es read-only): lee el flag como esté en la DB.
- **Exención**: sólo cuando la materia **entera** está ausente del índice de esa corrida (CTE `anuales_ausentes` en [scraper/db.py](scraper/db.py), compartido por el UPDATE y los dos listados). Si la fuente sí la publica, sus cátedras se barren normal — una cátedra discontinuada no queda fantasma para siempre.
- **Cursos**: `replace_cursos` no vacía una cátedra de materia anual cuando el detalle viene sin cursos. Es el único caso donde se perderían horarios sin que ninguna corrida futura los repusiera.
- La exención sólo protege lo que ya está `vigente`. Una cátedra apagada por un sweep anterior se reactiva a mano (`UPDATE catedras SET vigente = TRUE`).
- **Paywall**: en materias anuales los filtros de **cátedra y comisión son gratis** (`_request_uses_filters` recibe el set de anuales; ver [api/main.py](api/main.py)). Profesores y sede siguen siendo Pro en todas.

#### `oferta_congelada` y `solo_con_cupos`

`materias.oferta_congelada` dice que los datos publicados de esa materia son los de un cuatrimestre anterior. La escribe `marcar_oferta_congelada` en el mismo bloque del sweep y a partir del mismo CTE: una anual ausente del índice está congelada; cuando la fuente vuelve a publicarla (1er cuatrimestre) el flag se apaga solo en esa corrida.

**No hay noción de fechas ni de "cuatrimestre actual" en el código a propósito**: el calendario de la facultad se mueve todos los años, y el índice de la fuente ya es la señal exacta. Separación de responsabilidades: `anual` es **configuración** (la escribe `MATERIAS_ANUALES`), `oferta_congelada` es **estado observado** (lo escribe el scraper).

Lo consume `solo_con_cupos` en [api/planes.py](api/planes.py): sobre una materia congelada el filtro no aplica, porque sus `vacantes` son del cuatrimestre pasado y dejarían afuera a quien ya la está cursando. En el 1er cuatrimestre la misma materia filtra normal. `_materias_con_oferta_congelada` sólo se consulta cuando el request trae `solo_con_cupos`.

## Job de vacantes (cupos casi en vivo)

`scraper/vacantes.py` corre **cada 30 min en horario de vigilia** (07:20–23:50 ART, cron `20,50 10-23,0-2` UTC en [.github/workflows/vacantes.yml](../.github/workflows/vacantes.yml)) y actualiza **una sola columna**: `cursos.vacantes`. El scraper diario sigue siendo el dueño de todo lo demás.

**Los slots del cron no son garantía.** El `schedule` de Actions es best-effort: el 30/07/2026 llegó 1 de 4 slots del job y el cron del scraper diario (sin tocar hacía meses) llegó 2h tarde. Los `workflow_dispatch` del mismo día salieron 7 de 7 al instante. Por eso los slots están en :20 y :50 (no en :00/:30, que son los peores) y son el doble de los necesarios. Si hiciera falta frescura garantizada, la salida es un scheduler externo que dispare `workflow_dispatch` vía API, que no pasa por la cola demorada.

Existe separado porque subirle la frecuencia a `scraper.main` no es viable: `replace_cursos` borra y re-inserta todos los cursos de cada cátedra (100% de turnover de `cursos` y `comision_obliga` por corrida) y puede disparar el sweep de vigencia. Nada de eso es aceptable 17 veces por día en Neon Free.

**Invariante**: se escribe sólo sobre la intersección (fuente ∩ DB) y sólo valores `int` efectivamente vistos. Nunca `NULL`, nunca `0` por ausencia, nunca un `DELETE`/`INSERT`, nunca otra columna. Todo modo de falla degrada a "las vacantes quedan stale", que es el status quo entre corridas diarias.

Flujo: se fetchean todas las páginas de cátedra **sin abrir la DB**; recién al final una conexión y una transacción (SELECT → diff en Python → guardas → un `UPDATE` batcheado con `unnest` → assert de `rowcount`). Medido con el índice completo (197 cátedras, 2.050 comisiones): 122s de fetch y **menos de 0,1s de DB**. Batchear es sobre todo por seguridad: los breakers se evalúan antes del write y la ventana de locks es de milisegundos.

| Detalle | Por qué |
| --- | --- |
| Clave `(catedra_id, codigo)` con `tipo='comision' AND parte_de_id IS NULL` | **Nunca `cursos.id`**: el scraper diario reasigna los BIGSERIAL. La clave es única en ese subconjunto (las 4 colisiones de la tabla son `teorico`). |
| `parte_de_id IS NULL` en el `WHERE` | Load-bearing: las partes comparten el `codigo` del padre, y sin la guarda el cupo se copiaría a las ~521 partes, rompiendo el invariante de [Comisiones partidas](#comisiones-partidas). |
| Match de `cuatrimestre` página vs `catedras.cuatrimestre` | En el flip de cuatrimestre la misma clave apunta a otra comisión. Mismatch → se saltea la cátedra entera. |
| Validación de headers de la tabla Comisiones | `parse._parse_rows` lee `cells[6]` posicionalmente y sin validar: si la fuente inserta una columna, sigue devolviendo números plausibles de otra celda. Es el detector primario de ese caso. |
| `claves_db` acotado a las cátedras leídas con éxito | Los ratios de cobertura miden lo que tienen que medir, y `--limit` funciona sin caso especial. |
| Materias con `oferta_congelada` **no** se excluyen | Son las dos anuales más grandes; excluirlas las dejaría stale toda la semana. El match de cuatrimestre ya cubre el caso peligroso. |

Los circuit breakers viven en `scraper/vacantes_guardas.py` (lógica pura, mismo criterio que `vigencia.py`), overrideables por env `VACANTES_*`. Abortan **antes** de abrir la conexión cuando pueden. El más valioso es `cambios > 60% de matched`: en inscripciones el cambio hora a hora son decenas de ~2.050, así que una mayoría de cambios es la firma de un parse que leyó otra columna. Tiene piso de muestra (`MIN_MUESTRA_PARA_RATIO = 50`) para que las corridas con `--limit` no aborten siempre. Todo abort es `exit 1`: el mail de "workflow failed" de GitHub es el monitoreo.

El techo de `vacantes` es 1500 y no es arbitrario: las comisiones asincrónicas por campus virtual son legítimamente enormes (Idioma Inglés Módulo II, cátedra 854, tiene 850). Un techo apretado las descartaría en silencio; 1500 deja margen y sigue rechazando un año ("2025") leído desde otra columna.

`--dry-run` fetchea todo y calcula el diff, pero abre la transacción con `conn.read_only = True` (psycopg emite `BEGIN READ ONLY`), así que **el server rechaza cualquier escritura**. Es lo que lo hace seguro contra producción. `make vacantes-dry ARGS="--limit 5"` local.

Los dos workflows comparten `concurrency: planify-scraper-db` (en Actions el group es global al repo). El cron ya evita el solape — la corrida diaria es a las 06:00 UTC y no está en el set horario —, así que el group cubre sólo los `workflow_dispatch` manuales.

**Rollback**, en orden:

1. **Deshabilitar el workflow** desde la UI de Actions (instantáneo, sin commit). Es el kill switch.
2. **Disparar `scrape.yml` a mano.** Re-scrapea todo desde la fuente y reescribe `vacantes` con valores frescos en ~5 min. Es el rollback natural y el mejor: deja la columna correcta, no vieja.
3. Sólo si la fuente **misma** está sirviendo datos malos (re-scrapear reproduciría el problema), restaurar de un backup de la columna: `\copy (SELECT id, catedra_id, tipo, codigo, vacantes FROM cursos WHERE tipo='comision' AND parte_de_id IS NULL) TO 'vacantes-backup.csv' CSV HEADER` antes de la primera corrida real.

**Ni snapshot ni branch-restore de Neon** son rollback aceptable acá: son de la base entera y se llevarían puestos los favoritos, reseñas y pagos posteriores al punto de restore. El daño de tener cupos mal un rato es mucho menor.

## Comisiones partidas

La fuente publica algunas comisiones en **más de una fila**: la primera trae el número, las vacantes y el `Oblig.`; las siguientes vienen con la celda de código **vacía** y son encuentros adicionales de esa misma comisión — a veces con otro profesor, otra aula u otro día. **Al inscribirte te inscribís a todos**, y el cupo es uno solo. No son alternativas entre sí: son la misma opción de cursada.

No es marginal: al escribir esto, **413 de 2050 comisiones (20%)** en 18 cátedras están partidas, con hasta 5 filas. Son casi todas Prácticas Profesionales (I–IV) y P.P. de área, donde la comisión ocupa la semana entera. Antes de modelarlas, el scraper las descartaba y la app mostraba esas cursadas incompletas: el generador no veía los horarios reales y armaba planes con solapamientos.

**Modelo**: cada parte es una fila más en `cursos`, con el mismo `tipo` y el mismo `codigo` que su principal, y `parte_de_id` apuntando a ella. `parte_de_id IS NULL` = fila principal. Se eligió esta forma (y no una tabla aparte) porque mantiene los ids únicos en `cursos` — el calendario y las reseñas siguen funcionando sin tocar nada — y porque al compartir el `codigo` las partes entran solas en `/materias/{cod}/opciones`, que es lo que hace que sus profesores sean elegibles y reseñables.

Invariantes que sostiene la fuente (verificados sobre las 413): ninguna parte trae vacantes propias, el `Oblig.` es idéntico en todas las partes de una comisión, y ninguna comisión solapa consigo misma.

| Dónde | Qué hace |
| --- | --- |
| `_parse_rows` ([scraper/parse.py](scraper/parse.py)) | Fila sin código → `Curso` colgado de `partes` del anterior, heredando su `codigo`. Sin principal previa se descarta. |
| `replace_cursos` ([scraper/db.py](scraper/db.py)) | Dos pasadas: principales con `RETURNING id`, después las partes con `parte_de_id` resuelto. |
| `resolve_obligatorio` ([scraper/db.py](scraper/db.py)) | `parte_de_id IS NULL` de los **dos** lados del join. Sin la guarda del lado de la comisión, la parte repite el `obligatorio` del padre y el teórico entra dos veces en la opción: **todo plan queda solapado contra sí mismo**. |
| `_fetch_opciones_por_materia` ([api/planes.py](api/planes.py)) | Sólo principales como comisión (si no, cada parte sería una opción duplicada) + una 3ra query que trae las partes de la comisión **y de sus obligados**, y las suma a `op.cursos`. |
| `/materias/{cod}/opciones` ([api/main.py](api/main.py)) | Sin filtro a propósito: las partes aportan sus profesores y sedes al dropdown. `MateriaCard` ya agrupa por `codigo`. |

Como las partes quedan dentro de `op.cursos`, **todos los filtros existentes las contemplan solas**: solapamiento, días, franjas, sede, bache y días/horas. El filtro de profesor usa `any(c.tipo == "comision" and ...)`, así que una comisión califica si el profesor elegido dicta **cualquiera** de sus encuentros — que es la lectura correcta: cursás con esa persona sí o sí. `cursos[0]` sigue siendo la comisión principal, que es lo que asume `solo_con_cupos` (la única fila con vacantes).

El modelo no depende del tipo: si mañana la fuente parte un teórico, ya está cubierto (hoy no pasa). El log del scraper imprime `+N partes` por cátedra — es la señal para verificar que una corrida las levantó.

## Generador de planes ([api/planes.py](api/planes.py))

1. Por materia, traer todas las opciones (comisión + teóricos/seminarios que la acompañan + las partes de todos, ver [Comisiones partidas](#comisiones-partidas) y [Teórico y seminario libres](#teórico-y-seminario-libres)).
2. Filtrar por `catedra_id` si vino, por `comision_codigo` dentro de esa cátedra (requiere `catedra_id`: los códigos de comisión se repiten entre cátedras), por profesores permitidos (semántica: `None` = todos, `[]` = ninguno → 0 opciones, lista = subset), y por restricciones de día/franja/sede.
3. Si alguna materia queda sin opciones válidas → response con `materias_sin_opciones`.
4. `itertools.product(*opciones_validas)` y para cada combo chequear solapamientos. Cortar al alcanzar `max_planes`.

`solo_con_cupos` se saltea en las materias con `oferta_congelada` (ver [Materias anuales](#materias-anuales)).

Notas:
- `total_generados` = combos evaluados hasta el corte (no = combos totales del producto).
- `_hay_solapamiento` opera sobre la lista plana de cursos del combo.
- El campo `profesores` en `MateriaSeleccionada` es `list[str] | None` con la semántica triple descrita.
- `_opcion_key` es la tupla de **todos** los ids de la opción, no sólo el de la comisión: con los flags libres dos opciones distintas comparten comisión. `_reorder_round_robin` precalcula esas claves una vez porque su matching es O(n²) sobre un pool de hasta 1000 planes.

### Teórico y seminario libres

`MateriaSeleccionada.teorico_libre` / `.seminario_libre` (default `False` = atado, el comportamiento de siempre) desatan la comisión del curso que obliga: puede ir con **cualquiera** de su misma cátedra. Son **Pro en todas las materias, anuales incluidas** — la exención de las anuales cubre cátedra y comisión, nada más.

`_variantes_de_tipo` ([api/planes.py](api/planes.py)) resuelve, por comisión y por tipo, qué cursos la acompañan. `catalogo` = cursos principales de ese tipo de la cátedra; `obligados` = los de `comision_obliga`:

| Situación | Variantes |
| --- | --- |
| `catalogo` vacío | ninguna (la cátedra no dicta ese tipo) |
| Sin obligados, **teórico** | una por cada teórico del catálogo — hay que cursar alguno igual, sin importar el flag |
| Sin obligados, **seminario** | ninguna: un seminario que nadie obliga es optativo |
| Con obligados, flag apagado | exactamente los obligados |
| Con obligados, flag prendido | cualquier combinación del **mismo tamaño** (las comisiones que obligan 2 teóricos toman pares) |

La asimetría teórico/seminario sale de los datos: las ~140 comisiones sin teórico obligado son Prácticas Profesionales e Idiomas, y en esas cátedras es el 100% de sus comisiones (no es un fallo del matching difuso); las ~37 sin seminario obligado están en 5 cátedras donde tampoco lo obliga ninguna.

El catálogo se trae **siempre** (una query más en `_fetch_opciones_por_materia`), porque la regla del teórico sin obligación no depende de los flags.

Dos consecuencias de diseño:
- **Orden**: las opciones de cada materia salen con las "naturales" primero (una por comisión) y las recombinadas después. `_enumerar_combos` explora los índices bajos primero, así que sin esto los primeros planes serían todos la misma comisión con distinto teórico.
- **Volumen**: con ambos flags Psicopatología pasa de 104 opciones a ~13.200. Por eso las `OpcionMateria` se arman con `model_construct` y los `CursoEnPlan` del catálogo se comparten entre opciones. Medido contra la DB local, el peor caso realista (Psicopatología + Psicoanálisis Freud + Historia, los tres libres) da ~170 ms contra ~60 ms del baseline.

El FE decide si muestra los toggles con `obliga_teorico` / `obliga_seminario` de `/materias/{cod}/opciones`: donde no hay obligación el switch no cambiaría nada.

## Amigos y grupos

Todo en `amigos.py` y `grupos.py`; la parte algorítmica en `planes.py`. Fuera de un grupo, un amigo sólo ve nombre, @usuario, carrera y foto (`UsuarioPublico`); dentro del grupo se ven los filtros y materias propias de todos, a propósito.

**Usuarios.** El `username` se genera la primera vez que se pide `/me` (nombre sin tildes, `nombre.apellido` recortado a 20, sufijo numérico ante colisión) y el FE pide confirmarlo la primera vez que entrás a Amigos. Regex `^[a-z0-9](?:[a-z0-9._]{1,18})[a-z0-9]$`, sin `..`, con lista de reservados; siempre en minúsculas. El `invite_code` es base62 de 8 caracteres.

**Reglas de Pro en grupos.**

| Qué | Regla |
| --- | --- |
| Crear un grupo / sumar gente | Pro, y sólo amigos de quien suma. Máx. 6 integrantes. La carrera del grupo es la del creador. |
| Link del grupo (`/g/:code`) | `GrupoDetalle.invite_code` sólo llega a integrantes Pro (se genera lazy, 10 caracteres base62). Quien abre el link entra **sin ser amigo de nadie**: compartirlo es el consentimiento. Mismo tope de 6, y con el grupo en solo lectura no entra nadie. |
| Ser sumado | Gratis. Un free no puede **guardar** filtros Pro (403 `filtros_pro`, misma regla que `_request_uses_filters`, con anuales). Si los tiene de cuando era Pro, `_sin_filtros_pro` se los ignora al generar. |
| Nadie con Pro activo | Solo lectura: todo lo que escribe, genera o vota da 403 `solo_lectura`. Salir siempre se puede. |
| Planes | Tope de 100 para todos. |

Quien no es integrante recibe **404** (no 403) en cualquier endpoint del grupo: no se le confirma que existe. Salir borra tu estado y tus votos (las materias en común quedan); si sale el admin pasa al primer integrante con Pro o, si no hay, al más antiguo; el último en salir borra el grupo. El admin también puede eliminarlo para todos (`DELETE /grupos/{gid}`; todo lo demás cae por CASCADE).

**Novedades** (`NOVEDADES_SQL`): hay novedad si nunca abriste el grupo, o si otro cambió su estado, sumó una materia o votó después de tu `last_seen_at`. `GET /grupos/{gid}` y `POST /grupos/{gid}/planes` actualizan ese campo. Lo usan la lista de grupos y el badge de `/me`. No hay push, mail ni polling (para que Neon pueda dormirse): el FE pide el grupo al entrar y al volver el foco, y generar devuelve el grupo en la misma respuesta (`GenerarGrupoResponse`).

`_cargar` lee el grupo entero en **una** query (subselects con `json_agg`; los timestamps vuelven como texto y se re-parsean). En las escrituras el `FOR NO KEY UPDATE` va en una sentencia aparte **antes**: en READ COMMITTED una sola sentencia con lock + subqueries vería integrantes, materias y votos de antes de esperar el lock. `_materias_anuales` cachea la lista completa por instancia (`ANUALES_TTL_S`, 10 min).

**Algoritmo** (`armar_planes_grupo`). Búsqueda en dos niveles:

1. Por materia en común, la **intersección** (por `_opcion_key`) de lo que le deja `_filtrar_opciones` a cada integrante con sus preferencias y restricciones. Si alguien pide cupos, tiene que haber `vacantes >= N` (N = integrantes), salvo `oferta_congelada`.
2. Las propias de cada integrante, con sus filtros.
3. `_enumerar_combos` sobre las comunes (con el máximo de días y de horas del más estricto) y, por cada combo, completar las propias de cada uno con las comunes como `fijos`. A quien generó se le juntan hasta 5 completaciones (el FE las recorre con "Tus materias propias: opción X de N"); a los demás, 1. Si alguien no encaja, el combo se descarta.

Límites para serverless: reloj de `PRESUPUESTO_GRUPO_S` (4 s), tope de combos por completación y de combos comunes; al agotarse devuelve lo encontrado con `truncado`. `sin_opciones` dice qué materia quedó sin opciones y por culpa de quién (`uid` null = problema del grupo: sin oferta, intersección vacía o cupos).

`_DatosGrupo` es el cache de lo que se lee de la DB (opciones por materia y combinación de flags libres, anuales, congeladas). Una generación usa uno nuevo; el diagnóstico comparte uno entre todos sus intentos.

**Diagnóstico** (`diagnosticar_grupo`). El FE lo pide sólo con 0 planes. Sobre el estado **efectivo** (sin los filtros Pro ignorados de los free), re-corre la búsqueda aflojando de a una restricción: cada filtro activo de cada integrante, cada preferencia sobre una materia en común, cada materia propia y cada materia en común. Cada intento tiene `DIAGNOSTICO_POR_INTENTO_S` y tope de `DIAGNOSTICO_TOPE` planes (el FE muestra "50+"), y el total `DIAGNOSTICO_PRESUPUESTO_S`; lo de quien pidió se prueba primero, así si no alcanza el tiempo queda lo que puede cambiar él (`completo: false`). Devuelve las 3 que más planes destraban; a igual cantidad, primero las de quien pidió y después la menos drástica (preferencia < filtro < propia < común). No sugiere sacar la última materia (daría un "plan" vacío).

**Planes guardados y votos.** `plan_key` = ids de los cursos de la parte en común, ordenados (`_plan_key_grupo`): identifica el plan aunque se regenere. Se guarda y se vota la parte en común; las propias las elige cada uno.

- **Guardar = tu "Me sirve"**: el primer voto sobre un plan lo guarda (`created_by` = quién, que el FE muestra como "Plan de Ana") y tiene que ser like (400 `guardar_con_dislike`). Después cada uno vota `valor` 1 ("Me sirve") o -1 ("No me sirve"); votar de nuevo hace upsert y sólo pisa la hora si cambió el valor.
- La foto (`plan_data`) viene del cliente, así que `_reconstruir_plan` exige una opción por cada materia en común con oferta (409 `plan_desactualizado` si no coinciden) y que cada curso exista y sea de esa materia y esa cátedra (400 `plan_invalido`). Votar un plan ya guardado no re-valida.
- Elegido = un plan con like de **todos los integrantes actuales**; si hay varios, el primero en juntarlos. **El dislike sólo informa** (impide el elegido porque esa persona no dio like). Sumar a alguien lo "deselige" hasta que vote. Es una foto: sigue elegido aunque después cambien las materias en común (`al_dia: false`).
- **Nombre**: opcional (`plan_group_planes.nombre`, máx. `PLAN_NOMBRE_MAX` = 80). Lo cambia **cualquier integrante**, a diferencia de borrar; vacío vuelve al título automático ("Plan de Ana").
- Un plan **queda guardado aunque se quede sin likes** (sacar el voto, votar "No me sirve" o salir del grupo no lo borran; `_cargar` hace `LEFT JOIN` a los votos). Lo borra a mano quien lo guardó o el admin (`DELETE /grupos/{gid}/planes/{plan_key}`, 403 `solo_autor_o_admin`; los votos se van con el CASCADE). Tope de `MAX_PLANES_VOTADOS` (30) por grupo.
- **Semanas de un plan guardado** (`completar_plan_grupo`): las comunes de la foto quedan fijas —aunque hoy algún filtro las dejaría afuera— y se encajan las propias de cada uno con su estado **actual** (5 completaciones para quien pide, 1 para el resto). A diferencia de la generación, que alguien no encaje no descarta nada: queda `por_miembro[uid] = []` (y en `sin_opciones` si sus filtros dejan una propia sin opciones aun sin el plan). Comparte con `armar_planes_grupo` los helpers `_estados_efectivos`, `_listas_propias` y `_completar_propias`.

## Reglas de modificación

- Tipos de respuesta usan Pydantic v2. Si agregás campos, actualizar también `frontend/src/lib/types.ts`.
- Las queries usan psycopg `dict_row` (filas son dicts). Mantener ese estilo.
- Idempotencia en scraper: cualquier fix debe seguir siendo seguro de re-correr (`make scrape`).
- **El scraper no borra datos.** Dar de baja oferta se hace con `catedras.vigente`, nunca con `DELETE`. Un cambio que borre materias, cátedras o cursos huérfanos se lleva puestas las reseñas (por el `ON DELETE CASCADE` de `catedra_reviews`) o rompe la validación de profesor de `upsert_review`. Ver [Vigencia de la oferta](#vigencia-de-la-oferta).
- La columna `clerk_user_id` en `subscriptions` y `favorite_plans` se llama así por historia (se planeó usar Clerk). Hoy almacena el `uid` de Firebase. No renombrar — el cambio requeriría una migración y no aporta nada funcional.
- Hot reload solo recoge cambios en `/app/api`. Cambios al scraper requieren re-build del container.
- **Tests obligatorios**: toda función nueva del backend que (a) implemente lógica de negocio (no glue puro ni queries triviales), (b) afecte el paywall / suscripciones / pagos, o (c) agregue un filtro nuevo al generador de planes, **debe** venir con tests en `backend/tests/`. El hook pre-commit los corre antes de cada commit — si rompés algo o no testeás algo nuevo crítico, el commit no entra. En particular:
  - **Nuevo filtro en `PlanRequest` / `MateriaSeleccionada`** → tests del filtro solo + tests de combinación con al menos otros 2 filtros existentes en `tests/test_planes_armar.py`. Si el filtro es feature Pro, también extender `_request_uses_filters` y agregar el campo a `tests/test_paywall.py`.
  - **Cambio en `has_active_subscription` o `_record_payment`** → tests de las nuevas ramas en `tests/test_subs.py`.
  - **Nuevo endpoint gateado por Pro** → tests de los 3 estados (anónimo, free, Pro) en el archivo de tests que corresponda.
  - **Cambio en la firma HMAC del webhook MP** → extender `tests/test_pagos_signature.py`.

## Cambios típicos

- **Nuevo endpoint**: agregar handler en `api/main.py` o crear router en archivo aparte y `app.include_router(...)`.
- **Nuevo filtro en `/planes`**: extender `PlanRequest`, aplicarlo en `armar_planes` antes del producto.
- **Schema change**: editar `schema.sql`. Para datos locales hay que `make reset` (no hay migraciones — la app es lo bastante chica para no necesitar Alembic todavía). **En producción, `schema.sql` se corre en Neon antes de deployar el API**: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f backend/schema.sql` (es idempotente; usar el endpoint directo, sin `-pooler`). Al revés, las queries nuevas dan 500 hasta que existan las columnas, y si `/me` es una de ellas se cae toda la app para los logueados.
