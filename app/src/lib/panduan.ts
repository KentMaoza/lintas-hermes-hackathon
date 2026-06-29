import { classifyCargo, type TruckClassKey } from '@lintas/classifier';

/**
 * Data layer for the /panduan/trucks programmatic content set ("Truk untuk [X]").
 *
 * The defensible, non-thin part: each use-case page derives its truck class from the
 * SAME classifier the app uses at sourcing (`classifyCargo`), so the guide can't drift
 * from the product and isn't a variable-swap doorway page. No prices and no road
 * distances are published here — pricing is config/OPEN (DECISIONS 1.6/1.9) and real
 * distances come from the Maps vendor (stubbed); both are confirmed at sourcing.
 */

export interface TruckClassInfo {
  label: string; // display name
  tagline: string; // one-line "what it is"
  useFor: string; // when it's the right class
}

// Conservative, qualitative copy — deliberately no hard tonnage we can't stand behind.
export const TRUCK_CLASS_INFO: Record<TruckClassKey, TruckClassInfo> = {
  lowbed: { label: 'Lowbed trailer', tagline: 'A low-deck trailer for large and tall heavy equipment.', useFor: 'Excavators, bulldozers, cranes, and heavy or tall units.' },
  trailer_panjang: { label: 'Long trailer', tagline: 'A trailer for long cargo.', useFor: 'Pipes, steel bars, poles, and girders.' },
  tronton: { label: 'Tronton', tagline: 'A three-axle truck for general cargo and mid-sized units.', useFor: 'Containers, gensets, machinery, and manufactured goods.' },
  tronton_dump: { label: 'Tronton dump', tagline: 'A tipping truck for heavy bulk cargo.', useFor: 'Coal, sand, crushed stone, and mining materials.' },
  dump_truck: { label: 'Dump truck', tagline: 'A tipping truck for bulk cargo.', useFor: 'Sand, soil, and project materials.' },
  flatbed: { label: 'Flatbed', tagline: 'A flat deck for packaged heavy cargo.', useFor: 'Cement, fertilizer, and sheet steel.' },
  tangki: { label: 'Tanker truck', tagline: 'A tank unit for liquid cargo.', useFor: 'Diesel, fuel, CPO, and liquid chemicals.' },
  fuso: { label: 'Fuso', tagline: 'A medium truck for general cargo.', useFor: 'Mid-sized cargo and daily goods.' },
  pickup: { label: 'Pickup', tagline: 'A small vehicle for light cargo.', useFor: 'Small short-distance cargo.' },
};

export interface UseCase {
  slug: string;
  label: string; // "Excavator"
  cargoQuery: string; // fed to the real classifier so the page tracks the app
  blurb: string; // one-line context (used on the hub)
  note: string; // bespoke, per-page prep guidance (keeps each page genuinely unique)
}

export const USE_CASES: UseCase[] = [
  { slug: 'excavator', label: 'Excavator', cargoQuery: 'excavator', blurb: 'Large and tall heavy equipment.', note: 'Measure the unit height, width, and operating weight. The arm and bucket can often be removed or folded to fit road-height limits.' },
  { slug: 'bulldozer', label: 'Bulldozer', cargoQuery: 'bulldozer', blurb: 'Heavy unit with wide tracks.', note: 'State the unit operating weight. Tie-down points and trailer capacity must match the weight for a safe road trip.' },
  { slug: 'wheel-loader', label: 'Wheel loader', cargoQuery: 'wheel loader', blurb: 'Wheeled unit with a tall cabin.', note: 'Check total height including the cabin. Some units can drive onto the deck; others need a ramp.' },
  { slug: 'crane', label: 'Crane', cargoQuery: 'crane', blurb: 'Long boom that must be lowered.', note: 'Boom height and total length determine the class. The boom is usually lowered fully before transport.' },
  { slug: 'motor-grader', label: 'Motor grader', cargoQuery: 'motor grader', blurb: 'Long unit with a center blade.', note: 'Its long shape needs enough deck length and secure tie-downs at several points.' },
  { slug: 'genset', label: 'Genset', cargoQuery: 'genset', blurb: 'Heavy machine sensitive to impact.', note: 'State capacity (kVA) and dimensions. Large gensets need careful handling and clean tie-downs.' },
  { slug: 'kontainer', label: 'Container', cargoQuery: 'kontainer 20ft', blurb: 'Loaded or empty container.', note: 'State size (20ft or 40ft) and whether it is loaded or empty, because that affects total weight and permits.' },
  { slug: 'pipa-baja', label: 'Steel pipe', cargoQuery: 'pipa baja', blurb: 'Long cargo that needs tie-downs.', note: 'Piece length determines trailer type. Pipes are chocked and tied down so they do not roll.' },
  { slug: 'besi-baja', label: 'Steel bars & plates', cargoQuery: 'plat besi baja', blurb: 'Dense cargo with heavy weight per meter.', note: 'State tonnage and shape (bars, sheets, or coils) so handling and tie-downs are correct.' },
  { slug: 'semen', label: 'Cement', cargoQuery: 'semen', blurb: 'Sacks or big bags.', note: 'State total tonnage. Cargo needs a tarp so it is protected from rain during the trip.' },
  { slug: 'pupuk', label: 'Fertilizer', cargoQuery: 'pupuk', blurb: 'Bagged cargo that must be protected from water.', note: 'State tonnage and packaging type. Make sure the cargo is protected from rain.' },
  { slug: 'solar-bbm', label: 'Diesel & fuel', cargoQuery: 'solar bbm', blurb: 'Liquid and flammable cargo.', note: 'Use a suitable tanker and follow fuel transport rules.' },
  { slug: 'cpo-minyak-sawit', label: 'CPO & palm oil', cargoQuery: 'cpo minyak sawit', blurb: 'Large-volume liquid cargo.', note: 'State the volume (kiloliters) and whether a special tank is needed, then Lintas matches the right fleet.' },
  { slug: 'batubara', label: 'Coal', cargoQuery: 'batubara', blurb: 'Heavy bulk cargo.', note: 'State tonnage. A tipping truck makes unloading easier at the destination.' },
  { slug: 'pasir-batu', label: 'Sand & crushed stone', cargoQuery: 'pasir batu split', blurb: 'Large-volume project materials.', note: 'State volume (cubic meters) or tonnage and the access condition at the unloading point.' },
];

export function getUseCaseBySlug(slug: string): UseCase | undefined {
  return USE_CASES.find((u) => u.slug === slug);
}

export interface ResolvedUseCase {
  useCase: UseCase;
  classKey: TruckClassKey;
  classInfo: TruckClassInfo;
}

export async function resolveUseCase(slug: string): Promise<ResolvedUseCase | undefined> {
  const useCase = getUseCaseBySlug(slug);
  if (!useCase) return undefined;
  const { suggestedClass } = await classifyCargo(useCase.cargoQuery);
  return { useCase, classKey: suggestedClass, classInfo: TRUCK_CLASS_INFO[suggestedClass] };
}

/** Resolve every use-case to its (live-classifier) class — one cheap in-memory pass. */
export async function resolveAll(): Promise<{ useCase: UseCase; classKey: TruckClassKey }[]> {
  return Promise.all(
    USE_CASES.map(async (useCase) => ({ useCase, classKey: (await classifyCargo(useCase.cargoQuery)).suggestedClass })),
  );
}

// Display order for the hub (most heavy-haul-relevant first).
const CLASS_ORDER: TruckClassKey[] = ['lowbed', 'trailer_panjang', 'tronton', 'flatbed', 'tangki', 'tronton_dump', 'dump_truck', 'fuso', 'pickup'];

/** Use-cases grouped under their derived class, in display order, empty groups dropped. */
export async function groupUseCasesByClass(): Promise<{ classKey: TruckClassKey; classInfo: TruckClassInfo; items: UseCase[] }[]> {
  const resolved = await resolveAll();
  return CLASS_ORDER.map((classKey) => ({
    classKey,
    classInfo: TRUCK_CLASS_INFO[classKey],
    items: resolved.filter((r) => r.classKey === classKey).map((r) => r.useCase),
  })).filter((g) => g.items.length > 0);
}

/** Absolute paths for sitemap.ts (the hub + every use-case spoke). */
export function panduanPaths(): string[] {
  return ['/panduan/trucks', ...USE_CASES.map((u) => `/panduan/trucks/${u.slug}`)];
}
