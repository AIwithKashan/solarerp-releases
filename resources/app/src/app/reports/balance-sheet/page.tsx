import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { loadBooks } from '@/lib/books';
import { validSheetDate } from '@/lib/balanceSheet';
import PrintButton from './PrintButton';
import css from './sheet.module.css';

export const metadata = { title: 'Balance Sheet' };
export const dynamic = 'force-dynamic';

export default async function BalanceSheetPage({ searchParams }: {
  searchParams: Promise<{ date?: string }>
}) {
  const date = (await searchParams).date ?? new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Karachi'});
  if (!validSheetDate(date)) return <p>Invalid date. <Link href="/reports/balance-sheet">Open today's report</Link></p>;
  const {settings,report} = await loadBooks(date);
  const start = settings?.books_start_date?.toISOString().slice(0,10);
  if (start && start > date) report.warnings.push('Selected date precedes opening balances on ' + start + '.');
  const { totals, difference, warnings } = report;
  const fmt = new Intl.NumberFormat('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
  const money = (v:number) => fmt.format(v / 100);
  const ok = difference === 0 && warnings.length === 0;
  const section = (name: keyof typeof totals) => (
    <section className={css.block}>
      <h2>{name}</h2>
      {report.groups.filter(g=>g.section===name).map(g=>
        <details key={g.label}>
          <summary><span>{g.label}</span><b>{money(g.total)}</b></summary>
          {g.details.map((d,i)=><div className={css.detail} key={i}>
            <span>{d.name}</span><span>{money(d.amount)}</span>
          </div>)}
        </details>)}
      <div className={css.total}><span>Total {name.toLowerCase()}</span><strong>{money(totals[name])}</strong></div>
    </section>
  );
  return <div className={css.sheet}>
    <div className={css.tools}>
      <Link href="/reports"><ArrowLeft size={16}/> Reports</Link>
      <form><label>As of <input type="date" name="date" key={date} defaultValue={date} required /></label>
        <button className="btn-primary">View</button></form>
      <PrintButton/>
    </div>
    <header><p>{settings?.business_name || 'Solar ERP'}</p><h1>Balance Sheet</h1>
      <p>As of {date} · {settings?.currency || 'PKR'} · Moving average cost</p>
    </header>
    <div className={ok ? css.good : css.check}>
      <div className={css.line}><strong>{ok ? 'Balanced' : 'Review required'}</strong>
        <b>Difference {money(difference)}</b></div>
      {warnings.length > 0 && <ul>{warnings.map(w=><li key={w}>{w}</li>)}</ul>}
    </div>
    <div className={css.grid}>
      <div>{section('Assets')}</div>
      <div>{section('Liabilities')}{section('Equity')}
        <div className={css.grand}><span>Liabilities + equity</span><b>{money(totals.Liabilities+totals.Equity)}</b></div>
      </div>
    </div>
    <p className={css.note}>Expand any row for supporting balances. Earnings include all recorded activity through {date}.
      Inventory uses cost at each sale. Compare with unfiltered Profit &amp; Loss from the start of the books.</p>
  </div>;
}
