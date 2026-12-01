import { consultar } from './bd.ts';

// adq_fn_listar_cosas: mencionada solo en un comentario
export const listar = (u: number) => consultar('SELECT * FROM adq_fn_listar_cosas($1::integer, $2)', [u, 'todas']);

export const crear = (d: object) => consultar('CALL adq_spc_crear_cosa($1::integer, $2::jsonb, NULL)', [1, d]);

export const configuracion = { sql: { listar: 'rc_proc_c_get_algo', vista: 'vista_algo' } };

export const historial = async (prisma: any, x: string) => prisma.$queryRaw`
  SELECT * FROM rc_proc_c_get_otro(${x}::text, NULL)
`;

export const externa = () => consultar('CALL spc_externo($1)', [1]);
export const externaFn = () => consultar('SELECT * FROM fn_externa_sola($1)', [1]);
export const externaVista = () => consultar('SELECT * FROM vw_externa', []);
export const tablas = () => consultar('SELECT now(), count(*) FROM clientes JOIN generate_series(1, 2) g ON true', []);
