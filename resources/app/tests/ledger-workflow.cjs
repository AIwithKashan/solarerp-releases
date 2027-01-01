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
const {panelDetail,saleDetails}=require('../src/lib/panelRates.ts');
const catalog=new Map([['panel','Solars'],['inverter','Inverters']]);
const sample={item_name:'Panel',power_watt:550,quantity:2,rate:16500,accounting_unit:'Number'};
const detail='Panel · 2 panels · 550 W each · Rs 30.00/W';
for(const [accounting_unit,rate] of [['Number',16500],['Watt',30],['kW',30000]])
  assert.equal(panelDetail({...sample,accounting_unit,rate},catalog),detail);
for(const bad of [{power_watt:null},{power_watt:0},{quantity:0},{accounting_unit:'Box'},{item_name:'Inverter',accounting_unit:'Watt'}])
  assert.equal(panelDetail({...sample,...bad},catalog),null);
assert.deepEqual(saleDetails({sale_items:[sample,{...sample,item_name:'Inverter'},sample],discount_amount:0},catalog),[detail,detail]);
const {lineAmount}=require('../src/lib/pricing.ts');
assert.equal(lineAmount('Number',2,200,550),400);
assert.equal(lineAmount('Watt',2,.25,550),275);
assert.equal(lineAmount('kW',2,250,550),275);
const date='2026-01-01';
const acc=require('../src/app/accounts/actions.ts');
const products=require('../src/app/products/actions.ts');
const contact=await ok(acc.createAccount({account_title:'Test party',account_type:'Customers'}));
assert.equal(contact.region,'');
await ok(acc.updateAccount({id:contact.id,region:'B'}));
assert.equal((await ok(acc.getAccounts())).find(a=>a.id===contact.id).region,'B');
await ok(acc.updateAccount({id:contact.id,region:''}));
assert.equal((await ok(acc.getAccounts())).find(a=>a.id===contact.id).region,'');
await ok(acc.deleteAccount(contact.id));
const item=await ok(products.createProduct({item_name:'Fixture',category:'Solar',accounting_unit:'Watt'}));
await ok(products.updateProduct({id:item.id,item_name:'Updated fixture'}));
assert.equal((await ok(products.getProducts()))[0].item_name,'Updated fixture');
await ok(products.deleteProduct(item.id));
for(const [id,t] of Object.entries({cash:'Cash Account',supplier:'Suppliers',buyer:'Customers',bank:'Bank Account',income:'Income Account',expense:'Expense Account'}))
await db.account.create({data:{id,account_title:id,region:'Test',account_type:t}});
await db.businessSettings.create({data:{business_name:'Test',currency:'PKR'}});
const open=require('../src/app/api/opening-balances/route.ts');
const req={booksStartDate:date,cashAccounts:[{accountId:'cash',accountName:'Cash',amount:2000}],stocks:[],capital:{amount:2000},bankAccounts:[],receivables:[],payables:[]};
const resp=await open.POST({json:async()=>req});assert.ok((await resp.json()).success);
const product={item_name:'Panel',power_watt:550,accounting_unit:'Watt',quantity:2,rate:.25,bilti_no:'A'};
const bad=await open.POST({json:async()=>({...req,capital:{amount:1999.99}})});
assert.equal((await bad.json()).success,false);
const purchase=await ok(createPurchase({...product,supplier_id:'supplier',purchase_date:date,quantity:10}));
assert.equal(purchase.amount,1375);
const pv=await ok(createPaymentVoucher({supplierId:'supplier',supplierName:'supplier',paidFromAccountId:'cash',paidFromAccountName:'cash',date,amount:100,paymentMode:'cash',allocations:[{purchaseId:purchase.id,allocatedAmount:100}]}));
assert.equal((await ok(getPurchases()))[0].paidAmount,100);
const header={sale_date:date,customer_id:'buyer',customer_name:'buyer',discount_amount:10};
const items=[{...product,rate:.5,amount:0},{...product,bilti_no:'B',accounting_unit:'Number',quantity:1,rate:200,amount:0}];
// Exercise pre-upgrade files with no register table. Only the isolated fixture is changed.
if(process.env.TEST_OLD_SCHEMA==='1') await db.$executeRawUnsafe('DROP TABLE IF EXISTS SaleRegisterBill');
const {getSaleById}=require('../src/app/sales/actions.ts');
const noBill=await ok(createSale(header,items,[],[]));
assert.equal((await ok(getSaleById(noBill.id))).bill_no,null);
await ok(deleteSale(noBill.id));
const sale=await ok(createSale({...header,reference:'PO-9',bill_no:'  A-0042  '},items,[{payment_account_id:'cash',amount:100,pay_date:date}], [{item_name:'Service',quantity:1,amount:50,rate:50}]));
assert.equal(sale.net_total,790);
assert.equal(sale.bill_no,'A-0042');
assert.equal((await ok(getSaleById(sale.id))).reference,'PO-9');
assert.equal((await ok(getSales()))[0].bill_no,'A-0042');
assert.equal((await createSale({...header,bill_no:'x'.repeat(65)},items,[],[])).success,false);
const line=(account_id,debit,credit)=>({account_id,debit,credit,remarks:null});
const j=async(...ls)=>ok(createJournalVoucher({voucher_date:date,remarks:null},ls));
await j(line('buyer',30,0),line('supplier',0,30));
assert.equal((await ok(getSales()))[0].remaining_balance,690);
assert.equal((await ok(getPurchases()))[0].paidAmount,100);
const receipt=await j(line('cash',20,0),line('buyer',0,10),line('buyer',0,10));
assert.equal((await ok(getSales()))[0].remaining_balance,670);
assert.equal((await db.voucherSaleAllocation.count()),1);
assert.equal((await db.voucherPurchaseAllocation.count()),0);
const v=await ok(createVoucher({main_account_id:'cash',main_account_name:'cash',party_account_id:'expense',party_account_name:'expense',amount:10,voucher_date:date,voucher_type:'Cash Payment'}));
await j(line('bank',20,0),line('income',0,20));
await ok(products.createProduct({item_name:'Panel',category:'Solars',accounting_unit:'Watt'}));
const {getSalesReport,getPurchasesReport}=require('../src/app/reports/actions.ts');
const {GET:ledger}=require('../src/app/api/reports/account-statement/route.ts');
const report=async id=> (await (await ledger(new Request('http://localhost/api/reports/account-statement?accountId='+id+'&from='+date+'&to='+date))).json()).data;
const sales=await ok(getSalesReport(date,date));
const buys=await ok(getPurchasesReport(date,date));
assert.equal(sales.length,1);
assert.equal(sales[0].bill_no,'A-0042');
assert.equal(buys.length,1);
assert.equal(sales[0].net_total,790);
assert.equal(buys[0].amount,1375);
assert.equal(buys[0].panelRate,'10 panels · 550 W each · Rs 0.25/W');
assert.deepEqual(sales[0].panelRates.slice().sort(),['Panel · 1 panel · 550 W each · Rs 0.363636/W (before discount)','Panel · 2 panels · 550 W each · Rs 0.50/W (before discount)']);
const buyerLedger=await report('buyer'),supplierLedger=await report('supplier');
assert.equal(buyerLedger.closingBalance,700);
assert.equal(buyerLedger.transactions.find(t=>t.sourceId===sale.id).bill_no,'A-0042');
assert.ok(supplierLedger.transactions.every(t=>!t.bill_no));
assert.equal(supplierLedger.closingBalance,1305);
assert.deepEqual(buyerLedger.transactions.flatMap(t=>t.panelRates),sales[0].panelRates);
assert.deepEqual(supplierLedger.transactions.flatMap(t=>t.panelRates),[buys[0].panelRate]);
assert.deepEqual((await report('cash')).transactions.flatMap(t=>t.panelRates),[]);
assert.deepEqual(await ok(getSalesReport('2026-01-02','2026-01-03')),[]);
// Render reports with the query results from the temporary database.
const navigation=require.resolve('next/navigation');
require.cache[navigation]={exports:{useRouter:()=>({}),useSearchParams:()=>new URLSearchParams()}};
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const props={defaultFrom:date,defaultTo:date};
for (const [name,initialData,expected] of [['Sale',sales,'Rs 0.50/W'],['Purchase',buys,'Rs 0.25/W']]){
  const view=require('../src/components/reports/'+name+'Module.tsx').default;
  const runtime=require('react/jsx-runtime'),csv=require('../src/lib/exportUtils.ts');
  const saved={jsx:runtime.jsx,jsxs:runtime.jsxs,download:csv.downloadCsv};
  let download,text;
  try{
    for(const key of ['jsx','jsxs'])runtime[key]=(type,props,...rest)=>{
      if(type==='button' && props.onClick?.name==='handleExportCsv')download=props.onClick;
      return saved[key](type,props,...rest);
    };
    csv.downloadCsv=content=>{text=content};
    const markup=renderToStaticMarkup(React.createElement(view,{...props,initialData}));
    assert.ok(markup.includes(expected),name+' missing panel price');
    download();
    assert.ok(text.includes(expected));
    assert.ok(markup.includes('Panel details (Rs/W)'));
    assert.equal(text.includes('A-0042'),name==='Sale');
    assert.equal(markup.includes('A-0042'),name==='Sale');
    assert.equal(text.split('\n').length,3,'one header, one transaction and one total');
    assert.ok(text.includes(name==='Sale'?',800,10,790,':',0.25,1375,'));
  }finally{
    runtime.jsx=saved.jsx;runtime.jsxs=saved.jsxs;csv.downloadCsv=saved.download;
  }
}
const AccountView=require('../src/components/reports/AccountStatementModule.tsx').default;
const originalState=React.useState;
try{
  // Simulate the completed fetch for a statement normally loaded after mount.
  let pending=true;
  React.useState=initial=>{if(pending && initial===null){pending=false;return originalState(buyerLedger)}return originalState(initial)};
  const html=renderToStaticMarkup(React.createElement(AccountView,{...props,initialAccounts:[buyerLedger.account],defaultAccountId:'buyer'}));
  assert.ok(html.includes('A-0042'));
  assert.equal(html.split('Rs 0.50/W').length,2);
}finally{React.useState=originalState}
console.log('Panel details, ledger, receipts, dates and totals passed');
const snap=await loadBooks(date),p=profit(snap,date);
console.log('flow',p.totalSale,p.cogs,p.netProfit,snap.report.difference);
assert.equal(p.netProfit,387.5);
assert.equal(p.sales_breakdown[0].bill_no,'A-0042');
assert.ok(require('../src/lib/reportViews.ts').dayBook(snap).sales[0].billNo.includes('A-0042'));
assert.equal(snap.report.difference,0);
assert.equal(profit(snap,date,'A').totalSale,543.13);
assert.equal(profit(snap,date,'B').totalSale,197.50);
const {getSummaryMetrics}=require('../src/app/dashboard/actions.ts');
const dashboard=await ok(getSummaryMetrics());
assert.equal(dashboard.liquidCash,2030);
assert.equal(dashboard.totalReceivables,700);
assert.equal(dashboard.totalPayables,1305);
const {getCustomers}=require('../src/app/sales/actions.ts');
const {getSuppliers}=require('../src/app/purchases/actions.ts');
assert.equal((await ok(getCustomers())).find(a=>a.id==='buyer').total_due,700);
assert.equal((await ok(getSuppliers())).find(a=>a.id==='supplier').total_due,1305);
await ok(deleteVoucher(v.id));
await ok(deleteJournalVoucher(receipt.id));
await ok(deletePaymentVoucher(pv.id));
assert.equal((await ok(getPurchases()))[0].paidAmount,0);
await ok(updateSale(sale.id,header,items,[],[]));
assert.equal((await ok(getSales()))[0].net_total,740);
assert.equal((await ok(getSaleById(sale.id))).bill_no,'A-0042');
assert.equal((await ok(getSaleById(sale.id))).reference,'PO-9');
for(const value of ['0009',null,'B/17']){
  const updated=await ok(updateSale(sale.id,{...header,bill_no:value},items,[],[]));
  assert.equal(updated.invoice_no,sale.invoice_no);
  assert.equal((await ok(getSaleById(sale.id))).bill_no,value);
  assert.equal(updated.net_total,740);
}
await ok(deleteSale(sale.id));
assert.equal((await require('../src/lib/registerBills.ts').registerBills()).size,0);
console.log('Optional area, bill create/edit/clear/delete, invoice identity, ledger and exports passed');
assert.deepEqual((await report('buyer')).transactions.flatMap(t=>t.panelRates),[]);
assert.equal((await loadBooks(date)).report.difference,0);
console.log('workflow passed');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.$disconnect());
