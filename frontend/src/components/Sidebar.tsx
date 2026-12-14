import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ChevronsUpDown,
  CircleHelp,
  Gem,
  LogIn,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useAuth } from "@/lib/useAuth";
import { useMinWidth } from "@/lib/useMinWidth";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ContactLinks } from "@/components/Footer";
import {
  CuentaAvatar,
  CuentaMenu,
  BadgeCount,
  NAV_ITEMS,
  badgeDe,
  isTabActive,
  resolveTabTo,
  useCuenta,
  useBadgeAmigos,
  usePayChip,
} from "@/components/navegacion";

const STORAGE_KEY = "planify:sidebar-colapsada";

function leerPreferencia(): boolean | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === null ? null : v === "1";
  } catch {
    return null;
  }
}

function guardarPreferencia(colapsada: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, colapsada ? "1" : "0");
  } catch {
    /* localStorage deshabilitado: la preferencia dura lo que la pestaña */
  }
}

// Sin preferencia guardada, el ancho decide: expandida desde 1280 px y sólo
// íconos entre `wide` y 1280. Una vez que el usuario la toca, manda lo suyo.
function useColapsada(): [boolean, () => void] {
  const [preferencia, setPreferencia] = useState(leerPreferencia);
  const ancha = useMinWidth(1280);
  const colapsada = preferencia ?? !ancha;
  const toggle = () => {
    guardarPreferencia(!colapsada);
    setPreferencia(!colapsada);
  };
  return [colapsada, toggle];
}

// Tooltip propio para el modo íconos: el `title` nativo tarda en aparecer y no
// sigue el estilo de la app.
function Tip({ label, show }: { label: string; show: boolean }) {
  if (!show) return null;
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {label}
    </span>
  );
}

function ItemBase({
  colapsada,
  label,
  badge = 0,
  className,
  children,
}: {
  colapsada: boolean;
  label: string;
  badge?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "relative flex h-10 items-center gap-3 rounded-lg text-sm transition-colors",
        colapsada ? "mx-auto w-10 justify-center" : "px-3",
        className,
      )}
    >
      {children}
      {!colapsada && <span className="truncate">{label}</span>}
      <BadgeCount
        n={badge}
        className={
          colapsada ? "absolute -right-1.5 -top-1 ring-2 ring-card" : "ml-auto"
        }
      />
    </span>
  );
}

function PayItem({ colapsada }: { colapsada: boolean }) {
  const { visible, isLoading, openPaywall } = usePayChip();
  if (isLoading) {
    return (
      <Skeleton
        className={cn("h-10 rounded-lg", colapsada ? "w-10" : "w-full")}
      />
    );
  }
  if (!visible) return null;
  return (
    <button
      type="button"
      onClick={() => openPaywall()}
      aria-label="Hacete Pro"
      className="group relative block w-full text-left"
    >
      <ItemBase
        colapsada={colapsada}
        label="Hacete Pro"
        className="bg-[#EC990B] font-semibold text-white hover:bg-[#EC990B]/90"
      >
        <Gem className="size-[18px] shrink-0" />
      </ItemBase>
      <Tip label="Hacete Pro" show={colapsada} />
    </button>
  );
}

// Sin sesión no hay menú de cuenta: los links de contacto y legales (antes en
// el footer) viven en este popover.
function AyudaItem({ colapsada }: { colapsada: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Ayuda y contacto"
          className="group relative block w-full text-left"
        >
          <ItemBase
            colapsada={colapsada}
            label="Ayuda y contacto"
            className="text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <CircleHelp className="size-[18px] shrink-0" />
          </ItemBase>
          <Tip label="Ayuda y contacto" show={colapsada} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={colapsada ? "right" : "top"}
        align={colapsada ? "end" : "start"}
        className="w-64 p-4"
      >
        <ContactLinks orientation="col" />
      </PopoverContent>
    </Popover>
  );
}

function CuentaItem({ colapsada }: { colapsada: boolean }) {
  const { isAuthenticated, isLoading, openLogin } = useAuth();
  const { displayName, carreraNombre } = useCuenta();

  if (isLoading) {
    return (
      <Skeleton
        className={cn("h-12 rounded-xl", colapsada ? "w-10" : "w-full")}
      />
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <AyudaItem colapsada={colapsada} />
        <button
          type="button"
          onClick={() => openLogin("signin")}
          aria-label="Iniciar sesión"
          className="group relative block w-full text-left"
        >
          <ItemBase
            colapsada={colapsada}
            label="Iniciar sesión"
            className="border border-border font-medium text-foreground hover:bg-accent"
          >
            <LogIn className="size-[18px] shrink-0" />
          </ItemBase>
          <Tip label="Iniciar sesión" show={colapsada} />
        </button>
      </>
    );
  }

  return (
    <CuentaMenu
      side={colapsada ? "right" : "top"}
      align={colapsada ? "end" : "start"}
    >
      <button
        type="button"
        aria-label="Tu cuenta"
        className={cn(
          "flex items-center gap-2.5 rounded-xl text-left transition-colors hover:bg-accent",
          colapsada ? "size-10 justify-center" : "w-full p-2",
        )}
      >
        <CuentaAvatar />
        {!colapsada && (
          <>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-xs font-medium text-foreground">
                {displayName}
              </span>
              {carreraNombre && (
                <span className="truncate text-[10px] text-muted-foreground">
                  {carreraNombre}
                </span>
              )}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          </>
        )}
      </button>
    </CuentaMenu>
  );
}

export function Sidebar() {
  const { pathname } = useLocation();
  const [colapsada, toggle] = useColapsada();
  const badgeAmigos = useBadgeAmigos();

  return (
    <aside
      className={cn(
        // z-40: la barra (con sus tooltips y el botón circular que asoma) tiene
        // que quedar arriba de los sticky/posicionados de las páginas, pero abajo
        // de los dialogs y popovers (z-50).
        "sticky top-0 z-40 hidden h-[100dvh] shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 wide:flex",
        colapsada ? "w-[72px]" : "w-60",
      )}
    >
      <div
        className={cn(
          "relative flex h-[72px] shrink-0 items-center",
          colapsada ? "justify-center" : "justify-between pl-5 pr-3",
        )}
      >
        <Link
          to={resolveTabTo("/")}
          aria-label={colapsada ? "Planify" : undefined}
          className="flex min-w-0 items-center"
        >
          {colapsada ? (
            <img
              src="/icon.png"
              alt="Planify"
              className="size-10 object-contain"
            />
          ) : (
            <img
              src="/logo.png"
              alt="Planify"
              className="h-9 w-auto max-w-full object-contain"
            />
          )}
        </Link>
        <button
          type="button"
          onClick={toggle}
          aria-label={colapsada ? "Expandir menú" : "Colapsar menú"}
          className={cn(
            "group flex items-center justify-center text-muted-foreground transition-colors hover:text-foreground",
            colapsada
              ? // Mitad adentro y mitad afuera del borde derecho, sin tapar el isotipo.
                "absolute right-0 top-1/2 size-7 -translate-y-1/2 translate-x-1/2 rounded-full border border-border bg-card shadow-sm hover:bg-accent"
              : "relative size-9 rounded-lg hover:bg-accent",
          )}
        >
          {colapsada ? (
            <PanelLeftOpen className="size-4" />
          ) : (
            <PanelLeftClose className="size-[18px]" />
          )}
          <Tip label="Expandir menú" show={colapsada} />
        </button>
      </div>

      <nav
        className={cn(
          "flex flex-1 flex-col gap-1 pt-2",
          colapsada ? "items-center px-0" : "px-3",
        )}
      >
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
          const active = isTabActive(pathname, to);
          return (
            <Link
              key={to}
              to={resolveTabTo(to)}
              aria-label={colapsada ? label : undefined}
              aria-current={active ? "page" : undefined}
              className="group relative block w-full rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ItemBase
                colapsada={colapsada}
                label={label}
                badge={badgeDe(to, badgeAmigos)}
                className={cn(
                  active
                    ? "bg-primary/10 font-semibold text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <Icon
                  className="size-[18px] shrink-0"
                  strokeWidth={active ? 2.5 : 2}
                />
              </ItemBase>
              <Tip label={label} show={colapsada} />
            </Link>
          );
        })}
      </nav>

      <div
        className={cn(
          "flex shrink-0 flex-col gap-2 border-t border-border py-3",
          colapsada ? "items-center px-0" : "px-3",
        )}
      >
        <PayItem colapsada={colapsada} />
        <CuentaItem colapsada={colapsada} />
      </div>
    </aside>
  );
}
