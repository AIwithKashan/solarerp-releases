import { type Books, bankTypes, cashTypes, money, sum } from './books';
import { panelDetail, saleDetails } from './panelRates';
import {invoiceLabel} from './registerBills';
import { cents } from './balanceSheet';

type Row = Books['ledger'] extends Map<string,infer V> ? V : never;
function period(a:Row,from:string) {
  const lines=a.lines.filter(l=>l.date>=from);
  const debit=sum(lines,l=>Math.max(0,l.amount)),credit=sum(lines,l=>Math.max(0,-l.amount));
  return {lines,debit,credit,opening:a.balance-debit+credit};
}

export function statement(b:Books,id:string,from:string,catalog:ReadonlyMap<string,string>=new Map()) {
  const a=b.ledger.get(id);
  if(!a) throw new Error('Unknown account');
  const meta=b.accounts.find(x=>x.id===id);
  const isCreditNature=['Equity','Investors','Suppliers','Supplier','Supplier Account','Income Account','Liability','Current Liability'].includes(a.account_type);
  const sign=isCreditNature?-1:1;
  const p=period(a,from);
  let running=p.opening;
  const sales=new Map(b.sales.map(s=>[s.id,s]));
  const purchases=new Map(b.purchases.map(p=>[p.id,p]));
  const transactions=p.lines.map(l=>{
    const sale=l.kind==='sale' ? sales.get(l.sourceId) : undefined;
    const purchase=l.kind==='purchase' ? purchases.get(l.sourceId) : undefined;
    const detail=purchase && panelDetail(purchase,catalog,false);
    const panelRates=sale ? saleDetails(sale,catalog) : detail ? [detail] : [];
    running+=l.amount;
    return {date:l.date,ref:l.ref,bill_no:['sale','receipt'].includes(l.kind)?b.bills.get(l.sourceId):undefined,panelRates,description:l.description+(l.other?' · '+(b.ledger.get(l.other)?.account_title||''):''),
      debit:money(Math.max(l.amount,0)),credit:money(Math.max(-l.amount,0)),runningBalance:money(sign*running),
      sourceType:l.kind==='receipt'?'sale':l.kind,sourceId:l.sourceId};
  });
  return {businessName:b.businessName,account:{id,account_title:a.account_title,account_type:a.account_type,
    contact:meta?.contact_number,region:meta?.region,isCreditNature,monthly_salary:meta?.monthly_salary||0},
    openingBalance:money(sign*p.opening),transactions,totalDebit:money(p.debit),totalCredit:money(p.credit),closingBalance:money(sign*running)};
}

export function chart(b:Books) {
  const rows=Array.from(b.ledger.values());
  const group=(types:string[])=>{
    const selected=rows.filter(a=>types.includes(a.account_type));
    return {items:selected.map(a=>({title:a.account_title,debit:money(a.debit),credit:money(a.credit),
      balance:money(a.balance),monthly_salary:b.accounts.find(x=>x.id===a.id)?.monthly_salary||0})),
      total:money(sum(selected,a=>a.balance))};
  };
  const groups={cash:group(cashTypes),bank:group(bankTypes),customers:group(['Customers','Customer']),suppliers:group(['Suppliers','Supplier','Supplier Account']),
    staff:group(['Staff','Employee']),expenses:group(['Expense Account']),income:group(['Income Account']),
    investors:group(['Investors','Equity']),liabilities:group(['Liability','Current Liability']),
    assets:group(['Current Asset','Inventory','Assets Account','Movable & Non Movable Property'])};
  const t=b.report.totals;
  return {businessName:b.businessName,totalSales:money(b.report.revenue),totalPurchases:money(sum(b.purchases,p=>p.invoice_no==='OB-STOCK'?0:cents(p.amount))),
    inventoryValue:money(sum(Array.from(b.report.pools.values()),x=>x.value)),groups,warnings:b.report.warnings,
    financials:{totalAssets:money(t.Assets),totalLiabilities:money(t.Liabilities),maliat:money(t.Assets-t.Liabilities),
      openingInvestment:-groups.investors.total,growth:money(b.report.earnings)}};
}

export function parties(b:Books,from:string) {
  const receivables=[],payables=[];
  const paid=new Map<string,number>();
  for(const r of b.receipts) paid.set(r.sale.id,(paid.get(r.sale.id)||0)+cents(r.amount));
  const open=new Map<string,Set<string>>();
  function mark(id:string,invoice:string) {
    if(!open.has(id)) open.set(id,new Set<string>());
    open.get(id)!.add(invoice);
  }
  for(const s of b.sales) {
    const id=s.customer_id||'walk-in:'+s.id;
    if(cents(s.net_total)>(paid.get(s.id)||0)+sum(s.voucher_allocations,l=>cents(l.allocatedAmount))) mark(id,s.invoice_no);
  }
  for(const p of b.purchases) {
    if(p.invoice_no!=='OB-STOCK' && p.supplier_id && cents(p.amount)>sum([...p.allocations,...p.voucher_allocations],l=>cents(l.allocatedAmount)))
      mark(p.supplier_id,p.invoice_no);
  }
  const metadata=new Map(b.accounts.map(a=>[a.id,a]));
  for(const a of Array.from(b.ledger.values())) {
    if(!['Customers','Customer','Suppliers','Supplier','Supplier Account','Staff','Employee'].includes(a.account_type)||!a.balance) continue;
    const meta=metadata.get(a.id), p=period(a,from);
    const common={unpaidInvoicesCount:open.get(a.id)?.size||0,accountId:a.id,accountTitle:a.account_title,accountType:a.account_type,phone:meta?.contact_number||'',
      region:meta?.region||'',openingBalance:money(p.opening),lastDate:a.lines.at(-1)?.date??null};
    if(a.balance>0) receivables.push({...common,totalBilled:money(p.debit),totalReceived:money(p.credit),amountDue:money(a.balance)});
    else payables.push({...common,totalPurchased:money(p.credit),totalPaid:money(p.debit),amountToPay:money(-a.balance)});
  }
  const ar=sum(receivables,x=>cents(x.amountDue)),ap=sum(payables,x=>cents(x.amountToPay));
  return {businessName:b.businessName,asOfDate:b.date,receivables,payables,summary:{totalReceivables:money(ar),totalPayables:money(ap),
    netPosition:money(ar-ap),receivablesCount:receivables.length,payablesCount:payables.length}};
}

export function channels(b:Books,types:string[],selected='all') {
  const all=Array.from(b.ledger.values()).filter(a=>types.includes(a.account_type));
  const chosen=all.filter(a=>selected==='all'||selected===a.id);
  const tx=chosen.flatMap(a=>period(a,b.date).lines.map(l=>{
    const other=b.ledger.get(l.other||'');
    const type=l.amount>0?'receipt':other?.account_type==='Expense Account'?'expense':'payment';
    return {billNo:invoiceLabel(l.ref,l.kind==='receipt'?b.bills.get(l.sourceId):null),bankId:a.id,bankName:a.account_title,details:l.description,account:other?.account_title||l.description,
      amount:money(Math.abs(l.amount)),type,source:l.kind};
  }));
  const receipts=tx.filter(t=>t.type==='receipt'),payments=tx.filter(t=>t.type==='payment'),expenses=tx.filter(t=>t.type==='expense');
  const banks=chosen.map(a=>{
    const p=period(a,b.date);
    const exp=sum(expenses,t=>t.bankId===a.id?cents(t.amount):0);
    return {id:a.id,title:a.account_title,contactNumber:b.accounts.find(x=>x.id===a.id)?.contact_number??null,
      previousBalance:money(p.opening),totalReceipts:money(p.debit),totalPayments:money(p.credit-exp),totalExpenses:money(exp),closingBalance:money(a.balance)};
  });
  const summary={previousBalance:money(sum(banks,a=>cents(a.previousBalance))),totalReceipts:money(sum(banks,a=>cents(a.totalReceipts))),
    totalPayments:money(sum(banks,a=>cents(a.totalPayments))),totalExpenses:money(sum(banks,a=>cents(a.totalExpenses))),
    closingBalance:money(sum(banks,a=>cents(a.closingBalance)))};
  return {businessName:b.businessName,date:b.date,allBanks:all.map(a=>({id:a.id,title:a.account_title})),selectedBankId:selected,
    banks,summary,receipts,payments,expenses,previousBalance:summary.previousBalance};
}

export function dayBook(b:Books) {
  const cash=channels(b,cashTypes),bank=channels(b,bankTypes);
  const runningBalance=Array.from(b.ledger.values()).map(a=>{
    const p=period(a,b.date);
    return {account:a.account_title,opening:money(p.opening),debit:money(p.debit),credit:money(p.credit),closing:money(a.balance)};
  }).filter(x=>x.opening||x.debit||x.credit);
  const stock=new Map<string,{product:string;opening:number;in:number;out:number;closing:number}>();
  function move(name:string,power:number|null,qty:number,opening:boolean) {
    const product=name.trim()+(power?' '+power+'W':'');
    const r=stock.get(product)??{product,opening:0,in:0,out:0,closing:0};
    if(opening) r.opening+=qty;
    else if(qty>0) r.in+=qty;
    else r.out-=qty;
    r.closing+=qty;
    stock.set(product,r);
  }
  for(const p of b.purchases) move(p.item_name,p.power_watt,p.quantity,p.purchase_date<b.date||p.invoice_no==='OB-STOCK');
  for(const s of b.sales) for(const l of s.sale_items) move(l.item_name,l.power_watt,-l.quantity,s.sale_date<b.date);
  const runningStock=Array.from(stock.values()).filter(s=>s.in||s.out);
  const sales=b.sales.filter(s=>s.sale_date===b.date).map(s=>{
    const lines=[...s.sale_items,...s.sale_other_credits].map(i=>({product:i.item_name,qty:i.quantity,rate:i.rate,amount:money(cents(i.amount))}));
    const offset=cents(s.net_total)-sum(lines,l=>cents(l.amount));
    if(offset || !lines.length) lines.push({product:'Discount / net adjustment',qty:0,rate:0,amount:money(offset)});
    return {billNo:invoiceLabel(s.invoice_no,b.bills.get(s.id)),account:s.customer_name||'Walk-in',lines};
  });
  const bills=new Map<string,{billNo:string;account:string;lines:{product:string;qty:number;rate:number;amount:number}[]}>();
  for(const p of b.purchases.filter(p=>p.purchase_date===b.date&&p.invoice_no!=='OB-STOCK')) {
    const key=JSON.stringify([p.invoice_no,p.supplier_id]);
    const bill=bills.get(key)??{billNo:p.invoice_no,account:p.supplier_name||'Supplier',lines:[] as {product:string;qty:number;rate:number;amount:number}[]};
    bill.lines.push({product:p.item_name,qty:p.quantity,rate:p.rate,amount:money(cents(p.amount))});
    bills.set(key,bill);
  }
  const journalVouchers=b.journals.filter(j=>j.voucher_date===b.date).map(j=>({billNo:j.voucher_no,
    lines:j.lines.map(l=>({account:l.account_name+(l.debit?' (Dr)':' (Cr)'),amount:money(cents(l.debit)-cents(l.credit))}))}));
  return {businessName:b.businessName,sales,purchases:Array.from(bills.values()),journalVouchers,runningBalance,runningStock,
    cashReceipts:cash.receipts,cashPayments:[...cash.payments,...cash.expenses],bankReceipts:bank.receipts,bankPayments:[...bank.payments,...bank.expenses],
    purchaseReturns:[],saleReturns:[],wastage:[],wastageSale:[]};
}
