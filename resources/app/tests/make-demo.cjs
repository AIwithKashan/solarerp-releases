const ts=require('typescript'),fs=require('fs'),path=require('path'),Module=require('module');
// Run from the project root. Seed an empty schema in a unique temporary directory.
const tmp=fs.mkdtempSync(path.join(require('os').tmpdir(),'SolarLedger-'));
const schema=path.join(tmp,'schema.prisma');
fs.copyFileSync('server/prisma/schema.prisma',schema);
const sqlite=path.join(tmp,'dev.db');
fs.writeFileSync(sqlite,'',{flag:'wx'});
process.env.DATABASE_URL='file:'+sqlite.replaceAll('\\','/');
require('child_process').execFileSync(process.execPath,[require.resolve('prisma'),'db','push','--schema',schema,'--skip-generate'],{stdio:'inherit'});
const resolve=Module._resolveFilename;
Module._resolveFilename=function(k,...args){return resolve.call(this,k.startsWith('@/')?path.resolve('src',k.slice(2)):k,...args)};
require.extensions['.ts']=require.extensions['.tsx']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
require.extensions['.css']=(mod,file)=>mod.exports=Object.fromEntries(Array.from(fs.readFileSync(file,'utf8').matchAll(/\.([a-z]+)/g),m=>[m[1],m[1]]));
const db=require('../src/lib/db.ts').prisma;
(async()=>{


const assert=require('node:assert/strict');
// Only the Next request cache is stubbed. The actions, Prisma transactions and reports are real.
const cache=require.resolve('next/cache');
require.cache[cache]={exports:{revalidatePath(){}}};
const {loadBooks,profit}=require('../src/lib/books.ts');
const {createSale,updateSale,deleteSale,getSales}=require('../src/app/sales/actions.ts');
const {createPurchase,getPurchases}=require('../src/app/purchases/actions.ts');
const {createPaymentVoucher,deletePaymentVoucher}=require('../src/app/purchases/paymentActions.ts');
const {createJournalVoucher,deleteJournalVoucher}=require('../src/app/vouchers/journal-actions.ts');
const {createVoucher,deleteVoucher}=require('../src/app/vouchers/actions.ts');
const ok=async fn=>{const r=await fn;assert.ok(r.success,r.error);return r.data};
const date='2026-01-01';
const types={cash:'Cash Account',bank:'Bank Account',expense:'Expense Account',income:'Income Account'};
for(let i=0;i<12;i++)types['Buyer '+(i+1)]='Customers';
for(let i=0;i<4;i++)types['Supplier '+(i+1)]='Suppliers';
for(const [id,account_type] of Object.entries(types))
 await db.account.create({data:{id,account_title:id,region:'Demo',account_type}});
await db.businessSettings.create({data:{business_name:'DEMO - January Solar Shop',currency:'PKR'}});
const open=require('../src/app/api/opening-balances/route.ts');
const req={booksStartDate:date,cashAccounts:[{accountId:'cash',accountName:'cash',amount:1000000}],stocks:[],capital:{amount:1000000},bankAccounts:[],receivables:[],payables:[]};
assert.ok((await (await open.POST({json:async()=>req})).json()).success);
const goods=[];
for(let i=0;i<16;i++){
 const item_name='Demo Panel '+(500+i*5);
 const data={item_name,power_watt:500+i*5,accounting_unit:'Watt',quantity:30,rate:24+i%3,bilti_no:'LOT-'+(i+1)};
 await db.product.create({data:{item_name,category:'Solar',accounting_unit:'Watt'}});
 goods.push(data);
 const supplier_id='Supplier '+(i%4+1);
 const purchase=await ok(createPurchase({...data,supplier_id,purchase_date:date}));
 await ok(createPaymentVoucher({supplierId:supplier_id,supplierName:supplier_id,paidFromAccountId:'cash',paidFromAccountName:'cash',date,amount:20000,paymentMode:'cash',allocations:[{purchaseId:purchase.id,allocatedAmount:20000}]}));
}
let expected=0;
for(let i=0;i<128;i++){
 const sale_date='2026-01-'+String(1+Math.floor(i*31/128)).padStart(2,'0');
 const buyer='Buyer '+(i%12+1);
 const discount_amount=i%5*50;
 const items=goods.slice(i%16,i%16+1);
 if(i<13)items.push(goods[(i+1)%16]);
 const lines=items.map(x=>({...x,rate:x.rate+6,quantity:2,amount:0}));
 const value=lines.reduce((n,l)=>n+l.rate*l.quantity*l.power_watt,0)-discount_amount;
 expected+=items.reduce((n,l)=>n+12*l.power_watt,0)-discount_amount;
 await ok(createSale({sale_date,customer_id:buyer,customer_name:buyer,discount_amount},lines,
 [{payment_account_id:i%2?'bank':'cash',amount:i%3?value:10000,pay_date:sale_date}],[]));
}
await ok(createVoucher({main_account_id:'cash',main_account_name:'cash',party_account_id:'expense',party_account_name:'expense',amount:45000,voucher_date:'2026-01-29',voucher_type:'Cash Payment'}));
expected-=45000;
const b=await loadBooks('2026-01-31'),p=profit(b,date);
console.log(b.sales.length,b.purchases.length,p.totalSale,p.cogs,p.netProfit,b.report.totals,b.report.difference,b.report.warnings);
assert.equal(p.netProfit,expected);
assert.equal(b.report.earnings,expected*100);
assert.equal(b.report.difference,0);
assert.equal(b.report.warnings.length,0);
assert.equal(await db.saleItem.count(),141);
await db.$disconnect();
fs.mkdirSync('demo',{recursive:true});
fs.copyFileSync(sqlite,'demo/January-2026.sqlite');
})().catch(e=>{console.error(e);process.exitCode=1});
