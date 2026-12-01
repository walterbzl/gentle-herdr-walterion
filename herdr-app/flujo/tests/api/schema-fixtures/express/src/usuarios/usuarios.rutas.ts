import express from 'express';
import { crearUsuario, listarUsuarios } from './usuarios.servicio.ts';
import { leerFiltros, leerUsuario } from './usuarios.esquemas.ts';
import { buscarPorTexto } from './usuarios.buscar.ts';

export const usuariosRutas = express.Router();

// Lista paginada
usuariosRutas.get('/', async (req, res) => {
  res.status(200).json(await listarUsuarios(leerFiltros(req.query)));
});

usuariosRutas.post('/', async (req, res) => {
  const datos = leerUsuario(req.body);
  res.status(201).json({ data: await crearUsuario(datos) });
});

usuariosRutas.get('/buscar', async (req, res) => {
  const { texto, limite = 10, ...otros } = req.query;
  const orden = req.query.orden;
  if (!texto) return res.status(400).json({ ok: false, error: 'texto requerido' });
  res.json({ ok: true, items: [], orden, limite });
});

usuariosRutas.put('/:id', buscarPorTexto, async (req, res) => {
  const cambios = req.body;
  const nombre = cambios.nombre;
  const email = req.body['email'];
  res.status(200).json({ data: { id: Number(req.params.id), nombre, email } });
});

usuariosRutas.delete('/:id', (req, res) => {
  res.sendStatus(204);
});
