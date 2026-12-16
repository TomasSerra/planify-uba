import { useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Check,
  Inbox,
  Loader2,
  LogIn,
  MoreHorizontal,
  Search,
  UserMinus,
  UserPlus,
  Users,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/lib/useAuth";
import { useMe } from "@/lib/useMe";
import { useAlert } from "@/lib/alert";
import { useAccionAmigo, useAmigos } from "@/lib/useAmigos";
import { useGrupos } from "@/lib/useGrupos";
import { cn } from "@/lib/utils";
import { usePaginado } from "@/lib/usePaginado";
import type { UsuarioPublico } from "@/lib/types";
import { Seo } from "@/components/Seo";
import { ErrorState } from "@/components/ErrorState";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Pagination } from "@/components/ui/pagination";
import { Skeleton } from "@/components/ui/skeleton";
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
  DialogTrigger,
} from "@/components/ui/dialog";
import { AgregarAmigosDialog } from "@/components/amigos/AgregarAmigosDialog";
import { PerfilInvitacionCard } from "@/components/amigos/PerfilInvitacionCard";
import { UsernameDialog } from "@/components/amigos/UsernameDialog";
import { UsuarioFila } from "@/components/amigos/UsuarioFila";
import { nombreVisible } from "@/components/amigos/UserAvatar";
import { GruposLista } from "@/components/grupos/GruposLista";

type Tab = "amigos" | "grupos" | "solicitudes";

// Amigos ocupa la columna principal: 10 filas entran en una pantalla de
// laptop sin scrollear. Las solicitudes son dos listas apiladas y de acción
// (aceptar/rechazar), así que van más cortas para que se vean las dos.
const AMIGOS_POR_PAGINA = 10;
const SOLICITUDES_POR_PAGINA = 5;

const TABS: { id: Tab; to: string; label: string; icon: LucideIcon }[] = [
  { id: "amigos", to: "/amigos", label: "Amigos", icon: Users },
  { id: "grupos", to: "/amigos/grupos", label: "Grupos", icon: UsersRound },
  { id: "solicitudes", to: "/amigos/solicitudes", label: "Solicitudes", icon: Inbox },
];

function tabDe(pathname: string): Tab {
  if (pathname.startsWith("/amigos/grupos")) return "grupos";
  if (pathname.startsWith("/amigos/solicitudes")) return "solicitudes";
  return "amigos";
}

function Contador({ n, destacado }: { n: number; destacado?: boolean }) {
  if (n === 0) return null;
  return (
    <span
      className={cn(
        "min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold leading-5",
        destacado
          ? "bg-primary text-primary-foreground"
          : "bg-muted text-muted-foreground",
      )}
    >
      {n}
    </span>
  );
}

// Desktop: pestañas con subrayado. Mobile: el switch segmentado de Plan de
// estudio. Las dos son links: cada pestaña tiene su URL.
function Pestanas({
  tab,
  contadores,
}: {
  tab: Tab;
  contadores: Record<Tab, { n: number; destacado?: boolean }>;
}) {
  const idx = TABS.findIndex((t) => t.id === tab);
  return (
    <>
      <nav
        aria-label="Secciones de amigos"
        className="hidden gap-6 border-b border-border wide:flex"
      >
        {TABS.map((t) => {
          const activo = t.id === tab;
          return (
            <Link
              key={t.id}
              to={t.to}
              replace
              aria-current={activo ? "page" : undefined}
              className={cn(
                "-mb-px flex items-center gap-2 border-b-2 pb-3 pt-1 text-sm transition-colors",
                activo
                  ? "border-primary font-semibold text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <t.icon className="size-4 shrink-0" aria-hidden />
              {t.label}
              <Contador {...contadores[t.id]} />
            </Link>
          );
        })}
      </nav>

      <nav
        aria-label="Secciones de amigos"
        className="relative grid grid-cols-3 rounded-xl bg-muted p-1 wide:hidden"
      >
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-lg bg-white shadow-sm transition-transform duration-300 ease-out motion-reduce:transition-none",
            idx === 1 && "translate-x-full",
            idx === 2 && "translate-x-[200%]",
          )}
        />
        {TABS.map((t) => {
          const activo = t.id === tab;
          return (
            <Link
              key={t.id}
              to={t.to}
              replace
              aria-current={activo ? "page" : undefined}
              className={cn(
                "relative z-10 flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition-colors duration-300",
                activo ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <t.icon className="size-4 shrink-0 max-[380px]:hidden" aria-hidden />
              {t.label}
              <Contador {...contadores[t.id]} />
            </Link>
          );
        })}
      </nav>
    </>
  );
}

function Vacio({
  icon: Icon,
  titulo,
  texto,
  children,
}: {
  icon: LucideIcon;
  titulo: string;
  texto: string;
  children?: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 px-6 py-12 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Icon className="size-6" />
        </span>
        <div className="space-y-1">
          <div className="font-semibold">{titulo}</div>
          <p className="mx-auto max-w-sm text-sm text-muted-foreground">
            {texto}
          </p>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function ListaSkeleton() {
  return (
    <Card>
      <CardContent className="space-y-2 p-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2.5">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-28" />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function MenuAmigo({
  amigo,
  onEliminar,
}: {
  amigo: UsuarioPublico;
  onEliminar: (a: UsuarioPublico) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Opciones de ${nombreVisible(amigo)}`}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-48 p-1.5">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onEliminar(amigo);
          }}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50"
        >
          <UserMinus className="size-4" /> Eliminar amigo
        </button>
      </PopoverContent>
    </Popover>
  );
}

function TabAmigos({
  amigos,
  onAgregar,
}: {
  amigos: UsuarioPublico[];
  onAgregar: () => void;
}) {
  const [filtro, setFiltro] = useState("");
  const [eliminando, setEliminando] = useState<UsuarioPublico | null>(null);
  const accion = useAccionAmigo();
  const showAlert = useAlert();

  const filtrados = useMemo(() => {
    const q = filtro.trim().replace(/^@/, "").toLowerCase();
    if (!q) return amigos;
    return amigos.filter(
      (a) =>
        a.nombre?.toLowerCase().includes(q) ||
        a.username?.toLowerCase().startsWith(q),
    );
  }, [amigos, filtro]);
  const pag = usePaginado(filtrados, AMIGOS_POR_PAGINA, filtro);

  if (amigos.length === 0) {
    return (
      <Vacio
        icon={Users}
        titulo="Todavía no sumaste amigos"
        texto="Buscalos por nombre o @usuario, o mandales tu link: quien lo abre queda como tu amigo al instante."
      >
        <Button onClick={onAgregar} className="mt-1">
          <UserPlus className="size-4" />
          Agregar amigos
        </Button>
      </Vacio>
    );
  }

  return (
    <div ref={pag.anclaRef} className="scroll-mt-4 space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          placeholder={`Buscar entre tus ${amigos.length} amigos`}
          aria-label="Filtrar amigos"
          className="flex h-10 w-full rounded-lg border border-input bg-white pl-9 pr-3 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-primary max-sm:min-h-[44px] sm:text-sm"
        />
      </div>
      <Card>
        <CardContent className="p-1.5">
          {filtrados.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              Ningún amigo coincide con “{filtro.trim()}”.
            </p>
          ) : (
            pag.visibles.map((a) => (
              <UsuarioFila
                key={a.uid}
                usuario={a}
                accionesAlHover
                acciones={<MenuAmigo amigo={a} onEliminar={setEliminando} />}
              />
            ))
          )}
        </CardContent>
      </Card>
      <Pagination
        page={pag.pagina}
        totalPages={pag.totalPaginas}
        onPageChange={pag.irA}
      />

      <Dialog
        open={eliminando !== null}
        onOpenChange={(v) => {
          if (!v && !accion.isPending) setEliminando(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              ¿Eliminar a {eliminando ? nombreVisible(eliminando) : ""}?
            </DialogTitle>
            <DialogDescription>
              Deja de estar en tus amigos. No le avisamos, y pueden volver a ser
              amigos cuando quieran.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              onClick={() => setEliminando(null)}
              disabled={accion.isPending}
            >
              Cancelar
            </Button>
            <Button
              disabled={accion.isPending}
              className="bg-red-500 text-white hover:bg-red-500/90"
              onClick={() =>
                eliminando &&
                accion.mutate(
                  { accion: "eliminar", uid: eliminando.uid },
                  {
                    onSuccess: () => setEliminando(null),
                    onError: () =>
                      showAlert({
                        title: "No pudimos eliminarlo",
                        message: "Revisá tu conexión y volvé a intentar.",
                      }),
                  },
                )
              }
            >
              {accion.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <UserMinus className="size-4" />
              )}
              Eliminar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BotonesSolicitud({
  usuario,
  tipo,
}: {
  usuario: UsuarioPublico;
  tipo: "recibida" | "enviada";
}) {
  const accion = useAccionAmigo();
  const showAlert = useAlert();
  const [confirmarRechazo, setConfirmarRechazo] = useState(false);
  const [corriendo, setCorriendo] = useState<
    "aceptar" | "borrarSolicitud" | null
  >(null);
  const correr = (a: "aceptar" | "borrarSolicitud") => {
    setCorriendo(a);
    accion.mutate(
      { accion: a, uid: usuario.uid },
      {
        onSuccess: () => setConfirmarRechazo(false),
        onError: () =>
          showAlert({
            title: "No pudimos actualizar la solicitud",
            message: "Revisá tu conexión y volvé a intentar.",
          }),
        onSettled: () => setCorriendo(null),
      },
    );
  };
  const ocupado = corriendo !== null;

  if (tipo === "enviada") {
    return (
      <Button
        variant="outline"
        size="sm"
        onClick={() => correr("borrarSolicitud")}
        disabled={ocupado}
      >
        {ocupado && <Loader2 className="size-4 animate-spin" />}
        Cancelar
      </Button>
    );
  }
  return (
    <>
      <Dialog
        open={confirmarRechazo}
        onOpenChange={(open) => !ocupado && setConfirmarRechazo(open)}
      >
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            disabled={ocupado}
            aria-label={`Rechazar a ${nombreVisible(usuario)}`}
            title="Rechazar"
          >
            <X className="size-4" />
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Rechazar la solicitud?</DialogTitle>
            <DialogDescription>
              Se va a borrar la solicitud de amistad de {nombreVisible(usuario)}.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              disabled={ocupado}
              onClick={() => setConfirmarRechazo(false)}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              disabled={ocupado}
              onClick={() => correr("borrarSolicitud")}
            >
              {ocupado && <Loader2 className="size-4 animate-spin" />}
              Rechazar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Button size="sm" onClick={() => correr("aceptar")} disabled={ocupado}>
        {corriendo === "aceptar" ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Check className="size-4" />
        )}
        Aceptar
      </Button>
    </>
  );
}

function SeccionSolicitudes({
  titulo,
  usuarios,
  tipo,
}: {
  titulo: string;
  usuarios: UsuarioPublico[];
  tipo: "recibida" | "enviada";
}) {
  const pag = usePaginado(usuarios, SOLICITUDES_POR_PAGINA);
  if (usuarios.length === 0) return null;
  return (
    <section ref={pag.anclaRef} className="scroll-mt-4 space-y-2">
      <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {titulo} · {usuarios.length}
      </h2>
      <Card>
        <CardContent className="p-1.5">
          {pag.visibles.map((u) => (
            <UsuarioFila
              key={u.uid}
              usuario={u}
              accionesAlHover={tipo === "enviada"}
              acciones={<BotonesSolicitud usuario={u} tipo={tipo} />}
            />
          ))}
        </CardContent>
      </Card>
      <Pagination
        page={pag.pagina}
        totalPages={pag.totalPaginas}
        onPageChange={pag.irA}
      />
    </section>
  );
}

function TabSolicitudes({
  recibidas,
  enviadas,
}: {
  recibidas: UsuarioPublico[];
  enviadas: UsuarioPublico[];
}) {
  if (recibidas.length === 0 && enviadas.length === 0) {
    return (
      <Vacio
        icon={Inbox}
        titulo="No tenés solicitudes pendientes"
        texto="Cuando alguien te mande una solicitud de amistad la vas a ver acá."
      />
    );
  }
  return (
    <div className="space-y-6">
      <SeccionSolicitudes titulo="Recibidas" usuarios={recibidas} tipo="recibida" />
      <SeccionSolicitudes titulo="Enviadas" usuarios={enviadas} tipo="enviada" />
    </div>
  );
}

export function Amigos() {
  const { isAuthenticated, isLoading: authLoading, openLogin } = useAuth();
  const { pathname } = useLocation();
  const tab = tabDe(pathname);
  const { data: me } = useMe();
  const { data, isLoading, error, refetch, isFetching } = useAmigos();
  const { data: grupos } = useGrupos();
  const [agregarOpen, setAgregarOpen] = useState(false);
  const [editarUsuario, setEditarUsuario] = useState(false);

  const confirmarUsuario = !!me && !!me.username && !me.username_confirmado;

  const contadores: Record<Tab, { n: number; destacado?: boolean }> = {
    amigos: { n: data?.amigos.length ?? 0 },
    grupos: {
      n: grupos?.filter((g) => g.novedades).length ?? 0,
      destacado: true,
    },
    solicitudes: { n: data?.recibidas.length ?? 0, destacado: true },
  };

  return (
    <div className="flex-1">
      <Seo
        title="Amigos | Planify"
        description="Sumá amigos en Planify y armen juntos sus planes de cursada."
        path="/amigos"
        noindex
      />

      <main className="container space-y-6 pb-8 pt-8">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Amigos</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Sumá amigos y armen los horarios juntos
            </p>
          </div>
          {isAuthenticated && (
            <Button onClick={() => setAgregarOpen(true)} className="shrink-0">
              <UserPlus className="size-4" />
              <span className="max-sm:sr-only">Agregar amigos</span>
            </Button>
          )}
        </div>

        {authLoading ? (
          <ListaSkeleton />
        ) : !isAuthenticated ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-4 py-12 text-center text-sm text-muted-foreground">
              <p>Iniciá sesión para sumar amigos y armar planes en grupo.</p>
              <Button onClick={() => openLogin("signin")}>
                <LogIn className="size-4" />
                Iniciar sesión
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_290px] lg:items-start">
            <div className="lg:hidden">
              <PerfilInvitacionCard
                compacto
                onEditarUsuario={() => setEditarUsuario(true)}
              />
            </div>

            <section className="min-w-0 space-y-4">
              <Pestanas tab={tab} contadores={contadores} />
              {tab === "grupos" ? (
                <GruposLista />
              ) : isLoading ? (
                <ListaSkeleton />
              ) : error || !data ? (
                <Card>
                  <CardContent className="py-6">
                    <ErrorState
                      title="No pudimos cargar tus amigos"
                      description="Revisá tu conexión y volvé a intentar."
                      onRetry={() => refetch()}
                      retrying={isFetching}
                    />
                  </CardContent>
                </Card>
              ) : tab === "solicitudes" ? (
                <TabSolicitudes
                  recibidas={data.recibidas}
                  enviadas={data.enviadas}
                />
              ) : (
                <TabAmigos
                  amigos={data.amigos}
                  onAgregar={() => setAgregarOpen(true)}
                />
              )}
            </section>

            <aside className="hidden lg:sticky lg:top-8 lg:block">
              <PerfilInvitacionCard
                onEditarUsuario={() => setEditarUsuario(true)}
              />
            </aside>
          </div>
        )}
      </main>

      <AgregarAmigosDialog open={agregarOpen} onOpenChange={setAgregarOpen} />
      <UsernameDialog
        open={confirmarUsuario || editarUsuario}
        onOpenChange={setEditarUsuario}
        mode={confirmarUsuario ? "confirmar" : "editar"}
      />
    </div>
  );
}
