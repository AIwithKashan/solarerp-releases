import type { SaleItem } from '@prisma/client';

type Line = Pick<SaleItem,'item_name'|'accounting_unit'|'rate'|'quantity'|'power_watt'>;
type Catalog = ReadonlyMap<string,string>;
export const catalogKey = (name:string) => name.trim().toLowerCase();
const decimal = new Intl.NumberFormat('en-PK',{maximumFractionDigits:6});
const price = new Intl.NumberFormat('en-PK',{minimumFractionDigits:2,maximumFractionDigits:6});

// The invoice rate is before any invoice-wide discount. Never apportion payments or
// use a document total to infer the quoted rate of an individual panel.
export function panelDetail(line:Line, catalog:Catalog, includeName=true):string | null {
  const name=line.item_name.trim();
  const category=catalog.get(catalogKey(name));
  const unit=line.accounting_unit.trim().toLowerCase();
  const watt=line.power_watt;
  const perWatt=unit==='watt' || unit==='kw';
  // Older stock records may predate the catalog. An explicit non-solar category wins.
  if (category !== undefined) {
    if (!/^(solars?|solar panels?)$/i.test(category.trim())) return null;
  } else if (/\b(inverters?|batter(?:y|ies)|chargers?|motors?|pumps?|cables?)\b/i.test(name)) return null;
  else if (!perWatt && !/\bpanels?\b/i.test(name)) return null;
  if (!watt || !Number.isFinite(watt) || watt<=0 || !Number.isFinite(line.quantity) ||
      line.quantity<=0 || !Number.isFinite(line.rate) || line.rate<0) return null;
  if (!perWatt && !['number','nos','nos.','n/o','piece','pieces','pcs','pc','unit','units','each'].includes(unit)) return null;
  const rate=unit==='watt' ? line.rate : unit==='kw' ? line.rate/1000 : line.rate/watt;
  const watts=line.quantity*watt;
  if (!Number.isFinite(rate) || !Number.isFinite(watts)) return null;
  const value=rate>0 && rate<0.000001 ? '<0.000001' : price.format(rate);
  return (includeName ? name+' · ' : '') + decimal.format(line.quantity)+' × '+decimal.format(watt)+
    ' W = '+decimal.format(watts)+' W · Rs '+value+'/W';
}

export function saleDetails(sale:{sale_items:Line[];discount_amount:number},catalog:Catalog):string[] {
  return sale.sale_items.flatMap(item=>{
    const detail=panelDetail(item,catalog);
    return detail ? [detail+(sale.discount_amount>0?' (before discount)':'')] : [];
  });
}