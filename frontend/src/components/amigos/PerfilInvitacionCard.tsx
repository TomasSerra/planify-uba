import { useState } from "react";
import { AtSign, MoreHorizontal } from "lucide-react";
import { useAuth } from "@/lib/useAuth";
import { useMe } from "@/lib/useMe";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { CompartirLink } from "./CompartirLink";
import { UserAvatar } from "./UserAvatar";
import { useNombreCarrera } from "./UsuarioFila";

export function PerfilInvitacionCard({
  compacto = false,
  onEditarUsuario,
}: {
  compacto?: boolean;
  onEditarUsuario: () => void;
}) {
  const { user } = useAuth();
  const { data: me } = useMe();
  const nombreCarrera = useNombreCarrera();

  if (!me || !user) {
    return (
      <Skeleton
        className={cn("w-full rounded-2xl", compacto ? "h-28" : "h-80")}
      />
    );
  }

  const usuario = {
    uid: user.uid,
    nombre: me.nombre,
    username: me.username,
    photo_url: me.photo_url ?? user.photoURL,
  };

  const username = (
    <div className="truncate text-sm font-medium text-primary">
      @{me.username ?? "…"}
    </div>
  );

  return (
    <Card className="relative overflow-hidden">
      <CardContent
        className={cn("flex flex-col gap-4", compacto ? "p-4" : "p-5")}
      >
        {compacto ? (
          <div className="flex items-center gap-3">
            <UserAvatar usuario={usuario} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{me.nombre}</div>
              {username}
            </div>
            <MenuPerfil onEditarUsuario={onEditarUsuario} />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 text-center">
            <div className="absolute right-2 top-2">
              <MenuPerfil onEditarUsuario={onEditarUsuario} />
            </div>
            <UserAvatar usuario={usuario} size="lg" />
            <div className="min-w-0 max-w-full">
              <div className="truncate font-semibold">{me.nombre}</div>
              {username}
              {me.carrera && (
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {nombreCarrera(me.carrera)}
                </div>
              )}
            </div>
          </div>
        )}

        {me.invite_code && (
          <div
            className={cn("flex flex-col gap-2", !compacto && "border-t pt-4")}
          >
            {!compacto && (
              <div>
                <div className="text-sm font-medium">Invitá con tu link</div>
                <p className="text-xs text-muted-foreground">
                  Quien lo abra queda como tu amigo al instante.
                </p>
              </div>
            )}
            <CompartirLink code={me.invite_code} compacto={compacto} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function MenuPerfil({ onEditarUsuario }: { onEditarUsuario: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label="Opciones del perfil"
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto p-1.5">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onEditarUsuario();
          }}
          className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
        >
          <AtSign className="size-4" /> Cambiar nombre de usuario
        </button>
      </PopoverContent>
    </Popover>
  );
}
