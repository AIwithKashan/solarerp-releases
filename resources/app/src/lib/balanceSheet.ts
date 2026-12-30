import type { Account, Purchase, Sale, SaleItem, SalePayment, Voucher, JournalVoucherLine, JournalVoucher, PaymentVoucher } from '@prisma/client';

type Party = Pick<Account, 'id' | 'account_title' | 'account_type'>;
type Item = Pick<SaleItem, 'item_name' | 'quantity' | 'power_watt'>;
type Invoice = Pick<Sale, 'id' | 'invoice_no' | 'customer_id' | 'sale_date' | 'net_total' | 'created_at'>;
type Input = {
  accounts: Party[];
  purchases: (Item & Pick<Purchase, 'invoice_no' | 'supplier_id' | 'amount' | 'purchase_date' | 'created_at' | 'id'>)[];
  sales: (Invoice & { sale_items: Item[] })[];
  receipts: (Pick<SalePayment, 'amount' | 'payment_account_id' | 'pay_date'> & {sale: Pick<Invoice,'id' | 'customer_id' | 'invoice_no'>})[];
  vouchers: Pick<Voucher,'id'|'details'|'direction' | 'voucher_date' | 'voucher_no' | 'amount' | 'main_account_id' | 'party_account_id'>[];
  payments: Pick<PaymentVoucher,'id'|'date' | 'supplierId' | 'amount' | 'paidFromAccountId' | 'voucherNo'>[];
  journals: (Pick<JournalVoucher,'id'|'voucher_no' | 'voucher_date'> & {lines: Pick<JournalVoucherLine,'account_id' | 'debit' | 'credit' | 'remarks'>[]})[];
};
export type Section = 'Assets' | 'Liabilities' | 'Equity';
export type Detail = { name: string; amount: number };
export type SheetGroup = { section: Section; label: string; total: number; details: Detail[] };

export function validSheetDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0,10) === date;
}

// Amounts are integer minor units throughout. Round each stored document once.
export function cents(n: number) {
  const units = Math.round((Math.abs(n) + Number.EPSILON * Math.abs(n)) * 100);
  if (!Number.isSafeInteger(units)) throw new Error('Invalid amount in accounting records');
  return Math.sign(n) * units;
}

export function balanceSheet(data: Input, cutoff: string) {
  if (!validSheetDate(cutoff)) throw new Error('Invalid statement date');
  const warnings = new Set<string>();
  const accounts = new Map(data.accounts.map(a => [a.id, a]));
  const balances = new Map<string, number>();
  const groups = new Map<string, SheetGroup>();
  const totals = { Assets: 0, Liabilities: 0, Equity: 0 };
  const cash = data.accounts.filter(a => ['Cash Account','Cash'].includes(a.account_type));
  function add(section: Section, label: string, name: string, amount: number) {
    if (!amount) return;
    const key = section + label;
    const group = groups.get(key) ?? { section, label, total: 0, details: [] as Detail[] };
    group.details.push({name, amount});
    group.total += amount;
    groups.set(key, group);
    totals[section] += amount;
  }
  const entries: {id:string; amount:number; ref:string; date:string; kind:string; sourceId:string; description:string; other?:string|null}[] = [];
  const costs = new Map<Item, number>();
  function post(id: string | null, amount: number, ref: string, date:string, kind:string,
    sourceId:string, description:string, other?:string|null) {
    if (!amount) return;
    if (!id || !accounts.has(id)) {
      warnings.add(ref + ' — missing account. The affected entry is excluded.');
      return;
    }
    entries.push({id, amount, ref, date, kind, sourceId, description, other});
    balances.set(id, (balances.get(id) || 0) + amount);
  }
  function customer(s: Pick<Invoice,'customer_id'|'id'|'invoice_no'>) {
    if (s.customer_id) return s.customer_id;
    const id = 'walk-in:' + s.id;
    accounts.set(id, {id, account_title: 'Walk-in · ' + s.invoice_no, account_type: 'Customers'});
    return id;
  }

  let openingControl = 0, openingStock = 0, revenue = 0, cost = 0;
  for (const j of data.journals) {
    if (j.voucher_date > cutoff) continue;
    let difference = 0;
    for (const l of j.lines) {
      const amount = cents(l.debit) - cents(l.credit);
      difference += amount;
      // OB-STOCK supplies the units and value. OB-SETUP supplies the other opening balances.
      if (j.voucher_no === 'OB-SETUP' && (l.remarks === 'Opening Stock Value' ||
          accounts.get(l.account_id)?.account_title === 'Inventory Asset')) {
        openingControl += amount;
      } else post(l.account_id, amount, j.voucher_no, j.voucher_date,'jv',j.id,l.remarks || 'Journal voucher');
    }
    if (difference) warnings.add(j.voucher_no + ' — journal debits and credits differ.');
  }
  for (const v of data.vouchers) {
    if (v.voucher_date > cutoff) continue;
    if (!['receipt','payment'].includes(v.direction)) {
      warnings.add(v.voucher_no + ' — unknown voucher direction.');
      continue;
    }
    const amount = cents(v.amount) * (v.direction === 'receipt' ? 1 : -1);
    post(v.main_account_id, amount, v.voucher_no,v.voucher_date,'voucher',v.id,v.details || 'Voucher',v.party_account_id);
    post(v.party_account_id, -amount, v.voucher_no,v.voucher_date,'voucher',v.id,v.details || 'Voucher',v.main_account_id);
  }
  for (const p of data.payments) {
    if (p.date > cutoff) continue;
    post(p.supplierId, cents(p.amount), p.voucherNo,p.date,'supplier-payment',p.id,'Supplier payment',p.paidFromAccountId);
    post(p.paidFromAccountId, -cents(p.amount), p.voucherNo,p.date,'supplier-payment',p.id,'Supplier payment',p.supplierId);
  }
  for (const p of data.receipts) {
    if (p.pay_date > cutoff) continue;
    const party = customer(p.sale);
    // Staff advance / supplier offset: the invoice debit already reduces that party's credit.
    if (p.payment_account_id === party) continue;
    const channel = p.payment_account_id || (cash.length === 1 ? cash[0].id : null);
    post(channel, cents(p.amount), p.sale.invoice_no,p.pay_date,'receipt',p.sale.id,'Sale receipt',party);
    post(party, -cents(p.amount), p.sale.invoice_no,p.pay_date,'receipt',p.sale.id,'Sale receipt',channel);
  }

  type Event = {date:string; time:number; id:string; ref:string; item:Item; value:number|null};
  const events: Event[] = [];
  for (const p of data.purchases) {
    if (p.purchase_date > cutoff) continue;
    const value = cents(p.amount);
    const opening = p.invoice_no === 'OB-STOCK';
    if (opening) openingStock += value;
    else post(p.supplier_id, -value, p.invoice_no,p.purchase_date,'purchase',p.id,p.item_name);
    events.push({date:p.purchase_date, time:opening ? -Infinity : p.created_at.getTime(),
      id:p.id, ref:p.invoice_no, item:p, value});
  }
  if (openingStock !== openingControl) warnings.add('Opening stock differs from the opening journal.');
  for (const s of data.sales) {
    if (s.sale_date > cutoff) continue;
    const net = cents(s.net_total);
    post(customer(s), net, s.invoice_no,s.sale_date,'sale',s.id,'Net sale');
    revenue += net;
    for (const item of s.sale_items) events.push({date:s.sale_date, time:s.created_at.getTime(),
      id:s.id, ref:s.invoice_no, item, value:null});
  }
  // Match the unfiltered P&L product dimensions. Sell at the preceding moving average.
  events.sort((a,b) => a.date.localeCompare(b.date) || a.time-b.time ||
    Number(a.value === null)-Number(b.value === null) || a.id.localeCompare(b.id));
  const pools = new Map<string,{qty:number; value:number}>();
  for (const e of events) {
    const key = JSON.stringify([e.item.item_name.trim(), e.item.power_watt || 0]);
    const pool = pools.get(key) ?? {qty:0, value:0};
    pools.set(key,pool);
    const qty = e.item.quantity;
    if (qty <= 0) warnings.add(e.ref + ' — check quantity for ' + e.item.item_name);
    if (e.value !== null) {
      pool.qty += qty;
      pool.value += e.value;
    } else {
      if (qty > pool.qty + 1e-8) warnings.add(e.ref + ' — insufficient stock history for ' + e.item.item_name + '. Cost is provisional.');
      const issued = pool.qty > 0 ? Math.round(pool.value * Math.min(1, qty / pool.qty)) : 0;
      costs.set(e.item, issued);
      cost += issued;
      pool.qty -= qty;
      pool.value -= issued;
    }
    if (Math.abs(pool.qty) < 1e-8) pool.qty = 0;
  }
  for (const [key, pool] of Array.from(pools)) {
    const [item, watts] = JSON.parse(key);
    const label = item + (watts ? ' · ' + watts + ' W' : '');
    if (pool.qty <= 0 && pool.value) warnings.add(label + ' — stock value without positive units.');
    add('Assets','Inventory',label + ' × ' + Number(pool.qty.toFixed(6)),pool.value);
  }

  let income = 0, expenses = 0;
  for (const [id, amount] of Array.from(balances)) {
    if (!amount) continue;
    const {account_title: name, account_type: type} = accounts.get(id)!;
    const split = (positive: string, negative: string) => amount > 0
      ? add('Assets',positive,name,amount) : add('Liabilities',negative,name,-amount);
    switch (type) {
      case 'Cash': case 'Cash Account':
        add('Assets','Cash in hand',name,amount);
        if (amount < 0) warnings.add(name + ' — negative cash balance.');
        break;
      case 'Bank': case 'Bank Account': split('Bank balances','Bank overdrafts'); break;
      case 'Customer': case 'Customers': split('Receivables','Customer advances'); break;
      case 'Supplier Account': case 'Supplier': case 'Suppliers': split('Supplier advances','Trade payables'); break;
      case 'Employee': case 'Staff': split('Staff advances','Staff payable'); break;
      case 'Investors': case 'Equity': add('Equity','Capital and drawings',name,-amount); break;
      case 'Inventory': case 'Current Asset': case 'Assets Account': case 'Movable & Non Movable Property':
        add('Assets',type === 'Inventory' ? 'Inventory adjustments' : 'Other assets',name,amount); break;
      case 'Liability': case 'Current Liability': add('Liabilities','Other liabilities',name,-amount); break;
      case 'Income Account': income -= amount; add('Equity','Cumulative earnings',name,-amount); break;
      case 'Expense Account': expenses += amount; add('Equity','Cumulative earnings',name,-amount); break;
      default: warnings.add(name + ' — unmapped type ' + type + '. Balance excluded.');
    }
  }
  add('Equity','Cumulative earnings','Net invoiced sales and services',revenue);
  add('Equity','Cumulative earnings','Cost of goods sold',-cost);
  const difference = totals.Assets - totals.Liabilities - totals.Equity;
  return { entries, accounts, balances, pools, costs, revenue, cost, totals, difference, earnings: revenue - cost + income - expenses,
    groups: Array.from(groups.values()), warnings: Array.from(warnings) };
}
