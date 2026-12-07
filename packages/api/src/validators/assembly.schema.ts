import { z } from 'zod';

const money = z.number().finite().min(0).max(99_999_999)
  .refine((v) => Math.round(v * 100) === Number((v * 100).toFixed(6)), 'Máximo 2 decimales');

export const RecipeItemSchema = z.object({
  componentProductId: z.string().uuid(),
  cantidad: z.number().int().min(1).max(100_000),
});

const itemsSchema = z.array(RecipeItemSchema).min(1, 'La receta necesita al menos un componente').max(50)
  .refine((items) => new Set(items.map((i) => i.componentProductId)).size === items.length, 'Un componente no puede repetirse');

export const CreateRecipeSchema = z.object({
  productId: z.string().uuid(),
  items: itemsSchema,
  manoObraUnitaria: money.default(0),
  notas: z.string().trim().max(500).nullish(),
});

export const UpdateRecipeSchema = z.object({
  items: itemsSchema.optional(),
  manoObraUnitaria: money.optional(),
  notas: z.string().trim().max(500).nullish(),
  isActive: z.boolean().optional(),
});

export const AssembleSchema = z.object({
  cantidad: z.number().int().min(1).max(100_000),
  idempotencyKey: z.string().trim().min(8).max(80).optional(),
  notas: z.string().trim().max(500).nullish(),
});

export const RevertSchema = z.object({
  motivo: z.string().trim().min(3, 'El motivo es obligatorio').max(500),
});

export const EstimateQuerySchema = z.object({
  cantidad: z.coerce.number().int().min(1).max(100_000).default(1),
  margen: z.coerce.number().min(0).max(95).optional(),
});

export type RecipeItemInput = z.infer<typeof RecipeItemSchema>;
