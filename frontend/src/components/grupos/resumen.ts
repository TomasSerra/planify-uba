import type { PreferenciaMateria } from "@/lib/types";

export function resumenPreferencia(
  p: PreferenciaMateria | undefined,
): string[] {
  if (!p) return [];
  const out: string[] = [];
  if (p.catedra_id != null) out.push("cátedra fija");
  if (p.comision_codigo) out.push(`com. ${p.comision_codigo}`);
  if (p.profesores != null)
    out.push(
      p.profesores.length === 1
        ? p.profesores[0]
        : `${p.profesores.length} profes`,
    );
  if (p.sede) out.push(`sede ${p.sede}`);
  if (p.teorico_libre) out.push("teórico libre");
  if (p.seminario_libre) out.push("seminario libre");
  return out;
}

export function primerNombre(nombre: string | null | undefined): string {
  return nombre?.trim().split(/\s+/)[0] || "Alguien";
}
