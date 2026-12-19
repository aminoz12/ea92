import 'server-only'
import { cookies, headers } from 'next/headers'

// ---------------------------------------------------------------------------
//  "Which of these parts fit the customer's exact car?"
//
//  TecDoc gives the parts of a vehicle TYPE; when the customer was identified
//  by their plate we also know the car's VIN, and VIN Parts (the makers' own
//  data, J.D. Power) gives the original part number for that exact car. The
//  articles that carry it, or a number it replaces, are the exact ones.
//
//  Which of the car's part families hold a part type: VIN Parts tags each
//  family with its TecDoc part type, so the catalogue's part type picks them;
//  VINPARTS_ALSO lists the few parts tagged differently.
//
//  Anything missing (no VIN, other vehicle type, VIN Parts not configured,
//  down, a maker it does not cover) means "no precise answer": the page then
//  shows the TecDoc list and says why when the customer can do something
//  about it (enter their plate). It never blocks a sale.
// ---------------------------------------------------------------------------

import { articlesWithOeNumbers, oeKey } from '../integrations/autoprecision/catalog.server'
import { isVin } from '../integrations/vehicle'
import { isVinPartsConfigured, vinPartsOriginalParts, vinPartsVehicle, type OePart, type VinPartsFamily } from '../integrations/vinparts.server'
import { takeHit } from '../rateLimit.server'
import { PRECISE_FIT } from './config'
import { agreed, positionFromLevels, type Position } from './position'
import { VINPARTS_ALSO } from './partTypes'
import { openVehicle, VEHICLE_COOKIE } from './vehicleCookie.server'

/** Families asked for one part type at most (front and rear, left and right, housing and cartridge…). */
const MAX_FAMILIES = 12

export type NoFitReason =
  /** No VIN for this vehicle type: picked by make and model, or remembered by the browser without one. */
  | 'no-vehicle'
  | 'not-configured'
  /** VIN Parts does not have this car: unknown VIN, or a maker it does not cover for France. */
  | 'vehicle-unknown'
  /** None of the car's part families is of this part type. */
  | 'unmapped'
  /** The families have no original number for this car. */
  | 'no-numbers'
  | 'limited'
  /** VIN Parts or the catalogue failed. */
  | 'unavailable'
  /** No list to filter (catalogue down or empty). */
  | 'empty'

export type PreciseFit =
  /**
   * The exact articles (tokens) among the list, each with the position the
   * makers' data gives its original part (front / rear), when it does.
   */
  | { status: 'exact'; tokens: Set<string>; positions: Map<string, Position> }
  /** VIN Parts answered, but none of the articles of the list carries the original number. */
  | { status: 'no-match' }
  /** No precise answer: show the list as it is. */
  | { status: 'none'; reason: NoFitReason }

/** The car's part families that hold one catalogue part type. */
export function familiesFor(genartId: number, families: VinPartsFamily[]): VinPartsFamily[] {
  const also = VINPARTS_ALSO[genartId]
  const partTypes = new Set([genartId, ...(also?.partTypes ?? [])])
  const codes = new Set(also?.families ?? [])
  return families.filter((f) => (f.genart !== undefined && partTypes.has(f.genart)) || codes.has(f.code)).slice(0, MAX_FAMILIES)
}

// Answers already given in this server instance: browsing filters and pages of
// one list must not count as new lookups for the visitor.
const recent = new Map<string, { at: number; parts: OePart[]; reason?: NoFitReason }>()
const RECENT_MS = 15 * 60_000
let warnedNotConfigured = false

const none = (reason: NoFitReason, carId: number, genartId: number): PreciseFit => {
  // Server log only (Vercel → Logs): why a list was not narrowed down. Never the VIN.
  if (reason !== 'no-vehicle' && reason !== 'not-configured') console.info(`[precise-fit] car ${carId}, part type ${genartId}: ${reason}`)
  return { status: 'none', reason }
}

export async function preciseFit(carId: number, genartId: number): Promise<PreciseFit> {
  if (!isVinPartsConfigured()) {
    if (!warnedNotConfigured) console.warn('[precise-fit] VINPARTS_PRINCIPAL / VINPARTS_SECRET missing: the catalogue shows every TecDoc part')
    warnedNotConfigured = true
    return none('not-configured', carId, genartId)
  }
  const vehicle = openVehicle((await cookies()).get(VEHICLE_COOKIE)?.value)
  // The VIN belongs to the vehicle type it was found with: on another type's pages it says nothing.
  if (!vehicle || vehicle.ktype !== carId || !isVin(vehicle.vin)) return none('no-vehicle', carId, genartId)

  const key = `${vehicle.vin}|${genartId}`
  const seen = recent.get(key)
  let parts = seen && Date.now() - seen.at < RECENT_MS ? seen.parts : null
  if (seen && parts && seen.reason) return none(seen.reason, carId, genartId)
  if (!parts) {
    const h = await headers()
    const visitor = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip')?.trim() || 'unknown'
    const rules = PRECISE_FIT.perVisitor.map((r) => ({ limit: r.limit, windowMs: r.windowMinutes * 60_000 }))
    if (!takeHit(`vinparts:${visitor}`, rules).ok) return none('limited', carId, genartId)
    let reason: NoFitReason | undefined
    try {
      const car = await vinPartsVehicle(vehicle.vin, vehicle.firstRegistration)
      const families = car.known ? familiesFor(genartId, car.families) : []
      if (!car.known) reason = 'vehicle-unknown'
      else if (!families.length) reason = 'unmapped'
      parts = car.known && families.length ? await vinPartsOriginalParts(vehicle.vin, car, families) : []
    } catch (err) {
      console.error('[precise-fit] VIN Parts lookup failed', err instanceof Error ? err.message : err)
      return none('unavailable', carId, genartId)
    }
    recent.set(key, { at: Date.now(), parts, reason })
    if (recent.size > 2000) for (const [k, v] of recent) if (Date.now() - v.at >= RECENT_MS) recent.delete(k)
    if (reason) return none(reason, carId, genartId)
  }
  if (!parts.length) return none('no-numbers', carId, genartId)

  try {
    const carried = await articlesWithOeNumbers(carId, genartId, [...new Set(parts.map((p) => p.number))])
    if (!carried.size) return { status: 'no-match' }
    // Where each original number goes on this car, from the names the makers' data gives its family.
    const whereOf = new Map<string, Position[]>()
    for (const p of parts) {
      const n = oeKey(p.number)
      whereOf.set(n, [...(whereOf.get(n) ?? []), positionFromLevels(p.where)])
    }
    const positions = new Map<string, Position>()
    for (const [token, numbers] of carried) positions.set(token, agreed(numbers.flatMap((n) => whereOf.get(n) ?? [])))
    return { status: 'exact', tokens: new Set(carried.keys()), positions }
  } catch (err) {
    console.error('[precise-fit] catalogue unavailable', err)
    return none('unavailable', carId, genartId)
  }
}
