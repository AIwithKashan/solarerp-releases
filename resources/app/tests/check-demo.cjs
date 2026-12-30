const ts=require('typescript'),fs=require('fs'),path=require('path'),Module=require('module');
// Run from the project root. Seed an empty schema in a unique temporary directory.
process.env.DATABASE_URL='file:'+path.resolve('demo/January-2026.sqlite').replaceAll('\\','/');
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
const b=await loadBooks('2026-01-31'),p=profit(b,'2026-01-01');
console.log(b.sales.length,b.purchases.length,p.totalSale,p.cogs,p.netProfit,b.report.totals,b.report.difference,b.report.warnings);
assert.equal(p.netProfit,851410);
assert.equal(b.report.earnings,851410*100);
assert.equal(b.report.difference,0);
assert.equal(b.report.warnings.length,0);
assert.equal(await db.saleItem.count(),141);
await db.$disconnect();
})().catch(e=>{console.error(e);process.exitCode=1});
