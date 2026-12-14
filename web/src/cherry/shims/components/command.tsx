// Remplace le menu contextuel de commandes de Cherry (lié à Electron) : on garde juste l'enfant.
import type { ReactNode } from "react";

export type CommandContextMenuExtraItem = { id?: string; label?: ReactNode; onSelect?: () => void; [k: string]: unknown };

export function CommandContextMenu({ children }: { children: ReactNode; location?: string; extraItems?: readonly CommandContextMenuExtraItem[]; onOpenChange?: (o: boolean) => void }) {
  return <>{children}</>;
}
