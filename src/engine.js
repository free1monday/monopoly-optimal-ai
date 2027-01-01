import {
  BOARD, PROPERTY_BY_ID, GROUP_PROPERTIES, CHANCE_CARDS, COMMUNITY_CHEST_CARDS,
  CARDS_BY_DECK, PLAYER_COLORS, money, moneyShort,
} from './data.js';

export const MAX_TRADE_OFFERS_PER_TURN = 2;
export const MAX_AUCTION_ACTIONS = 40;
const freshContext = () => ({
  doubles: 0,
  extraRoll: false,
  sentToJail: false,
  suppressExtraRoll: false,
  jailRoll: false,
  jailTurnOver: false,
  forcedRoll: null,
  rolls: 0,
});

const cloneCard = (card) => ({ ...card, effect: { ...card.effect } });
const shuffled = (cards, rng) => {
  const result = cards.map(cloneCard);
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

/**
 * State/Engine layer. It deliberately has no DOM or AI imports, so rules can be
 * tested in Node and the same engine can drive a browser or a simulation.
 */
export class MonopolyGame {
  constructor({
    playerCount = 4, human = true, manual = false, names = [], rng = Math.random, cardsAuto = false, auction = true,
  } = {}) {
    if (playerCount < 2 || playerCount > 6) throw new Error('Игроков должно быть от 2 до 6');
    this.rng = rng;
    this.manual = manual;
    // Manual hot-seat mode asks which real card was drawn (cardsAuto = false);
    // bots and auto mode draw from the shuffled deck as usual.
    this.cardsAuto = cardsAuto;
    // House rule: with auction disabled a declined property simply stays in the
    // bank (no open auction phase is ever started).
    this.auctionEnabled = auction !== false;
    this.logSequence = 0;
    const botNumber = { value: 0 };
    const players = Array.from({ length: playerCount }, (_, id) => {
      // Manual mode is an educational, hot-seat simulator: every seat is
      // controlled by a person and dice are supplied through rollDice([a, b]).
      const isHuman = manual ? true : human && id === 0;
      if (!isHuman) botNumber.value += 1;
      const defaultName = isHuman ? (manual ? `Игрок ${id + 1}` : 'Вы') : `Бот ${botNumber.value}`;
      return {
        id,
        name: manual && names[id] ? names[id] : defaultName,
        isHuman,
        color: PLAYER_COLORS[id].color,
        balance: 1500,
        position: 0,
        inJail: false,
        jailTurns: 0,
        jailCards: [],
        active: true,
      };
    });
    this.state = {
      players,
      manual,
      auctionEnabled: this.auctionEnabled,
      properties: BOARD.filter((cell) => cell.price).map((cell) => ({
        id: cell.id, owner: null, houses: 0, hotel: false, mortgaged: false,
      })),
      bank: { houses: 32, hotels: 12 },
      decks: {
        chance: shuffled(CHANCE_CARDS, rng),
        community: shuffled(COMMUNITY_CHEST_CARDS, rng),
      },
      current: 0,
      phase: 'awaitingRoll',
      turn: 1,
      round: 1,
      dice: [1, 1],
      context: freshContext(),
      pending: null,
      pendingCard: null,
      auction: null,
      pendingTrade: null,
      tradeOffersThisTurn: 0,
      log: [],
      gameOver: false,
      winner: null,
      lastEvent: null,
    };
    this.log(`Игра началась: у каждого игрока ${money(1500)}. Банк: 32 дома и 12 отелей.`, 'system');
    this.beginTurn();
  }

  get currentPlayer() { return this.state.players[this.state.current]; }
  cell(id) { return BOARD[id]; }
  propertyState(id) { return this.state.properties.find((property) => property.id === id); }
  player(id) { return this.state.players[id]; }
  activePlayers() { return this.state.players.filter((player) => player.active); }
  ownedProperties(playerId) { return this.state.properties.filter((property) => property.owner === playerId); }

  log(text, type = 'info') {
    const entry = { id: ++this.logSequence, turn: this.state?.turn || 1, text, type };
    this.state.log.push(entry);
    if (this.state.log.length > 1200) this.state.log.shift();
    this.state.lastEvent = entry;
    return entry;
  }

  beginTurn() {
    const state = this.state;
    if (state.gameOver) return;
    if (!this.currentPlayer.active) {
      this.advanceTurn();
      return;
    }
    state.context = freshContext();
    state.pending = null;
    state.pendingCard = null;
    state.auction = null;
    state.pendingTrade = null;
    state.tradeOffersThisTurn = 0;
    state.phase = this.currentPlayer.inJail ? 'awaitingJail' : 'awaitingRoll';
    this.log(`Ход ${this.currentPlayer.name}${this.currentPlayer.inJail ? ` — в тюрьме, пропущено ${this.currentPlayer.jailTurns}/3` : ''}.`, 'turn');
  }

  advanceTurn() {
    const state = this.state;
    if (state.gameOver) return;
    let next = state.current;
    for (let i = 0; i < state.players.length; i += 1) {
      next = (next + 1) % state.players.length;
      if (next === 0) state.round += 1;
      if (state.players[next].active) break;
    }
    state.current = next;
    state.turn += 1;
    this.beginTurn();
  }

  finishTurn() {
    const state = this.state;
    if (state.gameOver) return;
    const player = this.currentPlayer;
    state.pending = null;
    state.pendingCard = null;
    state.auction = null;
    state.pendingTrade = null;
    if (player.active && state.context.extraRoll && !state.context.sentToJail && !state.context.suppressExtraRoll) {
      state.context.extraRoll = false;
      state.context.rolls = 0;
      state.phase = 'awaitingRoll';
      this.log(`${player.name}: дубль — дополнительный бросок.`, 'dice');
      return;
    }
    state.context.extraRoll = false;
    this.advanceTurn();
  }

  endTurn() {
    const state = this.state;
    if (state.phase === 'awaitingJail' && state.context.jailTurnOver) {
      // Ход в тюрьме уже потрачен (неудачный дубль) — просто передаём кубики.
      state.context.jailTurnOver = false;
      state.context.jailRoll = false;
      state.context.extraRoll = false;
      this.finishTurn();
      return;
    }
    if (state.phase !== 'awaitingActions') throw new Error('Ход еще не завершен действиями');
    this.finishTurn();
  }

  rollDice(forcedDice = null) {
    const state = this.state;
    if (state.phase !== 'awaitingRoll' || state.gameOver) throw new Error('Сейчас нельзя бросать кости');
    const player = this.currentPlayer;
    if (!player.active) return;
    const dice = forcedDice || this.diceOverride || [this.die(), this.die()];
    this.diceOverride = null;
    if (dice.length !== 2 || dice.some((die) => !Number.isInteger(die) || die < 1 || die > 6)) {
      throw new Error('Некорректные значения костей');
    }
    state.dice = [...dice];
    const total = dice[0] + dice[1];
    const doubles = dice[0] === dice[1];

    if (player.inJail && state.context.jailRoll) {
      this.rollFromJail(player, dice, total, doubles);
      return;
    }

    state.context.rolls += 1;
    state.context.doubles = doubles ? state.context.doubles + 1 : 0;
    this.log(`${player.name} бросает ${dice[0]} + ${dice[1]} = ${total}${doubles ? ' (дубль)' : ''}.`, 'dice');

    if (state.context.doubles >= 3) {
      this.log(`${player.name}: три дубля подряд — прямой путь в тюрьму.`, 'jail');
      this.sendToJail(player, 'three doubles');
      state.context.extraRoll = false;
      this.finishTurn();
      return;
    }

    this.movePlayer(player, total, true);
    if (doubles && state.context.doubles < 3) state.context.extraRoll = true;
    this.resolveLanding(player, { diceTotal: total, source: 'roll' });
    this.afterMovement(player);
  }

  die() { return 1 + Math.floor(this.rng() * 6); }

  /**
   * Manual simulator entry point: the dice are already known (real roll).
   * Kept as an alias so the UI does not need to know about internal fields.
   */
  rollDiceAt(first, second) {
    if (!Number.isInteger(first) || !Number.isInteger(second) || first < 1 || first > 6 || second < 1 || second > 6) {
      throw new Error('Значения кубиков должны быть целыми от 1 до 6');
    }
    this.diceOverride = [first, second];
    this.rollDice();
  }

  rollFromJail(player, dice, total, doubles) {
    const state = this.state;
    state.context.jailRoll = false;
    state.context.rolls += 1;
    this.log(`${player.name} пытается выйти из тюрьмы: ${dice[0]} + ${dice[1]} = ${total}.`, 'dice');
    if (doubles) {
      player.inJail = false;
      player.jailTurns = 0;
      state.context.suppressExtraRoll = true;
      state.context.extraRoll = false;
      this.log(`${player.name} выбросил дубль и выходит из тюрьмы.`, 'jail');
      this.movePlayer(player, total, true);
      this.resolveLanding(player, { diceTotal: total, source: 'jail' });
      this.afterMovement(player);
      return;
    }

    player.jailTurns += 1;
    state.context.extraRoll = false;
    state.context.suppressExtraRoll = true;
    if (player.jailTurns < 3) {
      // Игрок остаётся в тюрьме. Фаза awaitingJail остаётся, но ход уже
      // исчерпан (context.jailTurnOver), поэтому доступно только завершение хода
      // и тюремное окно не предлагает повторных решений.
      this.log(`${player.name}: дубля нет. Ход в тюрьме завершён, пропущено ${player.jailTurns}/3.`, 'jail');
      state.context.jailTurnOver = true;
      state.phase = 'awaitingJail';
      return;
    }

    // Домашнее правило: три хода в тюрьме — и игрок выходит без оплаты.
    this.log(`${player.name}: три хода в тюрьме — освобождение без оплаты и движение на ${total}.`, 'jail');
    player.inJail = false;
    player.jailTurns = 0;
    state.context.forcedRoll = null;
    this.movePlayer(player, total, true);
    this.resolveLanding(player, { diceTotal: total, source: 'jail' });
    this.afterMovement(player);
  }

  afterMovement(player) {
    const state = this.state;
    if (state.gameOver) return;
    if (!player.active) {
      this.finishTurn();
      return;
    }
    if (state.context.sentToJail) {
      this.finishTurn();
      return;
    }
    if (state.pendingCard) {
      state.phase = 'awaitingCard';
      return;
    }
    if (state.pending?.type === 'purchase') {
      state.phase = 'awaitingPurchase';
      return;
    }
    state.phase = 'awaitingActions';
  }

  jailAction(action) {
    const state = this.state;
    if (state.phase !== 'awaitingJail') throw new Error('Сейчас не требуется решение по тюрьме');
    const player = this.currentPlayer;
    if (!player.inJail) throw new Error('Игрок не в тюрьме');
    if (state.context.jailTurnOver && action !== 'end') {
      throw new Error('Ход в тюрьме уже потрачен — завершите ход');
    }
    if (action === 'roll') {
      state.context.jailRoll = true;
      state.phase = 'awaitingRoll';
      this.log(`${player.name} пытается выйти из тюрьмы дублем.`, 'jail');
      return;
    }
    if (action === 'pass') {
      // Home rule: each turn in jail the player chooses between skipping the
      // turn and paying the 50 000 ₽ bail. After the third skipped turn the
      // player is released for free and moves by the last dice total.
      player.jailTurns += 1;
      state.context.jailRoll = false;
      state.context.extraRoll = false;
      if (player.jailTurns < 3) {
        this.log(`${player.name} пропускает ход в тюрьме. Пропущено ${player.jailTurns}/3.`, 'jail');
        this.finishTurn();
        return;
      }
      // Освобождение по домашнему правилу: бросаем две кости и двигаем фишку.
      const dice = [this.die(), this.die()];
      const steps = dice[0] + dice[1];
      state.dice = [...dice];
      this.log(`${player.name}: три хода в тюрьме пропущены — освобождение без оплаты, бросок ${dice[0]} + ${dice[1]} = ${steps}.`, 'jail');
      player.inJail = false;
      player.jailTurns = 0;
      state.context.suppressExtraRoll = true;
      state.context.jailRoll = false;
      this.movePlayer(player, steps, true);
      this.resolveLanding(player, { diceTotal: steps, source: 'jail' });
      this.afterMovement(player);
      return;
    }
    if (action === 'pay') {
      if (player.balance < 50) throw new Error('Недостаточно средств для выкупа');
      if (!this.payBank(player, 50, 'выкуп из тюрьмы')) {
        if (!player.active) this.finishTurn();
        return;
      }
      player.inJail = false;
      player.jailTurns = 0;
      state.context.jailRoll = false;
      state.phase = 'awaitingRoll';
      this.log(`${player.name} заплатил 50 000 ₽ и снова может бросить кости.`, 'jail');
      return;
    }
    if (action === 'end') {
      state.context.jailTurnOver = false;
      state.context.jailRoll = false;
      state.context.extraRoll = false;
      this.log(`${player.name} завершает ход в тюрьме. Пропущено ${player.jailTurns}/3.`, 'jail');
      this.finishTurn();
      return;
    }
    if (action === 'card') {
      const card = player.jailCards[0];
      if (!card) throw new Error('Карточки выхода из тюрьмы нет');
      this.useJailCard(player, card);
      player.inJail = false;
      player.jailTurns = 0;
      state.context.jailRoll = false;
      state.phase = 'awaitingRoll';
      this.log(`${player.name} использовал карточку выхода из тюрьмы.`, 'jail');
      return;
    }
    throw new Error(`Неизвестное действие тюрьмы: ${action}`);
  }

  useJailCard(player, card) {
    const index = player.jailCards.findIndex((item) => item.id === card.id);
    if (index < 0) throw new Error('Карточка не найдена');
    player.jailCards.splice(index, 1);
    const deck = this.state.decks[card.deck];
    if (deck) deck.push(cloneCard(card));
    this.log(`${player.name} вернул карточку в низ колоды «${card.deck === 'chance' ? 'Шанс' : 'Казна'}».`, 'card');
  }

  movePlayer(player, steps, collectGO = true) {
    if (!Number.isInteger(steps)) throw new Error('Шаги должны быть целыми');
    const direction = steps >= 0 ? 1 : -1;
    for (let i = 0; i < Math.abs(steps); i += 1) {
      player.position = (player.position + direction + 40) % 40;
      if (direction === 1 && player.position === 0 && collectGO) {
        player.balance += 200;
        this.log(`${player.name} прошёл «Вперёд»: банк выплатил 200 000 ₽.`, 'money');
      }
    }
  }

  advanceTo(player, target, collectGO = true) {
    const distance = (target - player.position + 40) % 40;
    if (distance === 0 && target === 0) {
      player.balance += 200;
      this.log(`${player.name} вернулся на «Вперёд»: +200 000 ₽.`, 'money');
    } else {
      this.movePlayer(player, distance, collectGO);
    }
  }

  nearest(player, kind) {
    for (let distance = 1; distance <= 40; distance += 1) {
      const index = (player.position + distance) % 40;
      if (BOARD[index].type === kind) return { index, distance };
    }
    throw new Error(`Не найден объект типа ${kind}`);
  }

  sendToJail(player, reason) {
    player.position = 10;
    player.inJail = true;
    player.jailTurns = 0;
    this.state.context.sentToJail = true;
    this.state.context.extraRoll = false;
    this.log(`${player.name} отправлен в тюрьму: ${reason}. «Вперёд» не засчитывается. В тюрьме: пропуск хода или залог 50 000 ₽, после трёх пропусков — освобождение.`, 'jail');
  }

  resolveLanding(player, options = {}) {
    const state = this.state;
    if (!player.active || state.gameOver) return;
    const cell = this.cell(player.position);
    const depth = options.cardDepth || 0;
    if (cell.type === 'property' || cell.type === 'railroad' || cell.type === 'utility') {
      const property = this.propertyState(cell.id);
      if (property.owner === null) {
        state.pending = {
          type: 'purchase', propertyId: cell.id,
          rentMultiplier: options.rentMultiplier || 1, source: options.source || 'move',
        };
        this.log(`${player.name} попал на свободный объект «${cell.name}».`, 'property');
      } else if (property.owner === player.id) {
        this.log(`${player.name} находится на собственном объекте «${cell.name}».`, 'property');
      } else if (property.mortgaged) {
        this.log(`«${cell.name}» в залоге — рента не взимается.`, 'rent');
      } else {
        const owner = this.player(property.owner);
        const rent = this.calculateRent(cell.id, owner.id, options);
        this.payPlayer(player, owner, rent, `рента за «${cell.name}»`);
      }
      return;
    }
    if (cell.type === 'chance' || cell.type === 'community') {
      if (depth === 0 && this.manual && !this.cardsAuto && player.isHuman) {
        state.pendingCard = { deck: cell.type, cellId: cell.id };
        state.phase = 'awaitingCard';
        this.log(`${player.name} попал на «${cell.name}» — внесите вытянутую карту.`, 'card');
        return;
      }
      this.drawCard(player, cell.type, depth);
      return;
    }
    if (cell.type === 'tax') {
      this.payBank(player, cell.amount, cell.name);
      return;
    }
    if (cell.type === 'goToJail') {
      this.sendToJail(player, 'клетка «Отправляйтесь в тюрьму»');
      return;
    }
    if (cell.type === 'jail') {
      this.log(`${player.name} на клетке «Тюрьма» — это просто визит: ${player.name} не арестован и продолжает ход как обычно.`, 'jail');
    }
    if (cell.type === 'freeParking') this.log(`${player.name} на бесплатной стоянке — без штрафов.`, 'info');
    if (cell.type === 'go') this.log(`${player.name} на «Вперёд».`, 'info');
  }

  drawCard(player, deckName, depth = 0, cardSpec = null) {
    const state = this.state;
    if (depth > 4) {
      this.log('Цепочка карт ограничена защитой от зацикливания.', 'system');
      return;
    }
    let deck = state.decks[deckName];
    if (!deck.length) {
      deck = shuffled(state.discards?.[deckName] || [], this.rng);
      state.decks[deckName] = deck;
    }
    let card = null;
    if (cardSpec) {
      const choice = cardSpec.id
        ? deck.find((item) => item.id === cardSpec.id)
          || (CARDS_BY_DECK[deckName] || []).find((item) => item.id === cardSpec.id)
        : null;
      const chosen = choice || cardSpec;
      if (chosen.effect?.type === 'jailCard') {
        // A held card is not returned to the deck until it is used.
        deck = deck.filter((item) => item.id !== chosen.id);
        state.decks[deckName] = deck;
        card = cloneCard(chosen);
      } else {
        const index = deck.findIndex((item) => item.id === chosen.id);
        if (index >= 0) card = deck.splice(index, 1)[0];
        else card = cloneCard(chosen);
      }
    } else {
      if (!deck.length) {
        this.log('Колода пуста — карта пропущена.', 'system');
        return;
      }
      card = deck.shift();
    }
    const deckLabel = deckName === 'chance' ? 'Шанс' : 'Общественная казна';
    this.log(`${player.name} вытянул карту «${deckLabel}»: ${card.text}`, 'card');
    if (card.effect.type === 'jailCard') {
      player.jailCards.push(cloneCard(card));
      this.log(`${player.name} сохранил карточку «Выход из тюрьмы».`, 'card');
      return;
    }
    // Non-held cards go to the bottom immediately, including when their effect
    // causes another card to be drawn.
    state.decks[deckName].push(cloneCard(card));
    const effect = card.effect;
    if (effect.type === 'bank') {
      if (effect.amount >= 0) this.collectBank(player, effect.amount, card.text);
      else this.payBank(player, -effect.amount, card.text);
    } else if (effect.type === 'move') {
      this.advanceTo(player, effect.target, true);
      this.resolveLanding(player, {
        diceTotal: this.state.dice[0] + this.state.dice[1],
        cardDepth: depth + 1,
        source: 'card',
      });
    } else if (effect.type === 'nearest') {
      const nearest = this.nearest(player, effect.kind);
      this.movePlayer(player, nearest.distance, true);
      this.resolveLanding(player, {
        diceTotal: this.state.dice[0] + this.state.dice[1],
        rentMultiplier: effect.rentMultiplier || 1,
        cardDepth: depth + 1,
        source: 'card',
      });
    } else if (effect.type === 'back') {
      this.movePlayer(player, -effect.steps, false);
      this.resolveLanding(player, { cardDepth: depth + 1, source: 'card' });
    } else if (effect.type === 'jail') {
      this.sendToJail(player, 'карта');
    } else if (effect.type === 'repairs') {
      let houses = 0;
      let hotels = 0;
      for (const property of this.ownedProperties(player.id)) {
        if (property.hotel) hotels += 1;
        else houses += property.houses;
      }
      const amount = houses * effect.house + hotels * effect.hotel;
      this.log(`${player.name}: ${houses} домов и ${hotels} отелей — ремонт ${money(amount)}.`, 'card');
      if (amount > 0) this.payBank(player, amount, 'ремонт имущества');
    } else if (effect.type === 'payEach') {
      for (const opponent of this.activePlayers()) {
        if (opponent.id !== player.id && player.active) this.payPlayer(player, opponent, effect.amount, 'карта: выплата каждому');
      }
    } else if (effect.type === 'collectEach') {
      for (const opponent of this.activePlayers()) {
        if (opponent.id !== player.id && opponent.active) this.payPlayer(opponent, player, effect.amount, 'карта: выплата игроку');
      }
    }
  }

  /**
   * Manual simulator: apply the card that was actually drawn from the real deck.
   * `cardSpec` may be `{ id }` or a full card object ({ id, text, short, effect }).
   */
  cardAction(cardSpec) {
    const state = this.state;
    if (state.phase !== 'awaitingCard' || !state.pendingCard) {
      throw new Error('Сейчас не требуется ввод карты');
    }
    const player = this.currentPlayer;
    if (!player.isHuman) throw new Error('Карта вносится только для игрока-человека');
    if (!cardSpec || (cardSpec.id === undefined && !cardSpec.effect)) throw new Error('Выберите карту');
    const deckName = state.pendingCard.deck;
    state.pendingCard = null;
    state.phase = 'awaitingActions';
    this.drawCard(player, deckName, 0, cardSpec);
    this.afterMovement(player);
  }

  buyProperty(playerId, propertyId) {
    const state = this.state;
    if (state.phase !== 'awaitingPurchase' || state.pending?.propertyId !== propertyId) {
      throw new Error('Покупка сейчас недоступна');
    }
    const player = this.player(playerId);
    const cell = PROPERTY_BY_ID[propertyId];
    const property = this.propertyState(propertyId);
    if (!player.active || property.owner !== null || player.balance < cell.price) throw new Error('Невозможно купить объект');
    player.balance -= cell.price;
    property.owner = player.id;
    this.log(`${player.name} купил «${cell.name}» за ${money(cell.price)}. Остаток: ${money(player.balance)}.`, 'purchase');
    state.pending = null;
    state.phase = 'awaitingActions';
    return true;
  }

  declinePurchase(playerId, propertyId) {
    const state = this.state;
    if (state.phase !== 'awaitingPurchase' || state.pending?.propertyId !== propertyId) {
      throw new Error('Отказ сейчас недоступен');
    }
    const player = this.player(playerId);
    state.pending = null;
    if (!this.auctionEnabled) {
      this.log(`${player.name} отказался от покупки «${PROPERTY_BY_ID[propertyId].name}» — объект остаётся в банке (аукцион отключён).`, 'auction');
      if (state.phase === 'awaitingPurchase') state.phase = 'awaitingActions';
      return;
    }
    this.log(`${player.name} отказался от покупки «${PROPERTY_BY_ID[propertyId].name}» — обязательный аукцион.`, 'auction');
    this.startAuction(propertyId);
  }

  startAuction(propertyId) {
    const state = this.state;
    if (!this.auctionEnabled) {
      state.pending = null;
      if (state.phase === 'awaitingPurchase') state.phase = 'awaitingActions';
      return;
    }
    const first = state.players.find((player) => player.active);
    if (!first) return;
    state.auction = {
      propertyId,
      currentBid: 1,
      highestBidder: null,
      turn: first.id,
      passed: [],
      actions: 0,
      history: [],
    };
    state.phase = 'awaitingAuction';
    this.log(`Аукцион «${PROPERTY_BY_ID[propertyId].name}»: стартовая ставка 1 000 ₽; могут участвовать все игроки.`, 'auction');
  }

  auctionMinimumBid() {
    const auction = this.state.auction;
    if (!auction) return 1;
    return auction.highestBidder === null ? 1 : auction.currentBid + 1;
  }

  auctionBid(playerId, rawAmount) {
    const state = this.state;
    const auction = state.auction;
    if (state.phase !== 'awaitingAuction' || !auction || auction.turn !== playerId) throw new Error('Не ваш ход на аукционе');
    const player = this.player(playerId);
    const amount = Math.floor(rawAmount);
    if (!Number.isFinite(amount)) throw new Error('Введите корректную сумму ставки');
    const minimum = this.auctionMinimumBid();
    if (!player.active || auction.passed.includes(playerId) || amount < minimum || amount > player.balance) {
      throw new Error(`Ставка должна быть от ${minimum} до ${player.balance}`);
    }
    auction.currentBid = amount;
    auction.highestBidder = playerId;
    auction.actions += 1;
    auction.history.push({ playerId, amount, action: 'bid' });
    this.log(`${player.name} сделал ставку ${money(amount)} на «${PROPERTY_BY_ID[auction.propertyId].name}».`, 'auction');
    this.advanceAuction();
  }

  auctionPass(playerId) {
    const state = this.state;
    const auction = state.auction;
    if (state.phase !== 'awaitingAuction' || !auction || auction.turn !== playerId) throw new Error('Не ваш ход на аукционе');
    if (!auction.passed.includes(playerId)) auction.passed.push(playerId);
    auction.actions += 1;
    auction.history.push({ playerId, action: 'pass' });
    this.log(`${this.player(playerId).name} прошел аукцион «${PROPERTY_BY_ID[auction.propertyId].name}».`, 'auction');
    this.advanceAuction();
  }

  advanceAuction() {
    const state = this.state;
    const auction = state.auction;
    if (!auction) return;
    const eligible = state.players.filter((player) => player.active && !auction.passed.includes(player.id));
    if (auction.actions >= MAX_AUCTION_ACTIONS || eligible.length === 0) {
      if (auction.highestBidder !== null) this.completeAuction();
      else this.cancelAuction();
      return;
    }
    if (auction.highestBidder !== null && eligible.length === 1 && eligible[0].id === auction.highestBidder) {
      this.completeAuction();
      return;
    }
    let next = auction.turn;
    for (let i = 0; i < state.players.length; i += 1) {
      next = (next + 1) % state.players.length;
      const player = state.players[next];
      if (player.active && !auction.passed.includes(player.id)) {
        auction.turn = player.id;
        return;
      }
    }
    this.completeAuction();
  }

  completeAuction() {
    const state = this.state;
    const auction = state.auction;
    if (!auction) return;
    const winner = auction.highestBidder;
    if (winner === null || winner === undefined) {
      this.cancelAuction();
      return;
    }
    const player = this.player(winner);
    const property = this.propertyState(auction.propertyId);
    const cell = PROPERTY_BY_ID[auction.propertyId];
    if (!player.active || player.balance < auction.currentBid || property.owner !== null) {
      this.cancelAuction();
      return;
    }
    player.balance -= auction.currentBid;
    property.owner = player.id;
    this.log(`Аукцион завершен: ${player.name} получил «${cell.name}» за ${money(auction.currentBid)}.`, 'auction');
    state.auction = null;
    state.pending = null;
    state.phase = 'awaitingActions';
  }

  cancelAuction() {
    const state = this.state;
    if (state.auction) this.log(`Аукцион «${PROPERTY_BY_ID[state.auction.propertyId].name}» завершен без продажи.`, 'auction');
    state.auction = null;
    state.pending = null;
    state.phase = 'awaitingActions';
  }

  ownsMonopoly(playerId, group) {
    const ids = GROUP_PROPERTIES[group] || [];
    return ids.length > 0 && ids.every((id) => this.propertyState(id).owner === playerId);
  }

  calculateRent(propertyId, ownerId, options = {}) {
    const cell = PROPERTY_BY_ID[propertyId];
    const property = this.propertyState(propertyId);
    if (!cell || !property || property.owner !== ownerId || property.mortgaged) return 0;
    let rent = 0;
    if (cell.type === 'railroad') {
      const count = this.ownedProperties(ownerId).filter((item) => this.cell(item.id).type === 'railroad').length;
      rent = 25 * (2 ** Math.max(0, count - 1));
    } else if (cell.type === 'utility') {
      const utilities = this.ownedProperties(ownerId).filter((item) => this.cell(item.id).type === 'utility');
      const both = utilities.length === 2;
      const multiplier = options.rentMultiplier || (both ? 10 : 4);
      const diceTotal = options.diceTotal || 7;
      rent = diceTotal * multiplier;
    } else {
      const monopoly = this.ownsMonopoly(ownerId, cell.group);
      const level = property.hotel ? 5 : property.houses;
      if (!monopoly) rent = cell.rents[0];
      else if (level === 0) rent = cell.rents[0] * 2;
      else rent = cell.rents[level];
    }
    return Math.round(rent * (options.rentMultiplier && cell.type !== 'utility' ? options.rentMultiplier : 1));
  }

  collectBank(player, amount, reason = '') {
    if (amount <= 0) return;
    player.balance += amount;
    this.log(`${player.name} получил ${money(amount)} от банка${reason ? ` (${reason})` : ''}.`, 'money');
  }

  payBank(player, amount, reason = '') {
    if (amount <= 0) return true;
    if (player.balance < amount) this.liquidate(player, amount);
    if (player.balance < amount) {
      this.log(`${player.name} не может выплатить ${money(amount)}: ${reason}.`, 'bankruptcy');
      this.bankrupt(player, null);
      return false;
    }
    player.balance -= amount;
    this.log(`${player.name} заплатил банку ${money(amount)}${reason ? ` (${reason})` : ''}.`, 'money');
    return true;
  }

  payPlayer(payer, recipient, amount, reason = '') {
    if (amount <= 0 || !payer.active || !recipient.active) return false;
    if (payer.balance < amount) this.liquidate(payer, amount);
    if (payer.balance < amount) {
      this.log(`${payer.name} не может выплатить ${money(amount)} ${recipient.name}: ${reason}.`, 'bankruptcy');
      this.bankrupt(payer, recipient);
      return false;
    }
    payer.balance -= amount;
    recipient.balance += amount;
    this.log(`${payer.name} заплатил ${recipient.name} ${money(amount)}${reason ? ` (${reason})` : ''}.`, 'rent');
    return true;
  }

  liquidate(player, targetAmount) {
    // Forced liquidation follows the same even-building rules as voluntary sales.
    let guard = 0;
    while (player.balance < targetAmount && guard < 100) {
      guard += 1;
      const building = this.ownedProperties(player.id)
        .filter((property) => this.sellValidation(player.id, property.id).ok)
        .sort((a, b) => this.buildingLevel(b) - this.buildingLevel(a))[0];
      if (building) {
        this.sellBuilding(player.id, building.id);
        continue;
      }
      const mortgage = this.ownedProperties(player.id)
        .filter((property) => !property.mortgaged && this.buildingLevel(property) === 0)
        .sort((a, b) => this.cell(a.id).price - this.cell(b.id).price)[0];
      if (mortgage) this.mortgageProperty(player.id, mortgage.id);
      else break;
    }
  }

  buildingLevel(property) { return property.hotel ? 5 : property.houses; }

  buildValidation(playerId, propertyId) {
    const player = this.player(playerId);
    const cell = PROPERTY_BY_ID[propertyId];
    const property = this.propertyState(propertyId);
    if (!player?.active || !cell || cell.type !== 'property' || property.owner !== playerId) return { ok: false, reason: 'Объект не принадлежит игроку' };
    if (property.mortgaged) return { ok: false, reason: 'Сначала снимите залог' };
    const groupIds = GROUP_PROPERTIES[cell.group];
    if (!this.ownsMonopoly(playerId, cell.group)) return { ok: false, reason: 'Нужна монополия на всю цветовую группу' };
    if (groupIds.some((id) => this.propertyState(id).mortgaged)) return { ok: false, reason: 'В группе есть заложенный объект' };
    const level = this.buildingLevel(property);
    if (level >= 5) return { ok: false, reason: 'На объекте уже отель' };
    const otherLevels = groupIds.filter((id) => id !== propertyId).map((id) => this.buildingLevel(this.propertyState(id)));
    if (level > Math.min(...otherLevels)) return { ok: false, reason: 'Нарушено равномерное строительство' };
    if (level === 4) {
      if (this.state.bank.hotels < 1) return { ok: false, reason: 'В банке закончились отели' };
      // The four houses on this property are returned to the bank by the
      // exchange itself; they do not need to be spare bank inventory.
    } else if (this.state.bank.houses < 1) {
      return { ok: false, reason: 'В банке закончились дома' };
    }
    if (player.balance < cell.houseCost) return { ok: false, reason: 'Недостаточно наличных' };
    return { ok: true, reason: '' };
  }

  canBuild(playerId, propertyId) { return this.buildValidation(playerId, propertyId).ok; }

  buildHouse(playerId, propertyId) {
    const validation = this.buildValidation(playerId, propertyId);
    if (!validation.ok) throw new Error(validation.reason);
    const player = this.player(playerId);
    const cell = PROPERTY_BY_ID[propertyId];
    const property = this.propertyState(propertyId);
    player.balance -= cell.houseCost;
    if (property.houses === 4) {
      property.hotel = true;
      this.state.bank.hotels -= 1;
      this.state.bank.houses += 4;
      this.log(`${player.name} обменял 4 дома на отель на «${cell.name}» за ${money(cell.houseCost)}.`, 'build');
    } else {
      property.houses += 1;
      this.state.bank.houses -= 1;
      this.log(`${player.name} построил дом на «${cell.name}» (${property.houses}/4).`, 'build');
    }
    return true;
  }

  sellValidation(playerId, propertyId) {
    const player = this.player(playerId);
    const cell = PROPERTY_BY_ID[propertyId];
    const property = this.propertyState(propertyId);
    if (!player?.active || !cell || cell.type !== 'property' || property.owner !== playerId) return { ok: false, reason: 'Объект не принадлежит игроку' };
    const level = this.buildingLevel(property);
    if (level === 0) return { ok: false, reason: 'На объекте нет построек' };
    if (property.mortgaged) return { ok: false, reason: 'Сначала снимите залог' };
    const groupIds = GROUP_PROPERTIES[cell.group];
    const otherLevels = groupIds.filter((id) => id !== propertyId).map((id) => this.buildingLevel(this.propertyState(id)));
    if (level < Math.max(...otherLevels)) return { ok: false, reason: 'Продажа нарушит равномерность' };
    if (property.hotel && this.state.bank.houses < 4) return { ok: false, reason: 'В банке не хватает домов для размена отеля' };
    return { ok: true, reason: '' };
  }

  sellBuilding(playerId, propertyId) {
    const validation = this.sellValidation(playerId, propertyId);
    if (!validation.ok) throw new Error(validation.reason);
    const player = this.player(playerId);
    const cell = PROPERTY_BY_ID[propertyId];
    const property = this.propertyState(propertyId);
    if (property.hotel) {
      property.hotel = false;
      property.houses = 4;
      this.state.bank.hotels += 1;
      this.state.bank.houses -= 4;
      const refund = cell.houseCost * 2.5;
      player.balance += refund;
      this.log(`${player.name} продал отель на «${cell.name}»: ${money(refund)} и 4 дома.`, 'build');
    } else {
      property.houses -= 1;
      this.state.bank.houses += 1;
      const refund = cell.houseCost / 2;
      player.balance += refund;
      this.log(`${player.name} продал дом на «${cell.name}» за ${money(refund)}.`, 'build');
    }
    return true;
  }

  mortgageValidation(playerId, propertyId) {
    const player = this.player(playerId);
    const property = this.propertyState(propertyId);
    if (!player?.active || !property || property.owner !== playerId) return { ok: false, reason: 'Объект не принадлежит игроку' };
    if (property.mortgaged) return { ok: false, reason: 'Уже в залоге' };
    if (this.buildingLevel(property) > 0) return { ok: false, reason: 'Сначала продайте постройки' };
    return { ok: true, reason: '' };
  }

  mortgageProperty(playerId, propertyId) {
    const validation = this.mortgageValidation(playerId, propertyId);
    if (!validation.ok) throw new Error(validation.reason);
    const player = this.player(playerId);
    const property = this.propertyState(propertyId);
    property.mortgaged = true;
    const amount = PROPERTY_BY_ID[propertyId].price / 2;
    player.balance += amount;
    this.log(`${player.name} заложил «${PROPERTY_BY_ID[propertyId].name}» и получил ${money(amount)}.`, 'mortgage');
    return true;
  }

  unmortgageValidation(playerId, propertyId) {
    const player = this.player(playerId);
    const property = this.propertyState(propertyId);
    if (!player?.active || !property || property.owner !== playerId) return { ok: false, reason: 'Объект не принадлежит игроку' };
    if (!property.mortgaged) return { ok: false, reason: 'Залог не оформлен' };
    const amount = Math.ceil(PROPERTY_BY_ID[propertyId].price / 2 * 1.1);
    if (player.balance < amount) return { ok: false, reason: `Нужно ${money(amount)}` };
    return { ok: true, reason: '', amount };
  }

  unmortgageProperty(playerId, propertyId) {
    const validation = this.unmortgageValidation(playerId, propertyId);
    if (!validation.ok) throw new Error(validation.reason);
    const player = this.player(playerId);
    this.propertyState(propertyId).mortgaged = false;
    player.balance -= validation.amount;
    this.log(`${player.name} снял залог с «${PROPERTY_BY_ID[propertyId].name}» за ${money(validation.amount)} (с процентами).`, 'mortgage');
    return true;
  }

  validateTrade(trade) {
    const { initiatorId, partnerId, initiatorGives, partnerGives } = trade;
    const initiator = this.player(initiatorId);
    const partner = this.player(partnerId);
    if (!initiator?.active || !partner?.active || initiatorId === partnerId) return 'Некорректные участники обмена';
    for (const [giver, receiver, side] of [
      [initiator, partner, initiatorGives], [partner, initiator, partnerGives],
    ]) {
      if (!side || side.cash < 0 || giver.balance < side.cash) return `${giver.name}: недостаточно наличных`;
      for (const propertyId of side.properties || []) {
        const property = this.propertyState(propertyId);
        if (!property || property.owner !== giver.id) return `${giver.name}: объект не принадлежит отправителю`;
        const cell = PROPERTY_BY_ID[propertyId];
        if (cell.type === 'property') {
          const hasBuildings = GROUP_PROPERTIES[cell.group].some((id) => this.buildingLevel(this.propertyState(id)) > 0);
          if (hasBuildings) return `Сначала продайте постройки в группе «${cell.name}»`;
        }
      }
      for (const cardId of side.cards || []) {
        if (!giver.jailCards.some((card) => card.id === cardId)) return `${giver.name}: карточки не найдены`;
      }
    }
    const emptySide = (side) => (side.properties || []).length + (side.cards || []).length === 0 && !side.cash;
    if (emptySide(initiatorGives) && emptySide(partnerGives)) return 'Обмен пуст';
    return null;
  }

  createTradeOffer(trade) {
    const state = this.state;
    if (state.phase !== 'awaitingActions') throw new Error('Обмен можно предложить только во время хода');
    if (state.tradeOffersThisTurn >= MAX_TRADE_OFFERS_PER_TURN) throw new Error('Лимит: не более 2 предложений за ход');
    const error = this.validateTrade(trade);
    if (error) throw new Error(error);
    state.tradeOffersThisTurn += 1;
    const offer = {
      ...trade,
      id: `trade-${state.turn}-${state.tradeOffersThisTurn}`,
      initiatorGives: { properties: [...(trade.initiatorGives.properties || [])], cash: trade.initiatorGives.cash || 0, cards: [...(trade.initiatorGives.cards || [])] },
      partnerGives: { properties: [...(trade.partnerGives.properties || [])], cash: trade.partnerGives.cash || 0, cards: [...(trade.partnerGives.cards || [])] },
    };
    state.pendingTrade = offer;
    state.phase = 'awaitingTrade';
    this.log(`${this.player(offer.initiatorId).name} предложил обмен ${this.player(offer.partnerId).name}. Предложение ${state.tradeOffersThisTurn}/2.`, 'trade');
    return offer;
  }

  respondTrade(accept, responderId) {
    const state = this.state;
    const offer = state.pendingTrade;
    if (state.phase !== 'awaitingTrade' || !offer || offer.partnerId !== responderId) throw new Error('Обмен сейчас недоступен');
    if (accept) {
      const error = this.validateTrade(offer);
      if (error) throw new Error(error);
      this.executeTrade(offer);
      this.log(`${this.player(responderId).name} принял предложение обмена.`, 'trade');
    } else {
      this.log(`${this.player(responderId).name} отклонил предложение обмена.`, 'trade');
    }
    state.pendingTrade = null;
    state.phase = 'awaitingActions';
  }

  executeTrade(trade) {
    const error = this.validateTrade(trade);
    if (error) throw new Error(error);
    const initiator = this.player(trade.initiatorId);
    const partner = this.player(trade.partnerId);
    const transfer = (giver, receiver, side) => {
      giver.balance -= side.cash || 0;
      receiver.balance += side.cash || 0;
      for (const propertyId of side.properties || []) {
        this.propertyState(propertyId).owner = receiver.id;
      }
      for (const cardId of side.cards || []) {
        const index = giver.jailCards.findIndex((card) => card.id === cardId);
        if (index >= 0) receiver.jailCards.push(giver.jailCards.splice(index, 1)[0]);
      }
    };
    transfer(initiator, partner, trade.initiatorGives);
    transfer(partner, initiator, trade.partnerGives);
    this.log(`Обмен завершен: ${initiator.name} ↔ ${partner.name}.`, 'trade');
    return true;
  }

  bankrupt(player, creditor) {
    if (!player.active) return;
    const state = this.state;
    // Buildings are sold back before title deeds and cash are transferred.
    let guard = 0;
    while (guard < 100) {
      guard += 1;
      const building = this.ownedProperties(player.id).find((property) => this.sellValidation(player.id, property.id).ok);
      if (!building) break;
      this.sellBuilding(player.id, building.id);
    }
    if (creditor) {
      creditor.balance += player.balance;
      this.log(`${creditor.name} получил ${money(player.balance)} от банкрота ${player.name}.`, 'bankruptcy');
    }
    player.balance = 0;
    for (const property of this.ownedProperties(player.id)) {
      const cell = PROPERTY_BY_ID[property.id];
      if (creditor) {
        property.owner = creditor.id;
        if (property.mortgaged) {
          const interest = Math.ceil(cell.price / 2 * 0.1);
          this.log(`${creditor.name} унаследовал залог «${cell.name}»; процент ${money(interest)} подлежит оплате банку.`, 'mortgage');
        }
      } else {
        property.owner = null;
        property.mortgaged = false;
        property.houses = 0;
        property.hotel = false;
        this.log(`Банк вернул «${cell.name}» в пул аукционов.`, 'bankruptcy');
      }
    }
    for (const card of player.jailCards) state.decks[card.deck].push(card);
    player.jailCards = [];
    player.active = false;
    player.inJail = false;
    this.log(`${player.name} объявлен банкротом и покидает игру.`, 'bankruptcy');
    const remaining = this.activePlayers();
    if (remaining.length <= 1) {
      state.gameOver = true;
      state.winner = remaining[0]?.id ?? null;
      state.phase = 'gameOver';
      state.pending = null;
      state.auction = null;
      state.pendingTrade = null;
      this.log(remaining[0] ? `Победитель: ${remaining[0].name}!` : 'Игра завершена вничью.', 'system');
    }
  }

  /**
   * A transparent, approximate position indicator for the live simulator.
   * It is a normalized capital/income score, not a statistical win probability.
   */
  positionEstimate() {
    const scored = this.activePlayers().map((player) => {
      const expectedRentPerRoll = this.ownedProperties(player.id).reduce((sum, property) => (
        sum + this.calculateRent(property.id, player.id, { diceTotal: 7 }) / 40
      ), 0);
      const score = Math.max(0, this.netWorth(player.id) + expectedRentPerRoll * 40);
      return { playerId: player.id, score };
    });
    const total = scored.reduce((sum, row) => sum + row.score, 0);
    return this.state.players.map((player) => {
      const row = scored.find((item) => item.playerId === player.id);
      return {
        playerId: player.id,
        name: player.name,
        color: player.color,
        active: player.active,
        score: row?.score || 0,
        percentage: row && total > 0 ? (row.score / total) * 100 : 0,
      };
    }).sort((a, b) => b.percentage - a.percentage);
  }

  netWorth(playerId) {
    const player = this.player(playerId);
    let value = player.balance;
    for (const property of this.ownedProperties(playerId)) {
      const cell = PROPERTY_BY_ID[property.id];
      value += property.mortgaged ? cell.price / 2 : cell.price;
      if (!property.hotel) value += property.houses * cell.houseCost;
      else value += cell.houseCost * 5;
    }
    return Math.round(value);
  }
}
