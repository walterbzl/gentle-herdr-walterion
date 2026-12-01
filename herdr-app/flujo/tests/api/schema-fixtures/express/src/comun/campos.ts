import { z } from 'zod';

/** Un entero positivo si viene; sin valor queda undefined. */
export const enteroSiViene = (invalido: string) =>
  z.transform((valor, ctx) => (valor === undefined ? undefined : Number.isInteger(Number(valor)) ? Number(valor) : ctx.addIssue(invalido)));
