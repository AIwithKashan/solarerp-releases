'use server';

import { registerBills, invoiceLabel } from '@/lib/registerBills';
import { panelDetail, saleDetails } from '@/lib/panelRates';
import { reportCatalog } from '@/lib/reportCatalog';
import { prisma } from '@/lib/db';
import type { ActionResult } from '@/types/database';
import type { DailyBookReport, ProfitReport, UnifiedTransaction } from '@/types/reports';

import {loadBooks, money, sum, stock, profit, today, cashTypes, type Books} from '@/lib/books';
import {cents} from '@/lib/balanceSheet';

function transaction(b:Books,e:Books['report']['entries'][number],balance:number):UnifiedTransaction {
  return {source_id:e.sourceId,txn_date:e.date,ref_no:invoiceLabel(e.ref,['sale','receipt'].includes(e.kind)?b.bills.get(e.sourceId):null),account_id:e.id,
    source_type:e.kind==='jv'?'JOURNAL_VOUCHER':e.kind==='sale'?'SALE':e.kind==='purchase'?'PURCHASE':e.kind==='receipt'?'SALE_PAYMENT_RECEIPT':'VOUCHER_MAIN',
    account_name:b.ledger.get(e.id)?.account_title||'',description:e.description,
    debit:money(Math.max(e.amount,0)),credit:money(Math.max(-e.amount,0)),balance:money(balance)};
}
function extractMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  return fallback;
}

async function book(start:string,end:string,account?:string,cashOnly=false):Promise<ActionResult<DailyBookReport>> {
  try {
    const b=await loadBooks(end);
    const rows=b.report.entries.filter(e=>(!account||account===e.id)&&(!cashOnly||cashTypes.includes(b.ledger.get(e.id)!.account_type)));
    const opening=sum(rows,e=>e.date<start?e.amount:0);
    let balance=opening;
    const transactions=rows.filter(e=>e.date>=start).map(e=>transaction(b,e,balance+=e.amount));
    return {success:true,data:{transactions,opening_balance:money(opening),closing_balance:money(balance),
      period_debit:money(sum(transactions,t=>cents(t.debit))),period_credit:money(sum(transactions,t=>cents(t.credit)))}};
  } catch(err) {return {success:false,error:extractMessage(err,'Ledger unavailable')};}
}
export async function getDailyBook(start:string,end:string,id?:string) {return book(start,end,id);}
export async function getDailyCash(start:string,end:string) {return book(start,end,undefined,true);}
export async function getChartOfAccounts():Promise<ActionResult<any[]>> {
  try {
    const b=await loadBooks(today());
    return {success:true,data:b.accounts.map(a=>({...a,balance:money(b.report.balances.get(a.id)||0)}))};
  } catch(err) {return {success:false,error:extractMessage(err,'Chart unavailable')};}
}
export async function getProfitReport(start:string,end:string):Promise<ActionResult<ProfitReport>> {
  try {
    const p=profit(await loadBooks(end),start);
    return {success:true,data:{gross_sales:money(cents(p.totalSale)+cents(p.discount)),discount:p.discount,net_sales:p.totalSale,
      cogs:p.cogs,gross_profit:p.grossTradingProfit,expenses:p.totalExpenses,other_income:p.totalOtherIncome,
      net_profit:p.netProfit,sales_breakdown:p.sales_breakdown}};
  } catch(err) {return {success:false,error:extractMessage(err,'Profit unavailable')};}
}
export async function getExpensesReport(start:string,end:string):Promise<ActionResult<UnifiedTransaction[]>> {
  try {
    const b=await loadBooks(end);
    const rows=b.report.entries.filter(e=>e.date>=start&&b.ledger.get(e.id)?.account_type==='Expense Account');
    let balance=0;
    return {success:true,data:rows.map(e=>transaction(b,e,balance+=e.amount))};
  } catch(err) {return {success:false,error:extractMessage(err,'Expenses unavailable')};}
}

export async function getPurchasesReport(startDate: string, endDate: string): Promise<ActionResult<any[]>> {
  try {
    const data = await prisma.purchase.findMany({
      where: { invoice_no:{not:'OB-STOCK'}, purchase_date: { gte: startDate, lte: endDate } },
      orderBy: { purchase_date: 'asc' }
    });
    const catalog=await reportCatalog();
    return { success:true, data:data.map(p=>({...p,panelRate:panelDetail(p,catalog,false)})) };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch Purchases') };
  }
}

// ─── 7. Sales Report ──────────────────────────────────────────────────────────
export async function getSalesReport(startDate: string, endDate: string): Promise<ActionResult<any[]>> {
  try {
    const data = await prisma.sale.findMany({
      where: { sale_date: { gte: startDate, lte: endDate } },
      include: { sale_items: {orderBy:{id:'asc'}}, sale_payments: true, sale_other_credits: true },
      orderBy: { sale_date: 'asc' }
    });

    const customerIds = Array.from(new Set(data.map(s => s.customer_id).filter(Boolean))) as string[];
    const accounts = await prisma.account.findMany({
      where: { id: { in: customerIds } },
      select: { id: true, account_type: true }
    });
    const accTypeMap = new Map(accounts.map(a => [a.id, a.account_type]));

    const catalog=await reportCatalog();
    const bills=await registerBills();
    const enriched = data.map(s => ({
      bill_no:bills.get(s.id)??null,
      panelRates:saleDetails(s,catalog),
      ...s,
      subtotal:money(cents(s.net_total)+cents(s.discount_amount)),
      customer_type: s.customer_id ? (accTypeMap.get(s.customer_id) || 'Customers') : 'Walk-in'
    }));

    return { success: true, data: enriched as any };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch Sales') };
  }
}

// ─── 8. Stock Report ──────────────────────────────────────────────────────────
export async function getStockReport(date=today()): Promise<ActionResult<any[]>> {
  try {
        
    return {success:true,data:stock(await loadBooks(date))};
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to calculate Stock') };
  }
}

// ─── 9. Helper: Accounts List ──────────────────────────────────────────────────
export async function getAccountsList(): Promise<ActionResult<{ id: string, name: string, type: string }[]>> {
  try {
        const data = await prisma.account.findMany({
      select: { id: true, account_title: true, account_type: true },
      orderBy: { account_title: 'asc' }
    });
    const mapped = data.map(d => ({ id: d.id, name: d.account_title, type: d.account_type }));
    return { success: true, data: mapped };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch accounts list') };
  }
}
