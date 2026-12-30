// node --experimental-strip-types --test tests/balance-sheet.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balanceSheet, validSheetDate } from '../src/lib/balanceSheet.ts';

const date = '2026-01-01', later = '2026-01-02';
const line = (account_id, debit, credit, remarks = '') => ({account_id,debit,credit,remarks});
const journal = (...lines) => ({voucher_no:'JV',voucher_date:date,lines});
const product = {item_name:'Panel', power_watt:550};
const purchase = {id:'p',invoice_no:'P1',purchase_date:date,created_at:new Date(1),supplier_id:'supplier',
  ...product,quantity:10,amount:400};
const sale = {id:'s',invoice_no:'S1',sale_date:date,created_at:new Date(2),customer_id:'buyer',net_total:260,
  sale_items:[{...product,quantity:4}]};
function fixture() {
  const types = {cash:'Cash Account', bank:'Bank Account', supplier:'Suppliers', buyer:'Customers',
    equity:'Equity', stock:'Current Asset', expense:'Expense Account',income:'Income Account'};
  return {
    accounts:Object.entries(types).map(([id,account_type])=>({id,account_title:id,account_type})),
    journals:[journal(line('cash',1000,0),line('equity',0,1000)),journal(line('expense',30,0),line('cash',0,30))],
    purchases:[purchase],sales:[sale],receipts:[{pay_date:date,payment_account_id:'cash',sale,amount:100}],
    payments:[{date,supplierId:'supplier',paidFromAccountId:'cash',amount:150,voucherNo:'PV1'}],
    vouchers:[]
  };
}
test('guide fixture including separate supplier payment, direct receipt and JV',()=>{
  const r=balanceSheet(fixture(),date);
  assert.deepEqual(r.totals,{Assets:132000,Liabilities:25000,Equity:107000});
  assert.equal(r.earnings,7000);
  assert.equal(r.difference,0);
  assert.deepEqual(r.warnings,[]);
});
test('opening inventory counted once with journal and opening purchase',()=>{
  const d=fixture();
  d.journals=[{...journal(line('stock',400,0,'Opening Stock Value'),line('equity',0,400)),voucher_no:'OB-SETUP'}];
  d.purchases=[{...purchase,invoice_no:'OB-STOCK',supplier_id:'equity'}];
  d.payments=[];
  const r=balanceSheet(d,date);
  assert.deepEqual(r.totals,{Assets:50000,Liabilities:0,Equity:50000});
  assert.deepEqual(r.warnings,[]);
});
test('future purchase cannot reprice past sales, future receipts use payment date',()=>{
  const d=fixture();
  d.purchases.push({...purchase,purchase_date:later,amount:800});
  d.receipts[0].pay_date=later;
  const early=balanceSheet(d,date), late=balanceSheet(d,later);
  assert.equal(early.earnings,late.earnings);
  assert.equal(early.groups.find(g=>g.label==='Receivables').total,26000);
  assert.equal(late.groups.find(g=>g.label==='Inventory').total,104000);
  assert.equal(late.difference,0);
});
test('supplier contra does not move cash or debit the supplier twice',()=>{
  const d=fixture();
  d.sales[0]={...sale,customer_id:'supplier'};
  d.receipts=[{sale:d.sales[0],pay_date:date,payment_account_id:'supplier',amount:260}];
  const r=balanceSheet(d,date);
  assert.equal(r.groups.find(g=>g.label==='Supplier advances').total,1000);
  assert.equal(r.groups.find(g=>g.label==='Cash in hand').total,82000);
  assert.equal(r.difference,0);
});
test('transfer, income, customer advance, overdraft and cents',()=>{
  const d=fixture();
  d.vouchers=[{voucher_no:'V1',voucher_date:date,direction:'payment',main_account_id:'bank',party_account_id:'cash',amount:50},
    {voucher_no:'V2',voucher_date:date,direction:'receipt',main_account_id:'cash',party_account_id:'income',amount:1.01},
    {voucher_no:'V3',voucher_date:date,direction:'receipt',main_account_id:'cash',party_account_id:'buyer',amount:180}];
  const r=balanceSheet(d,date);
  assert.equal(r.groups.find(g=>g.label==='Customer advances').total,2000);
  assert.equal(r.groups.find(g=>g.label==='Bank overdrafts').total,5000);
  assert.equal(r.earnings,7101);
  assert.equal(r.difference,0);
});
test('missing history and malformed postings are flagged, no capital plug',()=>{
  const d=fixture();
  d.purchases=[];
  d.journals.push(journal(line('cash',0.01,0)));
  const r=balanceSheet(d,date);
  assert.equal(r.difference,1);
  assert.equal(r.warnings.length,2);
  assert.equal(r.groups.find(g=>g.label==='Capital and drawings').total,100000);
  assert.equal(validSheetDate('2026-02-30'),false);
  assert.equal(validSheetDate('2024-02-29'),true);
});
