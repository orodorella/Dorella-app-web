import { describe, it, expect } from 'vitest';
import { applyAvailability } from '@/context/CartProvider';

const item = (id: string, cantidad: number, stock = 10) => ({ product: { id, nombre: `P-${id}`, precio: 1000, stock }, cantidad });

describe('revalidación del carrito guardado', () => {
  it('quita lo oculto y lo agotado, recorta cantidades y avisa', () => {
    const { items, changes } = applyAvailability(
      [item('a', 2), item('b', 1), item('c', 5), item('d', 1)],
      [
        { id: 'a', activo: true, disponible: 10 },
        { id: 'b', activo: false, disponible: 0 },
        { id: 'c', activo: true, disponible: 3 },
        { id: 'd', activo: true, disponible: 0 },
      ],
    );
    expect(items.map((i) => [i.product.id, i.cantidad, i.product.stock])).toEqual([['a', 2, 10], ['c', 3, 3]]);
    expect(changes.map((c) => c.tipo)).toEqual(['retirado', 'ajustado', 'agotado']);
  });

  it('sin datos de un producto lo deja igual (el servidor valida al crear el pedido)', () => {
    const { items, changes } = applyAvailability([item('a', 2)], []);
    expect(items).toHaveLength(1);
    expect(changes).toHaveLength(0);
  });
});
