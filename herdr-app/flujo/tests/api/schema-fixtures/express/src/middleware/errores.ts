import type { NextFunction, Request, Response } from 'express';

// Todo error sale con la misma forma.
export const manejarErrores = (err: any, _req: Request, res: Response, _next: NextFunction) => {
  res.status(err.status ?? 500).json({ codigo: err.codigo ?? 'ERROR', mensaje: err.message, error: err.message });
};
