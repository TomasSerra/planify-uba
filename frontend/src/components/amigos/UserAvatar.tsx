import { cn } from "@/lib/utils";
import type { UsuarioPublico } from "@/lib/types";

// Paleta suave para las iniciales: el color sale del uid, así cada amigo
// conserva el suyo en todas las pantallas.
const COLORES = [
  "bg-rose-100 text-rose-700",
  "bg-amber-100 text-amber-700",
  "bg-emerald-100 text-emerald-700",
  "bg-sky-100 text-sky-700",
  "bg-violet-100 text-violet-700",
  "bg-fuchsia-100 text-fuchsia-700",
  "bg-teal-100 text-teal-700",
  "bg-orange-100 text-orange-700",
];

function colorDe(uid: string): string {
  let h = 0;
  for (let i = 0; i < uid.length; i++) h = (h * 31 + uid.charCodeAt(i)) | 0;
  return COLORES[Math.abs(h) % COLORES.length];
}

export function iniciales(u: Pick<UsuarioPublico, "nombre" | "username">) {
  const base = u.nombre?.trim() || u.username || "?";
  const partes = base.split(/\s+/).filter(Boolean);
  const letras =
    partes.length > 1 ? partes[0][0] + partes[partes.length - 1][0] : base[0];
  return letras.toUpperCase();
}

export function nombreVisible(u: Pick<UsuarioPublico, "nombre" | "username">) {
  return u.nombre?.trim() || (u.username ? `@${u.username}` : "Usuario");
}

export function UserAvatar({
  usuario,
  size = "md",
  className,
}: {
  usuario: Pick<UsuarioPublico, "uid" | "nombre" | "username" | "photo_url">;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const dims = {
    xs: "size-5 text-[9px]",
    sm: "size-7 text-[11px]",
    md: "size-10 text-sm",
    lg: "size-14 text-lg",
  }[size];
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold",
        dims,
        !usuario.photo_url && colorDe(usuario.uid),
        className,
      )}
    >
      {usuario.photo_url ? (
        <img
          src={usuario.photo_url}
          alt=""
          className="size-full object-cover"
          referrerPolicy="no-referrer"
        />
      ) : (
        iniciales(usuario)
      )}
    </span>
  );
}

export function AvatarPile({
  usuarios,
  max = 4,
  size = "sm",
}: {
  usuarios: Pick<UsuarioPublico, "uid" | "nombre" | "username" | "photo_url">[];
  max?: number;
  size?: "sm" | "md";
}) {
  const visibles = usuarios.slice(0, max);
  const resto = usuarios.length - visibles.length;
  return (
    <span className="flex -space-x-2">
      {visibles.map((u) => (
        <UserAvatar
          key={u.uid}
          usuario={u}
          size={size}
          className="ring-2 ring-white"
        />
      ))}
      {resto > 0 && (
        <span
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-muted-foreground ring-2 ring-white",
            size === "sm" ? "size-7 text-[11px]" : "size-10 text-xs"
          )}
        >
          +{resto}
        </span>
      )}
    </span>
  );
}
