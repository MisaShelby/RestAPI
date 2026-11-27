const express = require('express');
const { compteExistant, listerComptes } = require('./donnees');
const { comptesVisibles, exigerLecture } = require('./droits');
const { etagDe, nonModifie } = require('./etag');
const { lirePagination, leverSiErreurs } = require('./validation');

const router = express.Router();

router.get('/comptes', async (req, res) => {
  const erreurs = [];
  const { page, taille } = lirePagination(req.query, erreurs);
  leverSiErreurs(erreurs);
  res.json(await listerComptes(comptesVisibles(req.utilisateur), req.query.telephone, page, taille));
});

router.get('/comptes/:compteId', async (req, res) => {
  exigerLecture(req, req.params.compteId);
  const compte = await compteExistant(req.params.compteId);
  const etag = etagDe(compte);
  res.set('ETag', etag);
  if (nonModifie(req, etag)) return res.status(304).end();
  res.json(compte);
});

module.exports = router;
