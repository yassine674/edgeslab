// monogramme d'un modèle (famille : Qwen, Gemma, Llama...), couleur stable par famille
export function LogoModele({ nom, grand = false }: { nom: string; grand?: boolean }) {
  const famille = (nom.match(/[A-Za-z]+/)?.[0] ?? nom).toLowerCase();
  let h = 0;
  for (const c of famille) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const lettres = famille.slice(0, 2);
  return (
    <span className={`logo-modele${grand ? " grand" : ""}`} style={{ ["--teinte" as any]: `var(--nav-${(h % 6) + 1})` }} aria-hidden="true">
      {lettres.charAt(0).toUpperCase() + lettres.charAt(1)}
    </span>
  );
}
