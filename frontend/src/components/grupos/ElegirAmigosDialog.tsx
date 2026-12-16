import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, Loader2, Search } from "lucide-react";
import { useAmigos } from "@/lib/useAmigos";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar, nombreVisible } from "@/components/amigos/UserAvatar";
import { useNombreCarrera } from "@/components/amigos/UsuarioFila";

// Crear grupo y sumar integrantes: misma lista de amigos con checkbox, como
// el "Nuevo grupo" de WhatsApp.
export function ElegirAmigosDialog({
  open,
  onOpenChange,
  titulo,
  descripcion,
  excluir = [],
  max,
  conNombre = false,
  confirmar,
  carreraGrupo,
  arriba,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  titulo: string;
  descripcion: string;
  excluir?: string[];
  max: number;
  conNombre?: boolean;
  confirmar: string;
  // Si un amigo es de otra carrera se avisa: las materias son las del grupo.
  carreraGrupo?: string | null;
  // Va entre el encabezado y la lista (el link del grupo al sumar integrantes).
  arriba?: ReactNode;
  onConfirm: (uids: string[], nombre: string) => Promise<void>;
}) {
  const { data, isLoading } = useAmigos();
  const nombreCarrera = useNombreCarrera();
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [nombre, setNombre] = useState("");
  const [filtro, setFiltro] = useState("");
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (open) {
      setElegidos([]);
      setNombre("");
      setFiltro("");
    }
  }, [open]);

  const amigos = useMemo(() => {
    const q = filtro.trim().replace(/^@/, "").toLowerCase();
    return (data?.amigos ?? [])
      .filter((a) => !excluir.includes(a.uid))
      .filter(
        (a) =>
          !q ||
          a.nombre?.toLowerCase().includes(q) ||
          a.username?.toLowerCase().startsWith(q),
      );
  }, [data, excluir, filtro]);

  const lleno = elegidos.length >= max;
  const toggle = (uid: string) =>
    setElegidos((prev) =>
      prev.includes(uid)
        ? prev.filter((u) => u !== uid)
        : prev.length >= max
          ? prev
          : [...prev, uid],
    );

  async function confirmarClick() {
    setEnviando(true);
    try {
      await onConfirm(elegidos, nombre);
    } finally {
      setEnviando(false);
    }
  }

  const sinAmigos =
    !isLoading &&
    (data?.amigos ?? []).filter((a) => !excluir.includes(a.uid)).length === 0;

  return (
    <Dialog open={open} onOpenChange={(v) => !enviando && onOpenChange(v)}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-md flex-col">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{descripcion}</DialogDescription>
        </DialogHeader>

        {arriba}

        {conNombre && (
          <input
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            maxLength={60}
            placeholder="Nombre del grupo (opcional)"
            aria-label="Nombre del grupo"
            className="flex h-10 w-full rounded-lg border border-input bg-white px-3 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-primary max-sm:min-h-[44px] sm:text-sm"
          />
        )}

        {sinAmigos ? (
          <div className="rounded-xl bg-muted/50 px-4 py-6 text-center text-sm text-muted-foreground">
            {excluir.length > 0
              ? "Ya están todos tus amigos en el grupo."
              : "Primero sumá amigos para armar un grupo."}
            {!arriba && (
              <div className="mt-3">
                <Button asChild variant="outline" size="sm">
                  <Link to="/amigos">Ir a Amigos</Link>
                </Button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={filtro}
                onChange={(e) => setFiltro(e.target.value)}
                placeholder="Buscar amigos"
                aria-label="Buscar amigos"
                className="flex h-10 w-full rounded-lg border border-input bg-white pl-9 pr-3 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-primary max-sm:min-h-[44px] sm:text-sm"
              />
            </div>
            <div className="-mx-2 min-h-0 flex-1 overflow-y-auto">
              {isLoading
                ? [0, 1, 2].map((i) => (
                    <Skeleton key={i} className="mx-2 my-1 h-12 rounded-xl" />
                  ))
                : amigos.map((a) => {
                    const sel = elegidos.includes(a.uid);
                    const otraCarrera =
                      carreraGrupo && a.carrera && a.carrera !== carreraGrupo;
                    return (
                      <button
                        key={a.uid}
                        type="button"
                        role="checkbox"
                        aria-checked={sel}
                        disabled={!sel && lleno}
                        onClick={() => toggle(a.uid)}
                        className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-accent/60 disabled:opacity-50"
                      >
                        <UserAvatar usuario={a} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {nombreVisible(a)}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {otraCarrera
                              ? `Es de ${nombreCarrera(a.carrera) ?? "otra carrera"}`
                              : a.username && `@${a.username}`}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
                            sel
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-input",
                          )}
                        >
                          {sel && <Check className="size-3" strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
            </div>
            {lleno && (
              <p className="text-xs text-muted-foreground">
                Los grupos son de hasta 6 personas.
              </p>
            )}
          </>
        )}

        <Button
          size="lg"
          className="w-full"
          disabled={enviando || elegidos.length === 0 || sinAmigos}
          onClick={confirmarClick}
        >
          {enviando && <Loader2 className="size-4 animate-spin" />}
          {confirmar}
          {elegidos.length > 0 && ` (${elegidos.length})`}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
