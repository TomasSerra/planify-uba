import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AtSign, Check, Loader2, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/useAuth";
import { useMe } from "@/lib/useMe";
import { useAlert } from "@/lib/alert";
import { cn } from "@/lib/utils";
import type { Me } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Mismas reglas que el backend (USERNAME_RE en api/models.py); el chequeo de
// acá es sólo para dar feedback inmediato, el que manda es el del servidor.
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._]{1,18})[a-z0-9]$/;

function normalizar(v: string): string {
  return v.trim().replace(/^@/, "").toLowerCase();
}

function errorLocal(u: string): string | null {
  if (u.length < 3) return "Tiene que tener al menos 3 caracteres.";
  if (u.length > 20) return "Puede tener hasta 20 caracteres.";
  if (!USERNAME_RE.test(u) || u.includes(".."))
    return "Sólo letras, números, punto y guion bajo. Tiene que empezar y terminar con letra o número.";
  return null;
}

const MOTIVOS = {
  invalido: "Ese nombre de usuario no es válido.",
  reservado: "Ese nombre de usuario está reservado.",
  tomado: "Ya lo está usando otra persona.",
} as const;

// `confirmar`: primera vez que entra a Amigos. Viene precargado con el que
// generó el backend y no se puede cerrar sin confirmar (como el modal de
// carrera). `editar`: desde la tarjeta de perfil en Amigos.
export function UsernameDialog({
  open,
  onOpenChange,
  mode,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  mode: "confirmar" | "editar";
}) {
  const { user, getAccessTokenSilently } = useAuth();
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const showAlert = useAlert();
  const actual = me?.username ?? "";
  const [valor, setValor] = useState(actual);
  const [debounced, setDebounced] = useState(actual);
  const [saving, setSaving] = useState(false);
  const [tomado, setTomado] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setValor(actual);
      setDebounced(actual);
      setTomado(null);
    }
  }, [open, actual]);

  const u = normalizar(valor);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(u), 300);
    return () => clearTimeout(t);
  }, [u]);

  const local = errorLocal(u);
  const esElActual = u === actual;
  const check = useQuery({
    queryKey: ["username-disponible", debounced],
    enabled: open && !errorLocal(debounced) && debounced !== actual,
    staleTime: 10_000,
    queryFn: async () =>
      api.checkUsername(debounced, await getAccessTokenSilently()),
  });

  const pendiente =
    !esElActual && !local && (debounced !== u || check.isFetching);
  const resultado = debounced === u && !esElActual ? check.data : undefined;
  const motivo =
    tomado === u
      ? MOTIVOS.tomado
      : resultado && !resultado.disponible
        ? MOTIVOS[resultado.motivo ?? "invalido"]
        : null;
  const disponible = esElActual || (resultado?.disponible ?? false);
  const puedeGuardar =
    !local &&
    !motivo &&
    !pendiente &&
    disponible &&
    !saving &&
    (mode === "confirmar" || !esElActual);

  async function guardar() {
    if (!puedeGuardar) return;
    setSaving(true);
    try {
      const token = await getAccessTokenSilently();
      const resp = await api.updateProfile({ username: u }, token);
      queryClient.setQueryData<Me | undefined>(["me", user?.uid], (old) =>
        old
          ? {
              ...old,
              username: resp.username,
              username_confirmado: resp.username_confirmado,
            }
          : old,
      );
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.message === "409 username_limite") {
        showAlert({
          title: "Alcanzaste el límite de cambios",
          message: "Podés cambiar tu nombre de usuario hasta 2 veces cada 30 días.",
        });
      } else if (e instanceof ApiError && e.status === 409) {
        setTomado(u);
      } else {
        showAlert({
          title: "No pudimos guardar tu usuario",
          message: "Revisá tu conexión y volvé a intentar.",
        });
      }
    } finally {
      setSaving(false);
    }
  }

  const forced = mode === "confirmar";
  const error = local && u.length > 0 ? local : motivo;
  const sugerencias =
    resultado && !resultado.disponible ? resultado.sugerencias : [];

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (forced) return;
        onOpenChange(v);
      }}
    >
      <DialogContent
        hideClose={forced}
        onPointerDownOutside={(e) => {
          if (forced) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (forced) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AtSign className="size-5 text-primary" />
            {forced ? "Elegí tu nombre de usuario" : "Cambiar usuario"}
          </DialogTitle>
          <DialogDescription>
            {forced
              ? "Es cómo te van a encontrar tus amigos. Te propusimos uno, podés dejarlo o cambiarlo. Quien te busque va a ver tu nombre, tu carrera y tu foto."
              : "Podés cambiar tu nombre de usuario hasta 2 veces cada 30 días."}
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            guardar();
          }}
          className="flex flex-col gap-3"
        >
          <div
            className={cn(
              "flex h-11 items-center gap-1 rounded-lg border bg-white pl-3 pr-2 transition-colors focus-within:border-primary",
              error ? "border-red-400" : "border-input",
            )}
          >
            <span className="text-base text-muted-foreground sm:text-sm">
              @
            </span>
            <input
              value={valor}
              onChange={(e) => setValor(e.target.value.replace(/\s/g, ""))}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={21}
              aria-label="Nombre de usuario"
              aria-invalid={!!error}
              className="min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm"
            />
            <span className="flex size-5 shrink-0 items-center justify-center">
              {pendiente ? (
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              ) : error ? (
                <X className="size-4 text-red-500" />
              ) : disponible && u.length > 0 ? (
                <Check className="size-4 text-emerald-600" />
              ) : null}
            </span>
          </div>

          <p
            className={cn(
              "min-h-[1rem] text-xs",
              error ? "text-red-600" : "text-muted-foreground",
            )}
          >
            {error ??
              (disponible && !esElActual && !pendiente
                ? "¡Está disponible!"
                : "Letras, números, punto y guion bajo. Entre 3 y 20 caracteres.")}
          </p>

          {sugerencias.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Probá con:</span>
              {sugerencias.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setValor(s)}
                  className="rounded-full border border-primary/30 bg-primary/5 px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                >
                  @{s}
                </button>
              ))}
            </div>
          )}

          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={!puedeGuardar}
          >
            {saving && <Loader2 className="size-4 animate-spin" />}
            {forced ? "Listo" : "Guardar"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
