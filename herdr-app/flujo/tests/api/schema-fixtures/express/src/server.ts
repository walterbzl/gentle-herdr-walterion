import express from 'express';
import { usuariosRutas } from './usuarios/usuarios.rutas.ts';
import { manejarErrores } from './middleware/errores.ts';

const app = express();
app.use(express.json());
app.use('/api/usuarios', usuariosRutas);
app.use(manejarErrores);
app.listen(4100);
