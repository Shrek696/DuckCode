export interface Product {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

/** Works for anything that has an id, a price and a quantity. */
export class Inventory<Item extends Pick<Product, 'id' | 'price' | 'quantity'>> {
  readonly #items = new Map<string, Item>();

  add(item: Item): void {
    this.#items.set(item.id, item);
  }

  all(): Item[] {
    return [...this.#items.values()];
  }

  find(matches: (item: Item) => boolean): Item | undefined {
    return this.all().find(matches);
  }

  value(): number {
    return this.all().reduce((sum, item) => sum + item.price * item.quantity, 0);
  }
}
