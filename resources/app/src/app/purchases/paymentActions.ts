'use server';

import { revalidatePath } from 'next/cache';
import { cents } from '@/lib/balanceSheet';
import { prisma } from '@/lib/db';
import { getAccountLiveBalance } from '@/lib/accountingUtils';
import type { PaymentVoucherInsert, PaymentVoucher, PaymentAllocation, ActionResult } from '@/types/database';

const PURCHASES_PATH = '/purchases';

function extractMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  return fallback;
}

export async function createPaymentVoucher(payload: PaymentVoucherInsert): Promise<ActionResult<PaymentVoucher>> {
  try {
    
    if (!payload.supplierId) throw new Error('Supplier is required');
    if (!payload.paidFromAccountId) throw new Error('Payment account is required');
    if (payload.amount <= 0) throw new Error('Amount must be greater than zero');
    if (!payload.allocations || payload.allocations.length === 0) throw new Error('No invoices allocated');

    // Generate Voucher No
    const count = await prisma.paymentVoucher.count({  });
    const voucherNo = payload.voucherNo || `PV-${1000 + count + 1}`;
    const date = payload.date || new Date().toISOString().split('T')[0];

    const result = await prisma.$transaction(async (tx) => {
      // Read the pre-payment ledger inside this transaction.
      const account = await tx.account.findUnique({ where: { id: payload.paidFromAccountId } });
      if (!account) throw new Error('Unknown payment account');
      {
        const available = await getAccountLiveBalance(payload.paidFromAccountId, undefined, date, tx);
        if (available < payload.amount) {
          throw new Error(`Insufficient Balance in ${account.account_title}! Available balance is PKR ${available.toLocaleString('en-PK', { minimumFractionDigits: 2 })}, but payment amount is PKR ${payload.amount.toLocaleString('en-PK', { minimumFractionDigits: 2 })}.`);
        }
      }

      // 1. Create the Voucher
      const voucher = await tx.paymentVoucher.create({
        data: {
                    voucherNo,
          date,
          supplierId: payload.supplierId,
          supplierName: payload.supplierName,
          paidFromAccountId: payload.paidFromAccountId,
          paidFromAccountName: payload.paidFromAccountName,
          amount: payload.amount,
          paymentMode: payload.paymentMode,
          reference: payload.reference,
          notes: payload.notes,
          allocations: {
            create: payload.allocations.map(a => ({
              purchaseId: a.purchaseId,
              allocatedAmount: a.allocatedAmount
            }))
          }
        },
        include: { allocations: true }
      });

      // 2. Update Purchase records
      let totalAllocated = 0;
      for (const alloc of payload.allocations) {
        if (cents(alloc.allocatedAmount) <= 0) throw new Error('Allocation must be positive');
        totalAllocated += alloc.allocatedAmount;
        
        const purchase = await tx.purchase.findUnique({ where: { id: alloc.purchaseId } });
        if (!purchase) throw new Error(`Purchase ${alloc.purchaseId} not found`);
        
        if(purchase.supplier_id!==payload.supplierId) throw new Error('Invoice supplier mismatch');
        const newPaidAmount = (cents(purchase.paidAmount) + cents(alloc.allocatedAmount))/100;
        const newRemainingAmount = purchase.amount - newPaidAmount;
        
        if (cents(newRemainingAmount) < 0) {
          throw new Error(`Allocation of ${alloc.allocatedAmount} exceeds remaining balance for Invoice ${purchase.invoice_no}`);
        }
        
        let newStatus = 'partial';
        if (cents(newRemainingAmount) <= 0) {
          newStatus = 'paid';
        } else if (cents(newPaidAmount) <= 0) {
          newStatus = 'unpaid';
        }

        await tx.purchase.update({
          where: { id: alloc.purchaseId },
          data: {
            paidAmount: newPaidAmount,
            remainingAmount: newRemainingAmount,
            paymentStatus: newStatus
          }
        });
      }

      // Check allocation matches total amount exactly
      if (cents(totalAllocated) !== cents(payload.amount)) {
         throw new Error(`Total allocated amount (${totalAllocated}) does not match voucher amount (${payload.amount})`);
      }

      return voucher;
    });

    revalidatePath(PURCHASES_PATH);
    return { success: true, data: result as any };
  } catch (err) {
    console.error('[createPaymentVoucher]', err);
    return { success: false, error: extractMessage(err, 'Failed to create payment voucher') };
  }
}

export async function deletePaymentVoucher(id: string): Promise<ActionResult<void>> {
  try {
        
    await prisma.$transaction(async (tx) => {
      const voucher = await tx.paymentVoucher.findUnique({
        where: { id },
        include: { allocations: true }
      });
      if (!voucher) throw new Error('Voucher not found');

      // 1. Reverse Purchase allocations
      for (const alloc of voucher.allocations) {
        const purchase = await tx.purchase.findUnique({ where: { id: alloc.purchaseId } });
        if (purchase) {
          const newPaidAmount = purchase.paidAmount - alloc.allocatedAmount;
          const newRemainingAmount = purchase.amount - newPaidAmount;
          
          let newStatus = 'partial';
          if (cents(newRemainingAmount) <= 0) {
            newStatus = 'paid';
          } else if (cents(newPaidAmount) <= 0) {
            newStatus = 'unpaid';
          }

          await tx.purchase.update({
            where: { id: purchase.id },
            data: {
              paidAmount: newPaidAmount,
              remainingAmount: newRemainingAmount,
              paymentStatus: newStatus
            }
          });
        }
      }

      // 4. Delete the voucher (allocations deleted via cascade)
      await tx.paymentVoucher.delete({ where: { id } });
    });

    revalidatePath(PURCHASES_PATH);
    return { success: true, data: undefined };
  } catch (err) {
    console.error('[deletePaymentVoucher]', err);
    return { success: false, error: extractMessage(err, 'Failed to delete payment voucher') };
  }
}

export async function getPurchasePayments(purchaseId: string): Promise<ActionResult<any[]>> {
  try {
        const allocations = await prisma.paymentAllocation.findMany({
      where: { purchaseId },
      include: { voucher: true },
      orderBy: { voucher: { date: 'asc' } }
    });
    
    // Map to a flatter structure
    const data = allocations.map(a => ({
      id: a.voucher.id,
      voucherNo: a.voucher.voucherNo,
      date: a.voucher.date,
      paymentMode: a.voucher.paymentMode,
      paidFromAccountName: a.voucher.paidFromAccountName,
      allocatedAmount: a.allocatedAmount,
      reference: a.voucher.reference
    }));
    
    return { success: true, data };
  } catch (err) {
    return { success: false, error: extractMessage(err, 'Failed to fetch purchase payments') };
  }
}
