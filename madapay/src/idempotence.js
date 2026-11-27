const { requete } = require('./db');
const { conflit } = require('./problemes');

const empreinte = (corps) =>
  JSON.stringify([corps.compte_source_id, corps.beneficiaire_id, corps.montant, corps.motif]);

async function reserverCle(cle, corps) {
  const empreinteCorps = empreinte(corps);
  const { rows } = await requete(
    `INSERT INTO idempotence (cle, empreinte, created_at, updated_at) VALUES ($1, $2, now(), now())
     ON CONFLICT (cle) DO UPDATE SET empreinte = EXCLUDED.empreinte, created_at = now(), updated_at = now(),
       reponse = NULL
       WHERE idempotence.created_at < now() - interval '24 hours'
     RETURNING cle`, // clé expirée : réutilisable
    [cle, empreinteCorps]);
  if (rows.length > 0) return null;

  const { rows: [entree] } = await requete('SELECT empreinte, reponse FROM idempotence WHERE cle = $1', [cle]);
  if (entree.empreinte !== empreinteCorps) {
    throw conflit("Cette clé d'idempotence a déjà servi pour une autre requête.", 'IDEMPOTENCE_CONFLIT');
  }
  return entree.reponse;
}

const enregistrerReponse = (cle, reponse) =>
  requete('UPDATE idempotence SET reponse = $2, updated_at = now() WHERE cle = $1', [cle, JSON.stringify(reponse)]);

setInterval(() => {
  requete("DELETE FROM idempotence WHERE created_at < now() - interval '24 hours'")
    .catch((err) => console.error(`Purge des clés d'idempotence : ${err.message}`));
}, 60 * 60 * 1000).unref();

module.exports = { reserverCle, enregistrerReponse };
