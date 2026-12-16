# Frontend — Vite + React + TypeScript

SPA (generador, favoritos, plan de estudio, recomendaciones, amigos y grupos) que consume la API de FastAPI. shadcn/ui sobre Tailwind con primario `#861f5c`. Hosteada en Vercel.

## Estructura

```
frontend/src/
  main.tsx               entrypoint (QueryClient + Router + AlertProvider + AuthProvider)
  App.tsx                rutas, todas dentro de AppLayout (Home, Favoritos, PlanesEstudio, /amigos[/grupos|/solicitudes], /grupos/:id, /i/:code, /g/:code, /pago-exitoso, /pago-error)
  pages/
    Home.tsx             selector + filtros + calendario
    Favoritos.tsx        listado de planes guardados (Pro)
    PlanesEstudio.tsx
    Amigos.tsx           pestañas Amigos · Grupos · Solicitudes (por ruta) + riel con tu link
    Grupo.tsx            página de un grupo: integrantes, materias, filtros, generar, resultados, votos
  components/
    AuthProvider.tsx     React Context + monta <AuthDialog> global
    AuthDialog.tsx       modal login/signup sobre la app (sin nueva ruta)
    PaywallProvider.tsx  dialog de pago (MP)
    CareerProvider.tsx   monta el Context de carrera + modal forzado de selección
    CarreraSelector.tsx  UI para elegir/cambiar carrera
    AppLayout.tsx        Sidebar en desktop (≥821px) + barra de arriba con hamburguesa/Sheet en mobile
    Sidebar.tsx          navegación lateral colapsable, "Hacete Pro"/estado Pro y menú de cuenta
    navegacion.tsx       ítems de navegación, badge de Amigos, menú de cuenta (compartidos por las dos)
    Footer.tsx           sólo exporta ContactLinks (se muestran en el menú de cuenta)
    MateriaPicker.tsx    buscador de materias (popover en desktop, drawer en mobile)
    MateriaSelector.tsx  MateriaPicker + lista de MateriaCard
    MateriaCard.tsx      card por materia con dropdowns Cátedra, Profesores, Sede (+ Comisión en anuales)
    RestriccionesPanel.tsx  días, franjas, sedes (gateado por paywall)
    CalendarioPlan.tsx   grilla 7-23 hs × días, bloques absolute-positioned
    CalendarioPlanSkeleton.tsx  loading state del calendario
    PlanNavigator.tsx    flechas + "Plan X de N"
    HistorialPopover.tsx historial de planes generados
    FavoritoFormDialog.tsx  form de nombre/descripción, compartido por guardar y editar
    plan-estudio/
      PlanDiagrama.tsx   desktop: columnas por ciclo + flechas SVG + popover de edición
      PlanLista.tsx      mobile: tabs por ciclo + lista + drawer de edición
      MateriaEditor.tsx  estado, nota, nombre, correlativas (compartido por popover y drawer)
      estado.tsx         estilos por estado + leyenda
    amigos/              UserAvatar/AvatarPile, UsuarioFila, CompartirLink (copiar, WhatsApp, QR), UsernameDialog,
                         AgregarAmigosDialog, PerfilInvitacionCard, InvitacionDialog
    grupos/              GruposLista, ElegirAmigosDialog, MiembrosBar, MateriasGrupo, FiltrosGrupo,
                         SelectorSegmentado (pastillas para elegir vista/integrante), ResultadosGrupo, PlanesGuardados (+ BannerElegido),
                         votos (BotonesVoto, VotantesConEstado), MiniSemana, NavegadorPropias, DiagnosticoGrupo,
                         CursasConAmigosCard, resumen.ts (frases de filtros)
    ui/                  shadcn primitives (button, popover, command, dialog, input, label, ...)
  lib/
    api.ts               fetch wrapper, baseURL desde VITE_API_URL
    firebase.ts          initializeApp + getAuth + GoogleAuthProvider
    authContext.ts       tipos y React Context de auth
    useAuth.ts           hook { user, isAuthenticated, isLoading, getAccessTokenSilently, logout, openLogin }
    useMe.ts             query a /me (perfil + subscription); fuente única de ese estado
    useSubscription.ts   wrapper sobre useMe() → { isPaid, validUntil, isLoading }
    career.tsx           CareerContext + useCareer() (carrera activa, sedes disponibles)
    planEstudio.ts       carga de los JSON de planes de estudio, desbloqueo de correlativas, promedios
    usePlanProgreso.ts   query + mutation optimista de /me/plan-estudio
    planHistory.ts       persistencia del historial de planes
    useAmigos.ts         amigos, búsqueda (debounce 400 ms), solicitudes con update optimista, link de invitación
    useGrupos.ts         useGrupos / useGrupo (sin polling; refetch al volver el foco) / useGrupoMutation (refetch del grupo si falla) / useSemanasPlan
    useMiEstado.ts       estado propio en un grupo con autosave
    useMinWidth.ts       media query como hook
    useIsTouchDevice.ts  detección de dispositivo táctil
    paywall.ts           hook para abrir el PaywallDialog
    alert.tsx            dialog de alert global
    types.ts             tipos compartidos con el backend (mantener en sync)
    utils.ts             cn(), helpers
  data/planes-estudio/   un JSON por carrera (ver Plan de estudio interactivo)
  index.css              tailwind + design tokens (CSS vars)
tailwind.config.ts
```

## Cómo corre

- `npm run dev` (vite, port 5173). En docker el volumen `./frontend:/app` da HMR.
- Envs (ver `.env.example`):
  - `VITE_API_URL=http://localhost:8000` (default si falta).
  - `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` (de Firebase Console → Project settings → General → Web app).
- En Vercel los `VITE_FIREBASE_*` se setean como project envs. La `apiKey` de Firebase Web es pública por diseño (vive en el bundle); el control real está en "Authorized domains" de la consola.

## Auth

- `<AuthProvider>` (en [main.tsx](src/main.tsx)) inicializa Firebase y suscribe `onAuthStateChanged`. Mantiene `user`, `isLoading`, `openLogin`.
- Hooks: `useAuth()` para acceder al estado, `useMe()` para perfil + suscripción (`/me`), `useSubscription()` (wrapper de `useMe()`) para saber si es Pro, `useCareer()` para la carrera activa.
- Login UX: botón "Iniciar sesión" llama `openLogin("signin")` → abre `<AuthDialog>` (modal, sin redirect). El modal tiene tabs `signin | signup`. Google usa `signInWithPopup` con fallback a `signInWithRedirect` si el popup es bloqueado.
- Token a la API: `await getAccessTokenSilently()` (en realidad `auth.currentUser.getIdToken()`) → se manda como `Authorization: Bearer <idToken>`. Firebase auto-refresca el token.
- Logout: `logout()` (acepta y descarta cualquier arg legacy).
- Persistencia: Firebase usa IndexedDB → compartido entre tabs automáticamente.

## Convenciones

- **Castellano** en UI y comentarios. Identificadores en inglés salvo dominio (materia, cátedra, profesor, plan, franja, sede).
- **Tailwind**: utilidades inline. Sin CSS modules. Para clases dinámicas usar `cn()` de `lib/utils.ts`.
- **Ancho y padding de página**: todas las páginas usan `container` pelado en el `<main>` (padding lateral `1rem` / `1.5rem` desde `sm` y máximo 1280px, definidos en `tailwind.config.ts`), igual que el header mobile. No agregar `px-*` ni `max-w-*` propios; la única excepción son las legales (`LegalLayout`, `max-w-3xl` por legibilidad).
- **Estado de página** vive en `Home.tsx`. Hijos comunican via callbacks `onChange`. Sin librería de state management — la app es chica.
- **Sentinel de profesores**: `string[] | null`. `null` = todos (no filtrar), `[]` = ninguno (cero opciones), lista = subset explícito. Mantener consistente con backend.
- **Vigencia**: armar planes usa sólo la oferta vigente; reseñar usa todo. `MateriaSelector` filtra por `cant_catedras_vigentes > 0` y `MateriaCard` por `catedra.vigente`, pero `ReviewDialog` a propósito **no filtra** — se puede reseñar una cursada de un cuatrimestre que ya pasó.
- **Materias anuales** (`MateriaListItem.anual`): se cursan todo el año. En ellas `MateriaCard` no gatea el dropdown de Cátedra y suma uno de **Comisión** (Nro de comisión dentro de la cátedra elegida), ambos gratis; Profesores y Sede siguen Pro. Fijar una comisión **reduce el universo** de profesor y sede a los de esa comisión (`comisionesVisibles`): en los datos reales cada comisión trae uno o dos pares (profesor, sede) — dos cuando está partida, ver [comisiones partidas](../backend/CLAUDE.md#comisiones-partidas) —, así que los demás se ocultan en vez de listarse en la sección gris de "no disponibles", que tendría decenas de filas. `comisionesDeCatedra` agrupa por `codigo` justamente para juntar los profesores de una comisión partida bajo un solo número. Por eso hay efectos de saneo que limpian profesor y sede si quedan fuera de lo posible. El flag viaja por `SeleccionConNombre` hasta `Home`, y `seleccionUsesProFilters` / `entryUsesProFilters` ([lib/planHistory.ts](src/lib/planHistory.ts)) lo respetan para no bloquear "Generar". La hidratación desde `?q=` no strippea `ca`/`co` de una materia anual, por eso necesita la lista de materias **antes** de decidir. Detalle del backend en [backend/CLAUDE.md](../backend/CLAUDE.md#materias-anuales).
- **Toggles "usar teórico/seminario obligatorio"** (`MateriaCard`): desatan la comisión del teórico/seminario que obliga (`teorico_libre` / `seminario_libre` en `MateriaSeleccionada`, invertidos respecto del switch: prendido = atado = `false`). Son **Pro en todas las materias, anuales incluidas**, y sólo se muestran si hay obligación — `obliga_teorico` / `obliga_seminario` de la cátedra elegida, o el OR sobre las vigentes si no hay ninguna. Un efecto de saneo los apaga cuando cambiar de cátedra los deja sin nada que desatar: si no, marcarían el request como Pro sin cambiar ningún plan. Detalle de la regla en [backend/CLAUDE.md](../backend/CLAUDE.md#teórico-y-seminario-libres).
- **Colapso de la card de materia**: los dos toggles van en su propia fila (`col-span-full` + `grid-cols-1 sm:grid-cols-2`), media card cada uno de `sm` para arriba —sin importar en cuántas columnas esté la grilla de selectores— y apilados a ancho completo en mobile, como los selectores. Con eso la card pasa de 3-4 controles a 6, así que el bloque se clampea con `useClampRows` ([lib/useClampRows.ts](src/lib/useClampRows.ts)) — una fila completa en desktop (≥1024px, donde los selectores entran en una) y dos abajo de eso, con la siguiente cortada al medio, difuminado y botón "Ver más". La altura se mide en runtime (los hijos wrapean según el ancho) y el mismo hook maneja la sección de profesores de [CatedraReviews.tsx](src/pages/CatedraReviews.tsx), de donde salió el patrón.
- **`DATA_VERSION`** (`lib/api.ts`): versión del catálogo (`/carreras`, `/materias`, `/materias/{cod}/opciones`). Viaja como `?v=` en la URL **y** como versión del cache de localStorage. Como el backend sirve esos endpoints con `Cache-Control: public` ([_set_static_cache](../backend/api/main.py)), cambiar la URL es la única forma de saltear el cache del browser y del CDN: sin eso, bumpear sólo la versión de localStorage fuerza un refetch que vuelve a recibir el body viejo. **Bumpearla cuando** cambie el shape de esos payloads o cuando haga falta que los usuarios vean datos nuevos ya mismo (último bump: comisiones partidas — `/materias/{cod}/opciones` pasó a traer los profesores y sedes de todos los encuentros de una comisión, no sólo los del primero). Al arrancar un cuatrimestre el orden es **correr el scraper primero y bumpear + deployar después**: si se hace al revés queda cacheado el snapshot previo al sweep, que trae el campo de vigencia (y por eso pasa el chequeo de `fetchFresco`) pero con todas las cátedras todavía vigentes.
- **Calendario**: rango fijo `7:00 → 23:00`. `PIXELS_PER_HOUR = 32`. Las etiquetas de hora se renderizan absolute (16 etiquetas para 16 marcas, sobre 16 slots de hora). Bloques de cursos posicionados absolute con `top` y `height` calculados.
- **Botón "Generar"**: deshabilitado si no cambió ningún filtro desde la última generación. La firma se calcula con `JSON.stringify` de los inputs en `Home.tsx`.
- **Favoritos con nombre y descripción**: guardar un plan abre `FavoritoFormDialog` (nombre, máx. 80, que al guardar se puede saltear con "Omitir" y al editar es obligatorio; descripción opcional, máx. 300 — mismos límites que `FavoriteMeta` en el backend). El mismo dialog se reusa para editar desde la card, vía `mode`. **`Favorite.nombre` y `.descripcion` son nullables**: los planes guardados con "Omitir" o antes de esta feature no tienen nombre y la card los muestra como *"Sin nombre"* en itálica. El botón de la card de Home sigue siendo toggle — el modal aparece sólo al guardar, quitar es directo. La cabecera colapsada muestra fecha + nombre + descripción + `PlanLeyenda` compacta sin cátedra; cátedra y chips de filtros viven dentro del accordion. El calendario del accordion va con **`showCupos={false}`**: las vacantes viajan dentro de `plan_data`, así que en un favorito son las del momento en que se guardó y mostrarlas sería mentir. El prop se corta en el `useMemo` que arma `CursoConContexto` (`sinCupos` en `false` y `cuposRestantes` en `null`), no en cada render — con eso se apagan de una vez el contador, el cartel de "Sin cupos disponibles" y el triangulito sobre el bloque.
- **Nada de widgets nativos del SO**: no usar `<input type="time|date|datetime-local|month|week|color|file">`, `<select>` nativo ni `showPicker()`. Buena parte del tráfico entra por el link en bio de Instagram y TikTok, que abren la página en su navegador embebido, y ahí el picker nativo tira abajo el webview: la app se cierra y el usuario pierde todo lo cargado. Fue el caso del selector de franjas horarias, hoy resuelto con `TimeSelect` ([RestriccionesPanel.tsx](src/components/RestriccionesPanel.tsx)) sobre el `Select` de Radix. `type="number"` sí es seguro (no abre picker, solo cambia el teclado).

## Navegación

`AppLayout` envuelve todas las rutas. Desde `wide` (821px) hay barra lateral; abajo, la barra de arriba con hamburguesa. La barra se colapsa a íconos (72px, con tooltip CSS) y la preferencia vive en localStorage `planify:sidebar-colapsada`; sin preferencia guardada arranca expandida desde 1280px. Las páginas ya no renderizan header propio y usan `flex-1` en vez de `min-h-screen`. El ítem Amigos lleva un badge = `solicitudes_pendientes + grupos_con_novedades` de `/me`, y se marca activo también en `/grupos/:id`.

## Amigos y grupos

Reglas de negocio (Pro, solo lectura, algoritmo, votos) en [backend/CLAUDE.md](../backend/CLAUDE.md#amigos-y-grupos). Del lado del FE:

- **@usuario**: la primera vez que entrás a Amigos, `UsernameDialog` en modo `confirmar` (forzado, como el de carrera) con el que generó el backend. Mismo regex que el backend sólo para feedback inmediato.
- **Link `/i/:code`**: renderiza `Home` + `InvitacionDialog`. Sin sesión guarda el código en sessionStorage `planify:invitacion-pendiente`, abre el signup y acepta al volver, después de los modales forzados de nombre y carrera.
- **Link `/g/:code`** (link del grupo): renderiza `Home` + `InvitacionGrupoDialog`. Con sesión y perfil completo se une solo y navega a `/grupos/:id`; sin sesión muestra el grupo y "Crear cuenta y unirme" / "Ya tengo cuenta", y al volver del login (después de los modales forzados) se une solo. Lo comparten los integrantes Pro desde el "+" del grupo (`LinkGrupo` arriba de `ElegirAmigosDialog`).
- **No hay toasts**: copiar muestra "¡Copiado!" inline y los errores van por `useAlert`.
- **Página del grupo** (`Grupo.tsx`) reusa los componentes del generador para que no sean dos UIs distintas:
  - Las dos columnas (materias y filtros) arrancan con `SelectorSegmentado`, el mismo control de pastillas de "Ver la semana de", y muestran **una vista por vez**. En desktop el selector reemplaza al título de la card; en mobile va debajo del título colapsable.
  - Materias: **En común** | **Tuyas**. "En común" usa `MateriaCard` con `comun` (borde primario), `subtitulo` ("La sumó X") y `pie` (cómo la filtraron los demás). Sus selecciones son las **preferencias** propias sobre esa materia. "Tuyas" es `MateriaSelector` tal cual, excluyendo las comunes. Tope de 10 entre las dos. Las propias de los demás no se muestran acá (se ven en su semana del calendario).
  - Filtros: **Vos** primero y después cada integrante. Los tuyos son `RestriccionesPanel` tal cual; los de otro, el mismo panel con `readOnly` (`<fieldset disabled>`, sin Agregar/Limpiar/borrar) e `isPaid` forzado para que no aparezcan candados sobre filtros ajenos. Arriba, un aviso si todavía no cargó nada o si no tiene Pro y usa filtros Pro (al generar sólo le cuentan días y cupos).
  - `CalendarioPlan` con `materiasPropias`: las propias del integrante que se mira van punteadas y las comunes con el ícono de grupo. "Ver la semana de" cambia de integrante; las comunes van primero en `opciones` para que su color no cambie entre semanas.
- **Autosave** (`useMiEstado`): el estado propio se edita local y se manda 1,5 s después del último cambio (nada si quedó igual a lo guardado). Se inicializa **una sola vez por grupo**: los refetch del grupo no lo pisan. "Generar" hace `flush` antes de pedir planes, y `leer()` da lo último editado aunque React no haya re-renderizado (lo usa "Aplicar" del diagnóstico, que edita y regenera en el mismo click).
- **Cambios de otros**: **no hay polling** (una pestaña abierta mantendría despierta la DB de Neon). Lo de los demás aparece al entrar, al volver el foco, con la respuesta de cada acción propia y al generar: `POST /grupos/{gid}/planes` devuelve también el `grupo`, que se escribe en el cache y es de donde sale la foto (`estado_updated_at` de cada uno + comunes). Si después cambia, aparece "X cambió sus filtros · Volver a generar". Cualquier error de una acción del grupo (o del autosave) vuelve a pedir el grupo, porque lo más probable es que la pantalla esté vieja.
- **Solo lectura**: banner ámbar con "Hacete Pro" y los controles dentro de `<fieldset disabled className="contents">`.
- **Planes guardados y votos**: en el header de resultados, "Guardar en el grupo" (= tu "Me sirve"); si ya está guardado, `VotantesConEstado` + `BotonesVoto` ("No me sirve" / "Me sirve"; tocar el voto que tenés lo saca). `PlanesGuardados` es un **dialog** que abre el botón "Guardados" del encabezado (al lado de `MiembrosBar`, con contador y un punto si te falta votar alguno). Adentro es **lista + detalle**: en desktop (`useMinWidth(821)`) lista de 240px con `MiniSemana` (sólo comunes, sin pedir nada) y detalle al lado; en mobile el dialog ocupa la pantalla y el detalle reemplaza a la lista, con los botones de voto fijos abajo. Sacar el voto **no borra** el plan: el menú ⋯ (en la card y en el detalle) tiene "Eliminar plan", sólo para quien lo guardó o el admin. El detalle pide `useSemanasPlan` (la key lleva los `estado_updated_at` de todos, así se recalcula cuando alguien cambia filtros o propias) y muestra "Semana de" + `NavegadorPropias` + `CalendarioPlan` con `showCupos={false}` (es una foto), con un aviso ámbar si a alguien no le entran sus propias. **El orden de la lista se congela** mientras no cambie el conjunto de planes, para que votar no mueva la card de abajo del dedo. Con elegido, `BannerElegido` va arriba de todo con las comisiones en las que anotarse.
- **Diagnóstico**: con 0 planes, `DiagnosticoGrupo` pide `/diagnostico` (una vez por generación) y muestra hasta 3 sugerencias. Si la restricción es tuya, "Aplicar" la afloja y regenera; si es de otro, "Avisarle" abre WhatsApp; si es una materia en común, "Sacarla" o "Pasar a propia" (la saca de las comunes y la suma a tus propias con lo que ya habías filtrado).
- **Home**: tarjeta "¿Cursás con amigos?" para logueados, descartable para siempre (localStorage `planify:cursas-con-amigos-descartada`).

## Plan de estudio interactivo

`/planes-estudio` muestra el plan de la carrera activa (`useCareer`). El usuario marca cada materia como pendiente / cursando / regularizada / aprobada (con nota: botones 4–10 o "Otro", un input libre de 2 a 10 con hasta 2 decimales que acepta coma o punto — `parseNota` / `formatNota` en `lib/planEstudio.ts`; es `type="text" inputMode="decimal"` porque `type="number"` no deja tipear la coma en algunos teclados) y ve qué correlativas se desbloquean y su promedio con y sin CBC. Anónimos ven el plan y pueden cambiar de carrera, pero editar abre el login. El progreso se guarda por carrera en `/me/plan-estudio` (ver [backend/CLAUDE.md](../backend/CLAUDE.md#endpoints)), con update optimista en `usePlanProgreso`.

**Los datos del plan son JSON en `src/data/planes-estudio/<slug>.json`**, pensados para editarse a mano:

| Campo | Qué es |
| --- | --- |
| `ciclos[]` | `id`, `nombre`, `descripcion`, `color` (hex de 6 dígitos), `es_cbc` (excluye del promedio "sin CBC"). El orden es el de las columnas. |
| `materias[].id` | Slug estable (`a-z0-9-`). **Es la clave del progreso guardado: renombrarlo hace perder lo marcado.** |
| `codigo` | Opcional, número que se muestra antes del nombre. |
| `tipo` | `materia` (default), `electiva`, `practica` (estas dos admiten nombre libre), `requisito`. |
| `lleva_nota` | Default `true`. `false` para requisitos sin nota (idioma, tesis): no piden nota ni cuentan en el promedio. |
| `columna` | Sub-columna dentro del ciclo (0-based). Sin ella se calcula por profundidad de correlativas del mismo ciclo. El orden vertical es el del array. |
| `fila` | Opcional. Si alguna materia del ciclo la tiene, el ciclo se arma como **grilla** y cada materia va en su (`columna`, `fila`), con huecos posibles y centrada en su fila (así dos materias de la misma fila quedan alineadas y la flecha entre ellas sale recta). Sin `fila` el ciclo sigue apilando por columna. Hoy la usa sólo Lic. Psicología, ubicada como la imagen oficial. Mantener el array en orden visual: la lista mobile ordena por columna + orden del array. |
| `flechas` | Opcional, en la materia **destino**: `{ "<id de la correlativa>": AjusteFlecha }` para ajustar a mano esa flecha cuando la regla general no alcanza. Ver abajo. |
| `correlativas` | Se cumplen con la materia cursando, regularizada o aprobada. Se dibujan como flecha continua. |
| `correlativas_final` | Se cumplen sólo con la materia aprobada. Flecha punteada que sólo se dibuja al activar la materia (como en las imágenes oficiales, donde van como texto). |
| `correlativas_ciclos` | Requiere aprobadas **todas** las materias de esos ciclos (Profesorado → Área Pedagógica). Sin flechas. |
| (implícito) | Toda materia fuera de un ciclo `es_cbc` exige el CBC completo aprobado, sin declararlo en el JSON: `requisitos()` lo agrega con `implicito: true`. La lista lo oculta en "Requiere: …" una vez cumplido. |
| `notas[]` | Texto al pie. |

Nueva carrera: crear el JSON y sumarlo al array de `PLANES` en [lib/planEstudio.ts](src/lib/planEstudio.ts). En dev, `validarPlan` loguea por consola ids duplicados, referencias inexistentes y correlativas circulares.

Las correlatividades se transcribieron de las imágenes oficiales de cada carrera; varias flechas eran ambiguas (sobre todo en Musicoterapia), así que ante un reclamo de un usuario lo primero es revisar el JSON.

UI: marcar una materia bloqueada **está permitido a propósito** (equivalencias, cambios de plan, errores en los datos) y muestra un aviso. Desktop (≥768px) usa `PlanDiagrama`: las flechas son un SVG absolute medido con `getBoundingClientRect` + `ResizeObserver`, con rutas ortogonales calculadas en [plan-estudio/rutas.ts](src/components/plan-estudio/rutas.ts) (lógica pura). La gramática copia la imagen oficial:

- Cada materia sale por un único punto y **todas sus flechas se abren de un solo vertical**, apenas sale (el carril va pegado a su columna, no a la de destino).
- Cada materia destino tiene una **altura de viaje** (`alturaDe`): sus correlativas se suben a ella en ese mismo vertical y de ahí en adelante van colineales, o sea superpuestas en **una sola línea con una sola punta**. Por eso las dos cosas conviven: el empalme entre correlativas queda al lado de las materias de origen sin romper el vertical único de cada una. La clave es que el cambio de altura pasa en el origen; si se hace contra el destino hay que elegir entre una cosa o la otra.
- Esa altura es una franja libre entre filas, así la línea no pasa por arriba de las columnas que haya en el medio, y se elige lo más cerca posible del centro del nodo destino. Si alguna correlativa ya sale a una altura que cae dentro del nodo (`MARGEN_ENTRADA`), esa es la altura de viaje: su flecha queda recta y el resto se le engancha. Si la franja no cae dentro del nodo, un último vertical (`ajuste`, ya compartido por todas) la acomoda contra el destino.
- Dos verticales comparten carril si no se pisan en altura, y el orden de los carriles del pasillo se elige **minimizando cruces** (`ordenarCarriles`: swaps sobre varios órdenes de arranque). Pesa triple el caso en que un carril sale a la misma altura a la que entra otro que quedó a su derecha: ahí las dos horizontales se superponen y parecen una sola línea que va de una materia a la otra, que es mentira. Al revés no se tocan, así que alcanza con ordenarlos.
- **Sin puntitos en los empalmes**: se probaron y el usuario los sacó. Con el empalme cerca del origen se entiende igual.
- Las salidas y las llegadas (`ajuste`) **no comparten carril**: una salida tiene que quedar a la izquierda de la llegada a la que alimenta (`conecta` en `ordenarCarriles`; si no, la horizontal vuelve para atrás), y si se mezclan en un carril dos pares pueden pedir órdenes opuestos — pasaba en T.O. con Ortopedia.
- **Cruces**: `rutear` devuelve `cruces` (horizontal de una flecha contra vertical de otra, con el punto adentro de los dos tramos y sin que ninguna flecha doble ahí, porque eso es un empalme). El componente corta la de abajo con un trazo blanco: la horizontal pasa por arriba, salvo que la vertical sea de la materia activa (una flecha resaltada nunca se corta).
- La franja de viaje nunca sube por encima de la primera fila del diagrama entero (no la de las columnas del medio: en la grilla pueden arrancar más abajo y si no, Historia → Ética no sale recta).
- `MARGEN_NODO` tiene que quedar por debajo del hueco entre filas o ninguna franja califica y las flechas terminan rodeando el diagrama por abajo.
- `rutear` devuelve además `pasillos`: el ancho que cada pasillo necesita para sus carriles. El componente lo compara contra el gap del layout (`GAP_COLUMNAS` / `GAP_CICLOS`, que espejan las clases de Tailwind) y separa las columnas lo justo con un `marginRight`. Es una **segunda pasada** que no cicla: lo que se pide depende de cuántos carriles hay (o sea de las alturas), no de lo ancho que quedó el pasillo. `AIRE_CARRIL` tiene que superar el padding de la caja del ciclo o el primer carril cae sobre su borde; entre ciclos se usa `AIRE_CICLOS`, que además saltea el borde, para que los carriles caigan en el hueco entre cajas. En la grilla, un pasillo sin carriles se angosta a `GAP_VACIO`.

**Ajustes por flecha (`flechas`)** — se resuelven en `rutear`; lo que no se ajusta sigue automático. Campos (`AjusteFlecha` en [lib/planEstudio.ts](src/lib/planEstudio.ts)):

| Campo | Efecto |
| --- | --- |
| `tronco` | Clave del tramo compartido (default: el id del destino). Flechas con el mismo tronco comparten horizontal de viaje y vertical de llegada **aunque vayan a destinos distintos**: un bus. Usarlo sólo si cada origen del tronco es correlativa de cada destino, si no la línea miente (ej.: Mód I + II → Clínica I / Jurídica / Clínica II). |
| `altura` / `desvio` | Altura de viaje del tronco: `"<id>"` (centro de esa materia) o `"<id>:arriba"` / `"<id>:abajo"` (mitad del hueco contra la vecina de su columna), más un corrimiento en px. Va referida a materias y no a píxeles para aguantar cambios de alto. Con varios destinos, sin `altura` manda el primero. |
| `carril` | Posición del vertical de salida del **origen** dentro de su pasillo (0 = pegado a la columna). Aplica a todas las flechas de ese origen, así que alcanza con ponerlo en una. Varios forzados al mismo número comparten carril; los no forzados llenan los huecos en el orden que minimiza cruces. |
| `carrilLlegada` | Lo mismo para el vertical de llegada del tronco. Ponerlo en una flecha que **pida** ese vertical (una cuyo destino no quede a la altura de viaje), si no se ignora. |
| `opacidad` | Opacidad en reposo de esa flecha (default 0.7). |

Para iterar: el pasillo se ensancha con cada carril y a 1440px el contenedor mide 1206px. Lic. Psicología entra justo, así que sumar un carril obliga a compartir otro (por ejemplo, Procesos y Neurofisiología comparten el 0 porque están lejos en altura).

En reposo las flechas van tenues y al hacer hover/foco o abrir una materia se resaltan las suyas y se atenúa el resto. Las secciones de ciclo **no van posicionadas** para que el SVG se pinte encima de su fondo. Mobile tiene un switch Lista / Gráfico (default lista, la elección se guarda en localStorage `planify:plan-estudio-vista`). Lista = `PlanLista`: tabs sticky por ciclo, filas de ≥56px con "Requiere: …" y un drawer (`MateriaDrawer`) con el editor. Gráfico = `PlanDiagrama` con `touch`: mismo layout y ruteo, pero editor en el mismo `MateriaDrawer` en vez de popover, **sin handlers de hover/foco** (en touch el hover queda pegado tras el tap) — el resaltado sale sólo de la materia abierta —, `touch-action: pan-x pan-y` + `overscroll-x-contain` para que el swipe no dispare el back del navegador, y un degradé a la derecha mientras quede diagrama por scrollear.

Nombre del nodo del diagrama con `min-w-0` + `overflow-wrap:anywhere`: sin eso una palabra larga no se corta en los 140px y saca el candado de la caja.

## Componentes shadcn

Vienen ya generados en `components/ui/`. No regenerar con CLI: editar el archivo si hace falta. Si agregás uno nuevo, copiar el patrón existente (forwardRef + cva variants).

## Tipos

`lib/types.ts` espeja modelos de Pydantic del backend. Cuando cambia algo en el backend (response shape, nuevo campo), actualizar acá. No hay generación automática.

## Verificación visual

Para cambios observables en la UI: levantar el dev server (`make up` o `npm run dev`) y verificar en browser. Si el usuario te dijo que verifica él, no levantes preview.

Si igual necesitás verificar:
- `mcp__Claude_Preview__preview_start` con `name: "horarios-frontend"` (definido en `.claude/launch.json`).
- Si Docker está usando el puerto 5173, parar el container `horarios-frontend` antes (`docker stop horarios-frontend`) y restaurarlo cuando termines.
- El backend debe estar corriendo (Docker o local) para que las requests funcionen.
- CORS solo permite `localhost:5173` y `localhost:3000` (ver [backend/api/main.py:65-69](../backend/api/main.py)). Para prod (Vercel) agregar el dominio ahí.
