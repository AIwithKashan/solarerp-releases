import type {Prisma} from '@prisma/client';
import {loadBooks,money,today} from './books';

export async function getAccountLiveBalance(accountId:string, excludeVoucherId?:string, date=today(), tx?:Prisma.TransactionClient) {
  if(!accountId) return 0;
  const books=await loadBooks(date,excludeVoucherId,tx);
  return money(books.report.balances.get(accountId) ?? 0);
}

export async function ledgerAccounts() {
  const b=await loadBooks(today());
  return b.accounts.map(a=>{
    const balance=money(b.report.balances.get(a.id)??0);
    return {...a,balance,total_due:a.account_type==='Suppliers'?-balance:balance,
      sales_due:Math.max(0,balance),purchases_payable:Math.max(0,-balance)};
  });
}
