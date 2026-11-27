jest.mock('../src/donnees', () => ({
  montantSortiLeJour: jest.fn(),
  modifierSolde: jest.fn(),
  insererTransfert: jest.fn(),
  marquerAnnule: jest.fn(),
  enregistrerTransaction: jest.fn(),
}));

const donnees = require('../src/donnees');
const { verifierPlafond, creerTransfert } = require('../src/serviceTransfert');
const { erreurDe } = require('./aide');

const PLAFOND = 2000000;
const beneficiaire = { id: 'benef-1' };
const nouveauCompte = () => ({ id: 'compte-1', solde: 10000000, plafond_journalier: PLAFOND });

beforeEach(() => jest.clearAllMocks());

describe('plafond journalier', () => {
  test('atteindre exactement 2 000 000 Ar est permis', () => {
    expect(() => verifierPlafond(1500000, 500000, PLAFOND)).not.toThrow();
  });

  test('1 Ar de trop est refusé en 422 PLAFOND_DEPASSE', () => {
    expect(erreurDe(() => verifierPlafond(2000000, 1, PLAFOND)))
      .toMatchObject({ status: 422, code: 'PLAFOND_DEPASSE' });
  });

  test('un transfert qui dépasse le plafond est refusé sans débit', async () => {
    donnees.montantSortiLeJour.mockResolvedValue(1900000);

    await expect(creerTransfert(nouveauCompte(), beneficiaire, { montant: 200000 }))
      .rejects.toMatchObject({ status: 422, code: 'PLAFOND_DEPASSE' });
    expect(donnees.modifierSolde).not.toHaveBeenCalled();
    expect(donnees.insererTransfert).not.toHaveBeenCalled();
    expect(donnees.enregistrerTransaction).not.toHaveBeenCalled();
  });

  test('un transfert qui atteint juste le plafond est créé et débité', async () => {
    donnees.montantSortiLeJour.mockResolvedValue(1500000);

    const t = await creerTransfert(nouveauCompte(), beneficiaire, { montant: 500000 });
    expect(t).toMatchObject({ montant: 500000, frais: 7500, total_debite: 507500, statut: 'EN_ATTENTE' });
    expect(donnees.modifierSolde).toHaveBeenCalledWith('compte-1', -507500);
    expect(donnees.insererTransfert).toHaveBeenCalledWith(t);
  });

  test('le cumul est lu pour le jour UTC du transfert', async () => {
    donnees.montantSortiLeJour.mockResolvedValue(0);
    await creerTransfert(nouveauCompte(), beneficiaire, { montant: 1000 }, new Date('2026-11-23T23:59:00Z'));
    expect(donnees.montantSortiLeJour).toHaveBeenCalledWith('compte-1', '2026-11-23');
  });
});
