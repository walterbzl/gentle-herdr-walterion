import { Router } from "express";
import { jwtAuth } from "../auth.js";

const router = Router({ mergeParams: true });

router.get("/", jwtAuth, (req, res) => res.json([]));
router.post("/", jwtAuth, (req, res) => res.json({}));

export default router;
