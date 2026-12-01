export const listarUsuarios = async (filtros: unknown) => {
  const filas = await repo.listar(filtros);
  return {
    data: filas,
    total: filas.length,
    siguiente: null,
    ...(filtros ? { debug: true } : {}),
  };
};

export const crearUsuario = (datos: unknown) => repo.guardar(datos);
