// Arca encryption. Everything here runs in the browser: the server only ever receives
// ciphertext and the wrapped vault key, never a password, a recovery code or plaintext.

export const iterations = 600_000;
export const minPassword = 12;
export const maxItemBytes = 10 * 1024 ** 2;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ivLength = 12;

const toBase64 = bytes => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};
const fromBase64 = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
const random = length => crypto.getRandomValues(new Uint8Array(length));

async function seal(key, purpose, bytes) {
  const iv = random(ivLength);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) }, key, bytes));
  const out = new Uint8Array(ivLength + data.length);
  out.set(iv);
  out.set(data, ivLength);
  return out;
}
async function unseal(key, purpose, bytes) {
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(0, ivLength), additionalData: encoder.encode(purpose) }, key, bytes.subarray(ivLength)));
}

async function wrappingKey(secret, salt, rounds) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(secret.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function wrap(raw, secret, slot, rounds) {
  const salt = random(16);
  return { salt: toBase64(salt), data: toBase64(await seal(await wrappingKey(secret, salt, rounds), 'arca:v1:' + slot, raw)) };
}

// Crockford-style alphabet: no I, L, O or U, so a code copied by hand is unambiguous.
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function recoveryCode() {
  // 32 symbols of 5 bits each; the modulo is unbiased because 256 is a multiple of 32.
  return Array.from(random(32), byte => alphabet[byte % 32]).join('').match(/.{4}/g).join('-');
}
export function normalizeRecovery(text) {
  const clean = String(text).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return clean.length === 32 ? clean.match(/.{4}/g).join('-') : null;
}

export function passwordProblem(password, repeat) {
  if ([...password].length < minPassword) return `Use pelo menos ${minPassword} caracteres. Uma frase com várias palavras funciona bem.`;
  if (new Set(password).size < 5) return 'Essa senha repete poucos caracteres. Escolha outra.';
  if (password !== repeat) return 'As duas senhas não são iguais.';
  return null;
}

const vaultKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function createVault(password, rounds = iterations) {
  const raw = random(32);
  const recovery = recoveryCode();
  const header = { v: 1, revision: 1, iterations: rounds,
    password: await wrap(raw, password, 'password', rounds), recovery: await wrap(raw, recovery, 'recovery', rounds) };
  const key = await vaultKey(raw);
  raw.fill(0);
  return { header, key, recovery };
}

async function unwrap(header, secret) {
  if (header?.v !== 1 || !Number.isInteger(header.iterations) || header.iterations < 1 || header.iterations > 5_000_000)
    throw new Error('Este cofre foi criado por uma versão que não sei abrir.');
  const code = normalizeRecovery(secret);
  const attempts = [['password', secret], ...(code ? [['recovery', code]] : [])];
  for (const [slot, value] of attempts) {
    try {
      const { salt, data } = header[slot];
      return await unseal(await wrappingKey(value, fromBase64(salt), header.iterations), 'arca:v1:' + slot, fromBase64(data));
    } catch { /* The next slot may match. */ }
  }
  throw new Error('Senha ou código de recuperação incorretos.');
}

export async function unlockVault(header, secret) {
  const raw = await unwrap(header, secret);
  const key = await vaultKey(raw);
  raw.fill(0);
  return key;
}

// The vault key stays the same, so stored items and the recovery code remain valid.
export async function changePassword(header, secret, password, rounds = iterations) {
  const raw = await unwrap(header, secret);
  if (header.iterations !== rounds) throw new Error('Este cofre usa outra configuração e não pode trocar a senha aqui.');
  const next = { ...header, revision: header.revision + 1, password: await wrap(raw, password, 'password', rounds) };
  raw.fill(0);
  return next;
}

// For a code that was never written down, or may have been seen. The previous one stops working.
export async function renewRecovery(header, secret, rounds = iterations) {
  const raw = await unwrap(header, secret);
  if (header.iterations !== rounds) throw new Error('Este cofre usa outra configuração e não pode gerar outro código aqui.');
  const recovery = recoveryCode();
  const next = { ...header, revision: header.revision + 1, recovery: await wrap(raw, recovery, 'recovery', rounds) };
  raw.fill(0);
  return { header: next, recovery };
}

export async function sealItem(key, id, meta, bytes) {
  return {
    meta: toBase64(await seal(key, 'arca:meta:' + id, encoder.encode(JSON.stringify(meta)))),
    body: await seal(key, 'arca:body:' + id, bytes),
  };
}
export async function openMeta(key, id, meta) {
  return JSON.parse(decoder.decode(await unseal(key, 'arca:meta:' + id, fromBase64(meta))));
}
export const openBody = (key, id, body) => unseal(key, 'arca:body:' + id, body);
