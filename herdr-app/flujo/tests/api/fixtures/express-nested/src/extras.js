import express from "express";

export const extrasRouter = express.Router();
extrasRouter.get("/uno", (req, res) => res.json(1));
