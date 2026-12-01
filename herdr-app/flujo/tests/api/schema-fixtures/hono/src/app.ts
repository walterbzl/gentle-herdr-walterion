import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

const app = new Hono();

const NuevaTarea = z.object({
  titulo: z.string().min(1).max(80),
  prioridad: z.enum(['alta', 'media', 'baja']).default('media'),
  vence: z.string().datetime().optional(),
});

const Consulta = z.object({ estado: z.enum(['abierta', 'cerrada']).optional(), limite: z.coerce.number().max(100).optional() });

app.post('/api/tareas', zValidator('json', NuevaTarea), async (c) => {
  const datos = c.req.valid('json');
  return c.json({ exito: true, datos }, 201);
});

app.get('/api/tareas', zValidator('query', Consulta), (c) => {
  const pagina = c.req.query('pagina');
  return c.json({ exito: true, datos: [], total: 0, paginacion: { pagina: Number(pagina) || 1, hay_mas: false } });
});

app.get('/api/tareas/:id', (c) => {
  const id = c.req.param('id');
  if (!id) return c.json({ exito: false, error: 'id requerido' }, 400);
  return c.json({ exito: true, datos: { id } });
});

app.onError((err, c) => c.json({ exito: false, error: { mensaje: err.message } }, 500));

export default app;
