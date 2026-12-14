import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { api } from "./api";
import { useAuth } from "./useAuth";
import { meQueryKey } from "./useMe";
import type { EstadoMiembro, GrupoDetalle, GrupoResumen, Me } from "./types";

export function useGrupos() {
  const { user, isAuthenticated, getAccessTokenSilently } = useAuth();
  return useQuery({
    queryKey: ["grupos", user?.uid],
    enabled: isAuthenticated,
    refetchOnWindowFocus: true,
    queryFn: async () => api.listGrupos(await getAccessTokenSilently()),
  });
}

export const grupoKey = (id: string, uid: string | undefined) =>
  ["grupo", id, uid] as const;

// Pedir el grupo (o generar) marca `last_seen_at` en el backend, pero la lista
// y `/me` siguen cacheados con la novedad prendida: sin esto el punto y el badge
// quedan hasta que venza el staleTime.
export function marcarGrupoVisto(
  queryClient: QueryClient,
  id: string,
  uid: string | undefined
) {
  const lista = queryClient.getQueryData<GrupoResumen[]>(["grupos", uid]);
  if (!lista?.find((g) => g.id === id)?.novedades) return;
  queryClient.setQueryData<GrupoResumen[]>(["grupos", uid], (old) =>
    old?.map((g) => (g.id === id ? { ...g, novedades: false } : g))
  );
  queryClient.setQueryData<Me>(meQueryKey(uid), (old) =>
    old
      ? { ...old, grupos_con_novedades: Math.max(0, old.grupos_con_novedades - 1) }
      : old
  );
}

// Sin push ni polling, para que la DB pueda dormirse aunque quede una pestaña
// abierta: lo que cambian los demás se ve al entrar, al volver el foco, con la
// respuesta de cada acción propia y al generar (que devuelve el grupo).
export function useGrupo(id: string) {
  const { user, isAuthenticated, getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: grupoKey(id, user?.uid),
    enabled: isAuthenticated && !!id,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const grupo = await api.getGrupo(id, await getAccessTokenSilently());
      marcarGrupoVisto(queryClient, id, user?.uid);
      return grupo;
    },
  });
}

// Las semanas de un plan guardado dependen del estado actual de cada uno: la
// key lleva la hora del último cambio de cada integrante, así se recalculan
// cuando alguien cambia sus filtros o sus propias, y volver a un plan ya visto
// no las pide de nuevo.
export function useSemanasPlan(grupo: GrupoDetalle, key: string | null) {
  const { user, isAuthenticated, getAccessTokenSilently } = useAuth();
  const firma = grupo.miembros
    .map((m) => `${m.usuario.uid}:${m.estado_updated_at ?? ""}`)
    .join("|");
  return useQuery({
    queryKey: ["grupo", grupo.id, user?.uid, "semanas", key, firma],
    enabled: isAuthenticated && key != null,
    staleTime: Infinity,
    queryFn: async () =>
      api.semanasPlan(grupo.id, key!, await getAccessTokenSilently()),
  });
}

export const ESTADO_VACIO: EstadoMiembro = {
  dias_excluidos: [],
  franjas_excluidas: [],
  sedes_permitidas: [],
  max_bache_horas: null,
  min_dias_semana: null,
  max_dias_semana: null,
  min_horas_dia: null,
  max_horas_dia: null,
  solo_con_cupos: false,
  preferencias: {},
  propias: [],
};

// Mutations que devuelven el grupo entero: se escribe directo en el cache.
// `["grupos"]` se invalida porque cambia el resumen de la lista. `["me"]` no:
// las novedades sólo cuentan cambios de otros, así que lo que hace uno no mueve
// su propio badge. Si falla, lo más probable es que otro haya cambiado el grupo
// y la pantalla esté vieja (no hay polling): se vuelve a pedir.
export function useGrupoMutation<V>(
  id: string,
  fn: (vars: V, token: string) => Promise<GrupoDetalle>
) {
  const { user, getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: V) => fn(vars, await getAccessTokenSilently()),
    onSuccess: (detalle) => {
      queryClient.setQueryData(grupoKey(id, user?.uid), detalle);
      queryClient.invalidateQueries({ queryKey: ["grupos"] });
    },
    onError: () =>
      queryClient.invalidateQueries({ queryKey: grupoKey(id, user?.uid) }),
  });
}

export function grupoInviteUrl(code: string): string {
  return `${window.location.origin}/g/${code}`;
}

export function textoInvitacionGrupo(code: string): string {
  return `Sumate a mi grupo de Planify así armamos los horarios juntos: ${grupoInviteUrl(code)}`;
}

export function nombreGrupo(
  grupo: { nombre: string | null; miembros: { uid: string; nombre: string | null }[] },
  miUid: string | undefined
): string {
  if (grupo.nombre) return grupo.nombre;
  const otros = grupo.miembros
    .filter((m) => m.uid !== miUid)
    .map((m) => m.nombre?.trim().split(/\s+/)[0] ?? "Alguien");
  if (otros.length === 0) return "Solo vos";
  if (otros.length === 1) return `Vos y ${otros[0]}`;
  return `Vos, ${otros.slice(0, -1).join(", ")} y ${otros[otros.length - 1]}`;
}
