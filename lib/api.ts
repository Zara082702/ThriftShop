import { supabase } from './supabase';

export type CartItem = { stock_id: number; quantity: number };
export type PaymentProvider = 'GCash' | 'COD';

// ---------- PRODUCTS (catalog, filters, search) ----------

export async function getCategories() {
  const { data, error } = await supabase
    .from('category')
    .select('category_id, category_name')
    .order('category_id');
  if (error) throw new Error(error.message);
  return data;
}

// Optional filters: category, search text, only items in stock
export async function getProducts(opts?: {
  categoryId?: number;
  search?: string;
  availableOnly?: boolean;
}) {
  let q = supabase
    .from('inventory_stock')
    .select(
      `stock_id, current_quantity, stock_status, price, location_in_shop,
       product_type!inner (
         product_type_id, product_name, description, category_id,
         category ( category_name ),
         variation_details ( texture, style, size )
       )`
    )
    .order('stock_id');

  if (opts?.availableOnly) q = q.eq('stock_status', 'Available');
  if (opts?.categoryId) q = q.eq('product_type.category_id', opts.categoryId);
  if (opts?.search) q = q.ilike('product_type.product_name', `%${opts.search}%`);

  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

// ---------- CUSTOMER ----------

export async function registerCustomer(c: {
  first_name: string;
  last_name: string;
  email: string;
  phone?: string;
  address: string;
}) {
  const { data, error } = await supabase
    .from('customer')
    .insert(c)
    .select('customer_id')
    .single();
  if (error) throw new Error(error.message);
  return data.customer_id as number;
}

export async function getCustomerByEmail(email: string) {
  const { data, error } = await supabase
    .from('customer')
    .select('*')
    .eq('email', email)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// ---------- TRANSACTIONS (all-or-nothing, rolled back on error) ----------

// TRANSACTION 1: checkout. Throws "Item X is sold out..." if stock ran out.
export async function placeOrder(
  customerId: number,
  items: CartItem[],
  provider: PaymentProvider
) {
  const { data, error } = await supabase.rpc('place_order', {
    p_customer_id: customerId,
    p_items: items,
    p_provider: provider,
  });
  if (error) throw new Error(error.message);
  return data as number; // new tx_id
}

// TRANSACTION 2: cancel a Pending order and return the stock
export async function cancelOrder(txId: number) {
  const { error } = await supabase.rpc('cancel_order', { p_tx_id: txId });
  if (error) throw new Error(error.message);
}

// TRANSACTION 3 (admin): restock an item
export async function restockInventory(
  stockId: number,
  addQty: number,
  newPrice?: number
) {
  const { error } = await supabase.rpc('restock_inventory', {
    p_stock_id: stockId,
    p_add_qty: addQty,
    p_new_price: newPrice ?? null,
  });
  if (error) throw new Error(error.message);
}

// ---------- ORDERS / REPORTS ----------

export async function getMyOrders(customerId: number) {
  const { data, error } = await supabase
    .from('transactions')
    .select(
      `tx_id, tx_date, total_amount, discount_amount, status,
       payment_method ( provider, status ),
       purchase_item ( quantity, price_at_sale,
         inventory_stock ( product_type ( product_name ) ) )`
    )
    .eq('customer_id', customerId)
    .order('tx_date', { ascending: false });
  if (error) throw new Error(error.message);
  return data;
}

// Admin: all recent orders (Sales Report screen)
export async function getAllOrders() {
  const { data, error } = await supabase
    .from('transactions')
    .select(
      `tx_id, tx_date, total_amount, discount_amount, status,
       customer ( first_name, last_name ),
       payment_method ( provider, status )`
    )
    .order('tx_date', { ascending: false });
  if (error) throw new Error(error.message);
  return data;
}

// Function 1: show the loyalty discount before checkout
export async function previewDiscount(customerId: number, subtotal: number) {
  const { data, error } = await supabase.rpc('calculate_loyalty_discount', {
    p_customer_id: customerId,
    p_subtotal: subtotal,
  });
  if (error) throw new Error(error.message);
  return data as number;
}

// Function 3: check an item before adding it to the cart
export async function checkStock(stockId: number, qty: number) {
  const { data, error } = await supabase.rpc('check_stock_available', {
    p_stock_id: stockId,
    p_qty: qty,
  });
  if (error) throw new Error(error.message);
  return data as boolean;
}