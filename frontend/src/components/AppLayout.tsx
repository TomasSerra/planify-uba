import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Gem, LogIn, Menu } from "lucide-react";
import { useAuth } from "@/lib/useAuth";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ContactLinks } from "@/components/Footer";
import { Sidebar } from "@/components/Sidebar";
import {
  CuentaAvatar,
  CuentaMenu,
  BadgeCount,
  NAV_ITEMS,
  badgeDe,
  isTabActive,
  resolveTabTo,
  useBadgeAmigos,
  usePayChip,
} from "@/components/navegacion";

function MobileMenu() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const badgeAmigos = useBadgeAmigos();

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label="Abrir menú"
          className="relative flex size-10 items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent"
        >
          <Menu className="size-6" />
          {badgeAmigos > 0 && (
            <span className="absolute right-1.5 top-1.5 size-2.5 rounded-full bg-primary ring-2 ring-card" />
          )}
        </button>
      </SheetTrigger>
      <SheetContent
        side="left"
        className="p-0"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex items-center border-b border-border px-4 py-4">
          <SheetTitle className="sr-only">Menú</SheetTitle>
          <img
            src="/logo.png"
            alt="Planify"
            className="h-9 w-auto max-w-full shrink-0 object-contain"
          />
        </div>

        <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
            const active = isTabActive(pathname, to);
            return (
              <SheetClose asChild key={to}>
                <Link
                  to={resolveTabTo(to)}
                  className={
                    "flex items-center gap-3 rounded-lg px-3 py-3 text-base font-medium transition-colors " +
                    (active
                      ? "bg-primary/10 text-primary"
                      : "text-foreground hover:bg-accent")
                  }
                >
                  <Icon className="size-5" strokeWidth={active ? 2.5 : 2} />
                  {label}
                  <BadgeCount
                    n={badgeDe(to, badgeAmigos)}
                    className="ml-auto"
                  />
                </Link>
              </SheetClose>
            );
          })}
        </nav>

        <div className="border-t border-border p-4">
          <ContactLinks orientation="col" />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function MobileCuenta() {
  const { isAuthenticated, isLoading, openLogin } = useAuth();
  const {
    visible: payVisible,
    isLoading: payLoading,
    openPaywall,
  } = usePayChip();

  if (isLoading) {
    return (
      <div className="flex items-center gap-3">
        <Skeleton className="h-9 w-12 rounded-md" />
        <Skeleton className="h-9 w-9 rounded-full" />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3">
      {payLoading ? (
        <Skeleton className="h-9 w-12 rounded-md" />
      ) : (
        payVisible && (
          <Button
            size="sm"
            onClick={() => openPaywall()}
            aria-label="Hacete Pro"
            className="bg-[#EC990B] text-white hover:bg-[#EC990B]/90"
          >
            <Gem className="size-4" />
          </Button>
        )
      )}
      {isAuthenticated ? (
        <CuentaMenu>
          <button
            type="button"
            aria-label="Tu cuenta"
            className="flex rounded-full transition-colors hover:bg-accent"
          >
            <CuentaAvatar />
          </button>
        </CuentaMenu>
      ) : (
        <Button
          variant="outline"
          size="sm"
          onClick={() => openLogin("signin")}
          aria-label="Iniciar sesión"
        >
          <LogIn className="size-4" />
        </Button>
      )}
    </div>
  );
}

// Abajo de `wide` la lateral no entra: queda la barra de arriba con
// hamburguesa + Sheet.
function MobileTopBar() {
  return (
    <header className="border-b border-border bg-card wide:hidden">
      <div className="container flex items-center gap-2 py-4">
        <MobileMenu />
        <Link to={resolveTabTo("/")} className="flex flex-none items-center">
          <img
            src="/logo.png"
            alt="Planify"
            className="h-9 w-auto shrink-0 object-contain"
          />
        </Link>
        <div className="ml-auto">
          <MobileCuenta />
        </div>
      </div>
    </header>
  );
}

export function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] bg-background">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileTopBar />
        {children}
      </div>
    </div>
  );
}
