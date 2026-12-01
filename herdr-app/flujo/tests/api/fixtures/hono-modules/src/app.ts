import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import usersApp from './users/routes';
import { reportsApp } from './reports/routes';

const app = new Hono();

app.use('*', logger());
app.use('/api/*', cors());
app.use('/api/admin/*', requireAdmin());

app.route('/api/users', usersApp);
app.route('/api/reports', reportsApp);

app.get('/api/salud', (c) => c.json({ ok: true }));

export default app;
