import { useEffect, useState } from "react";

// écran d'ouverture : le logo se dessine d'un trait, puis « EDGESLAB » apparaît
// avec un L manuscrit écrit au stylo. Joué une fois par session.
const TRAIT =
  "M18 100 C30 70 40 42 52 31 C62 22 67 37 58 53 C50 70 56 87 70 75 C82 64 90 40 100 22 C106 11 115 18 110 35 C104 60 106 92 124 92";
const L_MANUSCRIT =
  "M27 8 C25 3 19 2 17 7 C15 13 15 24 11 33 C9 38 5 41 3 38 C1 35 7 33 13 35.5 C19 38 26 40 34 36.5";

export function Ouverture() {
  const [etat, setEtat] = useState<"joue" | "sort" | "fini">(() => {
    // l'appli de bureau a déjà joué l'ouverture pendant le démarrage du serveur
    if (new URLSearchParams(location.search).get("ouverture") === "0") {
      sessionStorage.setItem("ouverture-vue", "1");
      const u = new URLSearchParams(location.search);
      u.delete("ouverture");
      history.replaceState(history.state, "", location.pathname + (u.size ? `?${u}` : "") + location.hash);
    }
    return sessionStorage.getItem("ouverture-vue") ? "fini" : "joue";
  });
  useEffect(() => {
    if (etat === "fini") return;
    sessionStorage.setItem("ouverture-vue", "1");
    const calme = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const a = setTimeout(() => setEtat("sort"), calme ? 700 : 4700);
    const b = setTimeout(() => setEtat("fini"), calme ? 1000 : 5150);
    return () => (clearTimeout(a), clearTimeout(b));
  }, []);
  if (etat === "fini") return null;
  const lettres = "EDGES·AB".split("");
  return (
    <div className={`ouverture${etat === "sort" ? " ouverture-sort" : ""}`} aria-hidden="true" onClick={() => setEtat("fini")}>
      <div className="ouv-bloc">
      <div className="ouv-reflet" />
      <div style={{ position: "relative" }}>
      <svg viewBox="0 0 160 120" width="300" height="225">
        <defs>
          <linearGradient id="ouv-g" x1="10" y1="0" x2="150" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#74c2f2" />
            <stop offset=".55" stopColor="#5a7cf0" />
            <stop offset="1" stopColor="#a98bdc" />
          </linearGradient>
          <linearGradient id="ouv-l" x1="0" y1="0" x2="36" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#9fd6ff" />
            <stop offset=".55" stopColor="#5a7cf0" />
            <stop offset="1" stopColor="#a98bdc" />
          </linearGradient>
        </defs>
        <path className="ouv-trait" pathLength={1} d={TRAIT} fill="none" stroke="url(#ouv-g)" strokeWidth={15} strokeLinecap="round" strokeLinejoin="round" />
        <circle className="ouv-point" cx={143} cy={92} r={9} fill="#a98bdc" />
      </svg>
      <span className="ouv-halo" />
      </div>
      <div className="ouv-mot">
        {lettres.map((c, i) =>
          c === "·" ? (
            <span key={i} className="ouv-l" style={{ animationDelay: `${1.65 + i * 0.07}s` }}>
              <svg viewBox="0 0 36 44" width="40" height="50" overflow="visible">
                <path className="ouv-l-trait" pathLength={1} d={L_MANUSCRIT} fill="none" stroke="url(#ouv-l)" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          ) : (
            <span key={i} className="ouv-lettre" style={{ animationDelay: `${1.65 + i * 0.07}s` }}>{c}</span>
          ),
        )}
      </div>
      </div>
    </div>
  );
}
