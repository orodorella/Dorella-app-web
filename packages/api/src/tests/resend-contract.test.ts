import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/env.js', () => ({
  env: { RESEND_API_KEY: 're_clave_falsa_de_prueba', EMAIL_FROM: 'Tienda <no-responder@ejemplo.test>' },
}));
import { env } from '../config/env.js';
import { sendSecurityEmail, sendSecurityEmailSafely } from '../services/security-email.service.js';

// Contrato con la API de Resend SIN usar el servicio real: fetch está reemplazado y no sale ninguna petición.
const mail = {
  to: 'destino@ejemplo.test',
  subject: 'Asunto',
  heading: 'Título',
  paragraphs: ['Hola'],
  action: { label: 'Abrir', url: 'https://tienda.ejemplo.test/x?t=1&y=2' },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('contrato con Resend (simulado)', () => {
  it('envía POST a https://api.resend.com/emails con Bearer, JSON y los campos que Resend exige', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"id":"x"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await sendSecurityEmail(mail);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer re_clave_falsa_de_prueba', 'Content-Type': 'application/json' });
    const body = JSON.parse(init.body as string);
    expect(Object.keys(body).sort()).toEqual(['from', 'html', 'subject', 'text', 'to']);
    expect(body.to).toEqual(['destino@ejemplo.test']);
    expect(body.from).toBe('Tienda <no-responder@ejemplo.test>');
    expect(body.html).toContain('&amp;y=2');
    expect(body.text).toContain('https://tienda.ejemplo.test/x?t=1&y=2');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([401, 403, 422, 429, 500])('un %i del proveedor lanza y la variante segura devuelve false sin romper', async (status) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"message":"x"}', { status })));
    await expect(sendSecurityEmail(mail)).rejects.toThrow(String(status));
    expect(await sendSecurityEmailSafely(mail, 'prueba')).toBe(false);
  });

  it('un error de red o un tiempo agotado no rompe la operación (false)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('timeout', 'TimeoutError')));
    expect(await sendSecurityEmailSafely(mail, 'prueba')).toBe(false);
  });

  it('sin RESEND_API_KEY o sin EMAIL_FROM no intenta enviar', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const e = env as unknown as Record<string, string>;
    const key = e.RESEND_API_KEY;
    e.RESEND_API_KEY = '';
    await expect(sendSecurityEmail(mail)).rejects.toThrow(/RESEND_API_KEY/);
    e.RESEND_API_KEY = key;
    const from = e.EMAIL_FROM;
    e.EMAIL_FROM = '';
    await expect(sendSecurityEmail(mail)).rejects.toThrow(/EMAIL_FROM/);
    e.EMAIL_FROM = from;
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
