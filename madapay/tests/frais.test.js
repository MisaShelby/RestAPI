const { calculerFrais } = require('../src/regles');

describe('calculerFrais', () => {
  test.each([
    [1000, 0],
    [1001, 50],
    [2000, 50],
    [33333, 500],
  ])('%i Ar : %i Ar de frais', (montant, frais) => {
    expect(calculerFrais(montant)).toBe(frais);
  });
});
