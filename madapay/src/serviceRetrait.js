const { randomInt, randomUUID } = require('node:crypto');
const {
  modifierSolde, codeRetraitLibre, insererRetrait, marquerRetraitValide, marquerRetraitExpire,
  enregistrerTransactionRetrait,
} = require('./donnees');
const { conflit } = require('./problemes');
const { DELAI_RETRAIT_S, statutRetrait } = require('./regles');
const { controlerSortie } = require('./serviceTransfert');

const ESSAIS_CODE = 20;

async function genererCode() {
  for (let i = 0; i < ESSAIS_CODE; i += 1) {
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    if (await codeRetraitLibre(code)) return code;
  }
  throw new Error('Aucun code de retrait libre trouvé.');
}

async function creerRetrait(compte, { montant }, maintenant = new Date()) {
  const { frais, total } = await controlerSortie(compte, montant, maintenant);
  const creeLe = maintenant.toISOString();
  const retrait = {
    id: randomUUID(),
    compte_id: compte.id,
    montant,
    frais,
    total_debite: total,
    statut: 'EN_ATTENTE',
    cree_le: creeLe,
    expire_le: new Date(maintenant.getTime() + DELAI_RETRAIT_S * 1000).toISOString(),
  };
  const code = await genererCode();

  await modifierSolde(compte.id, -total);
  await insererRetrait(retrait, code);
  await enregistrerTransactionRetrait(compte.id, retrait.id, 'RETRAIT', montant, creeLe);
  if (frais > 0) await enregistrerTransactionRetrait(compte.id, retrait.id, 'FRAIS', frais, creeLe);
  return { retrait, code };
}

async function validerRetrait(retrait, agentId, maintenant = new Date()) {
  const statut = statutRetrait(retrait, maintenant.getTime());
  if (statut === 'VALIDE') {
    throw conflit('Ce code de retrait a déjà été utilisé.', 'RETRAIT_DEJA_VALIDE');
  }
  if (statut === 'EXPIRE') {
    throw conflit(`Ce code de retrait a expiré (${retrait.expire_le}) : le montant et les frais sont remboursés.`,
      'RETRAIT_EXPIRE');
  }

  const date = maintenant.toISOString();
  await marquerRetraitValide(retrait.id, date, agentId);
  Object.assign(retrait, { statut: 'VALIDE', valide_le: date, valide_par: agentId });
  return retrait;
}

async function rembourserRetrait(retrait, maintenant = new Date()) {
  const date = maintenant.toISOString();
  await modifierSolde(retrait.compte_id, retrait.total_debite);
  await marquerRetraitExpire(retrait.id);
  await enregistrerTransactionRetrait(retrait.compte_id, retrait.id, 'REMBOURSEMENT', retrait.total_debite, date);
  retrait.statut = 'EXPIRE';
  return retrait;
}

module.exports = { creerRetrait, validerRetrait, rembourserRetrait };
