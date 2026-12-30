// The rate basis comes from the unit. A panel can have watts even when priced per piece.
export function lineAmount(unit:string, qty:number, rate:number, power?:number|null) {
  const basis=unit.trim().toLowerCase();
  const multiplier=basis==='kw' ? (power||0)/1000 : basis==='watt' ? (power||0) : 1;
  const raw=qty*rate*multiplier;
  return Math.round((raw+Math.abs(raw)*Number.EPSILON)*100)/100;
}