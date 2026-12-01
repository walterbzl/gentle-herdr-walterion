import { Hono } from 'hono';

export const reportsApp = new Hono().basePath('/v1');

reportsApp
  .get('/summary', (c) => c.json({}))
  .post('/generate', (c) => c.json({}));

const dyn = 'semanal';
reportsApp.get(`/${dyn}/:semana`, (c) => c.json({}));
reportsApp.on('DELETE', '/old', (c) => c.json({}));
