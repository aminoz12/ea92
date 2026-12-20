// ---------------------------------------------------------------------------
//  The picture of a part family on the vehicle's parts page.
//
//  The catalogue gives the families a name and nothing else. A customer who
//  does not know the word ("Dispositif de freinage", "Commande à courroie")
//  recognises the parts, so each family gets a picture:
//   - the shop's own illustration when it has one for the family;
//   - otherwise a real photo, from the catalogue, of the family's most
//     recognisable part type for this vehicle (see PartTypePhoto).
//  Family names are TecDoc's, the same for every vehicle (read on a Fiat 500,
//  a Renault Clio, a Peugeot Expert and a VW T-Roc on 21 Dec 2026).
// ---------------------------------------------------------------------------

interface PartType {
  id: number
  name: string
}

/** Family name → the shop's illustration (files in /public). */
const ILLUSTRATIONS: [RegExp, string][] = [
  [/frein/i, '/freinage.png'],
  [/^Filtre/i, '/filtrage.png'],
  [/^Embrayage/i, '/embriage.png'],
  [/courroie/i, '/distribution.png'],
  [/^Suspension\/Amortissement/i, '/suspension.png'],
  [/^Direction/i, '/direction.png'],
  [/chappement/i, '/echappement.png'],
  [/^Système électrique/i, '/demarage.png'],
  [/carrosserie/i, '/carosserie.png'],
  [/clairage|Signalisation/i, '/eclairage.png'],
  [/vitres/i, '/vitrage.png'],
]

export const familyIllustration = (familyName: string) => ILLUSTRATIONS.find(([re]) => re.test(familyName))?.[1]

/** Family name → the part types that show it best, best first (by TecDoc name). */
const TELLING_PARTS: [RegExp, RegExp[]][] = [
  [/^Moteur/i, [/^Turbocompresseur/i, /^Support moteur/i, /^Joint de culasse/i, /^Arbre à came/i]],
  [/^Alimentation carburant/i, [/^Pompe à carburant$/i, /^Filtre à carburant$/i]],
  [/^Carburation/i, [/^Injecteur$/i, /^Corps papillon$/i, /^Débitmètre/i]],
  [/^Refroidissement/i, [/^Pompe à eau, refroidissement du moteur$/i, /^Radiateur, refroidissement du moteur$/i, /^Thermostat/i]],
  [/^Boîte de vitesses/i, [/^Suspension, boîte/i, /^Kit de réparation, boîte de vitesse manuelle/i, /^Filtre hydraulique, boîte automatique$/i]],
  [/^Entraînement des roues/i, [/^Arbre de transmission$/i, /^Jeu de joints-soufflets/i]],
  [/^Entraînement des essieux/i, [/^Arbre de transmission, entraînement essieux$/i, /^Kit de réparation, différentiel$/i]],
  [/^Suspension des roues/i, [/^Kit de roulements de roue$/i, /^Roulement de roue$/i, /^Bras de liaison, suspension de roue$/i, /^Rotule de suspension$/i]],
  [/^Roues/i, [/^Capteur de roue/i, /^Vis de roue$/i]],
  [/^Chauffage/i, [/^Compresseur, climatisation$/i, /^Condenseur, climatisation$/i, /^Filtre, air de l.habitacle$/i]],
  [/attelage/i, [/^Dispositif d.attelage$/i]],
  [/^Équipement/i, [/^Balai d.essuie-glace$/i, /^Moteur d.essuie-glace$/i]],
  [/^Verrouillage/i, [/^Serrure de porte$/i, /^Poignée extérieure de porte$/i, /^Cylindre de serrure$/i]],
  [/^Systèmes de confort/i, [/^Lève-vitre$/i, /^Capteur, aide au stationnement$/i]],
  [/^Systèmes de sécurité/i, [/^Ressort tournant, Airbag$/i]],
]

/** One photo lookup is one catalogue request: a family tries this many part types at most. */
const MAX_TRIES = 2

/**
 * The part types of a family to take its photo from, best first: the telling
 * ones the vehicle has, then the first of the family.
 */
export function familyPhotoPartTypes(familyName: string, partTypes: PartType[]): number[] {
  const telling = TELLING_PARTS.find(([re]) => re.test(familyName))?.[1] ?? []
  const picked = telling.map((re) => partTypes.find((t) => re.test(t.name))).filter((t): t is PartType => Boolean(t))
  return [...new Set([...picked, ...partTypes].map((t) => t.id))].slice(0, MAX_TRIES)
}

/** What customers come for most, first; the other families keep the catalogue's order. */
const FIRST_FAMILIES = [/frein/i, /^Filtre/i, /^Moteur/i, /courroie/i, /^Embrayage/i, /^Suspension\/Amortissement/i, /^Suspension des roues/i, /^Direction/i, /chappement/i, /^Refroidissement/i, /^Système électrique/i]

export function byDemand<T extends { name: string }>(families: T[]): T[] {
  const rank = (name: string) => {
    const at = FIRST_FAMILIES.findIndex((re) => re.test(name))
    return at < 0 ? FIRST_FAMILIES.length : at
  }
  return families.map((family, at) => ({ family, at })).sort((a, b) => rank(a.family.name) - rank(b.family.name) || a.at - b.at).map((x) => x.family)
}
