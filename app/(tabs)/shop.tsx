import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { logActivity } from '../../components/shop/activityStore';
import { useCart } from '../../components/shop/cartStore';
import { cartIdOf, InventoryItem, loadInventory, parseCartId, priceFor, PRODUCT_CATEGORIES, ProductCategory, stockTotal } from '../../components/shop/inventoryStore';
import ProductCard from '../../components/shop/ProductCard';
import { getSessionCustomer, PublicCustomer, subscribeToChanges } from '../../components/shop/shopStore';

const Colors = {
  primary: '#5d3a1a',
  secondary: '#8b5e34',
  background: '#F8F5F2',
  cream: '#F3E9E0',
  white: '#FFFFFF',
  black: '#000000',
  border: '#E3D2C3',
  muted: '#8E8E93',
  success: '#2E9E6B',
};

type ShopFilter = 'ALL' | ProductCategory;

const capitalize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const categoryEmoji = (c: ProductCategory) =>
  c === 'BEDSHEETS' ? '🛏️' : c === 'PILLOWCASES' ? '☁️' : c === 'COMFORTERS' ? '🧥' : '🧣';

export default function ShopScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ filter?: string }>();

  // The selected category comes from the URL, so the side-drawer can open it pre-filtered.
  const shopFilter: ShopFilter =
    params.filter && (PRODUCT_CATEGORIES as string[]).includes(params.filter)
      ? (params.filter as ProductCategory)
      : 'ALL';
  const setShopFilter = (f: ShopFilter) => router.setParams({ filter: f });

  const [customer, setCustomer] = useState<PublicCustomer | null>(null);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [cartItems, setCartItems] = useCart();

  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  };

  useFocusEffect(
    useCallback(() => {
      getSessionCustomer().then((c) => setCustomer(c && c.id ? c : null));
    }, [])
  );

  const refreshInventory = useCallback(async () => {
    setInventory(await loadInventory());
    setInventoryLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      refreshInventory();
      return subscribeToChanges(refreshInventory, 3000);
    }, [refreshInventory])
  );

  const cartQtyFor = (productId: string, size: string) =>
    cartItems
      .filter((c) => {
        const p = parseCartId(c.id);
        return p.productId === productId && p.size === size;
      })
      .reduce((t, c) => t + c.quantity, 0);

  const goLogin = (mode: 'login' | 'register') =>
    router.navigate({ pathname: '/', params: { auth: mode } });

  const addProductToCart = (item: InventoryItem, size: string, texture: string, style: string, qty: number): boolean => {
    if (!customer || !customer.id) {
      goLogin('register');
      return false;
    }
    const remaining = (item.stock[size] || 0) - cartQtyFor(item.id, size);
    if (qty > remaining) {
      showToast(remaining <= 0 ? `You already have all available ${size} pieces in your cart.` : `Only ${remaining} more available in ${size}.`);
      return false;
    }
    const itemId = cartIdOf(item.id, size, texture, style);
    setCartItems((current) => {
      const existing = current.find((i) => i.id === itemId);
      if (existing) return current.map((i) => (i.id === itemId ? { ...i, quantity: i.quantity + qty } : i));
      return [...current, { id: itemId, name: item.name, size, color: `${texture} · ${style}`, price: priceFor(item, size), quantity: qty }];
    });
    showToast(`Added ${qty}x ${item.name} (${size}) to your cart.`);
    logActivity('customer', customer.username, 'Added to cart', `${qty}x ${item.name} · ${size} · ${texture} · ${style}`);
    return true;
  };

  const cartItemCount = cartItems.reduce((total, item) => total + item.quantity, 0);

  const visibleProducts = inventory
    .filter((i) => i.active)
    .filter((i) => shopFilter === 'ALL' || i.category === shopFilter)
    .filter((i) => i.name.toLowerCase().includes(query.trim().toLowerCase()))
    .filter((i) => !inStockOnly || stockTotal(i) > 0);

  const categoryCounts: Record<ProductCategory, number> = { BEDSHEETS: 0, PILLOWCASES: 0, COMFORTERS: 0, BLANKETS: 0 };
  inventory.forEach((i) => {
    if (i.active && stockTotal(i) > 0) categoryCounts[i.category] += 1;
  });

  const clearFilters = () => {
    setShopFilter('ALL');
    setQuery('');
    setInStockOnly(false);
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      {/* Top bar */}
      <View style={styles.navBar}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.navigate('/')}>
          <Text style={styles.backText}>‹ HOME</Text>
        </TouchableOpacity>
        <Text style={styles.navTitle}>SHOP</Text>
        {customer ? (
          <TouchableOpacity style={styles.cartBtn} onPress={() => router.navigate({ pathname: '/', params: { open: 'cart' } })}>
            <Text style={styles.cartText}>🛒 {cartItemCount}</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.loginBtn} onPress={() => goLogin('login')}>
            <Text style={styles.loginBtnText}>LOGIN</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 60 }}>
        <View style={styles.page}>
          <Text style={styles.title}>Shop by Category</Text>
          <Text style={styles.subtitle}>Browse our bedsheets, pillowcases, comforters and blankets.</Text>
          <Text style={styles.liveText}>● Stock updates live</Text>

          {!customer && (
            <View style={styles.accountNotice}>
              <Text style={styles.accountNoticeText}>Create a free account to place orders and track your delivery.</Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <TouchableOpacity style={styles.noticeBtn} onPress={() => goLogin('register')}>
                  <Text style={styles.noticeBtnText}>Sign up</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.noticeBtnOutline} onPress={() => goLogin('login')}>
                  <Text style={styles.noticeBtnOutlineText}>Log in</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Search */}
          <TextInput
            style={styles.search}
            placeholder="Search products..."
            placeholderTextColor="#999"
            value={query}
            onChangeText={setQuery}
          />

          {/* Category tiles */}
          <View style={styles.tileGrid}>
            {(['ALL', ...PRODUCT_CATEGORIES] as ShopFilter[]).map((c) => {
              const active = shopFilter === c;
              const count = c === 'ALL' ? inventory.filter((i) => i.active && stockTotal(i) > 0).length : categoryCounts[c];
              return (
                <TouchableOpacity key={c} style={[styles.tile, active && styles.tileActive]} onPress={() => setShopFilter(c)}>
                  <Text style={styles.tileEmoji}>{c === 'ALL' ? '📦' : categoryEmoji(c)}</Text>
                  <View>
                    <Text style={[styles.tileText, active && styles.tileTextActive]}>{c === 'ALL' ? 'All' : capitalize(c)}</Text>
                    <Text style={[styles.tileCount, active && styles.tileCountActive]}>{count} in stock</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Filter row */}
          <View style={styles.filterRow}>
            <TouchableOpacity
              style={[styles.filterChip, !inStockOnly && styles.stockChip, inStockOnly && styles.stockChipActive]}
              onPress={() => setInStockOnly((v) => !v)}
            >
              <Text style={[styles.filterChipText, inStockOnly && styles.filterChipTextActive]}>
                {inStockOnly ? '✓ In stock only' : 'In stock only'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.clearBtn} onPress={clearFilters}>
              <Text style={styles.clearText}>Clear filter</Text>
            </TouchableOpacity>
            <Text style={styles.resultCount}>{visibleProducts.length} products</Text>
          </View>

          {/* Products */}
          {!inventoryLoaded ? (
            <Text style={styles.shopEmpty}>Loading available stock...</Text>
          ) : visibleProducts.length === 0 ? (
            <Text style={styles.shopEmpty}>No products match your search. Try another category.</Text>
          ) : (
            <View style={styles.productGrid}>
              {visibleProducts.map((item) => (
                <ProductCard key={item.id} item={item} cartQty={cartQtyFor} onAdd={addProductToCart} />
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      {toast && (
        <View style={styles.toast} pointerEvents="none">
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },

  navBar: { backgroundColor: Colors.primary, height: 90, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 36 },
  backBtn: { minWidth: 80 },
  backText: { color: 'white', fontWeight: 'bold', fontSize: 13 },
  navTitle: { color: 'white', fontWeight: 'bold', fontSize: 16, letterSpacing: 1 },
  cartBtn: { minWidth: 80, alignItems: 'flex-end' },
  cartText: { color: 'white', fontWeight: 'bold', fontSize: 13, backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 4, overflow: 'hidden' },
  loginBtn: { backgroundColor: Colors.secondary, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 4 },
  loginBtnText: { color: 'white', fontWeight: 'bold', fontSize: 11 },

  page: { width: '100%', maxWidth: 1200, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 32 },
  title: { fontSize: 28, fontWeight: 'bold', color: Colors.primary, textAlign: 'center' },
  subtitle: { fontSize: 13, color: '#666', textAlign: 'center', marginTop: 6, lineHeight: 19 },
  liveText: { fontSize: 11, color: Colors.success, fontWeight: 'bold', textAlign: 'center', marginTop: 4, marginBottom: 20 },

  accountNotice: { backgroundColor: Colors.cream, borderRadius: 12, padding: 14, marginBottom: 18, borderWidth: 1, borderColor: Colors.border },
  accountNoticeText: { color: Colors.primary, fontSize: 13, fontWeight: '600' },
  noticeBtn: { backgroundColor: Colors.primary, paddingVertical: 9, paddingHorizontal: 20, borderRadius: 8 },
  noticeBtnText: { color: Colors.white, fontWeight: 'bold', fontSize: 12 },
  noticeBtnOutline: { borderWidth: 1, borderColor: Colors.primary, paddingVertical: 9, paddingHorizontal: 20, borderRadius: 8 },
  noticeBtnOutlineText: { color: Colors.primary, fontWeight: 'bold', fontSize: 12 },

  search: { backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border, borderRadius: 24, paddingHorizontal: 18, height: 46, fontSize: 14, color: Colors.black, marginBottom: 18 },

  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 18 },
  tile: { flexGrow: 1, flexBasis: 150, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14 },
  tileActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tileEmoji: { fontSize: 22 },
  tileText: { fontSize: 14, fontWeight: 'bold', color: Colors.primary },
  tileTextActive: { color: Colors.white },
  tileCount: { fontSize: 11, color: Colors.muted, marginTop: 1 },
  tileCountActive: { color: '#E9D9C9' },

  filterRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 20, flexWrap: 'wrap' },
  filterChip: { backgroundColor: Colors.white, borderWidth: 1, borderColor: Colors.border, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20 },
  filterChipText: { fontSize: 13, fontWeight: '600', color: Colors.secondary },
  filterChipTextActive: { color: Colors.white },
  stockChip: { borderStyle: 'dashed' },
  stockChipActive: { backgroundColor: Colors.success, borderColor: Colors.success, borderStyle: 'solid' },
  clearBtn: { paddingHorizontal: 10, paddingVertical: 9 },
  clearText: { fontSize: 13, color: Colors.muted },
  resultCount: { marginLeft: 'auto', fontSize: 13, color: Colors.muted },

  shopEmpty: { textAlign: 'center', color: Colors.muted, paddingVertical: 40, fontSize: 14 },
  productGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, justifyContent: 'center' },

  toast: { position: 'absolute', top: 100, alignSelf: 'center', backgroundColor: '#212529', paddingVertical: 10, paddingHorizontal: 18, borderRadius: 24, maxWidth: '88%', zIndex: 999, elevation: 10 },
  toastText: { color: Colors.white, fontSize: 13, fontWeight: '600', textAlign: 'center' },
});