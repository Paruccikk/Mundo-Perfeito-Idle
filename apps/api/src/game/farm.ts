import { randomUUID } from 'node:crypto';
import {
  FARM_BUILDINGS,
  FARM_BUILDING_LEVELS,
  FARM_BUILDING_MAX_LEVEL,
  FARM_EGG_INCUBATION_MS,
  FARM_EGG_INTERVAL_MS,
  FARM_EGG_ITEM_KEY,
  FARM_ANIMALS,
  FARM_CROPS,
  FISH_CATALOG,
  FISH_ORDER,
  farmBuildingCapacity,
  farmBuildingLevel,
  farmBuildingUpgradeCost,
  farmEggCapacity,
  fishRankForScore,
  type FarmBuildingId,
  type FarmState,
  type FarmPlotState,
  type OwnedAnimal,
  type FarmEgg,
  type CropTypeId,
  type AnimalSpeciesId,
  type FarmFishingState,
  type FishCatchResult,
  type FishId,
  type FishRecord
} from '@mundo-perfeito/shared';

const DAILY_SEED_LIMIT = 10;
const TROUGH_CAPACITY = 30;
const INITIAL_PLOTS = 6;
const MAX_PLOTS = 30;
const PLOT_EXPANSION_SIZE = 3;
const PLOT_EXPANSION_BASE_COST = 250;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Idade mínima para postura/acasalamento e idade de animal vendido como adulto. */
const MATURE_AGE_DAYS: Record<AnimalSpeciesId, number> = { chicken: 1, cow: 7, horse: 7 };
const ADULT_AGE_DAYS: Record<AnimalSpeciesId, number> = { chicken: 2, cow: 7, horse: 7 };

export function createDefaultFarm(): FarmState {
  const now = new Date().toISOString();
  return {
    buildings: [],
    plots: Array.from({ length: INITIAL_PLOTS }, (_, plotIndex) => ({
      plotIndex, cropId: null, plantedAt: null, readyAt: null, wateredAt: null
    })),
    unlockedPlots: INITIAL_PLOTS,
    animals: [],
    eggs: [],
    storage: {},
    seeds: { corn: 3, wheat: 3, carrot: 3 },
    dailySeedPurchases: { date: now.slice(0, 10), quantities: {} },
    animalCare: {},
    lastNeedsAt: now,
    fishing: { records: {}, totalCaught: 0 }
  };
}

function sanitizeFishingState(fishing?: FarmFishingState | null): FarmFishingState {
  const records: Partial<Record<FishId, FishRecord>> = {};
  for (const fishId of FISH_ORDER) {
    const record = fishing?.records?.[fishId];
    if (!record || !Number.isFinite(record.bestWeightKg) || !Number.isFinite(record.bestLengthCm)) continue;
    const bestScore = Math.max(0, Math.min(100, Math.round(Number(record.bestScore) || 0)));
    records[fishId] = {
      bestWeightKg: Math.max(0, Number(record.bestWeightKg) || 0),
      bestLengthCm: Math.max(0, Number(record.bestLengthCm) || 0),
      bestScore,
      bestRank: fishRankForScore(bestScore).id,
      catches: Math.max(0, Math.floor(Number(record.catches) || 0)),
      lastCaughtAt: typeof record.lastCaughtAt === 'string' ? record.lastCaughtAt : new Date().toISOString()
    };
  }
  return {
    records,
    totalCaught: Math.max(0, Math.floor(Number(fishing?.totalCaught) || 0)),
    ...(typeof fishing?.lastFishedAt === 'string' ? { lastFishedAt: fishing.lastFishedAt } : {})
  };
}

export function sanitizeFarmState(farm?: FarmState | null): FarmState {
  if (!farm || !Array.isArray(farm.plots)) return createDefaultFarm();
  const now = new Date().toISOString();
  const nowMs = Date.parse(now);
  const unlockedPlots = Math.max(INITIAL_PLOTS, Math.min(MAX_PLOTS, Math.floor(farm.unlockedPlots ?? farm.plots.length ?? INITIAL_PLOTS)));
  const defaultPlots: FarmPlotState[] = Array.from({ length: unlockedPlots }, (_, index) => {
    const existing = farm.plots.find((p) => p.plotIndex === index);
    return existing
      ? {
          ...existing,
          // Plantações antigas não tinham irrigação; precisam ser regadas
          // novamente para iniciar o crescimento sob a regra nova.
          readyAt: existing.wateredAt ? existing.readyAt : null,
          wateredAt: existing.wateredAt ?? null
        }
      : { plotIndex: index, cropId: null, plantedAt: null, readyAt: null, wateredAt: null };
  });
  const today = now.slice(0, 10);
  const purchases = farm.dailySeedPurchases?.date === today
    ? farm.dailySeedPurchases
    : { date: today, quantities: {} };
  const buildingLevels: Partial<Record<FarmBuildingId, number>> = {};
  for (const buildingId of Object.keys(FARM_BUILDINGS) as FarmBuildingId[]) {
    if (farm.buildingLevels?.[buildingId] !== undefined) {
      buildingLevels[buildingId] = farmBuildingLevel(farm.buildingLevels, buildingId);
    }
  }
  return {
    buildings: Array.isArray(farm.buildings) ? farm.buildings : [],
    buildingLevels,
    plots: defaultPlots,
    unlockedPlots,
    animals: Array.isArray(farm.animals) ? farm.animals.map((animal) => {
      // Fazendas antigas não registravam a idade. O tempo desde a aquisição
      // evita que galinhas compradas há dias continuem presas na fase filhote.
      const acquiredAt = Date.parse(animal.acquiredAt);
      const ageFromAcquisition = Number.isFinite(acquiredAt)
        ? Math.max(0, (nowMs - acquiredAt) / DAY_MS)
        : 0;
      return {
        ...animal,
        hunger: typeof animal.hunger === 'number' ? animal.hunger : 100,
        hydration: typeof animal.hydration === 'number' ? animal.hydration : 100,
        health: typeof animal.health === 'number' ? animal.health : 100,
        happiness: typeof animal.happiness === 'number' ? animal.happiness : 100,
        ageDays: Math.max(typeof animal.ageDays === 'number' ? animal.ageDays : 0, ageFromAcquisition),
        lastEggAt: typeof animal.lastEggAt === 'string' ? animal.lastEggAt : null,
        pregnantUntil: animal.pregnantUntil ?? null,
        fatherTier: animal.fatherTier ?? null
      };
    }) : [],
    eggs: Array.isArray(farm.eggs)
      ? farm.eggs.filter((egg) => egg && typeof egg.id === 'string' && typeof egg.motherId === 'string').map((egg) => ({
          ...egg,
          hatchAt: typeof egg.hatchAt === 'string' ? egg.hatchAt : null,
          fatherTier: egg.fatherTier ?? null
        }))
      : [],
    storage: farm.storage && typeof farm.storage === 'object' ? farm.storage : {},
    seeds: farm.seeds ?? { corn: 3, wheat: 3, carrot: 3 },
    dailySeedPurchases: purchases,
    animalCare: farm.animalCare ?? {},
    lastNeedsAt: farm.lastNeedsAt ?? now,
    fishing: sanitizeFishingState(farm.fishing)
  };
}

export interface FarmOperationResult {
  ok: boolean;
  error?: string;
  farm: FarmState;
  gold: number;
  message?: string;
  catch?: FishCatchResult;
}

function fail(farm: FarmState, gold: number, error: string): FarmOperationResult {
  return { ok: false, error, farm, gold };
}

function createFarmEgg(hen: OwnedAnimal, rooster: OwnedAnimal | undefined, laidAt: number): FarmEgg {
  const fertilized = Boolean(rooster) && Math.random() < 0.45;
  return {
    id: `egg-${randomUUID().slice(0, 10)}`,
    motherId: hen.id,
    laidAt: new Date(laidAt).toISOString(),
    fertilized,
    hatchAt: null,
    tier: hen.tier,
    fatherTier: fertilized ? rooster?.tier ?? null : null
  };
}

export function processBuyBuilding(currentFarm: FarmState, currentGold: number, buildingId: FarmBuildingId): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const def = FARM_BUILDINGS[buildingId];
  if (!def) return fail(farm, currentGold, 'Construção desconhecida.');
  if (farm.buildings.includes(buildingId)) return fail(farm, currentGold, `Você já construiu o ${def.name}.`);
  if (currentGold < def.cost) return fail(farm, currentGold, `Ouro insuficiente para construir ${def.name}. Requer ${def.cost} ouro.`);
  const level = FARM_BUILDING_LEVELS[buildingId][0]!;
  return {
    ok: true,
    farm: { ...farm, buildings: [...farm.buildings, buildingId],
      buildingLevels: { ...farm.buildingLevels, [buildingId]: level.level },
      animalCare: { ...farm.animalCare, [buildingId]: { feed: 0, water: 0 } } },
    gold: currentGold - def.cost,
    message: `${def.name} construído! Nível 1 com capacidade para ${level.capacity} animais.`
  };
}

export function processUpgradeBuilding(currentFarm: FarmState, currentGold: number, buildingId: FarmBuildingId): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const def = FARM_BUILDINGS[buildingId];
  if (!def) return fail(farm, currentGold, 'Construção desconhecida.');
  if (!farm.buildings.includes(buildingId)) return fail(farm, currentGold, `Construa o ${def.name} antes de ampliá-lo.`);
  const currentLevel = farmBuildingLevel(farm.buildingLevels, buildingId);
  if (currentLevel >= FARM_BUILDING_MAX_LEVEL) {
    return fail(farm, currentGold, `O ${def.name} já está no nível máximo.`);
  }
  const nextLevel = FARM_BUILDING_LEVELS[buildingId][currentLevel];
  if (!nextLevel) return fail(farm, currentGold, `O ${def.name} já está no nível máximo.`);
  const cost = farmBuildingUpgradeCost(farm.buildingLevels, buildingId);
  if (cost === null) return fail(farm, currentGold, `O ${def.name} já está no nível máximo.`);
  if (currentGold < cost) {
    return fail(farm, currentGold, `Ouro insuficiente para ampliar o ${def.name}. Requer ${cost} ouro.`);
  }
  return {
    ok: true,
    farm: {
      ...farm,
      buildingLevels: { ...farm.buildingLevels, [buildingId]: nextLevel.level }
    },
    gold: currentGold - cost,
    message: `${nextLevel.title} concluído! O ${def.name} agora abriga até ${nextLevel.capacity} animais.`
  };
}

export function processBuyAnimal(currentFarm: FarmState, currentGold: number, animalId: string, customName?: string): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const def = FARM_ANIMALS[animalId];
  if (!def) return fail(farm, currentGold, 'Animal não encontrado no catálogo.');
  if (!farm.buildings.includes(def.requiredBuilding)) return fail(farm, currentGold, `Você precisa construir o ${def.requiredBuildingName} antes de comprar este animal.`);
  const capacity = farmBuildingCapacity(farm.buildingLevels, def.requiredBuilding);
  const currentInBuilding = farm.animals.filter((a) => a.buildingId === def.requiredBuilding);
  if (currentInBuilding.length >= capacity) return fail(farm, currentGold, `${def.requiredBuildingName} está lotado! Capacidade máxima: ${capacity} animais.`);
  if (currentGold < def.cost) return fail(farm, currentGold, `Ouro insuficiente. ${def.name} custa ${def.cost} ouro.`);
  const now = Date.now();
  const newAnimal: OwnedAnimal = {
    id: `animal-${randomUUID().slice(0, 8)}`, definitionId: def.id,
    name: customName?.trim() || def.name, species: def.species, gender: def.gender,
    tier: def.tier, buildingId: def.requiredBuilding, acquiredAt: new Date(now).toISOString(),
    hunger: 100, hydration: 100, health: 100, happiness: 100,
    ageDays: ADULT_AGE_DAYS[def.species],
    lastEggAt: def.species === 'chicken' && def.gender === 'female' ? new Date(now).toISOString() : null
  };
  const eggs = [...(farm.eggs ?? [])];
  // A galinha comprada já chega adulta e presenteia o rancho com o primeiro ovo.
  if (def.species === 'chicken' && def.gender === 'female' && eggs.length < farmEggCapacity(farm.buildingLevels)) {
    const rooster = farm.animals.find((animal) =>
      animal.species === 'chicken' &&
      animal.gender === 'male' &&
      animal.buildingId === 'coop' &&
      (animal.ageDays ?? 0) >= MATURE_AGE_DAYS.chicken &&
      (animal.health ?? 100) >= 50
    );
    eggs.push(createFarmEgg(newAnimal, rooster, now));
  }
  return {
    ok: true,
    farm: { ...farm, animals: [...farm.animals, newAnimal], eggs },
    gold: currentGold - def.cost,
    message: def.species === 'chicken' && def.gender === 'female'
      ? `${def.name} adquirida e alojada no ${def.requiredBuildingName}! Ela já botou o primeiro ovo.`
      : `${def.name} adquirido(a) e alojado(a) no ${def.requiredBuildingName}!`
  };
}

export function processBuySeeds(currentFarm: FarmState, currentGold: number, cropId: CropTypeId, quantity: number): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const crop = FARM_CROPS[cropId];
  if (!crop) return fail(farm, currentGold, 'Semente desconhecida.');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > DAILY_SEED_LIMIT) return fail(farm, currentGold, 'Compre entre 1 e 10 sementes por vez.');
  const purchasedToday = farm.dailySeedPurchases?.quantities[cropId] ?? 0;
  const remaining = DAILY_SEED_LIMIT - purchasedToday;
  if (quantity > remaining) return fail(farm, currentGold, `Limite diário atingido. Você ainda pode comprar ${remaining} semente(s) de ${crop.name} hoje.`);
  const cost = crop.cost * quantity;
  if (currentGold < cost) return fail(farm, currentGold, `Ouro insuficiente. O pacote custa ${cost} ouro.`);
  return {
    ok: true,
    farm: {
      ...farm,
      seeds: { ...farm.seeds, [cropId]: (farm.seeds?.[cropId] ?? 0) + quantity },
      dailySeedPurchases: {
        date: new Date().toISOString().slice(0, 10),
        quantities: { ...farm.dailySeedPurchases?.quantities, [cropId]: purchasedToday + quantity }
      }
    },
    gold: currentGold - cost,
    message: `Você comprou ${quantity} semente(s) de ${crop.name}. Limite diário: ${purchasedToday + quantity}/${DAILY_SEED_LIMIT}.`
  };
}

export function processPlantCrop(currentFarm: FarmState, currentGold: number, plotIndex: number, cropId: CropTypeId): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const crop = FARM_CROPS[cropId];
  if (!crop) return fail(farm, currentGold, 'Cultura de semente inválida.');
  if (plotIndex < 0 || plotIndex >= farm.plots.length) return fail(farm, currentGold, 'Canteiro inválido.');
  const plot = farm.plots[plotIndex];
  if (!plot) return fail(farm, currentGold, 'Canteiro não encontrado.');
  if (plot.cropId) return fail(farm, currentGold, 'Este canteiro já possui uma cultura plantada.');
  const available = farm.seeds?.[cropId] ?? 0;
  if (available < 1) return fail(farm, currentGold, `Você não possui sementes de ${crop.name}. Compre no NPC ou consiga sementes pela colheita.`);
  const plots = farm.plots.map((p) => p.plotIndex === plotIndex
    ? { ...p, cropId, plantedAt: new Date().toISOString(), readyAt: null, wateredAt: null }
    : p);
  return {
    ok: true,
    farm: { ...farm, plots, seeds: { ...farm.seeds, [cropId]: available - 1 } },
    gold: currentGold,
    message: `${crop.name} plantado! Agora regue o canteiro para iniciar o crescimento.`
  };
}

export function processWaterCrop(currentFarm: FarmState, currentGold: number, plotIndex: number): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const plot = farm.plots.find((p) => p.plotIndex === plotIndex);
  if (!plot || !plot.cropId) return fail(farm, currentGold, 'Não existe plantação neste canteiro.');
  if (plot.readyAt) return fail(farm, currentGold, 'Este canteiro já foi regado e está crescendo.');
  const crop = FARM_CROPS[plot.cropId];
  const now = Date.now();
  const plots = farm.plots.map((p) => p.plotIndex === plotIndex
    ? { ...p, wateredAt: new Date(now).toISOString(), readyAt: new Date(now + crop.growthSeconds * 1000).toISOString() }
    : p);
  return {
    ok: true, farm: { ...farm, plots }, gold: currentGold,
    message: `${crop.name} regado! Crescimento iniciado por ${crop.growthSeconds} segundos.`
  };
}

export function processHarvestCrop(currentFarm: FarmState, currentGold: number, plotIndex: number): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const plot = farm.plots.find((p) => p.plotIndex === plotIndex);
  if (!plot || !plot.cropId || !plot.readyAt) return fail(farm, currentGold, 'Regue a plantação e aguarde o crescimento antes de colher.');
  const readyTime = Date.parse(plot.readyAt);
  const now = Date.now();
  if (now < readyTime) return fail(farm, currentGold, `A plantação ainda está crescendo! Aguarde ${Math.ceil((readyTime - now) / 1000)}s.`);
  const crop = FARM_CROPS[plot.cropId];
  const yieldCount = Math.floor(Math.random() * (crop.yieldMax - crop.yieldMin + 1)) + crop.yieldMin;
  const cropKey = `crop-${plot.cropId}`;
  const plots = farm.plots.map((p) => p.plotIndex === plotIndex
    ? { ...p, cropId: null, plantedAt: null, readyAt: null, wateredAt: null }
    : p);
  return {
    ok: true,
    farm: {
      ...farm, plots,
      seeds: { ...farm.seeds, [plot.cropId]: (farm.seeds?.[plot.cropId] ?? 0) + 2 },
      storage: { ...farm.storage, [cropKey]: (farm.storage[cropKey] ?? 0) + yieldCount }
    },
    gold: currentGold,
    message: `Colheita concluída! +2 sementes e +${yieldCount} ${crop.name} no armazém.`
  };
}

const FEED_RECIPES: Record<AnimalSpeciesId, { inputs: Partial<Record<CropTypeId, number>>; label: string }> = {
  chicken: { inputs: { corn: 2, wheat: 1 }, label: 'Ração para aves' },
  cow: { inputs: { wheat: 2, corn: 1 }, label: 'Ração para bovinos' },
  horse: { inputs: { corn: 1, carrot: 2 }, label: 'Ração para equinos' }
};

export function processCraftFeed(currentFarm: FarmState, currentGold: number, species: AnimalSpeciesId, quantity: number): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const recipe = FEED_RECIPES[species];
  if (!recipe || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) return fail(farm, currentGold, 'Quantidade de ração inválida (1 a 20).');
  const inputs = Object.entries(recipe.inputs) as Array<[CropTypeId, number]>;
  for (const [cropId, amount] of inputs) {
    const required = amount * quantity;
    const available = farm.storage[`crop-${cropId}`] ?? 0;
    if (available < required) return fail(farm, currentGold, `Colheita insuficiente: são necessárias ${required} unidades de ${FARM_CROPS[cropId].name}.`);
  }
  const storage = { ...farm.storage };
  for (const [cropId, amount] of inputs) storage[`crop-${cropId}`] = (storage[`crop-${cropId}`] ?? 0) - amount * quantity;
  storage[`feed-${species}`] = (storage[`feed-${species}`] ?? 0) + quantity;
  return {
    ok: true, farm: { ...farm, storage }, gold: currentGold,
    message: `${quantity} unidade(s) de ${recipe.label} preparada(s) com suas colheitas.`
  };
}

export function processFillTrough(currentFarm: FarmState, currentGold: number, buildingId: FarmBuildingId, kind: 'feed' | 'water', quantity: number): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  if (!farm.buildings.includes(buildingId)) return fail(farm, currentGold, 'Construa esta instalação antes de abastecer o comedouro ou bebedouro.');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > TROUGH_CAPACITY) return fail(farm, currentGold, 'Informe uma quantidade entre 1 e 30 unidades.');
  const building = FARM_BUILDINGS[buildingId];
  const species = building.allowedSpecies[0]!;
  const care = farm.animalCare?.[buildingId] ?? { feed: 0, water: 0 };
  const current = care[kind];
  const accepted = Math.min(quantity, TROUGH_CAPACITY - current);
  if (accepted <= 0) return fail(farm, currentGold, `O ${kind === 'feed' ? 'comedouro' : 'bebedouro'} já está cheio.`);
  const storage = { ...farm.storage };
  if (kind === 'feed') {
    const key = `feed-${species}`;
    if ((storage[key] ?? 0) < accepted) return fail(farm, currentGold, `Você não possui ração suficiente. Prepare ${species === 'chicken' ? 'ração para aves' : species === 'cow' ? 'ração para bovinos' : 'ração para equinos'} com suas colheitas.`);
    storage[key] = (storage[key] ?? 0) - accepted;
  }
  const nextCare = { ...care, [kind]: current + accepted };
  return {
    ok: true,
    farm: { ...farm, storage, animalCare: { ...farm.animalCare, [buildingId]: nextCare } },
    gold: currentGold,
    message: `${accepted} unidade(s) adicionada(s) ao ${kind === 'feed' ? 'comedouro' : 'bebedouro'} do ${building.name}.`
  };
}

/** Consumo de ração/água é calculado pelo relógio do servidor, inclusive no retorno do jogador. */
export function processFarmCycles(currentFarm: FarmState): FarmState {
  const farm = sanitizeFarmState(currentFarm);
  const now = Date.now();
  const last = Date.parse(farm.lastNeedsAt ?? new Date(now).toISOString());
  const elapsedHours = Math.min(24 * 7, Math.floor(Math.max(0, now - last) / 3_600_000));
  let animals = farm.animals;
  let care = { ...farm.animalCare };

  if (elapsedHours > 0 && farm.animals.length > 0) {
    const feedRemaining: Record<string, number> = {};
    const waterRemaining: Record<string, number> = {};
    for (const buildingId of farm.buildings) {
      const trough = care[buildingId] ?? { feed: 0, water: 0 };
      feedRemaining[buildingId] = trough.feed;
      waterRemaining[buildingId] = trough.water;
    }

    animals = farm.animals.map((animal) => {
      let hunger = animal.hunger ?? 100;
      let hydration = animal.hydration ?? 100;
      for (let hour = 0; hour < elapsedHours; hour += 1) {
        if ((feedRemaining[animal.buildingId] ?? 0) > 0) {
          feedRemaining[animal.buildingId] = (feedRemaining[animal.buildingId] ?? 0) - 1;
          hunger = Math.min(100, hunger + 10);
        } else {
          hunger = Math.max(0, hunger - 10);
        }
        if ((waterRemaining[animal.buildingId] ?? 0) > 0) {
          waterRemaining[animal.buildingId] = (waterRemaining[animal.buildingId] ?? 0) - 1;
          hydration = Math.min(100, hydration + 10);
        } else {
          hydration = Math.max(0, hydration - 10);
        }
      }
      return { ...animal, hunger, hydration };
    });

    for (const buildingId of farm.buildings) {
      care[buildingId] = {
        feed: feedRemaining[buildingId] ?? 0,
        water: waterRemaining[buildingId] ?? 0
      };
    }
  }

  let eggs: FarmEgg[] = [...(farm.eggs ?? [])];
  if (elapsedHours > 0 && animals.length > 0) {
    const simulationStart = Number.isFinite(last) ? last : now - elapsedHours * 3_600_000;
    animals = animals.map((animal) => {
      const hunger = animal.hunger ?? 100;
      const hydration = animal.hydration ?? 100;
      const needsOk = hunger >= 65 && hydration >= 65;
      const health = Math.max(0, Math.min(100, (animal.health ?? 100) + (needsOk ? 0.5 * elapsedHours : -2 * elapsedHours)));
      const happiness = Math.max(0, Math.min(100, (animal.happiness ?? 100) + (needsOk ? 1 * elapsedHours : -3 * elapsedHours)));
      return { ...animal, health, happiness, ageDays: (animal.ageDays ?? 0) + elapsedHours / 24 };
    });

    for (let hour = 1; hour <= elapsedHours; hour += 1) {
      const hourAt = simulationStart + hour * 3_600_000;
      const dayChanged = Math.floor(hourAt / 86_400_000) !== Math.floor((hourAt - 3_600_000) / 86_400_000);
      if (!dayChanged) continue;
      const males = animals.filter((animal) => animal.gender === 'male');
      for (const female of animals.filter((animal) => animal.gender === 'female' && animal.species !== 'chicken')) {
        const matureAge = MATURE_AGE_DAYS[female.species];
        if ((female.ageDays ?? 0) < matureAge || (female.health ?? 100) < 65 || (female.happiness ?? 100) < 65 || (female.hunger ?? 100) < 50 || (female.hydration ?? 100) < 50 || female.pregnantUntil) continue;
        const male = males.find((candidate) => candidate.species === female.species && candidate.buildingId === female.buildingId && (candidate.ageDays ?? 0) >= matureAge && (candidate.health ?? 100) >= 65 && (candidate.happiness ?? 100) >= 65);
        if (male && Math.random() < 0.12) {
          const gestationHours = female.species === 'cow' ? 72 : 48;
          female.pregnantUntil = new Date(hourAt + gestationHours * 3_600_000).toISOString();
          female.fatherTier = male.tier;
        }
      }
    }
  }

  // A postura usa intervalos exatos em minutos, independentes da hora cheia.
  // Assim os ovos aparecem mesmo em sessões curtas, sem esperar horas.
  if (farm.buildings.includes('coop') && animals.length > 0) {
    const roosters = animals.filter((animal) =>
      animal.species === 'chicken' &&
      animal.gender === 'male' &&
      (animal.ageDays ?? 0) >= MATURE_AGE_DAYS.chicken &&
      (animal.health ?? 100) >= 50
    );
    const eggLimit = farmEggCapacity(farm.buildingLevels);
    const layingHens = animals.filter((animal) =>
      animal.species === 'chicken' &&
      animal.gender === 'female' &&
      animal.buildingId === 'coop' &&
      (animal.ageDays ?? 0) >= MATURE_AGE_DAYS.chicken &&
      (animal.health ?? 100) >= 50 &&
      (animal.happiness ?? 100) >= 40
    );

    for (const hen of layingHens) {
      if (eggs.length >= eggLimit) break;
      const index = animals.findIndex((animal) => animal.id === hen.id);
      const current = index >= 0 ? animals[index] : undefined;
      if (!current) continue;

      const latestEggAt = eggs
        .filter((egg) => egg.motherId === current.id)
        .reduce((latest, egg) => Math.max(latest, Date.parse(egg.laidAt)), 0);
      const storedLastAt = Date.parse(current.lastEggAt ?? '');
      const acquiredAt = Date.parse(current.acquiredAt);
      let lastLaidAt = Math.max(
        Number.isFinite(storedLastAt) ? storedLastAt : 0,
        Number.isFinite(latestEggAt) ? latestEggAt : 0,
        Number.isFinite(acquiredAt) ? acquiredAt : 0
      );
      if (lastLaidAt <= 0) lastLaidAt = now - FARM_EGG_INTERVAL_MS;

      let nextLayAt = lastLaidAt + FARM_EGG_INTERVAL_MS;
      const rooster = roosters.find((candidate) => candidate.buildingId === current.buildingId);
      while (nextLayAt <= now && eggs.length < eggLimit) {
        eggs.push(createFarmEgg(current, rooster, nextLayAt));
        lastLaidAt = nextLayAt;
        nextLayAt += FARM_EGG_INTERVAL_MS;
      }
      animals[index] = { ...current, lastEggAt: new Date(lastLaidAt).toISOString() };
    }
  }

  const rankUp: Partial<Record<OwnedAnimal['tier'], { tier: OwnedAnimal['tier']; chance: number }>> = {
    white: { tier: 'green', chance: 0.08 }, green: { tier: 'blue', chance: 0.05 },
    blue: { tier: 'orange', chance: 0.02 }, orange: { tier: 'red', chance: 0.005 }
  };
  const improveTier = (maternal: OwnedAnimal['tier'], paternal?: OwnedAnimal['tier'] | null): OwnedAnimal['tier'] => {
    const order: OwnedAnimal['tier'][] = ['white', 'green', 'blue', 'orange', 'red'];
    const base = order.indexOf(maternal) >= order.indexOf(paternal ?? maternal) ? maternal : (paternal ?? maternal);
    const upgrade = rankUp[base];
    return upgrade && Math.random() < upgrade.chance ? upgrade.tier : base;
  };
  const remainingEggs: FarmEgg[] = [];
  let coopAnimals = animals.filter((animal) => animal.buildingId === 'coop').length;
  const coopCapacity = farmBuildingCapacity(farm.buildingLevels, 'coop');
  for (const egg of eggs) {
    if (!egg.fertilized || !egg.hatchAt || Date.parse(egg.hatchAt) > now) {
      remainingEggs.push(egg);
      continue;
    }
    if (coopAnimals >= coopCapacity) {
      remainingEggs.push(egg);
      continue;
    }
    const tier = improveTier(egg.tier, egg.fatherTier);
    const gender = Math.random() < 0.5 ? 'female' : 'male';
    animals.push({
      id: 'animal-' + randomUUID().slice(0, 8), definitionId: gender === 'female' ? 'chicken-female' : 'chicken-male',
      name: gender === 'female' ? 'Pintinha' : 'Pintinho', species: 'chicken', gender, tier,
      buildingId: 'coop', acquiredAt: new Date(now).toISOString(),
      hunger: 100, hydration: 100, health: 100, happiness: 100, ageDays: 0, lastEggAt: null
    });
    coopAnimals += 1;
  }

  for (const mother of [...animals].filter((animal) => animal.gender === 'female' && animal.species !== 'chicken' && animal.pregnantUntil && Date.parse(animal.pregnantUntil) <= now)) {
    const capacity = farmBuildingCapacity(farm.buildingLevels, mother.buildingId);
    if (animals.filter((animal) => animal.buildingId === mother.buildingId).length >= capacity) continue;
    const gender = Math.random() < 0.5 ? 'female' : 'male';
    const tier = improveTier(mother.tier, mother.fatherTier);
    animals.push({
      id: 'animal-' + randomUUID().slice(0, 8),
      definitionId: mother.species + '-' + (gender === 'female' ? 'female' : 'male'),
      name: mother.species === 'cow' ? 'Bezerro' : 'Potro', species: mother.species,
      gender, tier, buildingId: mother.buildingId, acquiredAt: new Date(now).toISOString(),
      hunger: 100, hydration: 100, health: 100, happiness: 100, ageDays: 0, lastEggAt: null
    });
    mother.pregnantUntil = null;
    mother.fatherTier = null;
  }

  const farmAfterNeeds: FarmState = { ...farm, animals, eggs: remainingEggs, animalCare: care };
  // Se uma plantação madura ficar esquecida por 60 segundos, animais compatíveis
  // podem consumi-la. A colheita não gera fruto nem sementes nesse caso.
  const diets: Record<CropTypeId, AnimalSpeciesId[]> = {
    corn: ['chicken', 'cow'], wheat: ['chicken', 'cow', 'horse'], carrot: ['horse']
  };
  const plots = farmAfterNeeds.plots.map((plot) => {
    if (!plot.cropId || !plot.readyAt || now - Date.parse(plot.readyAt) < 60_000) return plot;
    const eater = farmAfterNeeds.animals.some((animal) => diets[plot.cropId!].includes(animal.species));
    return eater ? { ...plot, cropId: null, plantedAt: null, readyAt: null, wateredAt: null } : plot;
  });
  const lastNeedsAt = elapsedHours > 0
    ? new Date(last + elapsedHours * 3_600_000).toISOString()
    : farm.lastNeedsAt;
  return { ...farmAfterNeeds, plots, lastNeedsAt };
}

export function processCollectEgg(currentFarm: FarmState, currentGold: number, eggId: string): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const eggs = [...(farm.eggs ?? [])];
  const index = eggs.findIndex((egg) => egg.id === eggId);
  if (index < 0) return fail(farm, currentGold, 'Este ovo não está mais no galinheiro.');
  const egg = eggs[index]!;
  const hatchAt = egg.hatchAt ? Date.parse(egg.hatchAt) : Number.NaN;
  if (egg.fertilized && Number.isFinite(hatchAt) && hatchAt > Date.now()) {
    return fail(farm, currentGold, 'Este ovo está chocando. Aguarde o pintinho nascer para recolhê-lo.');
  }
  eggs.splice(index, 1);
  return {
    ok: true,
    farm: {
      ...farm,
      eggs,
      storage: {
        ...farm.storage,
        [FARM_EGG_ITEM_KEY]: (farm.storage[FARM_EGG_ITEM_KEY] ?? 0) + 1
      }
    },
    gold: currentGold,
    message: 'Ovo caipira recolhido e guardado no armazém.'
  };
}

export function processIncubateEgg(currentFarm: FarmState, currentGold: number, eggId: string): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  if (!farm.buildings.includes('coop')) return fail(farm, currentGold, 'Construa um galinheiro antes de chocar ovos.');
  const eggs = [...(farm.eggs ?? [])];
  const index = eggs.findIndex((egg) => egg.id === eggId);
  if (index < 0) return fail(farm, currentGold, 'Este ovo não está mais no galinheiro.');
  const egg = eggs[index]!;
  if (!egg.fertilized) return fail(farm, currentGold, 'Ovos comuns não podem ser chocados. Recolha-o para o armazém.');
  const hatchAt = egg.hatchAt ? Date.parse(egg.hatchAt) : Number.NaN;
  if (Number.isFinite(hatchAt) && hatchAt > Date.now()) {
    return fail(farm, currentGold, 'Este ovo já está na chocadeira.');
  }
  if (Number.isFinite(hatchAt) && hatchAt <= Date.now()) {
    return fail(farm, currentGold, 'Este ovo já está pronto para nascer. Aguarde a próxima sincronização.');
  }
  eggs[index] = { ...egg, hatchAt: new Date(Date.now() + FARM_EGG_INCUBATION_MS).toISOString() };
  return {
    ok: true,
    farm: { ...farm, eggs },
    gold: currentGold,
    message: `Ovo fértil colocado na chocadeira! O pintinho nasce em ${Math.round(FARM_EGG_INCUBATION_MS / 60_000)} minutos, se houver espaço no galinheiro.`
  };
}

 
/** Expansão permanente salva no estado da fazenda. */
export function processExpandFarm(currentFarm: FarmState, currentGold: number): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const current = farm.plots.length;
  if (current >= MAX_PLOTS) return fail(farm, currentGold, 'Sua propriedade já atingiu o limite de 30 canteiros.');
  const quantity = Math.min(PLOT_EXPANSION_SIZE, MAX_PLOTS - current);
  const expansionNumber = Math.floor((current - INITIAL_PLOTS) / PLOT_EXPANSION_SIZE) + 1;
  const cost = PLOT_EXPANSION_BASE_COST * expansionNumber;
  if (currentGold < cost) return fail(farm, currentGold, `Ouro insuficiente. A próxima expansão custa ${cost} moedas.`);
  const plots = [...farm.plots];
  for (let i = 0; i < quantity; i += 1) {
    const plotIndex = current + i;
    plots.push({ plotIndex, cropId: null, plantedAt: null, readyAt: null, wateredAt: null });
  }
  return { ok: true, farm: { ...farm, plots, unlockedPlots: plots.length }, gold: currentGold - cost,
    message: `${quantity} novos canteiros liberados! Total: ${plots.length}/${MAX_PLOTS}.` };
}

const FISH_COOLDOWN_MS = 2500;

function roundWeight(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundLength(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatWeight(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

function formatLength(value: number): string {
  return value.toFixed(1).replace('.', ',');
}

export function processFishAtCity(
  currentFarm: FarmState,
  currentGold: number,
  now = new Date()
): FarmOperationResult {
  const farm = sanitizeFarmState(currentFarm);
  const fishing = farm.fishing ?? { records: {}, totalCaught: 0 };
  const lastFishedAt = fishing.lastFishedAt ? Date.parse(fishing.lastFishedAt) : Number.NaN;
  if (Number.isFinite(lastFishedAt) && now.getTime() - lastFishedAt < FISH_COOLDOWN_MS) {
    return {
      ok: false,
      error: 'O peixe ainda está desconfiado. Aguarde um instante antes de arremessar novamente.',
      farm,
      gold: currentGold
    };
  }

  const roll = Math.random();
  let total = 0;
  let caught = FISH_CATALOG['fish-minnow'];
  for (const fishId of FISH_ORDER) {
    const fish = FISH_CATALOG[fishId];
    total += fish.chance;
    if (roll <= total) {
      caught = fish;
      break;
    }
  }

  // A maioria dos peixes fica perto do tamanho mínimo; exemplares grandes são raros.
  const sizeRoll = Math.pow(Math.random(), 1.65);
  const weightKg = roundWeight(
    caught.minWeightKg + (caught.maxWeightKg - caught.minWeightKg) * Math.min(1, sizeRoll * (0.92 + Math.random() * 0.16))
  );
  const lengthCm = roundLength(
    caught.minLengthCm + (caught.maxLengthCm - caught.minLengthCm) * Math.min(1, sizeRoll * (0.94 + Math.random() * 0.12))
  );

  const weightNorm = (weightKg - caught.minWeightKg) / (caught.maxWeightKg - caught.minWeightKg);
  const lengthNorm = (lengthCm - caught.minLengthCm) / (caught.maxLengthCm - caught.minLengthCm);
  const score = Math.round(Math.max(0, Math.min(1, weightNorm * 0.65 + lengthNorm * 0.35)) * 100);
  const rank = fishRankForScore(score);
  const previous = fishing.records[caught.id];
  const isWeightRecord = !previous || weightKg > previous.bestWeightKg;
  const isLengthRecord = !previous || lengthCm > previous.bestLengthCm;
  const record: FishRecord = {
    bestWeightKg: roundWeight(Math.max(previous?.bestWeightKg ?? 0, weightKg)),
    bestLengthCm: roundLength(Math.max(previous?.bestLengthCm ?? 0, lengthCm)),
    bestScore: Math.max(previous?.bestScore ?? 0, score),
    bestRank: previous && previous.bestScore >= score ? previous.bestRank : rank.id,
    catches: (previous?.catches ?? 0) + 1,
    lastCaughtAt: now.toISOString()
  };
  const totalCaught = fishing.totalCaught + 1;
  const catchResult: FishCatchResult = {
    fishId: caught.id,
    weightKg,
    lengthCm,
    score,
    rank: rank.id,
    isRecord: isWeightRecord || isLengthRecord,
    isWeightRecord,
    isLengthRecord,
    record,
    totalCaught
  };
  const storage = { ...farm.storage, [caught.id]: (farm.storage[caught.id] ?? 0) + 1 };
  const recordMessage = catchResult.isRecord ? ' Novo recorde pessoal!' : '';

  return {
    ok: true,
    farm: {
      ...farm,
      storage,
      fishing: {
        records: { ...fishing.records, [caught.id]: record },
        totalCaught,
        lastFishedAt: now.toISOString()
      }
    },
    gold: currentGold,
    message: `Você pescou ${caught.name} de ${formatWeight(weightKg)} kg e ${formatLength(lengthCm)} cm!${recordMessage} O peixe foi guardado no inventário.`,
    catch: catchResult
  };
}
