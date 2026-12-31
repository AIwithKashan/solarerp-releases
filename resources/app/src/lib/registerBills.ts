import type { Prisma } from '@prisma/client';
import { prisma } from './db';

// The installed Prisma client predates this optional one-to-one table.
// Older databases remain readable without a migration on startup.
export async function registerBills(db:Prisma.TransactionClient=prisma) {
  const exists=await db.$queryRaw<{name:string}[]>`SELECT name FROM sqlite_master WHERE type='table' AND name='SaleRegisterBill'`;
  const rows=exists.length ? await db.$queryRaw<{sale_id:string;bill_no:string}[]>`SELECT sale_id,bill_no FROM SaleRegisterBill` : [];
  return new Map(rows.map(row=>[row.sale_id,row.bill_no]));
}

export function normalizeBill(value?:string|null) {
  const bill=value?.trim() || null;
  if (bill && (bill.length>64 || /[\x00-\x1f]/.test(bill))) throw new Error('Enter a single-line bill number up to 64 characters.');
  return bill;
}

// Execute these statements in the SAME transaction as the invoice and its items.
export function billWrites(saleId:string,bill:string|null) {
  const schema=prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "SaleRegisterBill" (
    "sale_id" TEXT NOT NULL PRIMARY KEY REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "bill_no" TEXT NOT NULL)`;
  const write=bill
    ? prisma.$executeRaw`INSERT INTO SaleRegisterBill(sale_id,bill_no) VALUES (${saleId},${bill})
        ON CONFLICT(sale_id) DO UPDATE SET bill_no=excluded.bill_no`
    : prisma.$executeRaw`DELETE FROM SaleRegisterBill WHERE sale_id=${saleId}`;
  return [schema,write];
}

export function invoiceLabel(invoice:string,bill?:string|null) {
  return bill ? invoice+' · Bill '+bill : invoice;
}
