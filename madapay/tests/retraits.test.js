jest.mock('../src/donnees', () => ({
  montantSortiLeJour: jest.fn(),
  modifierSolde: jest.fn(),
  codeRetraitLibre: jest.fn(),
  insererRetrait: jest.fn(),
  marquerRetraitValide: jest.fn(),
  marquerRetraitExpire: jest.fn(),
  enregistrerTransactionRetrait: jest.fn(),
}));

const donnees = require('../src/donnees');
const { creerRetrait, validerRetrait, rembourserRetrait } = require('../src/serviceRetrait');
const { DELAI_RETRAIT_S } = require('../src/regles');

const MAINTENANT = new Date('2026-11-27T10:00:00.000Z');
const apres = (secondes) => new Date(MAINTENANT.getTime() + secondes * 1000);
const nouveauCompte = (solde = 100000) => ({ id: 'compte-1', solde, plafond_journalier: 2000000 });
const nouveauRetrait = (statut = 'EN_ATTENTE') => ({
  id: 'r-1', compte_id: 'compte-1', montant: 20000, frais: 300, total_debite: 20300, statut,
  cree_le: MAINTENANT.toISOString(), expire_le: apres(DELAI_RETRAIT_S).toISOString(),
});

beforeEach(() => {
  jest.clearAllMocks();
  donnees.montantSortiLeJour.mockResolvedValue(0);
  donnees.codeRetraitLibre.mockResolvedValue(true);
});

describe("création d'un retrait", () => {
  test('débite montant et frais, donne un code à 6 chiffres qui expire après le délai', async () => {
    const { retrait, code } = await creerRetrait(nouveauCompte(), { montant: 20000 }, MAINTENANT);

    expect(code).toMatch(/^\d{6}$/);
    expect(retrait).toMatchObject({ montant: 20000, frais: 300, total_debite: 20300, statut: 'EN_ATTENTE' });
    expect(retrait.expire_le).toBe(apres(DELAI_RETRAIT_S).toISOString());
    expect(donnees.modifierSolde).toHaveBeenCalledWith('compte-1', -20300);
    expect(donnees.insererRetrait).toHaveBeenCalledWith(retrait, code);
  });

  test.each([
    ['solde insuffisant', 5000, 0, 'SOLDE_INSUFFISANT'],
    ['plafond commun aux transferts et retraits', 10000000, 1990000, 'PLAFOND_DEPASSE'],
  ])('refusé (%s) en 422, sans débit', async (_, solde, dejaSorti, codeErreur) => {
    donnees.montantSortiLeJour.mockResolvedValue(dejaSorti);

    await expect(creerRetrait(nouveauCompte(solde), { montant: 20000 }, MAINTENANT))
      .rejects.toMatchObject({ status: 422, code: codeErreur });
    expect(donnees.modifierSolde).not.toHaveBeenCalled();
    expect(donnees.insererRetrait).not.toHaveBeenCalled();
  });
});

describe('validation par un agent (code à usage unique)', () => {
  test('un retrait EN_ATTENTE devient VALIDE', async () => {
    const retrait = await validerRetrait(nouveauRetrait(), 'agent-1', apres(60));

    expect(retrait).toMatchObject({ statut: 'VALIDE', valide_par: 'agent-1', valide_le: apres(60).toISOString() });
    expect(donnees.marquerRetraitValide).toHaveBeenCalledWith('r-1', apres(60).toISOString(), 'agent-1');
  });

  test.each([
    ['code déjà utilisé', 'VALIDE', 60, 'RETRAIT_DEJA_VALIDE'],
    ['délai dépassé', 'EN_ATTENTE', DELAI_RETRAIT_S, 'RETRAIT_EXPIRE'],
    ['déjà expiré et remboursé', 'EXPIRE', DELAI_RETRAIT_S + 60, 'RETRAIT_EXPIRE'],
  ])('refusée en 409 (%s)', async (_, statut, secondes, codeErreur) => {
    await expect(validerRetrait(nouveauRetrait(statut), 'agent-1', apres(secondes)))
      .rejects.toMatchObject({ status: 409, code: codeErreur });
    expect(donnees.marquerRetraitValide).not.toHaveBeenCalled();
  });
});

describe('expiration', () => {
  test('un retrait expiré non validé rembourse le montant et les frais', async () => {
    const retrait = await rembourserRetrait(nouveauRetrait(), apres(DELAI_RETRAIT_S));

    expect(retrait.statut).toBe('EXPIRE');
    expect(donnees.modifierSolde).toHaveBeenCalledWith('compte-1', 20300);
    expect(donnees.marquerRetraitExpire).toHaveBeenCalledWith('r-1');
    expect(donnees.enregistrerTransactionRetrait).toHaveBeenCalledWith(
      'compte-1', 'r-1', 'REMBOURSEMENT', 20300, apres(DELAI_RETRAIT_S).toISOString());
  });
});
