import { prisma } from './db';
import { catalogKey } from './panelRates';

export async function reportCatalog() {
  const products=await prisma.product.findMany({select:{item_name:true,category:true}});
  return new Map(products.map(p=>[catalogKey(p.item_name),p.category]));
}