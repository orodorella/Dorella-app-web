import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

const SRC = 'https://abc.supabase.co/storage/v1/object/public/p/a.jpg';
const load = async (env: Record<string, string>) => {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return (await import('../src/components/catalogos/tienda/TiendaImg')).default;
};
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('TiendaImg: fotos redimensionadas con retorno al original', () => {
  it('en producción pide la foto de Supabase redimensionada por Cloudflare', async () => {
    const Img = await load({ NEXT_PUBLIC_SITE_URL: 'https://dorellajoyeria.com' });
    const { container } = render(<Img src={SRC} alt="x" widths={[240, 480]} sizes="50vw" />);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('/cdn-cgi/image/');
    expect(img.getAttribute('srcset')).toContain('480w');
  });
  it('si la transformación falla (cuota, función desactivada), vuelve a la foto original', async () => {
    const Img = await load({ NEXT_PUBLIC_SITE_URL: 'https://dorellajoyeria.com' });
    const { container } = render(<Img src={SRC} alt="x" widths={[240, 480]} sizes="50vw" />);
    const img = container.querySelector('img')!;
    fireEvent.error(img);
    expect(img.getAttribute('src')).toBe(SRC);
    expect(img.hasAttribute('srcset')).toBe(false);
  });
  it('fuera de producción y para imágenes que no son de Supabase no se transforma nada', async () => {
    const Img = await load({ NEXT_PUBLIC_SITE_URL: 'https://staging.example.com' });
    const a = render(<Img src={SRC} alt="x" widths={[240]} sizes="1vw" />).container.querySelector('img')!;
    expect(a.getAttribute('src')).toBe(SRC);
    cleanup();
    const Prod = await load({ NEXT_PUBLIC_SITE_URL: 'https://dorellajoyeria.com' });
    const b = render(<Prod src="https://otro.com/x.jpg" alt="x" widths={[240]} sizes="1vw" />).container.querySelector('img')!;
    expect(b.getAttribute('src')).toBe('https://otro.com/x.jpg');
  });
});
