import express from "express";
import { jwtAuth, soloAdmin } from "./auth.js";

const CATALOGOS = [{ ruta: "colores" }, { ruta: "marcas" }];

// A router made for each catalogue and mounted under /api/<ruta> by a function that receives the app.
export const crearRutas = (catalogo) => {
  const router = express.Router();
  router.use(jwtAuth);
  router.get("/", (req, res) => res.json([]));
  router.post("/", soloAdmin, (req, res) => res.json({}));
  return router;
};

export const montarCatalogos = (aplicacion) => {
  for (const c of CATALOGOS) aplicacion.use(`/api/${c.ruta}`, crearRutas(c));
};

// A helper that gets a router as a parameter: nothing mounts it here.
export function registrar(router, ruta) {
  router.get(`/${ruta}/:campo`, (req, res) => res.json({}));
}
