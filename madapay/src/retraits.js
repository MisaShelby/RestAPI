const express = require('express');
const { transaction } = require('./db');
const {
  compteExistant, retraitExistant, retraitParCode, prochainRetraitEchu,
} = require('./donnees');
const {
  exigerLecture, refuserLectureSeule, exigerModification, exigerAgent,
} = require('./droits');
const { etagDe } = require('./etag');
const { verifierLimite, noterEchec, retirerEchec } = require('./limiteur');
const { introuvable } = require('./problemes');
const {
  lireCorps, refuserChampsInconnus, verifierUuidObligatoire, verifierMontant, leverSiErreurs,
} = require('./validation');
const { statutRetrait } = require('./regles');
const { creerRetrait, validerRetrait, rembourserRetrait } = require('./serviceRetrait');

const router = express.Router();

const vueRetrait = (r) => ({ ...r, statut: statutRetrait(r) });

function verifierDemandeRetrait(req) {
  const corps = lireCorps(req);
  const erreurs = [];
  refuserChampsInconnus(corps, ['compte_id', 'montant'], erreurs);
  verifierUuidObligatoire(corps, 'compte_id', erreurs);
  verifierMontant(corps, erreurs);
  leverSiErreurs(erreurs);
  return corps;
}

function verifierDemandeValidation(req) {
  const corps = lireCorps(req);
  const erreurs = [];
  refuserChampsInconnus(corps, ['code'], erreurs);
  if (typeof corps.code !== 'string' || !/^\d{6}$/.test(corps.code)) {
    erreurs.push({ champ: 'code', message: 'Le code de retrait comporte exactement 6 chiffres.' });
  }
  leverSiErreurs(erreurs);
  return corps.code;
}

async function traiterRetraitsExpires() {
  let rembourse;
  do {
    rembourse = await transaction(async () => {
      const retrait = await prochainRetraitEchu(new Date().toISOString());
      if (!retrait) return false;
      await rembourserRetrait(retrait);
      return true;
    });
  } while (rembourse);
}

router.post('/retraits', async (req, res) => {
  refuserLectureSeule(req);
  const corps = verifierDemandeRetrait(req);
  exigerModification(req, corps.compte_id);

  const { retrait, code } = await transaction(async () => {
    const compte = await compteExistant(corps.compte_id, { verrou: true });
    return creerRetrait(compte, corps);
  });
  const vue = vueRetrait(retrait);
  res.status(201).location(`/retraits/${retrait.id}`).set('ETag', etagDe(vue)).json({ ...vue, code });
});

router.post('/retraits/validation', async (req, res) => {
  exigerAgent(req);
  const code = verifierDemandeValidation(req);
  const cleLimite = `retrait:${req.utilisateur.compteId}`;
  verifierLimite(cleLimite, 'de code de retrait');
  const essai = noterEchec(cleLimite); // compté avant d'attendre
  await traiterRetraitsExpires().catch((err) => console.error(`Retraits expirés : ${err.message}`));

  const retrait = await transaction(async () => {
    const trouve = await retraitParCode(code, { verrou: true });
    if (!trouve) throw introuvable('Aucun retrait ne correspond à ce code.', 'CODE_RETRAIT_INCONNU');
    retirerEchec(cleLimite, essai);
    return validerRetrait(trouve, req.utilisateur.compteId);
  });
  const vue = vueRetrait(retrait);
  res.set('ETag', etagDe(vue)).json(vue);
});

router.get('/retraits/:retraitId', async (req, res) => {
  const retrait = await retraitExistant(req.params.retraitId);
  exigerLecture(req, retrait.compte_id);
  const vue = vueRetrait(retrait);
  res.set('ETag', etagDe(vue)).json(vue);
});

module.exports = { router, traiterRetraitsExpires };
