import {reportCatalog} from '@/lib/reportCatalog';
import {statement} from '@/lib/reportViews';
import {loadBooks} from '@/lib/books';
import {validSheetDate} from '@/lib/balanceSheet';
import {NextResponse} from 'next/server';

export async function GET(request: Request) {
  const q=new URL(request.url).searchParams;
  const date=q.get('to') || q.get('date') || '';
  const from=q.get('from') || '0001-01-01';
  if(!validSheetDate(date)||!validSheetDate(from)||from>date)
    return NextResponse.json({success:false,error:'Invalid date range'},{status:400});
  try {
    const [b,catalog]=await Promise.all([loadBooks(date),reportCatalog()]);
    const data=statement(b,q.get('accountId')||'',from,catalog);
    return NextResponse.json({success:true,data});
  } catch(error) {
    return NextResponse.json({success:false,error:error instanceof Error?error.message:'Report failed'},{status:500});
  }
}
