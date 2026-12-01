// Formato de numeros para el informe (es: coma decimal). Puro.
export const fmtNum = (n, dec = 1) => {
  if (typeof n !== "number" || !Number.isFinite(n)) return "n/d";
  return String(Number(n.toFixed(dec))).replace(".", ",");
};

// Minutos: `24 min`, `1,5 min`, `1 h 05 min`.
export const fmtMin = (m) => {
  if (typeof m !== "number" || !Number.isFinite(m)) return "n/d";
  if (m < 60) return `${fmtNum(m)} min`;
  const total = Math.round(m);
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")} min`;
};

export const fmtUsd = (x) => (typeof x === "number" && Number.isFinite(x) ? `$${x.toFixed(2).replace(".", ",")}` : "n/d");
export const fmtPct = (x) => (typeof x === "number" && Number.isFinite(x) ? `${fmtNum(x, 0)}%` : "n/d");
export const fmtTokens = (n) => (typeof n === "number" && Number.isFinite(n) ? (n >= 1e6 ? `${fmtNum(n / 1e6, 1)} M` : n >= 1e3 ? `${fmtNum(n / 1e3, 1)} k` : String(n)) : "n/d");
