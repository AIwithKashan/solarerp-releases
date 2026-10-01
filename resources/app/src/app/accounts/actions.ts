'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/db';

import type { Account, AccountInsert, AccountUpdate, ActionResult } from '@/types/database';

const ACCOUNTS_PATH = '/accounts';

function extractMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const errorObj = err as { message?: string, code?: string };
    if (errorObj.code === '23503' || (errorObj.message && errorObj.message.includes('Foreign key constraint failed'))) {
      return 'Deletion blocked: This record is actively used in other transactions.';
    }
    if (errorObj.code === 'P2002') {
      return 'A record with this name already exists.';
    }
    if (errorObj.message) return String(errorObj.message);
  }
  if (err instanceof Error) return err.message;
  return fallback;
}

export async function getAccounts(): Promise<ActionResult<Account[]>> {
  try {
    const data = await prisma.account.findMany({
      orderBy: { created_at: 'desc' }
    });
    // Safely populate monthly_salary from database if column exists
    try {
      const salaries: any = await prisma.$queryRawUnsafe(
        `SELECT id, monthly_salary FROM Account WHERE monthly_salary IS NOT NULL AND monthly_salary > 0`
      );
      if (Array.isArray(salaries) && salaries.length > 0) {
        const salaryMap = new Map(salaries.map((s: any) => [s.id, s.monthly_salary]));
        data.forEach((acc: any) => {
          if (salaryMap.has(acc.id)) {
            acc.monthly_salary = salaryMap.get(acc.id);
          }
        });
      }
    } catch {
      // Column may not exist or error, ignore
    }
    return { success: true, data: data as any };
  } catch (err) {
    const message = extractMessage(err, 'Failed to fetch accounts');
    console.error('[getAccounts]', message, err);
    return { success: false, error: message };
  }
}

export async function createAccount(payload: AccountInsert): Promise<ActionResult<Account>> {
  try {

    if (!payload.account_type) throw new Error('Account type is required.');
    if (!payload.account_title?.trim()) throw new Error('Account title is required.');
    if (!payload.region?.trim()) throw new Error('Region is required.');

    const titleNorm = payload.account_title.trim();
    const contactNorm = payload.contact_number?.trim() || '';

    // Check existing
    const existing = await prisma.account.findFirst({
      where: {
        account_type: payload.account_type,
        account_title: titleNorm,
        contact_number: contactNorm || null
      }
    });

    if (existing) {
      return { success: false, error: `An account with this name and contact already exists under ${payload.account_type}.` };
    }

    // Base account creation without monthly_salary to prevent Prisma Client validation errors
    // across mismatched generated client versions
    const data = await prisma.account.create({
      data: {
        account_type: payload.account_type,
        account_title: titleNorm,
        region: payload.region.trim(),
        contact_number: contactNorm || null,
      }
    });

    const salary = payload.account_type === 'Staff' && payload.monthly_salary ? Number(payload.monthly_salary) : 0;
    if (salary > 0) {
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE Account SET monthly_salary = ? WHERE id = ?`,
          salary,
          data.id
        );
      } catch (e) {
        console.warn('[createAccount] Failed to update monthly_salary via raw query:', e);
      }
    }

    revalidatePath(ACCOUNTS_PATH);
    return { success: true, data: { ...data, monthly_salary: salary } as any };
  } catch (err) {
    const message = extractMessage(err, 'Failed to create account');
    console.error('[createAccount]', message, err);
    return { success: false, error: message };
  }
}

export async function updateAccount(payload: AccountUpdate): Promise<ActionResult<Account>> {
  try {

    if (!payload.id) throw new Error('Account id is required for update.');

    const { id, ...fields } = payload;
    const updateFields: any = {};
    if (fields.account_type) updateFields.account_type = fields.account_type;
    if (fields.account_title) updateFields.account_title = fields.account_title.trim();
    if (fields.region) updateFields.region = fields.region.trim();
    if ('contact_number' in fields) {
      updateFields.contact_number = fields.contact_number?.trim() || null;
    }

    const currentRecord = await prisma.account.findUnique({ where: { id } });
    if (!currentRecord) throw new Error('Account not found');

    const finalType = fields.account_type || currentRecord.account_type;
    const finalTitle = fields.account_title ? fields.account_title.trim() : currentRecord.account_title;
    const finalContact = 'contact_number' in fields ? (fields.contact_number?.trim() || null) : currentRecord.contact_number;

    const existing = await prisma.account.findFirst({
      where: {
        id: { not: id },
        account_type: finalType,
        account_title: finalTitle,
        contact_number: finalContact
      }
    });

    if (existing) {
      return { success: false, error: `An account with this name and contact already exists under ${finalType}.` };
    }

    const data = await prisma.account.update({
      where: { id },
      data: updateFields
    });

    let updatedSalary: number | undefined = undefined;
    if ('monthly_salary' in fields) {
      updatedSalary = fields.monthly_salary !== undefined && fields.monthly_salary !== null ? Number(fields.monthly_salary) : 0;
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE Account SET monthly_salary = ? WHERE id = ?`,
          updatedSalary,
          id
        );
      } catch (e) {
        console.warn('[updateAccount] Failed to update monthly_salary via raw query:', e);
      }
    }

    revalidatePath(ACCOUNTS_PATH);
    return { success: true, data: { ...data, ...(updatedSalary !== undefined ? { monthly_salary: updatedSalary } : {}) } as any };
  } catch (err) {
    const message = extractMessage(err, 'Failed to update account');
    console.error('[updateAccount]', message, err);
    return { success: false, error: message };
  }
}

export async function deleteAccount(id: string): Promise<ActionResult<void>> {
  try {

    if (!id) throw new Error('Account id is required for deletion.');

    await prisma.account.delete({
      where: { id }
    });

    revalidatePath(ACCOUNTS_PATH);
    return { success: true, data: undefined };
  } catch (err) {
    const message = extractMessage(err, 'Failed to delete account');
    console.error('[deleteAccount]', message, err);
    return { success: false, error: message };
  }
}
