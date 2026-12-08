import { BlogError } from './blog.service.js';

/**
 * Programación de publicaciones. Zona horaria del negocio: America/Bogota (UTC−5 todo el año, Colombia no usa horario de verano).
 * Se acepta (a) un instante ISO con «Z» u offset explícito, o (b) una fecha-hora «local» sin offset (p. ej. del selector
 * del panel), que se interpreta SIEMPRE como hora de Colombia, no la del servidor ni la del navegador.
 */
export const BOGOTA_OFFSET = '-05:00';
export const MIN_LEAD_MS = 2 * 60_000; // no tiene sentido programar «ya»: para eso está Publicar
export const MAX_LEAD_MS = 365 * 24 * 3_600_000;

const WITH_OFFSET = /(Z|[+-]\d{2}:\d{2})$/i;
const LOCAL = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/;

export function parseScheduleInput(raw: string, now = new Date()): Date {
  const s = raw.trim();
  let iso: string;
  if (WITH_OFFSET.test(s)) iso = s;
  else if (LOCAL.test(s)) iso = `${s.replace(' ', 'T')}${s.length === 16 ? ':00' : ''}${BOGOTA_OFFSET}`;
  else throw new BlogError('VALIDATION_ERROR', 'Fecha de programación inválida. Usa el formato AAAA-MM-DDTHH:mm (hora de Colombia)');
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new BlogError('VALIDATION_ERROR', 'Fecha de programación inválida');
  const lead = d.getTime() - now.getTime();
  if (lead < MIN_LEAD_MS) throw new BlogError('VALIDATION_ERROR', 'La fecha de programación debe ser al menos 2 minutos en el futuro (hora de Colombia)');
  if (lead > MAX_LEAD_MS) throw new BlogError('VALIDATION_ERROR', 'No se puede programar con más de un año de anticipación');
  return d;
}

export const isScheduled = (a: { estado: string; publishedAt: Date | null }, now = new Date()) =>
  a.estado === 'publicado' && a.publishedAt !== null && a.publishedAt.getTime() > now.getTime();
