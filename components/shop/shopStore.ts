import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../../lib/supabase';
import { logActivity, logStaffActivity } from './activityStore';
import { InventoryItem, loadInventory, ProductCategory } from './inventoryStore';

export const peso = (n: number) => '₱' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const formatDate = (iso: string) => {
  const d = new Date(iso);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
};
export const formatTime = (iso: string) => {
  const d = new Date(iso);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h >= 12 ? 'PM' : 'AM'}`;
};
export const formatDateTime = (iso: string) => `${formatDate(iso)}, ${formatTime(iso)}`;

// ---------- types ----------
export interface CustomerAccount {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  phone: string;
  createdAt: string;
  salt: string;
  passwordHash: string;
}
// What the admin and the screens get to see: never the password data.
export type PublicCustomer = Omit<CustomerAccount, 'salt' | 'passwordHash'>;

export type PaymentMethod = 'Cash on Delivery' | 'GCash' | 'Maya' | 'Credit / Debit Card' | 'Bank Transfer';

export const PAYMENT_METHODS: { method: PaymentMethod; emoji: string; hint: string }[] = [
  { method: 'Cash on Delivery', emoji: '💵', hint: 'Pay in cash when your order arrives' },
  { method: 'GCash', emoji: '📱', hint: 'Scan our GCash QR code to pay' },
  { method: 'Maya', emoji: '💜', hint: 'Our staff will message you the Maya details in chat' },
  { method: 'Credit / Debit Card', emoji: '💳', hint: 'Our staff will send you a secure payment link in chat' },
  { method: 'Bank Transfer', emoji: '🏦', hint: 'Send your payment to our bank account' },
];

export type OrderStatus = 'Order placed' | 'Packed' | 'Out for delivery' | 'Delivered' | 'Cancelled';
export const ORDER_STEPS: OrderStatus[] = ['Order placed', 'Packed', 'Out for delivery', 'Delivered'];

export interface OrderLine {
  productId: string;
  name: string;
  category: ProductCategory;
  size: string;
  texture: string;
  style: string;
  price: number;
  quantity: number;
  color?: string; // only on orders made before textures and styles existed
}

export interface OnlineOrder {
  id: string; // receipt / transaction number, e.g. BT-20261011-0001
  customerId: string;
  customerName: string;
  username: string;
  email: string;
  phone: string;
  address: string;
  items: OrderLine[];
  total: number;
  payment: PaymentMethod;
  paid: boolean;
  paymentRef?: string; // reference number the customer typed after paying
  status: OrderStatus;
  placedAt: string;
  etaFrom: string; // earliest expected delivery
  etaTo: string; // latest expected delivery
  history: { status: OrderStatus; at: string }[];
}

// ---------- storage helpers ----------
// Accounts and orders now live in Supabase. Only the "who is logged in" id stays on the phone.
const SESSION_KEY = 'bt_current_customer';

// ---------- password hashing (SHA-256 with a random salt, no extra package needed) ----------
const K: number[] = [];
const H0: number[] = [];
(() => {
  let n = 2;
  let count = 0;
  while (count < 64) {
    let isPrime = true;
    for (let i = 2; i * i <= n; i++) {
      if (n % i === 0) {
        isPrime = false;
        break;
      }
    }
    if (isPrime) {
      if (count < 8) H0[count] = (Math.pow(n, 1 / 2) % 1) * 4294967296 | 0;
      K[count] = (Math.pow(n, 1 / 3) % 1) * 4294967296 | 0;
      count++;
    }
    n++;
  }
})();

function utf8Bytes(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

const rotr = (v: number, a: number) => (v >>> a) | (v << (32 - a));

export function sha256(message: string): string {
  const bytes = utf8Bytes(message);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 4294967296);
  const lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
  bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

  const h = H0.slice();
  const w: number[] = new Array(64).fill(0);
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + b) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
    h[5] = (h[5] + f) | 0;
    h[6] = (h[6] + g) | 0;
    h[7] = (h[7] + hh) | 0;
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

// ---------- customer accounts (Supabase: customer table, app_register / app_login functions) ----------
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE_PATTERN = /^\+?[0-9][0-9\s-]{8,14}$/;
export const USERNAME_PATTERN = /^[A-Za-z0-9_.]{3,20}$/;

export interface RegistrationInput {
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  phone: string;
  password: string;
}
export type AuthResult = { ok: true; customer: PublicCustomer } | { ok: false; error: string };
const fail = (error: string): AuthResult => ({ ok: false, error });

const CUSTOMER_COLUMNS = 'customer_id, username, first_name, last_name, email, phone, created_at';
const rowToCustomer = (r: any): PublicCustomer => ({
  id: String(r.customer_id),
  firstName: r.first_name,
  lastName: r.last_name,
  username: r.username,
  email: r.email,
  phone: r.phone ?? '',
  createdAt: r.created_at,
});

export async function loadCustomers(): Promise<PublicCustomer[]> {
  const { data, error } = await supabase.from('customer').select(CUSTOMER_COLUMNS).order('created_at', { ascending: false });
  if (error) return [];
  return ((data ?? []) as any[]).map(rowToCustomer);
}

export async function registerCustomer(input: RegistrationInput): Promise<AuthResult> {
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const username = input.username.trim();
  const email = input.email.trim();
  const phone = input.phone.trim();

  if (!firstName || !lastName) return fail('Please enter your first and last name.');
  if (!USERNAME_PATTERN.test(username)) return fail('Username must be 3-20 letters, numbers, _ or .');
  if (!EMAIL_PATTERN.test(email)) return fail('Please enter a valid email address.');
  if (email.toLowerCase().endsWith('@bakerthriftshop.com')) return fail('That email domain is reserved for staff. Please use your personal email.');
  if (!PHONE_PATTERN.test(phone)) return fail('Please enter a valid phone number.');
  if (input.password.length < 8) return fail('Password must be at least 8 characters.');

  const { data, error } = await supabase.rpc('app_register', {
    p_username: username,
    p_first_name: firstName,
    p_last_name: lastName,
    p_email: email,
    p_phone: phone,
    p_password: input.password,
  });
  if (error || !data) return fail(error?.message || 'We could not create your account. Please try again.');

  const customer = data as PublicCustomer;
  await AsyncStorage.setItem(SESSION_KEY, customer.id);
  await logActivity('customer', username, 'Registered account', `${firstName} ${lastName} · ${email}`);
  return { ok: true, customer };
}

export async function loginCustomer(identifier: string, password: string): Promise<AuthResult> {
  const id = identifier.trim();
  if (!id || !password) return fail('Enter your username (or email) and password.');

  const { data, error } = await supabase.rpc('app_login', { p_identifier: id, p_password: password });
  if (error || !data) return fail(error?.message || 'Incorrect username or password.');

  const customer = data as PublicCustomer;
  await AsyncStorage.setItem(SESSION_KEY, customer.id);
  await logActivity('customer', customer.username, 'Logged in');
  return { ok: true, customer };
}

export async function getSessionCustomer(): Promise<PublicCustomer | null> {
  try {
    const id = await AsyncStorage.getItem(SESSION_KEY);
    if (!id) return null;
    const { data, error } = await supabase.from('customer').select(CUSTOMER_COLUMNS).eq('customer_id', Number(id)).maybeSingle();
    if (error || !data) return null;
    return rowToCustomer(data);
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  try {
    await AsyncStorage.removeItem(SESSION_KEY);
  } catch {
    // nothing to do
  }
  try {
    // also ends a Google login, so it does not sign the person back in on the next load
    await supabase.auth.signOut();
  } catch {
    // nothing to do
  }
}

// ---------- online orders (Supabase: transactions, purchase_item, payment_method) ----------
const SELECT_ORDERS = `
  tx_id, order_no, customer_id, address, tx_date, total_amount, discount_amount, status,
  eta_from, eta_to, status_history,
  customer ( first_name, last_name, username, email, phone ),
  payment_method ( provider, status, reference ),
  purchase_item (
    purchase_id, quantity, price_at_sale, texture, style,
    inventory_stock ( size, product_type ( app_id, product_name, category ( category_name ) ) )
  )
`;

function rowToOrder(t: any): OnlineOrder {
  const pay = (t.payment_method ?? [])[0];
  const c = t.customer;
  const items: OrderLine[] = [...(t.purchase_item ?? [])]
    .sort((a: any, b: any) => a.purchase_id - b.purchase_id)
    .map((l: any) => ({
      productId: l.inventory_stock?.product_type?.app_id ?? '',
      name: l.inventory_stock?.product_type?.product_name ?? 'Removed product',
      category: (l.inventory_stock?.product_type?.category?.category_name ?? 'BEDSHEETS') as ProductCategory,
      size: l.inventory_stock?.size ?? '',
      texture: l.texture ?? '',
      style: l.style ?? '',
      price: Number(l.price_at_sale),
      quantity: l.quantity,
    }));
  return {
    id: t.order_no,
    customerId: String(t.customer_id ?? ''),
    customerName: c ? `${c.first_name} ${c.last_name}` : 'Deleted customer',
    username: c?.username ?? '',
    email: c?.email ?? '',
    phone: c?.phone ?? '',
    address: t.address ?? '',
    items,
    total: Number(t.total_amount),
    payment: (pay?.provider ?? 'Cash on Delivery') as PaymentMethod,
    paid: pay?.status === 'Completed',
    ...(pay?.reference ? { paymentRef: pay.reference } : {}),
    status: t.status as OrderStatus,
    placedAt: t.tx_date,
    etaFrom: t.eta_from,
    etaTo: t.eta_to,
    history: Array.isArray(t.status_history) ? t.status_history : [],
  };
}

export async function loadOrders(): Promise<OnlineOrder[]> {
  const { data, error } = await supabase.from('transactions').select(SELECT_ORDERS).order('tx_date', { ascending: false });
  if (error) return [];
  return ((data ?? []) as any[]).map(rowToOrder);
}

export async function loadOrdersFor(customerId: string): Promise<OnlineOrder[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select(SELECT_ORDERS)
    .eq('customer_id', Number(customerId))
    .order('tx_date', { ascending: false });
  if (error) return [];
  return ((data ?? []) as any[]).map(rowToOrder);
}

async function loadOrderByNo(orderNo: string): Promise<OnlineOrder | null> {
  const { data, error } = await supabase.from('transactions').select(SELECT_ORDERS).eq('order_no', orderNo).maybeSingle();
  if (error || !data) return null;
  return rowToOrder(data);
}

// Calls TRANSACTION place_order in the database: checks stock, deducts it, saves the order and
// the payment together. If anything fails, nothing is saved (ROLLBACK).
export async function placeOrder(params: {
  customer: PublicCustomer;
  address: string;
  payment: PaymentMethod;
  paymentRef?: string;
  lines: { productId: string; size: string; texture: string; style: string; quantity: number }[];
}): Promise<{ ok: boolean; message?: string; order?: OnlineOrder; inventory?: InventoryItem[] }> {
  const address = params.address.trim();
  if (address.length < 10) return { ok: false, message: 'Please enter your complete delivery address.' };
  if (params.lines.length === 0) return { ok: false, message: 'Your cart is empty.' };

  const { data: orderNo, error } = await supabase.rpc('place_order', {
    p_customer_id: Number(params.customer.id),
    p_items: params.lines.map((l) => ({
      app_id: l.productId,
      size: l.size,
      texture: l.texture,
      style: l.style,
      quantity: l.quantity,
    })),
    p_provider: params.payment,
    p_address: address,
    p_reference: (params.paymentRef || '').trim().slice(0, 40) || null,
  });

  const inventory = await loadInventory();
  if (error || !orderNo) return { ok: false, message: error?.message || 'We could not place your order.', inventory };

  const order = await loadOrderByNo(orderNo as string);
  if (!order) return { ok: false, message: 'Your order was saved, but we could not load it. Check My Orders.', inventory };

  await logActivity('customer', params.customer.username, 'Placed order', `${order.id} · ${peso(order.total)} · ${order.payment}`);
  return { ok: true, order, inventory };
}

// Used by the admin: change the delivery status and/or mark the order as paid.
// A cancelled order puts its pieces back into stock (TRANSACTION cancel_order).
export async function updateOrder(id: string, patch: { status?: OrderStatus; paid?: boolean }): Promise<OnlineOrder[]> {
  const target = await loadOrderByNo(id);
  if (!target) return loadOrders();

  const { error } = await supabase.rpc('update_order', {
    p_order_no: id,
    p_status: patch.status ?? null,
    p_paid: typeof patch.paid === 'boolean' ? patch.paid : null,
  });

  const orders = await loadOrders();
  if (error) return orders;

  const after = orders.find((o) => o.id === id);
  if (after) {
    if (after.status !== target.status) await logStaffActivity('Order status', `${id}: ${target.status} → ${after.status}`);
    if (after.paid !== target.paid) await logStaffActivity('Payment status', `${id}: marked ${after.paid ? 'paid' : 'unpaid'}`);
  }
  return orders;
}

// ---------- live updates ----------
// Calls `callback` every few seconds, and right away when another browser tab changes the data.
export function subscribeToChanges(callback: () => void, intervalMs = 3000): () => void {
  const timer = setInterval(callback, intervalMs);
  const w: any = (globalThis as any).window;
  const listening = !!w && typeof w.addEventListener === 'function';
  if (listening) w.addEventListener('storage', callback);
  return () => {
    clearInterval(timer);
    if (listening) w.removeEventListener('storage', callback);
  };
}