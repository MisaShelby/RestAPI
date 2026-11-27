const express = require('express');
const { randomUUID } = require('node:crypto');
const { transaction } = require('./db');
const {
  compteExistant, beneficiaireExistant, listerBeneficiaires, doublonBeneficiaire, insererBeneficiaire,
  modifierBeneficiaire, supprimerBeneficiaire,
} = require('./donnees');
const { exigerLecture, exigerModification } = require('./droits');
const { etagDe, verifierIfMatch } = require('./etag');
const { conflit } = require('./problemes');
const {
  MESSAGE_TELEPHONE, estTelephone, lireCorps, refuserChampsInconnus, lirePagination, leverSiErreurs,
} = require('./validation');

const router = express.Router();
const BASE = '/comptes/:compteId/beneficiaires';

async function beneficiaireVise(req, options) {
  await compteExistant(req.params.compteId);
  return beneficiaireExistant(req.params.compteId, req.params.beneficiaireId, options);
}

function verifierChamps(corps, creation) {
  const erreurs = [];
  refuserChampsInconnus(corps, ['nom', 'telephone'], erreurs);
  if (!creation && Object.keys(corps).length === 0) {
    erreurs.push({ champ: 'corps', message: 'Indiquez au moins un champ à modifier (nom ou telephone).' });
  }
  if ('nom' in corps) {
    const longueur = typeof corps.nom === 'string' ? corps.nom.trim().length : 0;
    if (longueur < 2 || longueur > 80) {
      erreurs.push({ champ: 'nom', message: 'Le nom doit comporter de 2 à 80 caractères.' });
    }
  } else if (creation) {
    erreurs.push({ champ: 'nom', message: 'Le nom est obligatoire.' });
  }
  if ('telephone' in corps) {
    if (!estTelephone(corps.telephone)) erreurs.push({ champ: 'telephone', message: MESSAGE_TELEPHONE });
  } else if (creation) {
    erreurs.push({ champ: 'telephone', message: 'Le téléphone est obligatoire.' });
  }
  leverSiErreurs(erreurs);
}

async function verifierDoublon(compteId, telephone, saufId) {
  const existant = await doublonBeneficiaire(compteId, telephone, saufId);
  if (existant) {
    throw conflit(`Le numéro ${telephone} est déjà enregistré pour ce compte (bénéficiaire ${existant.id}).`);
  }
}

router.post(BASE, async (req, res) => {
  exigerModification(req, req.params.compteId);
  const compte = await compteExistant(req.params.compteId);
  const corps = lireCorps(req);
  verifierChamps(corps, true);
  await verifierDoublon(compte.id, corps.telephone);

  const b = {
    id: randomUUID(),
    compte_id: compte.id,
    nom: corps.nom.trim(),
    telephone: corps.telephone,
    cree_le: new Date().toISOString(),
  };
  await insererBeneficiaire(b);
  res.status(201).location(`/comptes/${compte.id}/beneficiaires/${b.id}`).set('ETag', etagDe(b)).json(b);
});

router.get(BASE, async (req, res) => {
  exigerLecture(req, req.params.compteId);
  const compte = await compteExistant(req.params.compteId);
  const erreurs = [];
  const { page, taille } = lirePagination(req.query, erreurs);
  leverSiErreurs(erreurs);
  res.json(await listerBeneficiaires(compte.id, page, taille));
});

router.get(`${BASE}/:beneficiaireId`, async (req, res) => {
  exigerLecture(req, req.params.compteId);
  const b = await beneficiaireVise(req);
  res.set('ETag', etagDe(b)).json(b);
});

router.patch(`${BASE}/:beneficiaireId`, async (req, res) => {
  exigerModification(req, req.params.compteId);
  const b = await transaction(async () => {
    const actuel = await beneficiaireVise(req, { verrou: true });
    verifierIfMatch(req, actuel);
    const corps = lireCorps(req);
    verifierChamps(corps, false);
    if ('telephone' in corps) await verifierDoublon(actuel.compte_id, corps.telephone, actuel.id);
    return modifierBeneficiaire(actuel.id, { nom: corps.nom?.trim(), telephone: corps.telephone });
  });
  res.set('ETag', etagDe(b)).json(b);
});

router.delete(`${BASE}/:beneficiaireId`, async (req, res) => {
  exigerModification(req, req.params.compteId);
  const b = await beneficiaireVise(req);
  await supprimerBeneficiaire(b.id);
  res.status(204).end();
});

module.exports = router;
