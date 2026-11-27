const { AsyncLocalStorage } = require('node:async_hooks');
const { Pool, types } = require('pg');

types.setTypeParser(types.builtins.INT8, Number);
const lireDate = types.getTypeParser(types.builtins.TIMESTAMPTZ);
types.setTypeParser(types.builtins.TIMESTAMPTZ, (texte) => lireDate(texte).toISOString());

const pool = new Pool();
pool.on('error', (err) => console.error(`PostgreSQL : ${err.message}`));

const transactionEnCours = new AsyncLocalStorage();

const requete = (texte, valeurs) => (transactionEnCours.getStore() ?? pool).query(texte, valeurs);

async function transaction(travail) {
  const client = await pool.connect();
  let connexionCassee;
  try {
    await client.query('BEGIN');
    const resultat = await transactionEnCours.run(client, travail); // requete() utilise ce client
    await client.query('COMMIT');
    return resultat;
  } catch (err) {
    await client.query('ROLLBACK').catch((e) => { connexionCassee = e; });
    throw err;
  } finally {
    client.release(connexionCassee); // détruite si cassée
  }
}

module.exports = { requete, transaction };
