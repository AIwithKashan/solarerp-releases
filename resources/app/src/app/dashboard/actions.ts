'use server';

import {loadBooks,today,money,sum,cashTypes,bankTypes} from '@/lib/books';
import {parties} from '@/lib/reportViews';
import {cents} from '@/lib/balanceSheet';
import { prisma } from '@/lib/db';

import type { ActionResult } from '@/types/database';
import { getStockReport } from '@/app/reports/actions';

function getLocalISODate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function getSummaryMetrics(): Promise<ActionResult<{
  monthlyRevenue: number;
  totalReceivables: number;
  totalPayables: number;
  liquidCash: number;
}>> {
  try {

    
    const date=today();
    const b=await loadBooks(date);
    const firstDay=date.slice(0,7)+'-01';
    const monthlyRevenue=money(sum(b.sales,s=>s.sale_date>=firstDay?cents(s.net_total):0));
    const {totalReceivables,totalPayables}=parties(b,firstDay).summary;
    const liquidCash=money(sum(Array.from(b.ledger.values()),a=>
      [...cashTypes,...bankTypes].includes(a.account_type)?a.balance:0));

    return { 
      success: true, 
      data: { monthlyRevenue, totalReceivables, totalPayables, liquidCash } 
    };
  } catch (err: any) {
    return { success: false, error: err.message || 'Failed to fetch metrics' };
  }
}

export async function getLowStockAlerts(): Promise<ActionResult<any[]>> {
  try {
    const stockRes = await getStockReport();
    if (!stockRes.success) throw new Error(stockRes.error);
    
    const lowStock = stockRes.data.filter((item: any) => item.current_stock < 5);
    lowStock.sort((a: any, b: any) => a.current_stock - b.current_stock);
    
    return { success: true, data: lowStock.slice(0, 5) };
  } catch (err: any) {
    return { success: false, error: err.message || 'Failed to fetch low stock alerts' };
  }
}

export async function getRecentActivity(): Promise<ActionResult<any[]>> {
  try {

    
    const sales = await prisma.sale.findMany({ where:{sale_date:{lte:today()}}, take: 10, orderBy: { created_at: 'desc' } });
    const purchases = await prisma.purchase.findMany({ where:{purchase_date:{lte:today()}}, take: 10, orderBy: { created_at: 'desc' } });
    const vouchers = await prisma.voucher.findMany({ where:{voucher_date:{lte:today()}}, take: 10, orderBy: { created_at: 'desc' } });
    
    const combined = [
      ...sales.map(s => ({
        source_type: 'Sale',
        source_id: s.id,
        txn_date: s.sale_date,
        description: `Sale ${s.invoice_no}`,
        amount: s.net_total,
        created_at: s.created_at
      })),
      ...purchases.map(p => ({
        source_type: 'Purchase',
        source_id: p.id,
        txn_date: p.purchase_date,
        description: `Purchase ${p.invoice_no}`,
        amount: p.amount,
        outgoing: true,
        created_at: p.created_at
      })),
      ...vouchers.map(v => ({
        source_type: 'Voucher',
        source_id: v.id,
        txn_date: v.voucher_date,
        description: `Voucher ${v.voucher_no} - ${v.voucher_type}`,
        amount: v.amount,
        outgoing: v.direction === 'payment',
        created_at: v.created_at
      }))
    ];
    
    combined.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
    
    return { success: true, data: combined.slice(0, 5) };
  } catch (err: any) {
    return { success: false, error: err.message || 'Failed to fetch recent activity' };
  }
}

export async function getSalesTrend(): Promise<ActionResult<any[]>> {
  try {

    
    const now = new Date();
    const fourteenDaysAgo = new Date(now.getTime() - (13 * 24 * 60 * 60 * 1000));
    const startDate = getLocalISODate(fourteenDaysAgo);
    
    const data = await prisma.sale.findMany({
      where: { sale_date: { gte: startDate, lte: getLocalISODate(now) } },
      select: { sale_date: true, net_total: true },
      orderBy: { sale_date: 'asc' }
    });
    
    const trendMap = new Map<string, number>();
    
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now.getTime() - (i * 24 * 60 * 60 * 1000));
      trendMap.set(getLocalISODate(d), 0);
    }
    
    data.forEach(s => {
      const current = trendMap.get(s.sale_date) || 0;
      trendMap.set(s.sale_date, current + s.net_total);
    });
    
    const trendList = Array.from(trendMap.entries()).map(([dateStr, revenue]) => {
      const [y, m, d] = dateStr.split('-');
      const dateObj = new Date(Number(y), Number(m) - 1, Number(d));
      const displayDate = dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      return { date: dateStr, displayDate, revenue };
    });
    
    return { success: true, data: trendList };
  } catch (err: any) {
    return { success: false, error: err.message || 'Failed to fetch sales trend' };
  }
}
