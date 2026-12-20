'use client'

import { useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Icon } from '@/components/ui/Icon'
import { findPartTypes } from '@/lib/shop/partSearch'

// ---------------------------------------------------------------------------
//  The parts of one vehicle, three ways in:
//   - a search box that filters the part types as the customer types;
//   - the most requested part types, each with a real photo;
//   - the families, each with a picture; opening one lists its part types by
//     sub-group, with the other families one tap away.
//  The open family lives in the address (?famille=…) so the browser's back
//  button and a shared link bring it back.
// ---------------------------------------------------------------------------

interface PartType {
  id: number
  name: string
}
export interface BrowserFamily {
  id: number
  name: string
  count: number
  /** Illustration or photo, rendered by the server; fills its box. */
  picture: ReactNode
  groups: { name: string; types: PartType[] }[]
}
export interface BrowserWanted extends PartType {
  picture: ReactNode
}

const FRAME = 'overflow-hidden rounded-xl bg-white ring-1 ring-gray-200'
const GRID = '-mb-px -mr-px grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'

/** The picture's place in a tile: always 4:3, whatever the picture's own proportions. */
const PictureBox = ({ children }: { children: ReactNode }) => (
  <span className="relative block aspect-[4/3] transition-transform duration-300 group-hover:scale-105">
    <span className="absolute inset-0">{children}</span>
  </span>
)

/** "Chauffage/Ventilation/Climatisation" may break after a slash. */
const breakable = (name: string) => name.replace(/\//g, '/\u200b')

/**
 * The catalogue cuts a family into many small groups ("Frein à disque › Disque
 * de frein", one part type). Shown by their first level instead, and the
 * groups of one or two part types together at the end.
 */
function tidyGroups(family: BrowserFamily): { name: string; types: PartType[] }[] {
  const merged = new Map<string, PartType[]>()
  for (const g of family.groups) {
    const top = g.name.split(' › ')[0]
    merged.set(top, [...(merged.get(top) ?? []), ...g.types])
  }
  const byName = (a: PartType, b: PartType) => a.name.localeCompare(b.name, 'fr')
  const groups = [...merged].map(([name, types]) => ({ name: name === family.name ? 'Général' : name, types: types.sort(byName) }))
  const small = groups.filter((g) => g.types.length <= 2)
  if (groups.length <= 3 || small.length < 2) return groups
  return [...groups.filter((g) => g.types.length > 2), { name: 'Autres pièces', types: small.flatMap((g) => g.types).sort(byName) }]
}
// Hairlines are each cell's own right/bottom border; the list overhangs the frame by 1px so the outer ones are clipped.
const CELL = 'border-b border-r border-gray-200'

function PartTypeLinks({ carId, types, familyOf }: { carId: number; types: PartType[]; familyOf?: Map<number, string> }) {
  return (
    <div className={FRAME}>
      <ul className="-mb-px -mr-px grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
        {types.map((t) => (
          <li key={t.id} className={CELL}>
            <Link href={`/pieces/${carId}/${t.id}`} className="group flex h-full items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50">
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold leading-snug text-gray-900 group-hover:text-secondary-600">{t.name}</span>
                {familyOf?.get(t.id) && <span className="mt-0.5 block text-[13px] leading-snug text-gray-500">{familyOf.get(t.id)}</span>}
              </span>
              <Icon name="chevron-right" strokeWidth={2.4} className="h-4 w-4 shrink-0 text-gray-400 group-hover:text-secondary-600" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function FamilyBrowser({
  carId,
  carName,
  families,
  wanted,
  initialQuery = '',
}: {
  carId: number
  /** "Volkswagen T-Roc", for the headings. */
  carName: string
  families: BrowserFamily[]
  wanted: BrowserWanted[]
  initialQuery?: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [query, setQuery] = useState(initialQuery)

  const { all, familyOf } = useMemo(() => {
    const types = new Map<number, PartType>()
    const names = new Map<number, string>()
    for (const f of families)
      for (const g of f.groups)
        for (const t of g.types)
          if (!types.has(t.id)) {
            types.set(t.id, t)
            names.set(t.id, f.name)
          }
    return { all: [...types.values()], familyOf: names }
  }, [families])

  const words = query.replace(/\s+/g, ' ').trim()
  const search = useMemo(() => (words.length >= 2 ? findPartTypes(words, all) : null), [words, all])
  const open = families.find((f) => String(f.id) === params.get('famille')) ?? null
  const openGroups = useMemo(() => (open ? tidyGroups(open) : []), [open])

  /** Opens a family (or the grid of all of them) without a round trip to the server. */
  const show = (id: number | null) => (e: MouseEvent) => {
    e.preventDefault()
    setQuery('')
    window.history.pushState(null, '', id ? `${pathname}?famille=${id}` : pathname)
    requestAnimationFrame(() => document.getElementById('families')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  return (
    <>
      <form
        role="search"
        className="relative mt-5"
        onSubmit={(e) => {
          e.preventDefault()
          // The words name one part type: straight to its parts.
          if (search?.exact) router.push(`/pieces/${carId}/${search.exact.id}`)
        }}
      >
        <label htmlFor="part-filter" className="sr-only">
          Rechercher une pièce pour ce véhicule
        </label>
        <Icon name="search" strokeWidth={2.2} className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-500" />
        <input
          id="part-filter"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value.slice(0, 60))}
          autoComplete="off"
          enterKeyHint="search"
          placeholder="Quelle pièce cherchez-vous ?"
          className="h-14 w-full rounded-xl border-2 border-gray-900 bg-white pl-12 pr-12 text-base font-semibold text-gray-900 placeholder:font-normal placeholder:text-gray-500 focus:border-secondary-600 focus:outline-none focus:ring-2 focus:ring-secondary-600/30 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Effacer la recherche"
            className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900"
          >
            <Icon name="x" strokeWidth={2.4} className="h-5 w-5" />
          </button>
        )}
      </form>

      {search ? (
        <section className="mt-6" aria-labelledby="search-results" aria-live="polite">
          <h2 id="search-results" className="font-display text-xl font-bold text-gray-900">
            {search.matches.length > 0
              ? search.approximate
                ? `Les plus proches de « ${words} »`
                : `${search.matches.length} type${search.matches.length > 1 ? 's' : ''} de pièce pour « ${words} »`
              : `Rien trouvé pour « ${words} »`}
          </h2>
          {search.matches.length > 0 ? (
            <div className="mt-3">
              <PartTypeLinks carId={carId} types={search.matches} familyOf={familyOf} />
            </div>
          ) : (
            <p className="mt-2 max-w-3xl text-gray-600">
              Aucun type de pièce ne porte ce nom pour votre {carName}. Essayez un autre mot (« plaquettes », « filtre à huile », « amortisseur »), parcourez les familles, ou écrivez-nous :
              nous trouvons la pièce pour vous.
            </p>
          )}
          <button type="button" onClick={() => setQuery('')} className="mt-4 text-sm font-semibold text-gray-900 underline underline-offset-4 hover:text-secondary-600">
            Voir toutes les familles
          </button>
        </section>
      ) : (
        <>
          {!open && wanted.length > 0 && (
            <section className="mt-8" aria-labelledby="most-wanted">
              <h2 id="most-wanted" className="font-display text-xl font-bold text-gray-900">
                Les plus demandées
              </h2>
              <div className={`mt-3 ${FRAME}`}>
                <ul className={GRID}>
                  {wanted.map((t) => (
                    <li key={t.id} className={CELL}>
                      <Link href={`/pieces/${carId}/${t.id}`} className="group flex h-full flex-col p-3 hover:bg-gray-50 sm:p-4">
                        <PictureBox>{t.picture}</PictureBox>
                        <span className="mt-3 text-[15px] font-semibold leading-snug text-gray-900 group-hover:text-secondary-600">{t.name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          <section id="families" className="mt-10 scroll-mt-28" aria-labelledby="families-title">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h2 id="families-title" className="font-display text-xl font-bold text-gray-900">
                {open ? breakable(open.name) : 'Toutes les familles'}
                {open && <span className="ml-2 text-base font-semibold text-gray-500">{open.count}</span>}
              </h2>
              {open && (
                <a href={pathname} onClick={show(null)} className="text-sm font-semibold text-gray-900 underline underline-offset-4 hover:text-secondary-600">
                  Toutes les familles
                </a>
              )}
            </div>

            {!open ? (
              <div className={`mt-3 ${FRAME}`}>
                <ul className={GRID}>
                  {families.map((f) => (
                    <li key={f.id} className={CELL}>
                      <a href={`${pathname}?famille=${f.id}`} onClick={show(f.id)} className="group flex h-full flex-col p-3 hover:bg-gray-50 sm:p-4">
                        <PictureBox>{f.picture}</PictureBox>
                        <span className="mt-3 break-words font-display text-base font-bold leading-tight text-gray-900 group-hover:text-secondary-600 sm:text-lg">{breakable(f.name)}</span>
                        <span className="mt-0.5 text-[13px] text-gray-500">
                          {f.count} type{f.count > 1 ? 's' : ''} de pièce
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="mt-3 lg:grid lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-6">
                {/* A row to swipe on phones, a column that stays in view on desktop. */}
                <nav aria-label="Familles de pièces" className="-mx-4 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overflow-x-hidden lg:rounded-xl lg:bg-white lg:pb-0 lg:ring-1 lg:ring-gray-200">
                  <ul className="flex w-max gap-2 lg:block lg:w-auto lg:divide-y lg:divide-gray-200">
                    {families.map((f) => {
                      const active = f.id === open.id
                      return (
                        <li key={f.id}>
                          <a
                            href={`${pathname}?famille=${f.id}`}
                            onClick={show(f.id)}
                            aria-current={active ? 'true' : undefined}
                            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-semibold leading-tight ring-1 lg:rounded-none lg:border-l-4 lg:py-2.5 lg:ring-0 ${
                              active
                                ? 'bg-gray-900 text-white ring-gray-900 lg:border-secondary-600 lg:bg-gray-50 lg:text-gray-900'
                                : 'bg-white text-gray-700 ring-gray-200 hover:text-secondary-600 lg:border-transparent lg:hover:bg-gray-50'
                            }`}
                          >
                            <span className="block h-11 w-11 shrink-0 rounded-md bg-white p-0.5">{f.picture}</span>
                            <span className="whitespace-nowrap lg:min-w-0 lg:flex-1 lg:whitespace-normal lg:break-words">{breakable(f.name)}</span>
                            <span className={`hidden text-[13px] font-semibold lg:inline ${active ? 'text-gray-900' : 'text-gray-400'}`}>{f.count}</span>
                          </a>
                        </li>
                      )
                    })}
                  </ul>
                </nav>

                <div className="mt-2 space-y-6 lg:mt-0">
                  {openGroups.map((g) => (
                    <div key={g.name}>
                      {/* One group only: the family's title above says it all. */}
                      {openGroups.length > 1 && (
                        <h3 className="mb-2 flex items-baseline gap-2 font-display text-base font-bold leading-tight text-gray-900">
                          {breakable(g.name)}
                          <span className="text-sm font-semibold text-gray-400">{g.types.length}</span>
                        </h3>
                      )}
                      <PartTypeLinks carId={carId} types={g.types} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </>
  )
}
