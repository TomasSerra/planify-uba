import { useState, type ReactNode } from "react";
import {
  CalendarDays,
  Gem,
  GraduationCap,
  Heart,
  LogOut,
  Star,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/lib/useAuth";
import { useSubscription } from "@/lib/useSubscription";
import { usePaywall } from "@/lib/paywall";
import { useCareer } from "@/lib/career";
import { useMe } from "@/lib/useMe";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ContactLinks } from "@/components/Footer";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Generar Planes", icon: CalendarDays },
  { to: "/favoritos", label: "Mis Planes", icon: Heart },
  { to: "/planes-estudio", label: "Plan de estudio", icon: GraduationCap },
  { to: "/recomendaciones", label: "Recomendaciones", icon: Star },
  { to: "/amigos", label: "Amigos", icon: Users },
];

// Contador del ítem Amigos: solicitudes recibidas + grupos con novedades.
export function useBadgeAmigos(): number {
  const { isAuthenticated } = useAuth();
  const { data } = useMe();
  if (!isAuthenticated || !data) return 0;
  return (data.solicitudes_pendientes ?? 0) + (data.grupos_con_novedades ?? 0);
}

export function BadgeCount({
  n,
  className,
}: {
  n: number;
  className?: string;
}) {
  if (n <= 0) return null;
  return (
    <span
      className={cn(
        "min-w-5 rounded-full bg-primary px-1.5 text-center text-[11px] font-semibold leading-5 text-primary-foreground",
        className,
      )}
    >
      {n > 9 ? "9+" : n}
    </span>
  );
}

export function badgeDe(to: string, badgeAmigos: number): number {
  return to === "/amigos" ? badgeAmigos : 0;
}

// El ítem queda activo en su ruta exacta y en sus subrutas. "/" sólo matchea
// exacto para no marcarse siempre. Recomendaciones también matchea el detalle
// de cátedra, que vive en /catedras/:id.
export function isTabActive(pathname: string, to: string): boolean {
  if (to === "/") return pathname === "/";
  if (to === "/recomendaciones" && pathname.startsWith("/catedras/"))
    return true;
  if (to === "/amigos" && pathname.startsWith("/grupos/")) return true;
  return pathname === to || pathname.startsWith(to + "/");
}

export function resolveTabTo(to: string): string {
  if (to !== "/") return to;
  if (typeof window === "undefined") return to;
  const saved = sessionStorage.getItem("horarios:last-home-search");
  return saved ? `/${saved}` : "/";
}

const MESES_CORTOS = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
] as const;

export function formatFechaCorta(d: Date): string {
  return `${d.getDate()} ${MESES_CORTOS[d.getMonth()]} ${d.getFullYear()}`;
}

export function useCuenta() {
  const { user } = useAuth();
  const { nombre, carreraNombre } = useCareer();
  const email = user?.email ?? "";
  // Mostramos el nombre; caemos al email mientras el perfil carga.
  const displayName = nombre ?? email;
  const initial =
    (nombre?.trim()?.[0] ?? email.slice(0, 1)).toUpperCase() || "?";
  return {
    email,
    nombre,
    carreraNombre,
    displayName,
    initial,
    photoURL: user?.photoURL ?? null,
  };
}

export function CuentaAvatar({ className }: { className?: string }) {
  const { isPaid } = useSubscription();
  const { displayName, initial, photoURL } = useCuenta();
  return (
    <span className={cn("relative flex shrink-0", className)}>
      <span className="flex size-8 items-center justify-center overflow-hidden rounded-full bg-primary text-sm font-semibold text-primary-foreground">
        {photoURL ? (
          <img
            src={photoURL}
            alt={displayName}
            className="size-full object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          initial
        )}
      </span>
      {isPaid && (
        <span
          className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-[#EC990B] text-white shadow-sm ring-2 ring-card"
          title="Suscripción Pro activa"
        >
          <Gem className="size-2.5" strokeWidth={2.5} />
        </span>
      )}
    </span>
  );
}

// Menú de cuenta (Popover). El trigger lo pone cada lugar que lo usa: el
// avatar en la barra de arriba de mobile, la tarjeta de cuenta en la lateral.
export function CuentaMenu({
  children,
  side = "bottom",
  align = "end",
}: {
  children: ReactNode;
  side?: "top" | "bottom" | "right";
  align?: "start" | "end";
}) {
  const { logout } = useAuth();
  const { isPaid, validUntil } = useSubscription();
  const { nombre, email } = useCuenta();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const { data: me } = useMe();
  const cerrar = () => setMenuOpen(false);

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>{children}</PopoverTrigger>
        <PopoverContent side={side} align={align} className="w-64 p-2">
          <div className="border-b px-2 py-1.5">
            {nombre && (
              <div className="truncate text-xs font-medium text-foreground">
                {nombre}
              </div>
            )}
            {me?.username && (
              <div className="truncate text-xs text-primary">
                @{me.username}
              </div>
            )}
            <div className="truncate text-xs text-muted-foreground">
              {email}
            </div>
            {isPaid && validUntil && (
              <div className="mt-0.5 text-[10px] font-medium text-[#EC990B]">
                Pro hasta {formatFechaCorta(validUntil)}
              </div>
            )}
          </div>
          <CambiarNombreButton onClicked={cerrar} />
          <CambiarCarreraButton onClicked={cerrar} />
          <button
            type="button"
            onClick={() => {
              cerrar();
              setConfirmingLogout(true);
            }}
            className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50"
          >
            <LogOut className="size-4" /> Cerrar sesión
          </button>
          <div className="mt-2 border-t px-2 pb-1 pt-3">
            <ContactLinks orientation="compact" />
          </div>
        </PopoverContent>
      </Popover>

      <Dialog open={confirmingLogout} onOpenChange={setConfirmingLogout}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Cerrar sesión?</DialogTitle>
            <DialogDescription>
              Vas a tener que volver a iniciar sesión para acceder a tus planes
              guardados.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              onClick={() => setConfirmingLogout(false)}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmingLogout(false);
                logout();
              }}
            >
              <LogOut className="size-4" />
              Cerrar sesión
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function CambiarNombreButton({ onClicked }: { onClicked: () => void }) {
  // Solo para cuentas no-Google: en Google el nombre viene de la cuenta. Se
  // oculta mientras el perfil no cargó (o el modal forced está en curso).
  const { user } = useAuth();
  const { nombre, openChangeNombre } = useCareer();
  if (!nombre || user?.providerId === "google.com") return null;
  return (
    <button
      type="button"
      onClick={() => {
        onClicked();
        openChangeNombre();
      }}
      className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
    >
      <UserRound className="size-4" /> Cambiar nombre
    </button>
  );
}

function CambiarCarreraButton({ onClicked }: { onClicked: () => void }) {
  // Sólo tiene sentido cuando ya hay una carrera guardada en perfil. Mientras
  // se carga el profile (o no hay todavía), no mostramos la opción para no
  // chocar con el modal forced.
  const { carrera, openChangeCarrera } = useCareer();
  if (!carrera) return null;
  return (
    <button
      type="button"
      onClick={() => {
        onClicked();
        openChangeCarrera();
      }}
      className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
    >
      <GraduationCap className="size-4" /> Cambiar carrera
    </button>
  );
}

export function usePayChip() {
  const { isPaid, isLoading } = useSubscription();
  const openPaywall = usePaywall();
  return { visible: !isLoading && !isPaid, isLoading, openPaywall };
}
