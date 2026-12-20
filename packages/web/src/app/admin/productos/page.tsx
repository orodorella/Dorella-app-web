'use client';

import Image from 'next/image';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { request } from '@/hooks/useApi';
import { formatCOP } from '@/lib/api-client';
import { useAuth } from '@/context/AuthProvider';
import { useToast } from '@/context/ToastProvider';
import ImageUploader, { type ImageUploaderHandle } from '@/components/admin/ImageUploader';
import ImportProductsModal from '@/components/admin/ImportProductsModal';
import {
  Package,
  Plus,
  ChevronLeft,
  ChevronRight,
  Loader2,
  X,
  Edit,
  Trash2,
  Eye,
  EyeOff,
  Search,
  RotateCcw,
  Upload,
  Download,
  AlertTriangle,
  PackageX,
} from 'lucide-react';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

type StockStatus = 'sin_existencias' | 'reabastecer' | 'normal';

interface ProductRow {
  id: string;
  sku: string;
  nombre: string;
  precioBase: number | null;
  stock: number;
  stockMinimo: number;
  stockReservado?: number;
  disponible?: number;
  stockStatus: StockStatus;
  isActive: boolean;
  imagenes: string[];
  categoria: { id: string; nombre: string; slug?: string } | null;
  material: string | null;
  referenciaProveedor: string | null;
  proveedor: string | null;
  isFeatured: boolean;
  descripcion: string | null;
}

const STOCK_STATUS_META: Record<StockStatus, { label: string; className: string; icon: typeof AlertTriangle }> = {
  normal: { label: 'Stock normal', className: 'bg-emerald-50 text-emerald-700', icon: Package },
  reabastecer: { label: 'Reabastecer', className: 'bg-amber-50 text-amber-700', icon: AlertTriangle },
  sin_existencias: { label: 'Sin existencias', className: 'bg-red-50 text-red-700', icon: PackageX },
};

interface Category {
  id: string;
  nombre: string;
  slug: string;
}

interface Meta {
  page: number;
  pageSize: number;
  total: number;
  totalPages?: number;
  hasNextPage?: boolean;
}

const PAGE_SIZE = 24;
// Resultados ya vistos se reutilizan este tiempo (navegar entre páginas/volver a un filtro es instantáneo).
const CACHE_TTL_MS = 30_000;

type StockFilter = 'all' | 'normal' | 'reabastecer' | 'sin_existencias';

/** Reservas y disponible bajo el campo de stock, con el atajo "Agotar" (deja 0 disponibles para la venta). */
function StockExtras({ product, onSoldOut }: { product: ProductRow; onSoldOut: (p: ProductRow) => void }) {
  const reservado = product.stockReservado ?? 0;
  const disponible = product.disponible ?? Math.max(0, product.stock - reservado);
  return (
    <div className="mt-1 flex flex-col items-center gap-1 text-[11px] text-stone-500">
      {reservado > 0 ? <span title="Unidades apartadas por pedidos abiertos: no se pueden vender ni bajar del stock hasta que se paguen, cancelen o venzan">{reservado} reservadas · {disponible} disp.</span> : null}
      {disponible > 0 ? (
        <button type="button" onClick={() => onSoldOut(product)} className="cursor-pointer rounded border border-stone-200 px-2 py-0.5 text-[11px] font-medium text-wine hover:bg-wine/5">Agotar</button>
      ) : null}
    </div>
  );
}

export default function AdminProductosPage() {
  const { showToast } = useToast();
  const { user: authUser } = useAuth();
  // Bodega gestiona stock y datos del producto, pero no ve ni cambia precios, ni crea/borra/importa/exporta.
  const canSeePrices = authUser?.role === 'admin';
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [providers, setProviders] = useState<string[]>([]);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  // `loading` = primera carga (sin datos); `fetching` = recarga con datos previos visibles.
  const [fetching, setFetching] = useState(false);
  const cacheRef = useRef(new Map<string, { at: number; value: { rows: ProductRow[]; meta: Meta } }>());
  const abortRef = useRef<AbortController | null>(null);
  const prefetchRef = useRef<AbortController | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [catalogMeta, setCatalogMeta] = useState<Meta | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductRow | null>(null);
  const [formData, setFormData] = useState({
    sku: '',
    nombre: '',
    descripcion: '',
    precioBase: '',
    stock: '0',
    stockMinimo: '0',
    categoryId: '',
    material: '',
    referenciaProveedor: '',
    proveedor: '',
    isFeatured: false,
  });
  const [formImages, setFormImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const imageUploaderRef = useRef<ImageUploaderHandle>(null);
  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);
  const [changingVisibilityId, setChangingVisibilityId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const stockParam = params.get('stock');
    if (stockParam === 'reabastecer' || stockParam === 'sin_existencias' || stockParam === 'normal') {
      setStockFilter(stockParam);
    }
  }, []);

  // Búsqueda con retardo: no se consulta en cada tecla.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const buildQuery = useCallback((targetPage: number) => {
    const q = new URLSearchParams({ page: String(targetPage), pageSize: String(PAGE_SIZE) });
    if (debouncedSearch) q.set('search', debouncedSearch);
    if (categoryFilter) q.set('categoria', categoryFilter);
    if (stockFilter !== 'all') q.set('estado', stockFilter);
    if (providerFilter) q.set('proveedor', providerFilter);
    return q.toString();
  }, [debouncedSearch, categoryFilter, stockFilter, providerFilter]);

  const fetchPage = useCallback(async (query: string, signal: AbortSignal) => {
    const cached = cacheRef.current.get(query);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
    const res = await request('GET', `/api/admin/products?${query}`, undefined, signal);
    if (!res.success) throw new Error(res.error?.message || 'No se pudieron cargar los productos');
    const value = { rows: res.data as ProductRow[], meta: res.meta as Meta };
    cacheRef.current.set(query, { at: Date.now(), value });
    if (cacheRef.current.size > 60) cacheRef.current.delete(cacheRef.current.keys().next().value as string);
    return value;
  }, []);

  /** Recarga la página actual. Con `force` (por defecto) invalida la caché: se usa tras crear/editar/importar/ajustar stock. */
  const loadProducts = useCallback((force = true) => {
    if (force) cacheRef.current.clear();
    abortRef.current?.abort(); // cancela la petición obsoleta
    const controller = new AbortController();
    abortRef.current = controller;
    setFetching(true);

    fetchPage(buildQuery(page), controller.signal)
      .then(({ rows, meta }) => {
        setProducts(rows);
        setCatalogMeta(meta);
        setLoading(false);
        setFetching(false);
        // Precarga de la página siguiente para que "Siguiente" sea inmediato.
        prefetchRef.current?.abort();
        if (meta.hasNextPage) {
          const prefetch = new AbortController();
          prefetchRef.current = prefetch;
          fetchPage(buildQuery(page + 1), prefetch.signal).catch(() => undefined);
        }
      })
      .catch((e: Error) => {
        if (e.name === 'AbortError') return;
        showToast(e.message, 'error');
        setLoading(false);
        setFetching(false);
      });
  }, [buildQuery, fetchPage, page, showToast]);

  useEffect(() => {
    loadProducts(false);
    return () => {
      abortRef.current?.abort();
      prefetchRef.current?.abort();
    };
  }, [loadProducts]);

  // Lista de proveedores desde la base (antes se deducía descargando todo el catálogo).
  useEffect(() => {
    request('GET', '/api/admin/products/providers')
      .then((res) => { if (res.success) setProviders(res.data as string[]); })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    request('GET', '/api/categories')
      .then((res) => {
        if (res.success) {
          setCategories(res.data);
        }
      })
      .catch((e: Error) => showToast(e.message, 'error'));
  }, [showToast]);

  useEffect(() => {
    setPage(1);
  }, [search, stockFilter, categoryFilter, providerFilter]);

  function openCreate() {
    setEditingProduct(null);
    setFormData({
      sku: '',
      nombre: '',
      descripcion: '',
      precioBase: '',
      stock: '0',
      stockMinimo: '0',
      categoryId: categories[0]?.id || '',
      material: '',
      referenciaProveedor: '',
      proveedor: '',
      isFeatured: false,
    });
    setFormImages([]);
    setShowForm(true);
  }

  function openEdit(product: ProductRow) {
    setEditingProduct(product);
    setFormData({
      sku: product.sku,
      nombre: product.nombre,
      descripcion: product.descripcion || '',
      precioBase: String(product.precioBase ?? ''),
      stock: String(product.stock),
      stockMinimo: String(product.stockMinimo ?? 0),
      categoryId: product.categoria?.id || '',
      material: product.material || '',
      referenciaProveedor: product.referenciaProveedor || '',
      proveedor: product.proveedor || '',
      isFeatured: product.isFeatured,
    });
    setFormImages(product.imagenes || []);
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);

    try {
      const data = {
        sku: formData.sku,
        nombre: formData.nombre,
        descripcion: formData.descripcion || undefined,
        ...(canSeePrices ? { precioBase: Number(formData.precioBase) } : {}),
        stock: Number(formData.stock),
        stockMinimo: Number(formData.stockMinimo),
        categoryId: formData.categoryId,
        material: formData.material || undefined,
        referenciaProveedor: formData.referenciaProveedor || undefined,
        proveedor: formData.proveedor || undefined,
        isFeatured: formData.isFeatured,
        imagenes: formImages,
      };

      let productId: string;

      if (editingProduct) {
        const res = await request('PUT', `/api/admin/products/${editingProduct.id}`, data);
        if (!res.success) throw new Error(res.error?.message || 'Error actualizando producto');
        productId = editingProduct.id;
        showToast('Producto actualizado');
      } else {
        const res = await request('POST', '/api/admin/products', data);
        if (!res.success) throw new Error(res.error?.message || 'Error creando producto');
        productId = res.data.id;

        if (imageUploaderRef.current) {
          await imageUploaderRef.current.uploadPendingFiles(productId);
        }

        showToast('Producto creado');
      }

      setShowForm(false);
      loadProducts();
    } catch (e) {
      showToast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleDelete(id: string) {
    setConfirmDeactivateId(id);
  }

  async function confirmDeactivate() {
    if (!confirmDeactivateId) return;

    try {
      const res = await request('DELETE', `/api/admin/products/${confirmDeactivateId}`);
      if (!res.success) throw new Error(res.error?.message || 'No se pudo desactivar el producto');
      showToast('Producto desactivado');
      loadProducts();
    } catch (e) {
      showToast((e as Error).message, 'error');
    } finally {
      setConfirmDeactivateId(null);
    }
  }

  async function handleStockChange(id: string, input: HTMLInputElement, previousStock: number) {
    const stock = Number(input.value);
    if (stock === previousStock) return;
    if (!Number.isInteger(stock) || stock < 0) {
      input.value = String(previousStock);
      showToast('El stock debe ser un número entero mayor o igual a cero', 'error');
      return;
    }
    try {
      const res = await request('PATCH', `/api/admin/products/${id}/stock`, { stock });
      if (!res.success) throw new Error(res.error?.message || 'No se pudo guardar el stock');
      showToast(`Stock guardado: ${res.data.stock} unidades`);
      loadProducts();
    } catch (e) {
      input.value = String(previousStock);
      showToast((e as Error).message, 'error');
    }
  }

  /** Deja 0 disponibles. Si hay unidades reservadas por pedidos abiertos, el stock queda en esa cantidad. */
  async function handleSoldOut(product: ProductRow) {
    if (!window.confirm(`¿Agotar ${product.nombre} (${product.sku})? El stock pasa de ${product.stock} a ${product.stockReservado ?? 0} y deja de venderse.`)) return;
    try {
      const res = await request('POST', `/api/admin/products/${product.id}/agotar`);
      if (!res.success) throw new Error(res.error?.message || 'No se pudo agotar el producto');
      const pedidos = (res.data.pedidos ?? []) as Array<{ orderNumber: string; cantidad: number }>;
      showToast(pedidos.length
        ? `${product.nombre}: 0 disponibles. Quedan ${res.data.stock} reservadas por ${pedidos.map((p) => p.orderNumber).join(', ')}`
        : `${product.nombre}: agotado (stock 0)`);
      loadProducts();
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  }

  async function handleVisibilityChange(product: ProductRow) {
    setChangingVisibilityId(product.id);

    try {
      const res = await request('PATCH', `/api/admin/products/${product.id}/visibility`, {
        isActive: !product.isActive,
      });
      // Antes se mostraba "Producto ocultado" aunque el servidor lo rechazara: el producto seguía a la venta.
      if (!res.success) throw new Error(res.error?.message || 'No se pudo cambiar la visibilidad');
      showToast(product.isActive ? 'Producto ocultado' : 'Producto visible');
      loadProducts();
    } catch (e) {
      showToast((e as Error).message, 'error');
    } finally {
      setChangingVisibilityId(null);
    }
  }

  function clearFilters() {
    setSearch('');
    setStockFilter('all');
    setCategoryFilter('');
    setProviderFilter('');
  }

  async function handleExport() {
    setExporting(true);
    try {
      const qs = categoryFilter ? `?categoria=${encodeURIComponent(categoryFilter)}` : '';
      const res = await fetch(`/api/admin/products/export${qs}`, { credentials: 'include' });
      if (!res.ok) throw new Error('Error exportando productos');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = categoryFilter ? `productos-dorella-${categoryFilter}.xlsx` : 'productos-dorella.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      showToast((e as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  }

  const selectedCategoryForExport = categories.find((category) => category.slug === categoryFilter);
  const hasActiveFilters = search.trim().length > 0 || stockFilter !== 'all' || categoryFilter !== '' || providerFilter !== '';
  // El servidor ya filtra y pagina: aquí solo se muestra lo recibido.
  const renderedProducts = products;
  const totalCount = catalogMeta?.total ?? 0;
  const totalPages = Math.max(1, catalogMeta?.totalPages ?? Math.ceil(totalCount / PAGE_SIZE));
  const pageStart = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const pageEnd = Math.min(page * PAGE_SIZE, totalCount);

  return (
    <div className="min-w-0">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="mb-1 text-3xl text-stone-800" style={{ fontFamily: 'var(--font-display)' }}>
            Productos
          </h1>
          <p className="text-sm text-stone-500">Gestión del catálogo</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSeePrices ? <>
          <button
            onClick={() => setShowImportModal(true)}
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-stone-200 px-4 py-2.5 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-50"
          >
            <Upload size={15} />
            Importar Excel
          </button>
          <button
            onClick={handleExport}
            disabled={exporting}
            title={categoryFilter ? `Exporta solo "${selectedCategoryForExport?.nombre ?? categoryFilter}"` : 'Exporta todos los productos'}
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-stone-200 px-4 py-2.5 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-50 disabled:cursor-not-allowed disabled:cursor-not-allowed disabled:opacity-40"
          >
            {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
            {categoryFilter ? `Exportar "${selectedCategoryForExport?.nombre ?? categoryFilter}"` : 'Exportar Excel'}
          </button>
          <button
            onClick={openCreate}
            className="flex cursor-pointer items-center gap-2 rounded-lg bg-wine px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-wine-light"
          >
            <Plus size={16} />
            Nuevo Producto
          </button>
          </> : null}
        </div>
      </div>

      <div className="mb-6 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
          <label className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nombre, referencia o categoría"
              className="w-full rounded-xl border border-stone-200 bg-white py-3 pl-10 pr-4 text-sm text-stone-700 outline-none transition-colors placeholder:text-stone-400 focus:border-wine/30"
            />
          </label>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="min-w-[220px] rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-700 outline-none transition-colors focus:border-wine/30"
          >
            <option value="">Todas las categorías</option>
            {categories.map((category) => (
              <option key={category.id} value={category.slug}>
                {category.nombre}
              </option>
            ))}
          </select>

          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            aria-label="Filtrar por proveedor"
            className="min-w-[180px] rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-700 outline-none transition-colors focus:border-wine/30"
          >
            <option value="">Todos los proveedores</option>
            {providers.map((provider) => <option key={provider} value={provider}>{provider}</option>)}
          </select>

          <select
            value={stockFilter}
            onChange={(e) => setStockFilter(e.target.value as StockFilter)}
            className="min-w-[180px] rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-700 outline-none transition-colors focus:border-wine/30"
          >
            <option value="all">Todos</option>
            <option value="normal">Stock normal</option>
            <option value="reabastecer">Reabastecer</option>
            <option value="sin_existencias">Sin existencias</option>
          </select>

          <button
            type="button"
            onClick={clearFilters}
            disabled={!hasActiveFilters}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-200 px-4 py-3 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-50 disabled:cursor-not-allowed disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw size={14} />
            Limpiar filtros
          </button>
        </div>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-stone-500">
            {hasActiveFilters
              ? `Mostrando ${pageStart}-${pageEnd} de ${totalCount} productos filtrados`
              : `Mostrando ${pageStart}-${pageEnd} de ${totalCount} productos`}
          </p>
          {hasActiveFilters ? <p className="text-xs text-wine/80">Filtros activos</p> : null}
        </div>
      </div>

      <div aria-busy={fetching} className={`overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm transition-opacity ${fetching && !loading ? 'opacity-60' : ''}`}>
        {loading ? (
          <div className="py-16 text-center">
            <Loader2 size={28} className="mx-auto animate-spin text-wine" />
          </div>
        ) : renderedProducts.length === 0 ? (
          <div className="py-16 text-center text-stone-500">
            <Package size={40} className="mx-auto mb-3 text-stone-200" />
            <p className="text-base text-stone-600">No encontramos productos con esos filtros.</p>
            <button
              type="button"
              onClick={clearFilters}
              className="mt-4 inline-flex items-center gap-2 rounded-full border border-stone-200 px-4 py-2 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-50"
            >
              <RotateCcw size={14} />
              Limpiar filtros
            </button>
          </div>
        ) : (
          <>
            <div className="space-y-4 p-4 xl:hidden">
              {renderedProducts.map((product) => {
                const stockMeta = STOCK_STATUS_META[product.stockStatus] ?? STOCK_STATUS_META.normal;
                const StatusIcon = stockMeta.icon;

                return (
                  <article key={product.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
                    <div className="flex items-start gap-3">
                      {product.imagenes?.[0] ? (
                        <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-lg bg-stone-100">
                          <Image
                            src={product.imagenes[0]}
                            alt=""
                            width={56}
                            height={56}
                            className="h-full w-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-lg bg-stone-100 text-xs text-stone-500">
                          {product.sku}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <h2 className="text-sm font-semibold text-stone-800">{product.nombre}</h2>
                        <p className="mt-1 font-mono text-xs text-stone-500">{product.sku}</p>
                        <p className="mt-1 text-xs text-stone-500">Ref. proveedor: <span className="font-mono">{product.referenciaProveedor || '—'}</span></p>
                        <p className="mt-1 text-sm text-stone-500">{product.categoria?.nombre || '—'}</p>
                      </div>

                      <button
                        onClick={() => handleVisibilityChange(product)}
                        disabled={changingVisibilityId === product.id || !canSeePrices}
                        title={product.isActive ? 'Ocultar de la tienda' : 'Mostrar en la tienda'}
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-500 disabled:opacity-70 ${
                          product.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                        }`}
                      >
                        {changingVisibilityId === product.id ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : product.isActive ? (
                          <Eye size={12} />
                        ) : (
                          <EyeOff size={12} />
                        )}
                        {product.isActive ? 'Visible' : 'Oculto'}
                      </button>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <div>
                        <span className="block text-xs uppercase tracking-wider text-stone-500">Precio base</span>
                        <span className="mt-1 block text-sm font-medium text-stone-700">{product.precioBase === null ? '—' : formatCOP(product.precioBase)}</span>
                      </div>
                      <div>
                        <span className="block text-xs uppercase tracking-wider text-stone-500">Stock</span>
                        <input
                          type="number"
                          min="0"
                          key={`${product.id}-${product.stock}`}
                          defaultValue={product.stock}
                          onBlur={(e) => void handleStockChange(product.id, e.currentTarget, product.stock)}
                          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                          className="mt-1 w-24 rounded border border-stone-200 py-1.5 text-center text-sm focus:border-stone-300 focus:outline-none"
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        />
                        <StockExtras product={product} onSoldOut={handleSoldOut} />
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <span
                        title={product.stockStatus === 'reabastecer' ? `Mínimo configurado: ${product.stockMinimo}` : undefined}
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${stockMeta.className}`}
                      >
                        <StatusIcon size={11} />
                        {stockMeta.label}
                      </span>
                      {product.isFeatured ? (
                        <span className="inline-flex rounded-full bg-wine/10 px-2.5 py-1 text-xs font-medium text-wine">
                          Destacado
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-4 flex items-center justify-end gap-2">
                      <button
                        onClick={() => openEdit(product)}
                        className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-3 py-2 text-sm text-wine transition-colors hover:border-wine/20 hover:text-wine-light"
                      >
                        <Edit size={14} />
                        Editar
                      </button>
                      {canSeePrices ? <button
                        onClick={() => handleDelete(product.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-200 px-3 py-2 text-sm text-red-600 transition-colors hover:bg-red-50"
                      >
                        <Trash2 size={14} />
                        Desactivar
                      </button> : null}
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto xl:block">
              <table className="min-w-[1200px] w-full text-sm">
              <thead>
                <tr className="border-b border-stone-100 text-xs uppercase tracking-wider text-stone-500">
                  <th className="px-6 py-3 text-left font-medium">Producto</th>
                  <th className="px-6 py-3 text-left font-medium">SKU</th>
                  <th className="px-6 py-3 text-left font-medium">Ref. proveedor</th>
                  <th className="px-6 py-3 text-left font-medium">Categoría</th>
                  <th className="px-6 py-3 text-right font-medium">Precio Base</th>
                  <th className="px-6 py-3 text-center font-medium">Stock</th>
                  <th className="px-6 py-3 text-center font-medium">Inventario</th>
                  <th className="px-6 py-3 text-center font-medium">Activo</th>
                  <th className="px-6 py-3 text-center font-medium">Acciones</th>
                </tr>
              </thead>

              <tbody>
                {renderedProducts.map((product, index) => (
                  <tr
                    key={product.id}
                    className={`${index % 2 === 0 ? 'bg-white' : 'bg-ivory/50'} transition-colors hover:bg-stone-50`}
                  >
                    <td className="px-6 py-3.5">
                      <div className="flex items-center gap-3">
                        {product.imagenes?.[0] ? (
                          <div className="h-10 w-10 flex-shrink-0 overflow-hidden rounded bg-stone-100">
                            <Image
                              src={product.imagenes[0]}
                              alt=""
                              width={40}
                              height={40}
                              className="object-cover"
                            />
                          </div>
                        ) : (
                          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded bg-stone-100 text-xs text-stone-500">
                            {product.sku}
                          </div>
                        )}
                        <span className="font-medium text-stone-700">{product.nombre}</span>
                      </div>
                    </td>

                    <td className="px-6 py-3.5 font-mono text-xs text-stone-500">{product.sku}</td>
                    <td className="px-6 py-3.5 font-mono text-xs text-stone-500">{product.referenciaProveedor || '—'}</td>
                    <td className="px-6 py-3.5 text-stone-500">{product.categoria?.nombre || '—'}</td>
                    <td
                      className="px-6 py-3.5 text-right font-medium text-stone-700"
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {product.precioBase === null ? '—' : formatCOP(product.precioBase)}
                    </td>
                    <td className="px-6 py-3.5 text-center">
                      <input
                        type="number"
                        min="0"
                        key={`${product.id}-${product.stock}`}
                        defaultValue={product.stock}
                        onBlur={(e) => void handleStockChange(product.id, e.currentTarget, product.stock)}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                        className="w-16 rounded border border-stone-200 py-1 text-center text-sm focus:border-stone-300 focus:outline-none"
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      />
                      <StockExtras product={product} onSoldOut={handleSoldOut} />
                    </td>
                    <td className="px-6 py-3.5 text-center">
                      {(() => {
                        const meta = STOCK_STATUS_META[product.stockStatus] ?? STOCK_STATUS_META.normal;
                        const StatusIcon = meta.icon;
                        return (
                          <span
                            title={product.stockStatus === 'reabastecer' ? `Mínimo configurado: ${product.stockMinimo}` : undefined}
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${meta.className}`}
                          >
                            <StatusIcon size={11} />
                            {meta.label}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-6 py-3.5 text-center">
                      <button
                        onClick={() => handleVisibilityChange(product)}
                        disabled={changingVisibilityId === product.id || !canSeePrices}
                        title={product.isActive ? 'Ocultar de la tienda' : 'Mostrar en la tienda'}
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-500 disabled:opacity-70 ${
                          product.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                        }`}
                      >
                        {changingVisibilityId === product.id ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : product.isActive ? (
                          <Eye size={12} />
                        ) : (
                          <EyeOff size={12} />
                        )}
                        {product.isActive ? 'Visible' : 'Oculto'}
                      </button>
                    </td>
                    <td className="px-6 py-3.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => openEdit(product)}
                          className="cursor-pointer p-1.5 text-stone-500 hover:text-wine"
                        >
                          <Edit size={14} />
                        </button>
                        {canSeePrices ? <button
                          onClick={() => handleDelete(product.id)}
                          className="cursor-pointer p-1.5 text-stone-500 hover:text-red-500"
                        >
                          <Trash2 size={14} />
                        </button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              </table>
            </div>
          </>
        )}

        {totalPages > 1 && (
          <div className="flex flex-col gap-3 border-t border-stone-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p className="text-xs text-stone-500">
              {hasActiveFilters
                ? `${totalCount} productos filtrados`
                : `${totalCount} productos`}
            </p>
            <div className="flex items-center gap-2 self-end sm:self-auto">
              <button
                onClick={() => setPage(Math.max(1, page - 1))}
                disabled={page === 1}
                className="cursor-pointer rounded border border-stone-200 p-2 hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="px-2 text-xs text-stone-500">
                {page} / {totalPages}
              </span>
              <button
                onClick={() => setPage(Math.min(totalPages, page + 1))}
                disabled={page === totalPages}
                className="cursor-pointer rounded border border-stone-200 p-2 hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setShowForm(false)}>
          <div className="absolute inset-0 bg-black/40" />
          <div
            className="relative max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowForm(false)}
              className="absolute right-4 top-4 cursor-pointer text-stone-500 hover:text-stone-600"
            >
              <X size={18} />
            </button>

            <form onSubmit={handleSubmit} className="p-6">
              <h3 className="mb-6 text-xl font-semibold text-stone-800" style={{ fontFamily: 'var(--font-display)' }}>
                {editingProduct ? 'Editar Producto' : 'Nuevo Producto'}
              </h3>

              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">SKU</label>
                    <input
                      required
                      value={formData.sku}
                      onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                      className="w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">Categoría</label>
                    <select
                      required
                      value={formData.categoryId}
                      onChange={(e) => setFormData({ ...formData, categoryId: e.target.value })}
                      className="w-full cursor-pointer rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:outline-none"
                    >
                      <option value="">Seleccionar...</option>
                      {categories.map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.nombre}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">Nombre</label>
                  <input
                    required
                    value={formData.nombre}
                    onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                    className="w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">Descripción</label>
                  <textarea
                    value={formData.descripcion}
                    onChange={(e) => setFormData({ ...formData, descripcion: e.target.value })}
                    rows={3}
                    className="w-full resize-none rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {canSeePrices ? (<div>
                    <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">
                      Precio Base (COP)
                    </label>
                    <input
                      required
                      type="number"
                      min="1"
                      value={formData.precioBase}
                      onChange={(e) => setFormData({ ...formData, precioBase: e.target.value })}
                      className="w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                    />
                  </div>) : null}

                  <div>
                    <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">Stock</label>
                    <input
                      required
                      type="number"
                      min="0"
                      value={formData.stock}
                      onChange={(e) => setFormData({ ...formData, stock: e.target.value })}
                      className="w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">
                    Stock mínimo para reabastecimiento
                  </label>
                  <input
                    required
                    type="number"
                    min="0"
                    step="1"
                    value={formData.stockMinimo}
                    onChange={(e) => setFormData({ ...formData, stockMinimo: e.target.value })}
                    className="w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                  />
                  <p className="mt-1 text-xs text-stone-500">Recibirás una alerta cuando el stock llegue a esta cantidad.</p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">
                      Referencia proveedor
                    </label>
                    <input
                      value={formData.referenciaProveedor}
                      onChange={(e) => setFormData({ ...formData, referenciaProveedor: e.target.value })}
                      className="w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">Proveedor</label>
                    <input
                      value={formData.proveedor}
                      onChange={(e) => setFormData({ ...formData, proveedor: e.target.value })}
                      className="w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs uppercase tracking-wider text-stone-500">Material</label>
                    <input
                      value={formData.material}
                      onChange={(e) => setFormData({ ...formData, material: e.target.value })}
                      className="w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-stone-300 focus:outline-none"
                    />
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={formData.isFeatured}
                    onChange={(e) => setFormData({ ...formData, isFeatured: e.target.checked })}
                    className="rounded"
                  />
                  <span className="text-sm text-stone-600">Producto destacado</span>
                </label>

                <ImageUploader
                  ref={imageUploaderRef}
                  productId={editingProduct?.id}
                  images={formImages}
                  onImagesChange={setFormImages}
                />
              </div>

              <div className="mt-6 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="flex-1 cursor-pointer rounded-lg border border-stone-200 py-2.5 text-sm text-stone-600 transition-colors hover:bg-stone-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-wine py-2.5 text-sm font-semibold text-white transition-colors hover:bg-wine-light disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-500 disabled:opacity-70"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {editingProduct ? 'Guardar' : 'Crear'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmDeactivateId}
        title="Desactivar producto"
        message="¿Desactivar este producto? No será visible para los clientes."
        confirmLabel="Desactivar"
        danger
        onConfirm={confirmDeactivate}
        onCancel={() => setConfirmDeactivateId(null)}
      />

      <ImportProductsModal
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImported={loadProducts}
      />
    </div>
  );
}
