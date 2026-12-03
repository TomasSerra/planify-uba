import { useMemo } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "./api";
import { useAlert } from "./alert";
import { useAuth } from "./useAuth";
import type { PlanProgreso, ProgresoMateria } from "./types";
import type { Progreso } from "./planEstudio";

export function usePlanProgreso(carrera: string | null) {
  const { user, isAuthenticated, getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  const showAlert = useAlert();
  const queryKey = ["plan-progreso", user?.uid, carrera] as const;

  const query = useQuery({
    queryKey,
    enabled: isAuthenticated && carrera !== null,
    queryFn: async () => {
      const token = await getAccessTokenSilently();
      return api.getPlanProgreso(carrera!, token);
    },
  });

  const guardar = useMutation({
    mutationKey: queryKey,
    mutationFn: async (m: ProgresoMateria) => {
      const token = await getAccessTokenSilently();
      const { materia_id, ...body } = m;
      return api.putPlanMateria(carrera!, materia_id, body, token);
    },
    onMutate: async (m) => {
      await queryClient.cancelQueries({ queryKey });
      const prev = queryClient.getQueryData<PlanProgreso>(queryKey);
      queryClient.setQueryData<PlanProgreso>(queryKey, (old) => {
        const resto = (old?.materias ?? []).filter(
          (x) => x.materia_id !== m.materia_id
        );
        return {
          materias: m.estado === "pendiente" ? resto : [...resto, m],
        };
      });
      return { prev };
    },
    onError: (e, _m, ctx) => {
      queryClient.setQueryData(queryKey, ctx?.prev);
      showAlert({
        variant: "error",
        title: "No se pudo guardar",
        message: (e as Error).message,
      });
    },
    onSettled: () => {
      // Con clicks seguidos, refetchear al terminar el primero pisaría el
      // estado optimista de los que siguen en vuelo: se reconcilia al final.
      if (queryClient.isMutating({ mutationKey: queryKey }) === 1) {
        queryClient.invalidateQueries({ queryKey });
      }
    },
  });

  const reiniciar = useMutation({
    mutationFn: async () => {
      const token = await getAccessTokenSilently();
      return api.resetPlanProgreso(carrera!, token);
    },
    onSuccess: () => {
      queryClient.setQueryData<PlanProgreso>(queryKey, { materias: [] });
    },
    onError: (e) => {
      showAlert({
        variant: "error",
        title: "No se pudo reiniciar",
        message: (e as Error).message,
      });
    },
  });

  const progreso: Progreso = useMemo(
    () => new Map((query.data?.materias ?? []).map((m) => [m.materia_id, m])),
    [query.data]
  );

  return {
    progreso,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    guardar: guardar.mutate,
    reiniciar: reiniciar.mutate,
    reiniciando: reiniciar.isPending,
  };
}
