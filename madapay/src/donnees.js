const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { requete, transaction } = require('./db');
const { hacherPin } = require('./pin');
const { introuvable } = require('./problemes');
const { estUuid } = require('./validation');

const FICHIER_SEED = process.env.MADAPAY_SEED || path.join(__dirname, '..', '..', 'contrat', 'seed.json');
const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf-8');
const UN_JOUR_MS = 24 * 60 * 60 * 1000;

const COLONNES_COMPTE = 'id, telephone, titulaire, solde, plafond_journalier, created_at AS cree_le';
const COLONNES_BENEFICIAIRE = 'id, compte_id, nom, telephone, created_at AS cree_le';
const COLONNES_TRANSFERT = `id, compte_source_id, beneficiaire_id, montant, frais, total_debite, motif, statut,
  created_at AS cree_le, CASE WHEN statut = 'ANNULEE' THEN updated_at END AS mis_a_jour_le`;
const COLONNES_RETRAIT = `id, compte_id, montant, frais, total_debite, statut, created_at AS cree_le, expire_le,
  valide_le, valide_par`;

const sansNull = (ligne) => Object.fromEntries(Object.entries(ligne).filter(([, v]) => v !== null));
const verrou = (options) => (options?.verrou ? ' FOR UPDATE' : '');

function initialiser() {
  return transaction(async () => {
    await requete('SELECT pg_advisory_xact_lock(1759)');
    await requete(SCHEMA);
    const { rows: [{ total }] } = await requete('SELECT count(*) AS total FROM comptes');
    if (total > 0) return total;

    const seed = JSON.parse(fs.readFileSync(FICHIER_SEED, 'utf-8'));
    const maintenant = new Date().toISOString();
    for (const c of seed.comptes) {
      await requete(
        `INSERT INTO comptes (id, telephone, titulaire, solde, plafond_journalier, role, pin_hache, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        [randomUUID(), c.telephone, c.titulaire, c.solde, seed.plafond_journalier, c.role,
          await hacherPin(c.code_pin), maintenant],
      );
    }
    return seed.comptes.length;
  });
}

async function unSeul(texte, valeurs, message) {
  const { rows } = await requete(texte, valeurs);
  if (rows.length === 0) throw introuvable(message);
  return rows[0];
}

async function lirePage(table, colonnes, filtre, valeurs, page, taille) {
  const { rows: [{ total }] } = await requete(`SELECT count(*) AS total FROM ${table} WHERE ${filtre}`, valeurs);
  const n = valeurs.length;
  const { rows } = await requete(
    `SELECT ${colonnes} FROM ${table} WHERE ${filtre} ORDER BY seq LIMIT $${n + 1} OFFSET $${n + 2}`,
    [...valeurs, taille, (page - 1) * taille],
  );
  return { page, taille, total, elements: rows };
}

async function identifiantsDe(telephone) {
  const { rows } = await requete(
    'SELECT id AS "compteId", role, pin_hache AS "pinHache" FROM comptes WHERE telephone = $1', [telephone]);
  return rows[0];
}

async function compteExistant(id, options) {
  const message = `Aucun compte avec l'identifiant ${id}.`;
  if (!estUuid(id)) throw introuvable(message);
  return unSeul(`SELECT ${COLONNES_COMPTE} FROM comptes WHERE id = $1${verrou(options)}`, [id], message);
}

const listerComptes = (ids, telephone, page, taille) => lirePage('comptes', COLONNES_COMPTE,
  '($1::uuid[] IS NULL OR id = ANY($1)) AND ($2::text IS NULL OR telephone = $2)',
  [ids, telephone ?? null], page, taille);

const modifierSolde = (compteId, variation) =>
  requete('UPDATE comptes SET solde = solde + $2, updated_at = now() WHERE id = $1', [compteId, variation]);

async function beneficiaireExistant(compteId, id, options) {
  const message = `Aucun bénéficiaire ${id} sur le compte ${compteId}.`;
  if (!estUuid(id) || !estUuid(compteId)) throw introuvable(message);
  return unSeul(
    `SELECT ${COLONNES_BENEFICIAIRE} FROM beneficiaires WHERE id = $1 AND compte_id = $2${verrou(options)}`,
    [id, compteId], message);
}

const listerBeneficiaires = (compteId, page, taille) =>
  lirePage('beneficiaires', COLONNES_BENEFICIAIRE, 'compte_id = $1', [compteId], page, taille);

async function doublonBeneficiaire(compteId, telephone, saufId = null) {
  const { rows } = await requete(
    'SELECT id FROM beneficiaires WHERE compte_id = $1 AND telephone = $2 AND ($3::uuid IS NULL OR id <> $3)',
    [compteId, telephone, saufId]);
  return rows[0];
}

const insererBeneficiaire = (b) => requete(
  'INSERT INTO beneficiaires (id, compte_id, nom, telephone, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)',
  [b.id, b.compte_id, b.nom, b.telephone, b.cree_le]);

async function modifierBeneficiaire(id, { nom, telephone }) {
  const { rows } = await requete(
    `UPDATE beneficiaires SET nom = COALESCE($2, nom), telephone = COALESCE($3, telephone), updated_at = now()
     WHERE id = $1 RETURNING ${COLONNES_BENEFICIAIRE}`,
    [id, nom ?? null, telephone ?? null]);
  return rows[0];
}

const supprimerBeneficiaire = (id) => requete('DELETE FROM beneficiaires WHERE id = $1', [id]);

async function transfertExistant(id, options) {
  const message = `Aucun transfert avec l'identifiant ${id}.`;
  if (!estUuid(id)) throw introuvable(message);
  return sansNull(await unSeul(
    `SELECT ${COLONNES_TRANSFERT} FROM transferts WHERE id = $1${verrou(options)}`, [id], message));
}

const insererTransfert = (t) => requete(
  `INSERT INTO transferts (id, compte_source_id, beneficiaire_id, montant, frais, total_debite, motif, statut,
     created_at, updated_at)
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
  [t.id, t.compte_source_id, t.beneficiaire_id, t.montant, t.frais, t.total_debite, t.motif ?? null, t.statut, t.cree_le]);

const marquerAnnule = (id, date) =>
  requete("UPDATE transferts SET statut = 'ANNULEE', updated_at = $2 WHERE id = $1", [id, date]);

async function montantSortiLeJour(compteId, jour) {
  const debut = Date.parse(`${jour}T00:00:00Z`);
  const { rows: [{ total }] } = await requete(
    `SELECT (SELECT COALESCE(SUM(montant), 0) FROM transferts
             WHERE compte_source_id = $1 AND statut <> 'ANNULEE' AND created_at >= $2 AND created_at < $3)
          + (SELECT COALESCE(SUM(montant), 0) FROM retraits
             WHERE compte_id = $1 AND statut <> 'EXPIRE' AND created_at >= $2 AND created_at < $3) AS total`,
    [compteId, new Date(debut).toISOString(), new Date(debut + UN_JOUR_MS).toISOString()]);
  return Number(total);
}

async function retraitExistant(id) {
  const message = `Aucun retrait avec l'identifiant ${id}.`;
  if (!estUuid(id)) throw introuvable(message);
  return sansNull(await unSeul(`SELECT ${COLONNES_RETRAIT} FROM retraits WHERE id = $1`, [id], message));
}

async function retraitParCode(code, options) {
  const { rows } = await requete(`SELECT ${COLONNES_RETRAIT} FROM retraits WHERE code = $1${verrou(options)}`, [code]);
  return rows[0] && sansNull(rows[0]);
}

async function codeRetraitLibre(code) {
  const { rows } = await requete('SELECT 1 FROM retraits WHERE code = $1', [code]);
  return rows.length === 0;
}

const insererRetrait = (r, code) => requete(
  `INSERT INTO retraits (id, compte_id, montant, frais, total_debite, code, statut, created_at, updated_at, expire_le)
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)`,
  [r.id, r.compte_id, r.montant, r.frais, r.total_debite, code, r.statut, r.cree_le, r.expire_le]);

const marquerRetraitValide = (id, date, agentId) => requete(
  "UPDATE retraits SET statut = 'VALIDE', valide_le = $2, valide_par = $3, updated_at = $2 WHERE id = $1",
  [id, date, agentId]);

const marquerRetraitExpire = (id) =>
  requete("UPDATE retraits SET statut = 'EXPIRE', updated_at = now() WHERE id = $1", [id]);

async function prochainRetraitEchu(date) {
  const { rows } = await requete(
    `SELECT ${COLONNES_RETRAIT} FROM retraits WHERE statut = 'EN_ATTENTE' AND expire_le <= $1
     ORDER BY expire_le LIMIT 1 FOR UPDATE SKIP LOCKED`, [date]); // un seul, déjà pris : ignoré
  return rows[0] && sansNull(rows[0]);
}

const enregistrerTransaction = (compteId, transfertId, type, montant, date) => requete(
  'INSERT INTO transactions (id, compte_id, transfert_id, type, montant, date) VALUES ($1, $2, $3, $4, $5, $6)',
  [randomUUID(), compteId, transfertId, type, montant, date]);

const enregistrerTransactionRetrait = (compteId, retraitId, type, montant, date) => requete(
  'INSERT INTO transactions (id, compte_id, retrait_id, type, montant, date) VALUES ($1, $2, $3, $4, $5, $6)',
  [randomUUID(), compteId, retraitId, type, montant, date]);

async function listerTransactions(compteId) {
  const { rows } = await requete(
    `SELECT tx.id, tx.compte_id, tx.transfert_id, tx.retrait_id, tx.type, tx.montant, tx.date, tx.seq,
            t.statut AS statut_transfert, t.created_at AS cree_le_transfert,
            r.statut AS statut_retrait, r.expire_le AS expire_le_retrait
     FROM transactions tx
     LEFT JOIN transferts t ON t.id = tx.transfert_id
     LEFT JOIN retraits r ON r.id = tx.retrait_id
     WHERE tx.compte_id = $1 ORDER BY tx.seq`, [compteId]);
  return rows;
}

module.exports = {
  initialiser,
  identifiantsDe, compteExistant, listerComptes, modifierSolde,
  beneficiaireExistant, listerBeneficiaires, doublonBeneficiaire, insererBeneficiaire, modifierBeneficiaire,
  supprimerBeneficiaire,
  transfertExistant, insererTransfert, marquerAnnule, montantSortiLeJour,
  retraitExistant, retraitParCode, codeRetraitLibre, insererRetrait, marquerRetraitValide, marquerRetraitExpire,
  prochainRetraitEchu,
  enregistrerTransaction, enregistrerTransactionRetrait, listerTransactions,
};
