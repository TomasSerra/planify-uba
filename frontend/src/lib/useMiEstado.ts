import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import { useAuth } from "./useAuth";
import { useAlert } from "./alert";
import { usePaywall } from "./paywall";
import { grupoKey } from "./useGrupos";
import type { EstadoMiembro, GrupoDetalle } from "./types";

const DEBOUNCE_MS = 1500;

const ERRORES: Record<string, string> = {
  propia_en_comun:
    'Una de tus materias propias ya está en común: sacala de "Solo vos".',
  max_materias: "Podés tener hasta 10 materias entre las en común y las tuyas.",
  materia_no_encontrada: "Una de tus materias no es de la carrera del grupo.",
  solo_lectura: "El grupo está en solo lectura: nadie tiene Pro activo.",
};

// Estado propio del integrante con autosave (como Google Docs): se edita local
// y se manda al servidor 1,5 s después del último cambio (o nada, si quedó como
// estaba guardado). Se inicializa una sola vez por grupo; los refetch no lo
// pisan, así no se pierde lo que se está tipeando. `flush` fuerza el guardado pendiente (lo usa "Generar").
export function useMiEstado(grupo: GrupoDetalle | undefined) {
  const { user, getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  const showAlert = useAlert();
  const openPaywall = usePaywall();
  const [estado, setEstadoLocal] = useState<EstadoMiembro | null>(null);
  const [guardando, setGuardando] = useState(false);
  const latest = useRef<EstadoMiembro | null>(null);
  // Lo último que aceptó el servidor: si rechaza un guardado, se vuelve acá.
  const confirmado = useRef<EstadoMiembro | null>(null);
  const sucio = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enCurso = useRef<Promise<boolean> | null>(null);
  const grupoId = grupo?.id;

  const inicializadoPara = useRef<string | null>(null);
  useEffect(() => {
    if (!grupo || !user || inicializadoPara.current === grupo.id) return;
    const mio = grupo.miembros.find((m) => m.usuario.uid === user.uid);
    if (!mio) return;
    inicializadoPara.current = grupo.id;
    latest.current = mio.estado;
    confirmado.current = mio.estado;
    setEstadoLocal(mio.estado);
  }, [grupo, user]);

  const guardar = useCallback(async (): Promise<boolean> => {
    if (grupoId == null || !latest.current) return true;
    sucio.current = false;
    const enviado = latest.current;
    // Prender y apagar el mismo filtro no amerita un viaje a la DB.
    if (JSON.stringify(enviado) === JSON.stringify(confirmado.current)) {
      return true;
    }
    setGuardando(true);
    try {
      const resp = await api.putMiEstado(
        grupoId,
        enviado,
        await getAccessTokenSilently(),
      );
      confirmado.current = resp.estado;
      if (latest.current === enviado) {
        latest.current = resp.estado;
        setEstadoLocal(resp.estado);
      }
      queryClient.setQueryData<GrupoDetalle | undefined>(
        grupoKey(grupoId, user?.uid),
        (old) =>
          old && {
            ...old,
            miembros: old.miembros.map((m) =>
              m.usuario.uid === user?.uid
                ? {
                    ...m,
                    estado: resp.estado,
                    estado_updated_at: resp.estado_updated_at,
                  }
                : m,
            ),
          },
      );
      return true;
    } catch (e) {
      // Sin ediciones posteriores, la pantalla vuelve a lo que tiene el
      // servidor: si no, mostraría filtros que no se guardaron y "Generar"
      // usaría otros. Si hubo ediciones, su propio guardado ya está en cola.
      if (latest.current === enviado && confirmado.current) {
        latest.current = confirmado.current;
        setEstadoLocal(confirmado.current);
      }
      // Sin polling, un rechazo suele ser por un cambio de otro que la
      // pantalla todavía no muestra (ej.: la hizo común): se trae lo último.
      void queryClient.invalidateQueries({
        queryKey: grupoKey(grupoId, user?.uid),
      });
      const detalle =
        e instanceof ApiError ? e.message.replace(/^\d+\s*/, "") : "";
      if (e instanceof ApiError && detalle === "filtros_pro") {
        openPaywall("filtros");
      } else {
        showAlert({
          title: "No pudimos guardar tus cambios",
          message: ERRORES[detalle] ?? "Revisá tu conexión y volvé a intentar.",
        });
      }
      return false;
    } finally {
      setGuardando(false);
    }
  }, [
    grupoId,
    getAccessTokenSilently,
    queryClient,
    user?.uid,
    openPaywall,
    showAlert,
  ]);

  // Un guardado por vez: dos PUT en paralelo pueden llegar al servidor en
  // cualquier orden y dejar guardado el más viejo. Devuelve si quedó todo
  // guardado (false si falló el último intento).
  const encolar = useCallback((): Promise<boolean> => {
    const p = (enCurso.current ?? Promise.resolve(true)).then((ok) =>
      sucio.current ? guardar() : ok,
    );
    enCurso.current = p;
    void p.finally(() => {
      if (enCurso.current === p) enCurso.current = null;
    });
    return p;
  }, [guardar]);

  const setEstado = useCallback(
    (fn: (e: EstadoMiembro) => EstadoMiembro) => {
      if (!latest.current) return;
      const next = fn(latest.current);
      latest.current = next;
      setEstadoLocal(next);
      sucio.current = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void encolar();
      }, DEBOUNCE_MS);
    },
    [encolar],
  );

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    return encolar();
  }, [encolar]);

  // Si se va de la página con cambios sin guardar, se mandan igual.
  const encolarRef = useRef(encolar);
  encolarRef.current = encolar;
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        if (sucio.current) void encolarRef.current();
      }
    },
    [],
  );

  // Lo último que se editó, aunque React todavía no haya re-renderizado.
  const leer = useCallback(() => latest.current, []);

  return {
    estado,
    setEstado,
    leer,
    flush,
    guardando: guardando || sucio.current,
  };
}
