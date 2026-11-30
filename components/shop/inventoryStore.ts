import { supabase } from '../../lib/supabase';

// One shared product list for the customer shop (index) and the admin screen.
// The list now lives in Supabase (tables product_type, variation_details, inventory_stock).
// Stock is counted per size. Customers also choose a texture and a style for each piece.

export type ProductCategory = 'BEDSHEETS' | 'PILLOWCASES' | 'COMFORTERS' | 'BLANKETS';
export const PRODUCT_CATEGORIES: ProductCategory[] = ['BEDSHEETS', 'PILLOWCASES', 'COMFORTERS', 'BLANKETS'];

export const SIZE_OPTIONS: Record<ProductCategory, string[]> = {
  BEDSHEETS: ['Single', 'Double', 'Semi Double', 'Full Double', 'Queen', 'King'],
  PILLOWCASES: ['Queen', 'King', 'Double', 'Body Pillow'],
  COMFORTERS: ['Twin', 'Twin XL', 'Double', 'King'],
  BLANKETS: ['Twin', 'Full Double', 'Queen', 'King'],
};
export const TEXTURE_OPTIONS = ['Tencel', 'Linen', 'Flannel', 'Cotton', 'Microfiber', 'Bamboo', 'Satin', 'Percale', 'Jersey', 'Fleece'];
export const STYLE_OPTIONS = ['Plain Color', 'Assorted Design', 'Dark Color', 'Light Color', 'Floral Print', 'Striped', 'Checkered', 'Polka Dot', 'Pastel', 'Earth Tone'];
export const MIN_PIECES = 8; // every size of every product starts with at least this many pieces

export interface InventoryItem {
  id: string; // must not contain "-" (the cart uses it as a prefix)
  sku: string;
  name: string;
  category: ProductCategory;
  basePrice: number; // price of the smallest size
  stock: Record<string, number>; // pieces in stock for each size
  textures: string[];
  styles: string[];
  active: boolean; // admin "Status" switch: inactive products are hidden from customers
  isNew?: boolean;
}

export const sizesOf = (item: InventoryItem) => Object.keys(item.stock);
export const stockTotal = (item: InventoryItem) => Object.values(item.stock).reduce((t, n) => t + n, 0);

// Bigger sizes cost more: +12% for each step up from the smallest size
export const priceFor = (item: InventoryItem, size: string) => {
  const idx = Math.max(0, SIZE_OPTIONS[item.category].indexOf(size));
  return Math.round((item.basePrice * (1 + 0.12 * idx)) / 5) * 5;
};

// Cart ids look like  bs1-Queen-Linen-Plain Color
export const cartIdOf = (productId: string, size: string, texture: string, style: string) =>
  [productId, size, texture, style].join('-');
export const parseCartId = (id: string) => {
  const [productId, size, texture, style] = id.split('-');
  return { productId, size, texture, style };
};

const NAMES: Record<ProductCategory, string[]> = {
  BEDSHEETS: ['Everyday Bedsheet', 'Sunday Morning Bedsheet', 'Hotel Style Bedsheet', 'Cottage Bedsheet', 'Earth Tone Bedsheet', 'Cloud Soft Bedsheet'],
  PILLOWCASES: ['Classic Pillowcase', 'Piped Edge Pillowcase', 'Envelope Pillowcase', 'Cozy Corner Pillowcase', 'Luxe Pillowcase', 'Daily Comfort Pillowcase'],
  COMFORTERS: ['Cloud Comforter', 'Quilted Comforter', 'Weighted Comforter', 'Hotel Comforter', 'Cabin Comforter', 'Everyday Comforter'],
  BLANKETS: ['Knit Throw Blanket', 'Cozy Fleece Blanket', 'Family Blanket', 'Travel Blanket', 'Sofa Blanket', 'Winter Blanket'],
};
const BASE_PRICES: Record<ProductCategory, number[]> = {
  BEDSHEETS: [349, 399, 449, 379, 429, 469],
  PILLOWCASES: [149, 179, 169, 159, 199, 139],
  COMFORTERS: [899, 949, 1099, 999, 929, 879],
  BLANKETS: [449, 399, 549, 349, 429, 479],
};
const ID_PREFIX: Record<ProductCategory, string> = { BEDSHEETS: 'bs', PILLOWCASES: 'pc', COMFORTERS: 'cf', BLANKETS: 'bl' };
export const SKU_PREFIX: Record<ProductCategory, string> = { BEDSHEETS: 'BS', PILLOWCASES: 'PC', COMFORTERS: 'CF', BLANKETS: 'BL' };

// 6 products in every category, and every size starts with 8 to 16 pieces (never below MIN_PIECES)
export const DEFAULT_INVENTORY: InventoryItem[] = PRODUCT_CATEGORIES.flatMap((category) =>
  NAMES[category].map((name, i) => {
    const stock: Record<string, number> = {};
    SIZE_OPTIONS[category].forEach((size, j) => {
      stock[size] = MIN_PIECES + ((i * 3 + j * 5) % 9);
    });
    return {
      id: `${ID_PREFIX[category]}${i + 1}`,
      sku: `BT-${SKU_PREFIX[category]}-${String(i + 1).padStart(3, '0')}`,
      name,
      category,
      basePrice: BASE_PRICES[category][i],
      stock,
      textures: [...TEXTURE_OPTIONS],
      styles: [...STYLE_OPTIONS],
      active: true,
    };
  })
);

type StockLine = { productId: string; size: string; quantity: number };

const indexIn = (list: string[], value: string) => {
  const i = list.indexOf(value);
  return i === -1 ? 999 : i;
};

// Turns one database row (product + options + stock per size) into the InventoryItem the screens use
function toItem(r: any): InventoryItem {
  const category = String(r.category?.category_name ?? 'BEDSHEETS') as ProductCategory;
  const sizeOrder = SIZE_OPTIONS[category] ?? [];
  const stock: Record<string, number> = {};
  [...(r.inventory_stock ?? [])]
    .sort((a: any, b: any) => indexIn(sizeOrder, a.size) - indexIn(sizeOrder, b.size))
    .forEach((s: any) => {
      stock[s.size] = s.current_quantity;
    });
  const options = r.variation_details ?? [];
  const textures = options.map((v: any) => v.texture).filter(Boolean) as string[];
  const styles = options.map((v: any) => v.style).filter(Boolean) as string[];
  return {
    id: r.app_id,
    sku: r.sku,
    name: r.product_name,
    category,
    basePrice: Number(r.base_price),
    stock,
    textures: textures.sort((a, b) => indexIn(TEXTURE_OPTIONS, a) - indexIn(TEXTURE_OPTIONS, b)),
    styles: styles.sort((a, b) => indexIn(STYLE_OPTIONS, a) - indexIn(STYLE_OPTIONS, b)),
    active: !!r.is_active,
  };
}

// Sends one product (new or edited) to the database: PROCEDURE add_inventory_item
async function saveProduct(item: InventoryItem): Promise<void> {
  const prices: Record<string, number> = {};
  sizesOf(item).forEach((s) => (prices[s] = priceFor(item, s)));
  const { error } = await supabase.rpc('save_product', {
    p: {
      app_id: item.id,
      sku: item.sku,
      name: item.name,
      category: item.category,
      base_price: item.basePrice,
      active: item.active,
      stock: item.stock,
      prices,
      textures: item.textures,
      styles: item.styles,
    },
  });
  if (error) throw new Error(error.message);
}

let lastGood: InventoryItem[] | null = null;
let seeding: Promise<void> | null = null;

const SELECT_PRODUCTS = `
  product_type_id, app_id, sku, product_name, base_price, is_active,
  category ( category_name ),
  variation_details ( texture, style ),
  inventory_stock ( size, current_quantity )
`;

async function fetchProducts(): Promise<InventoryItem[]> {
  const { data, error } = await supabase.from('product_type').select(SELECT_PRODUCTS).order('product_type_id');
  if (error) throw new Error(error.message);
  const items: InventoryItem[] = ((data ?? []) as any[]).map(toItem);
  // products added by the admin (ids start with "n") show first, newest on top
  const added = items.filter((i) => /^n\d/.test(i.id)).sort((a, b) => b.id.localeCompare(a.id));
  const original = items.filter((i) => !/^n\d/.test(i.id));
  return [...added, ...original];
}

// First run only: the database is empty, so we put your default products in it.
async function seedDefaults(): Promise<void> {
  if (!seeding) {
    seeding = (async () => {
      for (const item of DEFAULT_INVENTORY) await saveProduct(item);
    })().finally(() => {
      seeding = null;
    });
  }
  return seeding;
}

export async function loadInventory(): Promise<InventoryItem[]> {
  try {
    let items = await fetchProducts();
    if (items.length === 0) {
      await seedDefaults();
      items = await fetchProducts();
    }
    lastGood = items;
    return items;
  } catch {
    // no connection: keep the app usable with the last list we saw
    return lastGood ?? DEFAULT_INVENTORY;
  }
}

// Saves a whole list: only the products that changed are sent to the database.
export async function saveInventory(items: InventoryItem[]): Promise<void> {
  const before = await loadInventory();
  await syncChanges(before, items);
}

const plain = (i: InventoryItem) => JSON.stringify({ ...i, isNew: undefined });

async function syncChanges(before: InventoryItem[], after: InventoryItem[]): Promise<void> {
  for (const item of after) {
    const old = before.find((b) => b.id === item.id);
    if (!old || plain(old) !== plain(item)) await saveProduct(item);
  }
  for (const old of before) {
    if (!after.some((a) => a.id === old.id)) {
      const { error } = await supabase.rpc('delete_product', { p_app_id: old.id });
      if (error) throw new Error(error.message);
    }
  }
}

// Every change goes through this queue, one at a time, so the admin and the customers never collide.
let queue: Promise<unknown> = Promise.resolve();
export function mutateInventory(change: (items: InventoryItem[]) => InventoryItem[]): Promise<InventoryItem[]> {
  const run = queue.then(async () => {
    const before = await loadInventory();
    const after = change(before);
    try {
      await syncChanges(before, after);
    } catch {
      // the database refused the change: fall through and show what is really saved
    }
    return loadInventory();
  });
  queue = run.catch(() => undefined);
  return run;
}

// Checks the stock of every line and, only if everything is available, deducts it (all or nothing).
// Runs in the database as ONE transaction: it rolls back by itself if any line fails.
export async function purchaseItems(
  lines: StockLine[]
): Promise<{ ok: boolean; message?: string; inventory: InventoryItem[] }> {
  const { error } = await supabase.rpc('purchase_stock', {
    p_lines: lines.map((l) => ({ app_id: l.productId, size: l.size, quantity: l.quantity })),
  });
  const inventory = await loadInventory();
  return error ? { ok: false, message: error.message, inventory } : { ok: true, inventory };
}

// Puts pieces back into stock (used when an order is cancelled)
export async function restockItems(lines: StockLine[]): Promise<InventoryItem[]> {
  await supabase.rpc('restock_lines', {
    p_lines: lines.map((l) => ({ app_id: l.productId, size: l.size, quantity: l.quantity })),
  });
  return loadInventory();
}