import { useEffect, useRef, useState } from "react";

// Paginación en memoria para listas que ya vinieron enteras del backend.
// `reset` vuelve a la página 1 cuando cambia (ej. el texto del filtro). Si la
// lista se achica (se borró el último de la página) la página se acomoda sola.
export function usePaginado<T>(items: T[], porPagina: number, reset?: unknown) {
  const [pagina, setPagina] = useState(1);
  const anclaRef = useRef<HTMLDivElement>(null);
  const totalPaginas = Math.max(1, Math.ceil(items.length / porPagina));
  const actual = Math.min(pagina, totalPaginas);

  useEffect(() => setPagina(1), [reset]);

  const irA = (p: number) => {
    setPagina(p);
    // Sólo scrollea si el principio de la lista quedó fuera de pantalla.
    const el = anclaRef.current;
    if (el && el.getBoundingClientRect().top < 0) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return {
    visibles: items.slice((actual - 1) * porPagina, actual * porPagina),
    pagina: actual,
    totalPaginas,
    irA,
    anclaRef,
  };
}
