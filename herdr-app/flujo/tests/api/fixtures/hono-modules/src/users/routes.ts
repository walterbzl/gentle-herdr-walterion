import { Hono } from 'hono';
import { bearerAuth } from './auth';

const users = new Hono<{ Variables: { id: string } }>();

// GET /api/users
users.get('/', async (c) => {
  return c.json([]);
});

users.get('/:id{[0-9]+}', bearerAuth, async (c) => c.json({}));

users.post('/', bearerAuth, async (c) => {
  const body = await c.req.json();
  return c.json(body, 201);
});

export default users;
