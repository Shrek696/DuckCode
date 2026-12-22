import { Inventory, type Product } from './inventory';

// TypeScript is checked while you type and runs without a build step.

const stock = new Inventory<Product>();

stock.add({ id: 'duck', name: 'Rubber duck', price: 4.5, quantity: 120 });
stock.add({ id: 'cap', name: 'Bath cap', price: 7, quantity: 18 });
stock.add({ id: 'salt', name: 'Bath salt', price: 12.25, quantity: 0 });

function describe(product: Product): string {
  const status = product.quantity > 0 ? `${product.quantity} in stock` : 'sold out';
  return `${product.name.padEnd(14)} ${product.price.toFixed(2).padStart(6)}   ${status}`;
}

console.log(stock.all().map(describe).join('\n'));
console.log(`\nWorth ${stock.value().toFixed(2)} in total`);

const missing = stock.find((product) => product.quantity === 0);
if (missing) console.warn(`Time to order more ${missing.name.toLowerCase()}`);
