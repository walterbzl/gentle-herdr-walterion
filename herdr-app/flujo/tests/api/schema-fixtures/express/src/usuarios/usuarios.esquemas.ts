import { z } from 'zod';
import { enteroSiViene } from '../comun/campos.ts';

export const ROLES = ['admin', 'editor', 'lector'] as const;

const DIRECCION = z.object({
  calle: z.string().min(3),
  numero: z.coerce.number().int().positive(),
  depto: z.string().optional(),
});

const BASE = z.object({
  nombre: z.string().min(2).max(60),
  email: z.string().email(),
});

/** Los datos para crear un usuario. */
export const CrearUsuario = BASE.extend({
  rol: z.enum(ROLES).default('lector'),
  edad: z.number().int().min(18).max(120).optional(),
  activo: z.boolean(),
  nacimiento: z.coerce.date().nullable(),
  etiquetas: z.array(z.string().min(1)).max(5),
  direccion: DIRECCION,
  jefeId: enteroSiViene('El jefe debe ser un número'),
  estado: z.union([z.literal('on'), z.literal('off')]),
});

export const FiltrosUsuarios = z.object({
  q: z.string().optional(),
  pagina: z.coerce.number().int().min(1).default(1),
  orden: z.enum(['asc', 'desc']).optional(),
});

/** El cuerpo de POST /api/usuarios o un error de VALIDACION. */
export const leerUsuario = (cuerpo: unknown) => CrearUsuario.parse(cuerpo);

export const leerFiltros = (consulta: Record<string, unknown>) => {
  const base = FiltrosUsuarios.parse(consulta);
  return { ...base, desde: consulta.desde };
};
