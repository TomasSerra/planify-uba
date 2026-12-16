import { useEffect, useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { api } from "./api";
import { useAuth } from "./useAuth";
import type { UsuarioBusqueda } from "./types";

export function useAmigos() {
  const { user, isAuthenticated, getAccessTokenSilently } = useAuth();
  return useQuery({
    queryKey: ["amigos", user?.uid],
    enabled: isAuthenticated,
    refetchOnWindowFocus: true,
    queryFn: async () => api.getAmigos(await getAccessTokenSilently()),
  });
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function normalizarBusqueda(q: string): string {
  return q.trim().replace(/^@/, "");
}

export function useBuscarUsuarios(q: string) {
  const { user, isAuthenticated, getAccessTokenSilently } = useAuth();
  const term = useDebounced(normalizarBusqueda(q), 400);
  const query = useQuery({
    queryKey: ["buscar-usuarios", user?.uid, term],
    enabled: isAuthenticated && term.length >= 2,
    staleTime: 15_000,
    queryFn: async () =>
      api.buscarUsuarios(term, await getAccessTokenSilently()),
  });
  return { ...query, term };
}

// Tras cualquier cambio de amistad: la lista, los contadores de /me (badge de
// la lateral) y la `relacion` de las búsquedas cacheadas quedan viejos.
function invalidarAmigos(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ["amigos"] });
  queryClient.invalidateQueries({ queryKey: ["me"] });
  queryClient.invalidateQueries({ queryKey: ["buscar-usuarios"] });
}

// Update optimista de la `relacion` en los resultados de búsqueda, para que el
// botón cambie al instante sin esperar al refetch.
function marcarRelacion(
  queryClient: QueryClient,
  uid: string,
  relacion: UsuarioBusqueda["relacion"],
) {
  queryClient.setQueriesData<UsuarioBusqueda[] | undefined>(
    { queryKey: ["buscar-usuarios"] },
    (old) => old?.map((u) => (u.uid === uid ? { ...u, relacion } : u)),
  );
}

type AccionAmigo = "enviar" | "aceptar" | "borrarSolicitud" | "eliminar";

export function useAccionAmigo() {
  const { getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      accion,
      uid,
    }: {
      accion: AccionAmigo;
      uid: string;
    }) => {
      const token = await getAccessTokenSilently();
      switch (accion) {
        case "enviar": {
          const r = await api.enviarSolicitud(uid, token);
          marcarRelacion(
            queryClient,
            uid,
            r.estado === "enviada" ? "enviada" : "amigos",
          );
          return;
        }
        case "aceptar":
          await api.aceptarSolicitud(uid, token);
          marcarRelacion(queryClient, uid, "amigos");
          return;
        case "borrarSolicitud":
          await api.borrarSolicitud(uid, token);
          marcarRelacion(queryClient, uid, "ninguna");
          return;
        case "eliminar":
          await api.eliminarAmigo(uid, token);
          marcarRelacion(queryClient, uid, "ninguna");
          return;
      }
    },
    onSettled: () => invalidarAmigos(queryClient),
  });
}

export function useAceptarInvitacion() {
  const { getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (code: string) =>
      api.aceptarInvitacion(code, await getAccessTokenSilently()),
    onSettled: () => invalidarAmigos(queryClient),
  });
}

export function inviteUrl(code: string): string {
  return `${window.location.origin}/i/${code}`;
}

export function whatsappUrl(texto: string): string {
  return `https://wa.me/?text=${encodeURIComponent(texto)}`;
}

export function textoInvitacion(code: string): string {
  return `Sumame como amigo en Planify así armamos los horarios juntos: ${inviteUrl(code)}`;
}
