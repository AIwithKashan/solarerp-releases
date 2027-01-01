import type {Account, Prisma} from '@prisma/client';
import {registerBills} from './registerBills';
import {prisma} from './db';
import {balanceSheet, cents, validSheetDate} from './balanceSheet';

export const today = () => new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Karachi'});
export const money = (n:number) => n/100;
export const sum = <T>(items:T[], value:(row:T)=>number) => items.reduce((total,row)=>total+value(row),0);
export const cashTypes = ['Cash','Cash Account'];
export const bankTypes = ['Bank','Bank Account'];

export async function loadBooks(date:string, excludeVoucherId?:string, tx?:Prisma.TransactionClient) {
  if (!validSheetDate(date)) throw new Error('Invalid report date');
  const cutoff = {lte:date};
  const db=tx??prisma;
  const links={where:{OR:[{voucher:{voucher_date:cutoff}},{journalVoucher:{voucher_date:cutoff}}]},select:{allocatedAmount:true}};
  const queries=[
    db.businessSettings.findFirst({select:{business_name:true,currency:true,books_start_date:true}}),
    // Installed 6.2.1 clients predate monthly_salary. The desktop migrates the SQLite column on launch.
    db.$queryRaw<Array<Account & {monthly_salary?: number | null}>>`SELECT * FROM Account ORDER BY account_title ASC`,
    db.purchase.findMany({where:{purchase_date:cutoff},orderBy:{purchase_date:'asc'},include:{voucher_allocations:links,allocations:{where:{voucher:{date:cutoff}},select:{allocatedAmount:true}}}}),
    db.sale.findMany({where:{sale_date:cutoff},orderBy:{sale_date:'asc'},include:{
      voucher_allocations:links,sale_items:{orderBy:{id:'asc'}},sale_other_credits:{orderBy:{id:'asc'}}
    }}),
    db.salePayment.findMany({where:{pay_date:cutoff},select:{amount:true,payment_account_id:true,pay_date:true,
      sale:{select:{id:true,customer_id:true,invoice_no:true}}}}),
    db.voucher.findMany({where:{voucher_date:cutoff,...(excludeVoucherId ? {id:{not:excludeVoucherId}}:{})}}),
    db.paymentVoucher.findMany({where:{date:cutoff}}),
    db.journalVoucher.findMany({where:{voucher_date:cutoff},include:{lines:true}})
  ] as const;
  const [settings,accounts,purchases,sales,receipts,vouchers,payments,journals] = tx ? await Promise.all(queries) : await prisma.$transaction([...queries]);
  const report=balanceSheet({accounts,purchases,sales,receipts,vouchers,payments,journals},date);
  const ledger=new Map(Array.from(report.accounts,([id,a])=>[id,{...a,opening:0,debit:0,credit:0,
    balance:report.balances.get(id) ?? 0,lines:[] as typeof report.entries}]));
  report.entries.sort((a,b)=>a.date.localeCompare(b.date)||a.ref.localeCompare(b.ref)||Number(a.kind==='receipt')-Number(b.kind==='receipt'));
  for(const entry of report.entries) {
    const row=ledger.get(entry.id)!;
    row.lines.push(entry);
    row.debit+=Math.max(entry.amount,0);
    row.credit+=Math.max(-entry.amount,0);
  }
  const bills=await registerBills(db);
  return {bills,settings,accounts,sales,purchases,receipts,journals,report,ledger,date,businessName:settings?.business_name || 'Solar ERP'};
}
export type Books=Awaited<ReturnType<typeof loadBooks>>;
export function stock(b:Books) {
  const rows=new Map(Array.from(b.report.pools,([key,pool])=>{
    const [item_name,power]=JSON.parse(key);
    return [key,{item_name:String(item_name),power_watt:power || null,accounting_unit:'Nos',total_in:0,total_out:0,
      total_value_in:0,current_stock:pool.qty,avg_cost:pool.qty>0?money(pool.value)/pool.qty:0,stock_value:money(pool.value)}];
  }));
  for(const p of b.purchases) {
    const row=rows.get(JSON.stringify([p.item_name.trim(),p.power_watt||0]))!;
    row.total_in+=p.quantity;
    row.total_value_in+=money(cents(p.amount));
    row.accounting_unit=p.power_watt && /^(watt|kw|number|nos\.?|pcs|pieces?|units?|each|n\/o)$/i.test(p.accounting_unit.trim()) ? 'pcs' : p.accounting_unit;
  }
  for(const row of Array.from(rows.values())) row.total_out=row.total_in-row.current_stock;
  return Array.from(rows.values()).sort((a,b)=>a.item_name.localeCompare(b.item_name));
}

// Split a posted net amount once, before filtering. Give the leftover cents to
// the largest remainders, with the source order breaking ties.
function allocate(net:number,weights:number[]) {
  const total=sum(weights,w=>w);
  const shares=weights.map((w,i)=>total ? net*w/total : i===0 ? net : 0);
  const parts=shares.map(Math.floor);
  const order=shares.map((v,i)=>({i,r:v-parts[i]})).sort((a,b)=>b.r-a.r);
  const left=net-sum(parts,x=>x);
  for(let i=0;i<left;i++) {
    parts[order[i].i]++;
  }
  return parts;
}

export function profit(b:Books,from:string,bilti='') {
  const lots=new Set<string>();
  const tradingItems: {itemName:string;powerWatt:number|null;biltiNo:string|null;qtySold:number;purchaseRate:number;
    sellRate:number;totalSaleValue:number;profit:number;cost:number}[]=[];
  const sales_breakdown=[];
  let revenue=0,cost=0,discount=0;
  for(const p of b.purchases) if(p.bilti_no?.trim()) lots.add(p.bilti_no.trim());
  for(const s of b.sales) {
    const items=s.sale_items;
    const services=s.sale_other_credits;
    const assigned=Array.from(new Set(items.map(x=>x.bilti_no?.trim()||'')));
    for(const l of assigned) if(l) lots.add(l);
    if(s.sale_date<from) continue;
    const lines=[...items,...services];
    const net=cents(s.net_total);
    if(!lines.length) lines.push({id:'',sale_id:s.id,item_name:'Unitemized invoice',quantity:1,rate:s.net_total,amount:s.net_total,remarks:null});
    const parts=allocate(net,lines.map(x=>Math.max(0,cents(x.amount))));
    let invoiceSales=0,invoiceCost=0;
    lines.forEach((line,i)=>{
      const item=items[i];
      // Services on mixed shipments have no reliable shipment reference.
      const lot=item ? item.bilti_no?.trim()||'' : assigned.length===1 ? assigned[0] : '';
      if(bilti && lot!==bilti) return;
      const value=parts[i], issued=item ? b.report.costs.get(item) ?? 0 : 0;
      invoiceCost+=issued;
      invoiceSales+=value;
      tradingItems.push({itemName:line.item_name,powerWatt:item?.power_watt??null,biltiNo:lot||null,
        qtySold:line.quantity,purchaseRate:line.quantity?money(issued)/line.quantity:0,
        sellRate:line.quantity?money(value)/line.quantity:0,totalSaleValue:money(value),cost:money(issued),profit:money(value-issued)});
    });
    if(!bilti) discount+=cents(s.discount_amount);
    revenue+=invoiceSales;
    cost+=invoiceCost;
    if(!bilti || invoiceSales || invoiceCost) sales_breakdown.push({invoice_no:s.invoice_no,bill_no:b.bills.get(s.id)??null,sale_date:s.sale_date,
      customer_name:s.customer_name,net_total:money(invoiceSales),cogs:money(invoiceCost),gross_profit:money(invoiceSales-invoiceCost)});
  }
  function movements(type:string,sign:number) {
    return Array.from(b.ledger.values()).filter(a=>!bilti && a.account_type===type).map(a=>({
      accountName:a.account_title,amount:money(sign*sum(a.lines,e=>e.date>=from?e.amount:0))
    })).filter(a=>a.amount!==0);
  }
  const otherIncome=movements('Income Account',-1),expenses=movements('Expense Account',1);
  const income=sum(otherIncome,x=>cents(x.amount)),expense=sum(expenses,x=>cents(x.amount));
  const gross=revenue-cost;
  const totalSoldQty=sum(tradingItems,x=>x.qtySold);
  const shipments=b.purchases.filter(p=>p.invoice_no!=='OB-STOCK' && p.bilti_no?.trim()===bilti && p.purchase_date>=from);
  const containerSummary=bilti ? {biltiNo:bilti,totalPurchasedCost:money(sum(shipments,p=>cents(p.amount))),totalPurchasedQty:sum(shipments,p=>p.quantity),
    totalSalesRevenue:money(revenue),totalSoldQty,containerProfit:money(gross),profitMargin:revenue?100*gross/revenue:0,isProfitable:gross>=0}:null;
  return {businessName:b.businessName,availableBiltis:Array.from(lots).sort(),biltiFilter:bilti,containerSummary,
    tradingItems,otherIncome,expenses,totalOtherIncome:money(income),totalExpenses:money(expense),
    grossTradingProfit:money(gross),netProfit:money(gross+income-expense),totalSale:money(revenue),
    sales_breakdown,discount:money(discount),cogs:money(cost),warnings:b.report.warnings};
}
