import { Suspense } from 'react'
import { partTypePhoto } from '@/lib/integrations/autoprecision/catalog.server'
import { Icon } from '@/components/ui/Icon'

// A real photo of a part type for the customer's vehicle, taken from the
// catalogue (an article of a brand that photographs its parts cleanly, when there is one). Each photo is one catalogue
// request, so it is streamed: the page shows at once and the photo follows.
// Fills its parent, which gives the size (see PictureBox in FamilyBrowser).

const Empty = () => (
  <span className="flex h-full w-full items-center justify-center" aria-hidden>
    <Icon name="wrench" className="h-8 w-8 text-gray-300" />
  </span>
)

async function Photo({ carId, partTypes, alt }: { carId: number; partTypes: number[]; alt: string }) {
  // The first clean photo among the part types; failing that, the first photo there is.
  let fallback: string | undefined
  for (const id of partTypes) {
    try {
      const photo = await partTypePhoto(carId, id)
      if (photo?.clean) {
        fallback = photo.src
        break
      }
      fallback ??= photo?.src
    } catch {
      // The catalogue did not answer for this one: the next part type, or no picture.
    }
  }
  return fallback ? <img src={fallback} alt={alt} loading="lazy" decoding="async" className="h-full w-full object-contain" /> : <Empty />
}

/** `partTypes`: the part types to try, best first. */
export function PartTypePhoto({ carId, partTypes, alt = '' }: { carId: number; partTypes: number[]; alt?: string }) {
  if (!partTypes.length) return <Empty />
  return (
    <Suspense fallback={<span className="block h-full w-full animate-pulse rounded-lg bg-gray-100" aria-hidden />}>
      <Photo carId={carId} partTypes={partTypes} alt={alt} />
    </Suspense>
  )
}

/** One of the shop's own illustrations (a cut-out on white). */
export const Illustration = ({ src }: { src: string }) => <img src={src} alt="" loading="lazy" decoding="async" className="h-full w-full scale-110 object-contain mix-blend-multiply" />
