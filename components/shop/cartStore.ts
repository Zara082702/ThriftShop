import { useEffect, useState } from 'react';
import type { CartItem } from './types';

// Shared cart so the landing page and the Shop page see the same items.
let cart: CartItem[] = [];
const listeners = new Set<() => void>();

type CartUpdate = CartItem[] | ((current: CartItem[]) => CartItem[]);

export function setCart(next: CartUpdate) {
  cart = typeof next === 'function' ? next(cart) : next;
  listeners.forEach((l) => l());
}

export function useCart(): [CartItem[], (next: CartUpdate) => void] {
  const [, force] = useState(0);
  useEffect(() => {
    const listener = () => force((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return [cart, setCart];
}