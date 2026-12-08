import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/db.js';
import { recordAudit } from './audit.service.js';
import { BlogError, slugify, isProduction } from './blog.service.js';
import { GeneratedArticleSchema, ProviderConfigError, ProviderError, getBlogProvider, type GenerationInput } from './blog-ai.provider.js';
import { ZodError } from 'zod';
import { GenerationSettingsSchema, TopicSchema, type GenerationSettings } from '../validators/blog.schema.js';
import type { z } from 'zod';

/**
 * Generación de borradores con IA. REGLA: este módulo SOLO crea artículos en estado `borrador` (origen 'ia');
 * no importa ni llama ninguna acción de aprobar/publicar (hay una prueba que lo verifica) y la base rechaza
 * (CHECK) un artículo de IA aprobado/publicado sin aprobador humano.
 *
 * Programación: `runScheduledGeneration()` es idempotente por franja (clave `prog:<franja>:<n>`), serializa
 * con un bloqueo consultivo y respeta límites por ejecución, por día y por mes (cuentan todos los intentos,
 * incluso los fallidos, para acotar el costo con un proveedor de pago).
 */

const SETTINGS_KEY = 'blog.generation';
/** Por defecto APAGADA. En producción el proveedor por defecto es el real: el simulador no existe allí. */
export const DEFAULT_SETTINGS: GenerationSettings = { enabled: false, frecuenciaHoras: 168, maxPorEjecucion: 1, maxPorDia: 2, maxPorMes: 12, proveedor: isProduction() ? 'anthropic' : 'simulado' };

/** Presupuesto mensual de tokens (entrada+salida) del proveedor real; tope adicional a los límites por artículo. */
export const monthlyTokenBudget = () => Math.max(10_000, Math.trunc(Number(process.env.BLOG_AI_MONTHLY_TOKEN_BUDGET) || 400_000));

export async function getGenerationSettings(): Promise<GenerationSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } });
  const parsed = GenerationSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...(row?.value as object | undefined) });
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function saveGenerationSettings(input: unknown, actorId: string): Promise<GenerationSettings> {
  const data = GenerationSettingsSchema.parse(input);
  if (data.proveedor === 'simulado' && isProduction()) throw new BlogError('VALIDATION_ERROR', 'El proveedor simulado no se puede usar en producción');
  await prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: data, updatedBy: actorId }, update: { value: data, updatedBy: actorId } });
  await recordAudit({ actorId, action: 'blog.generation_settings_updated', entityType: 'app_setting', entityId: null, after: data });
  return data;
}

/** Estado del proveedor para el panel: NUNCA incluye la clave, solo si existe. */
export async function getProviderStatus() {
  const month = new Date(Date.now() - 30 * 24 * 3_600_000);
  const used = await prisma.blogGenerationRun.aggregate({ _sum: { tokensEstimados: true }, where: { proveedor: { not: 'simulado' }, startedAt: { gte: month } } });
  return {
    proveedoresDisponibles: isProduction() ? ['anthropic'] : ['anthropic', 'simulado'],
    simuladoPermitido: !isProduction(),
    proveedorRealConfigurado: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
    modelo: process.env.BLOG_AI_MODEL?.trim() || 'claude-opus-5-5',
    maxTokensPorArticulo: Math.min(16000, Math.max(1000, Math.trunc(Number(process.env.BLOG_AI_MAX_OUTPUT_TOKENS) || 12000))),
    presupuestoMensualTokens: monthlyTokenBudget(),
    tokensUsados30Dias: used._sum.tokensEstimados ?? 0,
  };
}

// ------------------------------------------------------------------- temas

export async function listTopics() {
  const rows = await prisma.blogTopic.findMany({ orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }], include: { category: { select: { nombre: true } } } });
  return rows.map((t) => ({ id: t.id, tema: t.tema, palabrasClave: t.palabrasClave, instrucciones: t.instrucciones, categoryId: t.categoryId, categoria: t.category?.nombre ?? null, isActive: t.isActive, ultimaGeneracion: t.ultimaGeneracion?.toISOString() ?? null }));
}

export async function saveTopic(input: z.infer<typeof TopicSchema>, actorId: string, id?: string) {
  if (input.categoryId && !(await prisma.blogCategory.count({ where: { id: input.categoryId } }))) throw new BlogError('VALIDATION_ERROR', 'La categoría no existe');
  const data = { tema: input.tema, palabrasClave: input.palabrasClave, instrucciones: input.instrucciones ?? null, categoryId: input.categoryId ?? null, isActive: input.isActive };
  try {
    const row = id ? await prisma.blogTopic.update({ where: { id }, data }) : await prisma.blogTopic.create({ data: { ...data, createdBy: actorId } });
    return { id: row.id };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new BlogError('NOT_FOUND', 'Tema no encontrado', 404);
    throw err;
  }
}

export async function deleteTopic(id: string) {
  try { await prisma.blogTopic.delete({ where: { id } }); } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new BlogError('NOT_FOUND', 'Tema no encontrado', 404);
    throw err;
  }
  return { id };
}

export async function listRuns(limit = 50) {
  const rows = await prisma.blogGenerationRun.findMany({ orderBy: { startedAt: 'desc' }, take: Math.min(limit, 200), include: { topic: { select: { tema: true } }, article: { select: { id: true, titulo: true, estado: true } } } });
  return rows.map((r) => ({ id: r.id, tipo: r.tipo, estado: r.estado, tema: r.topic?.tema ?? null, articulo: r.article, proveedor: r.proveedor, modelo: r.modelo, tokensEstimados: r.tokensEstimados, error: r.error, motivoOmision: r.motivoOmision, inicio: r.startedAt.toISOString(), fin: r.finishedAt?.toISOString() ?? null }));
}

// -------------------------------------------------------------- ejecución

export interface RunOutcome { runId: string | null; estado: 'completada' | 'fallida' | 'omitida' | 'en_curso'; articleId?: string; motivo?: string; tema?: string }

const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** Una ejecución abandonada (proceso caído) libera su franja a los 15 min; el proveedor tiene un tope de 60 s. */
const STALE_RUN_MS = 15 * 60_000;
export const PROVIDER_TIMEOUT_MS = 60_000; // tope por defecto; el proveedor real declara el suyo (timeoutMs)
const MAX_TOPIC_FAILURES = 3;

function safeError(err: unknown): string {
  if (err instanceof ProviderError) return err.message;
  if (err instanceof ZodError) return 'La respuesta del proveedor no cumple el formato esperado';
  if (err instanceof Error && err.message === 'timeout') return 'El proveedor no respondió a tiempo';
  console.error('[blog] error interno de generación', err); // el detalle queda solo en el servidor
  return 'Error interno al generar el borrador (revisa los registros del servidor)';
}

/** Reserva (con bloqueo + límites + clave única) las ejecuciones que se van a hacer; devuelve las reservadas y las omitidas. */
async function claim(tipo: 'programada' | 'manual', baseKey: string, topics: Array<{ id: string }>, st: GenerationSettings, actorId: string | null, now: Date) {
  return prisma.$transaction(async (tx) => {
    const lock = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext('dorella:blog-generation')) AS ok`;
    if (!lock[0]?.ok) return { claimed: [] as Array<{ runId: string; topicId: string }>, skipped: [{ motivo: 'Otra generación está en curso' }] };
    const claimed: Array<{ runId: string; topicId: string }> = [];
    const skipped: Array<{ motivo: string; topicId?: string }> = [];
    // Ejecuciones huérfanas (proceso caído a mitad): se cierran como fallidas para no perder la franja ni contar como activas.
    await tx.blogGenerationRun.updateMany({ where: { estado: 'en_curso', startedAt: { lt: new Date(now.getTime() - STALE_RUN_MS) } }, data: { estado: 'fallida', error: 'Interrumpida: sin cierre tras 15 minutos', finishedAt: now } });
    const day = new Date(now.getTime() - 24 * 3_600_000);
    const month = new Date(now.getTime() - 30 * 24 * 3_600_000);
    for (const [idx, t] of topics.entries()) {
      // Clave por franja e índice (no por tema): en una franja nunca hay más de `maxPorEjecucion` generaciones.
      const key = `${baseKey}:${idx}`;
      if (await tx.blogGenerationRun.findUnique({ where: { claveEjecucion: key }, select: { id: true } })) { skipped.push({ motivo: 'Ejecución duplicada: esta franja ya se procesó', topicId: t.id }); continue; }
      const [d, m] = await Promise.all([
        tx.blogGenerationRun.count({ where: { estado: { not: 'omitida' }, startedAt: { gte: day } } }),
        tx.blogGenerationRun.count({ where: { estado: { not: 'omitida' }, startedAt: { gte: month } } }),
      ]);
      if (d >= st.maxPorDia) { skipped.push({ motivo: `Límite diario alcanzado (${st.maxPorDia})`, topicId: t.id }); break; }
      if (m >= st.maxPorMes) { skipped.push({ motivo: `Límite mensual alcanzado (${st.maxPorMes})`, topicId: t.id }); break; }
      if (st.proveedor !== 'simulado') {
        const used = await tx.blogGenerationRun.aggregate({ _sum: { tokensEstimados: true }, where: { proveedor: { not: 'simulado' }, startedAt: { gte: month } } });
        if ((used._sum.tokensEstimados ?? 0) >= monthlyTokenBudget()) { skipped.push({ motivo: 'Presupuesto mensual de tokens de IA alcanzado', topicId: t.id }); break; }
      }
      const run = await tx.blogGenerationRun.create({ data: { tipo, estado: 'en_curso', topicId: t.id, proveedor: st.proveedor, claveEjecucion: key, triggeredBy: actorId, startedAt: now }, select: { id: true } });
      claimed.push({ runId: run.id, topicId: t.id });
    }
    return { claimed, skipped };
  });
}

async function produce(runId: string, topicId: string, st: GenerationSettings): Promise<RunOutcome> {
  const topic = await prisma.blogTopic.findUnique({ where: { id: topicId }, include: { category: { select: { nombre: true } } } });
  const fail = async (error: string, penalize = true): Promise<RunOutcome> => {
    await prisma.blogGenerationRun.update({ where: { id: runId }, data: { estado: 'fallida', error: trunc(error, 1000), finishedAt: new Date() } });
    if (topic && penalize) {
      // Un tema que falla rota al final de la cola y se pausa tras varios fallos seguidos (no bloquea a los demás temas).
      const n = topic.fallosSeguidos + 1;
      await prisma.blogTopic.update({ where: { id: topic.id }, data: { ultimoIntento: new Date(), fallosSeguidos: n, ...(n >= MAX_TOPIC_FAILURES ? { isActive: false } : {}) } });
    }
    return { runId, estado: 'fallida', motivo: trunc(error, 200), tema: topic?.tema };
  };
  if (!topic) return fail('El tema ya no existe');
  try {
    const provider = getBlogProvider(st.proveedor);
    const input: GenerationInput = { tema: topic.tema, palabrasClave: topic.palabrasClave, instrucciones: topic.instrucciones, categoria: topic.category?.nombre ?? null };
    let timer: NodeJS.Timeout | undefined;
    const raw = await Promise.race([
      provider.generate(input),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), provider.timeoutMs ?? PROVIDER_TIMEOUT_MS); }),
    ]).finally(() => clearTimeout(timer));
    const out = GeneratedArticleSchema.parse(raw);
    const base = slugify(out.titulo);
    const article = await prisma.$transaction(async (tx) => {
      let slug = base;
      for (let i = 2; await tx.blogArticle.findUnique({ where: { slug }, select: { id: true } }); i++) slug = `${base.slice(0, 110)}-${i}`;
      const a = await tx.blogArticle.create({
        data: {
          slug, titulo: out.titulo, resumen: out.resumen, contenido: out.contenido, metaTitulo: out.metaTitulo ?? null, metaDescripcion: out.metaDescripcion ?? null,
          faq: out.faq, categoryId: topic.categoryId, estado: 'borrador', origen: 'ia', proveedorIa: provider.name, generationRunId: runId, createdBy: null,
        },
        select: { id: true },
      });
      await tx.blogArticleEvent.create({ data: { articleId: a.id, actorId: null, accion: 'generar_ia', deEstado: null, aEstado: 'borrador', nota: `Proveedor ${provider.name} / ${provider.model}` } });
      await tx.blogGenerationRun.update({ where: { id: runId }, data: { estado: 'completada', articleId: a.id, modelo: provider.model, tokensEstimados: out.tokensEstimados, finishedAt: new Date() } });
      await tx.blogTopic.update({ where: { id: topic.id }, data: { ultimaGeneracion: new Date(), ultimoIntento: new Date(), fallosSeguidos: 0 } });
      return a;
    });
    return { runId, estado: 'completada', articleId: article.id, tema: topic.tema };
  } catch (err) {
    return fail(safeError(err), !(err instanceof ProviderConfigError));
  }
}

async function pickTopics(limit: number, topicId?: string, scheduled = false) {
  if (topicId) {
    const t = await prisma.blogTopic.findUnique({ where: { id: topicId }, select: { id: true, isActive: true } });
    if (!t) throw new BlogError('NOT_FOUND', 'Tema no encontrado', 404);
    if (!t.isActive) throw new BlogError('VALIDATION_ERROR', 'El tema está pausado: actívalo para generar');
    return [t];
  }
  // La programada no acumula borradores del mismo tema: se omite el que ya tiene uno pendiente de revisión.
  const pending = scheduled ? { runs: { none: { article: { is: { estado: { in: ['borrador', 'en_revision', 'aprobado'] } } } } } } : {};
  return prisma.blogTopic.findMany({ where: { isActive: true, ...pending }, orderBy: [{ ultimoIntento: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }], take: limit, select: { id: true, isActive: true } });
}

async function execute(tipo: 'programada' | 'manual', baseKey: string, topics: Array<{ id: string }>, st: GenerationSettings, actorId: string | null, now: Date, background = false) {
  const { claimed, skipped } = await claim(tipo, baseKey, topics, st, actorId, now);
  const outcomes: RunOutcome[] = skipped.map((s) => ({ runId: null, estado: 'omitida' as const, motivo: s.motivo }));
  if (skipped.length) console.warn(`[blog] generación ${tipo} omitida: ${skipped.map((s) => s.motivo).join('; ')}`);
  // Las reservas ya están confirmadas: dos ejecuciones simultáneas no pueden generar el mismo tema/franja.
  if (background) {
    // Proveedor real desde el panel: la petición HTTP no espera (un artículo puede tardar más que el límite del proxy);
    // el resultado aparece en «Ejecuciones». Cualquier fallo queda registrado en la propia ejecución.
    for (const c of claimed) {
      outcomes.push({ runId: c.runId, estado: 'en_curso' });
      void produce(c.runId, c.topicId, st).catch((err) => console.error('[blog] generación en segundo plano fallida', err));
    }
    return outcomes;
  }
  for (const c of claimed) outcomes.push(await produce(c.runId, c.topicId, st));
  return outcomes;
}

/** Ejecución programada (la llama el trabajador interno o un cron externo). Respeta `enabled` y la frecuencia. */
export async function runScheduledGeneration(now = new Date()): Promise<RunOutcome[]> {
  const st = await getGenerationSettings();
  if (!st.enabled) return [{ runId: null, estado: 'omitida', motivo: 'La generación programada está deshabilitada' }];
  const slot = Math.floor(now.getTime() / (st.frecuenciaHoras * 3_600_000));
  const topics = await pickTopics(st.maxPorEjecucion, undefined, true);
  if (topics.length === 0) return [{ runId: null, estado: 'omitida', motivo: 'No hay temas activos sin borrador pendiente' }];
  return execute('programada', `prog:${slot}`, topics, st, null, now);
}

/** Ejecución manual desde el panel (no exige `enabled`, pero sí respeta los límites de costo). */
export async function runManualGeneration(actorId: string, opts: { topicId?: string; idempotencyKey?: string } = {}): Promise<RunOutcome[]> {
  const st = await getGenerationSettings();
  const topics = await pickTopics(1, opts.topicId);
  if (topics.length === 0) return [{ runId: null, estado: 'omitida', motivo: 'No hay temas activos configurados' }];
  const outcomes = await execute('manual', `manual:${opts.idempotencyKey ?? randomUUID()}`, topics, st, actorId, new Date(), st.proveedor !== 'simulado');
  await recordAudit({ actorId, action: 'blog.generation_manual', entityType: 'blog_generation_run', entityId: outcomes[0]?.runId ?? null, after: { resultados: outcomes.map((o) => o.estado) } });
  return outcomes;
}

// ------------------------------------------------------------ trabajador

let timer: NodeJS.Timeout | null = null;
let running = false;

/** Activo SOLO con BLOG_GENERATION_WORKER=true. En producción puede reemplazarse por un cron que llame al endpoint interno. */
export function startBlogGenerationWorker(intervalMs = 10 * 60_000): void {
  if (process.env.BLOG_GENERATION_WORKER !== 'true' || timer) return;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await runScheduledGeneration(); } catch (err) { console.error('[blog] ronda de generación fallida', err); } finally { running = false; }
  }, intervalMs);
  timer.unref();
}
