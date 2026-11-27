const express = require('express');
const { transaction } = require('./db');
const { compteExistant, beneficiaireExistant, transfertExistant } = require('./donnees');
const { exigerLecture, refuserLectureSeule, exigerModification } = require('./droits');
const { etagDe, verifierIfMatch } = require('./etag');
const { reserverCle, enregistrerReponse } = require('./idempotence');
const {
  lireCorps, refuserChampsInconnus, verifierUuidObligatoire, verifierMontant, leverSiErreurs,
} = require('./validation');
const { statutCourant } = require('./regles');
const { creerTransfert, annulerTransfert } = require('./serviceTransfert');

const router = express.Router();

const vueTransfert = (t) => ({ ...t, statut: statutCourant(t) });

function verifierDemandeTransfert(req) {
  const erreurs = [];
  const cle = req.get('Idempotency-Key');
  if (cle === undefined) {
    erreurs.push({ champ: 'Idempotency-Key', message: "L'en-tête Idempotency-Key est obligatoire." });
  } else if (cle.length < 8 || cle.length > 64) {
    erreurs.push({ champ: 'Idempotency-Key', message: "L'en-tête Idempotency-Key doit comporter de 8 à 64 caractères." });
  }

  const corps = lireCorps(req);
  refuserChampsInconnus(corps, ['compte_source_id', 'beneficiaire_id', 'montant', 'motif'], erreurs);
  verifierUuidObligatoire(corps, 'compte_source_id', erreurs);
  verifierUuidObligatoire(corps, 'beneficiaire_id', erreurs);
  verifierMontant(corps, erreurs);
  if ('motif' in corps && (typeof corps.motif !== 'string' || corps.motif.length > 140)) {
    erreurs.push({ champ: 'motif', message: 'Le motif est un texte de 140 caractères au plus.' });
  }
  leverSiErreurs(erreurs);
  return corps;
}

function verifierDemandeAnnulation(req) {
  const corps = lireCorps(req);
  const erreurs = [];
  refuserChampsInconnus(corps, ['raison'], erreurs);
  if ('raison' in corps && (typeof corps.raison !== 'string' || corps.raison.length > 140)) {
    erreurs.push({ champ: 'raison', message: 'La raison est un texte de 140 caractères au plus.' });
  }
  leverSiErreurs(erreurs);
}

router.post('/transferts', async (req, res) => {
  refuserLectureSeule(req);
  const corps = verifierDemandeTransfert(req);
  exigerModification(req, corps.compte_source_id);
  const cle = `${req.utilisateur.compteId}:${req.get('Idempotency-Key')}`;

  const { vue, rejouee } = await transaction(async () => {
    const reponseOrigine = await reserverCle(cle, corps);
    if (reponseOrigine) return { vue: reponseOrigine, rejouee: true };

    const compte = await compteExistant(corps.compte_source_id, { verrou: true });
    const beneficiaire = await beneficiaireExistant(compte.id, corps.beneficiaire_id);
    const t = await creerTransfert(compte, beneficiaire, corps);
    const vueCreee = vueTransfert(t);
    await enregistrerReponse(cle, vueCreee);
    return { vue: vueCreee, rejouee: false };
  });

  if (rejouee) return res.status(200).set('Idempotency-Replayed', 'true').json(vue);
  res.status(201).location(`/transferts/${vue.id}`).set('ETag', etagDe(vue)).json(vue);
});

router.get('/transferts/:transfertId', async (req, res) => {
  const t = await transfertExistant(req.params.transfertId);
  exigerLecture(req, t.compte_source_id);
  const vue = vueTransfert(t);
  res.set('ETag', etagDe(vue)).json(vue);
});

router.post('/transferts/:transfertId/annulation', async (req, res) => {
  const vue = await transaction(async () => {
    const t = await transfertExistant(req.params.transfertId, { verrou: true });
    exigerModification(req, t.compte_source_id);
    verifierIfMatch(req, vueTransfert(t));
    verifierDemandeAnnulation(req);
    await annulerTransfert(t);
    return vueTransfert(t);
  });
  res.set('ETag', etagDe(vue)).json(vue);
});

module.exports = router;
