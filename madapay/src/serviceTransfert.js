const { randomUUID } = require('node:crypto');
const {
  montantSortiLeJour, modifierSolde, insererTransfert, marquerAnnule, enregistrerTransaction,
} = require('./donnees');
const { conflit, erreurMetier } = require('./problemes');
const {
  MONTANT_MINIMAL, FENETRE_ANNULATION_S, calculerFrais, formatAr, statutCourant,
} = require('./regles');

function verifierPlafond(dejaSorti, montant, plafond) {
  if (dejaSorti + montant > plafond) {
    throw erreurMetier('PLAFOND_DEPASSE',
      `Le plafond journalier de ${formatAr(plafond)} serait dépassé `
      + `(déjà sorti aujourd'hui, transferts et retraits : ${formatAr(dejaSorti)}).`);
  }
}

async function controlerSortie(compte, montant, maintenant) {
  if (montant < MONTANT_MINIMAL) {
    throw erreurMetier('MONTANT_TROP_FAIBLE',
      `Le montant minimal est de ${formatAr(MONTANT_MINIMAL)} (reçu : ${formatAr(montant)}).`);
  }

  const dejaSorti = await montantSortiLeJour(compte.id, maintenant.toISOString().slice(0, 10)); // jour UTC
  verifierPlafond(dejaSorti, montant, compte.plafond_journalier);

  const frais = calculerFrais(montant);
  const total = montant + frais;
  if (compte.solde < total) {
    throw erreurMetier('SOLDE_INSUFFISANT',
      `Le solde (${formatAr(compte.solde)}) ne couvre pas le montant et les frais (${formatAr(total)}).`);
  }
  return { frais, total };
}

async function creerTransfert(compte, beneficiaire, { montant, motif }, maintenant = new Date()) {
  const { frais, total } = await controlerSortie(compte, montant, maintenant);
  const creeLe = maintenant.toISOString();
  const t = {
    id: randomUUID(),
    compte_source_id: compte.id,
    beneficiaire_id: beneficiaire.id,
    montant,
    frais,
    total_debite: total,
    ...(motif !== undefined && { motif }),
    statut: 'EN_ATTENTE',
    cree_le: creeLe,
  };
  await modifierSolde(compte.id, -total);
  await insererTransfert(t);
  await enregistrerTransaction(compte.id, t.id, 'DEBIT', montant, creeLe);
  if (frais > 0) await enregistrerTransaction(compte.id, t.id, 'FRAIS', frais, creeLe);
  return t;
}

async function annulerTransfert(t, maintenant = new Date()) {
  const statut = statutCourant(t, maintenant.getTime());
  if (statut !== 'EN_ATTENTE') {
    const raison = statut === 'ANNULEE'
      ? 'Ce transfert est déjà annulé.'
      : `Le délai d'annulation de ${FENETRE_ANNULATION_S} secondes est dépassé (statut ${statut}).`;
    throw conflit(raison, 'TRANSFERT_NON_ANNULABLE');
  }

  const date = maintenant.toISOString();
  await modifierSolde(t.compte_source_id, t.total_debite);
  await marquerAnnule(t.id, date);
  await enregistrerTransaction(t.compte_source_id, t.id, 'REMBOURSEMENT', t.total_debite, date);
  t.statut = 'ANNULEE';
  t.mis_a_jour_le = date;
  return t;
}

module.exports = {
  verifierPlafond, controlerSortie, creerTransfert, annulerTransfert,
};
