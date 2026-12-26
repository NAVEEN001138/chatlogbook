import type { Rule } from './rule.js';

/** Card numbers, bank accounts, identity numbers and one-time codes. */

const digitsOf = (text: string): number[] => Array.from(text.replace(/\D/g, ''), Number);

/** The check digit of payment cards. */
export function passesLuhn(text: string): boolean {
  const digits = digitsOf(text).reverse();
  const sum = digits.reduce((total, digit, index) => {
    const doubled = index % 2 === 1 ? digit * 2 : digit;
    return total + (doubled > 9 ? doubled - 9 : doubled);
  }, 0);
  return digits.length > 0 && sum % 10 === 0;
}

const PERMUTATION = [1, 5, 7, 6, 2, 8, 3, 0, 9, 4];

/** Multiplication in the dihedral group D5, on which the Verhoeff check is built. */
function multiply(a: number, b: number): number {
  if (a < 5) return b < 5 ? (a + b) % 5 : 5 + ((a + b) % 5);
  return b < 5 ? 5 + ((a - b) % 5) : (5 + a - b) % 5;
}

/** The check digit of Aadhaar numbers. */
export function passesVerhoeff(text: string): boolean {
  const check = digitsOf(text)
    .reverse()
    .reduce((total, digit, index) => {
      let permuted = digit;
      for (let step = 0; step < index % 8; step++) permuted = PERMUTATION[permuted] ?? 0;
      return multiply(total, permuted);
    }, 0);
  return check === 0;
}

/** The check digits of an IBAN: the number, rearranged, leaves 1 when divided by 97. */
export function passesIban(text: string): boolean {
  const compact = text.replace(/\s/g, '');
  let remainder = 0;
  for (const character of compact.slice(4) + compact.slice(0, 4)) {
    const value = parseInt(character, 36);
    remainder = (remainder * (value > 9 ? 100 : 10) + value) % 97;
  }
  return remainder === 1;
}

const CODE_NAME = String.raw`\b(?:otp|one[- ]?time[- ](?:code|password|passcode|pin)|(?:verification|security|2fa|mfa|login|auth(?:entication)?|sms|confirmation)[- ]code)`;
const IS = String.raw`["'\x60]?\s{0,3}(?:(?:is|was|=|:)\s{0,3}){0,2}["'\x60]?`;

export const NUMBER_RULES: Rule[] = [
  {
    kind: 'one-time code',
    regex: new RegExp(
      String.raw`${CODE_NAME}${IS}(?<secret>[0-9]{3}[ -]?[0-9]{1,5})(?![\w-]|\.[0-9])`,
      'dgi',
    ),
  },
  {
    // "482913 is your verification code"
    kind: 'one-time code',
    regex: new RegExp(
      String.raw`(?<![\w.]|(?<!\bG)-)(?<secret>[0-9]{4,8})(?= (?:is|as) (?:your|my|the) (?:\w{1,20} ){0,3}?(?:code|otp)\b)`,
      'dgi',
    ),
  },
  {
    kind: 'one-time code',
    regex: /\bmy code is (?<secret>[0-9]{6})(?=[.,!]|\s*$)/dgim,
  },
  {
    kind: 'password',
    regex: new RegExp(
      String.raw`(?<![\w-])pin(?: ?code)?${IS}(?<secret>[0-9]{4,8})(?![\w-]|\.[0-9])`,
      'dgi',
    ),
  },
  {
    kind: 'card number',
    regex:
      /(?<![\w.-])(?:(?:4[0-9]{3}|5[1-5][0-9]{2}|2[2-7][0-9]{2}|6[045][0-9]{2})([ -]?)[0-9]{4}\1[0-9]{4}\1[0-9]{4}|3[47][0-9]{2}([ -]?)[0-9]{6}\2[0-9]{5})(?![\w-]|\.[0-9])/g,
    accept: ([match]) => passesLuhn(match),
  },
  {
    kind: 'card number',
    regex: new RegExp(String.raw`\b(?:cvv2?|cvc2?)${IS}(?<secret>[0-9]{3,4})(?![\w.-])`, 'dgi'),
  },
  {
    kind: 'bank account',
    regex:
      /(?<![A-Za-z0-9])[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?(?![A-Za-z0-9])/g,
    accept: ([match]) => passesIban(match),
  },
  {
    // Aadhaar: twelve digits. In groups of four the check digit is enough; in a row it could be
    // any id, so then the name has to be near.
    kind: 'ID number',
    regex: /(?<![\w.+-]|[0-9] )[2-9][0-9]{3}([ -]?)[0-9]{4}\1[0-9]{4}(?![\w-]| [0-9]|\.[0-9])/g,
    accept: (match, before) =>
      /a{1,2}dhaa?r|uidai/i.test(before) || (match[1] !== '' && passesVerhoeff(match[0])),
  },
  {
    // Numbers without a usable check, only after their name: US SSN, Dutch BSN, Indian PAN.
    kind: 'ID number',
    regex:
      /\b(?:ssn|social security(?: number)?|bsn|burgerservicenummer)\W{0,3}(?:is\W{0,3})?(?<secret>[0-9]{3}-?[0-9]{2}-?[0-9]{3,4})(?![\w-])/dgi,
  },
  {
    kind: 'ID number',
    regex:
      /\b(?:PAN|pan)(?: (?:card|number|no\.?)){0,2}\W{0,3}(?:is\W{0,3})?(?<secret>[A-Z]{5}[0-9]{4}[A-Z])\b/dg,
  },
];
