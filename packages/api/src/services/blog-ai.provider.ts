import { z } from 'zod';
import { SIMULATED_MARKER, isProduction } from './blog.service.js';
import { AnthropicBlogProvider } from './blog-ai-anthropic.js';

/**
 * Interfaz de proveedor de IA para borradores del blog. Hoy solo existe el SIMULADOR local (sin red, sin costos,
 * sin credenciales) y NO está disponible en producción. El proveedor real (`anthropic`) vive en blog-ai-anthropic.ts; su clave
 * es un secreto del servidor (nunca en la base ni en el frontend). Para añadir otro proveedor: implementar `BlogAiProvider`,
 * registrarlo en PROVIDERS y ampliar el enum `proveedor` de GenerationSettingsSchema. Ver docs/blog-seo-geo.md.
 */
export interface GenerationInput {
  tema: string;
  palabrasClave: string[];
  instrucciones: string | null;
  categoria: string | null;
}

/** Lo que devuelve un proveedor es NO CONFIABLE: se valida y se recorta antes de guardarlo. */
export const GeneratedArticleSchema = z.object({
  titulo: z.string().trim().min(10).max(200),
  resumen: z.string().trim().min(50).max(400),
  contenido: z.string().trim().min(100).max(60_000),
  metaTitulo: z.string().trim().max(70).optional(),
  metaDescripcion: z.string().trim().max(160).optional(),
  faq: z.array(z.object({ pregunta: z.string().trim().min(5).max(200), respuesta: z.string().trim().min(10).max(1000) })).max(10).default([]),
  tokensEstimados: z.number().int().min(0).max(1_000_000).default(0),
});
export type GeneratedArticle = z.infer<typeof GeneratedArticleSchema>;

/** Error con mensaje SEGURO para mostrar en el panel; cualquier otro error se registra solo en el servidor. */
export class ProviderError extends Error {}
/** Error de CONFIGURACIÓN del servidor (clave ausente, credencial rechazada): no es culpa del tema, no lo penaliza. */
export class ProviderConfigError extends ProviderError {}

export interface BlogAiProvider {
  readonly name: string;
  readonly model: string;
  /** Tope total de una generación (el servicio lo aplica además del propio del proveedor). */
  readonly timeoutMs?: number;
  generate(input: GenerationInput): Promise<unknown>;
}

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Determinista y local: sirve para probar todo el flujo (programación, límites, revisión, aprobación) sin costos. */
export class SimulatedBlogProvider implements BlogAiProvider {
  readonly name = 'simulado';
  readonly model = 'simulador-local-v1';
  /** Para pruebas: hace fallar la generación de temas que contengan este texto. */
  static FAIL_TOKEN = '[[fallar]]';

  async generate(input: GenerationInput): Promise<GeneratedArticle> {
    if (input.tema.includes(SimulatedBlogProvider.FAIL_TOKEN)) throw new ProviderError('Fallo simulado del proveedor');
    const tema = titleCase(input.tema.trim());
    const kw = input.palabrasClave.length ? input.palabrasClave : [input.tema.toLowerCase()];
    const contenido = [
      `${SIMULATED_MARKER}: este texto lo produjo el simulador local para probar el flujo editorial. Reemplázalo por contenido real y verificado antes de aprobar.`,
      `## Qué debes saber sobre ${input.tema.toLowerCase()}`,
      `Esta sección debe describir, con información verificada por el equipo de D'orella, los puntos principales de ${input.tema.toLowerCase()}. Palabras clave sugeridas: ${kw.join(', ')}.`,
      '## Cuidados y recomendaciones',
      'Incluye aquí recomendaciones prácticas y comprobables sobre el cuidado de la joyería en oro laminado 18k, sin afirmaciones que no se puedan sustentar.',
      '## Cómo elegir',
      `Explica criterios claros de elección y enlaza a las categorías o productos reales del catálogo${input.categoria ? ` (categoría sugerida: ${input.categoria})` : ''}.`,
      input.instrucciones ? `## Notas editoriales\n${input.instrucciones}` : '',
    ].filter(Boolean).join('\n\n');
    return {
      titulo: `${tema}: guía práctica`,
      resumen: `Borrador sobre ${input.tema.toLowerCase()} para la joyería en oro laminado 18k de D'orella, pendiente de revisión editorial humana.`,
      contenido,
      metaTitulo: `${tema}: guía práctica`.slice(0, 70),
      metaDescripcion: `Guía sobre ${input.tema.toLowerCase()} en joyería de oro laminado 18k.`.slice(0, 160),
      faq: [
        { pregunta: `¿Qué es importante saber sobre ${input.tema.toLowerCase()}?`, respuesta: 'Respuesta pendiente de redactar y verificar por el equipo editorial.' },
        { pregunta: '¿Cómo cuido mis joyas de oro laminado 18k?', respuesta: 'Respuesta pendiente de redactar y verificar por el equipo editorial.' },
      ],
      tokensEstimados: Math.ceil(contenido.length / 4),
    };
  }
}

const PROVIDERS: Record<string, () => BlogAiProvider> = {
  simulado: () => {
    // El simulador produce texto de relleno: solo para pruebas locales. En producción no existe (ni se puede configurar).
    if (isProduction()) throw new ProviderConfigError('El proveedor simulado está deshabilitado en producción: configura el proveedor real');
    return new SimulatedBlogProvider();
  },
  anthropic: () => new AnthropicBlogProvider(),
};

export function getBlogProvider(name: string): BlogAiProvider {
  const make = PROVIDERS[name];
  if (!make) throw new Error(`Proveedor de IA «${name}» no configurado`);
  return make();
}
