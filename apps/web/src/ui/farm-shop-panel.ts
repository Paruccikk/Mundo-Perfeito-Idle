import {
  FARM_BUILDINGS,
  FARM_BUILDING_LEVELS,
  FARM_BUILDING_MAX_LEVEL,
  FARM_ANIMALS,
  FARM_CROPS,
  FARM_EGG_INCUBATION_MS,
  FARM_EGG_INTERVAL_MS,
  farmBuildingCapacity,
  farmBuildingLevel,
  farmBuildingLevelDefinition,
  farmBuildingUpgradeCost,
  farmEggCapacity,
  type FarmBuildingId,
  type FarmEgg,
  type FarmState,
  type FarmResponse,
  type CropTypeId,
  type AnimalSpeciesId
} from '@mundo-perfeito/shared';

export type FarmShopTab = 'buildings' | 'animals' | 'seeds' | 'care' | 'eggs';

export interface FarmShopActions {
  onBuyBuilding: (buildingId: FarmBuildingId) => Promise<FarmResponse>;
  onUpgradeBuilding: (buildingId: FarmBuildingId) => Promise<FarmResponse>;
  onBuyAnimal: (animalId: string) => Promise<FarmResponse>;
  onBuySeeds: (cropId: CropTypeId, quantity: number) => Promise<FarmResponse>;
  onCraftFeed: (species: AnimalSpeciesId, quantity: number) => Promise<FarmResponse>;
  onFillTrough: (buildingId: FarmBuildingId, kind: 'feed' | 'water', quantity: number) => Promise<FarmResponse>;
  onExpandFarm: () => Promise<FarmResponse>;
  onCollectEgg: (eggId: string) => Promise<FarmResponse>;
  onIncubateEgg: (eggId: string) => Promise<FarmResponse>;
  onRefreshFarm: () => Promise<FarmResponse>;
  onGoToFarm: () => void;
  onClose: () => void;
}

function formatGold(value: number): string {
  return Math.max(0, Math.floor(value)).toLocaleString('pt-BR');
}

function formatCountdown(milliseconds: number): string {
  const total = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function eggStatus(egg: FarmEgg): 'ready' | 'incubating' | 'hatching' | 'common' {
  if (!egg.fertilized) return 'common';
  if (!egg.hatchAt) return 'ready';
  return Date.parse(egg.hatchAt) <= Date.now() ? 'hatching' : 'incubating';
}

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function makeTab(icon: string, label: string): HTMLButtonElement {
  const button = make('button', 'farm-shop__tab');
  button.type = 'button';
  button.setAttribute('role', 'tab');
  const iconSpan = make('span', 'farm-shop__tab-icon', icon);
  iconSpan.setAttribute('aria-hidden', 'true');
  const labelSpan = make('span', 'farm-shop__tab-label', label);
  button.append(iconSpan, labelSpan);
  return button;
}

export function renderFarmShop(
  root: HTMLElement,
  farmData: FarmResponse,
  initialTab: FarmShopTab,
  actions: FarmShopActions
): void {
  const {
    onBuyBuilding,
    onUpgradeBuilding,
    onBuyAnimal,
    onBuySeeds,
    onCraftFeed,
    onFillTrough,
    onExpandFarm,
    onCollectEgg,
    onIncubateEgg,
    onRefreshFarm,
    onGoToFarm,
    onClose
  } = actions;
  root.querySelector('.game-panel-overlay')?.remove();

  let currentFarm = farmData.farm;
  let currentGold = farmData.gold;
  let activeTab: FarmShopTab = initialTab;
  let eggTimer: number | null = null;
  let eggRefreshInFlight = false;
  let lastEggRefreshAt = 0;
  const autoRefreshedEggs = new Set<string>();

  const overlay = make('div', 'game-panel-overlay farm-shop-overlay');

  const panel = make('section', 'farm-shop-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'farm-shop-title');

  const header = make('header', 'farm-shop__header');
  const heading = make('div', 'farm-shop__heading');
  const eyebrow = make('p', 'farm-shop__eyebrow', 'Mercado do Rancho · Vale Dourado');
  const title = make('h2', 'farm-shop__title', 'Comércio da Fazenda');
  title.id = 'farm-shop-title';
  const intro = make(
    'p',
    'farm-shop__intro',
    'Sementes, abrigos e animais criados com cuidado. Tudo o que o seu rancho precisa para crescer.'
  );
  heading.append(eyebrow, title, intro);

  const headerRight = make('div', 'farm-shop__header-right');
  const balance = make('div', 'farm-shop__balance');
  const coin = make('span', 'coin-glyph', 'G');
  coin.setAttribute('aria-hidden', 'true');
  const balanceValue = make('strong', '', formatGold(currentGold));
  const balanceLabel = make('small', '', 'SEU OURO');
  balance.append(coin, balanceValue, balanceLabel);

  const closeBtn = make('button', 'farm-shop__close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Fechar o comércio do rancho');
  headerRight.append(balance, closeBtn);
  header.append(heading, headerRight);

  const tabs = make('nav', 'farm-shop__tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Categorias do mercado');

  const btnTabBuildings = makeTab('🏡', 'Abrigos');
  const btnTabAnimals = makeTab('🐾', 'Animais');
  const btnTabEggs = makeTab('🥚', 'Ovos');
  const btnTabSeeds = makeTab('🌱', 'Sementes');
  const btnTabCare = makeTab('🥣', 'Cuidados');
  const eggTabBadge = make('span', 'farm-shop__tab-badge');
  eggTabBadge.setAttribute('aria-hidden', 'true');
  btnTabEggs.append(eggTabBadge);
  const tabButtons: Array<[FarmShopTab, HTMLButtonElement]> = [
    ['buildings', btnTabBuildings],
    ['animals', btnTabAnimals],
    ['eggs', btnTabEggs],
    ['seeds', btnTabSeeds],
    ['care', btnTabCare]
  ];
  tabs.append(btnTabBuildings, btnTabAnimals, btnTabEggs, btnTabSeeds, btnTabCare);

  const feedbackArea = make('div', 'farm-shop__feedback');
  feedbackArea.setAttribute('aria-live', 'polite');

  const contentArea = make('div', 'farm-shop__content');

  const footer = make('footer', 'farm-shop__footer');
  const footerHint = make(
    'p',
    'farm-shop__hint',
    'As colheitas e produtos ficam guardados no armazém do rancho.'
  );
  const backButton = make('button', 'farm-shop__back', 'Voltar ao rancho');
  backButton.type = 'button';
  footer.append(footerHint, backButton);

  panel.append(header, tabs, feedbackArea, contentArea, footer);
  overlay.append(panel);

  function showMessage(text: string, isError = false): void {
    feedbackArea.textContent = text;
    feedbackArea.classList.toggle('is-error', isError);
    feedbackArea.classList.toggle('is-success', !isError);
  }

  function updateBalance(): void {
    balanceValue.textContent = formatGold(currentGold);
  }

  function buildLandCard(): HTMLElement {
    const landCard = make('section', 'farm-shop__land');
    const copy = make('div', 'farm-shop__land-copy');
    const landTitle = make('strong', 'farm-shop__land-title', '🌱 Expandir minha terra');
    const landInfo = make('p', 'farm-shop__land-info');
    const landButton = make('button', 'primary-button farm-shop__land-button');
    landButton.type = 'button';

    const refresh = (): void => {
      const count = currentFarm.plots.length;
      landInfo.textContent =
        count >= 30
          ? `Todos os ${count} canteiros já estão liberados. O rancho está completo.`
          : `${count}/30 canteiros liberados. Cada expansão abre até 3 novos espaços; a primeira custa 250 moedas e o valor sobe a cada compra.`;
      landButton.textContent = count >= 30 ? 'Limite de terra atingido' : 'Comprar mais canteiros';
      landButton.disabled = count >= 30;
    };

    refresh();
    landButton.addEventListener('click', async () => {
      landButton.disabled = true;
      landButton.textContent = 'Preparando a terra…';
      try {
        const updated = await onExpandFarm();
        currentFarm = updated.farm;
        currentGold = updated.gold;
        updateBalance();
        refresh();
        showMessage(updated.message ?? 'Terra expandida!');
        renderActiveTab();
      } catch (error) {
        showMessage(error instanceof Error ? error.message : 'Não foi possível expandir a terra.', true);
        refresh();
      }
    });

    copy.append(landTitle, landInfo);
    landCard.append(copy, landButton);
    return landCard;
  }

  function makeNotice(text: string, tone: 'gold' | 'green' | 'plain' = 'gold'): HTMLElement {
    return make('p', `farm-shop__notice farm-shop__notice--${tone}`, text);
  }

  function setTabActive(tab: FarmShopTab): void {
    for (const [key, button] of tabButtons) {
      const active = key === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    }
  }

  function updateEggTabBadge(): void {
    const count = currentFarm.eggs?.length ?? 0;
    eggTabBadge.textContent = count > 0 ? String(count) : '';
  }

  function renderActiveTab(): void {
    contentArea.replaceChildren();
    setTabActive(activeTab);
    updateEggTabBadge();

    if (activeTab === 'buildings') renderBuildingsTab();
    else if (activeTab === 'animals') renderAnimalsTab();
    else if (activeTab === 'eggs') renderEggsTab();
    else if (activeTab === 'seeds') renderSeedsTab();
    else renderCareTab();
  }

  function makeLevelPips(buildingId: FarmBuildingId, level: number): HTMLElement {
    const pips = make('span', 'farm-shop__levels');
    pips.setAttribute('aria-label', `Nível ${level} de ${FARM_BUILDING_MAX_LEVEL}`);
    for (const entry of FARM_BUILDING_LEVELS[buildingId]) {
      const pip = make(
        'span',
        `farm-shop__level-pip${entry.level <= level ? ' is-filled' : ''}`
      );
      pip.title = `${entry.title} · capacidade ${entry.capacity}`;
      pips.append(pip);
    }
    return pips;
  }

  function renderBuildingsTab(): void {
    contentArea.append(buildLandCard());
    const grid = make('div', 'farm-shop__grid');

    Object.values(FARM_BUILDINGS).forEach((building) => {
      const isOwned = currentFarm.buildings.includes(building.id);
      const level = farmBuildingLevel(currentFarm.buildingLevels, building.id);
      const levelDefinition = farmBuildingLevelDefinition(currentFarm.buildingLevels, building.id);
      const capacity = levelDefinition.capacity;
      const occupancy = currentFarm.animals.filter((animal) => animal.buildingId === building.id).length;
      const card = make('article', `farm-shop__card${isOwned ? ' is-owned' : ''}`);

      const head = make('div', 'farm-shop__card-head');
      const icon = make('div', 'farm-shop__icon', building.icon);
      icon.setAttribute('aria-hidden', 'true');
      const titleWrap = make('div', 'farm-shop__card-title-wrap');
      const name = make('h3', 'farm-shop__card-name', building.name);
      const meta = make(
        'p',
        'farm-shop__meta',
        isOwned
          ? `${levelDefinition.title} · Nível ${level}/${FARM_BUILDING_MAX_LEVEL} · ${occupancy}/${capacity} animais`
          : `Nível 1 · até ${capacity} animais`
      );
      titleWrap.append(name, meta, makeLevelPips(building.id, isOwned ? level : 1));
      head.append(icon, titleWrap);

      const desc = make('p', 'farm-shop__desc', building.description);
      const bottom = make('div', 'farm-shop__card-bottom');

      if (isOwned) {
        bottom.append(
          make(
            'p',
            'farm-shop__badge farm-shop__badge--owned',
            occupancy >= capacity
              ? `✓ Construído · lotado (${occupancy}/${capacity})`
              : `✓ Construído · ${occupancy}/${capacity} animais`
          )
        );

        if (level < FARM_BUILDING_MAX_LEVEL) {
          const nextDefinition = FARM_BUILDING_LEVELS[building.id][level];
          const upgradeCost = farmBuildingUpgradeCost(currentFarm.buildingLevels, building.id);
          if (nextDefinition && upgradeCost !== null) {
            const hint = make(
              'p',
              'farm-shop__upgrade-hint',
              `${nextDefinition.title} · capacidade ${nextDefinition.capacity} animais`
            );
            const upgradeButton = make(
              'button',
              'primary-button farm-shop__buy',
              `Ampliar · ${formatGold(upgradeCost)} ouro`
            );
            upgradeButton.type = 'button';
            if (currentGold < upgradeCost) {
              upgradeButton.disabled = true;
              upgradeButton.title = 'Ouro insuficiente';
            }
            upgradeButton.addEventListener('click', async () => {
              upgradeButton.disabled = true;
              upgradeButton.textContent = 'Ampliando…';
              try {
                const response = await onUpgradeBuilding(building.id);
                currentFarm = response.farm;
                currentGold = response.gold;
                updateBalance();
                showMessage(response.message ?? `${building.name} ampliado com sucesso!`);
                renderActiveTab();
              } catch (error) {
                showMessage(error instanceof Error ? error.message : 'Falha ao ampliar a instalação.', true);
                upgradeButton.disabled = false;
                upgradeButton.textContent = `Ampliar · ${formatGold(upgradeCost)} ouro`;
              }
            });
            bottom.append(hint, upgradeButton);
          }
        } else {
          bottom.append(
            make('p', 'farm-shop__badge farm-shop__badge--max', '★ Nível máximo alcançado')
          );
        }
      } else {
        const buyButton = make(
          'button',
          'primary-button farm-shop__buy',
          `Construir · ${formatGold(building.cost)} ouro`
        );
        buyButton.type = 'button';
        if (currentGold < building.cost) {
          buyButton.disabled = true;
          buyButton.title = 'Ouro insuficiente';
        }
        buyButton.addEventListener('click', async () => {
          buyButton.disabled = true;
          buyButton.textContent = 'Construindo…';
          try {
            const response = await onBuyBuilding(building.id);
            currentFarm = response.farm;
            currentGold = response.gold;
            updateBalance();
            showMessage(response.message ?? `${building.name} construído com sucesso!`);
            renderActiveTab();
          } catch (error) {
            showMessage(error instanceof Error ? error.message : 'Falha ao construir.', true);
            buyButton.disabled = false;
            buyButton.textContent = `Construir · ${formatGold(building.cost)} ouro`;
          }
        });
        bottom.append(buyButton);
      }

      card.append(head, desc, bottom);
      grid.append(card);
    });

    contentArea.append(grid);
  }

  function renderAnimalsTab(): void {
    contentArea.append(
      makeNotice(
        'Cada animal precisa do seu abrigo já construído. Machos e fêmeas de bom rank podem formar casal e gerar novos filhotes.',
        'gold'
      )
    );

    const grid = make('div', 'farm-shop__grid');
    Object.values(FARM_ANIMALS).forEach((animal) => {
      const hasBuilding = currentFarm.buildings.includes(animal.requiredBuilding);
      const capacity = farmBuildingCapacity(currentFarm.buildingLevels, animal.requiredBuilding);
      const countInBuilding = currentFarm.animals.filter(
        (owned) => owned.buildingId === animal.requiredBuilding
      ).length;
      const isFull = countInBuilding >= capacity;

      const card = make(
        'article',
        `farm-shop__card farm-shop__card--animal${hasBuilding ? '' : ' is-locked'}`
      );
      const head = make('div', 'farm-shop__card-head');
      const icon = make('div', 'farm-shop__icon', animal.icon);
      icon.setAttribute('aria-hidden', 'true');
      const gender = make(
        'span',
        `farm-shop__gender farm-shop__gender--${animal.gender}`,
        animal.gender === 'male' ? '♂ Macho' : '♀ Fêmea'
      );
      head.append(icon, gender);

      const name = make('h3', 'farm-shop__card-name', animal.name);
      const species = make(
        'p',
        'farm-shop__meta',
        `${animal.speciesName} · Rank ${animal.tier.toUpperCase()}`
      );
      const desc = make('p', 'farm-shop__desc', animal.description);
      const requirement = make(
        'p',
        `farm-shop__requirement${hasBuilding ? ' is-ok' : ' is-locked'}`,
        hasBuilding
          ? `✓ ${animal.requiredBuildingName} disponível · ${countInBuilding}/${capacity}`
          : `🔒 Requer ${animal.requiredBuildingName}`
      );

      const bottom = make('div', 'farm-shop__card-bottom');
      const buyButton = make('button', 'primary-button farm-shop__buy');
      buyButton.type = 'button';

      if (!hasBuilding) {
        buyButton.textContent = `Requer ${animal.requiredBuildingName}`;
        buyButton.disabled = true;
      } else if (isFull) {
        buyButton.textContent = 'Abrigo lotado · amplie na aba Abrigos';
        buyButton.disabled = true;
      } else {
        buyButton.textContent = `Adotar · ${formatGold(animal.cost)} ouro`;
        if (currentGold < animal.cost) {
          buyButton.disabled = true;
          buyButton.title = 'Ouro insuficiente';
        }
        buyButton.addEventListener('click', async () => {
          buyButton.disabled = true;
          buyButton.textContent = 'Adotando…';
          try {
            const response = await onBuyAnimal(animal.id);
            currentFarm = response.farm;
            currentGold = response.gold;
            updateBalance();
            showMessage(response.message ?? `${animal.name} chegou ao rancho!`);
            renderActiveTab();
          } catch (error) {
            showMessage(error instanceof Error ? error.message : 'Falha ao adquirir o animal.', true);
            buyButton.disabled = false;
            buyButton.textContent = `Adotar · ${formatGold(animal.cost)} ouro`;
          }
        });
      }

      bottom.append(buyButton);
      card.append(head, name, species, desc, requirement, bottom);
      grid.append(card);
    });

    contentArea.append(grid);
  }

  function renderSeedsTab(): void {
    contentArea.append(
      makeNotice(
        'Cada plantio consome 1 semente. Ao colher, você recebe 2 sementes de volta e os frutos vão para o armazém. O mercador vende até 10 sementes de cada cultura por dia.',
        'green'
      )
    );

    const grid = make('div', 'farm-shop__grid');
    Object.values(FARM_CROPS).forEach((crop) => {
      const bought = currentFarm.dailySeedPurchases?.quantities[crop.id] ?? 0;
      const remaining = Math.max(0, 10 - bought);
      const stock = currentFarm.seeds?.[crop.id] ?? 0;
      const purchaseQuantity = Math.min(5, remaining, Math.floor(currentGold / crop.cost));

      const card = make('article', 'farm-shop__card farm-shop__card--seed');
      const head = make('div', 'farm-shop__card-head');
      const icon = make('div', 'farm-shop__icon', crop.icon);
      icon.setAttribute('aria-hidden', 'true');
      const titleWrap = make('div', 'farm-shop__card-title-wrap');
      const name = make('h3', 'farm-shop__card-name', crop.seedName);
      const price = make('p', 'farm-shop__meta', `${crop.cost} ouro por semente`);
      titleWrap.append(name, price);
      head.append(icon, titleWrap);

      const stats = make('div', 'farm-shop__seed-stats');
      const stockStat = make('span', 'farm-shop__seed-stat');
      stockStat.append(
        make('strong', '', String(stock)),
        make('small', '', 'no estoque')
      );
      const dailyStat = make('span', 'farm-shop__seed-stat');
      dailyStat.append(
        make('strong', '', `${bought}/10`),
        make('small', '', 'compradas hoje')
      );
      stats.append(stockStat, dailyStat);

      const button = make('button', 'primary-button farm-shop__buy');
      button.type = 'button';
      button.textContent = remaining <= 0
        ? 'Limite diário atingido'
        : purchaseQuantity > 0
          ? `Comprar ${purchaseQuantity} · ${crop.cost * purchaseQuantity} ouro`
          : 'Ouro insuficiente';
      button.disabled = purchaseQuantity <= 0;

      button.addEventListener('click', async () => {
        button.disabled = true;
        button.textContent = 'Comprando…';
        try {
          const response = await onBuySeeds(crop.id, purchaseQuantity);
          currentFarm = response.farm;
          currentGold = response.gold;
          updateBalance();
          showMessage(response.message ?? 'Sementes compradas!');
          renderActiveTab();
        } catch (error) {
          showMessage(error instanceof Error ? error.message : 'Não foi possível comprar sementes.', true);
          button.disabled = false;
          button.textContent = `Comprar ${purchaseQuantity} · ${crop.cost * purchaseQuantity} ouro`;
        }
      });

      card.append(head, stats, button);
      grid.append(card);
    });

    contentArea.append(grid);
  }

  async function runEggAction(
    egg: FarmEgg,
    action: 'collect' | 'incubate',
    button: HTMLButtonElement
  ): Promise<void> {
    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = action === 'collect' ? 'Recolhendo…' : 'Colocando…';
    try {
      const response = action === 'collect'
        ? await onCollectEgg(egg.id)
        : await onIncubateEgg(egg.id);
      currentFarm = response.farm;
      currentGold = response.gold;
      autoRefreshedEggs.delete(egg.id);
      updateBalance();
      showMessage(response.message ?? (action === 'collect' ? 'Ovo recolhido!' : 'Ovo na chocadeira!'));
      renderActiveTab();
    } catch (error) {
      showMessage(error instanceof Error ? error.message : 'Não foi possível concluir a ação com o ovo.', true);
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }

  async function runEggBulkAction(
    eggs: FarmEgg[],
    action: 'collect' | 'incubate',
    button: HTMLButtonElement
  ): Promise<void> {
    if (eggs.length === 0) return;
    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = action === 'collect' ? 'Recolhendo…' : 'Colocando…';
    let completed = 0;
    let lastError: unknown = null;
    for (const egg of eggs) {
      try {
        const response = action === 'collect'
          ? await onCollectEgg(egg.id)
          : await onIncubateEgg(egg.id);
        currentFarm = response.farm;
        currentGold = response.gold;
        autoRefreshedEggs.delete(egg.id);
        completed += 1;
      } catch (error) {
        lastError = error;
      }
    }
    updateBalance();
    if (completed > 0) {
      showMessage(
        action === 'collect'
          ? `${completed} ovo(s) recolhido(s) para o armazém.`
          : `${completed} ovo(s) colocado(s) na chocadeira.`
      );
      renderActiveTab();
    } else {
      showMessage(
        lastError instanceof Error ? lastError.message : 'Não foi possível concluir a ação.',
        true
      );
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }

  async function refreshEggsFromServer(): Promise<void> {
    if (eggRefreshInFlight) return;
    if (Date.now() - lastEggRefreshAt < 1500) return;
    eggRefreshInFlight = true;
    try {
      const response = await onRefreshFarm();
      currentFarm = response.farm;
      currentGold = response.gold;
      updateBalance();
      lastEggRefreshAt = Date.now();
      if (overlay.isConnected && activeTab === 'eggs') {
        renderActiveTab();
        showMessage('A chocadeira terminou! Confira o galinheiro.');
      }
    } catch {
      // A próxima verificação tenta novamente sem interromper o jogador.
    } finally {
      eggRefreshInFlight = false;
    }
  }

  function startEggTimer(): void {
    if (eggTimer !== null) window.clearInterval(eggTimer);
    eggTimer = window.setInterval(() => {
      if (!overlay.isConnected) {
        if (eggTimer !== null) window.clearInterval(eggTimer);
        eggTimer = null;
        return;
      }
      if (activeTab !== 'eggs') return;
      const timers = contentArea.querySelectorAll<HTMLElement>('[data-hatch-at]');
      let expired = false;
      timers.forEach((node) => {
        const hatchAt = Date.parse(node.dataset.hatchAt ?? '');
        if (!Number.isFinite(hatchAt)) return;
        const remaining = hatchAt - Date.now();
        if (remaining > 0) {
          node.textContent = `Nasce em ${formatCountdown(remaining)}`;
          return;
        }
        node.textContent = 'Pronto para nascer!';
        node.classList.add('is-ready');
        const eggId = node.dataset.eggId ?? '';
        if (eggId && !autoRefreshedEggs.has(eggId)) {
          autoRefreshedEggs.add(eggId);
          expired = true;
        }
      });
      if (expired) void refreshEggsFromServer();
    }, 1000);
  }

  function renderEggsTab(): void {
    if (!currentFarm.buildings.includes('coop')) {
      contentArea.append(
        makeNotice(
          'Construa um galinheiro na aba Abrigos para criar galinhas e receber ovos. Cada ampliação aumenta o espaço para animais e para ovos.',
          'gold'
        )
      );
      return;
    }

    const coopLevel = farmBuildingLevel(currentFarm.buildingLevels, 'coop');
    const coopDefinition = farmBuildingLevelDefinition(currentFarm.buildingLevels, 'coop');
    const eggCapacity = farmEggCapacity(currentFarm.buildingLevels);
    const coopOccupancy = currentFarm.animals.filter((animal) => animal.buildingId === 'coop').length;
    const coopIsFull = coopOccupancy >= coopDefinition.capacity;
    const eggs = [...(currentFarm.eggs ?? [])].sort((a, b) => {
      const aAt = Date.parse(a.hatchAt ?? a.laidAt);
      const bAt = Date.parse(b.hatchAt ?? b.laidAt);
      return aAt - bAt;
    });

    contentArea.append(
      makeNotice(
        `${coopDefinition.title} · Nível ${coopLevel}/${FARM_BUILDING_MAX_LEVEL} · ${eggs.length}/${eggCapacity} ovos. Galinhas adultas e bem cuidadas põem um ovo a cada ${Math.round(FARM_EGG_INTERVAL_MS / 60_000)} minutos; a chocadeira leva ${Math.round(FARM_EGG_INCUBATION_MS / 60_000)} minutos.`,
        'gold'
      )
    );

    const statusOf = (egg: FarmEgg): ReturnType<typeof eggStatus> => eggStatus(egg);
    const readyToIncubate = eggs.filter((egg) => statusOf(egg) === 'ready');
    const readyToCollect = eggs.filter((egg) => statusOf(egg) !== 'incubating');
    const incubating = eggs.filter((egg) => statusOf(egg) === 'incubating').length;

    const summary = make('div', 'farm-shop__eggs-summary');
    const stats = make('div', 'farm-shop__eggs-stats');
    const addStat = (label: string, value: number): void => {
      const stat = make('div', 'farm-shop__eggs-stat');
      stat.append(make('strong', '', String(value)), make('small', '', label));
      stats.append(stat);
    };
    addStat('no galinheiro', eggs.length);
    addStat('férteis', eggs.filter((egg) => egg.fertilized).length);
    addStat('chocando', incubating);
    summary.append(stats);

    const bulk = make('div', 'farm-shop__eggs-bulk');
    const incubateAllButton = make(
      'button',
      'primary-button farm-shop__buy',
      `Chocar férteis (${readyToIncubate.length})`
    );
    incubateAllButton.type = 'button';
    incubateAllButton.disabled = readyToIncubate.length === 0;
    incubateAllButton.addEventListener('click', () => {
      void runEggBulkAction(readyToIncubate, 'incubate', incubateAllButton);
    });

    const collectAllButton = make(
      'button',
      'farm-shop__egg-button farm-shop__egg-button--ghost',
      `Recolher prontos (${readyToCollect.length})`
    );
    collectAllButton.type = 'button';
    collectAllButton.disabled = readyToCollect.length === 0;
    collectAllButton.addEventListener('click', () => {
      void runEggBulkAction(readyToCollect, 'collect', collectAllButton);
    });

    const refreshButton = make('button', 'farm-shop__trough-button', 'Atualizar');
    refreshButton.type = 'button';
    refreshButton.addEventListener('click', async () => {
      refreshButton.disabled = true;
      refreshButton.textContent = 'Atualizando…';
      try {
        const response = await onRefreshFarm();
        currentFarm = response.farm;
        currentGold = response.gold;
        updateBalance();
        showMessage('Galinheiro atualizado!');
        renderActiveTab();
      } catch (error) {
        showMessage(error instanceof Error ? error.message : 'Não foi possível atualizar o galinheiro.', true);
        refreshButton.disabled = false;
        refreshButton.textContent = 'Atualizar';
      }
    });
    bulk.append(incubateAllButton, collectAllButton, refreshButton);
    summary.append(bulk);
    contentArea.append(summary);

    if (eggs.length === 0) {
      const empty = make('div', 'farm-shop__eggs-empty');
      empty.append(
        make('div', 'farm-shop__eggs-empty-icon', '🥚'),
        make('strong', 'farm-shop__eggs-empty-title', 'Nenhum ovo no galinheiro ainda'),
        make(
          'p',
          'farm-shop__eggs-empty-hint',
          'Galinhas adultas, saudáveis e felizes começam a botar após alguns minutos. Compre uma galinha na aba Animais ou amplie o galinheiro para receber mais aves.'
        )
      );
      contentArea.append(empty);
      return;
    }

    const statusLabels: Record<ReturnType<typeof eggStatus>, string> = {
      common: 'Comum',
      ready: 'Fértil',
      incubating: 'Chocando',
      hatching: 'Nascendo'
    };

    const grid = make('div', 'farm-shop__grid farm-shop__eggs-grid');
    eggs.forEach((egg) => {
      const status = statusOf(egg);
      const mother = currentFarm.animals.find((animal) => animal.id === egg.motherId);
      const card = make('article', `farm-shop__egg-card farm-shop__egg-card--${status}`);

      const head = make('div', 'farm-shop__egg-head');
      const icon = make(
        'div',
        'farm-shop__egg-icon',
        status === 'incubating' || status === 'hatching' ? '🐣' : '🥚'
      );
      icon.setAttribute('aria-hidden', 'true');
      const badge = make(
        'span',
        `farm-shop__egg-badge farm-shop__egg-badge--${status}`,
        statusLabels[status]
      );
      head.append(icon, badge);

      const name = make('h3', 'farm-shop__egg-name', egg.fertilized ? 'Ovo fértil' : 'Ovo caipira');
      const meta = make(
        'p',
        'farm-shop__meta',
        `Posto por ${mother?.name ?? 'galinha'} · Rank ${egg.tier.toUpperCase()}`
      );
      card.append(head, name, meta);

      if (status === 'incubating' && egg.hatchAt) {
        const timer = make('strong', 'farm-shop__egg-timer');
        timer.dataset.hatchAt = egg.hatchAt;
        timer.dataset.eggId = egg.id;
        const remaining = Date.parse(egg.hatchAt) - Date.now();
        timer.textContent = remaining > 0 ? `Nasce em ${formatCountdown(remaining)}` : 'Pronto para nascer!';
        card.append(
          timer,
          make(
            'p',
            'farm-shop__egg-hint',
            'A chocadeira está aquecida. O pintinho nasce automaticamente quando o tempo terminar e houver espaço no galinheiro.'
          )
        );
      } else if (status === 'hatching') {
        card.append(
          make('strong', 'farm-shop__egg-timer is-ready', 'Pronto para nascer!'),
          make(
            'p',
            'farm-shop__egg-hint',
            coopIsFull
              ? 'O galinheiro está lotado. Amplie o abrigo na aba Abrigos para o pintinho nascer.'
              : 'O pintinho nasce na próxima atualização do galinheiro. Use o botão Atualizar.'
          )
        );
      } else if (status === 'common') {
        card.append(
          make('p', 'farm-shop__egg-hint', 'Ovo comum: recolha para o armazém e venda por 90 ouro.')
        );
      } else {
        card.append(
          make(
            'p',
            'farm-shop__egg-hint',
            `Ovo fértil: coloque na chocadeira e aguarde ${Math.round(FARM_EGG_INCUBATION_MS / 60_000)} minutos para o pintinho nascer.`
          )
        );
      }

      const actionsRow = make('div', 'farm-shop__egg-actions');
      if (status === 'incubating' || status === 'hatching') {
        const waiting = make(
          'button',
          'farm-shop__egg-button',
          status === 'incubating' ? 'Chocando…' : 'Aguardando nascimento'
        );
        waiting.type = 'button';
        waiting.disabled = true;
        actionsRow.append(waiting);
      } else {
        if (status === 'ready') {
          const incubateButton = make(
            'button',
            'primary-button farm-shop__egg-button',
            `Chocar · ${Math.round(FARM_EGG_INCUBATION_MS / 60_000)} min`
          );
          incubateButton.type = 'button';
          incubateButton.addEventListener('click', () => {
            void runEggAction(egg, 'incubate', incubateButton);
          });
          actionsRow.append(incubateButton);
        }
        const collectButton = make(
          'button',
          'farm-shop__egg-button farm-shop__egg-button--ghost',
          'Recolher para o armazém'
        );
        collectButton.type = 'button';
        collectButton.addEventListener('click', () => {
          void runEggAction(egg, 'collect', collectButton);
        });
        actionsRow.append(collectButton);
      }

      card.append(actionsRow);
      grid.append(card);
    });
    contentArea.append(grid);
  }

  function renderCareTab(): void {
    contentArea.append(
      makeNotice(
        'Transforme suas colheitas em ração, abasteça os comedouros e mantenha os bebedouros cheios. Animais bem cuidados produzem mais e vivem mais felizes.',
        'plain'
      )
    );

    if (currentFarm.animals.length > 0) {
      const sectionTitle = make('h3', 'farm-shop__section-title', 'Seus animais');
      const statusGrid = make('div', 'farm-shop__status-grid');
      currentFarm.animals.forEach((animal) => {
        const card = make('div', 'farm-shop__status-card');
        const name = make('strong', 'farm-shop__status-name', animal.name);
        const needs = make(
          'p',
          'farm-shop__status-needs',
          `🍽 Fome ${animal.hunger ?? 100}/100 · 💧 Sede ${animal.hydration ?? 100}/100`
        );
        card.append(name, needs);
        statusGrid.append(card);
      });
      contentArea.append(sectionTitle, statusGrid);
    }

    const recipes: Array<{ species: AnimalSpeciesId; title: string; icon: string; recipe: string }> = [
      { species: 'chicken', title: 'Ração para galinhas', icon: '🐔', recipe: '2 Milhos + 1 Trigo' },
      { species: 'cow', title: 'Ração para bovinos', icon: '🐄', recipe: '1 Milho + 2 Trigos' },
      { species: 'horse', title: 'Ração para cavalos', icon: '🐎', recipe: '1 Milho + 2 Cenouras' }
    ];

    contentArea.append(make('h3', 'farm-shop__section-title', 'Preparar ração'));
    const recipeGrid = make('div', 'farm-shop__grid farm-shop__grid--recipes');
    recipes.forEach((recipe) => {
      const stock = currentFarm.storage[`feed-${recipe.species}`] ?? 0;
      const card = make('article', 'farm-shop__card farm-shop__card--recipe');
      const head = make('div', 'farm-shop__card-head');
      const icon = make('div', 'farm-shop__icon', recipe.icon);
      icon.setAttribute('aria-hidden', 'true');
      const titleWrap = make('div', 'farm-shop__card-title-wrap');
      const name = make('h3', 'farm-shop__card-name', recipe.title);
      const recipeText = make('p', 'farm-shop__meta', recipe.recipe);
      titleWrap.append(name, recipeText);
      head.append(icon, titleWrap);

      const stockLine = make('p', 'farm-shop__stock-line');
      stockLine.append(
        make('span', '', 'Ração pronta'),
        make('strong', '', String(stock))
      );

      const craft = make('button', 'primary-button farm-shop__buy', 'Preparar 1 ração');
      craft.type = 'button';
      craft.addEventListener('click', async () => {
        craft.disabled = true;
        craft.textContent = 'Preparando…';
        try {
          const response = await onCraftFeed(recipe.species, 1);
          currentFarm = response.farm;
          currentGold = response.gold;
          updateBalance();
          showMessage(response.message ?? 'Ração preparada!');
          renderActiveTab();
        } catch (error) {
          showMessage(error instanceof Error ? error.message : 'Colheita insuficiente para preparar ração.', true);
          craft.disabled = false;
          craft.textContent = 'Preparar 1 ração';
        }
      });

      card.append(head, stockLine, craft);
      recipeGrid.append(card);
    });
    contentArea.append(recipeGrid);

    contentArea.append(make('h3', 'farm-shop__section-title', 'Comedouros e bebedouros'));
    if (currentFarm.buildings.length === 0) {
      contentArea.append(
        makeNotice(
          'Construa primeiro um galinheiro, curral ou estábulo para instalar comedouros e bebedouros.',
          'plain'
        )
      );
      return;
    }

    (Object.keys(FARM_BUILDINGS) as FarmBuildingId[]).forEach((buildingId) => {
      if (!currentFarm.buildings.includes(buildingId)) return;
      const building = FARM_BUILDINGS[buildingId];
      const care = currentFarm.animalCare?.[buildingId] ?? { feed: 0, water: 0 };
      const species = building.allowedSpecies[0]!;
      const level = farmBuildingLevel(currentFarm.buildingLevels, buildingId);
      const levelDefinition = farmBuildingLevelDefinition(currentFarm.buildingLevels, buildingId);
      const occupancy = currentFarm.animals.filter((animal) => animal.buildingId === buildingId).length;
      const card = make('div', 'farm-shop__trough');

      const info = make('div', 'farm-shop__trough-info');
      const heading = make(
        'strong',
        'farm-shop__trough-name',
        `${building.name} · Nível ${level}/${FARM_BUILDING_MAX_LEVEL}`
      );
      const occupancyLine = make(
        'p',
        'farm-shop__trough-stock',
        `${levelDefinition.title} · ${occupancy}/${levelDefinition.capacity} animais`
      );
      const values = make(
        'p',
        'farm-shop__trough-values',
        `🥣 Comedouro ${care.feed}/30 · 🚰 Bebedouro ${care.water}/30`
      );
      const stock = make(
        'p',
        'farm-shop__trough-stock',
        `Ração disponível: ${currentFarm.storage[`feed-${species}`] ?? 0}`
      );
      info.append(heading, occupancyLine, values, stock);

      const actions = make('div', 'farm-shop__trough-actions');
      (['feed', 'water'] as const).forEach((kind) => {
        const button = make(
          'button',
          'farm-shop__trough-button',
          kind === 'feed' ? 'Abastecer comedouro +5' : 'Encher bebedouro +5'
        );
        button.type = 'button';
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            const response = await onFillTrough(buildingId, kind, 5);
            currentFarm = response.farm;
            currentGold = response.gold;
            updateBalance();
            showMessage(response.message ?? 'Instalação abastecida!');
            renderActiveTab();
          } catch (error) {
            showMessage(error instanceof Error ? error.message : 'Não foi possível abastecer.', true);
            button.disabled = false;
          }
        });
        actions.append(button);
      });

      card.append(info, actions);
      contentArea.append(card);
    });
  }

  btnTabBuildings.addEventListener('click', () => {
    activeTab = 'buildings';
    renderActiveTab();
  });
  btnTabAnimals.addEventListener('click', () => {
    activeTab = 'animals';
    renderActiveTab();
  });
  btnTabEggs.addEventListener('click', () => {
    activeTab = 'eggs';
    renderActiveTab();
  });
  btnTabSeeds.addEventListener('click', () => {
    activeTab = 'seeds';
    renderActiveTab();
  });
  btnTabCare.addEventListener('click', () => {
    activeTab = 'care';
    renderActiveTab();
  });

  let keyHandler: ((event: KeyboardEvent) => void) | null = null;
  const stopEggTimer = (): void => {
    if (eggTimer !== null) window.clearInterval(eggTimer);
    eggTimer = null;
  };
  const closePanel = (): void => {
    stopEggTimer();
    if (keyHandler) window.removeEventListener('keydown', keyHandler);
    onClose();
  };
  const goToFarm = (): void => {
    stopEggTimer();
    if (keyHandler) window.removeEventListener('keydown', keyHandler);
    onGoToFarm();
  };
  closeBtn.addEventListener('click', closePanel);
  backButton.addEventListener('click', goToFarm);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closePanel();
  });

  keyHandler = (event: KeyboardEvent) => {
    if (event.key === 'Escape') closePanel();
  };
  window.addEventListener('keydown', keyHandler);

  root.append(overlay);
  renderActiveTab();
  startEggTimer();
}
