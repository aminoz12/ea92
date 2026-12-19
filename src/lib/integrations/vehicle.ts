// ---------------------------------------------------------------------------
//  Vehicle identification — shared (client-safe) part.
//  The server lookup lives in vehicle.server.ts.
// ---------------------------------------------------------------------------

import type { PublicProduct, Vehicle } from '../shop/types'

// French SIV plate: AA-123-BB (letters I, O and U are never issued).
const PLATE_LETTER = '[A-HJ-NP-TV-Z]'
export const FRENCH_PLATE_RE = new RegExp(`^${PLATE_LETTER}{2}-[0-9]{3}-${PLATE_LETTER}{2}$`)

export const isValidFrenchPlate = (value: string) => FRENCH_PLATE_RE.test(value)

/** 17 characters, letters and digits, never I, O or Q: what a VIN looks like. */
export const isVin = (value: string) => /^[A-HJ-NPR-Z0-9]{17}$/.test(value)

/** Normalise what the customer types into the AA-123-BB shape. */
export function formatPlate(raw: string) {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7)
  return [c.slice(0, 2), c.slice(2, 5), c.slice(5, 7)].filter(Boolean).join('-')
}

export const vehicleLabel = (v: Pick<Vehicle, 'make' | 'model' | 'version'>) =>
  `${v.make} ${v.model} ${v.version}`

/** Demo compatibility check — the real one comes from the catalogue API. */
export function isCompatible(product: Pick<PublicProduct, 'fits'>, vehicle?: Vehicle | null) {
  if (!vehicle) return undefined
  return product.fits === 'all' || product.fits.includes(vehicle.key)
}
