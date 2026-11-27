const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const scryptAsync = promisify(scrypt);

async function hacherPin(pin) {
  const sel = randomBytes(16);
  const empreinte = await scryptAsync(pin, sel, 32);
  return `scrypt$${sel.toString('base64')}$${empreinte.toString('base64')}`;
}

async function verifierPin(pin, pinHache) {
  const [, sel, attendue] = pinHache.split('$');
  const empreinte = await scryptAsync(pin, Buffer.from(sel, 'base64'), 32);
  return timingSafeEqual(empreinte, Buffer.from(attendue, 'base64'));
}

module.exports = { hacherPin, verifierPin };
