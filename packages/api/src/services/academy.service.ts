import { prisma } from '../config/db.js';
import type { Tier } from '@prisma/client';
import { getYouTubeDuration } from './youtube.service.js';

type CourseAccessInput = {
  isActive: boolean;
  baseTier: Tier;
};

// ── Admin: Course CRUD ──────────────────────────────────────────────

export async function listCourses() {
  return prisma.course.findMany({
    orderBy: { order: 'asc' },
    include: { _count: { select: { modules: true, accesses: true } } },
  });
}

export async function getCourse(id: string) {
  return prisma.course.findUnique({
    where: { id },
    include: {
      modules: {
        orderBy: { order: 'asc' },
        include: { videos: { orderBy: { order: 'asc' } } },
      },
      _count: { select: { modules: true, accesses: true } },
    },
  });
}

export async function createCourse(data: {
  title: string;
  slug: string;
  description?: string;
  imageUrl?: string;
  baseTier: Tier;
  unlockPrice?: number;
  isActive?: boolean;
  order?: number;
}) {
  return prisma.course.create({
    data: {
      ...data,
      unlockPrice: data.unlockPrice ?? 0,
      isActive: data.isActive ?? true,
    },
  });
}

export async function updateCourse(
  id: string,
  data: Partial<{
    title: string;
    slug: string;
    description: string | null;
    imageUrl: string | null;
    baseTier: Tier;
    unlockPrice: number;
    isActive: boolean;
    order: number;
  }>
) {
  return prisma.course.update({ where: { id }, data });
}

export async function deleteCourse(id: string) {
  return prisma.course.delete({ where: { id } });
}

// ── Admin: Module CRUD ──────────────────────────────────────────────

export async function createModule(
  courseId: string,
  data: { title: string; description?: string; order?: number }
) {
  return prisma.module.create({ data: { ...data, courseId } });
}

export async function updateModule(
  id: string,
  data: Partial<{ title: string; description: string | null; order: number }>
) {
  return prisma.module.update({ where: { id }, data });
}

export async function deleteModule(id: string) {
  return prisma.module.delete({ where: { id } });
}

// ── Admin: Video CRUD ───────────────────────────────────────────────

export async function createVideo(
  moduleId: string,
  data: {
    title: string;
    description?: string;
    youtubeUrl: string;
    duration?: number;
    isFreePreview?: boolean;
    order?: number;
  }
) {
  let duration = data.duration;
  if (!duration && data.youtubeUrl) {
    duration = await getYouTubeDuration(data.youtubeUrl) ?? undefined;
  }
  return prisma.video.create({ data: { ...data, duration, moduleId } });
}

export async function updateVideo(
  id: string,
  data: Partial<{
    title: string;
    description: string | null;
    youtubeUrl: string;
    duration: number | null;
    isFreePreview: boolean;
    order: number;
  }>
) {
  if (data.youtubeUrl && data.duration === undefined) {
    const fetched = await getYouTubeDuration(data.youtubeUrl);
    if (fetched) data.duration = fetched;
  }
  return prisma.video.update({ where: { id }, data });
}

export async function deleteVideo(id: string) {
  return prisma.video.delete({ where: { id } });
}

// ── Access logic ────────────────────────────────────────────────────

const TIER_ORDER: Record<Tier, number> = {
  detal: 0,
  por_mayor: 1,
  gran_mayor: 2,
};

function resolveCourseTier(baseTier: Tier): Tier {
  return baseTier === 'detal' ? 'por_mayor' : baseTier;
}

export function canAccessCourse(
  userRole: string | undefined,
  userTier: Tier | undefined,
  course: CourseAccessInput
): boolean {
  if (userRole === 'admin') return true;
  if (!course.isActive) return false;
  if (!userTier) return false;
  return TIER_ORDER[userTier] >= TIER_ORDER[resolveCourseTier(course.baseTier)];
}

export function canAccessVideo(
  userTier: Tier,
  courseBaseTier: Tier,
  isFreePreview: boolean,
  hasPurchasedAccess: boolean
): boolean {
  if (TIER_ORDER[userTier] < TIER_ORDER[resolveCourseTier(courseBaseTier)]) return false;
  if (isFreePreview) return true;
  if (hasPurchasedAccess) return true;
  return TIER_ORDER[userTier] >= TIER_ORDER[resolveCourseTier(courseBaseTier)];
}

// ── Public: Course catalog ──────────────────────────────────────────

export async function listPublishedCourses(userRole?: string, userTier?: Tier) {
  const courses = await prisma.course.findMany({
    where: { isActive: true },
    orderBy: { order: 'asc' },
    include: {
      _count: { select: { modules: true, accesses: true } },
    },
  });

  // Count videos per course via modules
  const courseIds = courses.map((c) => c.id);
  const moduleRows = await prisma.module.findMany({
    where: { courseId: { in: courseIds } },
    select: { id: true, courseId: true },
  });

  const moduleIdToCourseId = new Map(moduleRows.map((m) => [m.id, m.courseId]));
  const moduleIds = moduleRows.map((m) => m.id);

  const videoCounts = await prisma.video.groupBy({
    by: ['moduleId'],
    where: { moduleId: { in: moduleIds } },
    _count: true,
    _sum: { duration: true },
  });

  const totalVideosByCourse = new Map<string, number>();
  const totalDurationByCourse = new Map<string, number>();
  for (const vc of videoCounts) {
    const courseId = moduleIdToCourseId.get(vc.moduleId);
    if (courseId) {
      totalVideosByCourse.set(
        courseId,
        (totalVideosByCourse.get(courseId) || 0) + vc._count
      );
      totalDurationByCourse.set(
        courseId,
        (totalDurationByCourse.get(courseId) || 0) + (vc._sum.duration || 0)
      );
    }
  }

  // Respuesta pública: sin precio de desbloqueo ni conteo de accesos (datos internos).
  return courses.map((c) => ({
    id: c.id,
    title: c.title,
    slug: c.slug,
    description: c.description,
    imageUrl: c.imageUrl,
    baseTier: c.baseTier,
    order: c.order,
    totalModules: c._count.modules,
    totalVideos: totalVideosByCourse.get(c.id) || 0,
    totalDuration: totalDurationByCourse.get(c.id) || 0,
    hasAccess: canAccessCourse(userRole, userTier, c),
  }));
}

// ── Public: Course detail ───────────────────────────────────────────

export async function getCourseDetail(slug: string, userId?: string, userRole?: string, userTier?: Tier) {
  const course = await prisma.course.findUnique({
    where: { slug, isActive: true },
    include: {
      modules: {
        orderBy: { order: 'asc' },
        include: { videos: { orderBy: { order: 'asc' } } },
      },
    },
  });

  if (!course || !course.isActive) return null;

  const hasAccess = canAccessCourse(userRole, userTier, course);

  // Get watched videos
  let watchedIds = new Set<string>();
  if (userId) {
    const progress = await prisma.userVideoProgress.findMany({
      where: { userId, watched: true },
      select: { videoId: true },
    });
    watchedIds = new Set(progress.map((p) => p.videoId));
  }

  const visibleModules = hasAccess ? course.modules : [];

  const totalVideos = visibleModules.reduce((acc, m) => acc + m.videos.length, 0);
  const watchedCount = hasAccess
    ? course.modules.reduce((acc, m) => acc + m.videos.filter((v) => watchedIds.has(v.id)).length, 0)
    : 0;

  const modules = visibleModules.map((m) => ({
    ...m,
    videos: m.videos.map((v) => ({
      ...v,
      watched: watchedIds.has(v.id),
    })),
  }));

  const { unlockPrice: _unlockPrice, ...publicCourse } = course;
  return { ...publicCourse, modules, hasAccess, watchedCount, totalVideos };
}

// ── Public: Video progress ──────────────────────────────────────────

/**
 * Marca un video como visto solo si existe, su curso está activo y el usuario
 * tiene acceso a ese curso. Devuelve 'not_found' | 'forbidden' | el progreso.
 */
export async function markVideoWatchedChecked(
  userId: string,
  userRole: string | undefined,
  userTier: Tier | undefined,
  videoId: string
) {
  const video = await prisma.video.findUnique({
    where: { id: videoId },
    select: { id: true, module: { select: { course: { select: { isActive: true, baseTier: true } } } } },
  });
  const course = video?.module.course;
  if (!video || !course || (!course.isActive && userRole !== 'admin')) return 'not_found' as const;
  if (!canAccessCourse(userRole, userTier, course)) return 'forbidden' as const;
  return markVideoWatched(userId, video.id);
}

export async function markVideoWatched(userId: string, videoId: string) {
  return prisma.userVideoProgress.upsert({
    where: { userId_videoId: { userId, videoId } },
    update: { watched: true, watchedAt: new Date() },
    create: { userId, videoId, watched: true, watchedAt: new Date() },
  });
}
