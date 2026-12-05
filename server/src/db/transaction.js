import { getPool } from './index.js';

export async function readDatabaseTime(client) {
  const { rows: [row] } = await client.query('SELECT clock_timestamp() AS now');
  return row.now;
}

export async function withTransaction(work) {
  const client = await getPool().connect();
  let discardClient = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}
