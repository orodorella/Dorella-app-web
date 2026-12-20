'use client';

import { AlertTriangle, X } from 'lucide-react';
import { useCart } from '@/context/CartProvider';

/** Aviso cuando el carrito guardado tenía productos que se agotaron, se ocultaron o tienen menos unidades. */
export default function CartAvailabilityNotice() {
  const { availabilityChanges, dismissAvailabilityChanges } = useCart();
  if (availabilityChanges.length === 0) return null;
  return (
    <div role="status" data-testid="cart-availability-notice" className="mb-6 flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-left text-sm text-amber-900">
      <AlertTriangle size={18} className="mt-0.5 shrink-0" />
      <div className="flex-1">
        <p className="font-medium">Actualizamos tu carrito con la disponibilidad actual:</p>
        <ul className="mt-1 list-disc pl-5">
          {availabilityChanges.map((c) => (
            <li key={`${c.nombre}-${c.tipo}`}>
              {c.nombre}: {c.tipo === 'ajustado' ? `solo quedan ${c.disponible}, ajustamos la cantidad` : c.tipo === 'agotado' ? 'se agotó y lo quitamos' : 'ya no está disponible y lo quitamos'}
            </li>
          ))}
        </ul>
      </div>
      <button type="button" onClick={dismissAvailabilityChanges} aria-label="Cerrar aviso" className="h-fit cursor-pointer rounded p-1 hover:bg-amber-100"><X size={14} /></button>
    </div>
  );
}
