// How Lurad compares CSS custom property values with UIArc's defaults without storing them:
// each default is kept only as the SHA-256 of "<name>:<normalised value>".
//
// Normalising drops comments, case and spacing differences and writes every number in one form
// (0.25 and .25 match), so reformatting an Arc value does not get it past the rule.
import { createHash } from 'node:crypto';

/** @param {string} value */
export function normalizeTokenValue(value) {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*([(),/])\s*/g, '$1')
    .replace(/-?\d*\.?\d+(?:e-?\d+)?/g, (number) => String(Number(number)));
}

/**
 * @param {string} name a custom property name, with its leading dashes
 * @param {string} value
 */
export function tokenValueHash(name, value) {
  return createHash('sha256')
    .update(`${name.toLowerCase()}:${normalizeTokenValue(value)}`)
    .digest('hex');
}
