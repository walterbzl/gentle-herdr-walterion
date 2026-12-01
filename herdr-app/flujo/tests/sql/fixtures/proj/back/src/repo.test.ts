// Fixture: the test file of the sample project. It is valid JavaScript on purpose: `node --test flujo/tests/sql/`
// also picks this file up (the *.test.ts name is what the scanner must flag as a test), and it must run empty.
const consultar = async () => {};

export async function pruebaDeLaVista() {
  await consultar('SELECT * FROM adq_vw_cosa');
  await consultar('CALL spc_solo_en_tests($1)', [1]);
}
