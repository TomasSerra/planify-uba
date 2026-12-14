export type TipoCurso = "teorico" | "seminario" | "comision";

export interface MateriaListItem {
  codigo: number;
  nombre: string;
  // Total histórico, incluye cátedras que ya no se dictan. Lo usa el buscador
  // de reseñas, que debe seguir encontrando materias discontinuadas.
  cant_catedras: number;
  // Las que se dictan este cuatrimestre. En 0 la materia no se ofrece y se
  // oculta del selector del armador de planes. Siempre presente: las requests
  // llevan `?v=DATA_VERSION`, así que nunca se sirve un payload viejo (ver api.ts).
  cant_catedras_vigentes: number;
  // Se cursa todo el año: la fuente sólo la publica en el 1er cuatrimestre. En
  // estas materias los filtros de cátedra y comisión son gratis.
  anual: boolean;
}

export interface CursoSummary {
  id: number;
  tipo: TipoCurso | string;
  codigo: string;
  dia: string | null;
  hora_inicio: string | null;
  hora_fin: string | null;
  aula: string | null;
}

export interface CursoEnPlan extends CursoSummary {
  catedra_id: number;
  profesor: string | null;
  sede: string | null;
  vacantes?: number | null;
}

export interface OpcionMateria {
  materia_codigo: number;
  materia_nombre: string;
  catedra_id: number;
  catedra_numero: string | null;
  catedra_titular: string | null;
  cursos: CursoEnPlan[];
}

export interface Plan {
  opciones: OpcionMateria[];
}

export interface FranjaExcluida {
  dias: string[];
  hora_inicio: string; // "HH:MM"
  hora_fin: string;
}

export interface MateriaSeleccionada {
  codigo: number;
  catedra_id: number | null;
  // null = todos (sin filtro). [] = ninguno (sin opciones para esa materia).
  // Lista no vacía = subset explícito.
  profesores: string[] | null;
  // Sede específica para esta materia. Hace override de sedes_permitidas general.
  sede?: string | null;
  // Comisión exacta dentro de la cátedra elegida. Requiere catedra_id: los
  // códigos de comisión se repiten entre cátedras.
  comision_codigo?: string | null;
  // Desatan la comisión del teórico/seminario que obliga: puede ir con cualquiera
  // de su cátedra. false (default) = atado, como siempre.
  teorico_libre?: boolean;
  seminario_libre?: boolean;
}

export interface PlanRequest {
  materias: MateriaSeleccionada[];
  dias_excluidos?: string[];
  franjas_excluidas?: FranjaExcluida[];
  sedes_permitidas?: string[];
  max_bache_horas?: number | null;
  min_dias_semana?: number | null;
  max_dias_semana?: number | null;
  min_horas_dia?: number | null;
  max_horas_dia?: number | null;
  max_planes?: number;
  solo_con_cupos?: boolean;
}

export interface ComisionOpcion {
  codigo: string;
  profesor: string | null;
  sede: string | null;
}

export interface CatedraOpcion {
  id: number;
  numero: string | null;
  titular: string | null;
  cuatrimestre: string | null;
  // Se dicta este cuatrimestre. El endpoint devuelve vigentes y no vigentes:
  // el armador de planes filtra, el diálogo de reseñas a propósito no.
  vigente: boolean;
  profesores: string[];
  comisiones: ComisionOpcion[];
  // Reseñas de la cátedra (para mostrar estrellas en el selector del planner).
  avg_rating: number | null;
  review_count: number;
  // Si alguna comisión de la cátedra obliga un teórico / un seminario. Los
  // toggles de "coincide con su práctico" sólo se muestran cuando hay obligación.
  obliga_teorico?: boolean;
  obliga_seminario?: boolean;
}

export interface ProfesorRating {
  avg_rating: number | null;
  review_count: number;
}

export interface MateriaOpciones {
  codigo: number;
  nombre: string;
  catedras: CatedraOpcion[];
  // Promedio por profesor (clave = nombre) para mostrar estrella + nota.
  profesores_rating: Record<string, ProfesorRating>;
}

export interface PlanResponse {
  planes: Plan[];
  total_generados: number;
  materias_sin_opciones: number[];
}

export interface FavoriteFilters {
  dias_excluidos: string[];
  franjas_excluidas: FranjaExcluida[];
  sedes_permitidas: string[];
  max_bache_horas?: number | null;
  min_dias_semana?: number | null;
  max_dias_semana?: number | null;
  min_horas_dia?: number | null;
  max_horas_dia?: number | null;
  solo_con_cupos?: boolean;
  materias: Array<{
    codigo: number;
    nombre: string;
    catedra_id: number | null;
    catedra_label: string | null;
    profesores: string[] | null;
    sede?: string | null;
    comision_codigo?: string | null;
    teorico_libre?: boolean;
    seminario_libre?: boolean;
    // Snapshot: define si cátedra/comisión contaban como filtro Pro. Ausente en
    // entradas de historial viejas → se asume false (el lado seguro).
    anual?: boolean;
  }>;
}

export interface PlanHistoryEntry {
  id: string;
  createdAt: number;
  request: PlanRequest;
  filters: FavoriteFilters;
  response: PlanResponse;
}

export interface Favorite {
  id: number;
  plan: Plan;
  filters: FavoriteFilters | null;
  // Nullables: los favoritos guardados antes del modal de nombre no tienen
  // ninguno de los dos. La card los muestra como "Sin nombre".
  nombre: string | null;
  descripcion: string | null;
  created_at: string;
}

export const DIAS = [
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
] as const;

export interface Carrera {
  slug: string;
  nombre: string;
  sedes: string[];
}

export interface UserProfile {
  carrera: string | null;
  nombre: string | null;
  username: string | null;
  username_confirmado: boolean;
  photo_url: string | null;
}

export interface SubscriptionState {
  active: boolean;
  valid_until: string | null;
}

export interface Me {
  carrera: string | null;
  nombre: string | null;
  // null sólo mientras el perfil no tiene nombre (el backend lo genera lazy).
  username: string | null;
  // false → el UsernameDialog se abre la primera vez que entra a Amigos.
  username_confirmado: boolean;
  invite_code: string | null;
  photo_url: string | null;
  subscription: SubscriptionState;
  solicitudes_pendientes: number;
  grupos_con_novedades: number;
}

// --- Amigos ------------------------------------------------------------------

export type Relacion = "ninguna" | "enviada" | "recibida" | "amigos";

export interface UsuarioPublico {
  uid: string;
  nombre: string | null;
  username: string | null;
  carrera: string | null;
  photo_url: string | null;
}

export interface UsuarioBusqueda extends UsuarioPublico {
  relacion: Relacion;
}

export interface AmigosResponse {
  amigos: UsuarioPublico[];
  recibidas: UsuarioPublico[];
  enviadas: UsuarioPublico[];
}

export interface UsernameDisponible {
  disponible: boolean;
  motivo: "invalido" | "reservado" | "tomado" | null;
  sugerencias: string[];
}

export interface SolicitudResponse {
  estado: "enviada" | "amigos" | "ya_eran";
}

export interface InvitacionPreview {
  usuario: UsuarioPublico;
  es_pro: boolean;
  relacion: Relacion | "propio" | null;
}

export interface InvitacionAceptada {
  estado: "amigos" | "ya_eran";
  usuario: UsuarioPublico;
}

// --- Progreso del plan de estudio -------------------------------------------

export type EstadoMateria = "pendiente" | "cursando" | "regularizada" | "aprobada";

export interface ProgresoMateria {
  materia_id: string;
  estado: EstadoMateria;
  nota: number | null;
  nombre: string | null;
}

export interface PlanProgreso {
  materias: ProgresoMateria[];
}

// --- Reseñas de cátedras ------------------------------------------------------

export type ReviewSort = "mejores" | "peores" | "mas_resenas" | "materia";

export interface CatedraRankItem {
  catedra_id: number;
  materia_codigo: number;
  materia_nombre: string;
  numero: string | null;
  titular: string | null;
  cuatrimestre: string | null;
  avg_rating: number | null;
  review_count: number;
}

export interface CatedraRankPage {
  items: CatedraRankItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface ReviewItem {
  id: number;
  // Nota de la cátedra.
  rating: number;
  comment: string | null;
  // Profesor puntuado y su nota, opcionales (o los dos o ninguno).
  profesor: string | null;
  profesor_rating: number | null;
  anio: number;
  created_at: string;
  updated_at: string;
}

export interface ProfesorStats {
  profesor: string;
  avg_rating: number | null;
  review_count: number;
}

export interface CatedraHeader {
  id: number;
  materia_codigo: number;
  materia_nombre: string;
  numero: string | null;
  titular: string | null;
  cuatrimestre: string | null;
}

export interface CatedraReviewsResponse {
  catedra: CatedraHeader;
  avg_rating: number | null;
  review_count: number;
  // Claves "1".."5" (JSON serializa las claves numéricas como string).
  distribution: Record<string, number>;
  // Todos los profesores de la cátedra con sus agregados (no filtrado).
  profesores: ProfesorStats[];
  my_review: ReviewItem | null;
  reviews: ReviewItem[];
  total: number;
  page: number;
  page_size: number;
  // True cuando la lista se recortó por el gate free (hay más reseñas ocultas).
  locked: boolean;
}

export const DEFAULT_CARRERA = "licenciatura-psicologia";

export const SEDES: Array<{ codigo: string; nombre: string }> = [
  { codigo: "HY", nombre: "Hipólito Yrigoyen" },
  { codigo: "IN", nombre: "Independencia" },
  { codigo: "SI", nombre: "San Isidro" },
  { codigo: "AV", nombre: "Avellaneda" },
  { codigo: "EC", nombre: "Eco" },
];

// --- Grupos ------------------------------------------------------------------

// Filtros de un integrante sobre una materia en común (MateriaSeleccionada sin
// el código, que es la clave del dict).
export type PreferenciaMateria = Omit<MateriaSeleccionada, "codigo">;

export interface EstadoMiembro {
  dias_excluidos: string[];
  franjas_excluidas: FranjaExcluida[];
  sedes_permitidas: string[];
  max_bache_horas: number | null;
  min_dias_semana: number | null;
  max_dias_semana: number | null;
  min_horas_dia: number | null;
  max_horas_dia: number | null;
  solo_con_cupos: boolean;
  preferencias: Record<string, PreferenciaMateria>;
  propias: MateriaSeleccionada[];
}

export interface MiembroGrupo {
  usuario: UsuarioPublico;
  es_pro: boolean;
  estado: EstadoMiembro;
  estado_updated_at: string | null;
  joined_at: string;
}

export interface MateriaGrupo {
  codigo: number;
  nombre: string;
  anual: boolean;
  added_by: string;
  con_oferta: boolean;
}

export interface GrupoDetalle {
  id: string;
  nombre: string | null;
  carrera: string;
  admin_uid: string;
  miembros: MiembroGrupo[];
  materias: MateriaGrupo[];
  solo_lectura: boolean;
  soy_admin: boolean;
  planes_votados: PlanVotado[];
  // Key del plan que votaron todos los integrantes actuales.
  elegido: string | null;
  // Secreto del link /g/:code. Sólo llega a los integrantes Pro.
  invite_code: string | null;
}

export interface GrupoInvitacionPreview {
  nombre: string | null;
  carrera: string;
  miembros: UsuarioPublico[];
  lleno: boolean;
  solo_lectura: boolean;
}

// Plan guardado en el grupo: quien lo guarda le da "Me sirve" y los demás
// votan "Me sirve" (likes) o "No me sirve" (dislikes).
export interface PlanVotado {
  key: string;
  comunes: OpcionMateria[];
  likes: string[];
  dislikes: string[];
  // null si quien lo guardó ya no está en el grupo.
  guardado_por: string | null;
  guardado_at: string;
  // Lo pone cualquier integrante. null: se titula "Plan de Ana".
  nombre: string | null;
  // false: cambiaron las materias en común desde que se guardó (es una foto).
  al_dia: boolean;
}

export type ValorVoto = 1 | -1;

// La semana de cada integrante en un plan guardado, con sus propias de ahora.
export interface SemanasPlan {
  // Por uid: cómo encajan sus propias (hasta 5 para quien pidió, 1 para el
  // resto). Sin propias: [[]]. Lista vacía: no le entran.
  por_miembro: Record<string, OpcionMateria[][]>;
  // Propias que sus filtros dejan sin opciones aun sin el plan.
  sin_opciones: { uid: string | null; codigo: number }[];
  truncado: boolean;
}

export interface GrupoResumen {
  id: string;
  nombre: string | null;
  carrera: string;
  miembros: UsuarioPublico[];
  n_materias: number;
  novedades: boolean;
  solo_lectura: boolean;
  soy_admin: boolean;
  elegido: boolean;
  updated_at: string;
}

export interface PlanGrupo {
  key: string;
  comunes: OpcionMateria[];
  // Por uid: completaciones de sus materias propias (hasta 5 para quien
  // generó, 1 para el resto). Sin propias: [[]].
  por_miembro: Record<string, OpcionMateria[][]>;
}

export interface GrupoPlanResponse {
  planes: PlanGrupo[];
  total_generados: number;
  truncado: boolean;
  // uid null = problema del grupo (sin oferta, intersección vacía, cupos).
  sin_opciones: { uid: string | null; codigo: number }[];
}

// La página del grupo no hace polling: generar trae además el grupo como está
// ahora, así se ve lo que cambiaron los demás.
export interface GenerarGrupoResponse extends GrupoPlanResponse {
  grupo: GrupoDetalle;
}

export type FiltroRelajable =
  | "dias_excluidos"
  | "franjas_excluidas"
  | "sedes_permitidas"
  | "max_bache_horas"
  | "dias_semana"
  | "horas_dia"
  | "solo_con_cupos";

export interface Relajacion {
  tipo: "filtro" | "preferencia" | "propia" | "comun";
  uid: string | null;
  codigo: number | null;
  filtro: FiltroRelajable | null;
  planes: number;
  // Llegó al tope del diagnóstico: se muestra "50+".
  mas: boolean;
}

export interface DiagnosticoGrupo {
  sugerencias: Relajacion[];
  completo: boolean;
}
