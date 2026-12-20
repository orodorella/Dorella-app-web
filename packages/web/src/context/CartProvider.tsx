'use client';

import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { useAuth } from './AuthProvider';
import { TIERS } from '@/lib/tiers';

const CART_STORAGE_KEY = 'dorella_cart';

export interface CartProduct {
  id: string;
  nombre: string;
  precio: number;
  precioPublico?: number;
  stock: number;
  ref?: string;
  imagen?: string | null;
  material?: string | null;
  categoria?: string;
}

interface CartItem {
  product: CartProduct;
  cantidad: number;
}

interface CartState {
  items: CartItem[];
}

type CartAction =
  | { type: 'ADD_TO_CART'; payload: Array<{ product: CartProduct; cantidad: number }> }
  | { type: 'UPDATE_CANTIDAD'; payload: { productId: string; cantidad: number } }
  | { type: 'REMOVE_FROM_CART'; payload: string }
  | { type: 'CLEAR_CART' }
  | { type: 'HYDRATE'; payload: CartItem[] }
  | { type: 'SYNC_AVAILABILITY'; payload: Array<{ id: string; activo: boolean; disponible: number }> };

/** Qué cambió al revalidar el carrito contra el servidor (para avisarle al cliente). */
export interface CartAvailabilityChange {
  nombre: string;
  tipo: 'retirado' | 'agotado' | 'ajustado';
  disponible: number;
}

/**
 * El carrito vive en el navegador con el stock que había al agregar. Aquí se cruza con la disponibilidad
 * real: lo oculto o agotado sale del carrito y las cantidades se recortan a lo que queda.
 */
export function applyAvailability(items: CartItem[], availability: Array<{ id: string; activo: boolean; disponible: number }>) {
  const byId = new Map(availability.map((a) => [a.id, a]));
  const changes: CartAvailabilityChange[] = [];
  const next: CartItem[] = [];
  for (const item of items) {
    const a = byId.get(item.product.id);
    if (!a) { next.push(item); continue; }
    if (!a.activo) { changes.push({ nombre: item.product.nombre, tipo: 'retirado', disponible: 0 }); continue; }
    if (a.disponible <= 0) { changes.push({ nombre: item.product.nombre, tipo: 'agotado', disponible: 0 }); continue; }
    const cantidad = Math.min(item.cantidad, a.disponible);
    if (cantidad < item.cantidad) changes.push({ nombre: item.product.nombre, tipo: 'ajustado', disponible: a.disponible });
    next.push({ product: { ...item.product, stock: a.disponible }, cantidad });
  }
  return { items: next, changes };
}

function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case 'HYDRATE':
      return { items: action.payload };
    case 'ADD_TO_CART': {
      const next = [...state.items];
      for (const { product, cantidad } of action.payload) {
        if (cantidad <= 0) continue;
        const idx = next.findIndex((i) => i.product.id === product.id);
        if (idx >= 0) {
          next[idx] = { ...next[idx], cantidad: Math.min(next[idx].cantidad + cantidad, product.stock) };
        } else {
          next.push({ product, cantidad: Math.min(cantidad, product.stock) });
        }
      }
      return { items: next };
    }
    case 'UPDATE_CANTIDAD': {
      const { productId, cantidad } = action.payload;
      if (cantidad <= 0) {
        return { items: state.items.filter((i) => i.product.id !== productId) };
      }
      return {
        items: state.items.map((i) =>
          i.product.id === productId ? { ...i, cantidad: Math.min(cantidad, i.product.stock) } : i
        ),
      };
    }
    case 'REMOVE_FROM_CART':
      return { items: state.items.filter((i) => i.product.id !== action.payload) };
    case 'CLEAR_CART':
      return { items: [] };
    case 'SYNC_AVAILABILITY':
      return { items: applyAvailability(state.items, action.payload).items };
    default:
      return state;
  }
}

interface CartContextValue {
  carrito: CartItem[];
  cartDispatch: React.Dispatch<CartAction>;
  addToCart: (items: Array<{ product: CartProduct; cantidad: number }>) => void;
  updateCantidad: (productId: string, cantidad: number) => void;
  removeFromCart: (productId: string) => void;
  clearCart: () => void;
  subtotalPublico: number;
  subtotalTier: number;
  ahorro: number;
  totalItems: number;
  hydrated: boolean;
  /** Productos que se quitaron o ajustaron en la última revalidación (vacío si nada cambió). */
  availabilityChanges: CartAvailabilityChange[];
  dismissAvailabilityChanges: () => void;
  /** Vuelve a consultar la disponibilidad real; devuelve false si algo cambió. */
  revalidateCart: () => Promise<boolean>;
  nextTier: { key: string; label: string; descuento: number; minimo: number; faltan: number } | null;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(cartReducer, { items: [] });
  const [hydrated, setHydrated] = useState(false);
  const { tier } = useAuth();
  const [availabilityChanges, setAvailabilityChanges] = useState<CartAvailabilityChange[]>([]);
  const itemsRef = useRef(state.items);
  itemsRef.current = state.items;

  const revalidateCart = useCallback(async () => {
    const items = itemsRef.current;
    if (items.length === 0) return true;
    try {
      const res = await fetch('/api/products/disponibilidad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ids: items.map((i) => i.product.id) }),
      });
      if (!res.ok) return true; // sin respuesta no se toca el carrito; el servidor igual valida al crear el pedido
      const body = await res.json();
      if (!body?.success || !Array.isArray(body.data)) return true;
      const { changes } = applyAvailability(itemsRef.current, body.data);
      dispatch({ type: 'SYNC_AVAILABILITY', payload: body.data });
      if (changes.length > 0) setAvailabilityChanges(changes);
      return changes.length === 0;
    } catch {
      return true;
    }
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      if (raw) dispatch({ type: 'HYDRATE', payload: JSON.parse(raw) });
    } catch {
      /* corrupted or unavailable storage, start with empty cart */
    }
    setHydrated(true);
  }, []);

  // Al abrir la página y al volver a la pestaña: lo agotado u oculto desde la administración sale del carrito.
  useEffect(() => {
    if (!hydrated) return;
    void revalidateCart();
    const onVisible = () => { if (document.visibilityState === 'visible') void revalidateCart(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [hydrated, revalidateCart]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.items));
    } catch {
      /* storage unavailable (e.g. private mode quota) */
    }
  }, [state.items, hydrated]);

  const addToCart = (items: Array<{ product: CartProduct; cantidad: number }>) =>
    dispatch({ type: 'ADD_TO_CART', payload: items });

  const updateCantidad = (productId: string, cantidad: number) =>
    dispatch({ type: 'UPDATE_CANTIDAD', payload: { productId, cantidad } });

  const removeFromCart = (productId: string) =>
    dispatch({ type: 'REMOVE_FROM_CART', payload: productId });

  const clearCart = () => dispatch({ type: 'CLEAR_CART' });

  const subtotalPublico = state.items.reduce(
    (sum, i) => sum + (i.product.precioPublico || i.product.precio) * i.cantidad, 0
  );
  const subtotalTier = state.items.reduce(
    (sum, i) => sum + (i.product.precio || i.product.precioPublico || 0) * i.cantidad, 0
  );
  const ahorro = subtotalPublico - subtotalTier;
  const totalItems = state.items.reduce((sum, i) => sum + i.cantidad, 0);

  let nextTier: CartContextValue['nextTier'] = null;
  if (tier === 'detal' && subtotalPublico > 0) {
    nextTier = { key: 'mayorista', ...TIERS.mayorista, faltan: Math.max(0, 500000 - subtotalPublico) };
  } else if (tier === 'mayorista') {
    nextTier = { key: 'granmayorista', ...TIERS.granmayorista, faltan: Math.max(0, 5000000 - subtotalTier) };
  }

  return (
    <CartContext.Provider value={{
      carrito: state.items,
      cartDispatch: dispatch,
      addToCart,
      updateCantidad,
      removeFromCart,
      clearCart,
      subtotalPublico,
      subtotalTier,
      ahorro,
      totalItems,
      hydrated,
      availabilityChanges,
      dismissAvailabilityChanges: () => setAvailabilityChanges([]),
      revalidateCart,
      nextTier,
    }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
