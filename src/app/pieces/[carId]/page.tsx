import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { Header } from '@/components/layout/Header'
import { Footer } from '@/components/layout/Footer'
import { HelpBanner } from '@/components/home/HelpBanner'
import { CatalogVehicleBar } from '@/components/shop/CatalogVehicleBar'
import { FamilyBrowser, type BrowserFamily, type BrowserWanted } from '@/components/shop/FamilyBrowser'
import { Illustration, PartTypePhoto } from '@/components/shop/PartTypePhoto'
import { Icon } from '@/components/ui/Icon'
import { CatalogError, getCar, getCarFamilies, type CatalogCar, type CatalogFamily, type CatalogGenart } from '@/lib/integrations/autoprecision/catalog.server'
import { byDemand, familyIllustration, familyPhotoPartTypes } from '@/lib/shop/familyImages'
import { findPartTypes } from '@/lib/shop/partSearch'

export const metadata: Metadata = {
  title: 'Pièces compatibles',
  robots: { index: false, follow: false }, // supplier catalogue under test
}

// What customers ask for most at the counter, matched by TecDoc name so the
// row only shows part types that exist for this vehicle.
const MOST_WANTED = [
  /^Kit de plaquettes de frein, frein à disque$/i,
  /^Disque de frein$/i,
  /^Filtre à huile$/i,
  /^Filtre à air$/i,
  /^Filtre, air de l.habitacle$/i,
  /^Balai d.essuie-glace$/i,
  /^Batterie de démarrage$/i,
  // The timing kit: a belt ("courroie crantée") or a chain, depending on the engine.
  /^Kit de courroie crantée$/i,
  /^Kit de distribution/i,
  /^Kit d.embrayage$/i,
  /^Amortisseur$/i,
  /^Bougie d.allumage$/i,
]

const parseId = (value: string) => (/^\d{1,9}$/.test(value) ? Number(value) : null)
const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? ''

// The parts of one vehicle. With `?q=` (the header's search box, the home
// page's "Je commande ma pièce") the customer's words are looked up among the
// part types of this vehicle: the search always goes through the vehicle.
// `?famille=` opens one family (read by FamilyBrowser).
export default async function CarPartsPage({
  params,
  searchParams,
}: {
  params: Promise<{ carId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const carId = parseId((await params).carId)
  if (carId === null) notFound()
  const query = single((await searchParams).q).replace(/\s+/g, ' ').trim().slice(0, 60)

  let car: CatalogCar | null = null
  let families: CatalogFamily[] = []
  try {
    ;[car, families] = await Promise.all([getCar(carId), getCarFamilies(carId)])
  } catch (err) {
    if (err instanceof CatalogError && err.status === 404) notFound()
    console.error('[pieces/car] catalogue unavailable', err)
  }

  const all = new Map<number, CatalogGenart>()
  for (const family of families) for (const group of family.groups) for (const g of group.genarts) all.set(g.id, g)
  const wanted = MOST_WANTED.map((re) => [...all.values()].find((g) => re.test(g.name))).filter((g): g is CatalogGenart => Boolean(g))
  const vehicleName = car ? `${car.make} ${car.model} ${car.version}` : ''

  // The words name one part type: straight to the parts, prices and availability.
  const named = query && car ? findPartTypes(query, [...all.values()]).exact : null
  if (named) redirect(`/pieces/${carId}/${named.id}`)

  const byName = (a: CatalogGenart, b: CatalogGenart) => a.name.localeCompare(b.name, 'fr')
  // Each family with its picture: the shop's illustration, else a real photo of its most telling part.
  const browserFamilies: BrowserFamily[] = byDemand(families).map((family) => {
    const illustration = familyIllustration(family.name)
    const types = family.groups.flatMap((group) => group.genarts).sort(byName)
    return {
      id: family.nodeId,
      name: family.name,
      count: family.genartCount,
      picture: illustration ? <Illustration src={illustration} /> : <PartTypePhoto carId={carId} partTypes={familyPhotoPartTypes(family.name, types)} />,
      groups: family.groups.map((group) => ({ name: group.name, types: [...group.genarts].sort(byName) })),
    }
  })
  const browserWanted: BrowserWanted[] = wanted.map((g) => ({ ...g, picture: <PartTypePhoto carId={carId} partTypes={[g.id]} /> }))

  return (
    <div className="min-h-screen bg-gray-50">
      <Header />
      <main className="max-w-7xl mx-auto px-4 pb-14 pt-8 sm:px-6 lg:px-8">
        {!car ? (
          <div className="rounded-xl bg-white p-6 ring-1 ring-gray-200 sm:p-8">
            <h1 className="flex items-center gap-2 font-display text-2xl font-bold text-gray-900">
              <Icon name="warning" weight="fill" className="h-6 w-6 shrink-0 text-secondary-600" />
              Le catalogue est momentanément indisponible
            </h1>
            <p className="mt-2 text-gray-600">
              Réessayez dans quelques minutes, ou{' '}
              <Link href="/pieces" className="font-semibold text-gray-900 underline underline-offset-4 hover:text-secondary-600">
                choisissez un autre véhicule
              </Link>
              .
            </p>
          </div>
        ) : (
          <>
            <CatalogVehicleBar car={car} />

            <h1 className="mt-8 font-display text-3xl font-bold leading-tight text-gray-900 lg:text-4xl">Pièces compatibles</h1>
            <p className="mt-1 text-gray-600">
              {all.size} types de pièces existent pour votre {car.make} {car.model}. Cherchez la vôtre par son nom ou par famille : vous verrez les pièces qui se montent, avec leur prix.
            </p>

            <FamilyBrowser carId={carId} carName={`${car.make} ${car.model}`} families={browserFamilies} wanted={browserWanted} initialQuery={query} />

            <div className="mt-10">
              <HelpBanner message={query ? `Bonjour, je cherche « ${query} » pour ma ${vehicleName}.` : `Bonjour, je cherche une pièce pour ma ${vehicleName}.`} />
            </div>
          </>
        )}
      </main>
      <Footer />
    </div>
  )
}
