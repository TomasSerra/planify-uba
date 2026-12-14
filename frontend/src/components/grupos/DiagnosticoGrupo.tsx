import { useQuery } from "@tanstack/react-query";
import { ArrowRightLeft, Lightbulb, Trash2, Wand2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { whatsappUrl } from "@/lib/useAmigos";
import type { FiltroRelajable, GrupoDetalle, Relajacion } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WhatsAppIcon } from "@/components/amigos/CompartirLink";
import { primerNombre } from "./resumen";

const FILTRO: Record<FiltroRelajable, string> = {
  dias_excluidos: "los días bloqueados",
  franjas_excluidas: "las franjas bloqueadas",
  sedes_permitidas: "el filtro de sedes",
  max_bache_horas: "el máximo de bache",
  dias_semana: "el límite de días por semana",
  horas_dia: "el límite de horas por día",
  solo_con_cupos: "«Sólo con cupos»",
};

function cuantos(r: Relajacion): string {
  if (r.mas) return `aparecen ${r.planes}+ planes`;
  return r.planes === 1 ? "aparece 1 plan" : `aparecen ${r.planes} planes`;
}

// La condición en segunda persona: para mostrársela a quien la tiene que
// cambiar (vos en pantalla, o tu amigo en el mensaje de WhatsApp).
function condicionVos(r: Relajacion, materia: string): string {
  switch (r.tipo) {
    case "filtro":
      return `sacás ${FILTRO[r.filtro!]}`;
    case "preferencia":
      return `dejás ${materia} sin filtros`;
    case "propia":
      return `sacás ${materia} de tus materias`;
    case "comun":
      return `${materia} no va en común`;
  }
}

function condicionDe(r: Relajacion, quien: string, materia: string): string {
  switch (r.tipo) {
    case "filtro":
      return `${quien} saca ${FILTRO[r.filtro!]}`;
    case "preferencia":
      return `${quien} deja ${materia} sin filtros`;
    case "propia":
      return `${quien} saca ${materia} de sus materias`;
    case "comun":
      return `${materia} no va en común`;
  }
}

// "Qué lo traba" cuando no sale ningún plan, como el "Remove filters" de
// Airbnb con 0 resultados: cada sugerencia dice cuántos planes destraba y trae
// el botón para hacerlo. Si la restricción es de otro, se le avisa.
export function DiagnosticoGrupo({
  grupo,
  intento,
  miUid,
  nombreMateria,
  onAplicar,
  onSacarComun,
  onPasarAPropia,
}: {
  grupo: GrupoDetalle;
  intento: string;
  miUid: string;
  nombreMateria: (codigo: number) => string;
  onAplicar: (r: Relajacion) => void;
  onSacarComun: (codigo: number) => void;
  onPasarAPropia: (codigo: number) => void;
}) {
  const { getAccessTokenSilently } = useAuth();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["grupo-diagnostico", grupo.id, miUid, intento],
    staleTime: Infinity,
    retry: false,
    queryFn: async () =>
      api.diagnosticoGrupo(grupo.id, await getAccessTokenSilently()),
  });

  if (isError) return null;
  if (isLoading || !data) {
    return (
      <div className="mt-4 space-y-2">
        <p className="text-xs text-amber-800">Buscando qué los traba…</p>
        <Skeleton className="h-12 w-full rounded-xl bg-amber-100" />
        <Skeleton className="h-12 w-full rounded-xl bg-amber-100" />
      </div>
    );
  }
  if (data.sugerencias.length === 0) {
    return (
      <p className="mt-3 text-amber-800">
        No hay una sola cosa que alcance a destrabarlo: prueben aflojar varios
        filtros o sacar materias.
      </p>
    );
  }

  const link = typeof window !== "undefined" ? window.location.href : "";

  return (
    <div className="mt-4 space-y-2">
      <p className="flex items-center gap-1.5 font-medium text-amber-900">
        <Lightbulb className="size-4" />
        Qué lo destraba
      </p>
      {data.sugerencias.map((r) => {
        const materia = r.codigo != null ? nombreMateria(r.codigo) : "";
        const mia = r.uid === miUid;
        const otro = grupo.miembros.find((m) => m.usuario.uid === r.uid);
        const quien = primerNombre(otro?.usuario.nombre);
        const texto =
          mia || r.tipo === "comun"
            ? `Si ${condicionVos(r, materia)}, ${cuantos(r)}.`
            : `Si ${condicionDe(r, quien, materia)}, ${cuantos(r)}.`;
        return (
          <div
            key={`${r.tipo}-${r.uid}-${r.codigo}-${r.filtro}`}
            className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-white/70 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <span className="text-amber-950">{texto}</span>
            <span className="flex shrink-0 gap-2">
              {r.tipo === "comun" ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onPasarAPropia(r.codigo!)}
                  >
                    <ArrowRightLeft className="size-3.5" />
                    Pasar a propia
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onSacarComun(r.codigo!)}
                  >
                    <Trash2 className="size-3.5" />
                    Sacarla
                  </Button>
                </>
              ) : mia ? (
                <Button size="sm" onClick={() => onAplicar(r)}>
                  <Wand2 className="size-3.5" />
                  Aplicar
                </Button>
              ) : (
                <Button size="sm" variant="outline" asChild>
                  <a
                    href={whatsappUrl(
                      `En nuestro grupo de Planify no sale ningún plan: si ${condicionVos(r, materia)}, ${cuantos(r)}. ¿Te animás? ${link}`,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <WhatsAppIcon className="size-3.5" />
                    Avisarle a {quien}
                  </a>
                </Button>
              )}
            </span>
          </div>
        );
      })}
      {!data.completo && (
        <p className="text-xs text-amber-700">
          No llegamos a probar todo: puede haber otras salidas.
        </p>
      )}
    </div>
  );
}
