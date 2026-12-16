import { Check, Copy, Share2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { grupoInviteUrl, textoInvitacionGrupo } from "@/lib/useGrupos";
import { Button } from "@/components/ui/button";
import { useCopiar } from "@/components/amigos/CompartirLink";

// Link del grupo: quien lo abre entra directo, sea o no amigo de alguien.
export function LinkGrupo({ code }: { code: string }) {
  const url = grupoInviteUrl(code);
  const { copiado, copiar } = useCopiar();
  const puedeCompartir =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const compartir = async () => {
    try {
      await navigator.share({
        title: "Planify",
        text: textoInvitacionGrupo(code),
      });
    } catch {
      /* el usuario cerró la hoja de compartir */
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-muted/50 p-3">
      <div>
        <p className="text-sm font-medium">Invitá con un link</p>
        <p className="text-xs text-muted-foreground">
          Quien lo abra entra al grupo, aunque no sean amigos. Si no tiene
          cuenta, se la crea en el momento.
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => copiar(url)}
          className={cn("flex-1 bg-white", copiado && "text-emerald-600")}
        >
          {copiado ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copiado ? "¡Copiado!" : "Copiar link"}
        </Button>
        {puedeCompartir && (
          <Button
            variant="outline"
            size="sm"
            onClick={compartir}
            className="flex-1 bg-white"
          >
            <Share2 className="size-4" />
            Compartir
          </Button>
        )}
      </div>
    </div>
  );
}
