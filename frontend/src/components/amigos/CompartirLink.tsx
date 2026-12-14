import { useEffect, useState } from "react";
import { Check, Copy, QrCode, Share2 } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { inviteUrl, textoInvitacion } from "@/lib/useAmigos";

export function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35zM12.05 21.5h-.01a9.4 9.4 0 0 1-4.8-1.31l-.34-.2-3.56.93.95-3.47-.22-.36a9.4 9.4 0 0 1-1.44-5.01c0-5.2 4.23-9.43 9.44-9.43a9.38 9.38 0 0 1 9.43 9.44c0 5.2-4.23 9.43-9.43 9.43zm8.03-17.46A11.3 11.3 0 0 0 12.05.72C5.79.72.7 5.8.7 12.06c0 2 .52 3.95 1.52 5.67L.6 23.6l6.02-1.58a11.33 11.33 0 0 0 5.42 1.38h.01c6.25 0 11.34-5.09 11.34-11.34 0-3.03-1.18-5.88-3.31-8.02z" />
    </svg>
  );
}

export function useCopiar() {
  const [copiado, setCopiado] = useState(false);
  useEffect(() => {
    if (!copiado) return;
    const t = setTimeout(() => setCopiado(false), 2000);
    return () => clearTimeout(t);
  }, [copiado]);
  const copiar = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(true);
    } catch {
      /* sin permiso de portapapeles: el link igual queda visible para copiar a mano */
    }
  };
  return { copiado, copiar };
}

// Link personal + compartir. `compacto` se usa en la tarjeta de mobile, donde
// no va la fila del link.
export function CompartirLink({
  code,
  compacto = false,
}: {
  code: string;
  compacto?: boolean;
}) {
  const url = inviteUrl(code);
  const { copiado, copiar } = useCopiar();
  const [qrOpen, setQrOpen] = useState(false);
  const puedeCompartir =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const compartir = async () => {
    try {
      await navigator.share({ title: "Planify", text: textoInvitacion(code) });
    } catch {
      /* el usuario cerró la hoja de compartir */
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {!compacto && (
        <button
          type="button"
          onClick={() => copiar(url)}
          className="flex h-10 w-full items-center gap-2 rounded-lg border border-input bg-muted/40 pl-3 pr-2 text-left text-sm transition-colors hover:bg-muted max-sm:min-h-[44px]"
        >
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {url.replace(/^https?:\/\//, "")}
          </span>
          <span
            className={cn(
              "flex shrink-0 items-center gap-1 text-xs font-medium",
              copiado ? "text-emerald-600" : "text-primary",
            )}
          >
            {copiado ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5" />
            )}
            {copiado ? "¡Copiado!" : "Copiar"}
          </span>
        </button>
      )}
      {/* WhatsApp sale por la hoja nativa de Compartir; el QR sólo sirve en
          desktop, para escanearlo con el celu. */}
      <div className="flex gap-2">
        {puedeCompartir ? (
          <Button
            variant="outline"
            size="sm"
            onClick={compartir}
            className="flex-1"
          >
            <Share2 className="size-4" />
            Compartir
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => copiar(url)}
            className={cn("flex-1", copiado && "text-emerald-600")}
          >
            {copiado ? (
              <Check className="size-4" />
            ) : (
              <Copy className="size-4" />
            )}
            {copiado ? "¡Copiado!" : "Copiar link"}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => setQrOpen(true)}
          className="hidden flex-1 wide:inline-flex"
        >
          <QrCode className="size-4" />
          Código QR
        </Button>
      </div>

      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Tu código QR</DialogTitle>
            <DialogDescription>
              Que lo escaneen con la cámara del celu y quedan como amigos al
              instante.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-center rounded-xl border bg-white p-5">
            <QRCodeSVG
              value={url}
              size={208}
              fgColor="#861f5c"
              level="M"
              marginSize={0}
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
