import express from "express";
import { itemsRouter, otrosRouter } from "./items/items.routes.js";
import notesRouter from "./items/notes.routes.js";
import { montarCatalogos } from "./catalogos.js";
import * as extras from "./extras.js";
import { auth } from "./auth.js";

const app = express();
const PORT = process.env.PORT || 4321;

app.use(express.json());
// app.get('/comentada', h) -- a comment, not a route
const doc = "app.get('/dentro-de-un-string', h)";

app.get("/health", (req, res) => res.json({ ok: true }));
app.use("/api/items", itemsRouter);
app.use("/api/otros", auth, otrosRouter);
// nested under a parameter: the router uses mergeParams
app.use("/api/items/:itemId/notes", notesRouter);
app.use("/legacy", require("./legacy.routes.cjs"));
app.use("/extras", extras.extrasRouter);
montarCatalogos(app);

app.listen(PORT, () => console.log(`listening ${PORT}`));
