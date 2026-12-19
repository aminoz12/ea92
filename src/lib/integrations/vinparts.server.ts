import 'server-only'
import { createHash, createHmac } from 'node:crypto'
import { unstable_cache } from 'next/cache'
import { SITE } from '../site'

// ---------------------------------------------------------------------------
//  VIN Parts (J.D. Power / Autovista) — the car makers' data, asked by VIN.
//
//  Why: TecDoc lists every part that fits a vehicle TYPE (dozens of brake pad
//  sets for a Fiat 500 1.2). VIN Parts knows the exact car as it left the
//  factory and gives the original part number for it. The shop then keeps the
//  TecDoc articles that carry that original number: same car, the right part,
//  still several brands to choose from.
//
//  Calls (Integration Guide v0.0.2, September 2026; checked live 19 Dec 2026):
//   1. GET  /repair/mastercodes/{country}/{vin}?language&controllerName&controllerAddress
//      → the vehicle and its part families ("mastercodes"), each with the
//        TecDoc part type it belongs to (`genart`). A VIN that fits several
//        models answers with `headmodels` instead; the call is then repeated
//        with &headmodel=<code>.
//   2. POST /repair/parts/{country}/{vin}?language   {"mastercodes":[…]}
//      → per family, the original part(s) of this car and the numbers they replace.
//  Both are metered and billed separately: every answer is kept 30 days.
//
//  Each request is signed (HMAC-SHA256) with the account's principal and secret;
//  see `signature` below, checked against the guide's worked example.
//
//  The original numbers never leave the server: they only select articles
//  (see the owner's rule in lib/shop/articleToken.server.ts).
//
//  Env: VINPARTS_PRINCIPAL, VINPARTS_SECRET, VINPARTS_API_URL (optional).
// ---------------------------------------------------------------------------

const DEFAULT_URL = 'https://repair.api.jdpower.com'
const COUNTRY = 'FR'
const LANGUAGE = 'FR'
const THIRTY_DAYS = 30 * 24 * 3600
const ONE_DAY_MS = 24 * 3600_000

export class VinPartsError extends Error {
  constructor(
    message: string,
    public status?: number,
    /** The API's own code, "RW-…". */
    public code?: string,
  ) {
    super(message)
  }
}

/**
 * A value pasted in a hosting form often keeps its quotes or a trailing space /
 * line break: not part of the login. Same for a "\$" copied from a .env file,
 * where the "$" of a value has to be escaped: the hosting form takes it literally.
 */
const clean = (raw: string | undefined) =>
  (raw ?? '')
    .trim()
    .replace(/^(["'])(.*)\1$/s, '$2')
    .trim()
    .replace(/\\\$/g, '$')
const credentials = () => ({ principal: clean(process.env.VINPARTS_PRINCIPAL), secret: clean(process.env.VINPARTS_SECRET) })

export const isVinPartsConfigured = () => {
  const { principal, secret } = credentials()
  return Boolean(principal && secret)
}

const baseUrl = () => {
  const raw = (process.env.VINPARTS_API_URL ?? '').trim().replace(/\/+$/, '')
  if (!raw) return DEFAULT_URL
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
}

/** For the check page: what the raw values look like, never the values. */
export function vinPartsCredentialShape() {
  const shape = (raw: string | undefined) => ({
    set: Boolean(raw),
    length: raw?.length ?? 0,
    lengthUsed: clean(raw).length,
    hadQuotesOrSpaces: Boolean(raw) && clean(raw) !== raw,
  })
  return { principal: shape(process.env.VINPARTS_PRINCIPAL), secret: shape(process.env.VINPARTS_SECRET), apiHost: new URL(baseUrl()).host }
}

/**
 * Who asks, as the API requires on every vehicle lookup: the shop's name and
 * address. Plain ASCII only: an accent or a comma makes their server answer
 * HTTP 500 (seen 19 Dec 2026).
 */
const ascii = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const controller = () => ({ controllerName: ascii(SITE.name), controllerAddress: ascii(`${SITE.street} ${SITE.postalCode} ${SITE.city}`) })

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
/** The API chains its HMACs on their hexadecimal text, not on the raw bytes. */
const hmac = (key: string, data: string) => createHmac('sha256', key).update(data, 'utf8').digest('hex')

/**
 * The request signature. The query is signed with its plain values, sorted by
 * name, and sent percent-encoded (%20 for a space: a "+" is refused). A POST
 * is signed like a GET: its body is not part of the signature.
 */
function signature(method: 'GET' | 'POST', path: string, query: [string, string][], date: string, principal: string, secret: string) {
  const plainQuery = query.map(([k, v]) => `${k}=${v}`).join('&')
  const canonical = `${[method, encodeURIComponent(path), encodeURIComponent(plainQuery), `x-avh-date:${date}`, 'x-avh-date;'].join('\n')}\n`
  const day = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`
  const toSign = ['hmac-sha256', date, `${day}/${principal}/${path}/av-request-signature`, sha256(canonical)].join('\n')
  return hmac(hmac(hmac(secret, path), date), toSign)
}

interface ApiError {
  errorCode?: string
  errorDescription?: string
}

async function request<T>(method: 'GET' | 'POST', path: string, params: Record<string, string>, body: unknown, timeoutMs: number): Promise<{ status: number; data: T & ApiError }> {
  const { principal, secret } = credentials()
  if (!principal || !secret) throw new VinPartsError('VIN Parts non configuré')
  const query = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  // "20261219T101500Z": the API refuses a request dated more than 15 minutes off.
  const date = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const signed = signature(method, path, query, date, principal, secret)
  let res: Response
  try {
    res = await fetch(`${baseUrl()}${path}?${query.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`, {
      method,
      headers: {
        'x-avh-realm': 'api',
        'x-avh-date': date,
        Authorization: `AV-hmac-sha256 Principal=${principal}, SignedHeaders=x-avh-date, Signature=${signed}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      // Kept by unstable_cache below, trimmed: the full answer of a vehicle is 150–200 kB.
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw new VinPartsError(`VIN Parts injoignable (${err instanceof Error ? err.message : 'erreur réseau'})`)
  }
  const data = (await res.json().catch(() => ({}))) as T & ApiError
  return { status: res.status, data }
}

/** The API's own words for a failure, short, and never with the account or the VIN in them. */
function failure(action: string, status: number, data: ApiError, vin: string) {
  const { principal } = credentials()
  const said = (data.errorDescription ?? '')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .split(vin)
    .join('[VIN]')
    .split(principal)
    .join('[compte]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)
  return new VinPartsError(`VIN Parts ${action} : HTTP ${status} ${data.errorCode ?? ''} ${said}`.trim(), status, data.errorCode)
}

/**
 * "This car is not in their data": VIN not found (RW-4001), no repair data
 * (RW-4002), no data for the market (RW-4004), a VIN they call invalid
 * (RW-1005), or a maker they do not cover for France (RW-9000 "We are
 * currently not supporting manufacturer LAND ROVER repair data for FR").
 */
const notCovered = (data: ApiError) =>
  ['RW-4001', 'RW-4002', 'RW-4004', 'RW-1005'].includes(data.errorCode ?? '') || (data.errorCode === 'RW-9000' && /not supporting manufacturer/i.test(data.errorDescription ?? ''))

/** One part family of a vehicle. */
export interface VinPartsFamily {
  /** The mastercode. */
  code: string
  /** French name, e.g. "Jeu de plaquettes de frein avant". */
  name: string
  /** TecDoc part type (generic article), when the API gives one. */
  genart?: number
  /** Where the family sits, most precise first: "Freins avant", then "Train avant" for the two axle groups. */
  where: string[]
}

export type VinPartsVehicle =
  | {
      known: true
      /** Their code of the model, only when the VIN fits several and one was picked: sent back with the parts request. */
      headmodel?: string
      /** TecDoc vehicle types they give for this car (can be empty). */
      ktypes: number[]
      families: VinPartsFamily[]
    }
  /** Not in their data, or the VIN fits several models and the registration date does not pick one. */
  | { known: false; why: 'not-covered' | 'several-models' }

interface RawMastercode {
  code?: string
  description?: string
  genart?: string | number
  group?: { code?: string; description?: string }
  subgroup?: { code?: string; description?: string }
}
interface RawVehicleAnswer {
  mastercodes?: RawMastercode[]
  technicalVehicles?: { code?: string; ktypNo?: number[] }[]
  headmodels?: { code?: string; productionFrom?: string; productionTo?: string }[]
}

/** Their groups 4 and 5 are the front and rear axle; the other groups are body sections ("Avant", "Milieu"…), not a fitting position. */
const AXLE_GROUPS = new Set(['4', '5'])

/** A lookup can take 7 s (Fiat 500, 19 Dec 2026). */
const VEHICLE_TIMEOUT_MS = 20_000

class NotCovered extends Error {
  constructor(public why: 'not-covered' | 'several-models') {
    super(why)
  }
}

/** One or two calls: the vehicle and its part families. Throws NotCovered when the car is not in their data. */
async function loadVehicle(vin: string, firstRegistration: string): Promise<Extract<VinPartsVehicle, { known: true }>> {
  const path = `/repair/mastercodes/${COUNTRY}/${vin}`
  const params = { language: LANGUAGE, ...controller() }
  let answer = await request<RawVehicleAnswer>('GET', path, params, undefined, VEHICLE_TIMEOUT_MS)
  let headmodel: string | undefined
  if (answer.status === 200 && answer.data.headmodels?.length) {
    // Several models for this VIN: the one that was in production when the car was first registered, if only one was.
    const fits = /^\d{4}-\d{2}-\d{2}$/.test(firstRegistration)
      ? answer.data.headmodels.filter((h) => h.code && (!h.productionFrom || h.productionFrom <= firstRegistration) && (!h.productionTo || h.productionTo >= firstRegistration))
      : []
    if (fits.length !== 1) throw new NotCovered('several-models')
    headmodel = fits[0].code
    answer = await request<RawVehicleAnswer>('GET', path, { ...params, headmodel: headmodel as string }, undefined, VEHICLE_TIMEOUT_MS)
  }
  if (answer.status !== 200) {
    if (notCovered(answer.data)) throw new NotCovered('not-covered')
    throw failure('véhicule', answer.status, answer.data, vin)
  }
  const families: VinPartsFamily[] = []
  for (const m of answer.data.mastercodes ?? []) {
    if (!m.code) continue
    const genart = Number(m.genart)
    families.push({
      code: m.code,
      name: (m.description ?? '').trim(),
      genart: Number.isInteger(genart) && genart > 0 ? genart : undefined,
      where: [m.subgroup?.description, AXLE_GROUPS.has(m.group?.code ?? '') ? m.group?.description : undefined].map((t) => (t ?? '').trim()).filter(Boolean),
    })
  }
  const vehicles = answer.data.technicalVehicles ?? []
  return { known: true, headmodel, ktypes: [...new Set(vehicles.flatMap((v) => v.ktypNo ?? []))], families }
}

/** A car's part families do not change: kept 30 days per VIN. Failures and "not covered" are not kept here. */
const cachedVehicle = unstable_cache(loadVehicle, ['vinparts-vehicle-v1'], { revalidate: THIRTY_DAYS })

// "Not covered" is remembered one day per server instance: their coverage can
// grow, and a brand-new car can appear in their data.
const uncovered = new Map<string, { at: number; why: 'not-covered' | 'several-models' }>()

/**
 * The vehicle of a VIN with its part families. `firstRegistration`
 * (YYYY-MM-DD, from the plate lookup) only serves when the VIN fits several models.
 */
export async function vinPartsVehicle(vin: string, firstRegistration = ''): Promise<VinPartsVehicle> {
  const seen = uncovered.get(vin)
  if (seen && Date.now() - seen.at < ONE_DAY_MS) return { known: false, why: seen.why }
  try {
    return await cachedVehicle(vin, firstRegistration)
  } catch (err) {
    // unstable_cache hands the error back as thrown; `name`-free check so a rebuilt class still matches.
    const why = err instanceof NotCovered ? err.why : err instanceof Error && (err.message === 'not-covered' || err.message === 'several-models') ? err.message : null
    if (!why) throw err
    if (uncovered.size > 5000) uncovered.clear()
    uncovered.set(vin, { at: Date.now(), why })
    return { known: false, why }
  }
}
/** Same, never from the cache (check page). */
export async function vinPartsVehicleFresh(vin: string, firstRegistration = ''): Promise<VinPartsVehicle> {
  try {
    return await loadVehicle(vin, firstRegistration)
  } catch (err) {
    if (err instanceof NotCovered) return { known: false, why: err.why }
    throw err
  }
}

/** One original part of the exact car. Server side only (the owner's rule: numbers never reach a customer). */
export interface OePart {
  /** The original number, or one it replaces (many aftermarket articles still list the older one). */
  number: string
  /** What the maker's data calls its family, most precise first. Says front / rear. */
  where: string[]
}

interface RawPartsAnswer {
  parts?: { mastercode?: string; matchingParts?: { oemCode?: string; partNumber?: string; superseeded_parts?: string[] }[] }[]
}

/** One call: the original parts of these families for this exact car. */
async function loadParts(vin: string, headmodel: string, familiesJson: string): Promise<OePart[]> {
  const families = JSON.parse(familiesJson) as { code: string; where: string[] }[]
  const params: Record<string, string> = { language: LANGUAGE }
  if (headmodel) params.headmodel = headmodel
  const { status, data } = await request<RawPartsAnswer>('POST', `/repair/parts/${COUNTRY}/${vin}`, params, { mastercodes: families.map((f) => f.code) }, 12_000)
  if (status !== 200) {
    if (notCovered(data)) return []
    throw failure('pièces', status, data, vin)
  }
  const whereOf = new Map(families.map((f) => [f.code, f.where]))
  const found = new Map<string, OePart>()
  for (const p of data.parts ?? []) {
    const where = whereOf.get(p.mastercode ?? '') ?? []
    // When a family comes back with several parts (each under a condition we cannot check), all of them count.
    for (const m of p.matchingParts ?? [])
      for (const raw of [m.partNumber, m.oemCode, ...(m.superseeded_parts ?? [])]) {
        const number = (raw ?? '').trim()
        if (number) found.set(`${number}|${where.join('|')}`, { number, where })
      }
  }
  return [...found.values()]
}

const cachedParts = unstable_cache(loadParts, ['vinparts-parts-v1'], { revalidate: THIRTY_DAYS })

/**
 * Original parts of some families of one exact vehicle. A car's original
 * parts do not change: kept 30 days per VIN and set of families. Failures are not kept.
 */
export function vinPartsOriginalParts(vin: string, vehicle: Extract<VinPartsVehicle, { known: true }>, families: VinPartsFamily[], fresh = false): Promise<OePart[]> {
  const asked = JSON.stringify(families.map((f) => ({ code: f.code, where: [f.name, ...f.where] })).sort((a, b) => (a.code < b.code ? -1 : 1)))
  return (fresh ? loadParts : cachedParts)(vin, vehicle.headmodel ?? '', asked)
}

/**
 * For the check page: does the API accept the signature from this server?
 * Asked with a VIN the API itself calls invalid, so nothing is looked up:
 * HTTP 400 RW-1005 = signature accepted, HTTP 401 = refused.
 */
export async function vinPartsSignIn(): Promise<{ http: number | null; code?: string; accepted: boolean; ms: number; error?: string }> {
  const t = Date.now()
  try {
    const { status, data } = await request<object>('GET', `/repair/mastercodes/${COUNTRY}/WMIVDS12345678901`, { language: LANGUAGE, ...controller() }, undefined, 12_000)
    return { http: status, code: data.errorCode, accepted: status !== 401 && status !== 403, ms: Date.now() - t }
  } catch (err) {
    return { http: null, accepted: false, ms: Date.now() - t, error: err instanceof Error ? err.message : 'network error' }
  }
}
