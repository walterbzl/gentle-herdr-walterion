import express from "express";
import { jwtAuth, soloAdmin } from "../auth.js";
import multer from "multer";

const upload = multer();

export const itemsRouter = express.Router();

itemsRouter.get("/", jwtAuth, async (req, res) => {
  res.json([]);
});
itemsRouter.post("/", jwtAuth, soloAdmin, async (req, res) => {
  res.status(201).json({});
});
itemsRouter.get("/:id", jwtAuth, async (req, res) => res.json({ a: "b, c", d: ")" }));
itemsRouter.post("/:id/archivos", jwtAuth, upload.array("archivos", 10), async (req, res) => {
  res.json({});
});
itemsRouter.route("/:id/estado").get(jwtAuth, (req, res) => res.json({})).put(jwtAuth, soloAdmin, (req, res) => res.json({}));

export const otrosRouter = express.Router();
otrosRouter.use(soloAdmin);
otrosRouter.get("/", (req, res) => res.json([]));
otrosRouter.delete("/:otroId(\\d+)", (req, res) => res.json({}));
