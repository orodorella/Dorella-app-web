import { z } from 'zod';

export const RegisterSchema = z.object({
  email: z.string().email('Email inválido').max(255),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(128),
  nombre: z.string().min(1, 'El nombre es requerido').max(255),
  apellido: z.string().max(255).optional().default(''),
  telefono: z.string().max(20).optional(),
  empresa: z.string().max(255).optional(),
  nit: z.string().max(20).optional(),
});

export const LoginSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(1, 'La contraseña es requerida'),
});

export const UpdateProfileSchema = z.object({
  nombre: z.string().min(1).max(255).optional(),
  email: z.string().email('Email inválido').max(255).optional(),
  telefono: z.string().max(20).optional(),
  departamento: z.string().max(100).optional(),
  ciudad: z.string().max(100).optional(),
  direccion: z.string().max(500).optional(),
  // Solo para cambiar el correo: confirma que quien pide el cambio conoce la contraseña.
  passwordActual: z.string().max(128).optional(),
}).refine((data) => Object.values(data).some((value) => value !== undefined), {
  message: 'Al menos un campo debe ser enviado',
});

export const ChangePasswordSchema = z.object({
  passwordActual: z.string().min(1, 'La contraseña actual es requerida'),
  passwordNueva: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres').max(128),
});

export const ForgotPasswordSchema = z.object({
  email: z.string().email('Email inválido').max(255),
});

export const ResetPasswordSchema = z.object({
  token: z.string().min(1, 'El token es requerido'),
  password: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres').max(128),
});

// `email` y `nombre` son opcionales y compatibles con el cliente web actual.
// El correo que vale es el de la identidad verificada, no el del cuerpo.
export const GoogleOAuthSchema = z.object({
  access_token: z.string().min(1).max(16384),
  email: z.string().max(255).optional(),
  nombre: z.string().max(255).optional(),
});

// El enlace se consume solo por POST y exige una elección explícita (ver email-verification.service).
export const VerifyEmailSchema = z.object({
  token: z.string().min(1).max(256),
  mode: z.enum(['keep_password', 'new_password', 'google_only']).optional(),
  password: z.string().max(128).optional(),
  newPassword: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres').max(128).optional(),
});

export const InspectTokenSchema = z.object({ token: z.string().min(1).max(256) });

export type RegisterInput = z.infer<typeof RegisterSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;
