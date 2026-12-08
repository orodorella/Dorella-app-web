import { describe, expect, it } from 'vitest';
import { BlogError } from '../services/blog.service.js';
import { isScheduled, parseScheduleInput } from '../services/blog-schedule.js';

const NOW = new Date('2030-06-01T12:00:00.000Z');

describe('programación de publicaciones: parseo y zona horaria de Colombia', () => {
  it('una fecha-hora sin offset se interpreta SIEMPRE como hora de Colombia (UTC−5)', () => {
    expect(parseScheduleInput('2030-06-02T08:30', NOW).toISOString()).toBe('2030-06-02T13:30:00.000Z');
    expect(parseScheduleInput('2030-06-02 08:30', NOW).toISOString()).toBe('2030-06-02T13:30:00.000Z');
    expect(parseScheduleInput('2030-06-02T08:30:15', NOW).toISOString()).toBe('2030-06-02T13:30:15.000Z');
    // Medianoche de Colombia = 05:00 UTC; las 19:00 de Colombia ya son el día siguiente en UTC.
    expect(parseScheduleInput('2030-06-02T00:00', NOW).toISOString()).toBe('2030-06-02T05:00:00.000Z');
    expect(parseScheduleInput('2030-06-02T19:00', NOW).toISOString()).toBe('2030-06-03T00:00:00.000Z');
  });

  it('respeta un offset explícito o «Z» (no lo reinterpreta)', () => {
    expect(parseScheduleInput('2030-06-02T13:30:00Z', NOW).toISOString()).toBe('2030-06-02T13:30:00.000Z');
    expect(parseScheduleInput('2030-06-02T08:30:00-05:00', NOW).toISOString()).toBe('2030-06-02T13:30:00.000Z');
    expect(parseScheduleInput('2030-06-02T15:30:00+02:00', NOW).toISOString()).toBe('2030-06-02T13:30:00.000Z');
  });

  it('rechaza pasado, «ahora», más de un año y formatos inválidos', () => {
    for (const bad of ['2030-06-01T07:00', '2030-06-01T07:01', '2029-01-01T10:00', '2031-06-02T08:00', 'mañana', '2030-13-40T10:00', '', '2030-06-02', '2030-06-02T08:30:00 America/Bogota']) {
      expect(() => parseScheduleInput(bad, NOW), bad).toThrow(BlogError);
    }
    // Borde: con menos de 2 minutos de anticipación se rechaza; con 3 se acepta.
    expect(() => parseScheduleInput('2030-06-01T07:01:30', NOW)).toThrow();
    expect(parseScheduleInput('2030-06-01T07:03', NOW).toISOString()).toBe('2030-06-01T12:03:00.000Z');
  });

  it('isScheduled: solo «publicado» con fecha futura', () => {
    const future = new Date(NOW.getTime() + 60_000), past = new Date(NOW.getTime() - 60_000);
    expect(isScheduled({ estado: 'publicado', publishedAt: future }, NOW)).toBe(true);
    expect(isScheduled({ estado: 'publicado', publishedAt: past }, NOW)).toBe(false);
    expect(isScheduled({ estado: 'publicado', publishedAt: null }, NOW)).toBe(false);
    for (const estado of ['borrador', 'en_revision', 'aprobado', 'rechazado', 'despublicado']) expect(isScheduled({ estado, publishedAt: future }, NOW)).toBe(false);
  });
});
