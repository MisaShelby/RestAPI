const express = require('express');
const { compteExistant, listerTransactions } = require('./donnees');
const { exigerLecture } = require('./droits');
const { lirePagination, paginer, leverSiErreurs } = require('./validation');
const { statutCourant, statutRetrait } = require('./regles');

const router = express.Router();

const STATUTS = ['EN_ATTENTE', 'REUSSIE', 'ECHOUEE', 'ANNULEE', 'VALIDE', 'EXPIRE'];
const TRIS = ['date', '-date', 'montant', '-montant'];
const UN_JOUR_MS = 24 * 60 * 60 * 1000;

function lireDate(texte) {
  if (typeof texte !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texte)) return null;
  const ms = Date.parse(`${texte}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== texte) return null; // date réelle
  return ms;
}

function lireFiltres(query) {
  const erreurs = [];
  const { page, taille } = lirePagination(query, erreurs);
  const { statut, du, au, tri = '-date' } = query;

  if (statut !== undefined && !STATUTS.includes(statut)) {
    erreurs.push({ champ: 'statut', message: `statut doit valoir ${STATUTS.join(', ')}.` });
  }
  const debut = du === undefined ? -Infinity : lireDate(du);
  if (debut === null) erreurs.push({ champ: 'du', message: 'du doit être une date réelle au format AAAA-MM-JJ.' });
  const fin = au === undefined ? Infinity : lireDate(au);
  if (fin === null) erreurs.push({ champ: 'au', message: 'au doit être une date réelle au format AAAA-MM-JJ.' });
  if (debut !== null && fin !== null && debut > fin) {
    erreurs.push({ champ: 'au', message: 'au doit être égale ou postérieure à du.' });
  }
  if (!TRIS.includes(tri)) erreurs.push({ champ: 'tri', message: `tri doit valoir ${TRIS.join(', ')}.` });
  leverSiErreurs(erreurs);

  return { page, taille, statut, debut, finExclue: fin + UN_JOUR_MS, tri }; // au inclus
}

const statutOperation = (tx) => (tx.transfert_id
  ? statutCourant({ statut: tx.statut_transfert, cree_le: tx.cree_le_transfert })
  : statutRetrait({ statut: tx.statut_retrait, expire_le: tx.expire_le_retrait }));

const vueTransaction = (tx) => ({
  id: tx.id,
  compte_id: tx.compte_id,
  ...(tx.transfert_id ? { transfert_id: tx.transfert_id } : { retrait_id: tx.retrait_id }),
  type: tx.type,
  montant: tx.montant,
  statut: tx.statut,
  date: tx.date,
});

function comparateur(tri) {
  const [champ, sens] = tri.startsWith('-') ? [tri.slice(1), -1] : [tri, 1];
  const valeur = champ === 'date' ? (tx) => Date.parse(tx.date) : (tx) => tx.montant;
  return (a, b) => sens * (valeur(a) - valeur(b) || a.seq - b.seq); // égalité : seq
}

router.get('/comptes/:compteId/transactions', async (req, res) => {
  exigerLecture(req, req.params.compteId);
  const compte = await compteExistant(req.params.compteId);
  const {
    page, taille, statut, debut, finExclue, tri,
  } = lireFiltres(req.query);

  const retenues = (await listerTransactions(compte.id))
    .map((tx) => ({ ...tx, statut: statutOperation(tx) }))
    .filter((tx) => {
      const ms = Date.parse(tx.date);
      return ms >= debut && ms < finExclue;
    })
    .filter((tx) => statut === undefined || tx.statut === statut)
    .sort(comparateur(tri));

  const resultat = paginer(retenues, page, taille);
  resultat.elements = resultat.elements.map(vueTransaction);
  res.json(resultat);
});

module.exports = router;
