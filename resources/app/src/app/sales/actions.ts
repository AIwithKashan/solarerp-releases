'use server';

import {randomUUID} from 'node:crypto';
import {registerBills,normalizeBill,billWrites} from '@/lib/registerBills';
import {ledgerAccounts} from '@/lib/accountingUtils';
import {lineAmount} from '@/lib/pricing';
import {cents} from '@/lib/balanceSheet';
import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/db';
import { reconcileSupplierPurchases } from '@/app/purchases/actions';

import type {
  Sale, SaleInsert, SaleUpdate, SaleItem, SaleItemInsert,
  SalePayment, SalePaymentInsert, SaleOtherCredit, SaleOtherCreditInsert,
  SaleWithRelations, ActionResult, Account
} from '@/types/database';

const SALES_PATH = '/sales';

function extractMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  return fallback;
}

export async function getCustomers(): Promise<ActionResult<Account[]>> {
  try {
    const data=(await ledgerAccounts()).filter(a=>['Customers','Customer','Suppliers','Supplier','Staff','Employee'].includes(a.account_type));
    for(const a of data) a.total_due=a.balance;
    return {success:true,data:data as any};
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch party accounts') };
  }
}

export async function getBankAccounts(): Promise<ActionResult<Account[]>> {
  try {
    const data = await prisma.account.findMany({
      where: { 
        account_type: { in: ['Bank Account', 'Cash Account'] } 
      },
      orderBy: { account_title: 'asc' }
    });
    return { success: true, data: data as any };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch bank/cash accounts') };
  }
}

export async function getAvailableStock(): Promise<ActionResult<Array<{
  item_name: string;
  power_watt: number | null;
  bilti_no: string | null;
  defaultUnit?: string;
  purchased: number;
  sold: number;
  available: number;
}>>> {
  try {
    const [purchases, saleItems, catalogProducts] = await Promise.all([
      prisma.purchase.findMany({
        select: { item_name: true, power_watt: true, bilti_no: true, quantity: true }
      }),
      prisma.saleItem.findMany({
        select: { item_name: true, power_watt: true, bilti_no: true, quantity: true }
      }),
      prisma.product.findMany({
        select: { item_name: true, accounting_unit: true }
      })
    ]);

    const stockMap: Record<string, any> = {};
    
    purchases.forEach(p => {
      const name = p.item_name;
      const watt = p.power_watt ? Number(p.power_watt) : null;
      const bilti = p.bilti_no ? p.bilti_no.trim() : null;
      const key = `${name.toLowerCase().trim()}::${watt ?? 'none'}::${bilti ?? 'none'}`;
      if (!stockMap[key]) {
        stockMap[key] = { item_name: name, power_watt: watt, bilti_no: bilti, purchased: 0, sold: 0 };
      }
      stockMap[key].purchased += Number(p.quantity) || 0;
    });
    
    saleItems.forEach(s => {
      const name = s.item_name;
      const watt = s.power_watt ? Number(s.power_watt) : null;
      const bilti = s.bilti_no ? s.bilti_no.trim() : null;
      const key = `${name.toLowerCase().trim()}::${watt ?? 'none'}::${bilti ?? 'none'}`;
      if (!stockMap[key]) {
        stockMap[key] = { item_name: name, power_watt: watt, bilti_no: bilti, purchased: 0, sold: 0 };
      }
      stockMap[key].sold += Number(s.quantity) || 0;
    });

    const units=new Map(catalogProducts.map(p=>[p.item_name.trim().toLowerCase(),p.accounting_unit]));
    const variants=new Set(Object.values(stockMap).map(s=>s.item_name.trim().toLowerCase()));
    // Ensure catalog products with 0 purchases appear in general stock
    catalogProducts.forEach(prod => {
      if (!prod.item_name || variants.has(prod.item_name.trim().toLowerCase())) return;
      const name = prod.item_name;
      const key = `${name.toLowerCase().trim()}::none::none`;
      if (!stockMap[key]) {
        stockMap[key] = { item_name: name, power_watt: null, bilti_no: null, purchased: 0, sold: 0 };
      }
    });

    const list = Object.values(stockMap).map(s => ({
      item_name: s.item_name,
      power_watt: s.power_watt,
      bilti_no: s.bilti_no,
      defaultUnit: units.get(s.item_name.trim().toLowerCase()) || undefined,
      purchased: s.purchased,
      sold: s.sold,
      available: s.purchased - s.sold
    }));
    
    return { success: true, data: list };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to calculate available stock') };
  }
}

export async function getPurchaseBiltis(): Promise<ActionResult<string[]>> {
  try {
    const purchases = await prisma.purchase.findMany({
      where: { bilti_no: { not: null } },
      select: { bilti_no: true },
      distinct: ['bilti_no'],
      orderBy: { created_at: 'desc' }
    });
    const biltis = purchases
      .map(p => p.bilti_no?.trim())
      .filter((b): b is string => !!b && b.length > 0);
    return { success: true, data: Array.from(new Set(biltis)) };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch bilti numbers') };
  }
}

export async function getSales(): Promise<ActionResult<Sale[]>> {
  try {
    // Listing sales must never rewrite posted invoices or their historical totals.
    const data = await prisma.sale.findMany({
      orderBy: { created_at: 'desc' }
    });
    const bills=await registerBills();
    return { success:true, data:data.map(s=>({...s,bill_no:bills.get(s.id)??null})) as any };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch sales') };
  }
}

export async function getSaleById(id: string): Promise<ActionResult<SaleWithRelations>> {
  try {
    if (!id) throw new Error('Sale ID is required.');
    
    const sale = await prisma.sale.findUnique({
      where: { id },
      include: {
        sale_items: true,
        sale_payments: true,
        sale_other_credits: true,
        voucher_allocations: {
          include: { voucher: true }
        }
      }
    });

    if (!sale) throw new Error('Sale not found');

    return { success: true, data: {...sale,bill_no:(await registerBills()).get(id)??null} as any };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch sale details') };
  }
}

export async function createSale(
  header: Omit<SaleInsert, 'subtotal' | 'net_total' | 'total_received' | 'remaining_balance'>,
  items: SaleItemInsert[],
  payments: SalePaymentInsert[],
  otherCredits: SaleOtherCreditInsert[]
): Promise<ActionResult<Sale>> {
  try {

    if (!header.customer_name?.trim()) throw new Error('Customer name is required.');
    if (items.length === 0 && otherCredits.length === 0) {
      throw new Error('A sale must have at least one item or credit.');
    }

    items=items.map(item=>{
      const unit=item.accounting_unit || 'Nos';
      if(!(item.quantity>0) || !(item.rate>=0)) throw new Error('Invalid quantity or rate');
      if(['watt','kw'].includes(unit.toLowerCase()) && !(Number(item.power_watt)>0))
        throw new Error('Wattage required for this pricing unit');
      return {...item,amount:lineAmount(unit,item.quantity,item.rate,item.power_watt)};
    });
    const subtotal = items.reduce((v,i)=>v+cents(i.amount),0)/100;
    const creditsTotal = otherCredits.reduce((v,c)=>v+cents(c.amount),0)/100;
    const grossSubtotal = (cents(subtotal)+cents(creditsTotal))/100;
    const discountAmount = cents(Number(header.discount_amount)||0)/100;
    if(discountAmount<0 || discountAmount>grossSubtotal) throw new Error('Discount exceeds invoice amount');
    const discountPercent = grossSubtotal ? discountAmount*100/grossSubtotal : 0;
    const netTotal = (cents(grossSubtotal)-cents(discountAmount))/100;
    const received = payments.reduce((sum, p) => sum + cents(p.amount), 0)/100;
    const remaining = netTotal - received;
    const status = cents(remaining) <= 0 ? 'paid' : (received > 0 ? 'partial' : 'unpaid');

    const count = await prisma.sale.count();
    const invoice_no = header.invoice_no || `SL-${1000 + count + 1}`;

    const id=randomUUID();
    const bill=normalizeBill(header.bill_no);
    const [newSale] = await prisma.$transaction([prisma.sale.create({
      data: {
        id,
        invoice_no,
        sale_date: header.sale_date,
        customer_id: header.customer_id || null,
        customer_name: header.customer_name,
        reference: header.reference?.trim() || null,
        customer_phone: header.customer_phone?.trim() || null,
        customer_area: header.customer_area?.trim() || null,
        remarks: header.remarks || null,
        subtotal: subtotal,
        discount_percent: discountPercent,
        discount_amount: discountAmount,
        net_total: netTotal,
        total_received: received,
        remaining_balance: remaining,
        status: status,
        sale_items: {
          create: items.map(item => ({
            item_name: item.item_name,
            power_watt: item.power_watt,
            bilti_no: item.bilti_no || null,
            quantity: item.quantity,
            rate: item.rate,
            amount: item.amount,
            accounting_unit: item.accounting_unit || 'Nos',
            remarks: item.remarks || null
          }))
        },
        sale_payments: {
          create: payments.map(p => ({
            payment_account_id: p.payment_account_id || null,
            payment_account_name: p.payment_account_name || 'Cash',
            pay_date: p.pay_date || new Date().toISOString().split('T')[0],
            amount: p.amount,
            remarks: p.remarks || null
          }))
        },
        sale_other_credits: {
          create: otherCredits.map(c => ({
            item_name: c.item_name || 'Credit',
            quantity: c.quantity || 1,
            rate: c.rate || c.amount,
            amount: c.amount
          }))
        }
      }
    }), ...(bill ? billWrites(id,bill) : [])]);

    if (header.customer_id) {
      await reconcileSupplierPurchases(header.customer_id);
    }

    revalidatePath(SALES_PATH);
    return { success: true, data: {...newSale,bill_no:bill} as any };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create sale' };
  }
}

export async function updateSale(
  id: string,
  header: Sale,
  items: SaleItemInsert[],
  payments: SalePaymentInsert[],
  otherCredits: SaleOtherCreditInsert[]
): Promise<ActionResult<Sale>> {
  try {

    if (!id) throw new Error('Sale ID is required.');
    if (!header.customer_name?.trim()) throw new Error('Customer name is required.');
    
    if (items.length === 0 && otherCredits.length === 0) {
      throw new Error('A sale must have at least one item or credit.');
    }

    items=items.map(item=>{
      const unit=item.accounting_unit || 'Nos';
      if(!(item.quantity>0) || !(item.rate>=0)) throw new Error('Invalid quantity or rate');
      if(['watt','kw'].includes(unit.toLowerCase()) && !(Number(item.power_watt)>0))
        throw new Error('Wattage required for this pricing unit');
      return {...item,amount:lineAmount(unit,item.quantity,item.rate,item.power_watt)};
    });
    const subtotal = items.reduce((v,i)=>v+cents(i.amount),0)/100;
    const creditsTotal = otherCredits.reduce((v,c)=>v+cents(c.amount),0)/100;
    const grossSubtotal = (cents(subtotal)+cents(creditsTotal))/100;
    const discountAmount = cents(Number(header.discount_amount)||0)/100;
    if(discountAmount<0 || discountAmount>grossSubtotal) throw new Error('Discount exceeds invoice amount');
    const discountPercent = grossSubtotal ? discountAmount*100/grossSubtotal : 0;
    const netTotal = (cents(grossSubtotal)-cents(discountAmount))/100;
    
    // Fetch any voucher allocations attached to this sale
    const voucherAllocs = await prisma.voucherSaleAllocation.findMany({ where: { sale_id: id } });
    const voucherReceived = voucherAllocs.reduce((sum, a) => sum + (Number(a.allocatedAmount) || 0), 0);

    const directReceived = payments.reduce((sum, p) => sum + cents(p.amount), 0)/100;
    const totalReceived = directReceived + voucherReceived;
    const remaining = netTotal - totalReceived;
    const status = cents(remaining) <= 0 ? 'paid' : (totalReceived > 0 ? 'partial' : 'unpaid');

    // Use transaction to completely replace child records
    const bill=header.bill_no===undefined ? undefined : normalizeBill(header.bill_no);
    const [updatedSale] = await prisma.$transaction([
      prisma.sale.update({
        where: { id },
        data: {
          sale_date: header.sale_date,
          customer_id: header.customer_id || null,
          customer_name: header.customer_name,
          reference: header.reference===undefined ? undefined : (header.reference?.trim() || null),
          customer_phone: header.customer_phone===undefined ? undefined : (header.customer_phone?.trim() || null),
          customer_area: header.customer_area===undefined ? undefined : (header.customer_area?.trim() || null),
          remarks: header.remarks || null,
          subtotal,
          discount_percent: discountPercent,
          discount_amount: discountAmount,
          net_total: netTotal,
          total_received: totalReceived,
          remaining_balance: remaining,
          status: status
        }
      }),
      prisma.saleItem.deleteMany({ where: { sale_id: id } }),
      prisma.salePayment.deleteMany({ where: { sale_id: id } }),
      prisma.saleOtherCredit.deleteMany({ where: { sale_id: id } }),
      prisma.saleItem.createMany({
        data: items.map(item => ({
          sale_id: id,
          item_name: item.item_name,
          power_watt: item.power_watt,
          bilti_no: item.bilti_no || null,
          quantity: item.quantity,
          rate: item.rate,
          amount: item.amount,
          accounting_unit: item.accounting_unit || 'Nos',
          remarks: item.remarks || null
        }))
      }),
      prisma.salePayment.createMany({
        data: payments.map(p => ({
          sale_id: id,
          payment_account_id: p.payment_account_id || null,
          payment_account_name: p.payment_account_name || 'Cash',
          pay_date: p.pay_date || new Date().toISOString().split('T')[0],
          amount: p.amount,
          remarks: p.remarks || null
        }))
      }),
      prisma.saleOtherCredit.createMany({
        data: otherCredits.map(c => ({
          sale_id: id,
          item_name: c.item_name || 'Credit',
          quantity: c.quantity || 1,
          rate: c.rate || c.amount,
          amount: c.amount
        }))
      }),
      ...(bill===undefined ? [] : billWrites(id,bill))
    ]);

    if (header.customer_id) {
      await reconcileSupplierPurchases(header.customer_id);
    }

    revalidatePath(SALES_PATH);
    return { success: true, data: {...updatedSale,bill_no:bill===undefined ? (await registerBills()).get(id)??null : bill} as any };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update sale' };
  }
}

export async function deleteSale(id: string): Promise<ActionResult<void>> {
  try {
    if (!id) throw new Error('Sale ID is required.');
    
    const currentSale = await prisma.sale.findUnique({ where: { id } });

    // Note: cascade delete is supported if relations are set up, otherwise we delete items manually first.
    await prisma.sale.delete({ where: { id } });

    if (currentSale?.customer_id) {
      await reconcileSupplierPurchases(currentSale.customer_id);
    }

    revalidatePath(SALES_PATH);
    return { success: true, data: undefined };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to delete sale' };
  }
}
